import { openDB } from "idb";
import { validCode } from "./session.js";

// Keep the invitation out of URLs, logs and plaintext preferences. A
// non-exportable key stays in this app's IndexedDB alongside the ciphertext.
async function storage() {
  return openDB("monitorpilot", 1, {
    upgrade(db) {
      db.createObjectStore("sessions");
    }
  });
}

export async function lockMix(mix) {
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(mix))
  );
  return { key, iv, data };
}

export async function unlockMix({ key, iv, data }) {
  const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  const mix = JSON.parse(new TextDecoder().decode(bytes));
  if (
    typeof mix?.code !== "string" ||
    !validCode(mix.code) ||
    !/^[a-f0-9]{64}$/.test(mix.id) ||
    ![null, "wifi", "cloud"].includes(mix.route)
  )
    throw Error("Invalid saved mix");
  return mix;
}

// Serialize changes so leaving during a save cannot resurrect the session.
let writes = Promise.resolve();
export function saveMix(session, route = null) {
  const mix = session && { code: session.code, id: session.access.id, route };
  writes = writes
    .catch(() => {})
    .then(async () => {
      const db = await storage();
      try {
        if (mix) await db.put("sessions", await lockMix(mix), "last");
        else await db.delete("sessions", "last");
      } finally {
        db.close();
      }
    });
  return writes;
}

export async function savedMix() {
  await writes;
  const db = await storage();
  try {
    const entry = await db.get("sessions", "last");
    return entry && (await unlockMix(entry));
  } finally {
    db.close();
  }
}
