import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { slotState, withScanSlot } from "../src/scanner/scanSlots.js";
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

// ---- the queue: admission, expiry, cancellation and slot release ----------------------------------

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const gate = () => {
  let open;
  const wait = new Promise((r) => (open = r));
  return { wait, open };
};

test("admission: one running plus a queue of 3 is admitted, the running scan does not use up the queue, the next is refused at once", async () => {
  const limits = { maxConcurrentScans: 1, maxQueueLength: 3, maxQueueWaitMs: 5000 };
  const g = gate();
  const order = [];
  const job = (n) => () => g.wait.then(() => order.push(n));
  const runs = [1, 2, 3, 4].map((n) => withScanSlot(job(n), limits));
  await tick(5);
  assert.deepEqual(slotState(), { running: 1, waiting: 3 });
  const started = Date.now();
  await assert.rejects(withScanSlot(job(5), limits), (e) => e.status === 503 && e.retryAfter > 0 && /Too many scans/.test(e.message));
  assert.ok(Date.now() - started < 100, "refused immediately, never queued");
  g.open();
  await Promise.all(runs);
  assert.deepEqual(order, [1, 2, 3, 4], "first come, first served, and the refused one never ran");
  assert.deepEqual(slotState(), { running: 0, waiting: 0 });
});

test("queue expiry: a waiter is refused when its wait is up, leaves no trace, and the places behind it still get the slot", async () => {
  const limits = { maxConcurrentScans: 1, maxQueueLength: 3, maxQueueWaitMs: 60 };
  const g = gate();
  const first = withScanSlot(() => g.wait.then(() => "first"), limits);
  await tick(5);
  const t0 = Date.now();
  const expired = withScanSlot(async () => assert.fail("an expired waiter must never run"), limits);
  await assert.rejects(expired, (e) => e.status === 503 && e.retryAfter > 0 && /full of slow scans/.test(e.message));
  const waited = Date.now() - t0;
  assert.ok(waited >= 50 && waited < 400, `waited about the limit, got ${waited} ms`);
  assert.deepEqual(slotState(), { running: 1, waiting: 0 }, "the running scan is untouched and the queue is empty");

  // a later arrival, inside its own wait, is served when the first finishes
  const later = withScanSlot(async () => "later", { ...limits, maxQueueWaitMs: 5000 });
  await tick(5);
  g.open();
  assert.equal(await first, "first");
  assert.equal(await later, "later");
  assert.deepEqual(slotState(), { running: 0, waiting: 0 });
});

test("slot release: a scan that throws frees its slot, and so does one whose queued neighbour expired or left", async () => {
  const limits = { maxConcurrentScans: 1, maxQueueLength: 2, maxQueueWaitMs: 40 };
  await assert.rejects(withScanSlot(async () => Promise.reject(new Error("boom")), limits), /boom/);
  assert.deepEqual(slotState(), { running: 0, waiting: 0 });

  const g = gate();
  const holder = withScanSlot(() => g.wait, limits);
  await tick(5);
  const gone = new AbortController();
  const left = assert.rejects(withScanSlot(async () => {}, limits, gone.signal), { name: "AbortError" });
  const timedOut = assert.rejects(withScanSlot(async () => {}, limits), { status: 503 });
  gone.abort();
  await left;
  await timedOut;
  g.open();
  await holder;
  assert.deepEqual(slotState(), { running: 0, waiting: 0 }, "nothing leaked");
  assert.equal(await withScanSlot(async () => "free", limits), "free");
});

test("through the route: a full queue and an expired wait are 503s with Retry-After, a visitor who leaves frees their place, and the scan still completes", async () => {
  const limits = { maxConcurrentScans: 1, maxQueueLength: 1, maxQueueWaitMs: 150 };
  const g = gate();
  const inner = fakeScanner();
  const slow = async (url, opts) => {
    await g.wait;
    return inner(url, opts);
  };
  const scanner = (url, opts = {}) => withScanSlot(() => slow(url, opts), limits, opts.signal);
  const app = await startApp({ fake, scanner, config: { dailyScanLimit: 100 } });
  const post = (b, signal) => b.request("/api/scan", { method: "POST", body: { url: "https://93.184.215.14/page" }, signal });

  const running = post(client(app.base)); // takes the slot
  await tick(30);
  const queued = post(client(app.base)); // takes the one queue place
  await tick(30);
  const refused = await post(client(app.base)); // no place left
  assert.equal(refused.status, 503);
  assert.ok(Number(refused.headers.get("retry-after")) > 0);
  assert.match((await refused.json()).error, /Too many scans/);

  const expired = await queued; // never got a slot within 150 ms
  assert.equal(expired.status, 503);
  assert.ok(Number(expired.headers.get("retry-after")) > 0);
  assert.match((await expired.json()).error, /slow scans/);

  // a visitor who goes away while queued leaves the queue (so the place is free again)
  const leaver = new AbortController();
  const leaving = post(client(app.base), leaver.signal).catch((e) => e.name);
  await tick(30);
  leaver.abort();
  assert.equal(await leaving, "AbortError");
  await tick(20);
  assert.deepEqual(slotState(), { running: 1, waiting: 0 });

  g.open();
  const done = await running;
  assert.equal(done.status, 200, "the scan that held the slot completed normally");
  assert.equal(inner.calls, 1, "none of the refused, expired or departed requests reached the scanner");
  assert.deepEqual(slotState(), { running: 0, waiting: 0 });
  await app.close();
});
