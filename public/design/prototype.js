import { MixHistory } from "./undo.js";
import { source, canPan } from "./sources.js";
import {
  balancePeers,
  DemoMixerAdapter,
  channels as sampleChannels,
  defaultGroups
} from "./mixer-adapter.js";

const motion = matchMedia("(prefers-reduced-motion: reduce)");
let mixer = new DemoMixerAdapter(),
  buses = mixer.listBuses(),
  channels = sampleChannels;
let session = null,
  unsubscribe,
  joining = null,
  live = null;
import {
  onSnapshot,
  getDocFromServer,
  runTransaction
} from "firebase/firestore";
import { app, db as firestore, sessionRef, presetRef } from "./cloud.js";
import {
  normalize,
  validCode,
  displayCode,
  seal,
  unseal,
  presetAccess
} from "./session.js";
import { Capacitor } from "@capacitor/core";
import { Clipboard } from "@capacitor/clipboard";
import { Haptics } from "@capacitor/haptics";
import { Share } from "@capacitor/share";
import { App } from "@capacitor/app";
import { checkAndApplyUpdate } from "./updates.js";
import { invitationCode, listenForInvitations } from "./deep-links.js";
import { checkedEQ } from "./eq.js";
import { editEQ } from "./eq-editor.js";
import { mixerConnection } from "./connection.js";
import { saveMix, savedMix } from "./last-mix.js";
import { connectWing } from "./wing.js";
import { cloudDrags, connectRoom } from "./room.js";
import { musicianTransport } from "./rtdb.js";
const openRoom =
  MIXER_EMULATOR || WING_DATABASE_URL
    ? musicianTransport(app.options, WING_DATABASE_URL, MIXER_EMULATOR)
    : null;
const historyStack = new MixHistory();
const cloudGestures = cloudDrags(
  () => mixer.read(busId),
  state => {
    mixer.restore(busId, state);
    historyStack.cancel();
    updateUndo();
    render();
    if ($("#pan-dialog").open) showPan(panTarget);
    live?.resume();
    toast("Drag cancelled. No changes sent.");
  },
  writeLive
);
const native = Capacitor.isNativePlatform();
document.documentElement.classList.toggle(
  "android",
  Capacitor.getPlatform() === "android"
);

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const icon = name =>
  `<svg aria-hidden="true"><use href="#i-${escape(name)}"/></svg>`;
const escape = value =>
  String(value).replace(
    /[&<>"']/g,
    char =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]
  );
const stripColor = color => (/^#[0-9a-f]{6}$/i.test(color) ? color : "#919191");
const db = value =>
  value <= -90 ? "−∞" : `${value > 0 ? "+" : ""}${value.toFixed(1)}`;
const panText = value =>
  value === 0 ? "CENTRE" : `${value < 0 ? "LEFT" : "RIGHT"} ${Math.abs(value)}`;
let groups = defaultGroups,
  busId = "bus1",
  layer = "mca",
  spill = null,
  locked = false,
  panTarget = null,
  toastTimer;
function toast(message) {
  ($("dialog[open]") || document.body).append($("#toast"));
  $("#toast").textContent = message;
  $("#toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    $("#toast").hidden = true;
  }, 2200);
}
function openDialog(selector) {
  $$("dialog[open]").forEach(dialog => dialog.close());
  $(selector).showModal();
}
function updateUndo() {
  const count = historyStack.count;
  const button = $("#undo");
  button.disabled = locked || !count || !!$("[data-slider-active]");
  button.title = count
    ? `Undo last change (${count} available)`
    : "Undo last change";
  button.setAttribute("aria-label", button.title);
  button.querySelector(".phone").textContent =
    count > 1 ? `Undo ${count}` : "Undo";
}
function remember() {
  historyStack.begin(mixer, busId);
}
function finishEdit() {
  if (cloudGestures.active || $("[data-slider-active]")) return;
  historyStack.finish(mixer, busId);
  updateUndo();
}
function clearUndo() {
  historyStack.clear();
  updateUndo();
}
function bus() {
  return buses.find(item => item.id === busId);
}
function descriptors() {
  if (layer === "mca")
    return groups.map((group, index) => ({
      key: `g-${group.id}`,
      kind: "group",
      group,
      name: group.name,
      color: group.color,
      icon: group.icon,
      number: `Group ${index + 1}`
    }));
  const included = spill
    ? groups.find(group => group.id === spill).members
    : channels.map(channel => channel.id);
  return channels
    .filter(channel => included.includes(channel.id))
    .map(channel => {
      const group = groups.find(group => group.members.includes(channel.id));
      return {
        key: `c-${channel.id}`,
        kind: "channel",
        channel: channel.id,
        name: channel.name,
        color: group?.color || "#919191",
        icon: group?.icon || "mic",
        number:
          typeof channel.id === "number" ? channel.id : source(channel.id).label
      };
    });
}
function masterDescriptor() {
  return {
    key: "master",
    kind: "master",
    name: "Master",
    color: "#ffcf48",
    icon: bus().stereo ? "headphones" : "speaker",
    number: `Bus ${bus().number}`
  };
}
function readControl(item, state = mixer.read(busId)) {
  if (item.kind === "master")
    return { level: state.master, pan: state.masterPan, muted: state.muted };
  if (item.kind === "channel") return state.sends[item.channel];
  return {
    ...state.groups[item.group.id],
    muted: item.group.members.every(id => state.sends[id].muted)
  };
}
function setLevel(item, value) {
  if (item.kind === "master") {
    mixer.setMaster(busId, value);
    return mixer.read(busId).master;
  }
  if (item.kind === "channel")
    return mixer.setChannelLevel(busId, item.channel, value);
  return mixer.setGroupLevel(busId, item.group, value);
}
function setPan(item, value) {
  if (item.kind === "master") mixer.setMasterPan(busId, value);
  else if (item.kind === "channel")
    mixer.setChannelPan(busId, item.channel, value);
  else mixer.setGroupPan(busId, item.group, value);
}
function toggleMute(item) {
  if (locked) return;
  remember();
  const control = readControl(item);
  if (item.kind === "master")
    mixer.setMaster(busId, control.level, !control.muted);
  else if (item.kind === "channel")
    mixer.setChannelMuted(busId, item.channel, !control.muted);
  else mixer.setGroupMuted(busId, item.group, !control.muted);
  finishEdit();
  writeLive();
  render();
  $(`[data-mute="${CSS.escape(item.key)}"]`).focus({ preventScroll: true });
}
// Give small adjustments near unity more travel than the bottom of the fader.
const groupScale = [
  [6, 0],
  [0, 16],
  [-5, 30],
  [-10, 44],
  [-20, 60],
  [-30, 72],
  [-40, 82],
  [-60, 92],
  [-90, 100]
];
const channelScale = [[10, 0], ...groupScale.slice(1)];
function scaleFor(item) {
  return item.kind === "group" ? groupScale : channelScale;
}
function interpolate(scale, value, from) {
  const to = 1 - from;
  const index = scale.findIndex(point =>
    from ? point[from] >= value : point[from] <= value
  );
  if (index === 0) return scale[0][to];
  if (index === -1) return scale.at(-1)[to];
  const a = scale[index - 1],
    b = scale[index];
  return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
}
function graduations(scale) {
  return scale
    .map(([level, position], index) => {
      const label =
        level === -90
          ? "∞"
          : level > 0
            ? "+" + level
            : String(level).replace("-", "−");
      const next = scale[index + 1];
      const minor = next
        ? [1, 2, 3]
            .map(
              n =>
                `<i style="top:${position + (n * (next[1] - position)) / 4}%"></i>`
            )
            .join("")
        : "";
      return `<span style="top:${position}%" data-db="${level}" class="tick ${level === 0 ? "unity" : ""}">${label}</span>${minor}`;
    })
    .join("");
}

