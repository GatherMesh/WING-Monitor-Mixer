import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { DemoMixerAdapter } from "../public/design/mixer-adapter.js";
import {
  flatEQ,
  dragBand,
  checkedEQ,
  responseAt,
  eqParameters
} from "../public/design/eq.js";
import { connectWing, packet } from "../public/design/wing.js";

await test("EQ starts flat, is isolated by bus and rejects invalid preset values", () => {
  const mixer = new DemoMixerAdapter();
  const eq = flatEQ();
  assert.equal(responseAt(eq.bands, 500), 0);
  eq.on = true;
  eq.bands[2].gain = -4.5;
  mixer.setMasterEQ("bus1", eq);
  assert.deepEqual(mixer.read("bus3").eq, flatEQ());
  assert.ok(Math.abs(responseAt(eq.bands, 500) + 4.5) < 1e-6);
  for (const [field, value] of [
    ["frequency", 19],
    ["q", 11],
    ["gain", 16],
    ["gain", NaN]
  ]) {
    const invalid = structuredClone(eq);
    invalid.bands[0][field] = value;
    assert.throws(() => checkedEQ(invalid));
  }
  assert.deepEqual(mixer.read("bus1").eq, eq);
  mixer.reset("bus1");
  assert.deepEqual(mixer.read("bus1").eq, flatEQ());
});

await test("direct control reads STD before EQ, writes only changed bus fields and stops on model change", async () => {
  const layout = {
    network: { ip: "10.0.0.2" },
    bus: { id: "bus4", number: "04", stereo: false },
    channels: [],
    groups: []
  };
  const { model, params } = eqParameters(layout);
  assert.equal(params.size, 19);
  assert.ok(!params.has(model));
  const writes = [];
  let receive,
    lost = false;
  const transport = {
    async addListener(_, fn) {
      receive = fn;
      return { remove: async () => {} };
    },
    async open() {},
    async close() {},
    async send({ packets }) {
      for (const data of packets) {
        const path = atob(data).split("\0")[0];
        assert.ok(path.startsWith("/bus/4/"));
        if (data !== packet(path)) {
          writes.push(data);
          continue;
        }
        if (path === model) {
          receive({ data: packet(model, "STD") });
          continue;
        }
        const value = params.get(path)?.read({ eq: flatEQ() }) ?? 0;
        const tail = Buffer.alloc(20);
        tail.write(",sff");
        tail.writeFloatBE(value, 16);
        receive({
          data: Buffer.concat([Buffer.from(data, "base64"), tail]).toString(
            "base64"
          )
        });
      }
    }
  };
  const link = await connectWing(
    layout,
    new AbortController().signal,
    () => {
      lost = true;
    },
    () => {},
    transport
  );
  try {
    assert.equal(link.eq, true);
    const mixer = new DemoMixerAdapter(layout);
    mixer.restore("bus4", link.read(mixer.read("bus4")));
    assert.deepEqual(writes, []);
    const eq = mixer.read("bus4").eq;
    eq.bands[4].gain = -3;
    mixer.setMasterEQ("bus4", eq);
    link.push(mixer.read("bus4"));
    await sleep(180);
    assert.deepEqual(writes, [packet("/bus/4/eq/5g", -3)]);
    receive({ data: packet(model, "E88") });
    assert.equal(lost, true);
  } finally {
    link.close();
  }
});

await test("drag handles follow logarithmic frequency and linear gain without changing Q", () => {
  const band = { frequency: 200, gain: -2, q: 1.2 };
  assert.deepEqual(dragBand(band, 1 / 3, -0.2), {
    frequency: 2000,
    gain: 4,
    q: 1.2
  });
  assert.equal(dragBand(band, 0, 1).gain, -15);
  assert.equal(dragBand(band, 0, -1).gain, 15);
  assert.equal(dragBand(band, 1, 0).frequency, 20000);
  assert.equal(dragBand(band, -1, 0).frequency, 20);
  assert.deepEqual(dragBand(band, 0, 0), band);
});
