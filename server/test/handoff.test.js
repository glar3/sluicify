import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRemoteScanner, provisionTicketKeys } from "../src/scanner/remoteScan.js";
import { createScannerService, encode } from "../src/scanner/service.js";
import { LIMITS, newEpoch, newJobId, newTicketKeys, parsePublicKey, signTicket, validateCapture, verifyTicket } from "../src/scanner/protocol.js";
import { fakeScanner } from "./helpers/fakeScanner.js";

// The real scanner request handler and the real app client, talking over a real local socket (a named
// pipe on Windows). Only the browser is replaced.
const keys = newTicketKeys(); // the app's pair: the scanner only ever gets the public half
const pub = parsePublicKey(keys.pub);
let n = 0;
const socketPath = () => (process.platform === "win32" ? `\\\\.\\pipe\\sluicify-test-${process.pid}-${n++}` : join(mkdtempSync(join(tmpdir(), "sluicify-sock-")), "s.sock"));
const listen = (server, path) => new Promise((r) => server.listen(path, r));
const close = (server) => new Promise((r) => (server.close(r), server.closeAllConnections?.()));
const url = (href = "https://example.com/") => new URL(href);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A scanner instance on `path` (a restart is another one on the same path, with its own epoch and memory).
async function instance(path, { scan = fakeScanner(), ready = () => true, maxConcurrent = 1, now, epoch = newEpoch(), seenMax } = {}) {
  const server = createScannerService({ scan, ready, publicKey: () => pub, maxConcurrent, epoch, seenMax, ...(now ? { now } : {}) });
  await listen(server, path);
  return { server, epoch, close: () => close(server) };
}

async function pair(options = {}) {
  const path = socketPath();
  const s = await instance(path, options);
  const client = createRemoteScanner({ socketPath: path, privateKey: keys.privateKey, ...(options.now ? { now: options.now } : {}) });
  return { path, ...s, client };
}

const raw = (path, method, route, body = "") =>
  new Promise((resolve) => {
    const req = http.request({ socketPath: path, method, path: route, headers: { "content-length": Buffer.byteLength(body) } }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve({ status: res.statusCode, body: text, error: (() => { try { return JSON.parse(text).error; } catch { return undefined; } })() }));
    });
    req.on("error", () => resolve({ status: "error" }));
    req.end(body);
  });
const ticketFor = (epoch, over = {}, key = keys.privateKey) => signTicket(key, { job: newJobId(), epoch, url: "https://example.com/", exp: Date.now() + 60_000, ...over });

test("a scan goes app -> scanner -> app, and the app gets a validated capture", async () => {
  const fake = fakeScanner();
  const p = await pair({ scan: fake });
  const capture = await p.client(url("https://example.com/page"));
  assert.equal(fake.calls, 1);
  assert.equal(capture.finalUrl, "https://example.com/page");
  assert.equal(capture.entries.length, 2);
  assert.ok(capture.screenshot.startsWith("data:image/jpeg;base64,"));
  assert.ok(!JSON.stringify(capture.cookies).includes("SECRET-COOKIE-VALUE"), "cookie values stop at the boundary");
  assert.equal(capture.cookies[0].name, "sid");
  await p.close();
});

test("the scanner refuses what the app would never send: bad tickets, odd URLs, other paths; and a ticket is accepted once", async () => {
  const fake = fakeScanner();
  const p = await pair({ scan: fake });
  const t = (over = {}, key) => ticketFor(p.epoch, over, key);
  const post = (body) => raw(p.path, "POST", "/scan", body);

  assert.equal((await post("{}")).status, 401);
  assert.equal((await post(t().replace("example.com", "example.org"))).status, 401, "URL changed after signing");
  assert.equal((await post(t({}, newTicketKeys().privateKey))).status, 401, "signed by someone who is not the app");
  assert.equal((await post(t({ exp: Date.now() - 5 }))).error, "expired");
  for (const bad of ["file:///etc/passwd", "ftp://example.com/", "https://u:p@example.com/", "https://example.com:8443/", "http://example.com:22/", "https://" + "a".repeat(3000) + ".com/"]) {
    assert.equal((await post(t({ url: bad }))).status, 401, `validly signed but refused: ${bad.slice(0, 40)}`);
  }
  assert.equal((await post("x".repeat(LIMITS.ticketBytes + 1))).status, 413);
  assert.equal((await raw(p.path, "GET", "/scan")).status, 404);
  assert.equal((await raw(p.path, "POST", "/anything-else", "{}")).status, 404);
  assert.equal(fake.calls, 0, "none of that started a scan");

  const good = t();
  assert.equal((await post(good)).status, 200);
  assert.equal((await post(good)).status, 409, "the same ticket is accepted once");
  assert.equal(fake.calls, 1);
  await p.close();
});

