// Run: node public/design/mixer-adapter.test.mjs
import assert from "node:assert/strict";
import { DemoMixerAdapter, defaultGroups } from "./mixer-adapter.js";

const mixer = new DemoMixerAdapter();
const drums = defaultGroups.find(group => group.id === "drums");
const before = mixer.read("bus1");
mixer.setGroupLevel("bus1", drums, -2);
const after = mixer.read("bus1");
for (const id of drums.members)
  assert.equal(after.sends[id].level, before.sends[id].level + 4);
assert.equal(
  after.sends[1].level,
  before.sends[1].level,
  "Other controls stay unchanged"
);
assert.deepEqual(mixer.read("bus3"), before, "Other buses stay unchanged");
mixer.setGroupMuted("bus1", drums, true);
mixer.setGroupMuted("bus1", drums, false);
assert.deepEqual(mixer.read("bus1").sends, after.sends, "Mute retains the mix");
mixer.setGroupPan("bus9", drums, 50);
assert.equal(mixer.read("bus9").groups.drums.pan, 0, "Mono buses do not pan");
mixer.restore("bus1", before);
assert.deepEqual(mixer.read("bus1"), before, "Undo restores the whole mix");
assert.throws(() => mixer.setGroupLevel("bus1", drums, NaN), TypeError);
assert.throws(() => mixer.read("missing"), /Unknown mix bus/);
const nearLimit = mixer.read("bus1");
nearLimit.sends[drums.members[0]].level = 9;
mixer.restore("bus1", nearLimit);
mixer.setGroupLevel("bus1", drums, 6);
for (const id of drums.members)
  assert.equal(
    mixer.read("bus1").sends[id].level,
    nearLimit.sends[id].level + 1,
    "Group stops together at the first send limit"
  );
console.log(
  "Demo adapter checks passed: relative levels, bus isolation, mute, mono, undo and validation."
);

// The MIX layer changes the same sends used by MCAs, on the selected bus only.
mixer.restore("bus1", before);
mixer.setChannelLevel("bus1", 9, -18);
mixer.setGroupLevel("bus1", drums, -2);
assert.equal(mixer.read("bus1").sends[9].level, -14);
assert.equal(mixer.read("bus3").sends[9].level, before.sends[9].level);
mixer.setChannelPan("bus1", 9, 25);
assert.equal(mixer.read("bus1").sends[9].pan, 25);
mixer.setChannelMuted("bus1", 9, true);
assert.equal(mixer.read("bus1").sends[9].muted, true);
mixer.setMasterPan("bus1", -30);
assert.equal(mixer.read("bus1").masterPan, -30);
mixer.setChannelPan("bus9", 9, 25);
mixer.setMasterPan("bus9", -30);
assert.equal(mixer.read("bus9").sends[9].pan, 0);
assert.equal(mixer.read("bus9").masterPan, 0);
assert.throws(() => mixer.setChannelLevel("bus1", 999, -3), /Unknown channel/);
console.log(
  "MIX/MCA shared sends, channel controls and master pan checks passed."
);

// A group can raise an individual send above +6 dB. Direct channel edits
// must be able to reach the same limit without changing adjacent sends.
mixer.reset("bus1");
mixer.setChannelLevel("bus1", 9, 5);
mixer.setGroupLevel("bus1", drums, 0);
assert.equal(mixer.read("bus1").sends[9].level, 10);
const other = mixer.read("bus1").sends[10].level;
assert.equal(mixer.setChannelLevel("bus1", 9, 9.5), 9.5);
assert.equal(mixer.setChannelLevel("bus1", 9, 11), 10);
assert.equal(mixer.read("bus1").sends[10].level, other);
