import { eligible } from "./sources.js";
import { gcm } from "@noble/ciphers/aes.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  bytesToHex,
  hexToBytes,
  concatBytes,
  randomBytes,
  utf8ToBytes
} from "@noble/hashes/utils.js";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const randomString = length =>
  Array.from(randomBytes(length), b => alphabet[b % alphabet.length]).join("");
export const newToken = () => randomString(12);
export const newCode = () => randomString(6);
export const validCode = code =>
  code?.length === 6 && [...code].every(c => alphabet.includes(c));
export const normalize = code => code.toUpperCase().replace(/[\s-]/g, "");
export const displayCode = code => code.slice(0, 3) + "-" + code.slice(3);
export const sessionId = code =>
  bytesToHex(sha256(utf8ToBytes("session:" + code)));
// Each bridge gets only the per-mix transport key, never the personal invite code.
export const roomSecret = code => sessionId("wing-mix-v2:" + code);
export const roomId = code => sessionId("wing-room-v1:" + code);
// Band members can share an existing preset without receiving the personal join code.
export const presetAccess = code => ({
  id: sessionId(code),
  key: bytesToHex(sha256(utf8ToBytes("preset:" + code)))
});
function cipher(code, nonce, purpose) {
  const key =
    purpose === "preset" && typeof code === "object"
      ? hexToBytes(code.key)
      : sha256(utf8ToBytes(purpose + ":" + code));
  return gcm(key, nonce);
}
export function seal(code, value, purpose = "layout") {
  const nonce = randomBytes(12);
  const body = cipher(code, nonce, purpose).encrypt(
    utf8ToBytes(JSON.stringify(value))
  );
  const bytes = concatBytes(nonce, body);
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192)
    raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}
export function unseal(code, payload, purpose = "layout") {
  const data = Uint8Array.from(atob(payload), c => c.charCodeAt(0));
  const bytes = cipher(code, data.slice(0, 12), purpose).decrypt(
    data.slice(12)
  );
  return JSON.parse(new TextDecoder().decode(bytes));
}
export function validIP(ip) {
  const octets = ip.split(".");
  if (
    octets.length !== 4 ||
    octets.some(
      s => !/^\d{1,3}$/.test(s) || String(Number(s)) !== s || Number(s) > 255
    )
  )
    return false;
  const [a, b, , d] = octets.map(Number);
  return (
    d !== 255 &&
    (a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254))
  );
}
export function forMix(stage, mix) {
  const channels = stage.channels.filter(
    c => c.visible && eligible(c, mix.number) && !mix.hidden.includes(c.id)
  );
  const groups = stage.groups
    .filter(g => g.visible)
    .map(g => ({
      ...g,
      members: channels.filter(c => c.group === g.id).map(c => c.id)
    }))
    .filter(g => g.members.length);
  if (!channels.length)
    throw new Error("Choose at least one channel for " + mix.name);
  return {
    version: stage.version,
    network: stage.network,
    channels: channels.map(({ id, name }) => ({ id, name })),
    groups,
    bus: {
      id: "bus" + mix.number,
      number: String(mix.number).padStart(2, "0"),
      name: mix.name,
      stereo: mix.stereo
    }
  };
}
