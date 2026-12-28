// Use the same native download and verification pipeline as automatic updates.
// triggerUpdateCheck only queues the work. The first terminal event wins, since
// Capgo can emit noNeedUpdate after both updateAvailable and downloadFailed.
export async function checkAndApplyUpdate(updater, report, prepareToApply) {
  report("Checking for updates…");
  let finish;
  const result = new Promise(resolve => {
    finish = resolve;
  });
  const listener = await updater.addListener(
    "updaterEvent",
    ({ type, data }) => {
      switch (type) {
        case "download":
          report(`Downloading… ${data.percent}%`);
          break;
        case "updateAvailable":
          finish(data.bundle);
          break;
        case "updateCheckResult":
          finish(data.kind);
          break;
        case "noNeedUpdate":
          finish("no_update");
          break;
        case "downloadFailed":
        case "updateFailed":
          finish("failed");
          break;
      }
    }
  );
  const timer = setTimeout(() => finish("timeout"), 60000);
  let update;
  try {
    void updater.triggerUpdateCheck().then(
      ({ status }) => {
        if (status === "unavailable") finish("failed");
      },
      () => finish("failed")
    );
    update = await result;
  } finally {
    clearTimeout(timer);
    await listener.remove();
  }
  if (update === "blocked") return report("No compatible update available.");
  if (update === "timeout") return report("Update timed out. Try again.");
  if (update === "up_to_date") return report("Already up to date.");
  if (update === "no_update") {
    update = await updater.getNextBundle();
    if (!update?.id) return report("Already up to date.");
  }
  if (!update?.id) throw Error("Update failed");
  if (!prepareToApply())
    return report("Update ready. Check again to restart now.");
  report("Applying update…");
  await updater.set({ id: update.id });
}