test("replay: a consumed ticket is refused, concurrent duplicates run exactly once, and a ticket cannot be used for another instance", async () => {
  const fake = fakeScanner({ delayMs: 60 });
  const p = await pair({ scan: fake, maxConcurrent: 4 });
  const post = (body) => raw(p.path, "POST", "/scan", body);

  // five identical tickets sent at the same moment
  const dup = ticketFor(p.epoch);
  const results = await Promise.all(Array.from({ length: 5 }, () => post(dup)));
  const codes = results.map((r) => r.status).sort();
  assert.deepEqual(codes, [200, 409, 409, 409, 409], "one scan, four replays");
  assert.equal(fake.calls, 1);

  // the one that finished is still refused afterwards
  assert.equal((await post(dup)).error, "replay");
  assert.equal(fake.calls, 1);
  await p.close();
});

test("expiry: a ticket is checked on arrival, and its expiry is also the job's deadline", async () => {
  // with a clock we control
  const clock = { t: Date.UTC(2026, 10, 15, 12) };
  const fake = fakeScanner();
  const p = await pair({ scan: fake, now: () => clock.t });
  const t = (offset) => ticketFor(p.epoch, { exp: clock.t + offset });
  const post = (body) => raw(p.path, "POST", "/scan", body);
  assert.equal((await post(t(-1))).error, "expired");
  assert.equal((await post(t(0))).error, "expired", "at the expiry instant is already too late");
  assert.equal((await post(t(LIMITS.ticketMaxAheadMs + 1))).error, "expired", "dated too far ahead");
  const fresh = t(30_000);
  clock.t += 29_000;
  assert.equal((await post(fresh)).status, 200, "valid until just before it expires");
  const later = t(30_000);
  clock.t += 30_001;
  assert.equal((await post(later)).error, "expired", "the same kind of ticket, a moment later");
  assert.equal(fake.calls, 1);
  await p.close();

  // the deadline: a scan still running when its ticket expires is stopped and the answer says so
  let aborted = false;
  const never = (_u, { signal }) =>
    new Promise((_res, reject) =>
      signal.addEventListener("abort", () => {
        aborted = true;
        reject(Object.assign(new Error("x"), { name: "AbortError" }));
      }),
    );
  const q = await pair({ scan: never });
  const started = Date.now();
  const res = await raw(q.path, "POST", "/scan", ticketFor(q.epoch, { exp: Date.now() + 250 }));
  assert.equal(res.status, 504);
  assert.equal(res.error, "deadline");
  assert.ok(aborted, "the browser was told to stop");
  assert.ok(Date.now() - started < 2000);
  await q.close();
});

test("restart: tickets from before a scanner restart are refused, used or not, and the app's next scan works on its own", async () => {
  const path = socketPath();
  const before = await instance(path);
  const post = (body) => raw(path, "POST", "/scan", body);
  const consumed = ticketFor(before.epoch);
  const unconsumed = ticketFor(before.epoch);
  assert.equal((await post(consumed)).status, 200);
  assert.equal((await post(consumed)).error, "replay", "before the restart, the memory refuses it");
  await before.close();
  await wait(100); // a Windows named pipe takes a moment to be listenable again

  // the scanner restarts: a new instance, a new epoch, and an empty memory
  const fake = fakeScanner();
  const after = await instance(path, { scan: fake });
  assert.notEqual(after.epoch, before.epoch);
  assert.equal((await post(consumed)).error, "stale_epoch", "a consumed ticket cannot be replayed into the fresh memory");
  assert.equal((await post(unconsumed)).error, "stale_epoch", "a ticket the old instance never saw is not good here");
  assert.equal(fake.calls, 0, "neither started a scan");
  assert.equal((await post(ticketFor(after.epoch))).status, 200, "a ticket for this instance works");

  // the app, which asks for the epoch each time, simply carries on
  const client = createRemoteScanner({ socketPath: path, privateKey: keys.privateKey });
  assert.equal((await client(url())).finalUrl, "https://example.com/");
  await after.close();
  await wait(100);
  const third = await instance(path, { scan: fake });
  assert.equal((await client(url())).finalUrl, "https://example.com/", "and again after another restart");
  await third.close();
});

