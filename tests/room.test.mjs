import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { createSocket, Socket } from "node:dgram";
import { once } from "node:events";
import {
  cloudDrags,
  roomHandler,
  connectRoom,
  lifetime
} from "../public/design/room.js";
import {
  newCode,
  newToken,
  seal,
  unseal,
  roomSecret
} from "../public/design/session.js";
import { DemoMixerAdapter } from "../public/design/mixer-adapter.js";
import { packet } from "../public/design/wing.js";
import { wingDesk } from "../bridge/udp.mjs";

const layout = {
  version: 3,
  bus: { id: "bus2", number: "02", stereo: true },
  channels: [{ id: 7 }],
  groups: []
};
async function setup(standardEQ = false, onchange, editing) {
  const code = newCode(),
    epoch = newToken(),
    uid = "test";
  const values = new Map(),
    writes = [],
    sent = [];
  const controller = new AbortController();
  if (standardEQ) {
    values.set("/bus/2/eq/mdl", "STD");
    for (let i = 1; i <= 6; i++) {
      values.set("/bus/2/eq/" + i + "f", 400 * i);
      values.set("/bus/2/eq/" + i + "q", 1);
    }
  }
  const state = { time: 1000, lost: false, active: true };
  const now = () => state.time;
  const desk = {
    read: async paths => paths.map(p => values.get(p) ?? 0),
    write: async changes => {
      for (const [path, value] of changes) {
        writes.push([path, value]);
        values.set(path, value);
      }
    }
  };
  const host = roomHandler({
    code,
    layout,
    epoch,
    desk,
    now,
    active: () => state.active
  });
  const open = async () => ({
    epoch,
    uid,
    now,
    exchange: async envelope => {
      sent.push(envelope);
      return host.handle(uid, envelope);
    },
    close: () => host.forget(uid)
  });
  const link = await connectRoom(
    { code, layout },
    controller.signal,
    () => {
      state.lost = true;
    },
    open,
    onchange,
    editing
  );
  const mix = link.read(new DemoMixerAdapter(layout).read(layout.bus.id));
  return {
    code,
    epoch,
    uid,
    host,
    desk,
    controller,
    link,
    mix,
    values,
    writes,
    sent,
    state
  };
}

await test("cloud pushes are bound to the current reply and advance only in order", async () => {
  const code = newCode(),
    secret = roomSecret(code),
    epoch = newToken(),
    uid = "phone";
  let receive,
    token,
    lost = false;
  const updates = [],
    requests = [];
  const purpose = direction =>
    "wing-room-v1:" + direction + ":" + epoch + ":" + uid;
  const link = await connectRoom(
    { code, layout },
    new AbortController().signal,
    () => {
      lost = true;
    },
    async () => ({
      epoch,
      uid,
      now: Date.now,
      close() {},
      onFeedback(listener) {
        receive = listener;
      },
      async exchange({ payload }) {
        const request = unseal(secret, payload, purpose("request"));
        requests.push(request);
        token = newToken();
        return seal(
          secret,
          { id: request.id, token, feedback: true, values: [0, 0, 0, 0, 0, 0] },
          purpose("reply")
        );
      }
    }),
    next => updates.push(next)
  );
  link.read(new DemoMixerAdapter(layout).read(layout.bus.id));
  const push = (token, revision, master) =>
    receive(
      seal(
        secret,
        {
          token,
          revision,
          values: [master, 0, 0, 0, 0, 0]
        },
        purpose("feedback")
      )
    );
  const first = token;
  push(first, 2, -7);
  push(first, 1, -6);
  push(first, 2, -7);
  assert.equal(updates.length, 1);
  assert.equal(requests.length, 1);
  updates[0].master = -5;
  link.push(updates[0]);
  await tick();
  assert.equal(requests[1].revision, 2);
  assert.deepEqual(requests[1].changes, [[0, -5]]);
  push(first, 3, -10);
  assert.equal(updates.length, 1);
  assert.equal(lost, false);
  push(token, 1, 99);
  assert.equal(lost, true);
  push(token, 2, -12);
  assert.equal(updates.length, 1);
});

