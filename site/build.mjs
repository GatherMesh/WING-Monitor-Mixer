import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { icon } from "./icons.mjs";
import { publicOrigin as origin } from "../public/design/origins.js";

const repo = "https://github.com/GatherMesh/WING-Monitor-Mixer";
const bridge = {
  macos: {
    name: "macOS",
    icon: "apple",
    format: "macOS 14+ · Intel and Apple silicon",
    file: "MonitorPilot-Bridge-macOS-universal.zip",
    steps: [
      "Unzip the download and move MonitorPilot Bridge to Applications.",
      "Open MonitorPilot Bridge, allow local network access and enter your band code.",
      "Click Connect. Close the window to keep the bridge running in the menu bar."
    ]
  },
  windows: {
    name: "Windows",
    icon: "windows",
    format: "Windows x64 · Console app",
    file: "MonitorPilot-Bridge-Windows-x64.zip",
    steps: [
      "Extract the ZIP to a folder on your PC.",
      "Open monitorpilot-bridge.exe and enter the band code in the console window.",
      "Keep the window open for the show. Press Ctrl+C to disconnect."
    ]
  },
  linux: {
    name: "Linux",
    icon: "linux",
    format: "Linux x86-64 · Terminal app",
    file: "MonitorPilot-Bridge-Linux-x64.tar.gz",
    steps: [
      "In your download folder, run <code>tar -xzf MonitorPilot-Bridge-Linux-x64.tar.gz</code>.",
      "Run <code>./monitorpilot-bridge</code> and enter the band code when prompted.",
      "Leave the terminal open during the show. Press Ctrl+C to disconnect."
    ]
  }
};
const brand =
  '<a class="brand" href="/"><img src="/mark.svg" alt="" width="38" height="34">MonitorPilot</a>';
const open = `<a href="/mixer/" class="button small">Open mixer ${icon("arrow")}</a>`;
const page = (path, title, description, body, schema) => `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${origin + path}">
<meta name="theme-color" content="#090a0b">
<link rel="icon" href="/mark.svg">
<meta property="og:type" content="website">
<meta property="og:site_name" content="MonitorPilot">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${origin + path}">
<meta property="og:image" content="${origin}/assets/social.jpg">
<meta name="twitter:card" content="summary_large_image">
<link rel="preload" href="/assets/anton.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/site.css">
<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", ...(schema["@type"] ? {} : { "@type": "SoftwareApplication", applicationCategory: "MultimediaApplication" }), url: origin + path, description, ...schema })}</script>
<script defer src="/assets/site.js"></script>
</head><body>
<header><div class="wrap bar">${brand}
<nav id="nav" aria-label="Main"><a href="/#features">Features</a><a href="/#how-it-works">How it works</a><a href="/#downloads">Downloads</a><a href="/support">Support</a></nav>
${open}<button id="menu" aria-label="Menu" aria-expanded="false" aria-controls="nav">${icon("menu")}</button></div></header>
<main>${body}</main>
<footer><div class="wrap"><div class="bar">${brand}<div class="links"><a href="/mixer/">Web mixer</a><a href="/admin/">Show portal</a><a href="/support">Support</a><a href="/privacy">Privacy</a></div></div>
<p>© Queensland Christian Event Collective Pty Ltd. An independent app for the Behringer WING. No affiliation with or endorsement by Behringer.</p></div></footer>
</body></html>`;

function external(value) {
  if (!value) return;
  const url = new URL(value);
  if (url.protocol !== "https:") throw Error("App links must use HTTPS");
  return url.href.replaceAll("&", "&amp;");
}

