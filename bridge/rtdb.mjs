import {
  ref,
  onChildAdded,
  onChildChanged,
  onChildRemoved,
  onValue,
  onDisconnect,
  set,
  remove
} from "firebase/database";
import { newToken } from "../public/design/session.js";
import { roomHandler, roomId } from "../public/design/room.js";

export async function hostRoom(db, owner, code, layout, desk, signal, fail) {
  const path = "rooms/" + roomId(code);
  const room = ref(db, path),
    requests = ref(db, path + "/requests");
  const epoch = newToken();
  let offset = 0,
    online = false;
  const stops = [
    onValue(ref(db, ".info/serverTimeOffset"), s => {
      offset = s.val() || 0;
    }),
    onValue(ref(db, ".info/connected"), s => {
      if (!s.val() && online) fail(Error("Bridge disconnected"));
      online = !!s.val();
    })
  ];
  const active = () => online && !signal.aborted;
  const handler = roomHandler({
    code,
    layout,
    epoch,
    desk,
    active,
    now: () => Date.now() + offset
  });
  async function receive(s) {
    if (!active()) return;
    const uid = s.key;
    let response;
    try {
      response = await handler.handle(uid, s.val());
    } catch {
      // Never retry an ambiguous hardware write.
      response = "rejected";
    }
    if (active())
      await set(ref(db, path + "/replies/" + uid), response).catch(() => {});
  }
  try {
    signal.throwIfAborted();
    await set(room, { owner, epoch });
    await onDisconnect(room).remove();
    signal.throwIfAborted();
    stops.push(
      onChildAdded(requests, receive, fail),
      onChildChanged(requests, receive, fail),
      onChildRemoved(requests, s => handler.forget(s.key), fail)
    );
  } catch (error) {
    stops.forEach(stop => stop());
    throw error;
  }
  return async () => {
    stops.forEach(stop => stop());
    if (online) await remove(room);
  };
}
