import http from "node:http";
import { chmodSync, existsSync, readFileSync, unlinkSync } from "node:fs";
import { browserScan, launchBrowser } from "./browserScan.js";
import { inspectChromium } from "./isolation.js";
import { LIMITS, createSeenJobs, newEpoch, parsePublicKey, verifyTicket } from "./protocol.js";
import { settings } from "./settings.js";
import { parseTarget } from "../middleware/validateUrl.js";

// The scanner: the only process in the system that runs Chromium. It listens on a Unix socket on a
// volume that only it and the app mount, and it holds no sign-in secrets, no database and no way to
// reach the app. It does one thing: given a signed ticket for one URL, scan it and answer on the same
// connection. It is not a proxy and has no other endpoint than /scan and /health.

const json = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text), "cache-control": "no-store" }).end(text);
};

// Whether this scanner may take jobs. Fails closed: until a sandboxed, secret-free browser has been
// seen with its own eyes (/proc), the answer is no.
const state = { ready: false, reason: "starting" };

async function selfTest() {
  let browser;
  try {
    browser = await launchBrowser();
    const page = await browser.newPage();
    await page.goto("about:blank");
    const seen = inspectChromium();
    state.ready = seen.ok;
    state.reason = seen.ok ? "ok" : seen.problems.join("; ").slice(0, 500);
  } catch (err) {
    state.ready = false;
    state.reason = `browser could not start in isolation: ${String(err.message).split("\n")[0].slice(0, 200)}`;
  } finally {
    await browser?.close().catch(() => {});
  }
  console.log(JSON.stringify({ event: "scanner_selftest", ready: state.ready, reason: state.reason }));
  return state.ready;
}

// The app's PUBLIC ticket key, read afresh for each job (the app writes a new one at every start).
// It can only check tickets. Anyone who can write this file can choose which tickets THIS scanner
// accepts, which includes this scanner itself and nothing else: the app never reads the file back.
function readPublicKey() {
  try {
    return parsePublicKey(readFileSync(settings.pubKeyFile, "utf8"));
  } catch {
    return null;
  }
}

