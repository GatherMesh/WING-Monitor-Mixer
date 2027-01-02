import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { initializeApp, deleteApp } from "firebase/app";
import {
  getAuth,
  connectAuthEmulator,
  signInAnonymously,
  GoogleAuthProvider,
  signInWithCredential
} from "firebase/auth";
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  getDocFromServer,
  writeBatch
} from "firebase/firestore";
import { get, ref, set } from "firebase/database";
import { firebaseOptions } from "../public/design/firebase-options.js";
import { realtime, joinRTDB } from "../public/design/rtdb.js";
import { connectRoom, roomId } from "../public/design/room.js";
import {
  displayCode,
  forMix,
  newCode,
  unseal
} from "../public/design/session.js";
import { DemoMixerAdapter } from "../public/design/mixer-adapter.js";
import { shared, syncBridge, newShow, publishShow } from "../portal/shows.js";
import { initialStage, bridgeConfig } from "../portal/stage.js";

assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST, "127.0.0.1:9014");
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8087");
const project = "demo-gathermesh";
const apps = [];
function account(name) {
  const app = initializeApp(firebaseOptions(true), name);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9297", { disableWarnings: true });
  const store = getFirestore(app);
  connectFirestoreEmulator(store, "127.0.0.1", 8087);
  return { auth, store };
}
async function seed(url, body, method = "PATCH") {
  const r = await fetch(url, {
    method: method === "PUT" ? "PUT" : "PATCH",
    headers: {
      Authorization: "Bearer owner",
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  assert.ok(r.ok, await r.text());
}
async function waitFor(predicate) {
  for (let i = 0; i < 160; i++) {
    if (await predicate()) return;
    await sleep(50);
  }
  throw Error("Timed out waiting for " + predicate);
}
const desk = createSocket("udp4");
const values = new Map(),
  writes = [],
  reads = [];
const stage = initialStage();
stage.version = 1;
stage.network.password = "secret";
stage.mixes[0].hidden = [1];
stage.mixes[1].number = 4;
stage.mixes[2].enabled = false;
let bridge, holdPath, held, laggingPath, pendingWrite, stuckPath;
const timeout = setTimeout(() => {
  bridge?.kill();
  process.exit(1);
}, 45000);
try {
  desk.bind(0, "127.0.0.1");
  await once(desk, "listening");
  desk.on("message", (data, remote) => {
    const path = data.toString("ascii", 0, data.indexOf(0));
    const size = (path.length + 4) & ~3;
    if (data.length > size) {
      assert.equal(data.toString("ascii", size, size + 2), ",s");
      const v = Number.parseFloat(data.toString("ascii", size + 4));
      writes.push([path, v]);
      if (path === stuckPath) return;
      if (path === laggingPath) pendingWrite = v;
      else values.set(path, v);
      return;
    }
    reads.push(path);
    if (path.endsWith("/eq/mdl")) {
      const model = path.startsWith("/bus/1/") ? "STD" : "E88";
      desk.send(
        Buffer.concat([data, Buffer.from(",s\0\0" + model + "\0")]),
        remote.port,
        remote.address
      );
      return;
    }
    const tail = Buffer.alloc(20);
    tail.write(",sff");
    tail.write("0", 8);
    const initial = /\/eq\/\df$/.test(path)
      ? 1000
      : /\/eq\/\dq$/.test(path)
        ? 1
        : 0;
    tail.writeFloatBE(values.get(path) ?? initial, 16);
    // The first query after a write can still see the previous value.
    if (path === laggingPath && pendingWrite !== undefined) {
      values.set(path, pendingWrite);
      pendingWrite = undefined;
    }
    const respond = () =>
      desk.send(Buffer.concat([data, tail]), remote.port, remote.address);
    if (path === holdPath) held = respond;
    else respond();
  });
  const base =
    "http://127.0.0.1:8087/v1/projects/" +
    project +
    "/databases/(default)/documents/";
  const enabled = { fields: { enabled: { booleanValue: true } } };
  const admin = account("admin");
  const adminEmail = "admin@example.test";
  await seed(base + "admins/" + adminEmail, enabled);
  await signInWithCredential(
    admin.auth,
    GoogleAuthProvider.credential(
      JSON.stringify({ sub: "admin", email: adminEmail, email_verified: true })
    )
  );
  const publisher = realtime(admin.auth.app, null, true);
  await seed(
    "http://127.0.0.1:9014/publishers/" +
      admin.auth.currentUser.uid +
      ".json?ns=" +
      project +
      "-default-rtdb",
    true,
    "PUT"
  );
  async function publish() {
    const batch = writeBatch(admin.store);
    batch.set(doc(admin.store, "private/stage"), stage);

    await batch.commit();
    await syncBridge(admin.store, ref(publisher, "published"), shared, stage);
  }
  await publish();
  const client = account("musician");
  await signInAnonymously(client.auth);
  await assert.rejects(getDocFromServer(doc(client.store, "private/bridge")));
  await assert.rejects(getDocFromServer(doc(client.store, "private/stage")));
  const cfg = bridgeConfig(stage);
  const route = unseal(stage.bandCode, Object.values(cfg.bands)[0], "bridge");
  assert.ok(!JSON.stringify(route).includes(stage.mixes[0].code));
  assert.equal(route.mixes.length, 4);
  assert.ok(!("password" in route));
  const db = realtime(client.auth.app, null, true);
  await assert.rejects(get(ref(db, "published")));
  await assert.rejects(set(ref(db, "published"), { ...cfg, version: 2 }));
  await assert.rejects(
    set(ref(db, "rooms/" + roomId(stage.mixes[0].code)), {
      owner: client.auth.currentUser.uid,
      epoch: "bad",
      proof: "wrong"
    })
  );
  const invalid = spawn(
    "bridge/rust/target/debug/monitorpilot-bridge",
    ["--check"],
    {
      env: {
        ...process.env,
        WING_EMULATOR: "1",
        WING_BAND_CODE: stage.mixes[0].code
      }
    }
  );
  assert.equal((await once(invalid, "exit"))[0], 1);
  const epoch = async code =>
    (await get(ref(db, "rooms/" + roomId(code) + "/epoch"))).val();
  let output = "";
  bridge = spawn("bridge/rust/target/debug/monitorpilot-bridge", [], {
    env: {
      ...process.env,
      WING_EMULATOR: "1",
      WING_BAND_CODE: displayCode(stage.bandCode).toLowerCase(),
      WING_TEST_PORT: String(desk.address().port)
    },
    stdio: ["ignore", "pipe", "inherit"]
  });
  bridge.stdout.on("data", buf => {
    output += buf;
    process.stdout.write(buf);
  });
  await waitFor(() => output.includes("Waiting for the admin"));
  assert.equal(reads.length, 0);
  stage.version++;
  stage.network.ip = "192.168.1.11";
  await publish();
  await waitFor(() => output.includes("Cloud rooms ready: 4"));
  for (const mix of stage.mixes)
    assert.equal(Boolean(await epoch(mix.code)), mix.enabled);
  assert.equal(reads.length, 0);
  let losses = 0;
  const requests = [];
  async function connect(index, feedback = false) {
    const mix = stage.mixes[index],
      layout = forMix(stage, mix);
    const musician = account(
      "phone-" + index + "-" + stage.version + "-" + apps.length
    );
    const { user } = await signInAnonymously(musician.auth);
    const phone = realtime(musician.auth.app, null, true);
    const state = new DemoMixerAdapter(layout).read(layout.bus.id);
    const updates = [];
    const link = await connectRoom(
      { code: mix.code, layout },
      new AbortController().signal,
      () => {
        losses++;
      },
      async (room, signal, lost) => {
        const t = await joinRTDB(phone, room, user.uid, signal, lost);
        return {
          ...t,
          exchange: env => {
            requests.push(env);
            return t.exchange(env);
          }
        };
      },
      feedback
        ? next => {
            updates.push(next);
            Object.assign(state, structuredClone(next));
          }
        : undefined
    );
    return {
      link,
      state: link.read(state),
      updates
    };
  }
  const legacy = await connect(0);
  assert.equal(writes.length, 0);
  assert.ok(
    reads.every(p => p.startsWith("/bus/1/") || p.includes("/send/1/"))
  );
  assert.ok(!reads.some(p => p.startsWith("/ch/1/")));
  assert.equal(legacy.link.eq, true);
  assert.equal(legacy.state.eq.bands[5].frequency, 1000);
  // An older app still only checks the WING master during idle periods.
  const initialReads = reads.length;
  await sleep(10100);
  await waitFor(() => reads.length > initialReads);
  assert.deepEqual(reads.slice(initialReads), ["/bus/1/fdr"]);
  legacy.link.close();
  const a = await connect(0, true);
  const listener = await connect(0, true);
  const joins = requests.length;
  values.set("/bus/1/fdr", -6);
  values.set("/bus/1/eq/6g", -1);
  values.set("/ch/2/send/1/lvl", -9);
  values.set("/ch/2/send/1/pan", 30);
  values.set("/ch/2/send/1/on", 1);
  await waitFor(() => a.state.master === -6 && listener.state.master === -6);
  assert.equal(a.state.eq.bands[5].gain, -1);
  assert.deepEqual(a.state.sends[2], { level: -9, pan: 30, muted: false });
  assert.equal(
    requests.length,
    joins,
    "The bridge pushes without a client refresh"
  );
  assert.ok(
    reads.every(p => p.startsWith("/bus/1/") || p.includes("/send/1/"))
  );
  assert.ok(!reads.some(p => p.startsWith("/ch/1/")));
  assert.equal(writes.length, 0);
  assert.equal(losses, 0);
  a.state.eq.bands[5].gain = -2.5;
  a.link.push(structuredClone(a.state));
  await waitFor(() => writes.length === 1);
  assert.deepEqual(writes.shift(), ["/bus/1/eq/6g", -2.5]);
  await sleep(150);
  a.state.sends[2].level = -12;
  a.link.push(structuredClone(a.state));
  await waitFor(() => writes.length === 1);
  assert.deepEqual(writes, [["/ch/2/send/1/lvl", -12]]);
  await waitFor(() => listener.state.sends[2].level === -12);
  assert.equal(listener.state.eq.bands[5].gain, -2.5);
  assert.equal(a.updates.length, 1, "No feedback loop from our own writes");
  listener.link.close();
  // A different show can publish without closing the first show's rooms.
  const other = newShow(admin.store, admin.auth.currentUser.uid, "Other");
  const otherStage = await publishShow(
    admin.store,
    other.id,
    other.stage,
    other.stage
  );
  const epochBefore = await epoch(stage.mixes[0].code);
  await syncBridge(
    admin.store,
    ref(publisher, "published"),
    other.id,
    otherStage
  );
  assert.equal(await epoch(stage.mixes[0].code), epochBefore);
  const b = await connect(1);
  assert.equal(b.link.eq, false);
  // A Drums move on Bus 4 updates multiple sends, one of which settles late.
  const drums = forMix(stage, stage.mixes[1]).groups.find(
    g => g.id === "drums"
  );
  const paths = drums.members.map(id => "/ch/" + id + "/send/4/lvl");
  laggingPath = paths[0];
  for (const id of drums.members) b.state.sends[id].level = -3;
  b.link.push(structuredClone(b.state));
  await waitFor(
    () => losses || reads.filter(p => p === laggingPath).length >= 4
  );
  assert.equal(
    losses,
    0,
    "A stale confirmation should trigger a read, not a disconnect"
  );
  assert.deepEqual(
    writes.splice(1),
    paths.map(p => [p, -3])
  );
  laggingPath = undefined;
  b.state.master = -8;
  b.link.push(structuredClone(b.state));
  await waitFor(() => writes.length === 2);
  assert.deepEqual(writes[1], ["/bus/" + stage.mixes[1].number + "/fdr", -8]);
  await sleep(100);
  // If the musician leaves during preflight, a late desk response must not cause a write.
  const c = await connect(3);
  holdPath = "/bus/" + stage.mixes[3].number + "/fdr";
  c.state.master = -9;
  c.link.push(structuredClone(c.state));
  await waitFor(() => !!held);
  c.link.close();
  await sleep(180);
  holdPath = undefined;
  held();
  await sleep(150);
  assert.equal(writes.length, 2);
  const old = stage.mixes[0].code;
  const oldEpoch = await epoch(stage.mixes[1].code);
  stage.version++;
  stage.network.ip = "10.0.0.5";
  stage.mixes[0].enabled = false;
  stage.mixes[3].code = newCode();
  await publish();
  await waitFor(() => losses === 2 && output.includes("Cloud rooms ready: 3"));
  // Disconnecting a musician transport takes its dedicated SDK instance offline.
  const successor = account("successor");
  await signInAnonymously(successor.auth);
  const fresh = realtime(successor.auth.app, null, true);
  const readEpoch = async code =>
    (await get(ref(fresh, "rooms/" + roomId(code) + "/epoch"))).val();
  assert.equal(await readEpoch(old), null);
  assert.notEqual(await readEpoch(stage.mixes[1].code), oldEpoch);
  assert.ok(await readEpoch(stage.mixes[3].code));
  await assert.rejects(
    set(
      ref(
        fresh,
        "rooms/" +
          roomId(stage.mixes[1].code) +
          "/requests/" +
          successor.auth.currentUser.uid
      ),
      requests.at(-1)
    )
  );
  a.state.master = 4;
  a.link.push(a.state);
  await sleep(100);
  assert.equal(writes.length, 2);
  // Rotating the band code must revoke this bridge without touching personal codes.
  const exit = once(bridge, "exit");
  stage.bandCode = newCode();
  stage.version++;
  await publish();
  assert.equal((await exit)[0], 1);
  assert.ok(output.includes("Band code not found or revoked."));
  await waitFor(async () => !(await readEpoch(stage.mixes[1].code)));
  // The menu bar process owns the worker via a pipe. The status stream
  // must be usable without passing any invite or credentials on the command line.
  bridge = spawn(
    "bridge/rust/target/debug/monitorpilot-bridge",
    ["--desktop"],
    {
      env: {
        ...process.env,
        WING_EMULATOR: "1",
        WING_TEST_PORT: String(desk.address().port)
      }
    }
  );
  let events = "";
  bridge.stdout.on("data", chunk => {
    events += chunk;
  });
  bridge.stdin.write(stage.bandCode + "\n");
  await waitFor(() => events.includes('"phase":"ready"'));
  const latest = JSON.parse(events.trim().split("\n").at(-1));
  assert.deepEqual(latest.status, {
    clients: 0,
    ip: stage.network.ip,
    mixes: 3,
    revision: stage.version
  });
  // A write that never takes effect must still disconnect, without retries.
  const d = await connect(1);
  const stuck = "/bus/" + stage.mixes[1].number + "/fdr";
  const previous = values.get(stuck);
  stuckPath = stuck;
  d.state.master = -12;
  d.link.push(structuredClone(d.state));
  await waitFor(() => writes.length === 3);
  await waitFor(() => losses === 3);
  assert.equal(values.get(stuck), previous);
  assert.deepEqual(writes.pop(), [stuck, -12]);
  assert.equal(writes.length, 2);
  assert.match(events, /WING didn’t confirm a change/);
  for (const code of [stage.bandCode, ...stage.mixes.map(m => m.code)])
    assert.ok(!events.includes(code));
  const shutdown = once(bridge, "exit");
  bridge.stdin.end();
  assert.equal((await shutdown)[0], 0);
  await waitFor(async () => !(await readEpoch(stage.mixes[1].code)));
  assert.equal(writes.length, 2);
  console.log(
    "Rust bridge passed routing, permissions, read-before-write, isolated changes, republish and cleanup."
  );
} finally {
  clearTimeout(timeout);
  bridge?.kill();
  desk.close();
  await Promise.all(apps.map(a => deleteApp(a)));
}
// The Firebase emulator SDK may leave idle gRPC handles open.
process.exit(0);
