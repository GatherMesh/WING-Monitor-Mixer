import test from "node:test";
import assert from "node:assert/strict";
import {
  balancePeers,
  DemoMixerAdapter,
  defaultGroups
} from "../public/design/mixer-adapter.js";

function channels(mixer, ids) {
  const { sends } = mixer.read("bus1");
  return ids.map(id => {
    const { level } = sends[id];
    return {
      level,
      set: value => mixer.setChannelLevel("bus1", id, value)
    };
  });
}

await test("a 3 dB drag moves each of ten other faders by 3 dB in the opposite direction", () => {
  const mixer = new DemoMixerAdapter();
  const ids = Array.from({ length: 10 }, (_, i) => i + 2);
  const peers = channels(mixer, ids);
  const before = mixer.read("bus1");
  for (const delta of [3, -3, 0]) {
    balancePeers(peers, delta);
    const expected = structuredClone(before);
    for (const id of ids) expected.sends[id].level -= delta;
    assert.deepEqual(mixer.read("bus1"), expected);
    assert.deepEqual(mixer.read("bus3"), before);
  }
});

await test("each channel stops independently at its limits and returns to its starting level", () => {
  const mixer = new DemoMixerAdapter();
  mixer.setChannelLevel("bus1", 1, -89.9);
  mixer.setChannelLevel("bus1", 2, 10);
  const peers = channels(mixer, [1, 2, 3]);
  const before = mixer.read("bus1");
  const levels = () => [1, 2, 3].map(id => mixer.send("bus1", id).level);
  balancePeers(peers, 0.6);
  assert.deepEqual(levels(), [-90, 9.4, -11.6]);
  balancePeers(peers, -1);
  assert.deepEqual(levels(), [-88.9, 10, -10]);
  balancePeers(peers, 0);
  assert.deepEqual(mixer.read("bus1"), before);
});

await test("a limited group retains its internal balance without affecting other groups", () => {
  const mixer = new DemoMixerAdapter();
  const [voice, vocals] = defaultGroups;
  mixer.setChannelLevel("bus1", 3, 9.5);
  const before = mixer.read("bus1");
  const peers = [voice, vocals].map(group => ({
    level: before.groups[group.id].level,
    set: value => mixer.setGroupLevel("bus1", group, value)
  }));
  balancePeers(peers, -2);
  const { sends } = mixer.read("bus1");
  assert.equal(sends[1].level, before.sends[1].level + 2);
  assert.equal(sends[2].level, before.sends[2].level + 0.5);
  assert.equal(sends[3].level, 10);
  for (let i = 1; i <= 50; i++) balancePeers(peers, i / 10);
  balancePeers(peers, 0);
  assert.deepEqual(mixer.read("bus1"), before);
});
