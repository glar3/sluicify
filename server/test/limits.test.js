import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { withScanSlot } from "../src/scanner/scanSlots.js";
import { startFakeProvider } from "./helpers/fakeProvider.js";
import { fakeScanner } from "./helpers/fakeScanner.js";
import { client, startApp } from "./helpers/harness.js";

let fake;
before(async () => {
  fake = await startFakeProvider();
});
after(() => fake.close());

test("a global daily cap stops scans from everyone once it is reached", async () => {
  const app = await startApp({ fake, scanner: fakeScanner(), config: { dailyScanLimit: 100, globalDailyScanLimit: 2 } });
  const post = (b) => b.request("/api/scan", { method: "POST", body: { url: "https://93.184.215.14/page" } });
  assert.equal((await post(client(app.base))).status, 200);
  assert.equal((await post(client(app.base))).status, 200);
  const third = await post(client(app.base));
  assert.equal(third.status, 429);
  assert.match((await third.json()).error, /daily scan limit/);
  await app.close();
});

test("a queued scan leaves the queue when its visitor goes away, and frees the place", async () => {
  const limits = { maxConcurrentScans: 1, maxQueueLength: 1 };
  let release;
  const first = withScanSlot(() => new Promise((r) => (release = r)), limits);
  await new Promise((r) => setImmediate(r)); // let the first scan take the slot

  const gone = new AbortController();
  const queued = withScanSlot(async () => "never runs", limits, gone.signal);
  const queuedResult = assert.rejects(queued, { name: "AbortError" });
  gone.abort();
  await queuedResult;

  // The queue place is free again, so a new visitor waits instead of getting a 503.
  const next = withScanSlot(async () => "ran", limits);
  release();
  await first;
  assert.equal(await next, "ran");
});
