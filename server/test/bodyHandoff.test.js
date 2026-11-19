import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRemoteScanner } from "../src/scanner/remoteScan.js";
import { createScannerService } from "../src/scanner/service.js";
import { newEpoch, newJobId, newTicketKeys, parsePublicKey, signTicket } from "../src/scanner/protocol.js";

// The capture flag and the answer's bodies across the real app-to-scanner channel (real handler, real client, a real
// local socket). Only the browser is replaced by a function that records what it was asked and answers as browserScan would.

const keys = newTicketKeys();
const pub = parsePublicKey(keys.pub);
let n = 0;
const socketPath = () => (process.platform === "win32" ? `\\\\.\\pipe\\sluicify-body-${process.pid}-${n++}` : join(mkdtempSync(join(tmpdir(), "sluicify-sock-")), "s.sock"));
const listen = (server, path) => new Promise((r) => server.listen(path, r));
const close = (server) => new Promise((r) => (server.close(r), server.closeAllConnections?.()));

const rawBody = (text, over = {}) => ({ url: "https://fx.test/a.js", type: "Script", mime: "application/javascript", bytes: Buffer.byteLength(text), text, ...over });
function recorder(answer) {
  const scan = async (target, opts = {}) => {
    scan.calls.push({ host: target.hostname, capture: opts.capture });
    return {
      finalUrl: target.href,
      screenshot: null,
      cookies: [],
      entries: [{ url: target.href, method: "GET", type: "document", status: 200, contentType: "text/html", size: 1, error: null, blocked: false, headers: {} }],
      ...answer(opts),
    };
  };
  scan.calls = [];
  return scan;
}
async function pair(scan) {
  const path = socketPath();
  const epoch = newEpoch();
  const server = createScannerService({ scan, ready: () => true, publicKey: () => pub, maxConcurrent: 2, epoch });
  await listen(server, path);
  return { path, epoch, client: createRemoteScanner({ socketPath: path, privateKey: keys.privateKey }), close: () => close(server) };
}
const post = (path, body) =>
  new Promise((resolve) => {
    const req = http.request({ socketPath: path, method: "POST", path: "/scan", headers: { "content-length": Buffer.byteLength(body) } }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", () => resolve("error"));
    req.end(body);
  });

test("the capture flag reaches the scanner only inside a signed ticket, and a plain call asks for none", async () => {
  const scan = recorder(() => ({ bodies: [], bodiesStatus: { state: "off", reason: "not-requested", skipped: {} } }));
  const p = await pair(scan);
  await p.client(new URL("https://fx.test/"), { capture: true });
  await p.client(new URL("https://fx.test/"));
  await p.client(new URL("https://fx.test/"), { capture: "true" });
  await p.client(new URL("https://fx.test/"), { capture: 1 });
  assert.deepEqual(scan.calls.map((c) => c.capture), [true, false, false, false], "only a real boolean true asks for capture");

  // flipping the flag on a ticket that was signed without it breaks the signature
  const plain = JSON.parse(signTicket(keys.privateKey, { job: newJobId(), epoch: p.epoch, url: "https://fx.test/", exp: Date.now() + 60_000 }));
  assert.equal(await post(p.path, JSON.stringify({ ...plain, capture: true })), 401);
  assert.equal(scan.calls.length, 4, "the forged ticket started nothing");
  await p.close();
});

test("bodies the scanner reports come back validated; an answer that contradicts its own status loses them", async () => {
  const captured = recorder(() => ({ bodies: [rawBody("var a = 1;\n"), rawBody("has � lossy"), rawBody("<html>not a script")], bodiesStatus: { state: "captured", reason: null, skipped: { "too-large": 2 } } }));
  let p = await pair(captured);
  let capture = await p.client(new URL("https://fx.test/"), { capture: true });
  assert.deepEqual(capture.bodies.map((b) => b.text), ["var a = 1;\n"], "only the valid body survives the app's own checks");
  assert.deepEqual(capture.bodiesStatus.skipped, { "too-large": 2, invalid: 2 });
  await p.close();

  const liar = recorder(() => ({ bodies: [rawBody("x;\n")], bodiesStatus: { state: "disabled", reason: "host-not-allowed", skipped: {} } }));
  p = await pair(liar);
  capture = await p.client(new URL("https://fx.test/"), { capture: true });
  assert.deepEqual(capture.bodies, []);
  assert.equal(capture.bodiesStatus.reason, "host-not-allowed");
  await p.close();

  const old = recorder(() => ({}));
  p = await pair(old);
  capture = await p.client(new URL("https://fx.test/"), { capture: true });
  assert.deepEqual([capture.bodies, capture.bodiesStatus.state], [[], "off"], "a scanner that knows nothing of capture is simply a plain scan");
  await p.close();
});

test("a scan with a huge body set still returns every request: bodies are fitted around the entries", async () => {
  const ctrl = "\u0001".repeat(256 * 1024);
  const scan = recorder(() => ({
    entries: Array.from({ length: 300 }, (_, i) => ({ url: `https://fx.test/r${i}`, method: "GET", type: "script", status: 200, contentType: null, size: 1, error: null, blocked: false, headers: { a: "h".repeat(4000) } })),
    bodies: Array.from({ length: 8 }, () => rawBody(ctrl)),
    bodiesStatus: { state: "captured", reason: null, skipped: {} },
  }));
  const p = await pair(scan);
  const capture = await p.client(new URL("https://fx.test/"), { capture: true });
  assert.equal(capture.entries.length, 300, "none of the scan was given up for the bodies");
  assert.ok(capture.bodies.length < 8, "some bodies did not fit the 8 MiB answer");
  assert.equal(capture.bodiesStatus.skipped["answer-cap"] + capture.bodies.length, 8);
  await p.close();
});
