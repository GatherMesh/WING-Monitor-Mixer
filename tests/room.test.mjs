import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { createSocket, Socket } from "node:dgram";
import { once } from "node:events";
import { roomHandler, connectRoom, lifetime } from "../public/design/room.js";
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
async function setup(standardEQ = false) {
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
    open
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
