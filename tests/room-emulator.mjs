import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { initializeApp } from "firebase/app";
import {
  getAuth,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  signInAnonymously
} from "firebase/auth";
import { ref, set, get } from "firebase/database";
import { firebaseOptions } from "../public/design/firebase-options.js";
import { realtime, joinRTDB } from "../public/design/rtdb.js";
import { startBridge } from "../bridge/main.mjs";
import { sessionId, unseal } from "../public/design/session.js";
import { initialStage, projections } from "../portal/stage.js";
import { connectRoom, roomId } from "../public/design/room.js";
import { DemoMixerAdapter } from "../public/design/mixer-adapter.js";

const project = "demo-gathermesh";
assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST, "127.0.0.1:9014");
const clients = Number(process.env.WING_TEST_CLIENTS ?? 125);
assert.ok(Number.isSafeInteger(clients) && clients >= 1);
const timer = setTimeout(
  () => {
    console.error("Emulator test timed out");
    process.exit(1);
  },
  25000 + clients * 50
);
async function seed(url, body, method = "PUT") {
  const options = {
    method,
    headers: {
      Authorization: "Bearer owner",
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  };
  const response = await fetch(url, options);
  assert.ok(response.ok, await response.text());
}
function account(name) {
  const auth = getAuth(initializeApp(firebaseOptions(true), name));
  connectAuthEmulator(auth, "http://127.0.0.1:9297", { disableWarnings: true });
  return auth;
}
async function test() {
  const email = "operator@example.test",
    password = "emulator-password";
  const { user: operator } = await createUserWithEmailAndPassword(
    account("operator"),
    email,
    password
  );
  const base = "http://127.0.0.1:9014/";
  await seed(
    base + "bridges/" + operator.uid + ".json?ns=" + project + "-default-rtdb",
    true
  );
  const stage = initialStage();
  stage.network.ip = "10.0.0.2";
  const { code } = stage.mixes[0];
  const { payload } = projections(stage).get(code);
  const layout = unseal(code, payload);
  const doc =
    "http://127.0.0.1:8087/v1/projects/" +
    project +
    "/databases/(default)/documents/sessions/" +
    sessionId(code);
  await seed(doc, { fields: { payload: { stringValue: payload } } }, "PATCH");
  const writes = [],
    values = new Map();
  const controller = new AbortController();
  let reason;
  const close = await startBridge(
    {
      ...process.env,
      WING_EMAIL: email,
      WING_PASSWORD: password,
      WING_IP: stage.network.ip,
      WING_CODES: code,
      WING_EMULATOR: "1"
    },
    controller.signal,
    error => {
      reason = error;
      controller.abort();
    },
    () => ({
      read: async paths => paths.map(p => values.get(p) ?? 0),
      write: async changes => {
        for (const [k, v] of changes) {
          values.set(k, v);
          writes.push([k, v]);
        }
      }
    })
  );
  const client = account("client");
  const { user } = await signInAnonymously(client);
  const db = realtime(client.app, null, true);
  const path = "rooms/" + roomId(code);
  const epoch = (await get(ref(db, path + "/epoch"))).val();
  assert.ok(epoch);
  await assert.rejects(get(ref(db, "rooms")));
  await assert.rejects(get(ref(db, path + "/requests")));
  await assert.rejects(set(ref(db, path + "/epoch"), "forged"));
  await assert.rejects(set(ref(db, path + "/replies/" + user.uid), "forged"));
  const envelope = { at: Date.now(), epoch, payload: "test" };
  await assert.rejects(set(ref(db, path + "/requests/other"), envelope));
  const request = ref(db, path + "/requests/" + user.uid);
  for (const fields of [
    { epoch: "old" },
    { at: Date.now() - 5000 },
    { extra: true },
    { payload: "X".repeat(8200) }
  ])
    await assert.rejects(set(request, { ...envelope, ...fields }));
  const link = await connectRoom(
    { code, layout },
    new AbortController().signal,
    () => {
      reason = Error("Unexpected loss");
    },
    (room, signal, lost) => joinRTDB(db, room, user.uid, signal, lost)
  );
  const state = link.read(new DemoMixerAdapter(layout).read(layout.bus.id));
  assert.equal(state.master, 0);
  assert.deepEqual(writes, []);
  state.master = -14;
  link.push(structuredClone(state));
  for (let i = 0; i < 100 && !writes.length; i++) await sleep(20);
  assert.deepEqual(writes, [["/bus/1/fdr", -14]]);
  await sleep(100);
  assert.equal(reason, undefined);
  // Ramp up in batches while keeping all previous connections open.
  const others = [];
  async function joinListener(i) {
    const auth = account("listener-" + i);
    const { user } = await signInAnonymously(auth);
    const db = realtime(auth.app, null, true);
    const other = await connectRoom(
      { code, layout },
      new AbortController().signal,
      () => {
        reason = Error("Dropped listener");
      },
      (room, signal, lost) => joinRTDB(db, room, user.uid, signal, lost)
    );
    assert.equal(
      other.read(new DemoMixerAdapter(layout).read(layout.bus.id)).master,
      -14
    );
    return other;
  }
  while (others.length < clients - 1) {
    // Each join writes both a request and a reply. Keep the ramp below 1k writes/s.
    if (others.length) await sleep(200);
    const count = Math.min(50, clients - 1 - others.length);
    const batch = Array.from({ length: count }, (_, i) =>
      joinListener(others.length + i)
    );
    others.push(...(await Promise.all(batch)));
    assert.equal(reason, undefined);
    if (others.length % 500 === 0)
      console.log(others.length, "additional clients joined");
  }
  // The first client must still be able to control the desk at peak occupancy.
  assert.equal(writes.length, 1);
  state.sends[1].pan = 32;
  link.push(structuredClone(state));
  for (let i = 0; i < 100 && writes.length < 2; i++) await sleep(20);
  assert.deepEqual(writes[1], ["/ch/1/send/1/pan", 32]);
  assert.equal(reason, undefined);
  assert.equal(writes.length, 2);
  console.log(clients, "musician clients connected with 1 bridge");
  while (others.length) {
    others.splice(-50).forEach(other => other.close());
    if (others.length) await sleep(200);
  }
  link.close();
  await seed(doc, undefined, "DELETE");
  for (let i = 0; i < 100 && !reason; i++) await sleep(20);
  assert.match(reason.message, /Published mix/);
  await close();
  console.log(
    "Authenticated bridge, room isolation, expiry, reads, writes and revocation passed."
  );
}
test().then(
  () => {
    clearTimeout(timer);
    process.exit(0);
  },
  err => {
    console.error(err);
    process.exit(1);
  }
);
