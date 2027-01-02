import { source, eligible, canPan } from "./sources.js";
import { registerPlugin } from "@capacitor/core";
import { validIP } from "./session.js";
import { eqParameters } from "./eq.js";
const udp = registerPlugin("WingLink");
const oscString = s => s.padEnd((s.length + 4) & ~3, "\0");
// WING OSC supports numeric strings in physical units (dB, pan, on/off).
export function packet(path, value) {
  return btoa(
    oscString(path) +
      (value === undefined ? "" : oscString(",s") + oscString(String(value)))
  );
}
export function reply(data) {
  const bytes = atob(data);
  const end = bytes.indexOf("\0");
  if (end < 1) return;
  const tags = (end + 4) & ~3;
  const type = bytes.slice(tags, tags + 4);
  if (type === ",s\0\0") {
    const stop = bytes.indexOf("\0", tags + 4);
    if (stop >= 0 && ((stop + 4) & ~3) === bytes.length)
      return [bytes.slice(0, end), bytes.slice(tags + 4, stop)];
    return;
  }
  if (type !== ",sff" && type !== ",sfi") return;
  const endText = bytes.indexOf("\0", tags + 8);
  if (endText === -1 || ((endText + 4) & ~3) + 8 !== bytes.length) return;
  const view = new DataView(
    Uint8Array.from(bytes.slice(-4), c => c.charCodeAt(0)).buffer
  );
  const value = type === ",sff" ? view.getFloat32(0) : view.getInt32(0);
  if (Number.isFinite(value)) {
    const path = bytes.slice(0, end);
    // OSC float32 rounds the lower Q limit slightly below 0.44.
    return [
      path,
      path.endsWith("q") && value === Math.fround(0.44) ? 0.44 : value
    ];
  }
}
export function parameters({ bus, channels }) {
  const n = Number(bus.number);
  if (!Number.isInteger(n) || n < 1 || n > 16) throw Error("Invalid bus");
  const map = new Map();
  function strip(prefix, id) {
    const master = id === null;
    const field = (key, path, min, max, decode, encode) => {
      map.set(prefix + path, {
        min,
        max,
        read: s => encode((master ? s : s.sends[id])[key]),
        apply: (s, v) => {
          const target = master ? s : s.sends[id];
          const value = decode(v);
          if (key === "level" && value !== target.level)
            delete target.belowFloor;
          target[key] = value;
        }
      });
    };
    field(
      master ? "master" : "level",
      master ? "fdr" : "lvl",
      -144,
      10,
      x => Math.max(-90, Math.round(x * 10) / 10),
      x => (x <= -90 ? -144 : x)
    );
    field(
      "muted",
      master ? "mute" : "on",
      0,
      1,
      x => (master ? !!x : !x),
      x => Number(master ? x : !x)
    );
    if (bus.stereo && (master || canPan(id)))
      field(master ? "masterPan" : "pan", "pan", -100, 100, Math.round, Number);
  }
  strip("/bus/" + n + "/", null);
  for (const { id } of channels) {
    const { type, number } = source(id);
    if (!eligible({ id }, n)) throw Error("A bus cannot feed itself");
    strip("/" + type + "/" + number + "/send/" + n + "/", id);
  }
  return map;
}
export async function connectWing(
  layout,
  signal,
  offline,
  onchange,
  transport = udp,
  editing = () => false
) {
  if (!validIP(layout.network.ip)) throw Error("Invalid IP");
  const params = parameters(layout),
    eq = eqParameters(layout),
    values = new Map(),
    seen = new Map(),
    pending = new Map(),
    sent = new Map();
  let closed = false,
    dirty = false,
    standard = false,
    eqReady = false,
    checkingEQ = false,
    poll,
    flush,
    subscription,
    opened = false,
    lastReply,
    snapshot;
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(poll);
    clearInterval(flush);
    signal.removeEventListener("abort", close);
    subscription?.remove().catch(() => {});
    if (opened) transport.close().catch(() => {});
  }
  function failed() {
    if (closed) return;
    close();
    if (snapshot) offline();
  }
  function receive({ data }) {
    if (closed) return;
    const parsed = reply(data);
    if (!parsed) return;
    const [key, value] = parsed;
    if (key === eq.model) {
      standard = value === "STD";
      if (eqReady && !standard) failed();
      if (standard && (eqReady || !snapshot)) seen.set(key, Date.now());
      checkingEQ = false;
      return;
    }
    const param = params.get(key);
    if (
      !param ||
      !Number.isFinite(value) ||
      value < param.min ||
      value > param.max ||
      (param.max === 1 && !Number.isInteger(value))
    )
      return;
    lastReply = Date.now();
    seen.set(key, lastReply);
    if (pending.has(key) || lastReply - (sent.get(key) ?? -Infinity) < 500)
      return;
    if (snapshot && value !== values.get(key)) dirty = true;
    values.set(key, value);
  }
  function read(state) {
    for (const [key, param] of params) param.apply(state, values.get(key));
    snapshot = structuredClone(state);
    return state;
  }
  function push(next) {
    if (closed || !snapshot) return;
    if (stale()) return failed();
    let changedEQ = false;
    for (const [key, param] of params) {
      const value = param.read(next);
      if (
        value !== param.read(snapshot) &&
        Number.isFinite(value) &&
        value >= param.min &&
        value <= param.max
      ) {
        pending.set(key, value);
        if (eq.params.has(key)) changedEQ = true;
      }
    }
    snapshot = next;
    if (changedEQ) {
      checkingEQ = true;
      void send([packet(eq.model)]);
    }
  }
  function stale() {
    const now = Date.now();
    return (
      now - lastReply > 2500 || [...seen.values()].some(t => now - t > 4500)
    );
  }
  async function send(batch) {
    if (closed) return;
    try {
      // The native bridge limits packets per call.
      for (let i = 0; i < batch.length && !closed; i += 96)
        await transport.send({ packets: batch.slice(i, i + 96) });
    } catch {
      failed();
    }
  }
  try {
    subscription = await transport.addListener("packet", receive);
    if (signal.aborted) throw Error();
    signal.addEventListener("abort", close, { once: true });
    opened = true;
    await transport.open({ ip: layout.network.ip });
    for (
      let attempt = 0;
      attempt < 8 && values.size !== params.size;
      attempt++
    ) {
      if (signal.aborted || closed) throw Error();
      const missing = Array.from(params.keys()).filter(k => !values.has(k));
      await send([...missing, eq.model].map(k => packet(k)));
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    if (closed || signal.aborted || values.size !== params.size)
      throw Error("Incomplete read");
    if (standard) {
      for (const [path, param] of eq.params) params.set(path, param);
      for (
        let i = 0;
        i < 3 && standard && !closed && values.size < params.size;
        i++
      ) {
        await send(
          [...eq.params.keys()].filter(k => !values.has(k)).map(k => packet(k))
        );
        await new Promise(resolve => setTimeout(resolve, 180));
      }
      if (closed || signal.aborted) throw Error("Cancelled");
      eqReady = standard && values.size === params.size;
    }
    if (!eqReady) {
      seen.delete(eq.model);
      for (const path of eq.params.keys()) {
        params.delete(path);
        seen.delete(path);
      }
    }
    const queries = Array.from(params.keys(), key => packet(key));
    if (eqReady) queries.unshift(packet(eq.model));
    flush = setInterval(() => {
      // Coalesce the incoming OSC burst without waiting another poll cycle.
      if (dirty && !pending.size && !editing()) {
        dirty = false;
        const prev = snapshot;
        const next = read(structuredClone(prev));
        if (JSON.stringify(next) !== JSON.stringify(prev)) onchange(next);
      }
      if (!pending.size || checkingEQ) return;
      if (stale()) return failed();
      const batch = [];
      for (const [key, value] of pending) {
        batch.push(packet(key, value));
        values.set(key, value);
        sent.set(key, Date.now());
      }
      pending.clear();
      void send(batch);
    }, 65);
    poll = setInterval(() => {
      if (stale()) return failed();
      void send(queries);
    }, 850);
    return { read, push, close, eq: eqReady };
  } catch (e) {
    close();
    throw e;
  }
}
