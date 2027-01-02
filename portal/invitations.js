import { displayCode } from "../public/design/session.js";
import { publicOrigin, legacyOrigin } from "../public/design/origins.js";
import { iosStore, androidStore } from "./stores.js";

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
  const active = stage.mixes.filter(m => m.enabled);
  if (!active.length) throw Error("Enable a mix to share it.");
  return [
    "MonitorPilot · " + (stage.name || "Band monitors"),
    "iPhone / iPad · " + iosStore,
    "Android · " + androidStore,
    "Tap your personal link to open your mix in the app or browser. You can also enter a code while online.",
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
    "Whole band · " +
      displayCode(stage.bandCode) +
      "\n" +
      joinLink(origin, stage.bandCode),
    "The whole-band link lets you pick your name.",
    "Keep this message within the band. The links give access to the mixes and any shared Wi-Fi details.",
    "If the engineer is running MonitorPilot Bridge, use your personal link and tap Connect via cloud. For direct control in the mobile app, join the mixer Wi-Fi in Settings and tap Connect to mixer."
  ].join("\n\n");
}
