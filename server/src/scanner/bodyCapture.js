import { CAPTURE_LIMITS } from "./captureBoundary.js";

// Captures the browser's DECODED RESPONSE TEXT for a few kinds of request, for the fixture-only test facility
// (see captureBoundary.js). Designed and measured in docs/devel/plans/response-viewer-design.md (V0 and review).
//
// A second CDP session on the page:
//   1. keeps a small record per request (no bodies), created only from that request's own requestWillBeSent;
//   2. counts the bytes actually received (Network.dataReceived), after content-encoding and before charset decoding;
//   3. decides from what the browser reports, never from Content-Length alone;
//   4. only for a FINISHED, eligible request whose counted size fits, reserves budget and calls
//      Network.getResponseBody ONE AT A TIME under a per-call timeout, a circuit breaker and a phase deadline;
//   5. keeps what came back only if it is text, valid UTF-8, free of NUL and markup, and exactly as long as counted.
// Anything too large, unfinished, endless, ineligible, not accounted from its start, or not provable as UTF-8 text
// is SKIPPED WITH A REASON and getResponseBody is never called for it. No request of any kind is made, and nothing
// is retried: a body that could not be read is simply not captured.
//
// What this is NOT: the wire bytes (it is text after the browser decoded it), and not a bound on what Chromium itself
// buffers for the page. Post-retrieval validation decides what is KEPT; it does not undo an allocation already made.
// Counted bytes can be smaller than the decoded text (an invalid byte becomes U+FFFD, 3 bytes), up to 3x.

export const CAPTURE_TIMING = {
  callTimeoutMs: 2000,
  phaseDeadlineMs: 6000,
  headerGraceMs: 150,
  detachTimeoutMs: 1500,
  encodedGraceBytes: 4096, // nothing counted but more than this arrived on the wire: accounting is incomplete
};

const JS_MIME = new Set(["application/javascript", "text/javascript", "application/x-javascript", "application/ecmascript", "text/ecmascript"]);
const lower = (h = {}) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v)]));
const shortUrl = (u) => String(u).slice(0, CAPTURE_LIMITS.urlChars); // a data: URL can be megabytes: tracked state stays bounded
// An address longer than that is never kept: its record could only carry a shortened address, which the viewer cannot
// match to the scan's request, and the host check must see the whole address.
const tooLong = (u) => String(u ?? "").length > CAPTURE_LIMITS.urlChars;
const withTimeout = (p, ms, label) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error(`${label} timed out`), { timeout: true })), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });

// Pure: why a response is not eligible, or null. Inputs are exactly what CDP reports.
export function ineligibleReason(r) {
  if (r.method !== "GET") return "not-get";
  if (r.type !== "Script" && r.type !== "Stylesheet") return "not-script-or-stylesheet";
  if (r.urlTooLong) return "url-too-long";
  if (r.hostOk === false) return "host-not-allowed";
  if (r.status !== 200) return "status-not-200";
  const mime = (r.mime || "").toLowerCase();
  if (!(r.type === "Script" ? JS_MIME.has(mime) : mime === "text/css")) return "mime-not-js-css";
  if (r.fromCache) return "served-from-cache"; // its bytes did not arrive as counted network data: accounting origin unknown
  const req = r.reqHeaders;
  const res = r.resHeaders;
  if (!req || !res) return "headers-incomplete";
  // Credentials. Request side: Authorization, Proxy-Authorization, Cookie. Response side: Set-Cookie, WWW-Authenticate,
  // Vary on Cookie or Authorization (the response is personalised), Cache-Control private or no-store.
  if ("authorization" in req || "proxy-authorization" in req) return "credentials-request";
  if ("cookie" in req) return "credentials-request";
  if ("set-cookie" in res) return "set-cookie";
  if ("www-authenticate" in res) return "credentials-response";
  if (/(^|[\s,])(cookie|authorization|\*)([\s,;]|$)/i.test(res.vary ?? "")) return "vary-credentials";
  // getResponseBody returns TEXT the browser decoded. Only a UTF-8 (or absent or ASCII) charset can be checked for byte identity.
  const cs = /charset\s*=\s*"?([^";\s]+)/i.exec(res["content-type"] ?? "")?.[1]?.toLowerCase();
  if (cs && cs !== "utf-8" && cs !== "utf8" && cs !== "us-ascii") return "non-utf8-charset-declared";
  if (/(^|[\s,])(no-store|private)([\s,;=]|$)/i.test(res["cache-control"] ?? "")) return "cache-private-or-no-store";
  return null;
}

