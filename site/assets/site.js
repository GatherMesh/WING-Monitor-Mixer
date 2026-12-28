// Forward old bookmarked links before a code can be shared with any other site.
if (
  location.pathname === "/" &&
  [location.search, location.hash].some(part =>
    new URLSearchParams(part.slice(1)).has("code")
  )
) {
  location.replace("/mixer/" + location.search + location.hash);
}

const menu = document.querySelector("#menu");
function toggleMenu(expanded) {
  menu.setAttribute("aria-expanded", String(expanded));
  document.querySelector("#nav").classList.toggle("visible", expanded);
}
menu.onclick = () => toggleMenu(menu.getAttribute("aria-expanded") !== "true");
document.addEventListener("click", event => {
  if (!menu.contains(event.target)) toggleMenu(false);
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
    toggleMenu(false);
    menu.focus();
  }
});

const controls = document.querySelector(".controls");
if (controls) {
  controls.hidden = false;
  const slides = controls.querySelectorAll("button");
  const screen = document.querySelector("#screen");
  for (const button of slides) {
    button.onclick = () => {
      for (const slide of slides)
        slide.setAttribute("aria-pressed", String(slide === button));
      screen.src = "/assets/" + button.dataset.screen + ".webp";
      screen.alt = button.getAttribute("aria-label").slice(5);
    };
  }
}

// Downloads work as normal direct links without JavaScript. Hide a missing
// asset before the first release, but keep working if the API is rate limited.
const download = document.querySelector("[data-release]");
if (download) {
  const url = new URL(download.href);
  const [owner, repository] = url.pathname.slice(1).split("/");
  fetch(`https://api.github.com/repos/${owner}/${repository}/releases/latest`, {
    referrerPolicy: "no-referrer"
  })
    .then(async response => {
      if (response.ok) {
        const release = await response.json();
        if (
          release.assets.some(
            asset => asset.name === url.pathname.split("/").pop()
          )
        )
          return;
      } else if (response.status !== 404) return;
      download.nextElementSibling.textContent =
        "The first download for this platform is pending. Check GitHub for release updates.";
      download.href = `https://github.com/${owner}/${repository}/releases`;
      download.textContent = "View releases on GitHub";
    })
    .catch(() => {});
}
