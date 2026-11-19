// V0 EXPERIMENT ONLY. Not imported by the server; nothing here is wired into a scan or stored anywhere.
// The candidate mechanism under test: a SECOND CDP session on the page that
//   1. watches Network events and keeps a tiny record per request (no bodies);
//   2. counts the DECODED bytes actually received (Network.dataReceived.dataLength) per request, from the request's start;
//   3. decides eligibility from what the browser reports (never from Content-Length alone);
//   4. only for a FINISHED, eligible request whose counted decoded size fits the caps, reserves budget and calls
//      Network.getResponseBody, ONE AT A TIME, under a per-call timeout, a circuit breaker and a phase deadline;
//   5. checks what came back (text, valid UTF-8, same byte length as the bytes counted) before keeping it.
// Anything too large, unfinished, endless, ineligible, not accounted from its start, or not provable as decoded
// UTF-8 text is SKIPPED WITH A REASON and getResponseBody is never called for it. No fetch of any kind is ever
// made and nothing is retried: a body that could not be read is simply not captured.
//
// What this proves about bounds is limited to this logic. Post-retrieval validation is NOT protection against an
// oversized allocation (the bytes have already been parsed by then); only the pre-retrieval admission is.

export const DEFAULT_CAPS = {
  perBody: 256 * 1024, // decoded bytes per body (candidate, unvalidated)
  perScan: 2 * 1024 * 1024, // decoded bytes per scan
  maxBodies: 50,
  maxTracked: 2000, // request records kept (state itself is bounded)
  callTimeoutMs: 2000,
  phaseDeadlineMs: 6000,
  headerGraceMs: 150,
  encodedGraceBytes: 4096, // nothing counted but more than this arrived on the wire: accounting is incomplete
  // Network.enable parameters for OUR session (observations, not a guarantee: see the report).
  bufferTotal: 4 * 1024 * 1024,
  bufferResource: 256 * 1024,
};

const JS_MIME = new Set(["application/javascript", "text/javascript", "application/x-javascript", "application/ecmascript", "text/ecmascript"]);
const shortUrl = (u) => String(u).slice(0, 2048); // a data: URL can be megabytes: tracked state stays bounded
const lower = (h = {}) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v)]));
const withTimeout = (p, ms, label) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Object.assign(new Error(`${label} timed out`), { timeout: true })), ms);
  p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

// Pure: why a response is not eligible, or null. Inputs are exactly what CDP reports.
export function ineligibleReason(r) {
  if (r.method !== "GET") return "not-get";
  if (r.type !== "Script" && r.type !== "Stylesheet") return "not-script-or-stylesheet";
  if (r.status !== 200) return "status-not-200";
  const mime = (r.mime || "").toLowerCase();
  if (!(r.type === "Script" ? JS_MIME.has(mime) : mime === "text/css")) return "mime-not-js-css";
  if (r.fromCache) return "served-from-cache"; // its bytes did not arrive as counted network data: accounting origin unknown
  const req = r.reqHeaders, res = r.resHeaders;
  if (!req || !res) return "headers-incomplete";
  // Credentials. Request side: Authorization, Proxy-Authorization, Cookie. Response side: Set-Cookie, WWW-Authenticate,
  // Vary on Cookie or Authorization (the response is personalised), Cache-Control private or no-store.
  if ("authorization" in req || "proxy-authorization" in req) return "credentials-request";
  if ("cookie" in req) return "credentials-request";
  if ("set-cookie" in res) return "set-cookie";
  if ("www-authenticate" in res) return "credentials-response";
  if (/(^|[\s,])(cookie|authorization|\*)([\s,;]|$)/i.test(res.vary ?? "")) return "vary-credentials";
  // getResponseBody returns TEXT the browser decoded. Only a UTF-8 (or absent/ASCII) charset can be checked for byte identity.
  const cs = /charset\s*=\s*"?([^";\s]+)/i.exec(res["content-type"] ?? "")?.[1]?.toLowerCase();
  if (cs && cs !== "utf-8" && cs !== "utf8" && cs !== "us-ascii") return "non-utf8-charset-declared";
  if (/(^|[\s,])(no-store|private)([\s,;=]|$)/i.test(res["cache-control"] ?? "")) return "cache-private-or-no-store";
  return null;
}