export async function buildSite(web) {
  await cp("site/assets", web + "/assets", { recursive: true });
  const ios = external(process.env.IOS_APP_URL);
  const android = external(process.env.ANDROID_APP_URL);
  const mobile = {
    ios: {
      name: "iPhone and iPad",
      icon: "apple",
      format: ios ? "iOS and iPadOS" : "App Store · Coming soon",
      href: ios ?? "https://apps.apple.com/app/testflight/id899247664",
      label: ios ? "Get the iOS app" : "Install TestFlight",
      steps: ios
        ? [
            "Open the download link on your iPhone or iPad and install MonitorPilot."
          ]
        : [
            "The beta requires a tester invitation. Install Apple’s TestFlight on your iPhone or iPad to get started.",
            "Open your MonitorPilot tester invitation, then tap Install. Ask your engineer for an invitation if you don’t have one."
          ]
    },
    android: {
      name: "Android",
      icon: "android",
      format: android
        ? "Android phones and tablets"
        : "Google Play · Coming soon",
      href: android ?? "/mixer/",
      label: android ? "Download for Android" : "Open web mixer",
      steps: [
        android
          ? "Open the download on your Android device and install MonitorPilot."
          : "Ask your engineer for the signed MonitorPilot APK or use the web mixer with MonitorPilot Bridge."
      ]
    }
  };
  const paths = ["/"];
  for (const [slug, title, description] of [
    [
      "support",
      "MonitorPilot support",
      "Learn how to join your monitor mix, install the mobile apps and troubleshoot Wi-Fi or cloud control on a Behringer WING."
    ],
    [
      "privacy",
      "MonitorPilot privacy",
      "How MonitorPilot handles personal mix codes, show data, network settings and cloud connections."
    ]
  ]) {
    const path = "/" + slug;
    paths.push(path);
    const content = await readFile("portal/" + slug + ".html", "utf8");
    await writeFile(
      web + path + ".html",
      page(
        path,
        title,
        description,
        `<article class="wrap block article">${content}</article>`,
        { "@type": "WebPage", name: title }
      )
    );
  }
  const row = (href, symbol, label, format) =>
    `<a class="row" href="${href}">${icon(symbol)}<span>${label}<small>${format}</small></span>${icon("arrow")}</a>`;
  const rows = {};
  for (const [section, platforms] of Object.entries({
    mobile,
    desktop: bridge
  })) {
    rows[section] = "";
    for (const [key, platform] of Object.entries(platforms)) {
      const { name, format, steps, file } = platform;
      const path = "/download/" + key + "/";
      paths.push(path);
      rows[section] += row(path, platform.icon, name, format);
      const product = file ? "MonitorPilot Bridge" : "MonitorPilot";
      const title = `${file ? "Download " : ""}${product} for ${name}`;
      const description = file
        ? `Connect a Behringer WING console to your band’s web and mobile mixers with MonitorPilot Bridge for ${name}. Get the desktop software and pairing instructions.`
        : `Set up personal monitor mixing on ${name}. Adjust levels, pan, mute and EQ from the stage with MonitorPilot for Behringer WING.`;
      const href = file
        ? repo + "/releases/latest/download/" + file
        : platform.href;
      const body = `<section class="wrap block install">
      <a class="back" href="/#downloads">← All downloads</a>
      <div class="devices"><div><p class="eyebrow">${product}</p>
      <h1>${name}</h1><p>${format}</p>
      <a class="button primary" href="${href}">${icon(platform.icon)}${file ? "Download for " + name : platform.label}</a>
      ${file ? `<p class="note">${file}<br><a href="${repo}/releases">GitHub releases</a> · <a href="${repo}/releases/latest/download/SHA256SUMS">Checksums</a></p>` : '<p class="note">No install needed to <a href="/mixer/#demo">try the demo</a>.</p>'}
      </div><div><h2>${file ? "Pair your bridge" : "Join your mix"}</h2>
      ${file ? '<p>Use a computer with internet access on the WING network. Enable OSC on the desk and publish the console IP in the <a href="/admin/">show portal</a>.</p>' : ""}
      <ol>${steps.map(step => "<li>" + step + "</li>").join("")}
      <li>${file ? "Ask musicians to open their personal links and tap Connect via cloud. Keep the computer awake." : "Open your personal link or enter your mix code. Join the mixer Wi-Fi and tap Connect to mixer for direct control."}</li></ol>
      <a href="/support">Connection help ${icon("arrow")}</a></div></div></section>`;
      await mkdir(web + path, { recursive: true });
      await writeFile(
        web + path + "index.html",
        page(path, title, description, body, {
          name: product,
          operatingSystem: key === "ios" ? "iOS, iPadOS" : name,
          ...(file ? { downloadUrl: href } : {})
        })
      );
    }
  }
  rows.mobile += row("/mixer/", "web", "Web mixer", "Open in your browser");
  const home = (await readFile("site/home.html", "utf8")).replace(
    /{{(\w+)}}/g,
    (_, name) => rows[name] ?? icon(name)
  );
  await writeFile(
    web + "/index.html",
    page(
      "/",
      "MonitorPilot | Personal monitor mixing for Behringer WING",
      "Control your in-ear monitor mix from your phone, tablet or browser. Adjust channels, groups and six-band EQ on a Behringer WING. Try the interactive demo.",
      home,
      {
        name: "MonitorPilot",
        operatingSystem: "iOS, iPadOS, Android, Web",
        screenshot: origin + "/assets/mixer.webp"
      }
    )
  );
  await writeFile(
    web + "/robots.txt",
    `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`
  );
  await writeFile(
    web + "/sitemap.xml",
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map(path => `<url><loc>${origin + path}</loc></url>`).join("\n")}\n</urlset>\n`
  );
}
