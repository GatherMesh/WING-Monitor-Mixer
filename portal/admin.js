import { joinLink, bandMessage } from "./invitations.js";
import { source, eligible } from "../public/design/sources.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  connectAuthEmulator
} from "firebase/auth";
import { ref as dbRef } from "firebase/database";
import { realtime } from "../public/design/rtdb.js";
import { app, db } from "../public/design/cloud.js";
import {
  newCode,
  newToken,
  validCode,
  displayCode
} from "../public/design/session.js";
import { upgradeStage } from "./stage.js";
import {
  listShows,
  newShow,
  publishShow,
  shared,
  syncBridge
} from "./shows.js";
const auth = getAuth(app);
if (MIXER_EMULATOR)
  connectAuthEmulator(auth, "http://127.0.0.1:9296", { disableWarnings: true });
const $ = s => document.querySelector(s);
const esc = s =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");
const routes = dbRef(
  realtime(app, app.options.databaseURL, MIXER_EMULATOR),
  "published"
);
let shows = [],
  selected;
async function sync(show) {
  try {
    await syncBridge(db, routes, show.id, show.stage);
  } catch {
    if (show === selected)
      status("Show saved. Bridge sync failed. Reload to retry.", true);
  }
}
let filter = "all";
let draft,
  base,
  tab = "mixes",
  dirty = false,
  saving = false;
