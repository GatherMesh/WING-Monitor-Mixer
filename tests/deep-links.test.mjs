import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  invitationCode,
  listenForInvitations
} from "../public/design/deep-links.js";
import { unseal } from "../public/design/session.js";
import { bandMessage, joinLink } from "../portal/invitations.js";
import { initialStage, projections } from "../portal/stage.js";

const origin = "https://monitorpilot.org";
const first = joinLink(origin, "ABC234");
const second = joinLink(origin, "XYZ789");

await test("native apps register the same invitation hosts and path as the mixer", async () => {
  const android = await readFile(
    "android/app/src/main/AndroidManifest.xml",
    "utf8"
  );
  const ios = await readFile("ios/App/App/App.entitlements", "utf8");
  for (const host of ["monitorpilot.org", "gathermesh-mixer-au.web.app"]) {
    assert.ok(android.includes(`android:host="${host}" android:path="/join"`));
    assert.ok(ios.includes(`<string>applinks:${host}</string>`));
    assert.equal(invitationCode(`https://${host}/join#code=ABC-234`), "ABC234");
  }
});

await test("portal links resolve to the assigned bus or the band picker", () => {
  const stage = initialStage();
  const sessions = projections(stage);
  function open(code) {
    const url = joinLink(origin, code);
    assert.equal(new URL(url).search, "");
    const key = invitationCode(url);
    assert.equal(key, code);
    return unseal(key, sessions.get(key).payload);
  }
  for (const mix of stage.mixes) {
    const layout = open(mix.code);
    assert.equal(Number(layout.bus.number), mix.number);
    assert.equal(layout.bus.name, mix.name);
    assert.equal(layout.layouts, undefined);
  }
  assert.equal(open(stage.bandCode).layouts.length, stage.mixes.length);
});

await test("old invitations still open, but the hosted portal shares MonitorPilot links", () => {
  const old = "https://gathermesh-mixer-au.web.app";
  const link = old + "/join#code=ABC-234";
  assert.equal(invitationCode(link), "ABC234");
  assert.equal(invitationCode(link, origin), null);
  assert.equal(invitationCode(link.replace(".app/", ".app.example/")), null);
  assert.equal(
    invitationCode(first.replace("https://", "https://user@")),
    null
  );
  for (const host of [
    old,
    "https://gathermesh-mixer-au.firebaseapp.com",
    origin
  ]) {
    assert.equal(joinLink(host, "ABC234"), first);
    const message = bandMessage(host, initialStage());
    assert.ok(
      message.includes(
        "https://apps.apple.com/us/app/monitorpilot/id6853025110"
      )
    );
    assert.ok(
      message.includes(
        "https://play.google.com/store/apps/details?id=com.gathermesh.monitormixer"
      )
    );
    assert.ok(message.includes(origin + "/join#code="));
    assert.doesNotMatch(message, /https:\/\/gathermesh-mixer-au\./);
  }
});

await test("normalize codes, including query links and the standalone web entry", () => {
  const web = "http://localhost:4173";
  assert.equal(invitationCode(origin + "/join?code=abc%20234"), "ABC234");
  assert.equal(invitationCode(origin + "/join#code=abc234"), "ABC234");
  for (const path of ["/join", "/", "/design/index.html", "/mixer/", "/mixer"])
    assert.equal(invitationCode(web + path + "#code=abc-234", web), "ABC234");
});

await test("ignore unrelated URLs and never select a mix for ambiguous or invalid codes", () => {
  for (const url of [
    "invalid",
    first.replace("https:", "http:"),
    first.replace(".org/", ".org.example/"),
    first.replace("/join", "/admin"),
    first.replace("/join", "/"),
    origin + "/join",
    "https://example.org/join#code=ABC-234"
  ])
    assert.equal(invitationCode(url), null);
  for (const suffix of [
    "#code=",
    "#code=123",
    "?code=ABC234#code=XYZ789",
    "#code=ABC234&code=XYZ789"
  ])
    assert.equal(invitationCode(origin + "/join" + suffix), "");
});

await test("a native launch opens once and later app links still work", async () => {
  const seen = [];
  let send;
  const app = {
    addListener(name, callback) {
      assert.equal(name, "appUrlOpen");
      send = callback;
    },
    getLaunchUrl: () => ({ url: first })
  };
  await listenForInvitations(app, url => seen.push(url));
  send({ url: second });
  assert.deepEqual(seen, [first, second]);
});

await test("a delayed launch URL cannot supersede a newer native link", async () => {
  const seen = [];
  const app = {
    addListener(_, callback) {
      callback({ url: second });
    },
    getLaunchUrl: () => ({ url: first })
  };
  await listenForInvitations(app, url => seen.push(url));
  assert.deepEqual(seen, [second]);
});
