import {
  collection,
  doc,
  getDocsFromServer,
  getDocFromServer,
  query,
  runTransaction,
  where
} from "firebase/firestore";
import { child, get, set, update } from "firebase/database";
import { newCode, sessionId } from "../public/design/session.js";
import { bridgeConfig, initialStage, projections } from "./stage.js";

// Keep the original shared stage at its existing path, with its existing grants.
export const shared = "stage";
const stageRef = (db, id) =>
  id === shared ? doc(db, "private/stage") : doc(db, "shows", id);

export async function listShows(db, uid) {
  const [original, personal] = await Promise.all([
    getDocFromServer(stageRef(db, shared)).catch(error => {
      if (error.code === "permission-denied") return null;
      throw error;
    }),
    getDocsFromServer(query(collection(db, "shows"), where("owner", "==", uid)))
  ]);
  const shows = personal.docs.map(s => ({ id: s.id, stage: s.data() }));
  shows.sort((a, b) => a.stage.name.localeCompare(b.stage.name));
  if (original?.exists())
    shows.unshift({
      id: shared,
      stage: { name: "Main show", ...original.data() }
    });
  return shows;
}

export function newShow(db, uid, name, source) {
  const stage = source ? structuredClone(source) : initialStage();
  if (source) {
    stage.bandCode = newCode();
    for (const m of stage.mixes) m.code = newCode();
  }
  return {
    id: doc(collection(db, "shows")).id,
    stage: { ...stage, version: 0, owner: uid, name }
  };
}

export async function publishShow(db, id, base, draft) {
  const next = { ...draft, version: base.version + 1 };
  const writes = projections(next);
  const ref = stageRef(db, id);
  const session = code => doc(db, "sessions", sessionId(code));
  await runTransaction(db, async tx => {
    const latest = (await tx.get(ref)).data();
    if ((latest?.version ?? 0) !== base.version)
      throw Error(
        "This show changed elsewhere. Reload to get the latest revision."
      );

    // Only retire invitations actually published by this show. Disabled mixes
    // and fresh drafts have no claim to a code in the global join namespace.
    const previous = new Set(
      latest?.mixes.filter(m => m.enabled).map(m => m.code)
    );
    if (previous.size && latest.bandCode) previous.add(latest.bandCode);
    await Promise.all(
      [...new Set([next.bandCode, ...writes.keys()])]
        .filter(code => !previous.has(code))
        .map(async code => {
          if ((await tx.get(session(code))).exists())
            throw Error(
              "An invitation code is already in use. Generate a new code for " +
                (code === next.bandCode
                  ? "the band"
                  : next.mixes.find(m => m.code === code).name) +
                "."
            );
        })
    );
    for (const code of previous) {
      if (writes.has(code)) continue;
      const old = session(code);
      tx.delete(old);
      if (code !== latest.bandCode) tx.delete(doc(old, "presets/current"));
    }
    for (const [code, payload] of writes)
      tx.set(session(code), id === shared ? payload : { ...payload, show: id });
    tx.set(ref, next);
  });
  return next;
}

function manifest(id, stage, config, previous) {
  return {
    owner: id === shared ? shared : stage.owner,
    version: stage.version,
    previous,
    band: Object.keys(config.bands)[0],
    rooms: Object.keys(config.rooms)
  };
}

// Upgrade the singleton route once. Avoid rewriting a current encrypted band
// snapshot, since a changed payload reconnects the musicians on that bridge.
async function migrateRoutes(db, routes, version, loaded) {
  const stage =
    loaded.version === version
      ? loaded
      : (await getDocFromServer(stageRef(db, shared))).data();
  if (!stage || stage.version < version) throw Error("Missing shared stage");
  const config = bridgeConfig(stage);
  const shows = { stage: manifest(shared, stage, config, 0) };
  if (version === stage.version)
    await update(routes, { version: null, "shows/stage": shows.stage });
  else await set(routes, { bands: config.bands, rooms: config.rooms, shows });
}

export async function syncBridge(db, routes, id, stage) {
  if (id === shared) {
    const version = (await get(child(routes, "version"))).val();
    if (version !== null) await migrateRoutes(db, routes, version, stage);
  }
  const path = "shows/" + id;
  const old = (await get(child(routes, path))).val();
  if (old && old.version >= stage.version) return;
  const config = bridgeConfig(stage);
  // The bridge still looks up a band by code. Diff against the last successful
  // RTDB sync, even if several Firestore revisions were missed.
  const patch = { [path]: manifest(id, stage, config, old?.version ?? 0) };
  function route(type, key, value) {
    patch[type + "/" + key] = value;
    if (id !== shared)
      patch["owners/" + key] =
        value === null ? null : { uid: stage.owner, show: id };
  }
  if (old) {
    route("bands", old.band, null);
    for (const room of old.rooms ?? []) route("rooms", room, null);
  }
  for (const [key, value] of Object.entries(config.bands))
    route("bands", key, value);
  for (const [key, value] of Object.entries(config.rooms))
    route("rooms", key, value);
  await update(routes, patch);
}
