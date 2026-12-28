import { displayCode } from "../public/design/session.js";

export function joinLink(origin, code) {
  return new URL("/join#code=" + displayCode(code), origin).href;
}
export function bandMessage(origin, stage) {
  const active = stage.mixes.filter(m => m.enabled);
  if (!active.length) throw Error("Enable a mix to share it.");
  return [
    "WING Monitor Mix · " + (stage.name || "Band monitors"),
    "iPhone / iPad · Install TestFlight, open your tester invitation and tap Install or Update. Use build 3 or newer.\nhttps://apps.apple.com/app/testflight/id899247664",
    "Android · Get the signed APK from the sound engineer, open it and tap Install.",
    "Tap your personal link to open your mix in the app or browser. The whole-band link lets you pick your name. You can also enter a code while online.",
    "If the engineer is running WING Bridge, use your personal link and tap Connect via cloud. For direct control in the mobile app, join the mixer Wi-Fi in Settings and tap Connect to mixer.",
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
