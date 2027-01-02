import { responseAt, eqFields, dragBand } from "./eq.js";

const dialog = document.querySelector("#eq-dialog");
const $ = selector => dialog.querySelector(selector);
const hz = frequency =>
  frequency < 1000
    ? Math.round(frequency)
    : +(frequency / 1000).toPrecision(3) + "k";
const x = frequency => 36 + (364 * Math.log10(frequency / 20)) / 3;
const y = gain => 108 - 6 * Math.max(-15, Math.min(15, gain));

export function editEQ({ bus, eq, live, apply }) {
  let index = 0;
  let original = JSON.stringify(eq);
  $("#eq-mix").textContent = bus.name + " · Bus " + bus.number;
  $("#eq-apply").textContent = live ? "Apply to bus" : "Apply";
  const buttons = eq.bands.map((_, i) => {
    const button = document.createElement("button");
    button.onclick = () => {
      index = i;
      draw();
    };
    return button;
  });
  $("#eq-bands").replaceChildren(...buttons);

  const curve = $("#eq-curve");
  const points = eq.bands.map((_, i) => {
    const point = document.createElementNS(curve.namespaceURI, "g");
    point.innerHTML = `<circle r="13"/><text y="5" text-anchor="middle">${i + 1}</text>`;
    return point;
  });
  $("#eq-points").replaceChildren(...points);

  // Work in SVG units and preserve the initial grab offset, including on touch.
  let drag;
  curve.onpointerdown = event => {
    if (drag || event.button !== 0 || !event.isPrimary) return;
    const scale = curve.getScreenCTM().a;
    let closest = -1,
      distance = 23;
    points.forEach((point, i) => {
      const rect = point.getBoundingClientRect();
      const d = Math.hypot(
        event.clientX - rect.left - rect.width / 2,
        event.clientY - rect.top - rect.height / 2
      );
      if (d < distance || (i === index && d === distance)) {
        closest = i;
        distance = d;
      }
    });
    if (closest < 0) return;
    event.preventDefault();
    index = closest;
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      scale,
      band: { ...eq.bands[index] },
      index
    };
    curve.setPointerCapture(event.pointerId);
    curve.classList.add("dragging");
    draw();
  };
  curve.onpointermove = event => {
    if (event.pointerId !== drag?.id) return;
    const dx = event.clientX - drag.x,
      dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag.moved = true;
    eq.bands[drag.index] = dragBand(
      drag.band,
      dx / (drag.scale * 364),
      dy / (drag.scale * 180)
    );
    draw();
  };
  function finish(event) {
    if (drag?.id !== event.pointerId) return;
    if (event.type !== "pointerup") eq.bands[drag.index] = drag.band;
    drag = null;
    curve.classList.remove("dragging");
    draw();
  }
  curve.onpointerup =
    curve.onpointercancel =
    curve.onlostpointercapture =
      finish;

  function draw() {
    const band = eq.bands[index];
    $("#eq-on").setAttribute("aria-checked", eq.on);
    $("#eq-on").textContent = eq.on ? "EQ on" : "Bypassed";
    $("#eq-note").textContent = eq.on
      ? "Drag a point left or right for frequency, up or down for gain. Higher Q narrows the band."
      : "Drag a point to edit frequency and gain. Turn EQ on to hear changes after applying.";
    $("#eq-apply").disabled = original === JSON.stringify(eq);
    $("#eq-flat").disabled = band.gain === 0;
    buttons.forEach((button, i) => {
      button.setAttribute("aria-pressed", i === index);
      button.setAttribute(
        "aria-label",
        "Band " + (i + 1) + ", " + Math.round(eq.bands[i].frequency) + " Hz"
      );
      button.innerHTML =
        i + 1 + "<small>" + hz(eq.bands[i].frequency) + "</small>";
    });
    for (const [key, , min, max] of eqFields) {
      const input = $("#eq-" + key);
      const value = band[key];
      input.value =
        key === "gain"
          ? value
          : Math.round(
              (input.max * Math.log(value / min)) / Math.log(max / min)
            );
      const label =
        key === "gain"
          ? (value > 0 ? "+" : "") + value.toFixed(1) + " dB"
          : key === "frequency"
            ? Math.round(value) + " Hz"
            : value.toFixed(2);
      input.nextElementSibling.value = label;
      input.setAttribute("aria-valuetext", label);
    }
    const line = Array.from({ length: 365 }, (_, i) => {
      const frequency = 20 * 1000 ** (i / 364);
      return (
        (i ? "L" : "M") +
        (36 + i) +
        " " +
        y(responseAt(eq.bands, frequency)).toFixed(2)
      );
    }).join("");
    $("#eq-line").setAttribute("d", line);
    $("#eq-fill").setAttribute("d", line + "L400 108H36Z");
    points.forEach((point, i) => {
      const { frequency, gain } = eq.bands[i];
      point.setAttribute("transform", `translate(${x(frequency)} ${y(gain)})`);
      point.classList.toggle("selected", i === index);
    });
    // Keep the selected handle reachable if two bands share a position.
    if (points[index].nextSibling) $("#eq-points").append(points[index]);
  }
  for (const [key, , min, max] of eqFields) {
    const input = $("#eq-" + key);
    input.oninput = () => {
      eq.bands[index][key] =
        key === "gain"
          ? input.valueAsNumber
          : +(
              min *
              (max / min) ** (input.valueAsNumber / input.max)
            ).toPrecision(6);
      draw();
    };
  }
  $("#eq-flat").onclick = () => {
    eq.bands[index].gain = 0;
    draw();
  };
  $("#eq-on").onclick = () => {
    eq.on = !eq.on;
    draw();
  };
  $("#eq-apply").onclick = () => {
    dialog.close();
    apply(eq, original);
  };
  draw();
  dialog.showModal();
  return current => {
    const updated = JSON.stringify(current);
    if (updated === original) return;
    // Keep an in-progress draft intact. Apply checks its original desk state.
    if (drag || JSON.stringify(eq) !== original) {
      $("#eq-note").textContent =
        "EQ changed at the desk. Reopen EQ to see the new settings.";
      return;
    }
    original = updated;
    eq = structuredClone(current);
    draw();
  };
}
