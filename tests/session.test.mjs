import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { initialStage, projections } from "../portal/stage.js";
import {
  unseal,
  normalize,
  displayCode,
  validCode,
  newToken,
  validIP
} from "../public/design/session.js";
import {
  connectWing,
  parameters,
  packet,
  reply
} from "../public/design/wing.js";
import { DemoMixerAdapter } from "../public/design/mixer-adapter.js";

await test("band and personal codes use two groups of three", () => {
  const stage = initialStage();
  for (const code of [stage.bandCode, ...stage.mixes.map(m => m.code)]) {
    assert.ok(validCode(code));
    assert.match(displayCode(code), /^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/);
  }
  assert.equal(displayCode("AAAAAA"), "AAA-AAA");
  for (const input of ["abc-234", "ABC 234", "abc234"])
    assert.equal(normalize(input), "ABC234");
  for (const code of ["ABCDE", "ABCDEF2", "ABCDEFGHJKLM", "ABC0O1"])
    assert.equal(validCode(code), false);
  assert.equal(newToken().length, 12);
});

await test("public layouts are limited to the selected bus, visible sends and nonempty groups", () => {
  const stage = initialStage();
  const [a, b] = stage.mixes;
  b.enabled = false;
  a.hidden = [1];
  stage.channels[1].visible = false;
  stage.network = { ssid: "Stage", password: "test", ip: "192.168.1.22" };
  const result = projections(stage);
  assert.equal(result.has(b.code), false);
  assert.equal(normalize(displayCode(a.code).toLowerCase()), a.code);
  const { payload } = result.get(a.code);
  assert.throws(() => unseal(b.code, payload));
  assert.throws(() => unseal(a.code, payload, "preset"));
  const layout = unseal(a.code, payload);
  assert.equal(layout.bus.id, "bus1");
  assert.deepEqual(layout.network, stage.network);
  assert.equal(layout.channels[0].id, 3);
  assert.equal(
    layout.groups.some(
      g => !g.members.length || g.members.includes(1) || g.members.includes(2)
    ),
    false
  );
  assert.equal(JSON.stringify(layout).includes(b.code), false);
  assert.equal(parameters(layout).has("/ch/1/send/1/lvl"), false);
});
await test("reject duplicate buses, public addresses and empty mixes", () => {
  for (const ip of [
    "8.8.8.8",
    "127.0.0.1",
    "239.2.1.1",
    "192.168.0.255",
    "10.0.0.256",
    "172.32.0.1",
    "example.org"
  ])
    assert.equal(validIP(ip), false);
  const stage = initialStage();
  stage.mixes[1].number = 1;
  assert.throws(() => projections(stage), /different bus/);
  stage.mixes[1].number = 3;
  stage.channels.forEach(c => (c.visible = false));
  assert.throws(() => projections(stage), /at least one/);
});
function response(path, value) {
  const integer = /\/(on|mute)$/.test(path);
  const fields = Buffer.alloc(8);
  if (integer) fields.writeInt32BE(value, 4);
  else fields.writeFloatBE(value, 4);
  return Buffer.concat([
    Buffer.from(packet(path), "base64"),
    Buffer.from((integer ? ",sfi" : ",sff") + "\0\0\0\0" + "0\0\0\0"),
    fields
  ]).toString("base64");
}
const layout = {
  network: { ip: "10.0.0.2" },
  bus: { number: "03", id: "bus3", stereo: true },
  channels: [{ id: 40 }],
  groups: []
};
await test("desk silence preserves group balance until the desk changes the send", () => {
  const group = { id: "vocals", members: [40] };
  const mixer = new DemoMixerAdapter({ ...layout, groups: [group] });
  const bus = layout.bus.id;
  const param = parameters(layout).get("/ch/40/send/3/lvl");
  mixer.setChannelLevel(bus, 40, -89);
  mixer.setGroupLevel(bus, group, -6);
  const snapshot = mixer.read(bus);
  assert.equal(param.read(snapshot), -144);
  for (const [reply, expected] of [
    [-144, -89],
    [-20, -14]
  ]) {
    const next = structuredClone(snapshot);
    param.apply(next, reply);
    mixer.restore(bus, next);
    mixer.setGroupLevel(bus, group, 0);
    assert.equal(mixer.send(bus, 40).level, expected);
  }
});

