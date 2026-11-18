import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createRemoteScanner, provisionKey } from "../src/scanner/remoteScan.js";
import { createScannerService, encode } from "../src/scanner/service.js";
import { LIMITS, newJobId, resultMac, signTicket, validateCapture } from "../src/scanner/protocol.js";
import { fakeScanner } from "./helpers/fakeScanner.js";

// The real scanner request handler and the real app client, talking over a real local socket (a named
// pipe on Windows). Only the browser is replaced.
const key = randomBytes(32);
let n = 0;
const socketPath = () => (process.platform === "win32" ? `\\\\.\\pipe\\sluicify-test-${process.pid}-${n++}` : join(mkdtempSync(join(tmpdir(), "sluicify-sock-")), "s.sock"));
const listen = (server, path) => new Promise((r) => server.listen(path, r));
const close = (server) => new Promise((r) => (server.close(r), server.closeAllConnections?.()));
const url = (href = "https://example.com/") => new URL(href);

async function pair({ scan = fakeScanner(), ready = () => true, maxConcurrent = 1, now } = {}) {
  const path = socketPath();
  const server = createScannerService({ scan, ready, key: () => key, maxConcurrent, ...(now ? { now } : {}) });
  await listen(server, path);
  const client = createRemoteScanner({ socketPath: path, key, ...(now ? { now } : {}) });
  return { path, server, client, close: () => close(server) };
}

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

test("the scanner refuses what the app would never send: bad or reused tickets, odd URLs, other paths", async () => {
  const fake = fakeScanner();
  const p = await pair({ scan: fake });
  const raw = (method, path, body = "") =>
    new Promise((resolve) => {
      const req = http.request({ socketPath: p.path, method, path, headers: { "content-length": Buffer.byteLength(body) } }, (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, body: text }));
      });
      req.on("error", () => resolve({ status: "error" }));
      req.end(body);
    });
  const t = (over = {}) => signTicket(key, { job: newJobId(), url: "https://example.com/", exp: Date.now() + 60_000, ...over });

  assert.equal((await raw("POST", "/scan", "{}")).status, 401);
  assert.equal((await raw("POST", "/scan", t().replace("example.com", "example.org"))).status, 401, "URL changed after signing");
  assert.equal((await raw("POST", "/scan", signTicket(Buffer.alloc(32, 1), { job: newJobId(), url: "https://example.com/", exp: Date.now() + 60_000 }))).status, 401, "other key");
  assert.equal((await raw("POST", "/scan", t({ exp: Date.now() - 5 }))).status, 401, "expired");
  for (const bad of ["file:///etc/passwd", "ftp://example.com/", "https://u:p@example.com/", "https://example.com:8443/", "http://example.com:22/", "https://" + "a".repeat(3000) + ".com/"]) {
    assert.equal((await raw("POST", "/scan", t({ url: bad }))).status, 401, `validly signed but refused: ${bad.slice(0, 40)}`);
  }
  assert.equal((await raw("POST", "/scan", "x".repeat(LIMITS.ticketBytes + 1))).status, 413);
  assert.equal((await raw("GET", "/scan")).status, 404);
  assert.equal((await raw("POST", "/anything-else", "{}")).status, 404);
  assert.equal(fake.calls, 0, "none of that started a scan");

  const good = t();
  assert.equal((await raw("POST", "/scan", good)).status, 200);
  assert.equal((await raw("POST", "/scan", good)).status, 409, "the same ticket is accepted once");
  assert.equal(fake.calls, 1);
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
  const client = createRemoteScanner({ socketPath: socketPath(), key });
  await assert.rejects(client(url()), { status: 503 });
});

test("the scanner runs at most its own concurrency, whatever the app asks", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const slow = fakeScanner();
  const inner = slow;
  const scan = async (u, o) => (await gate, inner(u, o));
  const p = await pair({ scan, maxConcurrent: 1 });
  const first = p.client(url("https://example.com/a"));
  await new Promise((r) => setTimeout(r, 50));
  await assert.rejects(p.client(url("https://example.com/b")), { status: 503, message: /Too many scans/ });
  release();
  await first;
  await p.client(url("https://example.com/c")); // the slot is free again
  await p.close();
});

test("when the app gives up, the scanner is told, and stops the scan", async () => {
  let sawAbort;
  const aborted = new Promise((r) => (sawAbort = r));
  const scan = (_u, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => (sawAbort(true), reject(Object.assign(new Error("x"), { name: "AbortError" }))));
    });
  const p = await pair({ scan });
  const ac = new AbortController();
  const run = p.client(url(), { signal: ac.signal });
  await new Promise((r) => setTimeout(r, 50));
  ac.abort();
  await assert.rejects(run, { name: "AbortError" });
  assert.equal(await Promise.race([aborted, new Promise((r) => setTimeout(() => r("never"), 2000))]), true, "the scanner's browser was told to stop");
  await p.close();
});

test("an oversized capture is trimmed by the scanner to fit the cap (headers first, then the last requests) and stays valid", async () => {
  const base = await fakeScanner()(url());
  const headers = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`h${i}`, "v".repeat(500)]));
  const capture = { ...base, entries: Array.from({ length: 2000 }, (_, i) => ({ ...base.entries[0], url: `https://a.example/${i}`, headers })) };
  const cap = 120_000;
  const body = encode("J".repeat(22), capture, cap);
  assert.ok(Buffer.byteLength(body) <= cap, "fits");
  const out = JSON.parse(body).capture;
  assert.ok(out.entries.length > 0 && out.entries[0].url === "https://a.example/0", "the first requests are kept");
  assert.deepEqual(out.entries[0].headers, {}, "headers went first");
  assert.equal(validateCapture(out).entries.length, out.entries.length, "and it still validates");
  const small = encode("J".repeat(22), base, cap);
  assert.deepEqual(JSON.parse(small).capture.entries[0].headers, base.entries[0].headers, "a capture that fits is left alone");
});

