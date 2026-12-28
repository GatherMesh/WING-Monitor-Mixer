// Keep numeric channel IDs stable for layouts and presets made before aux and bus support.
export const sources = [
  ...Array.from({ length: 40 }, (_, i) => ({
    type: "ch",
    number: i + 1,
    id: i + 1,
    label: "Ch " + (i + 1)
  })),
  ...Array.from({ length: 8 }, (_, i) => ({
    type: "aux",
    number: i + 1,
    id: "aux" + (i + 1),
    label: "Aux " + (i + 1)
  })),
  ...Array.from({ length: 16 }, (_, i) => ({
    type: "bus",
    number: i + 1,
    id: "bus" + (i + 1),
    label: "Bus " + (i + 1)
  }))
];
const byId = new Map(sources.map(s => [s.id, s]));
export function source(id) {
  const s = byId.get(id);
  if (!s) throw Error("Unknown WING source");
  return s;
}
export const canPan = id => source(id).type !== "bus";
export const eligible = (channel, bus) => channel.id !== "bus" + Number(bus);