function pannable(item) {
  if (!bus().stereo) return false;
  if (item.kind === "channel") return canPan(item.channel);
  if (item.kind === "group") return item.group.members.some(canPan);
  return true;
}
function stripMarkup(item) {
  const control = readControl(item);
  const master = item.kind === "master";
  const scale = scaleFor(item);
  const name = escape(item.name);
  const disabled = locked ? "disabled" : "";
  const pan = pannable(item)
    ? `L<span class="pan-shape" style="--pan-position:${(control.pan + 100) / 2}%"></span>R`
    : bus().stereo
      ? "No pan"
      : "Mono";
  const identity = master
    ? `<button id="master-eq" class="identity ${(!live || live.eq) && mixer.read(busId).eq.on ? "enabled" : ""}" aria-label="Master EQ" aria-haspopup="dialog" ${disabled}>
        <span class="eq-badge">EQ</span><span class="name"><strong>Master</strong></span>
      </button>`
    : `<div class="identity" title="${name}">
    ${item.kind === "channel" ? `<small>${String(item.number).padStart(2, "0")}</small>` : ""}
    ${icon(item.icon)}
    <div class="name"><strong>${name}</strong></div>
  </div>`;
  return `${identity}
  <button class="pan-button" value="${control.pan}" data-pan="${escape(item.key)}" aria-label="${name} pan" title="${pannable(item) ? panText(control.pan) : pan}" ${!pannable(item) || locked ? "disabled" : ""}>${pan}</button>
  <div class="fader-area">
    <div class="rail">
      <div class="scale" aria-hidden="true">${graduations(scale)}</div>
      <div class="slot"></div>
      <div class="meters" aria-hidden="true"><i class="meter"></i>${master && bus().stereo ? '<i class="meter"></i>' : ""}</div>
      <span class="cap" style="top:${interpolate(scale, control.level, 0)}%"></span>
    </div>
    <input class="fader" data-control="${escape(item.key)}" aria-label="${name} level" aria-valuetext="${db(control.level)} dB" type="range" aria-orientation="vertical" min="-90" max="${scale[0][0]}" step="0.1" value="${control.level}" ${disabled}>
  </div>
  <output class="fader-value" aria-hidden="true">${db(control.level)}</output>
  <button class="mute" data-mute="${escape(item.key)}" aria-label="Mute ${name}" aria-pressed="${control.muted}" ${disabled}>${icon("mute")}<span>${control.muted ? "Muted" : "Mute"}</span></button>`;
}

function bindFader(input, item, faders) {
  const scale = scaleFor(item);
  const area = input.closest(".fader-area");
  const rail = area.querySelector(".rail");
  const cap = rail.querySelector(".cap");
  const output = area.nextElementSibling;
  function display(value) {
    input.value = value;
    input.setAttribute("aria-valuetext", `${db(value)} dB`);
    output.textContent = db(value);
    cap.style.top = interpolate(scale, value, 0) + "%";
  }
  function set(requested) {
    display(setLevel(item, requested));
  }
  if (item.kind !== "master") faders.push({ item, set });
  function startBalance() {
    const state = mixer.read(busId);
    const start = readControl(item, state);
    const peers = [];
    for (const peer of faders) {
      if (peer.item === item) continue;
      const { level, muted } = readControl(peer.item, state);
      if (muted || level <= -90) continue;
      peers.push({ level, set: peer.set });
    }
    bank.classList.add("balancing");
    if (native) Haptics.selectionChanged().catch(() => {});
    return {
      peers,
      level: start.level,
      valueAt(position) {
        // Keep the held fader fixed even when there is nothing else to move.
        if (!peers.length) return start.level;
        // Extend the virtual drag above the rail for a fader at its ceiling.
        const target =
          position < 0
            ? scale[0][0] * (1 - position / scale[1][1])
            : interpolate(scale, position, 1);
        return Math.round(target * 10) / 10;
      }
    };
  }
  bindSlider(input, rail, {
    kind: "volume",
    cap,
    hold: item.kind === "master" ? null : startBalance,
    update(value, balance) {
      if (balance) balancePeers(balance.peers, value - balance.level);
      else set(value);
      writeLive();
      if (motion.matches) updateMeters();
    },
    position: value => interpolate(scale, value, 0),
    valueAt: position => Math.round(interpolate(scale, position, 1) * 2) / 2
  });
  // Desk feedback updates the existing strip, preserving focus and scrolling.
  const strip = area.closest(".strip");
  const mute = strip.querySelector(".mute");
  const panButton = strip.querySelector(".pan-button");
  return state => {
    const { level, muted, pan } = readControl(item, state);
    if (input.valueAsNumber !== level) display(level);
    if (strip.classList.contains("is-muted") !== muted) {
      strip.classList.toggle("is-muted", muted);
      mute.setAttribute("aria-pressed", muted);
      mute.querySelector("span").textContent = muted ? "Muted" : "Mute";
    }
    if (pannable(item) && Number(panButton.value) !== pan)
      updatePanButton(item, pan);
  };
}

const defaultPanSpeed = 0.25;
// Check both dimensions so a phone stays at quarter speed in landscape.
const largeScreen = matchMedia("(min-width: 600px) and (min-height: 600px)");
const speeds = {};
for (const picker of $$("[data-speed]")) {
  const kind = picker.dataset.speed;
  const key = "gather-drag-" + kind;
  let custom;
  try {
    const saved = Number(localStorage.getItem(key));
    if ([0.25, 0.5, 0.75, 1].includes(saved)) custom = saved;
  } catch {
    // The controls also work without persistent storage.
  }
  function updateSpeed() {
    const fallback =
      kind === "pan" ? defaultPanSpeed : largeScreen.matches ? 0.75 : 0.25;
    speeds[kind] = custom ?? fallback;
    picker.value = String(speeds[kind]);
  }
  updateSpeed();
  if (kind === "volume") largeScreen.addEventListener("change", updateSpeed);
  picker.addEventListener("change", () => {
    custom = Number(picker.value);
    updateSpeed();
    try {
      localStorage.setItem(key, picker.value);
    } catch {
      toast("Drag speed changed for this visit only");
    }
  });
}

