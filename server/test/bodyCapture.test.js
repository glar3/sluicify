import test from "node:test";
import assert from "node:assert/strict";
import { ineligibleReason, startBodyCapture, skipCounts } from "../src/scanner/bodyCapture.js";

// Ported from the V0 experiment (scripts/experiments/response-capture): deterministic tests of the capture logic against a FAKE CDP session.

const text = (n) => ({ body: "a".repeat(n), base64Encoded: false });

function fake({ send } = {}) {
  const handlers = {}, calls = [];
  let inflight = 0, maxInflight = 0;
  const session = {
    on(n, f) { (handlers[n] ??= []).push(f); },
    emit(n, e) { (handlers[n] ?? []).forEach((f) => f(e)); },
    async send(method, params) {
      calls.push([method, params]);
      if (method !== "Network.getResponseBody") return {};
      inflight++; maxInflight = Math.max(maxInflight, inflight);
      try { return await (send ? send(params) : text(100)); } finally { inflight--; }
    },
    async detach() {},
  };
  return { context: { newCDPSession: async () => session }, session, bodyCalls: () => calls.filter((c) => c[0] === "Network.getResponseBody"), maxInflight: () => maxInflight };
}
const life = (s, id, { url = `http://x/${id}.js`, type = "Script", status = 200, mime = "application/javascript", size = 100, chunks, resHeaders = {}, reqHeaders = {}, encoded, finish = true, method = "GET" } = {}) => {
  s.emit("Network.requestWillBeSent", { requestId: id, type, request: { url, method, headers: {} } });
  s.emit("Network.requestWillBeSentExtraInfo", { requestId: id, headers: reqHeaders });
  s.emit("Network.responseReceivedExtraInfo", { requestId: id, headers: resHeaders });
  s.emit("Network.responseReceived", { requestId: id, type, response: { url, status, mimeType: mime, headers: resHeaders } });
  for (const n of chunks ?? [size]) s.emit("Network.dataReceived", { requestId: id, dataLength: n });
  if (finish) s.emit("Network.loadingFinished", { requestId: id, encodedDataLength: encoded ?? size + 200 });
};
const reasons = (r) => Object.fromEntries(r.skipped.map((x) => [x.url.split("/").pop(), x.reason]));
const run = async (setup, opts = {}, f = fake(opts.fake)) => { const cap = await startBodyCapture(f.context, {}, { hostAllowed: () => true, ...opts }); await setup(f.session, f); const r = await cap.finish(); return { r, f }; };

test("a finished eligible request is retrieved exactly once and kept", async () => {
  const { r, f } = await run((s) => life(s, "a", { size: 100 }));
  assert.equal(r.bodies.length, 1); assert.equal(f.bodyCalls().length, 1);
});

test("too-large, unfinished and ineligible requests never reach getResponseBody", async () => {
  const { r, f } = await run((s) => {
    life(s, "big", { size: 300 * 1024 });
    life(s, "unf", { size: 100, finish: false });
    life(s, "img", { type: "Image", mime: "image/png" });
    life(s, "post", { method: "POST" });
    life(s, "ck", { reqHeaders: { Cookie: "sid=FAKE" } });
  });
  assert.equal(f.bodyCalls().length, 0);
  assert.deepEqual(reasons(r), { "big.js": "too-large", "unf.js": "unfinished-endless-or-aborted", "img.js": "not-script-or-stylesheet", "post.js": "not-get", "ck.js": "credentials-request" });
});

test("the cap boundary: exactly the cap is kept, one byte over is not", async () => {
  const { r } = await run((s) => { life(s, "eq", { size: 262144 }); life(s, "over", { size: 262145 }); }, { fake: { send: ({ requestId }) => text(requestId === "eq" ? 262144 : 262145) } });
  assert.deepEqual(r.bodies.map((b) => b.url.split("/").pop()), ["eq.js"]);
  assert.equal(reasons(r)["over.js"], "too-large");
});

test("aggregate admission: never more than the scan cap reserved, retrieval is strictly serial", async () => {
  const { r, f } = await run((s) => { for (let i = 0; i < 30; i++) life(s, `m${i}`, { size: 100 * 1024 }); }, { fake: { send: async () => { await new Promise((x) => setTimeout(x, 2)); return text(100 * 1024); } } });
  assert.equal(r.bodies.length, 20); assert.equal(r.usedBytes, 20 * 100 * 1024);
  assert.equal(f.bodyCalls().length, 20, "only admitted requests are retrieved");
  assert.equal(f.maxInflight(), 1, "one retrieval at a time");
  assert.equal(r.skipped.filter((x) => x.reason === "scan-cap").length, 10);
});

