import { displayCode } from "../public/design/session.js";
import { publicOrigin, legacyOrigin } from "../public/design/origins.js";

function shareOrigin(origin) {
  return origin === legacyOrigin ||
    origin === "https://gathermesh-mixer-au.firebaseapp.com"
    ? publicOrigin
    : origin;
}

export function joinLink(origin, code) {
  return new URL("/join#code=" + displayCode(code), shareOrigin(origin)).href;
}
export function bandMessage(origin, stage) {
  origin = shareOrigin(origin);
  const active = stage.mixes.filter(m => m.enabled);
  if (!active.length) throw Error("Enable a mix to share it.");
  return [
    "MonitorPilot · " + (stage.name || "Band monitors"),
    "iPhone / iPad · " + new URL("/download/ios/", origin).href,
    "Android · " + new URL("/download/android/", origin).href,
    "Tap your personal link to open your mix in the app or browser. The whole-band link lets you pick your name. You can also enter a code while online.",
    "If the engineer is running MonitorPilot Bridge, use your personal link and tap Connect via cloud. For direct control in the mobile app, join the mixer Wi-Fi in Settings and tap Connect to mixer.",
    "Whole band · " +
      displayCode(stage.bandCode) +
      "\n" +
      joinLink(origin, stage.bandCode),
    ...active.map(
      m =>
        m.name.trim() +
        " · Bus " +
        m.number +
        " · " +
        displayCode(m.code) +
        "\n" +
        joinLink(origin, m.code)
    ),
    "Keep this message within the band. The links give access to the mixes and any shared Wi-Fi details."
  ].join("\n\n");
}