let pendingHold;
// Work in track percentages so speed stays constant across the dB taper.
// A drag is relative to the starting value, even if it begins off the cap.
function bindSlider(
  input,
  rail,
  { kind, position, valueAt, update, cap, open, hold }
) {
  const area = open ? input : input.parentElement;
  const vertical = kind === "volume";
  const axis = vertical ? "clientY" : "clientX";
  const cross = vertical ? "clientX" : "clientY";
  let gesture, lastTap, suppressClick;
  if (open) {
    // A tap opens the full pan editor. A drag stays on the mixer.
    input.addEventListener("click", event => {
      if (!suppressClick || !event.detail) open();
    });
  } else {
    let repeating = false;
    input.addEventListener("keydown", event => {
      repeating = event.repeat;
    });
    input.addEventListener("keyup", () => {
      repeating = false;
    });
    input.addEventListener("input", () => {
      if (!repeating) remember();
      update(Number(input.value));
      finishEdit();
    });
  }

  area.addEventListener("pointerdown", event => {
    // A second finger means independent drags, never a bank-wide move.
    clearTimeout(pendingHold);
    if (
      locked ||
      input.disabled ||
      event.button !== 0 ||
      gesture ||
      bank.classList.contains("balancing")
    )
      return;
    suppressClick = false;
    const rect = rail.getBoundingClientRect();
    let length = vertical ? rect.height : rect.width;
    // At the default speed, a touch drag on a strip can use the screen width
    // to sweep the full pan range.
    if (open && event.pointerType === "touch")
      length = Math.max(
        length,
        document.documentElement.clientWidth * defaultPanSpeed
      );
    gesture = {
      id: event.pointerId,
      time: event.timeStamp,
      start: event[axis],
      across: event[cross],
      origin: vertical ? rect.top : rect.left,
      length,
      speed: speeds[kind],
      position: position(Number(input.value)),
      value: Number(input.value),
      dragging: false,
      changed: false
    };
    if (hold && event.isPrimary) {
      pendingHold = gesture.timer = setTimeout(() => {
        if (area.isConnected && !locked) gesture.balance = hold();
      }, 500);
    }
    if (live?.cloud) cloudGestures.begin(event.pointerId);
    area.setPointerCapture(event.pointerId);
    area.toggleAttribute("data-slider-active", true);
    updateUndo();
    input.focus({ preventScroll: true });
  });

  function change(value) {
    if (value === gesture.value) return;
    if (!gesture.changed) remember();
    gesture.changed = true;
    gesture.value = value;
    update(value, gesture.balance);
  }
  function move(event) {
    const delta = event[axis] - gesture.start;
    const across = Math.abs(event[cross] - gesture.across);
    if (Math.abs(delta) >= 5 || across >= 5) clearTimeout(gesture.timer);
    if (!gesture.dragging && (Math.abs(delta) < 5 || Math.abs(delta) < across))
      return;
    gesture.dragging = true;
    lastTap = null;
    const next =
      gesture.position + (100 * delta * gesture.speed) / gesture.length;
    change(gesture.balance ? gesture.balance.valueAt(next) : valueAt(next));
  }
  function tap(event) {
    // Use pointer events because touch browsers don't reliably emit dblclick.
    // Keep the undo snapshot from before the first tap on the track.
    if (
      lastTap &&
      lastTap.undo === historyStack.last &&
      lastTap.target === panTarget &&
      lastTap.type === event.pointerType &&
      event.timeStamp - lastTap.time <= 350 &&
      Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= 24
    ) {
      gesture.changed = lastTap.changed;
      if (lastTap.changed) historyStack.begin(mixer, busId, true);
      change(0);
      lastTap = null;
      return;
    }
    const distance = gesture.start - gesture.origin;
    const radius = cap ? cap.offsetHeight / 2 : 8;
    if (Math.abs(distance - (gesture.length * gesture.position) / 100) > radius)
      change(valueAt((100 * distance) / gesture.length));
    lastTap = {
      target: panTarget,
      x: event.clientX,
      y: event.clientY,
      type: event.pointerType,
      time: event.timeStamp,
      changed: gesture.changed,
      undo: historyStack.last
    };
  }
  area.addEventListener("pointermove", event => {
    if (gesture?.id === event.pointerId) move(event);
  });
  function finish() {
    clearTimeout(gesture.timer);
    if (gesture.balance) bank.classList.remove("balancing");
    area.removeAttribute("data-slider-active");
    gesture = null;
  }
  area.addEventListener("pointerup", event => {
    if (gesture?.id !== event.pointerId) return;
    move(event);
    if (open) suppressClick = gesture.dragging;
    else if (
      !gesture.dragging &&
      Math.abs(event[cross] - gesture.across) < 10 &&
      event.timeStamp - gesture.time <= 350
    )
      tap(event);
    else lastTap = null;
    finish();
    cloudGestures.finish(event.pointerId);
    finishEdit();
  });
  function cancel(event) {
    if (gesture?.id !== event.pointerId) return;
    const changed = gesture.changed;
    finish();
    lastTap = null;
    cloudGestures.finish(event.pointerId, changed);
    finishEdit();
  }
  area.addEventListener("pointercancel", cancel);
  area.addEventListener("lostpointercapture", cancel);
}

