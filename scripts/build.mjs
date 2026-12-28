import firebase from "../public/design/firebase-public.json" with { type: "json" };
import { build } from "esbuild";
import { mkdir, copyFile, rm } from "node:fs/promises";
const emulator = process.argv.includes("--emulator");
const opts = {
  bundle: true,
  format: "esm",
  minify: true,
  target: ["safari15", "chrome105"],
  define: {
    MIXER_EMULATOR: String(emulator),
    WING_DATABASE_URL: JSON.stringify(
      process.env.WING_DATABASE_URL ?? firebase.databaseURL
    )
  }
};
const base = "public/design/";
const web = emulator ? "dist/test" : "dist/hosting";
await rm(web, { recursive: true, force: true });
await mkdir(web + "/admin", { recursive: true });
const mobile = "dist/musician";
if (!emulator) {
  await rm(mobile, { recursive: true, force: true });
  await mkdir(mobile, { recursive: true });
}
const bundle = emulator ? web + "/bundle.js" : base + "bundle.js";
await build({ ...opts, entryPoints: [base + "prototype.js"], outfile: bundle });
await build({
  ...opts,
  entryPoints: ["portal/admin.js"],
  outfile: web + "/admin/admin.js"
});
for (const f of ["index.html", "admin.css"])
  await copyFile("portal/" + f, web + "/admin/" + f);
for (const f of [
  "index.html",
  "mixer.css",
  "mark.svg",
  ...(emulator ? [] : ["bundle.js"])
]) {
  await copyFile(base + f, web + "/" + f);
  if (!emulator) await copyFile(base + f, mobile + "/" + f);
}
for (const f of ["support.html", "privacy.html"])
  await copyFile("portal/" + f, web + "/" + f);
await mkdir(web + "/.well-known", { recursive: true });
for (const name of ["apple-app-site-association", "assetlinks.json"])
  await copyFile("portal/associations/" + name, web + "/.well-known/" + name);
