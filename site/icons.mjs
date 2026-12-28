const paths = {
  arrow: "M5 19 19 5M6 5h13v13",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  play: "M6 3.8v16.4L20 12Z",
  faders:
    "M5 3v5m0 4v9M12 3v11m0 4v3M19 3v3m0 4v11M2.5 8h5v4h-5zM9.5 14h5v4h-5zM16.5 6h5v4h-5z",
  layers: "m12 2 10 5-10 5L2 7Zm-10 10 10 5 10-5M2 17l10 5 10-5",
  curve: "M2 12h3m14 0h3M5 12c4 0 3-9 7-9s3 9 7 9M5 12c4 0 3 9 7 9s3-9 7-9",
  wifi: "M2 8.5a15.3 15.3 0 0 1 20 0M5.4 12a10.4 10.4 0 0 1 13.2 0m-10 3.5a5.3 5.3 0 0 1 6.8 0M12 19h.01",
  menu: "M3 6h18M3 12h18M3 18h18",
  web: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2q-9 10 0 20 9-10 0-20",
  linux: "M3 4h18v16H3zM7 9l3 3-3 3m6 0h4",
  windows:
    "M2 4l8-1v8H2zm10-1.4 10-1.4V11H12zM2 13h8v8l-8-1zm10 0h10v9.8l-10-1.4z",
  apple:
    "M17.5 12.4c0-2 1.2-3.6 2.8-4.5-1.2-1.6-2.9-2.4-4.6-2.4-1.9 0-3.1 1.1-4.1 1.1S9.4 5.5 7.8 5.6C4.9 5.7 2.6 8.3 2.6 12s1.6 7 3.6 9.3c1.3 1.6 2.4 1.5 3.9.9 1.4-.6 2.6-.7 4.1 0 1.6.7 2.7.7 4-.9 1.2-1.6 2.1-3.1 2.7-4.9-2-.7-3.4-2.3-3.4-4zM16.5.6C13.9.8 11.7 3 11.9 5.5c2.6.1 4.8-2.4 4.6-4.9Z",
  android: "M2 16a10 10 0 0 1 20 0ZM5 4l2.5 3.5M19 4l-2.5 3.5M8 12h.1m7.8 0h.1"
};

export function icon(name) {
  const filled = ["apple", "windows", "play"].includes(name);
  return `<svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22" fill="${filled ? "currentColor" : "none"}" stroke="${filled ? "none" : "currentColor"}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[name]}"/></svg>`;
}
