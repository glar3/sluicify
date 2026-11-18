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

test("with scanning switched off a scan is refused with a 503 before it uses anyone's allowance, and the rest keeps working", async () => {
  const scanner = fakeScanner();
  for (const off of [{ config: { scanner: { enabled: false } }, scanner }, { scanner: undefined }]) {
    const app = await startApp({ fake, config: { dailyScanLimit: 1, ...(off.config ?? {}) }, scanner: off.scanner });
    const b = client(app.base);
    for (let i = 0; i < 3; i++) {
      const res = await b.request("/api/scan", { method: "POST", body: { url: "https://93.184.215.14/page" } });
      assert.equal(res.status, 503, "never 429: the allowance was not used");
      assert.match((await res.json()).error, /switched off/);
    }
    assert.equal(scanner.calls, 0);
    assert.equal((await b.request("/health")).status, 200);
    assert.equal((await b.request("/api/me")).status, 200);
    assert.equal((await b.request("/")).status, 200);
    await app.close();
  }
});
