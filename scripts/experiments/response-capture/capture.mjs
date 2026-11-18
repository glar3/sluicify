// V0 EXPERIMENT ONLY. Not imported by the server; nothing here is wired into a scan or stored anywhere.
// The candidate mechanism under test: a SECOND CDP session on the page that
//   1. watches Network events and keeps a tiny record per request (no bodies);
//   2. counts the DECODED bytes actually received (Network.dataReceived.dataLength) per request;
//   3. decides eligibility from what the browser reports (never from Content-Length);
//   4. only for a finished, eligible request whose counted decoded size fits the caps, reserves budget and
//      calls Network.getResponseBody, ONE AT A TIME, under a per-call timeout and a phase deadline;
//   5. checks what came back (text, valid UTF-8, same byte length as the bytes counted) before keeping it.
// A request that is too large, unfinished, endless, ineligible or whose body cannot be proven to be the original
// bytes is SKIPPED WITH A REASON and getResponseBody is never called for it. No fetch of any kind is ever made.

export const DEFAULT_CAPS = {
  perBody: 256 * 1024, // decoded bytes per body (candidate, unvalidated)
  perScan: 2 * 1024 * 1024, // decoded bytes per scan
  maxBodies: 50,
  maxTracked: 2000, // request records kept (state itself is bounded)
  callTimeoutMs: 2000,
  phaseDeadlineMs: 6000,
  headerGraceMs: 150,
  // Network.enable parameters for OUR session (observations, not a guarantee: see the report).
  bufferTotal: 4 * 1024 * 1024,
  bufferResource: 256 * 1024,
};

const JS_MIME = new Set(["application/javascript", "text/javascript", "application/x-javascript", "application/ecmascript", "text/ecmascript"]);
const lower = (h = {}) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v)]));
const withTimeout = (p, ms, label) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Object.assign(new Error(`${label} timed out`), { timeout: true })), ms);
  p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