test("count cap", async () => {
  const { r } = await run((s) => { for (let i = 0; i < 60; i++) life(s, `c${i}`, { size: 10 }); }, { caps: { scanBytes: 1e9 }, fake: { send: () => text(10) } });
  assert.equal(r.bodies.length, 50); assert.equal(r.skipped.filter((x) => x.reason === "count-cap").length, 10);
});

test("counted bytes crossing the cap mid-flight drop the request at once, later events are ignored", async () => {
  const { r, f } = await run((s) => life(s, "grow", { chunks: [100 * 1024, 100 * 1024, 100 * 1024] }));
  assert.equal(f.bodyCalls().length, 0); assert.equal(reasons(r)["grow.js"], "too-large");
  assert.equal(r.skipped.length, 1, "the late loadingFinished did not create a second outcome");
});

test("data arriving after loadingFinished (before retrieval) invalidates the accounting", async () => {
  const { r, f } = await run((s) => { life(s, "late", { size: 100 }); s.emit("Network.dataReceived", { requestId: "late", dataLength: 50 }); }, { mode: "after-load" });
  assert.equal(f.bodyCalls().length, 0); assert.equal(reasons(r)["late.js"], "data-after-finish");
});

test("ExtraInfo arriving before requestWillBeSent is applied (cookie still excludes)", async () => {
  const { r, f } = await run((s) => {
    s.emit("Network.requestWillBeSentExtraInfo", { requestId: "e", headers: { Cookie: "sid=FAKE" } });
    s.emit("Network.responseReceivedExtraInfo", { requestId: "e", headers: {} });
    life(s, "e", { url: "http://x/e.js" });
  });
  assert.equal(f.bodyCalls().length, 0); assert.equal(reasons(r)["e.js"], "credentials-request");
});

test("a request id reused without a redirect poisons the id: nothing is retrieved for it", async () => {
  const { r, f } = await run((s) => {
    s.emit("Network.requestWillBeSent", { requestId: "dup", type: "Script", request: { url: "http://x/one.js", method: "GET", headers: {} } });
    s.emit("Network.dataReceived", { requestId: "dup", dataLength: 50 });
    s.emit("Network.requestWillBeSent", { requestId: "dup", type: "Script", request: { url: "http://x/two.js", method: "GET", headers: {} } });
    life(s, "dup", { url: "http://x/two.js" }); // everything after the reuse is ignored
  });
  assert.equal(f.bodyCalls().length, 0); assert.equal(reasons(r)["one.js"], "request-id-reused");
});

test("an id reused after the request ended is also refused", async () => {
  const { r, f } = await run(async (s) => { life(s, "x", { url: "http://x/first.js" }); await new Promise((y) => setTimeout(y, 20)); life(s, "x", { url: "http://x/second.js" }); });
  assert.ok(r.skipped.some((x) => x.reason === "request-id-reused"));
  assert.equal(r.bodies.length, 1, "the first request, which ended normally, was kept");
  assert.equal(f.bodyCalls().length, 1, "the reused id was not retrieved");
});

test("a redirect resets counting for the next hop; the first hop has no body", async () => {
  const { r, f } = await run((s) => {
    s.emit("Network.requestWillBeSent", { requestId: "r", type: "Script", request: { url: "http://x/src.js", method: "GET", headers: {} } });
    s.emit("Network.requestWillBeSent", { requestId: "r", type: "Script", request: { url: "http://x/dst.js", method: "GET", headers: {} }, redirectResponse: { status: 302 } });
    s.emit("Network.requestWillBeSentExtraInfo", { requestId: "r", headers: {} });
    s.emit("Network.responseReceivedExtraInfo", { requestId: "r", headers: {} });
    s.emit("Network.responseReceived", { requestId: "r", type: "Script", response: { url: "http://x/dst.js", status: 200, mimeType: "text/javascript", headers: {} } });
    s.emit("Network.dataReceived", { requestId: "r", dataLength: 100 });
    s.emit("Network.loadingFinished", { requestId: "r", encodedDataLength: 300 });
  });
  assert.equal(reasons(r)["src.js"], "redirect"); assert.equal(r.bodies.length, 1); assert.equal(f.bodyCalls().length, 1);
});