test("the app asks again once when the scanner restarts between reading its epoch and using it, and never loops", async () => {
  const A = newEpoch();
  const B = newEpoch();
  let healthReads = 0;
  let posts = 0;
  const path = socketPath();
  const server = http.createServer((req, res) => {
    if (req.method === "GET") {
      healthReads++;
      return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, epoch: healthReads === 1 ? A : B }));
    }
    let text = "";
    req.on("data", (c) => (text += c));
    req.on("end", () => {
      posts++;
      const t = JSON.parse(text);
      if (t.epoch !== B) return res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "stale_epoch" }));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ job: t.job, epoch: B, capture: { finalUrl: "https://example.com/", entries: [], cookies: [], videos: [], screenshot: null } }));
    });
  });
  await listen(server, path);
  const client = createRemoteScanner({ socketPath: path, privateKey: keys.privateKey });
  assert.equal((await client(url())).finalUrl, "https://example.com/");
  assert.deepEqual({ healthReads, posts }, { healthReads: 2, posts: 2 });
  await close(server);

  // a scanner that keeps saying stale is given up on after the one retry
  let n2 = 0;
  const path2 = socketPath();
  const stuck = http.createServer((req, res) => {
    if (req.method === "GET") return res.writeHead(200).end(JSON.stringify({ ok: true, epoch: newEpoch() }));
    n2++;
    req.resume();
    req.on("end", () => res.writeHead(401).end(JSON.stringify({ error: "stale_epoch" })));
  });
  await listen(stuck, path2);
  await assert.rejects(createRemoteScanner({ socketPath: path2, privateKey: keys.privateKey })(url()), { status: 503 });
  assert.equal(n2, 2, "two attempts, no more");
  await close(stuck);
});

test("a full replay memory fails closed: new jobs are refused and nothing live is forgotten to make room", async () => {
  const fake = fakeScanner();
  const p = await pair({ scan: fake, seenMax: 2, maxConcurrent: 4 });
  const post = (body) => raw(p.path, "POST", "/scan", body);
  const a = ticketFor(p.epoch);
  const b = ticketFor(p.epoch);
  assert.equal((await post(a)).status, 200);
  assert.equal((await post(b)).status, 200);
  assert.equal((await post(ticketFor(p.epoch))).error, "busy", "refused rather than evicting a live entry");
  assert.equal((await post(a)).error, "replay", "and the old ones are still remembered");
  assert.equal(fake.calls, 2);
  await p.close();
});

test("a scanner that has not proven its isolation takes no jobs, and the app says scanning is unavailable", async () => {
  const fake = fakeScanner();
  const p = await pair({ scan: fake, ready: () => false });
  await assert.rejects(p.client(url()), { status: 503 });
  assert.equal(fake.calls, 0);
  await p.close();
});

test("no scanner running means a 503, not a hang or a crash", async () => {
  const client = createRemoteScanner({ socketPath: socketPath(), privateKey: keys.privateKey });
  await assert.rejects(client(url()), { status: 503 });
});

test("the scanner runs at most its own concurrency, whatever the app asks", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const inner = fakeScanner();
  const scan = async (u, o) => (await gate, inner(u, o));
  const p = await pair({ scan, maxConcurrent: 1 });
  const first = p.client(url("https://example.com/a"));
  await wait(50);
  await assert.rejects(p.client(url("https://example.com/b")), { status: 503, message: /Too many scans/ });
  release();
  await first;
  await p.client(url("https://example.com/c")); // the slot is free again
  await p.close();
});

