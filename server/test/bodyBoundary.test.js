import test from "node:test";
import assert from "node:assert/strict";
import { CAPTURE_LIMITS, VALIDATED_CHROMIUM, captureGate, isFixtureHost, parseFixtureHosts } from "../src/scanner/captureBoundary.js";
import { LIMITS, newEpoch, newJobId, newTicketKeys, signTicket, validateCapture, verifyTicket } from "../src/scanner/protocol.js";
import { encode } from "../src/scanner/service.js";

// The synthetic-only boundary: which names capture may ever run on, who decides, and what crosses the channel.

test("fixture hosts are .test hostnames and nothing else: no IPs, no localhost, no public names, no wildcards", () => {
  const { hosts, rejected } = parseFixtureHosts("a.test, B.Fixture.test 127.0.0.1 localhost example.com *.test test [::1] a.test.example 10.0.0.5 fixture.test.com xn--bcher-kva.test");
  assert.deepEqual([...hosts].sort(), ["a.test", "b.fixture.test", "xn--bcher-kva.test"]);
  assert.deepEqual(rejected.sort(), ["*.test", "10.0.0.5", "127.0.0.1", "[::1]", "a.test.example", "example.com", "fixture.test.com", "localhost", "test"].sort());
  assert.equal(parseFixtureHosts(undefined).hosts.size, 0, "unset means no host at all");
  assert.equal(parseFixtureHosts(Array.from({ length: 20 }, (_, i) => `h${i}.test`).join(",")).hosts.size, 8, "at most 8");
  assert.ok(isFixtureHost(hosts, "A.TEST"), "case does not matter");
  assert.ok(isFixtureHost(hosts, "a.test."), "a trailing dot does not matter");
  assert.ok(!isFixtureHost(hosts, "evil-a.test") && !isFixtureHost(hosts, "x.a.test") && !isFixtureHost(hosts, "a.test.evil.com"), "exact names only");
});

test("the scanner's gate: needs the request, its own host list, an allowed target and a validated Chromium", () => {
  const hosts = parseFixtureHosts("fx.test").hosts;
  const v = [...VALIDATED_CHROMIUM][0];
  assert.deepEqual(captureGate({ requested: true, hosts, browserVersion: v, targetHost: "fx.test" }), { ok: true });
  assert.equal(captureGate({ requested: false, hosts, browserVersion: v, targetHost: "fx.test" }).reason, "not-requested");
  assert.equal(captureGate({ requested: true, hosts: new Set(), browserVersion: v, targetHost: "fx.test" }).reason, "capture-not-configured", "a scanner with no list never captures, whatever the ticket says");
  assert.equal(captureGate({ requested: true, hosts: undefined, browserVersion: v, targetHost: "fx.test" }).reason, "capture-not-configured");
  for (const real of ["example.com", "127.0.0.1", "localhost", "fx.test.example.com", "93.184.215.14", ""]) {
    assert.equal(captureGate({ requested: true, hosts, browserVersion: v, targetHost: real }).reason, "host-not-allowed", `${real} is not a fixture host`);
  }
  assert.equal(captureGate({ requested: true, hosts, browserVersion: "999.0.0.0", targetHost: "fx.test" }).reason, "chromium-version-not-validated");
  assert.equal(captureGate({ requested: true, hosts, browserVersion: "153.0.8010.13", targetHost: "fx.test" }).reason, "chromium-version-not-validated", "an exact version, not a prefix");
  assert.equal(captureGate({ requested: true, hosts, browserVersion: undefined, targetHost: "fx.test" }).reason, "chromium-version-not-validated");
});

const keys = newTicketKeys();
const pub = (await import("../src/scanner/protocol.js")).parsePublicKey(keys.pub);
const epoch = newEpoch();
const now = Date.now();
const base = { job: newJobId(), epoch, url: "https://fx.test/", exp: now + 60_000 };

test("the capture flag is inside the ticket signature: it cannot be flipped, added or dropped", () => {
  const on = JSON.parse(signTicket(keys.privateKey, { ...base, capture: true }));
  const off = JSON.parse(signTicket(keys.privateKey, { ...base, job: newJobId(), capture: false }));
  assert.equal(verifyTicket(pub, JSON.stringify(on), { epoch, now }).capture, true);
  assert.equal(verifyTicket(pub, JSON.stringify(off), { epoch, now }).capture, false);
  for (const forged of [{ ...on, capture: false }, { ...off, capture: true }]) {
    assert.throws(() => verifyTicket(pub, JSON.stringify(forged), { epoch, now }), { code: "bad_ticket" });
  }
  const { capture: _c, ...missing } = on;
  assert.throws(() => verifyTicket(pub, JSON.stringify(missing), { epoch, now }), { code: "bad_ticket" }, "a ticket without the field is refused");
  assert.throws(() => verifyTicket(pub, JSON.stringify({ ...on, capture: "yes" }), { epoch, now }), { code: "bad_ticket" });
  assert.throws(() => verifyTicket(pub, JSON.stringify({ ...on, v: 2 }), { epoch, now }), { code: "bad_ticket" }, "the old ticket version is not accepted, with or without the field");
  assert.equal(JSON.parse(signTicket(keys.privateKey, { ...base, job: newJobId() })).capture, false, "plain by default");
  assert.equal(JSON.parse(signTicket(keys.privateKey, { ...base, job: newJobId(), capture: "true" })).capture, false, "only a real boolean true asks for capture");
});