const bank = $("#channel-bank");
let refreshStrips;
function render() {
  const scroll = bank.scrollLeft;
  const items = descriptors(),
    master = masterDescriptor();
  $('[data-layer="mca"]').disabled = !groups.length;
  bank.className = `bank ${layer}`;
  bank.innerHTML = items
    .map(
      item =>
        `<article class="strip ${readControl(item).muted ? "is-muted" : ""}" data-key="${escape(item.key)}" style="--color:${stripColor(item.color)}" aria-label="${escape(item.name)}">${stripMarkup(item)}</article>`
    )
    .join("");
  $("#master").innerHTML = stripMarkup(master);
  $("#master-eq").onclick = showEQ;
  $("#master").classList.toggle("is-muted", readControl(master).muted);
  $("#master").style.setProperty("--color", master.color);
  $("#select-bus").innerHTML =
    `${icon(master.icon)}<strong>${escape(bus().name)}</strong><span><small class="mode">${mode()} · </small>Bus ${escape(bus().number)}</span>${icon("chevron")}`;
  $("#select-bus").setAttribute(
    "aria-label",
    `Select mixbus, ${bus().name}, bus ${bus().number}, ${mode()}`
  );
  const all = [...items, master];
  const faders = [];
  refreshStrips = $$(".fader").map((input, index) =>
    bindFader(input, all[index], faders)
  );
  $$("[data-pan]").forEach((button, index) => {
    if (!button.disabled) bindPan(button, all[index]);
  });
  $$("[data-mute]").forEach((button, index) =>
    button.addEventListener("click", () => toggleMute(all[index]))
  );
  $("#spill-buttons").hidden = layer !== "mix" || !groups.length;
  $("#spill-buttons").innerHTML = [{ id: "", name: "All" }, ...groups]
    .map(
      group =>
        `<button data-spill="${escape(group.id)}" aria-pressed="${(spill || "") === group.id}" style="--color:${stripColor(group.color || "#ffffff")}">${escape(group.name)}</button>`
    )
    .join("");
  $("#filter").hidden = layer !== "mix";
  if (layer === "mix") {
    const picker = $("#channel-filter");
    picker.replaceChildren(
      new Option("All channels", ""),
      ...groups.map(group => new Option(group.name, group.id))
    );
    picker.value = spill || "";
    $("#filter strong").textContent = spill
      ? picker.selectedOptions[0].text
      : "All";
  }
  sizeBank();
  bank.scrollLeft = scroll;
  updatePaging();
  updateMeters();
}
$("#select-bus").addEventListener("click", () =>
  session ? showConnection() : showBuses()
);
$("#spill-buttons").addEventListener("click", event => {
  const button = event.target.closest("[data-spill]");
  if (!button) return;
  filterChannels(spill === button.dataset.spill ? "" : button.dataset.spill);
  $('#spill-buttons [aria-pressed="true"]').scrollIntoView({
    block: "nearest",
    inline: "nearest"
  });
});

$("#channel-filter").addEventListener("change", event =>
  filterChannels(event.target.value)
);
function filterChannels(id) {
  spill = id || null;
  render();
  bank.scrollLeft = 0;
  updatePaging();
}

let visible, stride;
function sizeBank() {
  const gap = parseFloat(getComputedStyle(bank).columnGap);
  const minimum = window.innerWidth < 960 ? 96 : 122;
  const capacity = Math.max(
    1,
    Math.floor((bank.clientWidth + gap) / (minimum + gap))
  );
  const count = bank.childElementCount;
  visible = Math.min(count, capacity, Number($("#fader-count").value));
  const columns = capacity <= 3 ? visible : Math.max(visible, 3);
  stride = (bank.clientWidth + gap) / columns;
  bank.style.gridAutoColumns = `${stride - gap}px`;
  $("#paging").classList.toggle("single", count <= visible);
  $("#bank-navigation").hidden = layer === "mca" && count <= visible;
  updatePaging();
}
function updatePaging() {
  const start = Math.round(bank.scrollLeft / stride);
  const count = bank.childElementCount;
  $("#page-range").textContent = `${start + 1}–${start + visible} / ${count}`;
  $("#previous").disabled = start <= 0;
  $("#next").disabled = start + visible >= count;
}
bank.addEventListener("scroll", updatePaging);
// Showing the pager can change the bank height. Resize outside observer delivery.
new ResizeObserver(() => requestAnimationFrame(sizeBank)).observe(bank);
$("#previous").onclick = () => (bank.scrollLeft -= stride * visible);
$("#next").onclick = () => (bank.scrollLeft += stride * visible);

function setLayer(value) {
  layer = value;
  $$("[data-layer]").forEach(button => {
    const active = button.dataset.layer === layer;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active);
  });
  render();
  $("#channel-bank").scrollLeft = 0;
}
function showBuses() {
  $("#bus-options").innerHTML = buses
    .map(
      item =>
        `<button class="bus-tile" aria-pressed="${item.id === busId}" data-bus="${escape(item.id)}">
      ${icon(item.stereo ? "headphones" : "speaker")}<strong>${escape(item.name)}</strong>
      <span>Bus ${escape(item.number)} · ${item.stereo ? "Stereo" : "Mono"}</span>${item.id === busId ? icon("check") : ""}
    </button>`
    )
    .join("");
  $$("[data-bus]").forEach(button =>
    button.addEventListener("click", () => {
      busId = button.dataset.bus;
      clearUndo();
      $("#bus-dialog").close();
      render();
    })
  );
  openDialog("#bus-dialog");
}
let refreshEQ;
function showEQ() {
  if (locked) return;
  if (live && !live.eq)
    return toast(
      "EQ unavailable. Check the STD bus EQ model and bridge version."
    );
  refreshEQ = editEQ({
    bus: bus(),
    eq: mixer.read(busId).eq,
    live: !!live,
    apply(eq, original) {
      if (locked || original !== JSON.stringify(mixer.read(busId).eq))
        return toast("EQ changed. Reopen it to check the settings.");
      remember();
      mixer.setMasterEQ(busId, eq);
      finishEdit();
      writeLive();
      render();
    }
  });
}
function showPan(item) {
  panTarget = item;
  $("#pan-title").textContent = `${item.number} · ${item.name}`;
  $("#pan-dialog").style.setProperty("--color", item.color);
  $("#pan-range").value = readControl(item).pan;
  updatePanDisplay();
  if (!$("#pan-dialog").open) openDialog("#pan-dialog");
}
function updatePanDisplay() {
  const value = Number($("#pan-range").value);
  $("#large-pan-shape").style.setProperty(
    "--pan-position",
    `${(value + 100) / 2}%`
  );
  $("#pan-readout").textContent = panText(value);
  $("#pan-range").setAttribute("aria-valuetext", panText(value));
  updatePanButton(panTarget, value);
}
function updatePanButton(item, value) {
  const button = $(`[data-pan="${CSS.escape(item.key)}"]`);
  button.value = value;
  button.title = panText(value);
  button
    .querySelector(".pan-shape")
    .style.setProperty("--pan-position", `${(value + 100) / 2}%`);
}
function bindPan(input, item) {
  const rail = item ? input.querySelector(".pan-shape") : $("#large-pan-shape");
  bindSlider(input, rail, {
    kind: "pan",
    open: item ? () => showPan(item) : null,
    position: value => (value + 100) / 2,
    valueAt: position =>
      Math.min(100, Math.max(-100, Math.round(position * 2 - 100))),
    update(value) {
      setPan(item || panTarget, value);
      writeLive();
      if (item) updatePanButton(item, value);
      else {
        input.value = value;
        updatePanDisplay();
      }
    }
  });
}
bindPan($("#pan-range"));
$("#pan-centre").addEventListener("click", () => {
  remember();
  setPan(panTarget, 0);
  finishEdit();
  writeLive();
  showPan(panTarget);
});
for (const [selector, step] of [
  ["#pan-prev", -1],
  ["#pan-next", 1]
])
  $(selector).addEventListener("click", () => {
    const items = [...descriptors(), masterDescriptor()].filter(pannable),
      index = items.findIndex(item => item.key === panTarget.key);
    showPan(items[(index + step + items.length) % items.length]);
  });
