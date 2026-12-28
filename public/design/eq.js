// Only the six numbered bell bands of the WING STD bus EQ. Shelves, filters,
// wet/dry mix and the model itself stay under the engineer's control.
export function flatEQ() {
  return {
    on: false,
    bands: [80, 200, 500, 1250, 3150, 8000].map(frequency => ({
      frequency,
      gain: 0,
      q: 1
    }))
  };
}

export const eqFields = [
  ["gain", "g", -15, 15],
  ["frequency", "f", 20, 20000],
  ["q", "q", 0.44, 10]
];

export function checkedEQ(eq) {
  if (
    typeof eq?.on !== "boolean" ||
    !Array.isArray(eq.bands) ||
    eq.bands.length !== 6
  )
    throw Error("Invalid EQ");
  const clean = flatEQ();
  clean.on = eq.on;
  clean.bands.forEach((band, index) => {
    for (const [key, , min, max] of eqFields) {
      const value = eq.bands[index]?.[key];
      if (!Number.isFinite(value) || value < min || value > max)
        throw Error("Invalid EQ value");
      band[key] = value;
    }
  });
  return clean;
}

// Appended to the original room parameter list only after a complete STD read.
// The Rust bridge uses the same order. The model is never a writable parameter.
export function eqParameters(layout) {
  const bus = Number(layout.bus.number);
  if (!Number.isInteger(bus) || bus < 1 || bus > 16) throw Error("Invalid bus");
  const base = "/bus/" + bus + "/eq/";
  const params = new Map();
  params.set(base + "on", {
    min: 0,
    max: 1,
    read: state => Number(state.eq.on),
    apply: (state, value) => {
      state.eq.on = !!value;
    }
  });
  for (let i = 0; i < 6; i++) {
    for (const [key, suffix, min, max] of eqFields) {
      params.set(base + (i + 1) + suffix, {
        min,
        max,
        read: state => state.eq.bands[i][key],
        apply: (state, value) => {
          state.eq.bands[i][key] = value;
        },
        tolerance: value =>
          key === "frequency"
            ? value * 0.005
            : key === "q"
              ? value * 0.015
              : 0.11
      });
    }
  }
  return { model: base + "mdl", params };
}

// Approximate the response of just the six peaking filters, in dB.
export function responseAt(bands, hz) {
  return bands.reduce((sum, { frequency, gain, q }) => {
    const a = 10 ** (gain / 20);
    const x = (q * (hz / frequency - frequency / hz)) ** 2;
    return sum + 10 * Math.log10((x + a) / (x + 1 / a));
  }, 0);
}

// Fractions of the graph width and height, measured from pointer-down.
// Preserve untouched desk values even if they fall between slider steps.
export function dragBand(band, dx, dy) {
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  return {
    ...band,
    frequency:
      dx === 0
        ? band.frequency
        : +clamp(band.frequency * 1000 ** dx, 20, 20000).toPrecision(6),
    gain:
      dy === 0
        ? band.gain
        : clamp(Math.round((band.gain - dy * 30) * 10) / 10, -15, 15)
  };
}