test("when the app gives up, the scanner is told, and stops the scan", async () => {
  let sawAbort;
  let begun;
  const aborted = new Promise((r) => (sawAbort = r));
  const started = new Promise((r) => (begun = r));
  const scan = (_u, { signal }) =>
    new Promise((_resolve, reject) => {
      begun(true);
      signal.addEventListener("abort", () => (sawAbort(true), reject(Object.assign(new Error("x"), { name: "AbortError" }))));
    });
  const p = await pair({ scan });
  const ac = new AbortController();
  const run = p.client(url(), { signal: ac.signal });
  const outcome = assert.rejects(run, { name: "AbortError" });
  await started; // the scan is really running before the app gives up
  ac.abort();
  await outcome;
  assert.equal(await Promise.race([aborted, new Promise((r) => setTimeout(() => r("never"), 2000))]), true, "the scanner's browser was told to stop");
  await p.close();
});

test("an oversized capture is trimmed by the scanner to fit the cap (headers first, then the last requests) and stays valid", async () => {
  const base = await fakeScanner()(url());
  const headers = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`h${i}`, "v".repeat(500)]));
  const capture = { ...base, entries: Array.from({ length: 2000 }, (_, i) => ({ ...base.entries[0], url: `https://a.example/${i}`, headers })) };
  const cap = 120_000;
  const body = encode("J".repeat(22), "E".repeat(22), capture, cap);
  assert.ok(Buffer.byteLength(body) <= cap, "fits");
  const out = JSON.parse(body).capture;
  assert.ok(out.entries.length > 0 && out.entries[0].url === "https://a.example/0", "the first requests are kept");
  assert.deepEqual(out.entries[0].headers, {}, "headers went first");
  assert.equal(validateCapture(out).entries.length, out.entries.length, "and it still validates");
  const small = encode("J".repeat(22), "E".repeat(22), base, cap);
  assert.deepEqual(JSON.parse(small).capture.entries[0].headers, base.entries[0].headers, "a capture that fits is left alone");
});

// A hostile or broken "scanner": the app must stop reading at the cap and never parse what it refused.
// It answers /health like a real one so the app gets as far as asking for a scan.
const EPOCH = newEpoch();
async function rogue(handler) {
  const path = socketPath();
  const server = http.createServer((req, res) => (req.method === "GET" ? res.writeHead(200).end(JSON.stringify({ ok: true, epoch: EPOCH })) : handler(req, res)));
  await listen(server, path);
  return { path, close: () => close(server) };
}
const appFor = (path) => createRemoteScanner({ socketPath: path, privateKey: keys.privateKey });

test("the app counts the answer as it arrives and stops at the cap (endless body)", async () => {
  let sent = 0;
  let stoppedSending;
  const stopped = new Promise((r) => (stoppedSending = r));
  const r = await rogue((req, res) => {
    req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    const chunk = Buffer.alloc(256 * 1024, 97);
    const tick = setInterval(() => {
      if (res.destroyed) {
        clearInterval(tick);
        stoppedSending(true);
        return;
      }
      sent += chunk.length;
      res.write(chunk);
    }, 1);
  });
  await assert.rejects(appFor(r.path)(url()), { status: 502, message: /too large/ });
  assert.equal(await Promise.race([stopped, new Promise((x) => setTimeout(() => x("kept sending"), 3000))]), true, "the connection was closed");
  assert.ok(sent < LIMITS.resultBytes * 3, `the sender was cut off soon after the cap (${sent} bytes sent)`);
  await r.close();
});

test("a declared length over the cap is refused before any of the body is read", async () => {
  const r = await rogue((req, res) => {
    req.resume();
    res.writeHead(200, { "content-length": String(LIMITS.resultBytes + 1) });
    res.write("x");
  });
  await assert.rejects(appFor(r.path)(url()), { status: 502 });
  await r.close();
});

