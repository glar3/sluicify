import { test } from "node:test";
import assert from "node:assert/strict";
import { withScanSlot } from "../src/scanner/scanSlots.js";

test("withScanSlot caps concurrency, queues, then rejects with 503", async () => {
  const limits = { maxConcurrentScans: 2, maxQueueLength: 1 };
  let active = 0;
  let peak = 0;
  const gates = [];
  const job = () =>
    new Promise((resolve) => {
      peak = Math.max(peak, ++active);
      gates.push(() => {
        active--;
        resolve();
      });
    });

  const runs = [1, 2, 3].map(() => withScanSlot(job, limits));
  await assert.rejects(withScanSlot(job, limits), { status: 503 });

  while (gates.length) {
    gates.shift()();
    await new Promise((r) => setImmediate(r));
  }
  await Promise.all(runs);
  assert.equal(peak, 2);

  // Slots are all released afterwards.
  await Promise.all([withScanSlot(async () => {}, limits), withScanSlot(async () => {}, limits)]);
});