$$("[data-layer]").forEach(button =>
  button.addEventListener("click", () => setLayer(button.dataset.layer))
);
$$("[data-close]").forEach(button =>
  button.addEventListener("click", () => button.closest("dialog").close())
);
$$("dialog").forEach(dialog =>
  dialog.addEventListener("click", event => {
    const r = dialog.getBoundingClientRect();
    if (
      dialog.id !== "link-dialog" &&
      event.target === dialog &&
      (event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom)
    )
      dialog.close();
  })
);
$("#lock").addEventListener("click", () => {
  if (native) Haptics.selectionChanged().catch(() => {});
  locked = !locked;
  updateUndo();
  $("#app").classList.toggle("locked", locked);
  $("#lock").setAttribute("aria-pressed", locked);
  $("#lock").setAttribute(
    "aria-label",
    locked ? "Unlock faders" : "Lock faders"
  );
  $("#lock").innerHTML =
    icon(locked ? "lock" : "unlock") +
    `<span class="phone">${locked ? "Unlock" : "Lock"}</span>`;
  $("#lock").title = locked ? "Unlock faders" : "Lock faders";
  render();
});
$("#settings").addEventListener("click", () => openDialog("#settings-dialog"));
$("#info").addEventListener("click", () => openDialog("#info-dialog"));
for (const button of $$("#connection,#demo-settings"))
  button.onclick = showConnection;
$$("[data-visibility]").forEach(input =>
  input.addEventListener("change", () =>
    $("#app").classList.toggle(`no-${input.dataset.visibility}`, !input.checked)
  )
);
$("#fader-count").addEventListener("input", event => {
  sizeBank();
  $("#count-value").textContent = event.target.value;
});
$("#meter-opacity").addEventListener("input", event => {
  $("#app").style.setProperty("--meter-opacity", event.target.value);
  $("#opacity-value").textContent = Number(event.target.value).toFixed(2);
});
$("#undo").addEventListener("click", () => {
  if (locked || !historyStack.undo(mixer, busId)) return;
  updateUndo();
  writeLive();
  render();
  const remaining = historyStack.count;
  toast(
    remaining ? `Undone · ${remaining} more available` : "Last change undone"
  );
});
$("#reset-mix").addEventListener("click", () => {
  if (locked) return toast("Unlock faders to reset the mix");
  openDialog("#reset-dialog");
});
$("#confirm-reset").addEventListener("click", () => {
  remember();
  mixer.reset(busId);
  finishEdit();
  render();
  $("#reset-dialog").close();
});
function mode() {
  return live?.cloud ? "Cloud" : live ? "Live" : session ? "Offline" : "Demo";
}
function clearLiveControls() {
  $("#eq-dialog").close();
  $("#pan-dialog").close();
  cloudGestures.clear();
  live = null;
  $("#app").classList.remove("live");
  $("#reset-mix").disabled = false;
}
function stopLive() {
  connection.stop();
  $("#link-dialog").close();
  clearLiveControls();
}
function updateMode() {
  $("#connection").textContent = mode();
  $("#connection").setAttribute("aria-label", mode() + " · Connection");
  $("#app").classList.toggle("live", !!live);
  $("#reset-mix").disabled = !!live;
  render();
}
function writeLive() {
  if (live && !cloudGestures.active) live.push(mixer.read(busId));
}
function applyLayout(next, refresh = false) {
  stopLive();
  const previous =
    refresh && busId === next?.layout.bus.id ? mixer.read(busId) : null;
  session = next;
  const layout = session?.layout;
  mixer = new DemoMixerAdapter(layout);
  groups = layout?.groups ?? defaultGroups;
  channels = layout?.channels ?? sampleChannels;
  buses = mixer.listBuses();
  busId = buses[0].id;
  if (previous) restoreVisible(previous);
  spill = null;
  clearUndo();
  if (locked && !refresh) $("#lock").click();
  $("#app").hidden = false;
  $("#app").classList.toggle("session", !!session);
  for (const el of $$('[data-visibility="meters"], #meter-opacity'))
    el.closest("label").hidden = !!session;
  $("[data-layer=mca]").disabled = !groups.length;
  $("#connection").title = session
    ? "Session and connection"
    : "Practice mixer";
  $("#connection").textContent = mode();
  $("#connection").setAttribute("aria-label", mode() + " · Connection");
  $("#demo-settings").textContent = "Session & connection";
  $("#network-password").textContent = "";
  pendingBand = null;
  $("#band-choices").replaceChildren();
  $("#join-code").value = "";
  $("#forget-saved").hidden = true;
  $$("dialog[open]").forEach(d => d.close());
  setLayer(groups.length ? (refresh ? layer : "mca") : "mix");
}
// Copy only known, bounded fields from a saved plan. Never apply these to hardware.
function restoreVisible(saved) {
  const target = mixer.read(busId);
  const value = (v, max) => {
    if (!Number.isFinite(v) || v < -90 || v > max) throw Error();
    return v;
  };
  const pan = v => {
    if (!Number.isFinite(v) || Math.abs(v) > 100) throw Error();
    return bus().stereo ? v : 0;
  };
  for (const key of ["groups", "sends"])
    for (const [id, t] of Object.entries(target[key])) {
      const src = saved[key][id];
      if (!src) continue;
      t.level = value(src.level, key === "groups" ? 6 : 10);
      if (key === "sends") {
        delete t.belowFloor;
        if (t.level === -90 && src.belowFloor > 0)
          t.belowFloor = value(src.belowFloor, 96);
      }
      t.pan = pan(src.pan);
      t.muted = src.muted === true;
    }
  target.master = value(saved.master, 10);
  if (saved.eq !== undefined) target.eq = checkedEQ(saved.eq);
  target.masterPan = pan(saved.masterPan);
  target.muted = saved.muted === true;
  mixer.restore(busId, target);
}
$("#manage-shows").hidden = native;
let pendingBand = null;
function joinScreen() {
  resetJoin();
  pendingBand = null;
  $("#band-picker").hidden = true;
  $("#band-choices").replaceChildren();
  $("#join-form").hidden = false;
  $("#join-dialog").setAttribute("aria-labelledby", "join-title");
  $("#join-cancel").hidden = $("#app").hidden;
  $("#join-error").hidden = true;
  openDialog("#join-dialog");
}
function leave() {
  unsubscribe?.();
  unsubscribe = null;
  stopLive();
  session = null;
  rememberMix();
  $("#forget-saved").hidden = true;
  $("#join-code").value = "";
  $("#network-password").textContent = "";
  $("#network-ssid").textContent = "";
  $("#network-ip").textContent = "";
  $("#app").hidden = true;
  bank.replaceChildren();
  $("#master").replaceChildren();
  try {
    localStorage.removeItem("last-layout");
  } catch {}
  joinScreen();
}
function rememberMix(route = null) {
  void saveMix(session, route).catch(() => {
    toast(
      session
        ? "Couldn’t remember the mix on this device."
        : "Couldn’t clear the saved mix."
    );
  });
}
function joinError(message) {
  $("#join-error").textContent = message;
  $("#join-error").hidden = false;
}
$("#join-dialog").addEventListener("cancel", e => {
  if ($("#app").hidden) {
    e.preventDefault();
    if (pendingBand) joinScreen();
  }
});
$("#join-dialog").addEventListener("close", () => {
  if (!$("#join-dialog").open) resetJoin();
  if ($("#app").hidden && !$("#join-dialog").open) joinScreen();
});
$("#join-cancel").onclick = () => $("#join-dialog").close();
$("#join-session").onclick = () => {
  if (session?.band) chooseMix(session.code, session.band);
  else joinScreen();
};
$("#other-code").onclick = () => {
  $("#join-code").value = "";
  joinScreen();
};
$("#band-back").onclick = () => $("#join-dialog").close();
function enterMix(code, layout, band, offline, saved) {
  applyLayout({
    code,
    layout,
    band,
    access: layout.preset ?? presetAccess(code)
  });
  watch(code);
  if (!saved) rememberMix();
  if (layout.network.ip) {
    if (saved?.route === "wifi" && native) connect(false);
    else if (saved?.route === "cloud" && openRoom && !band) connect(true);
    else if (native || (openRoom && !band)) showConnection();
  }
  if (offline) toast("Offline · using the last saved layout");
}
function chooseMix(code, band, offline = false) {
  pendingBand = { code, band, offline };
  $("#join-form").hidden = true;
  $("#band-picker").hidden = false;
  $("#band-back").hidden = $("#app").hidden;
  $("#join-dialog").setAttribute("aria-labelledby", "band-title");
  $("#band-choices").replaceChildren(
    ...band.layouts.map(({ bus }, i) => {
      const b = document.createElement("button");
      const name = document.createElement("strong"),
        label = document.createElement("span");
      name.textContent = bus.name;
      label.textContent = "Bus " + bus.number;
      b.append(name, label);
      b.onclick = () => {
        if (!pendingBand || pendingBand.band !== band) return;
        pendingBand = null;
        enterMix(code, band.layouts[i], band, offline);
      };
      return b;
    })
  );
  if (!$("#join-dialog").open) openDialog("#join-dialog");
  $("#band-title").focus();
}