// A hostile or broken "scanner": the app must stop reading at the cap and never parse what it refused.
async function rogue(handler) {
  const path = socketPath();
  const server = http.createServer(handler);
  await listen(server, path);
  return { path, close: () => close(server) };
}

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
  await assert.rejects(createRemoteScanner({ socketPath: r.path, key })(url()), { status: 502, message: /too large/ });
  assert.equal(await Promise.race([stopped, new Promise((x) => setTimeout(() => x("kept sending"), 3000))]), true, "the connection was closed");
  assert.ok(sent < LIMITS.resultBytes * 3, `the sender was cut off soon after the cap (${sent} bytes sent)`);
  await r.close();
});

test("a declared length over the cap is refused before any of the body is read", async () => {
  let wrote = 0;
  const r = await rogue((req, res) => {
    req.resume();
    res.writeHead(200, { "content-length": String(LIMITS.resultBytes + 1) });
    res.write("x");
    wrote++;
  });
  await assert.rejects(createRemoteScanner({ socketPath: r.path, key })(url()), { status: 502 });
  await r.close();
});

test("an answer with a bad signature, for another job, or from nobody we asked is rejected", async () => {
  const goodCapture = { finalUrl: "https://example.com/", entries: [], cookies: [], videos: [], screenshot: null };
  const answer = (mutate) =>
    rogue(async (req, res) => {
      let text = "";
      for await (const c of req) text += c;
      const { job } = JSON.parse(text);
      const out = mutate(job);
      res.writeHead(200, { "content-length": Buffer.byteLength(out.body), "x-scan-mac": out.mac });
      res.end(out.body);
    });
  const cases = {
    "wrong signature": (job) => ({ body: JSON.stringify({ job, capture: goodCapture }), mac: resultMac(Buffer.alloc(32, 5), job, JSON.stringify({ job, capture: goodCapture })) }),
    "another job": (job) => {
      const other = newJobId();
      const body = JSON.stringify({ job: other, capture: goodCapture });
      return { body, mac: resultMac(key, other, body) };
    },
    "signed for the right job but the body has a different job inside": (job) => {
      const body = JSON.stringify({ job: newJobId(), capture: goodCapture });
      return { body, mac: resultMac(key, job, body) };
    },
    "no signature": (job) => ({ body: JSON.stringify({ job, capture: goodCapture }), mac: "" }),
    "not an object": (job) => {
      const body = JSON.stringify({ job, capture: "nope" });
      return { body, mac: resultMac(key, job, body) };
    },
    "not json": (job) => ({ body: "not json", mac: resultMac(key, job, "not json") }),
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const r = await answer(mutate);
    await assert.rejects(createRemoteScanner({ socketPath: r.path, key })(url()), { status: 502 }, name);
    await r.close();
  }
  // and the properly signed one is accepted, so the rejections above are not just a broken client
  const r = await answer((job) => {
    const body = JSON.stringify({ job, capture: goodCapture });
    return { body, mac: resultMac(key, job, body) };
  });
  assert.equal((await createRemoteScanner({ socketPath: r.path, key })(url())).finalUrl, "https://example.com/");
  await r.close();
});

test("an error answer from the scanner is mapped without leaking detail", async () => {
  const r = await rogue((req, res) => {
    req.resume();
    res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: "failed", detail: "https://secret.example/?token=abc" }));
  });
  const err = await createRemoteScanner({ socketPath: r.path, key })(url()).catch((e) => e);
  assert.equal(err.status, 500);
  assert.ok(!String(err.message).includes("secret.example"));
  await r.close();
});

test("a signing key is fresh at every start, private to the volume, and never read back by the app", () => {
  const dir = mkdtempSync(join(tmpdir(), "sluicify-key-"));
  const file = join(dir, "key");
  const a = provisionKey(file);
  const b = provisionKey(file);
  assert.equal(a.length, 32);
  assert.notDeepEqual(a, b, "rotates on every start");
  assert.deepEqual(Buffer.from(readFileSync(file, "utf8"), "base64url"), b);
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o007, 0, "no access for others");
});

test("provisioning the key never writes through a link the scanner could have planted in the shared volume", { skip: process.platform === "win32" && "symlinks need elevated rights on Windows" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "sluicify-plant-"));
  const canary = join(dir, "canary.db");
  writeFileSync(canary, "THE DATABASE: must stay exactly as it is");
  const ctl = join(dir, "ctl");
  mkdirSync(ctl);
  const file = join(ctl, "key");
  // links where the temporary file used to be named (and a few more guesses), and one at the key itself
  for (const name of [`key.${process.pid}.tmp`, "key.tmp", "key.0.tmp", "key.1.tmp"]) symlinkSync(canary, join(ctl, name));
  symlinkSync(canary, file);
  const key = provisionKey(file);
  assert.equal(readFileSync(canary, "utf8"), "THE DATABASE: must stay exactly as it is", "the target of every planted link is untouched");
  assert.equal(lstatSync(file).isSymbolicLink(), false, "the link at the key was replaced, not followed");
  assert.deepEqual(Buffer.from(readFileSync(file, "utf8"), "base64url"), key);
  assert.ok(!readdirSync(ctl).some((f) => /\.[0-9a-f]{16}\.tmp$/.test(f)), "no temporary file left behind");
  assert.ok(existsSync(canary));
});
