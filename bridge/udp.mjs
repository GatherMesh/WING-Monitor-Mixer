import { createSocket } from "node:dgram";
import { packet, reply } from "../public/design/wing.js";
import { validIP } from "../public/design/session.js";

export function wingDesk(ip) {
  if (!validIP(ip)) throw Error("Set a private mixer IP.");
  // A fresh connected socket accepts replies only from the configured desk.
  async function exchange(paths, changes, current) {
    const socket = createSocket("udp4");
    const values = new Map();
    let retry, timeout;
    try {
      await new Promise((resolve, reject) => {
        socket.on("error", reject);
        timeout = setTimeout(() => reject(Error("No reply from WING")), 1100);
        socket.connect(2223, ip, () => {
          if (changes) {
            if (!current()) return reject(Error("Expired"));
            let remaining = changes.length;
            for (const [path, value] of changes)
              socket.send(Buffer.from(packet(path, value), "base64"), error => {
                if (error) reject(error);
                else if (!--remaining) resolve();
              });
            return;
          }
          const missing = new Set(paths);
          socket.on("message", bytes => {
            const parsed = reply(bytes.toString("base64"));
            if (!parsed || !missing.delete(parsed[0])) return;
            values.set(...parsed);
            if (!missing.size) resolve();
          });
          const query = () => {
            for (const path of missing)
              socket.send(Buffer.from(packet(path), "base64"));
          };
          query();
          retry = setInterval(query, 250);
        });
      });
      return paths.map(path => values.get(path));
    } finally {
      clearTimeout(timeout);
      clearInterval(retry);
      socket.close();
    }
  }
  return {
    read: paths => exchange(paths),
    write: (changes, current) => exchange([], changes, current)
  };
}
