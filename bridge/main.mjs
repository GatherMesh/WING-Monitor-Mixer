import { initializeApp, deleteApp } from "firebase/app";
import {
  getAuth,
  connectAuthEmulator,
  signInWithEmailAndPassword
} from "firebase/auth";
import {
  getFirestore,
  connectFirestoreEmulator,
  onSnapshot,
  doc
} from "firebase/firestore";
import { goOffline } from "firebase/database";
import { firebaseOptions } from "../public/design/firebase-options.js";
import {
  normalize,
  validCode,
  sessionId,
  unseal,
  validIP
} from "../public/design/session.js";
import { realtime } from "../public/design/rtdb.js";
import { hostRoom } from "./rtdb.mjs";
import { wingDesk } from "./udp.mjs";
import { pathToFileURL } from "node:url";

export async function startBridge(env, signal, fail, createDesk = wingDesk) {
  const {
    WING_IP: ip,
    WING_DATABASE_URL: url = firebaseOptions(false).databaseURL,
    WING_EMAIL: email,
    WING_PASSWORD: password
  } = env;
  const emulator = env.WING_EMULATOR === "1";
  const codes = [...new Set((env.WING_CODES || "").split(",").map(normalize))];
  if (
    !email ||
    !password ||
    (!emulator && !url) ||
    !validIP(ip || "") ||
    codes.length > 16 ||
    codes.some(code => !validCode(code))
  )
    throw Error("Check .env.bridge against bridge/README.md");
  const app = initializeApp(firebaseOptions(emulator), "monitorpilot-bridge");
  const auth = getAuth(app),
    firestore = getFirestore(app);
  if (emulator) {
    connectAuthEmulator(
      auth,
      "http://" + (env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9296"),
      { disableWarnings: true }
    );
    connectFirestoreEmulator(
      firestore,
      "127.0.0.1",
      Number(env.FIRESTORE_EMULATOR_HOST?.split(":")[1] || 8086)
    );
  }
  const stops = [],
    rooms = [];
  let db;
  async function close() {
    stops.forEach(stop => stop());
    await Promise.allSettled(rooms.map(stop => stop()));
    if (db) goOffline(db);
    await deleteApp(app);
  }
  try {
    const { user } = await signInWithEmailAndPassword(auth, email, password);
    db = realtime(app, url, emulator);
    for (const code of codes) {
      const layout = await new Promise((resolve, reject) => {
        let current;
        const stop = error => (current ? fail(error) : reject(error));
        stops.push(
          onSnapshot(
            doc(firestore, "sessions", sessionId(code)),
            { includeMetadataChanges: true },
            snap => {
              if (!current && snap.metadata.fromCache) return;
              if (
                !snap.exists() ||
                snap.metadata.fromCache ||
                (current && current !== snap.data().payload)
              )
                return stop(
                  Error(
                    "Published mix changed or unavailable. Restart the bridge."
                  )
                );
              try {
                const layout = unseal(code, snap.data().payload);
                if (!layout.bus || layout.network.ip !== ip)
                  throw Error("Use a personal code published for WING_IP");
                current = snap.data().payload;
                resolve(layout);
              } catch (error) {
                stop(error);
              }
            },
            stop
          )
        );
      });
      rooms.push(
        await hostRoom(db, user.uid, code, layout, createDesk(ip), signal, fail)
      );
      console.log("Cloud room ready for bus " + layout.bus.number);
    }
    return close;
  } catch (error) {
    await close();
    throw error;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const controller = new AbortController();
  let close;
  async function finish(error) {
    if (controller.signal.aborted) return;
    controller.abort();
    if (error) console.error("Bridge stopped:", error.code || error.message);
    const status = error ? 1 : 0;
    setTimeout(() => process.exit(status), 2000).unref();
    await close?.();
    process.exit(status);
  }
  process.once("SIGINT", () => finish());
  process.once("SIGTERM", () => finish());
  const startup = setTimeout(
    () => finish(Error("Connection timed out")),
    20000
  );
  try {
    close = await startBridge(process.env, controller.signal, finish);
    clearTimeout(startup);
  } catch (error) {
    await finish(error);
  }
}
