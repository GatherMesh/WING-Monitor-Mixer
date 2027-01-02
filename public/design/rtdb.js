import {
  getDatabase,
  connectDatabaseEmulator,
  ref,
  onValue,
  set,
  onDisconnect,
  goOffline,
  goOnline
} from "firebase/database";
import { deleteApp, initializeApp } from "firebase/app";
import {
  initializeAuth,
  browserSessionPersistence,
  signInAnonymously,
  connectAuthEmulator
} from "firebase/auth";

export const emulatorURL =
  "https://demo-gathermesh-default-rtdb.firebaseio.com";
export function realtime(app, url, emulator) {
  const db = getDatabase(app, emulator ? emulatorURL : url);
  if (emulator) connectDatabaseEmulator(db, "127.0.0.1", 9014);
  return db;
}

// Separate Firebase app so a musician never changes the portal's Google sign-in.
export function musicianTransport(options, url, emulator) {
  let cleanup = Promise.resolve();
  return async function open(room, signal, lost) {
    await cleanup;
    if (signal.aborted) throw Error("Cancelled");
    const app = initializeApp(options, "wing-musician");
    // Never reuse a database instance with potentially queued offline writes.
    let disposed = false;
    function dispose() {
      if (disposed) return;
      disposed = true;
      signal.removeEventListener("abort", dispose);
      cleanup = deleteApp(app);
    }
    signal.addEventListener("abort", dispose, { once: true });
    try {
      const auth = initializeAuth(app, {
        persistence: browserSessionPersistence
      });
      if (emulator)
        connectAuthEmulator(auth, "http://127.0.0.1:9296", {
          disableWarnings: true
        });
      await auth.authStateReady();
      const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
      if (signal.aborted) throw Error("Cancelled");
      const db = realtime(app, url, emulator);
      const transport = await joinRTDB(db, room, user.uid, signal, lost);
      return {
        ...transport,
        close() {
          transport.close();
          dispose();
        }
      };
    } catch (error) {
      dispose();
      throw error;
    }
  };
}

export function joinRTDB(db, room, uid, signal, lost) {
  return new Promise((resolve, reject) => {
    const base = "rooms/" + room + "/";
    const request = ref(db, base + "requests/" + uid);
    const reply = ref(db, base + "replies/" + uid);
    let closed = false,
      online = false,
      epoch,
      pending,
      feedback,
      offset = 0;
    const stops = [];
    let timer = setTimeout(fail, 8000);
    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      for (const stop of stops) stop();
      signal.removeEventListener("abort", fail);
      goOffline(db);
      const error = Error("Cloud room unavailable");
      reject(error);
      pending?.reject(error);
    }
    function fail() {
      if (closed) return;
      close();
      lost();
    }
    function exchange(envelope) {
      return new Promise((resolve, reject) => {
        if (closed || pending) return reject(Error("Room closed or busy"));
        pending = { resolve, reject };
        timer = setTimeout(fail, 4200);
        set(request, envelope).catch(fail);
      });
    }
    if (signal.aborted) return fail();
    signal.addEventListener("abort", fail, { once: true });
    goOnline(db);
    stops.push(
      onValue(ref(db, ".info/serverTimeOffset"), s => {
        offset = s.val() || 0;
      })
    );
    stops.push(
      onValue(
        ref(db, ".info/connected"),
        async s => {
          if (!s.val()) {
            if (online) fail();
            return;
          }
          online = true;
          try {
            await Promise.all([
              onDisconnect(request).remove(),
              onDisconnect(reply).remove()
            ]);
            if (closed) return;
            let ready = false;
            function joined() {
              if (!ready || !epoch || closed) return;
              clearTimeout(timer);
              resolve({
                epoch,
                uid,
                now: () => Date.now() + offset,
                onFeedback(listener) {
                  feedback = listener;
                },
                exchange,
                close
              });
            }
            stops.push(
              onValue(
                reply,
                s => {
                  if (!ready) {
                    ready = true;
                    joined();
                    return;
                  }
                  const payload = s.val();
                  // A desk update can arrive while a command is in flight.
                  // It must never consume the command's reply or timeout.
                  if (
                    typeof payload === "string" &&
                    payload.startsWith("feedback:")
                  )
                    return feedback?.(payload.slice("feedback:".length));
                  if (!pending || !s.exists()) return;
                  clearTimeout(timer);
                  pending.resolve(payload);
                  pending = null;
                },
                fail
              )
            );
            stops.push(
              onValue(
                ref(db, base + "epoch"),
                s => {
                  if (!s.exists() || (epoch && epoch !== s.val()))
                    return fail();
                  epoch = s.val();
                  joined();
                },
                fail
              )
            );
          } catch {
            fail();
          }
        },
        fail
      )
    );
  });
}
