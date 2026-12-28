import { sources } from "../public/design/sources.js";
import {
  channels,
  defaultGroups,
  DemoMixerAdapter
} from "../public/design/mixer-adapter.js";
import {
  newCode,
  validCode,
  roomId,
  roomSecret,
  sessionId,
  seal,
  forMix,
  validIP,
  presetAccess
} from "../public/design/session.js";
export function upgradeStage(stage) {
  if (!validCode(stage.bandCode)) stage.bandCode = newCode();
  for (const mix of stage.mixes) if (!validCode(mix.code)) mix.code = newCode();
  const have = new Set(stage.channels.map(c => c.id));
  for (const { id, label } of sources)
    if (!have.has(id))
      stage.channels.push({ id, name: label, visible: false, group: "" });
  return stage;
}
export function initialStage() {
  return upgradeStage({
    version: 0,
    network: { ssid: "", password: "", ip: "" },
    groups: defaultGroups.map(({ id, name, color, icon }) => ({
      id,
      name,
      color,
      icon,
      visible: true
    })),
    channels: Array.from({ length: 40 }, (_, i) => ({
      id: i + 1,
      name: channels[i]?.name || "Channel " + (i + 1),
      visible: !!channels[i],
      group: defaultGroups.find(g => g.members.includes(i + 1))?.id || ""
    })),
    mixes: new DemoMixerAdapter().listBuses().map(b => ({
      number: Number(b.number),
      name: b.name,
      stereo: b.stereo,
      code: newCode(),
      hidden: [],
      enabled: true
    }))
  });
}
export function projections(stage) {
  const result = new Map();
  if (stage.network.ip && !validIP(stage.network.ip))
    throw new Error("Use a private IPv4 address for the desk.");
  if (stage.network.password && !stage.network.ssid)
    throw new Error("Add the Wi-Fi name before sharing a password.");
  for (const rows of [stage.channels, stage.groups, stage.mixes]) {
    for (const row of rows)
      if (!row.name.trim())
        throw new Error("Every channel, group and mix needs a name.");
  }
  if (new Set(stage.mixes.map(m => m.number)).size !== stage.mixes.length)
    throw new Error("Choose a different bus for each mix.");
  if (
    stage.mixes.some(
      m => !Number.isInteger(m.number) || m.number < 1 || m.number > 16
    )
  )
    throw Error("Choose a bus from 1 to 16.");
  const layouts = [];
  for (const mix of stage.mixes.filter(m => m.enabled)) {
    if (mix.code === stage.bandCode || result.has(mix.code))
      throw Error("Mix codes must be unique.");
    const layout = forMix(stage, mix);
    result.set(mix.code, { payload: seal(mix.code, layout) });
    layouts.push({ ...layout, preset: presetAccess(mix.code) });
  }
  if (layouts.length)
    result.set(stage.bandCode, {
      payload: seal(stage.bandCode, { version: stage.version, layouts })
    });
  return result;
}

// One atomic RTDB update replaces the encrypted band route and all host grants.
export function bridgeConfig(stage) {
  const { version, bandCode } = stage;
  const proof = sessionId("wing-host:" + bandCode + ":" + version);
  const mixes = stage.mixes
    .filter(m => m.enabled)
    .map(m => {
      const { bus, channels } = forMix(stage, m);
      return {
        room: roomId(m.code),
        secret: roomSecret(m.code),
        bus: { number: bus.number, stereo: bus.stereo },
        channels: channels.map(({ id }) => ({ id }))
      };
    });
  const payload = seal(
    bandCode,
    { version, ip: stage.network.ip, mixes, proof },
    "bridge"
  );
  return {
    version,
    bands: { [sessionId("wing-band:" + bandCode)]: payload },
    rooms: Object.fromEntries(mixes.map(m => [m.room, proof]))
  };
}