// Read at most `max` bytes of the request body, refusing early on a declared or actual overrun.
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > max) return reject(Object.assign(new Error("too large"), { code: "too_large" }));
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > max) {
        reject(Object.assign(new Error("too large"), { code: "too_large" }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

// Fit the answer under the result cap: request headers go first (they are the bulk), then the
// last requests. The cap is on the encoded answer, so what the app counts is what we measured.
export function encode(job, epoch, capture, cap = LIMITS.resultBytes) {
  let body = "";
  try {
    body = JSON.stringify({ job, epoch, capture });
  } catch {
    // a capture too large to even write as one string: fall through to trimming
  }
  if (body && Buffer.byteLength(body) <= cap) return body;
  // Response-text bodies (a fixture-only test facility) are the first thing to give up: they must never cost a scan its
  // requests. JSON escaping can make 2 MiB of text over 8 MiB on the wire, so they are fitted to what room is left.
  const given = capture.bodies ?? [];
  let bodyless = capture;
  if (given.length) {
    const skipped = { ...(capture.bodiesStatus?.skipped ?? {}), "answer-cap": given.length };
    bodyless = { ...capture, bodies: [], bodiesStatus: { ...(capture.bodiesStatus ?? { state: "captured", reason: null }), skipped } };
    let room = cap - Buffer.byteLength(JSON.stringify({ job, epoch, capture: bodyless })) - 64;
    const kept = [];
    for (const b of given) {
      const cost = Buffer.byteLength(JSON.stringify(b)) + 1;
      if (cost > room) continue;
      room -= cost;
      kept.push(b);
    }
    if (kept.length) {
      const left = { ...skipped, "answer-cap": given.length - kept.length };
      if (left["answer-cap"] === 0) delete left["answer-cap"];
      const withKept = { ...bodyless, bodies: kept, bodiesStatus: { ...bodyless.bodiesStatus, skipped: left } };
      const text = JSON.stringify({ job, epoch, capture: withKept });
      if (Buffer.byteLength(text) <= cap) return text;
    }
    body = JSON.stringify({ job, epoch, capture: bodyless });
    if (Buffer.byteLength(body) <= cap) return body;
  }
  let entries = bodyless.entries.map((e) => ({ ...e, headers: {} }));
  for (;;) {
    body = JSON.stringify({ job, epoch, capture: { ...bodyless, entries } });
    if (Buffer.byteLength(body) <= cap || entries.length === 0) return body;
    entries = entries.slice(0, Math.floor(entries.length * 0.8));
  }
}

// The arguments other than `scan` exist so tests can run the real handler without a browser.
export function createScannerService({ scan = browserScan, now = Date.now, ready = () => state.ready, publicKey: keySource = readPublicKey, maxConcurrent = settings.maxConcurrentScans, epoch = newEpoch(), seenMax } = {}) {
  let running = 0;
  const seen = createSeenJobs(seenMax);

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/health") return json(res, ready() ? 200 : 503, { ok: ready(), reason: state.reason, epoch });
      if (req.method !== "POST" || req.url !== "/scan") return json(res, 404, { error: "not_found" });

      if (!ready()) return json(res, 503, { error: "unavailable" });
      const key = keySource();
      if (!key) return json(res, 503, { error: "unavailable" });

      let body;
      try {
        body = await readBody(req, LIMITS.ticketBytes);
      } catch {
        return json(res, 413, { error: "too_large" });
      }

      let ticket;
      try {
        ticket = verifyTicket(key, body, { epoch, now: now() });
        ticket.target = parseTarget(ticket.url); // no DNS here: the app and the egress gateway do that
      } catch (err) {
        return json(res, 401, { error: ["expired", "stale_epoch"].includes(err.code) ? err.code : "bad_ticket" });
      }
      // From here to the end of firstUse nothing is awaited, so two copies of one ticket that arrive
      // together cannot both pass: the first marks the job, the second finds it marked.
      const use = seen.firstUse(ticket.job, ticket.exp, now());
      if (use === "replay") return json(res, 409, { error: "replay" });
      if (use === "full") return json(res, 503, { error: "busy" });
      // A refusal for being busy has used the job id up. That is fine: the app makes a new one each time.
      if (running >= maxConcurrent) return json(res, 503, { error: "busy" });

      running++;
      const gone = new AbortController();
      // The requester hung up before the answer: stop the scan and close its browser.
      res.on("close", () => !res.writableEnded && gone.abort());
      // The ticket's expiry is the job's deadline too, not just a limit on when it may start.
      let late = false;
      const deadline = setTimeout(() => ((late = true), gone.abort()), Math.max(0, ticket.exp - now()));
      try {
        // ticket.capture is signed by the app, but whether this scanner may capture is decided here, in browserScan, from its
        // own settings (fixture host list, Chromium version): a ticket alone never turns capture on for a real site.
        const capture = await scan(ticket.target, { signal: gone.signal, capture: ticket.capture });
        if (late) return json(res, 504, { error: "deadline" });
        if (gone.signal.aborted) return;
        const out = encode(ticket.job, ticket.epoch, capture);
        res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(out), "cache-control": "no-store" }).end(out);
      } catch (err) {
        // No detail on the wire (it could quote the page address); the app logs its own line.
        console.log(JSON.stringify({ event: "scanner_job_failed", cancelled: gone.signal.aborted, late, error: String(err.name) }));
        if (late) json(res, 504, { error: "deadline" });
        else if (!gone.signal.aborted) json(res, 500, { error: "failed" });
      } finally {
        clearTimeout(deadline);
        running--;
      }
    } catch {
      if (!res.headersSent) json(res, 500, { error: "failed" });
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.maxConnections = 8;
  server.idle = () => running === 0;
  return server;
}

// Start listening on the socket, then keep trying the self-test until it passes.
export async function startScanner() {
  if (!settings.egressProxy) {
    console.error("EGRESS_PROXY is not set. The scanner will not run a browser that has direct network access.");
    process.exit(1);
  }
  if (existsSync(settings.socket)) unlinkSync(settings.socket);
  const server = createScannerService();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(settings.socket, resolve);
  });
  chmodSync(settings.socket, 0o660);
  console.log(JSON.stringify({ event: "scanner_listening" }));

  (async function loop() {
    while (!(await selfTest())) await new Promise((r) => setTimeout(r, 30_000));
    // Keep proving it, but only between jobs (the check looks at every Chromium process in the
    // container). A failure turns the scanner off until a later check passes.
    setInterval(() => server.idle() && selfTest(), 5 * 60_000).unref();
  })();

  const stop = () => server.close(() => process.exit(0));
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
