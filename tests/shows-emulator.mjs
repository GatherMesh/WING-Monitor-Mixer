import assert from "node:assert/strict";
import { initializeApp } from "firebase/app";
import {
  getAuth,
  connectAuthEmulator,
  GoogleAuthProvider,
  signInWithCredential
} from "firebase/auth";
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  getDocFromServer,
  setDoc,
  deleteDoc
} from "firebase/firestore";
import { get, ref, set, child } from "firebase/database";
import { firebaseOptions } from "../public/design/firebase-options.js";
import { realtime } from "../public/design/rtdb.js";
import { newCode, sessionId, unseal } from "../public/design/session.js";
import { bridgeConfig, initialStage } from "../portal/stage.js";
import {
  listShows,
  newShow,
  publishShow,
  shared,
  syncBridge
} from "../portal/shows.js";

assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST, "127.0.0.1:9014");
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8087");
const database = "http://127.0.0.1:9014/";
async function seed(url, body, method = "PUT") {
  const res = await fetch(url, {
    method: method === "PUT" ? "PUT" : "PATCH",
    headers: {
      Authorization: "Bearer owner",
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  assert.ok(res.ok, await res.text());
}
const seedRoute = (path, value) =>
  seed(database + path + ".json?ns=demo-gathermesh-default-rtdb", value);
async function account(name, legacyAccess = false) {
  const app = initializeApp(firebaseOptions(true), name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9297", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8087);
  const email = name + "@example.test";
  if (legacyAccess)
    await seed(
      "http://127.0.0.1:8087/v1/projects/demo-gathermesh/databases/(default)/documents/admins/" +
        email,
      { fields: { enabled: { booleanValue: true } } },
      "PATCH"
    );
  const { user } = await signInWithCredential(
    auth,
    GoogleAuthProvider.credential(
      JSON.stringify({ sub: name, email, email_verified: true })
    )
  );
  if (legacyAccess) await seedRoute("publishers/" + user.uid, true);
  return {
    db,
    uid: user.uid,
    routes: ref(realtime(app, null, true), "published")
  };
}

const { db, uid, routes } = await account("one");
const other = await account("two");
const originalEditor = await account("original", true);
const session = (code, store = db) => doc(store, "sessions", sessionId(code));
const band = code => child(routes, "bands/" + sessionId("wing-band:" + code));
const readBand = async code => (await get(band(code))).val();
assert.deepEqual(await listShows(db, uid), []);

// Seed a pre-upgrade stage and a live bridge. Loading it must not rotate the route.
const starter = initialStage();
const legacy = await publishShow(originalEditor.db, shared, starter, starter);
const config = bridgeConfig(legacy);
await seedRoute("published", config);
assert.deepEqual(await listShows(db, uid), []);
await assert.rejects(getDocFromServer(doc(db, "private/stage")));
await assert.rejects(deleteDoc(session(legacy.bandCode)));
await assert.rejects(set(band(legacy.bandCode), null));
await assert.rejects(
  set(child(routes, "shows/stage"), {
    owner: uid,
    version: 99,
    previous: 0,
    band: "x"
  })
);
const original = (await listShows(originalEditor.db, originalEditor.uid))[0];
assert.equal(original.id, shared);
assert.equal(original.stage.name, "Main show");

assert.equal(await readBand(legacy.bandCode), Object.values(config.bands)[0]);

const a = newShow(db, uid, "Friday");
a.stage.network.ip = "10.0.0.10";
const friday = await publishShow(db, a.id, a.stage, a.stage);
await syncBridge(db, routes, a.id, friday);
const firstRoute = await readBand(friday.bandCode);
// A personal show may launch before the original shared stage is reopened.
await syncBridge(
  originalEditor.db,
  originalEditor.routes,
  shared,
  original.stage
);
assert.equal(await readBand(friday.bandCode), firstRoute);
const firstCode = friday.mixes[0].code;
const preset = doc(session(firstCode), "presets/current");
await setDoc(preset, { payload: "friday" });

const b = newShow(db, uid, "Saturday", friday);
assert.equal(b.stage.version, 0);
assert.notEqual(b.stage.bandCode, friday.bandCode);
assert.deepEqual(b.stage.network, friday.network);
b.stage.network.ip = "10.0.0.11";
assert.equal(friday.network.ip, "10.0.0.10");
assert.ok(b.stage.mixes.every((m, i) => m.code !== friday.mixes[i].code));
const collision = structuredClone(b.stage);
collision.mixes[0].code = firstCode;
await assert.rejects(
  publishShow(db, b.id, b.stage, collision),
  /already in use/
);
const saturday = await publishShow(db, b.id, b.stage, b.stage);
await syncBridge(db, routes, b.id, saturday);
assert.deepEqual(
  (await listShows(db, uid)).map(s => s.stage.name),
  ["Friday", "Saturday"]
);
assert.deepEqual(
  (await listShows(other.db, other.uid)).map(s => s.id),
  []
);
await assert.rejects(getDocFromServer(doc(other.db, "shows", a.id)));
await assert.rejects(
  setDoc(doc(other.db, "shows", a.id), { ...friday, owner: other.uid })
);
await assert.rejects(deleteDoc(session(firstCode, other.db)));
await assert.rejects(
  setDoc(session(firstCode, other.db), { payload: "changed" })
);
await assert.rejects(
  setDoc(session(newCode(), other.db), { payload: "changed", show: a.id })
);
await assert.rejects(
  setDoc(session(newCode(), other.db), { payload: "changed" })
);
await assert.rejects(get(child(other.routes, "shows/" + a.id)));
await assert.rejects(
  set(child(other.routes, "owners/" + band(friday.bandCode).key), {
    uid: other.uid,
    show: a.id
  })
);
await assert.rejects(
  set(
    child(other.routes, "rooms/" + Object.keys(bridgeConfig(friday).rooms)[0]),
    "wrong"
  )
);
await assert.rejects(
  deleteDoc(doc(session(firstCode, other.db), "presets/current"))
);
await assert.rejects(
  set(child(other.routes, "bands/" + band(friday.bandCode).key), null)
);
await assert.rejects(set(routes, bridgeConfig(saturday)));

// Two Firestore publications with one missed sync must retire the correct keys.
const rotated = structuredClone(saturday);
rotated.bandCode = newCode();
rotated.mixes[0].enabled = false;
const second = await publishShow(db, b.id, saturday, rotated);
await assert.rejects(
  publishShow(db, b.id, saturday, saturday),
  /changed elsewhere/
);
const third = await publishShow(db, b.id, second, {
  ...second,
  name: "Sunday"
});
await syncBridge(db, routes, b.id, third);
await syncBridge(db, routes, b.id, second);
assert.equal(await readBand(saturday.bandCode), null);
assert.equal(
  (await getDocFromServer(session(saturday.mixes[0].code))).exists(),
  false
);
assert.equal(
  unseal(third.bandCode, await readBand(third.bandCode), "bridge").version,
  3
);
assert.equal(await readBand(friday.bandCode), firstRoute);
assert.equal((await getDocFromServer(preset)).data().payload, "friday");
assert.equal(await readBand(legacy.bandCode), Object.values(config.bands)[0]);
// Exercise the Firestore rules' document access limits at full capacity.
const full = newShow(db, uid, "Full stage");
full.stage.mixes = Array.from({ length: 16 }, (_, i) => ({
  ...full.stage.mixes[0],
  number: i + 1,
  code: newCode()
}));
const active = await publishShow(db, full.id, full.stage, full.stage);
await syncBridge(db, routes, full.id, active);
const disabled = await publishShow(db, full.id, active, {
  ...active,
  mixes: active.mixes.map(m => ({ ...m, enabled: false }))
});
await syncBridge(db, routes, full.id, disabled);
assert.equal(
  unseal(disabled.bandCode, await readBand(disabled.bandCode), "bridge").mixes
    .length,
  0
);
assert.equal(await readBand(friday.bandCode), firstRoute);
console.log(
  "Shared stage, per-account shows, duplication, conflicts, invitations, presets and bridge isolation passed."
);
process.exit(0);