test("a redirect body counted into the next hop OVER-counts: fail closed, bounded by the admitted size", async () => {
  const { r, f } = await run((s) => {
    s.emit("Network.requestWillBeSent", { requestId: "r", type: "Script", request: { url: "http://x/src.js", method: "GET", headers: {} } });
    s.emit("Network.requestWillBeSent", { requestId: "r", type: "Script", request: { url: "http://x/dst.js", method: "GET", headers: {} }, redirectResponse: { status: 302 } });
    s.emit("Network.dataReceived", { requestId: "r", dataLength: 40 }); // the 302's own body, attributed late to the new hop
    s.emit("Network.requestWillBeSentExtraInfo", { requestId: "r", headers: {} });
    s.emit("Network.responseReceivedExtraInfo", { requestId: "r", headers: {} });
    s.emit("Network.responseReceived", { requestId: "r", type: "Script", response: { url: "http://x/dst.js", status: 200, mimeType: "text/javascript", headers: {} } });
    s.emit("Network.dataReceived", { requestId: "r", dataLength: 100 });
    s.emit("Network.loadingFinished", { requestId: "r", encodedDataLength: 300 });
  }, { fake: { send: () => text(100) } });
  assert.equal(r.bodies.length, 0); assert.equal(reasons(r)["dst.js"], "re-encoded-not-byte-exact");
  assert.ok(f.bodyCalls().length <= 1);
});

test("UNDERCOUNT: counted 100 but the browser returns 400 KB. The allocation already happened; post-retrieval validation only refuses to KEEP it", async () => {
  const { r, f } = await run((s) => life(s, "lie", { size: 100 }), { fake: { send: () => text(400 * 1024) } });
  assert.equal(f.bodyCalls().length, 1, "retrieval was attempted: validation after the fact is not a bound");
  assert.equal(r.bodies.length, 0); assert.equal(reasons(r)["lie.js"], "over-cap-after-retrieval");
});

test("a failing call (detached session) is reported once and never retried", async () => {
  const { r, f } = await run((s) => life(s, "d"), { fake: { send: async () => { throw new Error("Target closed"); } } });
  assert.equal(f.bodyCalls().length, 1); assert.equal(reasons(r)["d.js"], "session-closed");
});

test("a call that never answers times out, trips the breaker, and nothing else is retrieved", async () => {
  const { r, f } = await run((s) => { life(s, "h1"); life(s, "h2"); life(s, "h3"); }, { caps: { callTimeoutMs: 40 }, fake: { send: () => new Promise(() => {}) } });
  assert.equal(f.bodyCalls().length, 1);
  assert.deepEqual(reasons(r), { "h1.js": "call-timeout", "h2.js": "session-stalled", "h3.js": "session-stalled" });
});

test("past the phase deadline nothing is retrieved", async () => {
  const { r, f } = await run((s) => life(s, "dl"), { mode: "after-load", caps: { phaseDeadlineMs: 0 } });
  assert.equal(f.bodyCalls().length, 0); assert.equal(reasons(r)["dl.js"], "deadline");
});

test("Content-Length cross-check applies to uncompressed responses only", async () => {
  const { r } = await run((s) => {
    life(s, "cl", { size: 100, resHeaders: { "content-length": "500" } });
    life(s, "gz", { size: 100, resHeaders: { "content-length": "30", "content-encoding": "gzip" } });
  });
  assert.equal(reasons(r)["cl.js"], "length-header-mismatch"); assert.equal(r.bodies.length, 1);
});

test("nothing counted but data arrived on the wire: accounting incomplete, not 'empty'", async () => {
  const { r, f } = await run((s) => { life(s, "z", { chunks: [], encoded: 50000 }); life(s, "e", { chunks: [], encoded: 200 }); });
  assert.equal(f.bodyCalls().length, 0); assert.deepEqual(reasons(r), { "z.js": "accounting-incomplete", "e.js": "empty" });
});

test("cache-served responses are skipped", async () => {
  const { r, f } = await run((s) => {
    life(s, "m", { finish: false }); s.emit("Network.requestServedFromCache", { requestId: "m" }); s.emit("Network.loadingFinished", { requestId: "m", encodedDataLength: 0 });
  });
  assert.equal(f.bodyCalls().length, 0); assert.equal(reasons(r)["m.js"], "served-from-cache");
});

test("a request beyond the tracking limit is never retrieved and is counted as untracked", async () => {
  const { r, f } = await run((s) => { for (let i = 0; i < 4; i++) life(s, `t${i}`); }, { caps: { tracked: 2 }, mode: "after-load" });
  assert.equal(r.untracked, 2); assert.equal(f.bodyCalls().length, 2);
});

