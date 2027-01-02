import assert from "node:assert/strict";
import test from "node:test";
import {
  DemoMixerAdapter,
  defaultGroups
} from "../public/design/mixer-adapter.js";
import { MixHistory } from "../public/design/undo.js";

const bus = "bus1";
function setup() {
  const mixer = new DemoMixerAdapter();
  const history = new MixHistory();
  const read = () => mixer.read(bus);
  function edit(change) {
    history.begin(mixer, bus);
    change();
    history.finish(mixer, bus);
  }
  return { mixer, history, read, edit };
}

await test("repeated undo walks back EQ, mute, pan and a whole group drag in order", () => {
  const { mixer, history, read, edit } = setup();
  const drums = defaultGroups.find(g => g.id === "drums");
  const states = [read()];
  edit(() => {
    for (const level of [-12, -30, -90]) mixer.setGroupLevel(bus, drums, level);
  });
  states.push(read());
  edit(() => mixer.setChannelPan(bus, 2, 70));
  states.push(read());
  edit(() => mixer.setGroupMuted(bus, drums, true));
  states.push(read());
  edit(() => {
    const eq = read().eq;
    eq.bands[0].gain = -3;
    mixer.setMasterEQ(bus, eq);
  });
  while (states.length) {
    assert.equal(history.count, states.length);
    assert.equal(history.undo(mixer, bus), true);
    assert.deepEqual(read(), states.pop());
  }
  assert.equal(history.undo(mixer, bus), false);
});

await test("cancelled touches and unchanged edits preserve earlier history", () => {
  const { mixer, history, read, edit } = setup();
  const initial = read();
  edit(() => mixer.setMaster(bus, -9));
  const before = read();
  history.begin(mixer, bus);
  mixer.setChannelLevel(bus, 1, -8);
  history.begin(mixer, bus);
  mixer.setChannelPan(bus, 2, 20);
  assert.equal(history.undo(mixer, bus), false);
  mixer.restore(bus, before);
  history.cancel();
  edit(() => mixer.setMaster(bus, -9));
  assert.equal(history.count, 1);
  history.undo(mixer, bus);
  assert.deepEqual(read(), initial);
});

await test("a double tap undoes to the position before the first tap", () => {
  const { mixer, history, read, edit } = setup();
  const initial = read();
  edit(() => mixer.setMaster(bus, -22));
  history.begin(mixer, bus, true);
  mixer.setMaster(bus, 0);
  history.finish(mixer, bus);
  assert.equal(history.count, 1);
  history.undo(mixer, bus);
  assert.deepEqual(read(), initial);
});

await test("history stays bounded and cannot cross buses or a fresh desk read", () => {
  const { mixer, history, read, edit } = setup();
  for (let i = 1; i <= 51; i++) edit(() => mixer.setMaster(bus, -i));
  assert.equal(history.count, 50);
  assert.equal(history.undo(mixer, "bus3"), false);
  for (let i = 0; i < 50; i++) history.undo(mixer, bus);
  assert.equal(read().master, -1);
  assert.equal(history.undo(mixer, bus), false);
  edit(() => mixer.reset(bus));
  history.clear();
  assert.equal(history.undo(mixer, bus), false);
});