const hints = {
  mixes:
    "Personal links open one mix. The band code can pair a bridge. The band message includes every personal link and code. Anyone with a personal link can control that mix while its cloud bridge is active. Publish changes before sharing.",
  channels:
    "Choose which sources appear and set their order. WING 3.1 supports 40 inputs, 8 aux channels and 16 buses. Each destination excludes itself. Bus sends have no pan.",
  groups:
    "Choose the groups shown on the mixer. Hiding a group keeps its individual channels available. Empty groups are omitted.",
  network:
    "Join the session before switching to the desk’s Wi-Fi. Changes go to every enabled mix."
};
function status(message, error = false) {
  $("#status").textContent = message;
  $("#status").classList.toggle("error", error);
}
function changed() {
  dirty = true;
  status("Unpublished changes");
  $("#publish").disabled = false;
  stats();
  sharing();
}
function stats() {
  $("#stats").textContent = [
    draft.mixes.filter(m => m.enabled).length + " mixes",
    draft.channels.filter(c => c.visible).length + " sources",
    draft.groups.filter(g => g.visible).length + " groups"
  ].join("  ·  ");
}
function gate(message) {
  $("#editor").hidden = true;
  $("#gate").hidden = false;
  $("#message").textContent = message;
  $("#login").hidden = !!auth.currentUser;
  $("#logout").hidden = !auth.currentUser;
}
$("#login").onclick = async () => {
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await signInWithPopup(auth, provider);
  } catch {
    gate("Sign-in did not finish. Allow pop-ups and try again.");
  }
};
function discard() {
  return !dirty || confirm("Discard unpublished changes?");
}
function hasOldCodes(stage) {
  return (
    (stage.bandCode && !validCode(stage.bandCode)) ||
    stage.mixes.some(m => !validCode(m.code))
  );
}
$("#logout").onclick = () => {
  if (!saving && discard())
    void signOut(auth).catch(() => status("Could not sign out. Retry.", true));
};
// Remembering the selection is optional when browser storage is unavailable.
function rememberedShow(uid, id) {
  try {
    const key = "wing.show." + uid;
    if (id) localStorage.setItem(key, id);
    else return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function showOptions() {
  const choices = shows.includes(selected) ? shows : [...shows, selected];
  $("#show").replaceChildren(
    ...choices.map(s => {
      const name = s === selected ? draft.name : s.stage.name;
      return new Option(name + (s.id === shared ? " (shared)" : ""), s.id);
    })
  );
  $("#show").value = selected.id;
}

function openShow(show, starter = false) {
  selected = show;
  base = show.stage;
  draft = upgradeStage(structuredClone(base));
  dirty = false;
  showOptions();
  render();
  $("#publish").disabled = !starter;
  if (starter) {
    status("Publish to save your first show.");
    return;
  }
  status("Published · revision " + base.version);
  if (hasOldCodes(base)) {
    changed();
    status("Publish to replace old invitations with 6-character codes.");
  } else if (
    !base.version ||
    !base.bandCode ||
    base.channels.length !== draft.channels.length
  )
    changed();
  else void sync(show);
  if (base.version) rememberedShow(auth.currentUser.uid, show.id);
}

async function load(id) {
  const user = auth.currentUser;
  if (!user) return;
  $("#editor").inert = true;
  try {
    const available = await listShows(db, user.uid);
    if (user !== auth.currentUser) return;
    shows = available;
    const preferred = id ?? rememberedShow(user.uid);
    openShow(
      shows.find(s => s.id === preferred) ??
        shows[0] ??
        newShow(db, user.uid, "My show"),
      !shows.length
    );
    $("#gate").hidden = true;
    $("#logout").hidden = false;
    $("#editor").hidden = false;
  } catch (e) {
    if (user !== auth.currentUser) return;
    const message =
      e.code === "permission-denied"
        ? "Could not open your shows. Sign out and sign in again with Google."
        : "Could not reach the server. Check your connection and reload.";
    if (selected && e.code !== "permission-denied") status(message, true);
    else gate(message);
  } finally {
    if (user === auth.currentUser) $("#editor").inert = false;
  }
}

$("#show").onchange = e => {
  const id = e.target.value;
  e.target.value = selected.id;
  if (!saving && discard()) void load(id);
};
const dialog = $("#show-dialog");
function editShow(action) {
  dialog.dataset.action = action;
  $("#show-title").textContent = action;
  $("#show-name").value =
    action === "New show"
      ? ""
      : action === "Duplicate show"
        ? draft.name.slice(0, 57) + " (copy)"
        : draft.name;
  $("#show-note").textContent =
    action === "Duplicate show"
      ? "Copies the current layout and network settings, including any Wi-Fi password. All codes will be new. Presets stay with the original show."
      : "Publish changes to save this show.";
  $("#show-name").setCustomValidity("");
  dialog.showModal();
  $("#show-name").select();
}
$("#new-show").onclick = () => editShow("New show");
$("#duplicate-show").onclick = () => editShow("Duplicate show");
$("#rename-show").onclick = () => editShow("Rename show");
$("#show-cancel").onclick = () => dialog.close();
$("#show-name").oninput = e => e.target.setCustomValidity("");
$("#show-form").onsubmit = e => {
  e.preventDefault();
  const action = dialog.dataset.action;
  const input = $("#show-name");
  const name = input.value.trim();
  if (
    !name ||
    shows.some(
      s =>
        (action !== "Rename show" || s.id !== selected.id) &&
        s.stage.name.toLowerCase() === name.toLowerCase()
    )
  ) {
    input.setCustomValidity(
      name ? "Choose a different show name." : "Enter a show name."
    );
    input.reportValidity();
    return;
  }
  if (action === "Rename show") {
    draft.name = name;
    showOptions();
    changed();
  } else {
    if (!discard()) return;
    tab = "mixes";
    openShow(
      newShow(
        db,
        auth.currentUser.uid,
        name,
        action === "Duplicate show" ? draft : null
      )
    );
  }
  dialog.close();
};
onAuthStateChanged(auth, user => {
  dirty = false;
  dialog.close();
  $("#show").replaceChildren();
  $("#show-name").value = "";
  shows = [];
  selected = base = draft = null;
  $("#content").replaceChildren();
  $("#band-code").textContent = "";
  gate(
    user
      ? "Loading your shows…"
      : "Sign in with Google to create a show and share mix links with your band."
  );
  if (user) void load();
});
window.addEventListener("beforeunload", e => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = true;
  }
});
$("#discard").onclick = () => {
  if (!saving && discard()) void load(base.version ? selected.id : undefined);
};
$("#publish").onclick = async () => {
  if ((!dirty && base.version) || saving) return;
  if (
    hasOldCodes(base) &&
    !confirm(
      "Replace old invitations with 6-character codes? Old links will stop working, paired bridges will need to reconnect and shared presets for replaced mix codes will be deleted."
    )
  )
    return;
  const show = selected;
  try {
    saving = true;
    $("#editor").inert = true;
    status("Publishing…");
    const next = await publishShow(db, show.id, base, draft);
    if (selected !== show) return;
    if (!shows.includes(show)) shows.push(show);
    show.stage = base = next;
    draft = structuredClone(next);
    dirty = false;
    $("#publish").disabled = true;
    render();
    status("Published · revision " + next.version);
    rememberedShow(auth.currentUser.uid, show.id);
    await sync(show);
  } catch (e) {
    if (show !== selected) return;
    status(
      e.code ? "Publish failed. Check your connection and sign-in." : e.message,
      true
    );
  } finally {
    saving = false;
    if (show === selected) $("#editor").inert = false;
  }
};
async function copy(value, label) {
  try {
    await navigator.clipboard.writeText(value);
    status(label + " copied" + (dirty ? " · Unpublished changes" : ""));
  } catch {
    prompt("Copy " + label, value);
  }
}
function sharing() {
  const disabled = !base.version || dirty || !draft.mixes.some(m => m.enabled);
  for (const el of document.querySelectorAll(
    "#copy-link,#copy-message,#band-code"
  ))
    el.disabled = disabled;
  for (const el of document.querySelectorAll(
    '[data-do="copy"],[data-do="link"]'
  ))
    el.disabled =
      disabled || !draft.mixes[el.closest("[data-i]").dataset.i]?.enabled;
}
$("#band-code").onclick = () => copy(displayCode(base.bandCode), "Band code");
$("#copy-link").onclick = () =>
  copy(joinLink(location.origin, base.bandCode), "Band link");