test("a throwing handler makes everything skip with capture-error and retrieves nothing", async () => {
  // a malformed event (no request object) throws inside the handler; the scanner must not see an uncaught exception
  const { r, f } = await run((s) => { s.emit("Network.requestWillBeSent", { requestId: "bad", type: "Script" }); life(s, "a"); });
  assert.equal(f.bodyCalls().length, 0); assert.equal(reasons(r)["a.js"], "capture-error");
  assert.ok(r.errors.length >= 1);
});

test("a request to a host that is not allowed is never retrieved, whatever it is", async () => {
  const { r, f } = await run((s) => { life(s, "own", { url: "http://fx.test/own.js" }); life(s, "cdn", { url: "https://cdn.example.com/lib.js" }); life(s, "ip", { url: "http://127.0.0.1/x.js" }); },
    { hostAllowed: (u) => new URL(u).hostname === "fx.test" });
  assert.equal(f.bodyCalls().length, 1);
  assert.deepEqual(r.bodies.map((b) => b.url), ["http://fx.test/own.js"]);
  assert.deepEqual(reasons(r), { "lib.js": "host-not-allowed", "x.js": "host-not-allowed" });
});

test("with the default hostAllowed nothing at all is ever retrieved", async () => {
  const cap = await startBodyCapture(fake().context, {}, {});
  assert.deepEqual(cap.result.bodies, []);
  const f = fake();
  const c2 = await startBodyCapture(f.context, {});
  life(f.session, "a"); await c2.finish();
  assert.equal(f.bodyCalls().length, 0); assert.equal(reasons(c2.result)["a.js"], "host-not-allowed");
});

test("finish() never throws, is idempotent, and cuts its deadline to the budget it is given", async () => {
  const f = fake({ send: () => new Promise(() => {}) });
  const cap = await startBodyCapture(f.context, {}, { hostAllowed: () => true, caps: { callTimeoutMs: 5000 } });
  life(f.session, "slow");
  const t0 = Date.now();
  await cap.finish({ budgetMs: 60 });
  assert.ok(Date.now() - t0 < 1500, "a stalled call does not hold capture past its budget");
  assert.equal(await cap.finish(), cap.result, "a second finish is harmless");
  assert.equal(f.bodyCalls().length, 1);
});

test("skipCounts reports reasons only, no URLs", async () => {
  const { r } = await run((s) => { life(s, "a", { size: 300 * 1024 }); life(s, "b", { size: 300 * 1024 }); life(s, "c", { method: "POST" }); });
  assert.deepEqual(skipCounts(r), { "too-large": 2, "not-get": 1 });
});

test("missing ExtraInfo fails closed after the grace period", async () => {
  const { r, f } = await run((s) => {
    s.emit("Network.requestWillBeSent", { requestId: "h", type: "Script", request: { url: "http://x/h.js", method: "GET", headers: {} } });
    s.emit("Network.responseReceived", { requestId: "h", type: "Script", response: { url: "http://x/h.js", status: 200, mimeType: "text/javascript", headers: {} } });
    s.emit("Network.dataReceived", { requestId: "h", dataLength: 10 });
    s.emit("Network.loadingFinished", { requestId: "h", encodedDataLength: 100 });
  });
  assert.equal(f.bodyCalls().length, 0); assert.equal(reasons(r)["h.js"], "headers-incomplete");
});

test("a second response event for one request skips it", async () => {
  const { r, f } = await run((s) => { life(s, "m2", { finish: false }); s.emit("Network.responseReceived", { requestId: "m2", type: "Script", response: { url: "http://x/m2.js", status: 200, mimeType: "text/javascript", headers: {} } }); });
  assert.equal(f.bodyCalls().length, 0); assert.equal(reasons(r)["m2.js"], "multiple-responses");
});

test("Vary on Cookie or Authorization skips (the response is personalised)", async () => {
  const { r } = await run((s) => { life(s, "v1", { resHeaders: { vary: "Accept-Encoding, Cookie" } }); life(s, "v2", { resHeaders: { vary: "Accept-Encoding" } }); });
  assert.equal(reasons(r)["v1.js"], "vary-credentials"); assert.equal(r.bodies.length, 1);
});

test("EXPANSION: counted bytes are wire-side, decoding can grow a body to 3x; it is refused as lossy and the allocation bound is 3x the cap", async () => {
  const { r, f } = await run((s) => life(s, "ff", { size: 262144 }), { fake: { send: () => ({ body: "�".repeat(262144), base64Encoded: false }) } });
  assert.equal(f.bodyCalls().length, 1);
  assert.equal(r.bodies.length, 0); assert.equal(reasons(r)["ff.js"], "not-valid-utf8-or-lossy-decode");
  assert.equal(Buffer.byteLength("�".repeat(262144)), 3 * 262144);
});