$("#leave").onclick = leave;
$("#practice").onclick = () => {
  unsubscribe?.();
  unsubscribe = null;
  applyLayout(null);
};
function watch(code) {
  unsubscribe?.();
  unsubscribe = onSnapshot(
    sessionRef(code),
    { includeMetadataChanges: true },
    snapshot => {
      if (session?.code !== code || snapshot.metadata.fromCache) return;
      if (!snapshot.exists()) {
        leave();
        joinError("This code is no longer active. Ask for a new code.");
        return;
      }
      const payload = snapshot.data().payload;
      try {
        const data = unseal(code, payload);
        if (data.version !== session.layout.version) {
          const band = data.layouts ? data : null;
          const layout = band
            ? band.layouts.find(l => l.preset.id === session.access.id)
            : data;
          if (!layout) {
            leave();
            joinError(
              "This mix is no longer available. Rejoin the band to choose another."
            );
            return;
          }
          applyLayout(
            { code, layout, band, access: layout.preset ?? presetAccess(code) },
            true
          );
          toast("Layout updated. Reconnect to control the mixer.");
        }
        try {
          localStorage.setItem(
            "last-layout",
            JSON.stringify({ payload, time: Date.now() })
          );
        } catch {}
      } catch {
        leave();
        joinError("Could not open this layout. Check the code.");
      }
    },
    () => {
      if (session?.code === code)
        toast("Layout updates paused. Rejoin to retry.");
    }
  );
}
function timeout(promise) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("Timeout")), 8000);
    })
  ]).finally(() => clearTimeout(timer));
}
let restoreTimer;
function resetJoin() {
  clearTimeout(restoreTimer);
  joining = null;
  $("#join-submit").disabled = false;
  $("#join-submit").textContent = "Join mix";
}
$("#join-form").onsubmit = event => {
  event.preventDefault();
  void join(normalize($("#join-code").value));
};
$("#forget-saved").onclick = leave;
$("#join-code").addEventListener("input", resetJoin);
async function join(code, saved) {
  if (!validCode(code))
    return joinError("Enter your 6-character code, like AAA-AAA.");
  if (joining?.code === code) return;
  clearTimeout(restoreTimer);
  $("#join-code").value = saved ? "" : displayCode(code);
  const attempt = { code };
  joining = attempt;
  const current = () =>
    joining === attempt &&
    $("#join-dialog").open &&
    (saved
      ? !$("#join-code").value
      : code === normalize($("#join-code").value));
  $("#join-error").hidden = true;
  $("#join-submit").disabled = true;
  $("#join-submit").textContent = saved ? "Rejoining last mix…" : "Joining…";
  try {
    let layout,
      offline = false;
    try {
      const snapshot = await timeout(getDocFromServer(sessionRef(code)));
      if (!current()) return;
      if (!snapshot.exists()) {
        if (saved) leave();
        return joinError(
          "Code not found. Check the code or ask your engineer."
        );
      }
      layout = unseal(code, snapshot.data().payload);
    } catch {
      if (!current()) return;
      const cache = JSON.parse(localStorage.getItem("last-layout"));
      if (!cache || Date.now() - cache.time > 43200000) throw Error();
      layout = unseal(code, cache.payload);
      offline = true;
    }
    if (layout.layouts) {
      const selected =
        saved && layout.layouts.find(mix => mix.preset?.id === saved.id);
      if (selected) enterMix(code, selected, layout, offline, saved);
      else chooseMix(code, layout, offline);
    } else enterMix(code, layout, null, offline, saved);
  } catch {
    if (current() && saved) {
      resetJoin();
      joinError(
        "Can’t reach the saved mix. Retrying in 10s, or enter another code."
      );
      restoreTimer = setTimeout(() => void join(code, saved), 10000);
    } else if (current())
      joinError(
        "Unable to join. Check your internet connection and code, then retry."
      );
  } finally {
    if (joining === attempt) resetJoin();
  }
}
function showConnection() {
  const network = session?.layout.network;
  $("#network").hidden = !session;
  $("#leave").hidden = !session;
  $("#join-session").textContent = session ? "Change mix" : "Join with code";
  $("#connection-summary").textContent = session
    ? bus().name +
      " · Bus " +
      bus().number +
      " · " +
      (live
        ? live.cloud
          ? "Cloud control"
          : "Connected locally"
        : "Offline · edits stay on this device")
    : "Practice mode · no mixer connected";
  if (session) {
    $("#network-ssid").textContent = network.ssid || "Not specified";
    $("#network-ip").textContent = network.ip || "Not configured";
    $("#password-row").hidden = $("#password-label").hidden = !network.password;
    $("#network-password").textContent = "";
    $("#reveal").textContent = "Show";
    $("#connect").hidden = !native || !network.ip || !!live?.cloud;
    $("#cloud-options").hidden =
      !openRoom || !network.ip || !!session.band || !!(live && !live.cloud);
    $("#cloud-connect").textContent = live?.cloud
      ? "Disconnect cloud"
      : "Connect via cloud";
    $("#cloud-refresh").hidden = !live?.cloud;
    $("#cloud-note").textContent = live?.cloud
      ? "Desk changes appear automatically. Your drags go to the desk on release."
      : "Requires an online bridge. Connecting replaces unsaved edits with current desk settings. No meter streaming.";
    $("#connect").textContent = live ? "Disconnect" : "Connect to mixer";
    $("#instructions").textContent = live
      ? "Controls now adjust the desk."
      : native
        ? "Join the mixer Wi-Fi in your phone settings. Enable OSC on the WING. Connecting reads current levels and replaces unsaved edits."
        : openRoom && session.band
          ? "Use a personal code for cloud control. Direct control requires the mobile app."
          : "Use the mobile app for direct Wi-Fi control. Web edits can be saved as a preset.";
  }
  if (!$("#connection-dialog").open) openDialog("#connection-dialog");
}
$("#reveal").onclick = () => {
  const out = $("#network-password");
  out.textContent = out.textContent ? "" : session.layout.network.password;
  $("#reveal").textContent = out.textContent ? "Hide" : "Show";
};
$("#connection-dialog").addEventListener("close", () => {
  $("#network-password").textContent = "";
});
async function copyText(string) {
  if (native) await Clipboard.write({ string });
  else await navigator.clipboard.writeText(string);
}
$("#copy-password").onclick = async () => {
  try {
    await copyText(session.layout.network.password);
    toast("Wi-Fi password copied");
  } catch {
    toast("Tap Show to view the password");
  }
};
function disconnect(message) {
  stopLive();
  if (session) rememberMix();
  clearUndo();
  updateMode();
  if ($("#connection-dialog").open) showConnection();
  if (message) toast(message);
}
const linkDialog = $("#link-dialog");
const connection = mixerConnection({
  open(active, cloud, signal, lost) {
    const editing = () => cloudGestures.active || !!$("[data-slider-active]");
    function onchange(state) {
      if (signal.aborted || !live) return;
      mixer.restore(busId, state);
      clearUndo();
      for (const refresh of refreshStrips) refresh(state);
      $("#master-eq").classList.toggle("enabled", live.eq && state.eq.on);
      if ($("#pan-dialog").open) showPan(panTarget);
      if ($("#eq-dialog").open) refreshEQ(state.eq);
    }
    return cloud
      ? connectRoom(active, signal, lost, openRoom, onchange, editing)
      : connectWing(active.layout, signal, lost, onchange, undefined, editing);
  },
  pending(cloud, phase, delay) {
    if (live) {
      clearLiveControls();
      clearUndo();
      updateMode();
    }
    const first = phase === "connecting";
    const waiting = phase === "offline";
    linkDialog.classList.toggle("offline", !first);
    $("#link-route").textContent =
      bus().name + " · Bus " + bus().number + (cloud ? " · Cloud" : " · Wi-Fi");
    $("#link-title").textContent = first
      ? "Connecting to mixer…"
      : "Mixer offline";
    const check = cloud
      ? "Check the bridge and internet."
      : "Check mixer Wi-Fi and OSC.";
    $("#link-detail").textContent = waiting
      ? check + " Retrying in " + delay / 1000 + "s."
      : first
        ? "Reading current levels…"
        : phase === "paused"
          ? "Connection paused."
          : "Reconnecting…";
    $("#link-stop").textContent = first ? "Cancel" : "Stop retrying";
    $("#link-retry").hidden = !waiting;
    if (!linkDialog.open) openDialog("#link-dialog");
  },
  ready(desk) {
    // Start from a fresh mix, never from unsent edits or a previous socket.
    const fresh = new DemoMixerAdapter(session.layout);
    const state = desk.read(fresh.read(busId));
    fresh.restore(busId, state);
    mixer = fresh;
    live = desk;
    rememberMix(desk.cloud ? "cloud" : "wifi");
    clearUndo();
    updateMode();
    linkDialog.close();
    toast("Connected · Bus " + bus().number);
  }
});
function connect(cloud) {
  if (live) return disconnect();
  if (session && !connection.active) void connection.start(session, cloud);
}
$("#connect").onclick = () => connect(false);
$("#cloud-connect").onclick = () => connect(true);
$("#cloud-refresh").onclick = () => {
  if (live?.cloud) void connection.start(session, true);
};
$("#link-retry").onclick = () => void connection.retry();
$("#link-stop").onclick = () => disconnect();
linkDialog.addEventListener("close", () => {
  if (!linkDialog.open && !live && connection.active) disconnect();
});
let background = false;
function syncVisibility() {
  void connection.suspend(background || document.hidden);
}
if (native)
  void App.addListener("appStateChange", ({ isActive }) => {
    background = !isActive;
    syncVisibility();
  });