// mode "on-finished": fetch each body as soon as its request finishes (serial queue).
// mode "after-load": collect eligible requests and fetch only when finish() is called.
export async function startCapture(context, page, { caps = {}, mode = "on-finished", tamper = null, injectThrow = false, trace = false } = {}) {
  const c = { ...DEFAULT_CAPS, ...caps };
  const session = await context.newCDPSession(page);
  const recs = new Map();
  const result = { bodies: [], skipped: [], calls: 0, callLog: [], usedBytes: 0, untracked: 0, errors: [] };
  let reserved = 0; // decoded bytes promised to bodies kept or in flight: the aggregate admission counter
  let queue = Promise.resolve();
  let deadlineAt = Infinity;
  let stalled = false; // circuit breaker: after one call timeout no further getResponseBody is issued
  const pending = [];
  const ended = new Set(); // ids that already ended (bounded): a second requestWillBeSent for one is an id reuse
  const poisoned = new Set(); // ids whose accounting cannot be trusted: every later event for them is ignored
  const bounded = (set, id) => { if (set.size >= 10000) set.delete(set.values().next().value); set.add(id); };

  const skip = (rec, reason) => {
    if (rec.done) return;
    rec.done = true; clearTimeout(rec.grace);
    if (rec.reserved) { reserved -= rec.reserved; rec.reserved = 0; }
    result.skipped.push({ url: rec.url, reason, type: rec.type ?? null, status: rec.status ?? null, decodedBytes: rec.decoded, encodedBytes: rec.encoded ?? null });
    recs.delete(rec.id); bounded(ended, rec.id);
  };

  const fetchBody = (rec) => {
    queue = queue.then(async () => {
      if (rec.done) return;
      if (Date.now() > deadlineAt) return skip(rec, "deadline");
      if (stalled) return skip(rec, "session-stalled");
      result.calls++;
      const t0 = Date.now();
      try {
        const out = await withTimeout(session.send("Network.getResponseBody", { requestId: rec.id }), c.callTimeoutMs, "getResponseBody");
        if (rec.done) return; // ended (late data, detach) while the call was in flight
        result.callLog.push({ url: rec.url, ms: Date.now() - t0, base64: out.base64Encoded, chars: out.body.length });
        let { body, base64Encoded } = out;
        if (tamper) body = tamper(body);
        if (base64Encoded) return skip(rec, "binary-or-base64");
        const bytes = Buffer.byteLength(body, "utf8");
        // Counted bytes are WIRE-side (after content-encoding, before charset decoding). Decoding can GROW a body: one invalid
        // byte becomes U+FFFD (3 bytes in UTF-8), so a body counted at the cap can be returned at up to 3x. Reported as lossy.
        if (body.includes("�")) return skip(rec, "not-valid-utf8-or-lossy-decode");
        if (bytes > c.perBody) return skip(rec, "over-cap-after-retrieval"); // an accounting failure: the allocation already happened; reported
        if (body.includes("\u0000")) return skip(rec, "contains-nul");
        if (bytes !== rec.decoded) return skip(rec, "re-encoded-not-byte-exact");
        if (/^\s*</.test(body)) return skip(rec, "html-like-content"); // MIME alone is not proof: a script URL can serve markup
        if (bytes === 0) return skip(rec, "empty");
        rec.done = true; rec.reserved = 0; recs.delete(rec.id); bounded(ended, rec.id); // kept: its reservation stays counted
        result.usedBytes += bytes;
        result.bodies.push({ url: rec.url, type: rec.type, mime: rec.mime, bytes, text: body });
      } catch (e) {
        const m = String(e.message);
        if (e.timeout) stalled = true;
        skip(rec, e.timeout ? "call-timeout" : /No data found|No resource|evicted/i.test(m) ? "evicted-or-not-buffered" : /detached|closed|Target/i.test(m) ? "session-closed" : `cdp-error:${m.slice(0, 80)}`);
      }
    });
    return queue;
  };

  const decide = (rec, graceExpired = false) => {
    if (rec.done || !rec.finished || rec.admitted) return; // an admitted record is never decided (or reserved) twice
    if (result.errors.length) return skip(rec, "capture-error"); // a handler failed: counts may be wrong, so nothing is kept and the reason says so
    if ((!rec.reqHeaders || !rec.resHeaders) && !graceExpired) { rec.grace ??= setTimeout(() => decide(rec, true), c.headerGraceMs); return; }
    clearTimeout(rec.grace);
    if (!rec.hasResponse) return skip(rec, "no-response");
    const why = ineligibleReason(rec);
    if (why) return skip(rec, why);
    if (rec.decoded === 0) return skip(rec, (rec.encoded ?? 0) > c.encodedGraceBytes ? "accounting-incomplete" : "empty");
    if (rec.decoded > c.perBody) return skip(rec, "too-large");
    // The one independent pre-retrieval cross-check: an uncompressed response must be exactly as long as its Content-Length.
    const res = rec.resHeaders;
    if (!res["content-encoding"] && /^\d+$/.test(res["content-length"] ?? "") && Number(res["content-length"]) !== rec.decoded) return skip(rec, "length-header-mismatch");
    if (result.bodies.length + pending.length >= c.maxBodies) return skip(rec, "count-cap");
    if (reserved + rec.decoded > c.perScan) return skip(rec, "scan-cap");
    rec.admitted = true; reserved += rec.decoded; rec.reserved = rec.decoded;
    pending.push(rec);
    if (mode === "after-load") return;
    fetchBody(rec).finally(() => { const i = pending.indexOf(rec); if (i >= 0) pending.splice(i, 1); });
  };

  const track = (id) => (poisoned.has(id) ? undefined : recs.get(id));
  // ExtraInfo events can arrive BEFORE requestWillBeSent for the same id (observed): park them (bounded) and apply on creation.
  const early = new Map();
  const park = (id, key, headers) => { if (poisoned.has(id) || ended.has(id)) return; if (early.size >= 500 && !early.has(id)) early.delete(early.keys().next().value); early.set(id, { ...(early.get(id) ?? {}), [key]: { ...(early.get(id)?.[key] ?? {}), ...lower(headers) } }); };
  // A handler that throws would be an uncaught exception in the scanner: every handler is wrapped, errors are recorded.
  result.trace = trace ? [] : undefined;
  const T0 = Date.now();
  const on = (name, fn) => session.on(name, (e) => { try { if (trace && result.trace.length < 300) result.trace.push(`${Date.now() - T0}ms ${name.slice(8)} ${e.requestId} ${(e.request?.url ?? e.response?.url ?? "").slice(-18)} ${e.dataLength ?? ""}${e.encodedDataLength != null ? " enc" + e.encodedDataLength : ""}`); if (injectThrow && name === "Network.dataReceived") throw new Error("injected"); fn(e); } catch (err) { result.errors.push(`${name}: ${err.message}`); } });

  on("Network.requestWillBeSent", (e) => {
    const id = e.requestId;
    if (poisoned.has(id)) return;
    const prev = recs.get(id);
    if (prev) {
      if (!e.redirectResponse) { skip(prev, "request-id-reused"); bounded(poisoned, id); return; }
      skip(prev, "redirect"); // the same id continues with the next hop: counting starts again from zero for it
    } else if (ended.has(id) && !e.redirectResponse) { result.skipped.push({ url: shortUrl(e.request.url), reason: "request-id-reused", type: e.type ?? null, status: null, decodedBytes: 0 }); bounded(poisoned, id); return; }
    if (recs.size >= c.maxTracked) { result.untracked++; return; }
    const pre = early.get(id); early.delete(id);
    ended.delete(id);
    recs.set(id, { id, url: shortUrl(e.request.url), method: e.request.method, type: e.type, decoded: 0, reqHeaders: pre?.req ? { ...lower(e.request.headers), ...pre.req } : null, resHeaders: pre?.res ?? null, reqMain: lower(e.request.headers) });
  });
  on("Network.requestWillBeSentExtraInfo", (e) => { const r = track(e.requestId); if (!r) park(e.requestId, "req", e.headers); else { r.reqHeaders = { ...(r.reqHeaders ?? r.reqMain), ...lower(e.headers) }; decide(r); } });
  on("Network.requestServedFromCache", (e) => { const r = track(e.requestId); if (r) r.fromCache = true; });
  on("Network.responseReceived", (e) => {
    const r = track(e.requestId); if (!r) return;
    if (r.hasResponse) return skip(r, "multiple-responses");
    r.hasResponse = true; r.status = e.response.status; r.mime = e.response.mimeType; r.type = e.type ?? r.type; r.resMain = lower(e.response.headers); r.url = shortUrl(e.response.url || r.url);
    if (e.response.fromDiskCache || e.response.fromPrefetchCache || e.response.fromServiceWorker) r.fromCache = true;
  });
  // headers are MERGED across hops: a redirect hop's extra info can arrive late, and a Set-Cookie on either skips (fail closed)
  on("Network.responseReceivedExtraInfo", (e) => { const r = track(e.requestId); if (!r) park(e.requestId, "res", e.headers); else { r.resHeaders = { ...(r.resHeaders ?? r.resMain ?? {}), ...lower(e.headers) }; decide(r); } });
  on("Network.dataReceived", (e) => {
    const r = track(e.requestId); if (!r) return;
    if (r.finished) return skip(r, "data-after-finish"); // counts are only trusted if complete when loading finished
    r.decoded += e.dataLength;
    if (r.decoded > c.perBody) skip(r, "too-large"); // fail fast: the record is dropped, later events for this id are ignored
  });
  on("Network.loadingFinished", (e) => { const r = track(e.requestId); if (r) { r.finished = true; r.encoded = e.encodedDataLength; decide(r); } });
  on("Network.loadingFailed", (e) => { const r = track(e.requestId); if (r) skip(r, "failed"); });

  await session.send("Network.enable", { maxTotalBufferSize: c.bufferTotal, maxResourceBufferSize: c.bufferResource });

  return {
    session,
    result,
    // Ends capture: fetches remaining bodies (after-load mode), classifies everything still open, detaches.
    async finish() {
      deadlineAt = Date.now() + c.phaseDeadlineMs;
      try {
        for (const r of [...recs.values()]) if (r.finished) decide(r, true);
        if (mode === "after-load") for (const rec of pending.splice(0)) fetchBody(rec);
        await withTimeout(queue, c.phaseDeadlineMs, "capture phase").catch(() => {});
      } finally {
        for (const r of [...recs.values()]) skip(r, result.errors.length ? "capture-error" : r.finished ? "deadline" : "unfinished-endless-or-aborted");
        await withTimeout(session.detach(), 1500, "detach").catch(() => {});
      }
      return result;
    },
  };
}