$("#copy-message").onclick = () =>
  copy(bandMessage(location.origin, base), "Band message");
$("#new-band").onclick = () => {
  if (
    confirm(
      "Replace the band code and link on publish? This disconnects paired bridges. Personal links stay active."
    )
  ) {
    draft.bandCode = newCode();
    changed();
    render();
  }
};
for (const button of document.querySelectorAll("[data-source]"))
  button.onclick = () => {
    filter = button.dataset.source;
    render();
  };

for (const b of document.querySelectorAll("nav button"))
  b.onclick = () => {
    tab = b.dataset.tab;
    render();
  };
const check = (key, flag, label) =>
  `<label><input class="${key}" type="checkbox" data-field="${key}" ${flag ? "checked" : ""}>${label}</label>`;
const name = r =>
  `<input class="name" aria-label="Name" maxlength="24" data-field="name" value="${esc(r.name)}">`;
const options = (items, value) =>
  items
    .map(
      ([id, label]) =>
        `<option value="${id}" ${value === id ? "selected" : ""}>${esc(label)}</option>`
    )
    .join("");
const arrows = i =>
  `<div class="arrows"><button aria-label="Move up" data-do="up" ${!i ? "disabled" : ""}>↑</button><button aria-label="Move down" data-do="down" ${i === draft[tab].length - 1 ? "disabled" : ""}>↓</button></div>`;
