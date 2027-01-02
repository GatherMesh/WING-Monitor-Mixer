import test from "node:test";
import assert from "node:assert/strict";
import { initialStage, upgradeStage, projections } from "../portal/stage.js";
import { bandMessage, joinLink } from "../portal/invitations.js";
import { displayCode, unseal, seal } from "../public/design/session.js";
import { DemoMixerAdapter } from "../public/design/mixer-adapter.js";
import { parameters, connectWing, packet } from "../public/design/wing.js";

await test("upgrading a stage keeps its order and personal codes, with new sources hidden", () => {
  const stage = initialStage();
  const old = { ...stage, channels: stage.channels.slice(0, 40).reverse() };
  delete old.bandCode;
  const next = upgradeStage(old);
  assert.equal(next.channels[0].id, 40);
  assert.equal(next.channels.length, 64);
  assert.ok(next.channels.slice(40).every(c => !c.visible));
  assert.deepEqual(next.mixes, stage.mixes);
  const again = upgradeStage(structuredClone(next));
  assert.deepEqual(again, next);
});

await test("upgrading old invitations only replaces long codes", () => {
  const stage = initialStage();
  stage.bandCode = "ABCDEFGHJKLM";
  stage.mixes[0].code = "23456789ABCD";
  const draft = upgradeStage(structuredClone(stage));
  assert.equal(draft.bandCode.length, 6);
  assert.equal(draft.mixes[0].code.length, 6);
  assert.deepEqual(draft.mixes.slice(1), stage.mixes.slice(1));
  assert.deepEqual(upgradeStage(structuredClone(draft)), draft);
  const published = projections(draft);
  assert.ok(!published.has(stage.bandCode));
  assert.ok(!published.has(stage.mixes[0].code));
});

await test("band picker excludes disabled mixes, personal codes and hidden sources, shares presets", () => {
  const stage = initialStage();
  const [first, second, disabled] = stage.mixes;
  disabled.enabled = false;
  first.hidden = [1];
  stage.network.password = "test-only-network-secret";
  stage.network.ssid = "private network";
  const all = projections(stage);
  const band = unseal(stage.bandCode, all.get(stage.bandCode).payload);
  assert.equal(band.layouts.length, 4);
  assert.equal(band.layouts[0].channels[0].id, 2);
  assert.equal(band.layouts[1].channels[0].id, 1);
  assert.ok(!JSON.stringify(band).includes(first.code));
  const state = { master: -9 };
  const shared = seal(band.layouts[0].preset, state, "preset");
  assert.deepEqual(unseal(first.code, shared, "preset"), state);
  assert.throws(() => unseal(second.code, shared, "preset"));
  const origin = "https://example.org";
  assert.equal(joinLink(origin, "ABC234"), origin + "/join#code=ABC-234");
  const invite = bandMessage(origin, { ...stage, name: "Main show" });
  const paragraphs = invite.split("\n\n");
  assert.match(paragraphs[0], /^iPhone \/ iPad · /);
  for (const m of stage.mixes) {
    assert.equal(invite.includes(joinLink(origin, m.code)), m.enabled);
    assert.equal(invite.includes(displayCode(m.code)), m.enabled);
    const entry =
      m.name.trim() +
      " · " +
      displayCode(m.code) +
      "\n" +
      joinLink(origin, m.code);
    assert.equal(paragraphs.includes(entry), m.enabled);
  }
  assert.deepEqual(paragraphs.slice(-4), [
    "Whole band · " +
      displayCode(stage.bandCode) +
      "\n" +
      joinLink(origin, stage.bandCode),
    "The whole-band link lets you pick your name.",
    "Keep this message within the band. The links give access to the mixes and any shared Wi-Fi details.",
    "If the engineer is running MonitorPilot Bridge, use your personal link and tap Connect via cloud. For direct control in the mobile app, join the mixer Wi-Fi in Settings and tap Connect to mixer."
  ]);
  assert.ok(
    !invite.includes(stage.network.password) &&
      !invite.includes(stage.network.ssid)
  );
  assert.ok(!invite.includes(disabled.name));
});

await test("full 16-mix picker and maximum-size WING read stay inside native limits", async () => {
  const stage = initialStage();
  stage.channels.forEach(c => {
    c.visible = true;
    c.name = "🎤".repeat(12);
  });
  stage.mixes = Array.from({ length: 16 }, (_, i) => ({
    ...initialStage().mixes[0],
    number: i + 1
  }));
  const all = projections(stage);
  const band = unseal(stage.bandCode, all.get(stage.bandCode).payload);
  assert.equal(band.layouts.length, 16);
  const layout = band.layouts[15];
  layout.network.ip = "192.168.0.14";
  assert.equal(layout.channels.length, 63);
  const map = parameters(layout);
  assert.equal(map.size, 177);
  for (const key of [
    "/ch/40/send/16/pan",
    "/aux/8/send/16/lvl",
    "/aux/8/send/16/pan",
    "/bus/1/send/16/on",
    "/bus/15/send/16/lvl"
  ])
    assert.ok(map.has(key));
  assert.ok(!map.has("/bus/1/send/16/pan"));
  assert.throws(
    () => parameters({ ...layout, channels: [{ id: "bus16" }] }),
    /itself/
  );
  const mixer = new DemoMixerAdapter(layout);
  mixer.setChannelPan("bus16", "bus1", 50);
  mixer.setChannelPan("bus16", "aux8", -50);
  assert.equal(mixer.read("bus16").sends.bus1.pan, 0);
  assert.equal(mixer.read("bus16").sends.aux8.pan, -50);
  const calls = [];
  let deliver;
  const transport = {
    open: async () => {},
    close: async () => {},
    addListener: async (_, fn) => {
      deliver = fn;
      return { remove: async () => {} };
    },
    send: async ({ packets }) => {
      calls.push(packets.length);
      for (const item of packets) {
        const path = atob(item).split("\0")[0];
        assert.equal(packet(path), item);
        deliver({ data: btoa(atob(item) + ",sff" + "\0".repeat(16)) });
      }
    }
  };
  const link = await connectWing(
    layout,
    new AbortController().signal,
    assert.fail,
    assert.fail,
    transport
  );
  link.close();
  assert.ok(calls.every(n => n <= 128));
  assert.equal(
    calls.reduce((a, b) => a + b),
    178 // The standard controls plus one read-only EQ model probe.
  );
});