await test("snapshot-only bridges follow desk changes without echoing them", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const updates = [];
  const { link, values, sent, writes, state } = await setup(true, next =>
    updates.push(next)
  );
  values.set("/bus/2/mute", 1);
  values.set("/bus/2/eq/1g", -3);
  values.set("/ch/7/send/2/lvl", -8.2);
  values.set("/ch/7/send/2/pan", 24);
  values.set("/ch/7/send/2/on", 1);
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(1500);
    await tick();
  }
  assert.equal(updates.length, 1);
  assert.equal(updates[0].muted, true);
  assert.equal(updates[0].eq.bands[0].gain, -3);
  assert.deepEqual(updates[0].sends[7], { level: -8.2, muted: false, pan: 24 });
  assert.deepEqual(writes, []);
  link.push({ ...updates[0], master: -4 });
  await tick();
  assert.deepEqual(writes, [["/bus/2/fdr", -4]]);
  assert.equal(state.lost, false);
  link.close();
  t.mock.timers.tick(9000);
  assert.equal(sent.length, 4);
});

await test("a cloud drag defers feedback and never overwrites a concurrent desk edit", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  for (const conflict of [false, true]) {
    let editing = true;
    const updates = [];
    const { link, mix, state, writes, values } = await setup(
      false,
      next => updates.push(next),
      () => editing
    );
    values.set("/bus/2/fdr", -7);
    t.mock.timers.tick(1500);
    await tick();
    assert.equal(updates.length, 0);
    editing = false;
    if (conflict) mix.master = -9;
    else mix.sends[7].pan = 12;
    link.push(mix);
    await tick();
    assert.equal(state.lost, conflict);
    if (!conflict) {
      assert.equal(updates[0].master, -7);
      assert.equal(updates[0].sends[7].pan, 12);
    }
    assert.deepEqual(writes, conflict ? [] : [["/ch/7/send/2/pan", 12]]);
    link.close();
  }
});

await test("cancelled cloud drags restore unsent edits and leave the room usable", async () => {
  const { link, mix, sent, state, writes } = await setup();
  const drags = cloudDrags(
    () => structuredClone(mix),
    previous => Object.assign(mix, previous),
    () => link.push(structuredClone(mix))
  );
  const initial = structuredClone(mix);
  drags.begin(1);
  mix.sends[7].level = -6;
  drags.begin(2);
  mix.master = -3;
  drags.finish(1, true);
  assert.ok(drags.active);
  drags.finish(2);
  assert.deepEqual(mix, initial);
  assert.equal(sent.length, 1);
  drags.begin(3);
  mix.master = -4;
  drags.finish(3);
  await tick();
  assert.equal(state.lost, false);
  assert.deepEqual(writes, [["/bus/2/fdr", -4]]);
  drags.begin(4);
  mix.master = -8;
  drags.clear();
  drags.finish(4);
  assert.equal(sent.length, 2);
});

await test("the cloud only writes EQ on a confirmed standard bus and rejects model changes", async () => {
  const { link, mix, values, writes, state } = await setup(true);
  assert.equal(link.eq, true);
  assert.equal(mix.eq.bands[3].frequency, 1600);
  assert.deepEqual(writes, []);
  mix.eq.bands[3].gain = -2.5;
  link.push(structuredClone(mix));
  await tick();
  assert.deepEqual(writes, [["/bus/2/eq/4g", -2.5]]);
  values.set("/bus/2/eq/mdl", "E88");
  mix.eq.on = true;
  link.push(mix);
  await tick();
  assert.equal(state.lost, true);
  assert.equal(writes.length, 1);
});

await test("read first, only change allowed sends, reject replay and ignore offline edits", async () => {
  const { link, mix, sent, writes, host, uid, controller } = await setup();
  assert.equal(link.eq, false);
  assert.deepEqual(writes, []);
  assert.equal(mix.sends[7].muted, true);
  mix.sends[7].muted = false;
  mix.sends[7].level = -12;
  link.push(structuredClone(mix));
  await tick();
  assert.deepEqual(writes, [
    ["/ch/7/send/2/lvl", -12],
    ["/ch/7/send/2/on", 1]
  ]);
  await assert.rejects(host.handle(uid, sent[1]));
  await assert.rejects(host.handle("other", sent[1]));
  controller.abort();
  mix.master = 8;
  link.push(mix);
  await tick();
  assert.equal(writes.length, 2);
});