await test("read the desk first, preserve high master level on mute and write only changed parameters", async () => {
  const writes = [];
  let receive,
    closed = false;
  const fixture = {
    addListener: async (_, fn) => {
      receive = fn;
      return { remove: async () => {} };
    },
    open: async ({ ip }) => assert.equal(ip, layout.network.ip),
    close: async () => {
      closed = true;
    },
    send: async ({ packets }) => {
      for (const encoded of packets) {
        const path = atob(encoded).split("\0")[0];
        if (encoded !== packet(path)) writes.push(encoded);
        else
          receive({
            data: response(
              path,
              path.endsWith("fdr")
                ? 9
                : path.endsWith("lvl")
                  ? -12
                  : path.endsWith("on")
                    ? 1
                    : 0
            )
          });
      }
    }
  };
  const controller = new AbortController();
  const link = await connectWing(
    layout,
    controller.signal,
    assert.fail,
    assert.fail,
    fixture
  );
  try {
    const m = new DemoMixerAdapter(layout),
      bus = "bus3";
    m.restore(bus, link.read(m.read(bus)));
    assert.equal(m.read(bus).sends[40].level, -12);
    assert.equal(m.read(bus).sends[40].muted, false);
    assert.equal(m.read(bus).master, 9);
    assert.deepEqual(writes, []);
    m.setMaster(bus, 9, true);
    m.setChannelPan(bus, 40, 15);
    link.push(m.read(bus));
    await sleep(150);
    assert.deepEqual(writes, [
      packet("/bus/3/mute", 1),
      packet("/ch/40/send/3/pan", 15)
    ]);
  } finally {
    controller.abort();
  }
  assert.ok(closed);
  assert.equal(reply(packet("/invalid")), undefined);
  assert.equal(
    parameters({ ...layout, bus: { ...layout.bus, stereo: false } }).size,
    4
  );
});

await test("direct feedback follows the desk in one poll and preserves active gestures", async t => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 100000 });
  let receive,
    editing = true;
  const desk = new Map(),
    writes = [],
    updates = [];
  const transport = {
    addListener: async (_, fn) => {
      receive = fn;
      return { remove: async () => {} };
    },
    open: async () => {},
    close: async () => {},
    send: async ({ packets }) => {
      for (const data of packets) {
        const path = atob(data).split("\0")[0];
        if (data !== packet(path)) writes.push(data);
        else receive({ data: response(path, desk.get(path) ?? 0) });
      }
    }
  };
  const link = await connectWing(
    layout,
    new AbortController().signal,
    assert.fail,
    next => updates.push(next),
    transport,
    () => editing
  );
  const state = link.read(new DemoMixerAdapter(layout).read("bus3"));
  desk.set("/ch/40/send/3/lvl", -8.5);
  desk.set("/ch/40/send/3/on", 1);
  desk.set("/ch/40/send/3/pan", 25);
  desk.set("/bus/3/mute", 1);
  t.mock.timers.tick(850);
  t.mock.timers.tick(65);
  assert.deepEqual(updates, []);
  link.push({ ...state, master: -4 });
  editing = false;
  t.mock.timers.tick(65);
  t.mock.timers.tick(65);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].master, -4);
  assert.equal(updates[0].muted, true);
  assert.deepEqual(updates[0].sends[40], {
    level: -8.5,
    pan: 25,
    muted: false
  });
  link.push(updates[0]);
  t.mock.timers.tick(65);
  assert.deepEqual(writes, [packet("/bus/3/fdr", -4)]);
  link.close();
  receive({ data: response("/bus/3/fdr", -15) });
  t.mock.timers.tick(850);
  assert.equal(updates.length, 1);
});

await test("silent Wi-Fi loss closes the socket even without a send error", async t => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 100000 });
  let receive,
    silent = false;
  const lost = t.mock.fn();
  const transport = {
    addListener: async (_, fn) => {
      receive = fn;
      return { remove: async () => {} };
    },
    open: async () => {},
    close: t.mock.fn(async () => {}),
    send: async ({ packets }) => {
      for (const data of packets) {
        const path = atob(data).split("\0")[0];
        assert.equal(data, packet(path), "No moves may be replayed");
        if (!silent) receive({ data: response(path, 0) });
      }
    }
  };
  const link = await connectWing(
    layout,
    new AbortController().signal,
    lost,
    assert.fail,
    transport
  );
  const state = link.read(new DemoMixerAdapter(layout).read("bus3"));
  silent = true;
  for (let i = 0; i < 4; i++) t.mock.timers.tick(850);
  assert.equal(lost.mock.callCount(), 1);
  assert.equal(transport.close.mock.callCount(), 1);
  link.push({ ...state, master: -4 });
  t.mock.timers.tick(850);
  assert.equal(lost.mock.callCount(), 1);
});

await test("a delayed native open cannot close a newer connection after cancellation", async () => {
  const controller = new AbortController();
  const opening = Promise.withResolvers();
  const started = Promise.withResolvers();
  let closes = 0;
  const attempt = connectWing(
    layout,
    controller.signal,
    assert.fail,
    assert.fail,
    {
      addListener: async () => ({ remove: async () => {} }),
      open: () => {
        started.resolve();
        return opening.promise;
      },
      close: async () => {
        closes++;
      },
      send: assert.fail
    }
  );
  await started.promise;
  controller.abort();
  assert.equal(closes, 1);
  opening.resolve();
  await assert.rejects(attempt);
  assert.equal(closes, 1);
});