// mode "on-finished" (production): fetch each body as soon as its request finishes, serially.
// mode "after-load" (tests): collect eligible requests and fetch only when finish() is called.
// hostAllowed(url) -> boolean: a request to any other host is never retrieved (reason host-not-allowed).
export async function startBodyCapture(context, page, { caps = {}, mode = "on-finished", hostAllowed = () => false } = {}) {
  const c = { ...CAPTURE_LIMITS, ...CAPTURE_TIMING, ...caps };
  const session = await context.newCDPSession(page);
  const recs = new Map();
  const result = { bodies: [], skipped: [], calls: 0, usedBytes: 0, untracked: 0, errors: [] };
  let reserved = 0; // counted bytes promised to bodies kept or in flight: the aggregate admission counter
  let queue = Promise.resolve();
  let deadlineAt = Infinity;
  let stalled = false; // circuit breaker: after one call timeout no further getResponseBody is issued
  let finished = false;
  const pending = [];
  const ended = new Set(); // ids that already ended (bounded): a second requestWillBeSent for one is an id reuse
  const poisoned = new Set(); // ids whose accounting cannot be trusted: every later event for them is ignored
  const bounded = (set, id) => {
    if (set.size >= 10000) set.delete(set.values().next().value);
    set.add(id);
  };

  const skip = (rec, reason) => {
    if (rec.done) return;
    rec.done = true;
    clearTimeout(rec.grace);
    if (rec.reserved) {
      reserved -= rec.reserved;
      rec.reserved = 0;
    }
    result.skipped.push({ url: rec.url, reason, type: rec.type ?? null, status: rec.status ?? null, decodedBytes: rec.decoded });
    recs.delete(rec.id);
    bounded(ended, rec.id);
  };

  const fetchBody = (rec) => {
    queue = queue.then(async () => {
      if (rec.done) return;
      if (Date.now() >= deadlineAt) return skip(rec, "deadline");
      if (stalled) return skip(rec, "session-stalled");
      result.calls++;
      try {
        const out = await withTimeout(session.send("Network.getResponseBody", { requestId: rec.id }), c.callTimeoutMs, "getResponseBody");
        if (rec.done) return; // ended (late data, detach) while the call was in flight
        const { body, base64Encoded } = out ?? {};
        if (typeof body !== "string") return skip(rec, "cdp-error:no-body");
        if (base64Encoded) return skip(rec, "binary-or-base64");
        const bytes = Buffer.byteLength(body, "utf8");
        // Counted bytes are WIRE-side (after content-encoding, before charset decoding). Decoding can GROW a body: one invalid
        // byte becomes U+FFFD (3 bytes in UTF-8), so a body counted at the cap can be returned at up to 3x. Reported as lossy.
        if (body.includes("�")) return skip(rec, "not-valid-utf8-or-lossy-decode");
        if (bytes > c.bodyBytes) return skip(rec, "over-cap-after-retrieval"); // an accounting failure: the allocation already happened; reported
        if (body.includes("\u0000")) return skip(rec, "contains-nul");
        if (bytes !== rec.decoded) return skip(rec, "re-encoded-not-byte-exact");
        if (/^\s*</.test(body)) return skip(rec, "html-like-content"); // MIME alone is not proof: a script URL can serve markup
        if (bytes === 0) return skip(rec, "empty");
        rec.done = true;
        rec.reserved = 0; // kept: its reservation stays counted
        recs.delete(rec.id);
        bounded(ended, rec.id);
        result.usedBytes += bytes;
        result.bodies.push({ url: rec.url, type: rec.type, mime: rec.mime, bytes, text: body });
      } catch (e) {
        const m = String(e?.message);
        if (e?.timeout) stalled = true;
        skip(rec, e?.timeout ? "call-timeout" : /No data found|No resource|evicted/i.test(m) ? "evicted-or-not-buffered" : /detached|closed|Target/i.test(m) ? "session-closed" : `cdp-error:${m.slice(0, 60)}`);
      }
    });
    return queue;
  };

  const decide = (rec, graceExpired = false) => {
    if (rec.done || !rec.finished || rec.admitted) return; // an admitted record is never decided (or reserved) twice
    if (result.errors.length) return skip(rec, "capture-error"); // a handler failed: counts may be wrong, so nothing is kept
    if ((!rec.reqHeaders || !rec.resHeaders) && !graceExpired) {
      rec.grace ??= setTimeout(() => decide(rec, true), c.headerGraceMs);
      return;
    }
    clearTimeout(rec.grace);
    if (!rec.hasResponse) return skip(rec, "no-response");
    const why = ineligibleReason(rec);
    if (why) return skip(rec, why);
    if (rec.decoded === 0) return skip(rec, (rec.encoded ?? 0) > c.encodedGraceBytes ? "accounting-incomplete" : "empty");
    if (rec.decoded > c.bodyBytes) return skip(rec, "too-large");
    // The one independent pre-retrieval cross-check: an uncompressed response must be exactly as long as its Content-Length.
    const res = rec.resHeaders;
    if (!res["content-encoding"] && /^\d+$/.test(res["content-length"] ?? "") && Number(res["content-length"]) !== rec.decoded) return skip(rec, "length-header-mismatch");
    if (result.bodies.length + pending.length >= c.bodies) return skip(rec, "count-cap");
    if (reserved + rec.decoded > c.scanBytes) return skip(rec, "scan-cap");
    rec.admitted = true;
    reserved += rec.decoded;
    rec.reserved = rec.decoded;
    pending.push(rec);
    if (mode === "after-load") return;
    fetchBody(rec).finally(() => {
      const i = pending.indexOf(rec);
      if (i >= 0) pending.splice(i, 1);
    });
  };

  const track = (id) => (poisoned.has(id) ? undefined : recs.get(id));
  // ExtraInfo events can arrive BEFORE requestWillBeSent for the same id (observed): park them (bounded) and apply on creation.
  const early = new Map();
  const park = (id, key, headers) => {
    if (poisoned.has(id) || ended.has(id)) return;
    if (early.size >= 500 && !early.has(id)) early.delete(early.keys().next().value);
    early.set(id, { ...(early.get(id) ?? {}), [key]: { ...(early.get(id)?.[key] ?? {}), ...lower(headers) } });
  };
  // A handler that throws would be an uncaught exception in the scanner: every handler is wrapped, errors are recorded.
  const on = (name, fn) =>
    session.on(name, (e) => {
      try {
        fn(e);
      } catch (err) {
        result.errors.push(`${name}: ${String(err?.message).slice(0, 80)}`);
      }
    });

  on("Network.requestWillBeSent", (e) => {
    const id = e.requestId;
    if (poisoned.has(id)) return;
    const prev = recs.get(id);
    if (prev) {
      if (!e.redirectResponse) {
        skip(prev, "request-id-reused");
        bounded(poisoned, id);
        return;
      }
      skip(prev, "redirect"); // the same id continues with the next hop: counting starts again from zero for it
    } else if (ended.has(id) && !e.redirectResponse) {
      result.skipped.push({ url: shortUrl(e.request.url), reason: "request-id-reused", type: e.type ?? null, status: null, decodedBytes: 0 });
      bounded(poisoned, id);
      return;
    }
    if (recs.size >= c.tracked) {
      result.untracked++;
      return;
    }
    const pre = early.get(id);
    early.delete(id);
    ended.delete(id);
    const url = shortUrl(e.request.url);
    const urlTooLong = tooLong(e.request.url);
    recs.set(id, {
      id,
      url,
      urlTooLong,
      hostOk: !urlTooLong && Boolean(hostAllowed(e.request.url)),
      method: e.request.method,
      type: e.type,
      decoded: 0,
      reqHeaders: pre?.req ? { ...lower(e.request.headers), ...pre.req } : null,
      resHeaders: pre?.res ?? null,
      reqMain: lower(e.request.headers),
    });
  });
  on("Network.requestWillBeSentExtraInfo", (e) => {
    const r = track(e.requestId);
    if (!r) return park(e.requestId, "req", e.headers);
    r.reqHeaders = { ...(r.reqHeaders ?? r.reqMain), ...lower(e.headers) };
    decide(r);
  });
  on("Network.requestServedFromCache", (e) => {
    const r = track(e.requestId);
    if (r) r.fromCache = true;
  });
  on("Network.responseReceived", (e) => {
    const r = track(e.requestId);
    if (!r) return;
    if (r.hasResponse) return skip(r, "multiple-responses");
    r.hasResponse = true;
    r.status = e.response.status;
    r.mime = e.response.mimeType;
    r.type = e.type ?? r.type;
    r.resMain = lower(e.response.headers);
    if (e.response.url && tooLong(e.response.url)) r.urlTooLong = true;
    r.url = shortUrl(e.response.url || r.url);
    r.hostOk = !r.urlTooLong && Boolean(hostAllowed(e.response.url || r.url));
    if (e.response.fromDiskCache || e.response.fromPrefetchCache || e.response.fromServiceWorker) r.fromCache = true;
  });
  // headers are MERGED across hops: a redirect hop's extra info can arrive late, and a Set-Cookie on either skips (fail closed)
  on("Network.responseReceivedExtraInfo", (e) => {
    const r = track(e.requestId);
    if (!r) return park(e.requestId, "res", e.headers);
    r.resHeaders = { ...(r.resHeaders ?? r.resMain ?? {}), ...lower(e.headers) };
    decide(r);
  });
  on("Network.dataReceived", (e) => {
    const r = track(e.requestId);
    if (!r) return;
    if (r.finished) return skip(r, "data-after-finish"); // counts are only trusted if complete when loading finished
    r.decoded += e.dataLength;
    if (r.decoded > c.bodyBytes) skip(r, "too-large"); // fail fast: the record is dropped, later events for this id are ignored
  });
  on("Network.loadingFinished", (e) => {
    const r = track(e.requestId);
    if (!r) return;
    r.finished = true;
    r.encoded = e.encodedDataLength;
    decide(r);
  });
  on("Network.loadingFailed", (e) => {
    const r = track(e.requestId);
    if (r) skip(r, "failed");
  });

  // Our session's own buffer settings are not a bound for scripts and stylesheets (measured), only a courtesy.
  await session.send("Network.enable", { maxTotalBufferSize: 4 * 1024 * 1024, maxResourceBufferSize: 256 * 1024 });

  return {
    result,
    // Ends capture: fetches remaining bodies (after-load mode), classifies everything still open, detaches. Never throws.
    async finish({ budgetMs } = {}) {
      if (finished) return result;
      finished = true;
      const phase = Math.max(0, Math.min(c.phaseDeadlineMs, budgetMs ?? c.phaseDeadlineMs));
      deadlineAt = Date.now() + phase;
      try {
        for (const r of [...recs.values()]) if (r.finished) decide(r, true);
        if (mode === "after-load") for (const rec of pending.splice(0)) fetchBody(rec);
        await withTimeout(queue, Math.max(1, phase), "capture phase").catch(() => {});
      } catch {
        // nothing here may fail the scan
      } finally {
        for (const r of [...recs.values()]) skip(r, result.errors.length ? "capture-error" : r.finished ? "deadline" : "unfinished-endless-or-aborted");
        await withTimeout(session.detach(), c.detachTimeoutMs, "detach").catch(() => {});
      }
      return result;
    },
  };
}

// How many requests were skipped for each reason: what leaves the scanner (counts only, no URLs).
export function skipCounts(result) {
  const out = {};
  for (const s of result.skipped) {
    const k = String(s.reason).split(":")[0].slice(0, 48);
    out[k] = (out[k] ?? 0) + 1;
  }
  if (result.untracked) out.untracked = result.untracked;
  return out;
}
