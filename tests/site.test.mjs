import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildSite } from "../site/build.mjs";
import { iosStore, androidStore } from "../portal/stores.js";
import hostingConfig from "../firebase.json" with { type: "json" };

await test("public pages, download targets and crawler boundaries", async t => {
  const dir = await mkdtemp(join(tmpdir(), "wing-site-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await buildSite(dir);
  const read = path => readFile(dir + path, "utf8");
  const home = await read("/index.html");
  const sitemap = await read("/sitemap.xml");
  assert.ok(home.includes('property="og:site_name" content="MonitorPilot"'));
  assert.ok(home.includes('rel="canonical" href="https://monitorpilot.org/"'));
  assert.doesNotMatch(sitemap, /web\.app/);
  assert.match(home, /href="\/mixer\/#demo"/);
  assert.doesNotMatch(home, /noindex|{{/);
  assert.doesNotMatch(sitemap, /\/(admin|mixer|join)/);
  assert.match(await read("/robots.txt"), /Sitemap: https:.*sitemap.xml/);
  const { headers, rewrites } = hostingConfig.hosting;
  assert.ok(
    !headers.some(
      rule =>
        rule.source === "**" && rule.headers.some(h => h.key === "X-Robots-Tag")
    )
  );
  assert.equal(
    rewrites.find(r => r.source === "/join").destination,
    "/mixer/index.html"
  );
  const workflow = await readFile(".github/workflows/desktop.yml", "utf8");
  const stores = { ios: iosStore, android: androidStore };
  for (const os of ["ios", "android", "macos", "windows", "linux"]) {
    const path = "/download/" + os + "/";
    assert.ok(home.includes('href="' + (stores[os] ?? path) + '"'));
    assert.ok(sitemap.includes(path + "</loc>"));
    const html = await read(path + "index.html");
    const metadata = JSON.parse(
      html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]
    );
    assert.ok(html.includes('rel="canonical" href="' + metadata.url + '"'));
    assert.equal(metadata.url, "https://monitorpilot.org" + path);
    assert.ok(html.includes('href="' + metadata.downloadUrl + '"'));
    if (stores[os]) {
      assert.equal(metadata.downloadUrl, stores[os]);
      continue;
    }
    assert.equal(metadata.name, "MonitorPilot Bridge");
    const root =
      "https://github.com/GatherMesh/WING-Monitor-Mixer/releases/latest/download/";
    assert.ok(metadata.downloadUrl.startsWith(root + "MonitorPilot-Bridge-"));
    assert.ok(workflow.includes(metadata.downloadUrl.slice(root.length)));
  }
});