syncVisibility();
document.addEventListener("visibilitychange", syncVisibility);
window.addEventListener("pagehide", () => connection.suspend(true));
window.addEventListener("pageshow", syncVisibility);
window.addEventListener("online", () => void connection.retry());
if (native && Capacitor.getPlatform() === "android")
  void App.addListener("backButton", () => {
    const d = $("dialog[open]");
    if (d) {
      if (d.id === "join-dialog" && pendingBand) joinScreen();
      else if (!$("#app").hidden || d.id !== "join-dialog") d.close();
      else void App.minimizeApp();
    } else showConnection();
  });
$("#preset").onclick = () => {
  $("#preset-note").textContent = session
    ? "Anyone with this code can load or replace this preset. Loading only changes the plan on this device."
    : "Save a practice mix on this device.";
  $("#preset-status").textContent = "";
  $("#load-preset").disabled = locked || !!live;
  $("#save-preset").disabled = false;
  openDialog("#preset-dialog");
};
async function preset(save) {
  const active = session;
  const key = "practice-" + busId;
  const out = $("#preset-status");
  out.textContent = save ? "Saving…" : "Loading…";
  try {
    if (save) {
      const state = mixer.read(busId);
      if (active)
        await timeout(
          runTransaction(
            firestore,
            async tx => {
              const current = await tx.get(sessionRef(active.code));
              if (
                !current.exists() ||
                active !== session ||
                unseal(active.code, current.data().payload).version !==
                  active.layout.version
              )
                throw Error();
              tx.set(presetRef(active.access), {
                payload: seal(active.access, state, "preset")
              });
            },
            { maxAttempts: 1 }
          )
        );
      else localStorage.setItem(key, JSON.stringify(state));
    } else {
      const snap = active
        ? await timeout(getDocFromServer(presetRef(active.access)))
        : null;
      const saved = active
        ? snap.exists()
          ? unseal(active.access, snap.data().payload, "preset")
          : null
        : JSON.parse(localStorage.getItem(key));
      if (!saved) {
        out.textContent = "No preset saved yet.";
        return;
      }
      if (active !== session || live || locked || !$("#preset-dialog").open)
        return;
      remember();
      try {
        restoreVisible(saved);
      } finally {
        finishEdit();
      }
      render();
    }
    out.textContent = save ? "Preset saved" : "Preset loaded";
  } catch {
    out.textContent =
      "Could not " +
      (save ? "save" : "load") +
      " the preset. Check the connection.";
  }
}
$("#save-preset").onclick = () => preset(true);
$("#load-preset").onclick = () => preset(false);
$("#share").onclick = async () => {
  const state = mixer.read(busId);
  const notes = channels.map(c => {
    const s = state.sends[c.id];
    return (
      source(c.id).label +
      " · " +
      c.name +
      "  " +
      (s.muted ? "Muted" : db(s.level) + " dB") +
      "  " +
      (canPan(c.id) && bus().stereo ? panText(s.pan) : "")
    );
  });
  const text = [
    bus().name + " · Bus " + bus().number,
    "Master " + (state.muted ? "Muted" : db(state.master) + " dB"),
    ...notes
  ].join("\n");
  try {
    if (native) await Share.share({ title: "Mix notes", text });
    else {
      await copyText(text);
      toast("Mix notes copied");
    }
  } catch {
    toast("Mix notes not shared");
  }
};
joinScreen();
let hasInvitation = false;
async function restoreMix() {
  if (hasInvitation) return;
  const saved = await savedMix().catch(() => null);
  if (
    !saved ||
    hasInvitation ||
    session ||
    joining ||
    !$("#join-dialog").open ||
    $("#join-code").value
  )
    return;
  $("#forget-saved").hidden = false;
  await join(saved.code, saved);
}
function followLink(url) {
  const code = invitationCode(url, native ? undefined : location.origin);
  if (code === null) return;
  hasInvitation = true;
  clearTimeout(restoreTimer);
  if (!native)
    history.replaceState(
      null,
      "",
      location.pathname === "/join" ? "/mixer/" : location.pathname
    );
  if (!code) return toast("Invalid invitation. Ask for a new link.");
  if (
    joining?.code === code &&
    $("#join-dialog").open &&
    normalize($("#join-code").value) === code
  )
    return;
  if (session?.code === code && !session.band) {
    if (!connection.active) showConnection();
    return;
  }
  if (connection.active) disconnect();
  joinScreen();
  void join(code);
}
if (native) {
  void enableUpdates().catch(() => toast("App updates unavailable."));
  void listenForInvitations(App, followLink)
    .then(restoreMix)
    .catch(() => {
      toast("Could not open the invitation. Enter your code to join.");
    });
} else {
  if (location.hash === "#demo" && !location.search) applyLayout(null);
  else {
    followLink(location.href);
    void restoreMix();
  }
  window.addEventListener("hashchange", () => followLink(location.href));
}

