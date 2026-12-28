import test from "node:test";
import assert from "node:assert/strict";
import {
  balancePeers,
  DemoMixerAdapter,
  defaultGroups,
  groupTravel
} from "../public/design/mixer-adapter.js";

function channels(mixer, ids) {
  const { sends } = mixer.read("bus1");
  return ids.map(id => {
    const { level } = sends[id];
    return {
      level,
      down: level + 90,
      up: 10 - level,
      set: value => mixer.setChannelLevel("bus1", id, value)
    };
  });
}

await test("a 10 dB move shares 1 dB each across ten other faders in either direction", () => {
  const mixer = new DemoMixerAdapter();
  const ids = Array.from({ length: 10 }, (_, i) => i + 2);
  const peers = channels(mixer, ids);
  const before = mixer.read("bus1");
  for (const delta of [10, -10, 0]) {
    balancePeers(peers, delta);
    const expected = structuredClone(before);
    for (const id of ids) expected.sends[id].level -= delta / 10;
    assert.deepEqual(mixer.read("bus1"), expected);
    assert.deepEqual(mixer.read("bus3"), before);
  }
});

await test("small moves keep the total at desk precision and redistribute at limits", () => {
  const mixer = new DemoMixerAdapter();
  mixer.setChannelLevel("bus1", 1, -89.9);
  mixer.setChannelLevel("bus1", 2, 10);
  const peers = channels(mixer, [1, 2, 3]);
  const before = mixer.read("bus1");
  const levels = () => [1, 2, 3].map(id => mixer.send("bus1", id).level);
  balancePeers(peers, 0.6);
  assert.deepEqual(levels(), [-90, 9.7, -11.2]);
  balancePeers(peers, -1);
  assert.deepEqual(levels(), [-89.4, 10, -10.5]);
  balancePeers(peers, 0);
  assert.deepEqual(mixer.read("bus1"), before);
});

await test("a limited group passes the remaining change to its peers without flattening sends", () => {
  const mixer = new DemoMixerAdapter();
  const [voice, vocals] = defaultGroups;
  mixer.setChannelLevel("bus1", 3, 9.5);
  const before = mixer.read("bus1");
  const peers = [voice, vocals].map(group => ({
    level: before.groups[group.id].level,
    ...groupTravel(before, group),
    set: value => mixer.setGroupLevel("bus1", group, value)
  }));
  balancePeers(peers, -2);
  const { sends } = mixer.read("bus1");
  assert.equal(sends[1].level, before.sends[1].level + 1.5);
  assert.equal(sends[2].level, before.sends[2].level + 0.5);
  assert.equal(sends[3].level, 10);
  for (let i = 1; i <= 50; i++) balancePeers(peers, i / 10);
  balancePeers(peers, 0);
  assert.deepEqual(mixer.read("bus1"), before);
});
