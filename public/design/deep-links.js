import { normalize, validCode } from "./session.js";
import { publicOrigin, legacyOrigin } from "./origins.js";

// Native links must match the verified domain and path. On the web the
// standalone mixer can also receive the fragment from the Quasar entry.
export function invitationCode(url, webOrigin) {
  let link;
  try {
    link = new URL(url);
  } catch {
    return null;
  }
  if (
    (webOrigin
      ? link.origin !== webOrigin
      : ![publicOrigin, legacyOrigin].includes(link.origin)) ||
    link.username ||
    link.password
  )
    return null;
  if (
    link.pathname !== "/join" &&
    !(
      webOrigin &&
      ["/", "/design/index.html", "/mixer", "/mixer/"].includes(link.pathname)
    )
  )
    return null;

  const codes = [
    ...new URLSearchParams(link.hash.slice(1)).getAll("code"),
    ...link.searchParams.getAll("code")
  ];
  if (!codes.length) return null;
  const code = normalize(codes[0]);
  return codes.length === 1 && validCode(code) ? code : "";
}

export async function listenForInvitations(app, follow) {
  // A retained appUrlOpen event can arrive before getLaunchUrl resolves.
  // Never let an older launch URL replace a newer invitation.
  let received = false;
  await app.addListener("appUrlOpen", event => {
    received = true;
    follow(event.url);
  });
  const launch = await app.getLaunchUrl();
  if (!received && launch?.url) follow(launch.url);
}