async function enableUpdates() {
  const { CapacitorUpdater } = await import("@capgo/capacitor-updater");
  const { bundle } = await CapacitorUpdater.notifyAppReady();
  const dialog = $("#settings-dialog");
  const button = $("#check-update");
  const status = $("#update-status");
  status.textContent = "Version " + bundle.version;
  $("#app-updates").hidden = false;
  button.onclick = async () => {
    button.disabled = true;
    let closed = false;
    const onClose = () => {
      closed = true;
    };
    dialog.addEventListener("close", onClose);
    try {
      await checkAndApplyUpdate(
        CapacitorUpdater,
        message => (status.textContent = message),
        () => {
          if (closed || !dialog.open || document.hidden) return false;
          // An app update should resume the same route on the next launch.
          if (connection.active) {
            stopLive();
            clearUndo();
            updateMode();
          }
          return true;
        }
      );
    } catch {
      status.textContent =
        "Update failed. Check your connection and try again.";
    } finally {
      dialog.removeEventListener("close", onClose);
      button.disabled = false;
    }
  };
}

// Simulated signal with a short peak indicator. A muted send contributes nothing.

function updateMeters() {
  if (document.hidden || session || $("#app").hidden) return;
  const state = mixer.read(busId);
  const time = motion.matches ? 0 : Date.now() / 530;
  const signal = id => {
    const send = state.sends[id];
    if (send.muted || send.level <= -90) return 0;
    return Math.max(
      0,
      Math.min(
        96,
        73 +
          send.level * 1.65 +
          Math.sin(time + id * 1.7) * 9 +
          Math.sin(time * 3 + id) * 4
      )
    );
  };
  const levels = channels.map(channel => signal(channel.id));
  const peak = Math.max(...levels);
  const master =
    !peak || state.muted || state.master <= -90
      ? 0
      : Math.max(0, Math.min(98, peak + state.master * 1.2));
  const items = descriptors();
  $$(".strip").forEach((strip, index) => {
    const item = items[index];
    const value = !item
      ? master
      : item.kind === "channel"
        ? signal(item.channel)
        : Math.max(...item.group.members.map(signal));
    strip.querySelectorAll(".meter").forEach((meter, side) => {
      const level = Math.max(0, value - side * (4 + Math.sin(time) * 3));
      meter.classList.toggle("silent", level === 0);
      meter.style.setProperty("--signal", `${level}%`);
    });
  });
}
setInterval(() => {
  if (!motion.matches) updateMeters();
}, 180);
