import { newToken, seal, unseal, roomId, roomSecret } from "./session.js";
import { parameters } from "./wing.js";
import { eqParameters } from "./eq.js";

// Transport contract: open(roomId, signal, onLost) returns
// { epoch, uid, now(), exchange(envelope), close() }. One request at a time.
// Room and parameter indexes are scoped to one published personal mix revision.
export { roomId };
export const lifetime = 3000;
function key(direction, epoch, uid) {
  return "wing-room-v1:" + direction + ":" + epoch + ":" + uid;
}
function valid(param, value) {
  return (
    param &&
    Number.isFinite(value) &&
    value >= param.min &&
    value <= param.max &&
    (param.max !== 1 || Number.isInteger(value))
  );
}
function assert(ok) {
  if (!ok) throw Error("Invalid cloud exchange");
}

export async function connectRoom(
  { code, layout, band },
  signal,
  offline,
  open
) {
  assert(!band);
  const secret = roomSecret(code);
  const params = [...parameters(layout).values()];
  let closed = false,
    transport,
    snapshot,
    token,
    busy = false,
    desired,
    initial;
  function close() {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", close);
    transport?.close();
  }
  function lost() {
    if (closed) return;
    close();
    if (snapshot) offline();
  }
  async function request(changes, at = transport.now()) {
    const { epoch, uid } = transport;
    assert(transport.now() - at < lifetime);
    const id = newToken();
    const payload = seal(
      secret,
      { at, id, version: layout.version, token, changes, eq: changes === null },
      key("request", epoch, uid)
    );
    const result = await transport.exchange({ at, epoch, payload });
    const response = unseal(secret, result, key("reply", epoch, uid));
    assert(!closed && response.id === id && response.token);
    token = response.token;
    return response.values;
  }
  // Only retain the latest local position while a previous gesture is in flight.
  async function flush() {
    if (busy || closed || !snapshot) return;
    busy = true;
    try {
      while (desired && !closed) {
        const { next, at } = desired;
        desired = null;
        const changes = [];
        params.forEach((param, index) => {
          const value = param.read(next);
          if (value !== param.read(snapshot)) {
            assert(valid(param, value));
            changes.push([index, value]);
          }
        });
        if (changes.length) await request(changes, at);
        snapshot = next;
      }
    } catch {
      lost();
    } finally {
      busy = false;
    }
  }
  try {
    transport = await open(roomId(code), signal, lost);
    if (signal.aborted || closed) {
      transport.close();
      throw Error("Cancelled");
    }
    signal.addEventListener("abort", close, { once: true });
    initial = await request(null);
    assert(Array.isArray(initial));
    const eq = initial.length > params.length;
    if (eq) params.push(...eqParameters(layout).params.values());
    assert(
      initial.length === params.length &&
        params.every((param, i) => valid(param, initial[i]))
    );
    return {
      cloud: true,
      eq,
      read(state) {
        params.forEach((param, i) => param.apply(state, initial[i]));
        snapshot = structuredClone(state);
        return state;
      },
      push(next) {
        if (closed || !snapshot) return;
        desired = { next, at: transport.now() };
        void flush();
      },
      close
    };
  } catch (error) {
    close();
    throw error;
  }
}

// The bridge owns the mapping. No OSC paths, addresses or bus numbers from the client.
export function roomHandler({ code, layout, epoch, now, desk, active }) {
  const base = [...parameters(layout)];
  const eq = eqParameters(layout);
  const params = [...base, ...eq.params];
  const secret = roomSecret(code);
  const peers = new Map();
  let reading,
    readingEQ,
    writing = false;
  async function readEQ() {
    try {
      if ((await desk.read([eq.model]))[0] !== "STD") return [];
      const values = await desk.read([...eq.params.keys()]);
      if (
        values.length === eq.params.size &&
        [...eq.params.values()].every((p, i) => valid(p, values[i]))
      )
        return values;
    } catch {
      // Optional: a desk without STD EQ must still serve the mix.
    }
    return [];
  }
  async function handle(uid, envelope) {
    const { at, payload } = envelope;
    const fresh = () => active() && now() - at < lifetime && at - now() < 1000;
    assert(envelope.epoch === epoch && Number.isSafeInteger(at) && fresh());
    const message = unseal(secret, payload, key("request", epoch, uid));
    const { id, version, changes, token } = message;
    assert(
      message.at === at && version === layout.version && typeof id === "string"
    );
    const peer = peers.get(uid);
    // One-use challenges make replays invalid even within the expiry window.
    if (changes !== null) assert(peer && peer.token === token);
    peers.delete(uid);
    assert(!writing);
    if (changes !== null) {
      assert(!reading && !readingEQ);
      writing = true;
    }
    try {
      let values;
      const paths = params.map(([path]) => path);
      const next = { token: newToken() };
      peers.set(uid, next);
      const current = () => fresh() && peers.get(uid) === next;
      if (changes === null) {
        // Musicians joining together share this one outstanding WING read.
        reading ??= desk.read(paths.slice(0, base.length)).finally(() => {
          reading = null;
        });
        if (message.eq === true)
          readingEQ ??= readEQ().finally(() => {
            readingEQ = null;
          });
        const [mix, extra] = await Promise.all([
          reading,
          message.eq === true ? readingEQ : []
        ]);
        assert(
          mix.length === base.length &&
            base.every(([, param], i) => valid(param, mix[i]))
        );
        values = mix.concat(extra);
        next.values = values;
      } else {
        assert(
          Array.isArray(changes) &&
            changes.length &&
            changes.length <= params.length
        );
        const seen = new Set();
        const writes = changes.map(([i, value]) => {
          assert(
            Number.isInteger(i) &&
              i < peer.values.length &&
              !seen.has(i) &&
              valid(params[i]?.[1], value)
          );
          seen.add(i);
          return [paths[i], value];
        });
        const keys = writes.map(([path]) => path);
        if (changes.some(([i]) => i >= base.length))
          assert((await desk.read([eq.model]))[0] === "STD");
        const before = await desk.read(keys);
        // Reject stale positions if front of house or another device changed them.
        assert(
          changes.every(([i], n) => before[n] === peer.values[i]) && current()
        );
        await desk.write(writes, current);
        const after = await desk.read(keys);
        next.values = peer.values.slice();
        changes.forEach(([i, value], n) => {
          assert(
            valid(params[i][1], after[n]) &&
              Math.abs(after[n] - value) <
                (params[i][1].tolerance?.(value) ?? 0.11)
          );
          next.values[i] = after[n];
        });
      }
      assert(current());
      return seal(
        secret,
        { id, token: next.token, values },
        key("reply", epoch, uid)
      );
    } finally {
      if (changes !== null) writing = false;
    }
  }
  return { handle, forget: uid => peers.delete(uid) };
}