await test("reject malformed batches, wrong revisions and expired requests before writing", async () => {
  for (const changes of [
    [
      [0, 0],
      [6, 0]
    ],
    [[1, 0.5]],
    [[0, 11]],
    [
      [0, 0],
      [0, 5]
    ],
    [[0, null]]
  ]) {
    const { code, epoch, uid, host, sent, writes, state } = await setup();
    const response = await host.handle(uid, sent[0]);
    const { token } = unseal(
      roomSecret(code),
      response,
      "wing-room-v1:reply:" + epoch + ":" + uid
    );
    function send(version) {
      const at = state.time;
      const payload = seal(
        roomSecret(code),
        { at, version, changes, id: "test", token },
        "wing-room-v1:request:" + epoch + ":" + uid
      );
      return host.handle(uid, { at, epoch, payload });
    }
    await assert.rejects(send(4));
    await assert.rejects(send(3));
    state.time += lifetime;
    await assert.rejects(host.handle(uid, sent[0]));
    assert.deepEqual(writes, []);
  }
});

await test("fail closed if the desk changes, access is lost or a request expires during preflight", async () => {
  for (const scenario of ["changed", "revoked", "expired"]) {
    const { mix, link, desk, writes, state } = await setup();
    desk.read = async () => {
      if (scenario === "revoked") state.active = false;
      if (scenario === "expired") state.time += lifetime;
      return [scenario === "changed" ? 3 : 0];
    };
    mix.master = -21;
    link.push(mix);
    await tick();
    assert.equal(state.lost, true);
    assert.deepEqual(writes, []);
  }
});
await test("a missing hardware confirmation disconnects without retrying", async () => {
  const { link, mix, desk, writes, state } = await setup();
  desk.read = async () => [0];
  mix.master = -4;
  link.push(mix);
  await tick();
  assert.equal(state.lost, true);
  assert.deepEqual(writes, [["/bus/2/fdr", -4]]);
});

await test("bridge reads and writes WING packets through a loopback UDP peer", async t => {
  const peer = createSocket("udp4");
  peer.bind(0, "127.0.0.1");
  await once(peer, "listening");
  t.after(() => peer.close());
  // Keep the original method so the mock can call it on each new socket.
  // oxlint-disable-next-line typescript/unbound-method
  const connect = Socket.prototype.connect;
  t.mock.method(Socket.prototype, "connect", function (port, ip, done) {
    assert.equal(port, 2223);
    assert.equal(ip, "10.0.0.9");
    return connect.call(this, peer.address().port, "127.0.0.1", done);
  });
  const path = "/bus/2/fdr";
  const query = Buffer.from(packet(path), "base64");
  const desk = wingDesk("10.0.0.9");
  peer.once("message", (data, remote) => {
    assert.deepEqual(data, query);
    const tail = Buffer.alloc(20);
    tail.write(",sff");
    tail.write("0", 8);
    tail.writeFloatBE(-12, 16);
    peer.send(Buffer.concat([query, tail]), remote.port, remote.address);
  });
  assert.deepEqual(await desk.read([path]), [-12]);
  await assert.rejects(
    desk.write([[path, 0]], () => false),
    /Expired/
  );
  const received = once(peer, "message", { signal: AbortSignal.timeout(1500) });
  await desk.write([[path, -8]], () => true);
  assert.equal((await received)[0].toString("base64"), packet(path, -8));
});

await test("idle cloud probes read only the assigned master and preserve conflict detection", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { desk, values, link, mix, state, writes } = await setup();
  const read = t.mock.method(desk, "read");
  values.set("/bus/2/fdr", -5);
  t.mock.timers.tick(10000);
  await tick();
  assert.deepEqual(read.mock.calls[0].arguments[0], ["/bus/2/fdr"]);
  assert.equal(state.lost, false);
  mix.master = -6;
  link.push(mix);
  await tick();
  assert.equal(state.lost, true);
  assert.deepEqual(writes, []);
});

await test("a silent console behind a healthy cloud room loses the link without writing", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { desk, state, sent, writes } = await setup();
  desk.read = async () => {
    throw Error("No reply");
  };
  t.mock.timers.tick(10000);
  await tick();
  assert.equal(state.lost, true);
  t.mock.timers.tick(10000);
  assert.equal(sent.length, 2);
  assert.deepEqual(writes, []);
});

await test("a move made during an idle check is sent once after confirmation", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { desk, link, mix, writes, state } = await setup();
  const read = desk.read;
  let release;
  desk.read = () =>
    new Promise(resolve => {
      release = resolve;
    });
  t.mock.timers.tick(10000);
  mix.master = -5;
  link.push(mix);
  assert.deepEqual(writes, []);
  desk.read = read;
  release([0]);
  await tick();
  assert.equal(state.lost, false);
  assert.deepEqual(writes, [["/bus/2/fdr", -5]]);
  link.close();
});
