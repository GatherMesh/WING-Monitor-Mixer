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
