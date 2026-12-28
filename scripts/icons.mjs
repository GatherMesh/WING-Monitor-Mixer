import sharp from "sharp";
import { readFile, readdir } from "node:fs/promises";
const logo = await readFile("public/design/mark.svg");
const dark = "#101216";
async function icon(path, width, height, scale, transparent = false) {
  const mark = await sharp(logo, { density: 900 })
    .resize(Math.round(Math.min(width, height) * scale))
    .png()
    .toBuffer();
  await sharp({
    create: {
      width,
      height,
      channels: transparent ? 4 : 3,
      background: transparent ? "#00000000" : dark
    }
  })
    .composite([{ input: mark, gravity: "center" }])
    .png()
    .toBuffer()
    .then(buf =>
      (transparent ? sharp(buf) : sharp(buf).removeAlpha()).png().toFile(path)
    );
}
const ios = "ios/App/App/Assets.xcassets/";
await icon(ios + "AppIcon.appiconset/AppIcon-512@2x.png", 1024, 1024, 0.68);
for (const file of await readdir(ios + "Splash.imageset"))
  if (file.endsWith(".png"))
    await icon(ios + "Splash.imageset/" + file, 2732, 2732, 0.16);
const res = "android/app/src/main/res/";
for (const folder of await readdir(res))
  if (/^(drawable|mipmap)/.test(folder)) {
    for (const file of await readdir(res + folder)) {
      if (!file.endsWith(".png")) continue;
      const path = res + folder + "/" + file;
      const { width, height } = await sharp(path).metadata();
      const front = file.includes("foreground");
      await icon(
        path,
        width,
        height,
        front ? 0.52 : file.includes("splash") ? 0.24 : 0.65,
        front
      );
    }
  }
