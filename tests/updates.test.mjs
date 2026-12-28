import assert from "node:assert/strict";
import test from "node:test";
import { checkAndApplyUpdate } from "../public/design/updates.js";

function simulate(check, { active = true, pending = null } = {}) {
  let emit;
  const applied = [];
  const messages = [];
  const updater = {
    addListener(name, listener) {
      assert.equal(name, "updaterEvent");
      emit = listener;
      return { remove: () => (emit = null) };
    },
    async triggerUpdateCheck() {
      return (
        check((type, data) => emit({ type, data })) ?? { status: "queued" }
      );
    },
    getNextBundle: () => pending,
    set({ id }) {
      assert.equal(emit, null);
      applied.push(id);
    }
  };
  const run = () =>
    checkAndApplyUpdate(
      updater,
      message => messages.push(message),
      () => active
    ).finally(() => assert.equal(emit, null));
  return { run, applied, messages };
}

await test("a manual check joins an automatic download and applies it once", async () => {
  const { run, applied, messages } = simulate(send => {
    send("download", { percent: 50 });
    send("updateAvailable", { bundle: { id: "downloaded" } });
    send("noNeedUpdate");
    return { status: "already_running" };
  });
  await run();
  assert.deepEqual(applied, ["downloaded"]);
  assert.match(messages[1], /50%/);
});

await test("closing settings leaves the update for automatic installation", async () => {
  const { run, applied } = simulate(
    send => send("updateAvailable", { bundle: { id: "ready" } }),
    { active: false }
  );
  await run();
  assert.deepEqual(applied, []);
});

await test("a queued bundle can be applied without a new download", async () => {
  const { run, applied } = simulate(send => send("noNeedUpdate"), {
    pending: { id: "builtin" }
  });
  await run();
  assert.deepEqual(applied, ["builtin"]);
});

await test("current and incompatible versions never restart the mixer", async () => {
  for (const kind of ["up_to_date", "blocked"]) {
    const { run, applied, messages } = simulate(send => {
      send("updateCheckResult", { kind });
      send("noNeedUpdate");
    });
    await run();
    assert.deepEqual(applied, []);
    assert.match(
      messages.at(-1),
      kind === "blocked" ? /compatible/ : /up to date/
    );
  }
});

await test("a failed check or download is never reported as up to date", async () => {
  for (const check of [
    () => ({ status: "unavailable" }),
    () => Promise.reject(Error("offline")),
    send => {
      send("downloadFailed");
      send("noNeedUpdate");
    }
  ]) {
    const { run, applied } = simulate(check);
    await assert.rejects(run(), /Update failed/);
    assert.deepEqual(applied, []);
  }
});