const entry = () => ({ url: "https://fx.test/a.js", method: "GET", type: "script", status: 200, contentType: "application/javascript", size: 10, error: null, blocked: false, headers: {} });
const body = (text = "window.a=1;\n", over = {}) => ({ url: "https://fx.test/a.js", type: "Script", mime: "application/javascript", bytes: Buffer.byteLength(text), text, ...over });
const cap = (bodies, status = { state: "captured", reason: null, skipped: {} }) => ({ finalUrl: "https://fx.test/", entries: [entry()], cookies: [], bodies, bodiesStatus: status });

test("validateCapture keeps a body only when every check passes, and rebuilds it from a fixed shape", () => {
  const out = validateCapture(cap([{ ...body(), smuggled: "x", headers: { cookie: "SECRET" } }]));
  assert.deepEqual(Object.keys(out.bodies[0]).sort(), ["bytes", "mime", "text", "type", "url"]);
  assert.equal(out.bodies[0].type, "script");
  assert.equal(out.bodiesStatus.state, "captured");
  const bad = [
    body("x".repeat(CAPTURE_LIMITS.bodyBytes + 1)), // over the per-body cap
    body("has � replacement"), // lossy decode
    body("has \u0000 nul"),
    body("<!doctype html><p>markup served as script"),
    body(""), // empty
    body("abc", { bytes: 99 }), // the claimed size is not the real size
    body("abc", { type: "Image" }), // not a script or stylesheet
    body("abc", { mime: "application/json" }), // not a JavaScript or CSS type
    body("abc", { type: "Stylesheet", mime: "application/javascript" }), // type and MIME disagree
    { url: 5, type: "Script", mime: "application/javascript", text: "abc", bytes: 3 },
    null,
    "text",
  ];
  const dropped = validateCapture(cap([body("ok;"), ...bad]));
  assert.equal(dropped.bodies.length, 1, "only the valid one survives");
  assert.equal(dropped.bodiesStatus.skipped.invalid, bad.length, "and every refusal is counted");
});

test("validateCapture enforces the per-scan byte and body-count caps again, in order", () => {
  const big = (n) => body("a".repeat(n));
  const out = validateCapture(cap(Array.from({ length: 10 }, () => big(CAPTURE_LIMITS.bodyBytes))));
  assert.equal(out.bodies.length, CAPTURE_LIMITS.scanBytes / CAPTURE_LIMITS.bodyBytes, "8 x 256 KiB fills the 2 MiB per scan");
  assert.equal(out.bodies.reduce((n, b) => n + b.bytes, 0), CAPTURE_LIMITS.scanBytes);
  const many = validateCapture(cap(Array.from({ length: CAPTURE_LIMITS.bodies + 30 }, () => body("a;"))));
  assert.equal(many.bodies.length, CAPTURE_LIMITS.bodies);
  assert.equal(many.bodiesStatus.skipped.invalid, 30);
});

test("a scanner that says capture is off or disabled but sends bodies anyway gets none of them kept", () => {
  for (const state of ["off", "disabled", "unknown", undefined]) {
    const out = validateCapture(cap([body()], { state, reason: "host-not-allowed", skipped: {} }));
    assert.deepEqual(out.bodies, [], `state ${state}`);
  }
  assert.deepEqual(validateCapture({ finalUrl: "https://fx.test/", entries: [], cookies: [] }).bodies, [], "an old-shape capture has no bodies");
  assert.deepEqual(validateCapture({ finalUrl: "https://fx.test/", entries: [], cookies: [] }).bodiesStatus, { state: "off", reason: null, skipped: {}, requests: [] });
});

test("the status the scanner reports is rebuilt too: known states, plain reason words, bounded counts", () => {
  const out = validateCapture(cap([], { state: "captured", reason: "Not A Word!", skipped: { "too-large": 3, "<script>": 1, evil: -5, big: 2e9, str: "x", ok_reason: 2 }, extra: 1 }));
  assert.deepEqual(out.bodiesStatus, { state: "captured", reason: null, skipped: { "too-large": 3, ok_reason: 2 }, requests: [] });
});

test("the answer cap: maximum-escaping bodies are fitted around the entries, never the other way round", () => {
  const ctrl = "\u0001".repeat(CAPTURE_LIMITS.bodyBytes); // every byte becomes six on the wire
  const bodies = Array.from({ length: 8 }, () => body(ctrl, { url: "https://fx.test/ctrl.js" }));
  const entries = Array.from({ length: 200 }, (_, i) => ({ ...entry(), url: `https://fx.test/r${i}.js`, headers: { a: "h".repeat(2000) } }));
  const capture = { finalUrl: "https://fx.test/", entries, cookies: [], bodies, bodiesStatus: { state: "captured", reason: null, skipped: {} } };
  const naive = Buffer.byteLength(JSON.stringify({ job: "j", epoch: "e", capture }));
  assert.ok(naive > LIMITS.resultBytes, `test setup: the unfitted answer (${naive}) must exceed the cap`);
  const text = encode("j", "e", capture);
  assert.ok(Buffer.byteLength(text) <= LIMITS.resultBytes);
  const sent = JSON.parse(text).capture;
  assert.equal(sent.entries.length, 200, "every request survives");
  assert.ok(sent.entries.every((e) => e.headers.a), "and so do their headers");
  assert.ok(sent.bodies.length < 8 && sent.bodies.length >= 1, "some bodies were dropped to fit");
  assert.equal(sent.bodiesStatus.skipped["answer-cap"], 8 - sent.bodies.length, "and the drop is counted");
  const none = encode("j", "e", { ...capture, entries: Array.from({ length: 2000 }, (_, i) => ({ ...entry(), url: `https://fx.test/r${i}.js`, headers: { a: "h".repeat(4000) } })) });
  assert.ok(Buffer.byteLength(none) <= LIMITS.resultBytes, "a pathological page still fits");
});