test("an answer for another job or another scanner instance, or one that is not a capture, is rejected; the right one is accepted", async () => {
  const goodCapture = { finalUrl: "https://example.com/", entries: [], cookies: [], videos: [], screenshot: null };
  const answer = (mutate) =>
    rogue(async (req, res) => {
      let text = "";
      for await (const c of req) text += c;
      const { job } = JSON.parse(text);
      res.writeHead(200).end(mutate(job));
    });
  const cases = {
    "another job": () => JSON.stringify({ job: newJobId(), epoch: EPOCH, capture: goodCapture }),
    "no job": () => JSON.stringify({ epoch: EPOCH, capture: goodCapture }),
    "the right job from another scanner instance": (job) => JSON.stringify({ job, epoch: newEpoch(), capture: goodCapture }),
    "no epoch": (job) => JSON.stringify({ job, capture: goodCapture }),
    "not an object": (job) => JSON.stringify({ job, epoch: EPOCH, capture: "nope" }),
    "not json": () => "not json",
    "a capture whose entries are not a list": (job) => JSON.stringify({ job, epoch: EPOCH, capture: { ...goodCapture, entries: {} } }),
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const r = await answer(mutate);
    await assert.rejects(appFor(r.path)(url()), { status: 502 }, name);
    await r.close();
  }
  // and the properly formed one is accepted, so the rejections above are not just a broken client
  const r = await answer((job) => JSON.stringify({ job, epoch: EPOCH, capture: goodCapture }));
  assert.equal((await appFor(r.path)(url())).finalUrl, "https://example.com/");
  await r.close();
});

test("an error answer from the scanner is mapped without leaking detail", async () => {
  const r = await rogue((req, res) => {
    req.resume();
    res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: "failed", detail: "https://secret.example/?token=abc" }));
  });
  const err = await appFor(r.path)(url()).catch((e) => e);
  assert.equal(err.status, 500);
  assert.ok(!String(err.message).includes("secret.example"));
  await r.close();
});

test("the ticket key is fresh at every start; only its PUBLIC half is written, and the private half is nowhere on disk", () => {
  const dir = mkdtempSync(join(tmpdir(), "sluicify-key-"));
  const file = join(dir, "ticket.pub");
  const a = provisionTicketKeys(file);
  const firstPub = readFileSync(file, "utf8");
  const b = provisionTicketKeys(file);
  const secondPub = readFileSync(file, "utf8");
  assert.equal(a.type, "private");
  assert.notEqual(firstPub, secondPub, "rotates on every start");
  const pubKey = parsePublicKey(secondPub);
  assert.ok(pubKey, "what is on disk is a public key");
  // the file verifies tickets from the second private key and from nobody else
  const t = signTicket(b, { job: newJobId(), epoch: "E".repeat(22), url: "https://example.com/", exp: Date.now() + 1000 });
  assert.ok(accepts(pubKey, t));
  assert.equal(accepts(pubKey, signTicket(a, { job: newJobId(), epoch: "E".repeat(22), url: "https://example.com/", exp: Date.now() + 1000 })), false, "the old run's key");
  for (const f of readdirSync(dir)) assert.ok(!/PRIVATE/.test(readFileSync(join(dir, f), "latin1")), "no private key in any file");
  assert.deepEqual(readdirSync(dir), ["ticket.pub"], "and no other file is left behind");
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o022, 0, "nobody else can write it");
});
// What the scanner can do with the file: check a ticket.
const accepts = (pubKey, text) => {
  try {
    verifyTicket(pubKey, text, { epoch: "E".repeat(22) });
    return true;
  } catch {
    return false;
  }
};

test("provisioning the key never writes through a link the scanner could have planted in the shared volume", { skip: process.platform === "win32" && "symlinks need elevated rights on Windows" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "sluicify-plant-"));
  const canary = join(dir, "canary.db");
  writeFileSync(canary, "THE DATABASE: must stay exactly as it is");
  const ctl = join(dir, "ctl");
  mkdirSync(ctl);
  const file = join(ctl, "ticket.pub");
  // links where a temporary file might be named (and a few more guesses), and one at the key itself
  for (const name of [`ticket.pub.${process.pid}.tmp`, "ticket.pub.tmp", "ticket.pub.0.tmp", "ticket.pub.1.tmp"]) symlinkSync(canary, join(ctl, name));
  symlinkSync(canary, file);
  provisionTicketKeys(file);
  assert.equal(readFileSync(canary, "utf8"), "THE DATABASE: must stay exactly as it is", "the target of every planted link is untouched");
  assert.equal(lstatSync(file).isSymbolicLink(), false, "the link at the key was replaced, not followed");
  assert.ok(parsePublicKey(readFileSync(file, "utf8")));
  assert.ok(!readdirSync(ctl).some((f) => /\.[0-9a-f]{16}\.tmp$/.test(f)), "no temporary file left behind");
  assert.ok(existsSync(canary));
});
