import { canPan } from "./sources.js";
import { flatEQ, checkedEQ } from "./eq.js";
// UI contract: listBuses(), read(busId), setGroupLevel(), setGroupPan(),
// Shared state for practice, plans and live mixes. Only wing.js sends commands.
export const channels = [
  [1, "Lead vocal"],
  [2, "Backing vocal L"],
  [3, "Backing vocal R"],
  [4, "Acoustic guitar"],
  [5, "Bass DI"],
  [6, "Electric guitar L"],
  [7, "Electric guitar R"],
  [8, "Keys · stereo"],
  [9, "Kick in"],
  [10, "Kick out"],
  [11, "Snare top"],
  [12, "Snare bottom"],
  [13, "Hi-hat"],
  [14, "Rack tom"],
  [15, "Floor tom"],
  [16, "Overhead L"],
  [17, "Overhead R"],
  [18, "Drum room"]
].map(([id, name]) => ({ id, name }));

export const defaultGroups = [
  {
    id: "voice",
    name: "Lead vocal",
    hint: "A little more you",
    icon: "mic",
    color: "#51b7ff",
    members: [1],
    level: -3,
    pan: 0
  },
  {
    id: "vocals",
    name: "Backing vocals",
    hint: "The harmonies",
    icon: "voices",
    color: "#b393ff",
    members: [2, 3],
    level: -9,
    pan: 0
  },
  {
    id: "drums",
    name: "Drums",
    hint: "The whole kit",
    icon: "drum",
    color: "#ff9850",
    members: [9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
    level: -6,
    pan: 0
  },
  {
    id: "bass",
    name: "Bass",
    hint: "The low end",
    icon: "bass",
    color: "#70dc86",
    members: [5],
    level: -8,
    pan: 0
  },
  {
    id: "guitar",
    name: "Guitars",
    hint: "Acoustic + electric",
    icon: "guitar",
    color: "#ff7293",
    members: [4, 6, 7],
    level: -11,
    pan: -15
  },
  {
    id: "keys",
    name: "Keys",
    hint: "Piano + textures",
    icon: "keys",
    color: "#45d9d2",
    members: [8],
    level: -14,
    pan: 15
  }
];

const buses = [
  {
    id: "bus1",
    name: "Alex",
    detail: "Lead vocal",
    number: "01",
    stereo: true,
    type: "In-ear mix"
  },
  {
    id: "bus3",
    name: "Sam",
    detail: "Guitar",
    number: "03",
    stereo: true,
    type: "In-ear mix"
  },
  {
    id: "bus5",
    name: "Jordan",
    detail: "Bass",
    number: "05",
    stereo: true,
    type: "In-ear mix"
  },
  {
    id: "bus7",
    name: "Casey",
    detail: "Drums",
    number: "07",
    stereo: true,
    type: "In-ear mix"
  },
  {
    id: "bus9",
    name: "Front wedge",
    detail: "Shared stage mix",
    number: "09",
    stereo: false,
    type: "Mono foldback"
  }
];

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
function bounded(value, min, max) {
  if (!Number.isFinite(value))
    throw new TypeError("Mixer values must be finite");
  return clamp(value, min, max);
}

// Apply the full inverse move from each starting level. The individual
// setters enforce channel and group limits independently.
export function balancePeers(peers, delta) {
  for (const peer of peers)
    peer.set(Math.round((peer.level - delta) * 10) / 10);
}

export class DemoMixerAdapter {
  constructor(layout) {
    this.buses = layout ? [layout.bus] : buses;
    this.groups = layout ? layout.groups : defaultGroups;
    this.channels = layout ? layout.channels : channels;
    this.states = new Map();
  }
  listBuses() {
    return structuredClone(this.buses);
  }
  state(busId) {
    if (!this.buses.some(bus => bus.id === busId))
      throw new Error("Unknown mix bus");
    if (!this.states.has(busId)) this.reset(busId);
    return this.states.get(busId);
  }
  reset(busId) {
    if (!this.buses.some(bus => bus.id === busId))
      throw new Error("Unknown mix bus");
    this.states.set(busId, {
      master: -6,
      masterPan: 0,
      eq: flatEQ(),
      muted: false,
      groups: Object.fromEntries(
        this.groups.map(group => [
          group.id,
          { level: group.level ?? 0, pan: group.pan ?? 0, muted: false }
        ])
      ),
      // Each send has a different starting balance. A group fader adds the
      // same dB offset to each member instead of flattening that balance.
      sends: Object.fromEntries(
        this.channels.map(channel => {
          const group = this.groups.find(group =>
            group.members.includes(channel.id)
          );
          return [
            channel.id,
            {
              level:
                group?.level == null
                  ? -12
                  : group.level - (group.members.indexOf(channel.id) % 5) * 2,
              muted: false,
              pan: this.buses.find(bus => bus.id === busId).stereo
                ? (group?.pan ?? 0)
                : 0
            }
          ];
        })
      )
    });
  }
  read(busId) {
    return structuredClone(this.state(busId));
  }
  restore(busId, snapshot) {
    this.state(busId);
    this.states.set(busId, structuredClone(snapshot));
  }
  setGroupLevel(busId, group, value) {
    const state = this.state(busId),
      current = state.groups[group.id];
    value = bounded(value, -90, 6);
    const sends = group.members.map(id => state.sends[id]);
    // The loudest send still limits upward travel.
    const delta = Math.min(
      value - current.level,
      ...sends.map(s => 10 - s.level)
    );
    // Avoid accumulating floating-point noise across fractional group moves.
    // Even tiny differences look like new edits to the live desk.
    const round = level => Number(level.toFixed(10));
    for (const send of sends) {
      // Remember how far the group moved past silence so raising it
      // restores the original balance without bringing quiet sends in early.
      const level = round(send.level - (send.belowFloor ?? 0) + delta);
      send.level = Math.max(-90, level);
      if (level < -90) send.belowFloor = round(-90 - level);
      else delete send.belowFloor;
    }
    current.level = round(current.level + delta);
    return current.level;
  }
  setGroupPan(busId, group, value) {
    const state = this.state(busId);
    if (!this.buses.find(bus => bus.id === busId).stereo) return;
    value = bounded(value, -100, 100);
    const delta = value - state.groups[group.id].pan;
    for (const id of group.members.filter(canPan))
      state.sends[id].pan = clamp(state.sends[id].pan + delta, -100, 100);
    state.groups[group.id].pan = value;
  }
  setGroupMuted(busId, group, value) {
    this.state(busId).groups[group.id].muted = Boolean(value);
    for (const id of group.members) this.setChannelMuted(busId, id, value);
  }
  send(busId, channelId) {
    const send = this.state(busId).sends[channelId];
    if (!send) throw new Error("Unknown channel");
    return send;
  }
  setChannelLevel(busId, channelId, value) {
    const send = this.send(busId, channelId);
    send.level = bounded(value, -90, 10);
    delete send.belowFloor;
    return send.level;
  }
  setChannelPan(busId, channelId, value) {
    const send = this.send(busId, channelId);
    if (canPan(channelId) && this.buses.find(bus => bus.id === busId).stereo)
      send.pan = bounded(value, -100, 100);
  }
  setChannelMuted(busId, channelId, value) {
    this.send(busId, channelId).muted = Boolean(value);
  }
  setMasterPan(busId, value) {
    const state = this.state(busId);
    if (this.buses.find(bus => bus.id === busId).stereo)
      state.masterPan = bounded(value, -100, 100);
  }
  setMasterEQ(busId, eq) {
    this.state(busId).eq = checkedEQ(eq);
  }
  setMaster(busId, value, muted = this.state(busId).muted) {
    Object.assign(this.state(busId), {
      master: bounded(value, -90, 10),
      muted: Boolean(muted)
    });
  }
}