// Pure: why a response is not eligible, or null. Inputs are exactly what CDP reports.
export function ineligibleReason(r, caps = DEFAULT_CAPS) {
  if (r.method !== "GET") return "not-get";
  if (r.type !== "Script" && r.type !== "Stylesheet") return "not-script-or-stylesheet";
  if (r.status !== 200) return "status-not-200";
  const mime = (r.mime || "").toLowerCase();
  if (!(r.type === "Script" ? JS_MIME.has(mime) : mime === "text/css")) return "mime-not-js-css";
  const req = r.reqHeaders, res = r.resHeaders;
  if (!req || !res) return "headers-incomplete";
  if ("authorization" in req || "proxy-authorization" in req) return "credentials-request";
  if ("cookie" in req) return "credentials-request";
  if ("set-cookie" in res) return "set-cookie";
  // getResponseBody returns TEXT the browser decoded. Only a UTF-8 (or absent/ASCII) charset can be checked for byte identity.
  const cs = /charset\s*=\s*"?([^";\s]+)/i.exec(res["content-type"] ?? "")?.[1]?.toLowerCase();
  if (cs && cs !== "utf-8" && cs !== "utf8" && cs !== "us-ascii") return "non-utf8-charset-declared";
  if ("www-authenticate" in res) return "credentials-response";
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
  const skip = (rec, reason) => { if (rec.done) return; rec.done = true; result.skipped.push({ url: rec.url, reason, type: rec.type ?? null, status: rec.status ?? null, decodedBytes: rec.decoded }); recs.delete(rec.id); };
  let reserved = 0; // decoded bytes promised to bodies kept or in flight
  let queue = Promise.resolve();
  let deadlineAt = Infinity;
  const pending = [];

  const fetchBody = (rec) => {
    queue = queue.then(async () => {
      if (rec.done) return;
      if (Date.now() > deadlineAt) { reserved -= rec.decoded; return skip(rec, "deadline"); }
      result.calls++;
      const t0 = Date.now();
      try {
        const out = await withTimeout(session.send("Network.getResponseBody", { requestId: rec.id }), c.callTimeoutMs, "getResponseBody");
        result.callLog.push({ url: rec.url, ms: Date.now() - t0, base64: out.base64Encoded, chars: out.body.length });
        let { body, base64Encoded } = out;
        if (tamper) body = tamper(body);
        if (base64Encoded) { reserved -= rec.decoded; return skip(rec, "binary-or-base64"); }
        const bytes = Buffer.byteLength(body, "utf8");
        if (bytes > c.perBody) { reserved -= rec.decoded; return skip(rec, "over-cap-after-retrieval"); } // a violation of the precheck: reported
        if (body.includes("�")) { reserved -= rec.decoded; return skip(rec, "not-valid-utf8-or-lossy-decode"); }
        if (body.includes("\u0000")) { reserved -= rec.decoded; return skip(rec, "contains-nul"); }
        if (bytes !== rec.decoded) { reserved -= rec.decoded; return skip(rec, "re-encoded-not-byte-exact"); }
        if (/^\s*</.test(body)) { reserved -= rec.decoded; return skip(rec, "html-like-content"); } // MIME alone is not proof: a script URL can serve markup
        if (bytes === 0) { reserved -= rec.decoded; return skip(rec, "empty"); }
        rec.done = true; recs.delete(rec.id);
        result.usedBytes += bytes;
        result.bodies.push({ url: rec.url, type: rec.type, mime: rec.mime, bytes, text: body });
        reserved += bytes - rec.decoded;
      } catch (e) {
        reserved -= rec.decoded;
        const m = String(e.message);
        skip(rec, e.timeout ? "call-timeout" : /No data found|No resource|evicted/i.test(m) ? "evicted-or-not-buffered" : /detached|closed|Target/i.test(m) ? "session-closed" : `cdp-error:${m.slice(0, 80)}`);
      }
    });
    return queue;
  };

  const decide = (rec, graceExpired = false) => {
    if (rec.done || !rec.finished) return;
    if (result.errors.length) return skip(rec, "capture-error"); // a handler failed: counts may be wrong, so nothing is kept and the reason says so
    if ((!rec.reqHeaders || !rec.resHeaders) && !graceExpired) { rec.grace ??= setTimeout(() => decide(rec, true), c.headerGraceMs); return; }
    clearTimeout(rec.grace);
    const why = ineligibleReason(rec, c);
    if (why) return skip(rec, why);
    if (rec.decoded === 0) return skip(rec, "empty");
    if (rec.decoded > c.perBody) return skip(rec, "too-large");
    if (result.bodies.length + pending.length >= c.maxBodies) return skip(rec, "count-cap");
    if (reserved + rec.decoded > c.perScan) return skip(rec, "scan-cap");
    reserved += rec.decoded;
    if (mode === "after-load") { pending.push(rec); return; }
    pending.push(rec); fetchBody(rec).finally(() => { const i = pending.indexOf(rec); if (i >= 0) pending.splice(i, 1); });
  };

  const track = (id) => recs.get(id);
  // ExtraInfo events can arrive BEFORE requestWillBeSent for the same id (observed): park them (bounded) and apply on creation.
  const early = new Map();
  const park = (id, key, headers) => { if (early.size >= 500 && !early.has(id)) early.delete(early.keys().next().value); early.set(id, { ...(early.get(id) ?? {}), [key]: { ...(early.get(id)?.[key] ?? {}), ...lower(headers) } }); };
  // A handler that throws would be an uncaught exception in the scanner: every handler is wrapped, errors are recorded.
  result.trace = trace ? [] : undefined;
  const on = (name, fn) => session.on(name, (e) => { try { if (trace) result.trace.push(`${name.slice(8)} ${e.requestId} ${(e.request?.url ?? e.response?.url ?? "").slice(-18)} ${e.dataLength ?? ""}`); if (injectThrow && name === "Network.dataReceived") throw new Error("injected"); fn(e); } catch (err) { result.errors.push(`${name}: ${err.message}`); } });
  on("Network.requestWillBeSent", (e) => {
    const prev = recs.get(e.requestId);
    if (e.redirectResponse && prev) skip(prev, "redirect");
    if (recs.size >= c.maxTracked) { result.untracked++; return; }
    const pre = early.get(e.requestId); early.delete(e.requestId);
    recs.set(e.requestId, { id: e.requestId, url: e.request.url, method: e.request.method, type: e.type, decoded: 0, reqHeaders: pre?.req ? { ...lower(e.request.headers), ...pre.req } : null, resHeaders: pre?.res ?? null, reqMain: lower(e.request.headers) });
  });
  on("Network.requestWillBeSentExtraInfo", (e) => { const r = track(e.requestId); if (!r) park(e.requestId, "req", e.headers); else { r.reqHeaders = { ...(r.reqHeaders ?? r.reqMain), ...lower(e.headers) }; decide(r); } });
  on("Network.responseReceived", (e) => { const r = track(e.requestId); if (r) { r.status = e.response.status; r.mime = e.response.mimeType; r.type = e.type ?? r.type; r.resMain = lower(e.response.headers); r.url = e.response.url || r.url; } });
  // headers are MERGED across hops: a redirect hop's extra info can arrive late, and a Set-Cookie on either skips (fail closed)
  on("Network.responseReceivedExtraInfo", (e) => { const r = track(e.requestId); if (!r) park(e.requestId, "res", e.headers); else { r.resHeaders = { ...(r.resHeaders ?? r.resMain ?? {}), ...lower(e.headers) }; decide(r); } });
  on("Network.dataReceived", (e) => { const r = track(e.requestId); if (r) r.decoded += e.dataLength; });
  on("Network.loadingFinished", (e) => { const r = track(e.requestId); if (r) { r.finished = true; if (!r.resHeaders && r.resMain) { /* wait for ExtraInfo within the grace period */ } decide(r); } });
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
        for (const r of [...recs.values()]) skip(r, result.errors.length ? "capture-error" : r.finished ? "deadline" : r.decoded > c.perBody ? "too-large-unfinished" : "unfinished-endless-or-aborted");
        await withTimeout(session.detach(), 1500, "detach").catch(() => {});
      }
      return result;
    },
  };
}
