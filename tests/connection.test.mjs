import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as tick } from "node:timers/promises";
import { mixerConnection } from "../public/design/connection.js";
import { lockMix, unlockMix } from "../public/design/last-mix.js";
import { presetAccess } from "../public/design/session.js";

const session = { code: "ABC234", access: presetAccess("ABC234") };

function setup(t, dial) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [],
    events = [];
  const connection = mixerConnection({
    open(active, cloud, signal, lost) {
      const desk = { close: t.mock.fn(), cloud };
      calls.push({ active, signal, lost, desk });
      return dial ? dial(desk, calls.length) : desk;
    },
    pending(cloud, phase, delay) {
      events.push([phase, cloud, delay]);
    },
    ready(desk) {
      events.push(["ready", desk.cloud]);
    }
  });
  t.after(() => connection.stop());
  return { connection, calls, events };
}

for (const cloud of [true, false]) {
  await test(
    (cloud ? "cloud" : "Wi-Fi") +
      " loss retries only the selected mix and ignores stale callbacks",
    async t => {
      const { connection, calls, events } = setup(t, (desk, n) => {
        if (n === 2) throw Error("Unavailable");
        return desk;
      });
      await connection.start(session, cloud);
      calls[0].lost();
      calls[0].lost();
      assert.equal(calls[0].desk.close.mock.callCount(), 1);
      assert.deepEqual(events.at(-1), ["offline", cloud, 1000]);
      t.mock.timers.tick(999);
      assert.equal(calls.length, 1);
      t.mock.timers.tick(1);
      assert.deepEqual(events.at(-1), ["offline", cloud, 2000]);
      await connection.retry();
      assert.deepEqual(events.at(-1), ["ready", cloud]);
      calls[0].lost();
      t.mock.timers.tick(20000);
      assert.equal(calls.length, 3);
      assert.ok(
        calls.every(c => c.active === session && c.desk.cloud === cloud)
      );
      calls[2].lost();
      assert.deepEqual(events.at(-1), ["offline", cloud, 1000]);
      connection.stop();
      t.mock.timers.tick(20000);
      assert.equal(calls.length, 3);
      assert.equal(connection.active, false);
    }
  );
}

await test("backgrounding drops control and resumes with a new read unless stopped", async t => {
  const { connection, calls, events } = setup(t);
  await connection.start(session, true);
  await connection.suspend(true);
  assert.ok(calls[0].signal.aborted);
  assert.equal(events.at(-1)[0], "paused");
  t.mock.timers.tick(30000);
  assert.equal(calls.length, 1);
  await connection.suspend(false);
  assert.equal(calls.length, 2);
  assert.equal(events.at(-1)[0], "ready");
  await connection.suspend(true);
  connection.stop();
  await connection.suspend(false);
  assert.equal(calls.length, 2);
});

await test("a hung connection cannot take over a replacement session", async t => {
  let resolve;
  const { connection, calls, events } = setup(t, (desk, n) =>
    n === 1
      ? new Promise(done => {
          resolve = done;
        })
      : desk
  );
  void connection.start(session, false);
  t.mock.timers.tick(15000);
  assert.deepEqual(events.at(-1), ["offline", false, 1000]);
  assert.ok(calls[0].signal.aborted);
  await connection.start({ code: "XYZ234" }, true);
  resolve(calls[0].desk);
  await tick();
  assert.equal(calls[0].desk.close.mock.callCount(), 1);
  assert.deepEqual(events.at(-1), ["ready", true]);
  assert.equal(calls.length, 2);
});

await test("saved invitations round-trip with a non-exportable key and reject unknown routes", async () => {
  const mix = { code: session.code, id: session.access.id, route: "wifi" };
  const entry = structuredClone(await lockMix(mix));
  assert.equal(entry.key.extractable, false);
  assert.deepEqual(await unlockMix(entry), mix);
  await assert.rejects(unlockMix(await lockMix({ ...mix, route: "other" })));
});