function row(r, i) {
  if (tab === "mixes")
    return `<div class="box" data-i="${i}"><div class="row">
 <select aria-label="Bus" data-field="number">${options(
   Array.from({ length: 16 }, (_, j) => [j + 1, "Bus " + (j + 1)]),
   r.number
 )}</select>
 ${name(r)} ${check("stereo", r.stereo, "Stereo")} ${check("enabled", r.enabled, "Enabled")}
 </div><div class="inline"><button class="code" data-do="copy" title="Copy code" ${r.enabled ? "" : "disabled"}>${displayCode(r.code)}</button>
 <button data-do="copy" ${r.enabled ? "" : "disabled"}>Copy code</button><button data-do="link">Copy link</button><button data-do="rotate">New code</button></div>
 <details><summary>Sources in this mix · ${draft.channels.filter(c => c.visible && eligible(c, r.number) && !r.hidden.includes(c.id)).length}</summary>
 <div class="choices">${draft.channels
   .filter(c => c.visible && eligible(c, r.number))
   .map(
     c =>
       `<label><input type="checkbox" data-channel="${c.id}" ${r.hidden.includes(c.id) ? "" : "checked"}>${source(c.id).label} · ${esc(c.name)}</label>`
   )
   .join("")}</div></details></div>`;
  const isGroup = tab === "groups";
  const field = isGroup ? "icon" : "group";
  const select = isGroup
    ? [
        "icon",
        [
          "mic",
          "voices",
          "drum",
          "bass",
          "guitar",
          "keys",
          "headphones",
          "speaker"
        ].map(x => [x, x])
      ]
    : ["group", [["", "Ungrouped"], ...draft.groups.map(g => [g.id, g.name])]];
  return `<div class="row" data-i="${i}">${isGroup ? `<input type="color" aria-label="Group colour" data-field="color" value="${r.color}">` : `<span class="num">${source(r.id).label}</span>`}
 ${name(r)}<select data-field="${field}" aria-label="${field}">${options(select[1], r[field])}</select>
 ${check("visible", r.visible, "Show")}${arrows(i)}</div>`;
}
function render() {
  $("#band").hidden = tab !== "mixes";
  $("#band-code").textContent = displayCode(draft.bandCode);
  $("#filters").hidden = tab !== "channels";
  for (const b of document.querySelectorAll("[data-source]"))
    b.setAttribute("aria-pressed", b.dataset.source === filter);
  stats();
  $("#hint").textContent = hints[tab];
  for (const b of document.querySelectorAll("nav button"))
    b.setAttribute("aria-pressed", b.dataset.tab === tab);
  if (tab === "network") {
    $("#content").innerHTML = `<div class="network box">${[
      ["ip", "WING mixer IP", "192.168.1.100"],
      ["ssid", "Wi-Fi name", "Network name"],
      ["password", "Wi-Fi password (optional)", "Leave blank to keep private"]
    ]
      .map(
        ([key, label, placeholder]) =>
          `<label>${label}<input type="${key === "password" ? "password" : "text"}" autocomplete="off" spellcheck="false" data-field="${key}" maxlength="${key === "ip" ? 15 : 64}" placeholder="${placeholder}" value="${esc(draft.network[key])}"></label>`
      )
      .join("")}
 <p>Anyone with the band code can pair a bridge. The local bridge follows the published IP and serves every enabled mix. Publishing disconnects cloud control until musicians reconnect. Only share a dedicated mixer network password. Anyone with a mix code can reveal it. Replacing a code cannot remove details already copied.</p></div>`;
  } else
    $("#content").innerHTML =
      draft[tab]
        .map((r, i) =>
          tab === "channels" && filter !== "all" && source(r.id).type !== filter
            ? ""
            : row(r, i)
        )
        .join("") +
      ((tab === "mixes" && draft.mixes.length < 16) ||
      (tab === "groups" && draft.groups.length < 16)
        ? `<button data-do="add">＋ Add ${tab === "mixes" ? "mix" : "group"}</button>`
        : "");
  sharing();
}
$("#content").oninput = ({ target: t }) => {
  const rowEl = t.closest("[data-i]");
  const r = rowEl ? draft[tab][rowEl.dataset.i] : draft.network;
  if (t.dataset.channel) {
    const id = draft.channels.find(c => String(c.id) === t.dataset.channel).id;
    r.hidden = t.checked ? r.hidden.filter(n => n !== id) : [...r.hidden, id];
    rowEl.querySelector("summary").textContent =
      "Sources in this mix · " +
      rowEl.querySelectorAll(".choices :checked").length;
  } else
    r[t.dataset.field] =
      t.type === "checkbox"
        ? t.checked
        : t.dataset.field === "number"
          ? Number(t.value)
          : t.value;
  changed();
  if (t.dataset.field === "number") render();
  if (t.dataset.field === "enabled") {
    if (r.enabled) r.code = newCode();
    render();
  }
};
$("#content").onclick = ({ target: t }) => {
  const action = t.dataset.do;
  if (!action) return;
  const list = draft[tab],
    i = Number(t.closest("[data-i]")?.dataset.i),
    r = list[i];
  if (action === "link")
    return copy(joinLink(location.origin, r.code), "Personal link");
  if (action === "copy") return copy(displayCode(r.code), "Mix code");
  if (action === "rotate") {
    if (
      !confirm(
        "Replace this code on publish? Its previous shared preset will be removed."
      )
    )
      return;
    r.code = newCode();
  } else if (action === "add") {
    if (tab === "groups")
      list.push({
        id: newToken(),
        name: "New group",
        color: "#51b7ff",
        icon: "mic",
        visible: true
      });
    else
      list.push({
        name: "New mix",
        enabled: true,
        stereo: true,
        number: Array.from({ length: 16 }, (_, n) => n + 1).find(
          n => !list.some(m => m.number === n)
        ),
        code: newCode(),
        hidden: []
      });
  } else {
    const step = action === "up" ? -1 : 1;
    let j = i + step;
    if (tab === "channels" && filter !== "all")
      while (list[j] && source(list[j].id).type !== filter) j += step;
    if (!list[j]) return;
    [list[i], list[j]] = [list[j], list[i]];
  }
  changed();
  render();
};