const ok = { method: "GET", type: "Script", status: 200, mime: "application/javascript", reqHeaders: { accept: "*/*" }, resHeaders: { "content-type": "application/javascript" } };
const cases = [
  ["eligible script", ok, null],
  ["eligible text/javascript", { ...ok, mime: "text/javascript" }, null],
  ["eligible stylesheet", { ...ok, type: "Stylesheet", mime: "text/css" }, null],
  ["POST", { ...ok, method: "POST" }, "not-get"],
  ["HEAD", { ...ok, method: "HEAD" }, "not-get"],
  ["html document", { ...ok, type: "Document", mime: "text/html" }, "not-script-or-stylesheet"],
  ["json fetch", { ...ok, type: "Fetch", mime: "application/json" }, "not-script-or-stylesheet"],
  ["image", { ...ok, type: "Image", mime: "image/png" }, "not-script-or-stylesheet"],
  ["xhr", { ...ok, type: "XHR" }, "not-script-or-stylesheet"],
  ["206 partial", { ...ok, status: 206 }, "status-not-200"],
  ["404", { ...ok, status: 404 }, "status-not-200"],
  ["304", { ...ok, status: 304 }, "status-not-200"],
  ["script with a css mime", { ...ok, mime: "text/css" }, "mime-not-js-css"],
  ["script with a json mime", { ...ok, mime: "application/json" }, "mime-not-js-css"],
  ["stylesheet with a js mime", { ...ok, type: "Stylesheet", mime: "application/javascript" }, "mime-not-js-css"],
  ["authorization request header", { ...ok, reqHeaders: { authorization: "Bearer FAKE" } }, "credentials-request"],
  ["proxy-authorization request header", { ...ok, reqHeaders: { "proxy-authorization": "Basic FAKE" } }, "credentials-request"],
  ["cookie request header", { ...ok, reqHeaders: { cookie: "sid=FAKE" } }, "credentials-request"],
  ["set-cookie response header", { ...ok, resHeaders: { "set-cookie": "a=FAKE" } }, "set-cookie"],
  ["www-authenticate response header", { ...ok, resHeaders: { "www-authenticate": "Basic" } }, "credentials-response"],
  ["cache-control: no-store", { ...ok, resHeaders: { "cache-control": "no-store" } }, "cache-private-or-no-store"],
  ["cache-control: private", { ...ok, resHeaders: { "cache-control": "private, max-age=60" } }, "cache-private-or-no-store"],
  ["cache-control: public is fine", { ...ok, resHeaders: { "cache-control": "public, max-age=60" } }, null],
  ["cache-control: no-cache is not no-store", { ...ok, resHeaders: { "cache-control": "no-cache" } }, null],
  ["charset iso-8859-1 declared", { ...ok, resHeaders: { "content-type": "application/javascript; charset=iso-8859-1" } }, "non-utf8-charset-declared"],
  ["charset utf-8 declared is fine", { ...ok, resHeaders: { "content-type": "application/javascript; charset=UTF-8" } }, null],
  ["charset utf-16 declared", { ...ok, resHeaders: { "content-type": "text/css;charset=utf-16" } }, "non-utf8-charset-declared"],
  ["missing request extra info fails closed", { ...ok, reqHeaders: null }, "headers-incomplete"],
  ["missing response extra info fails closed", { ...ok, resHeaders: null }, "headers-incomplete"],
  ["an address longer than the limit is never kept, before any other check", { ...ok, urlTooLong: true, hostOk: true }, "url-too-long"],
];

test("LONG URL: a script whose address is longer than the limit is not retrieved and says why; the next one is kept", async () => {
  const long = `http://x/long.js?q=${"a".repeat(2100)}`;
  const { r, f } = await run((s) => { life(s, "l", { url: long }); life(s, "s"); });
  assert.equal(r.bodies.length, 1, "only the ordinary script is kept");
  assert.ok(r.bodies[0].url.endsWith("/s.js"));
  assert.equal(f.bodyCalls().length, 1, "the long one was never even read");
  const skippedLong = r.skipped.find((x) => x.url.startsWith("http://x/long.js"));
  assert.equal(skippedLong?.reason, "url-too-long");
});
for (const [name, rec, want] of cases) test(name, () => assert.equal(ineligibleReason(rec), want));
