import { initializeApp } from "firebase/app";
import {
  getFirestore,
  doc,
  connectFirestoreEmulator
} from "firebase/firestore";
import { sessionId } from "./session.js";
import { firebaseOptions } from "./firebase-options.js";
export const app = initializeApp(firebaseOptions(MIXER_EMULATOR));
export const db = getFirestore(app);
if (MIXER_EMULATOR) connectFirestoreEmulator(db, "127.0.0.1", 8086);
export const sessionRef = code => doc(db, "sessions", sessionId(code));
export const presetRef = access =>
  doc(db, "sessions", access.id, "presets", "current");
