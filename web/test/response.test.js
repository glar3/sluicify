import test from "node:test";
import assert from "node:assert/strict";
import { MAX_MASK_CHARS, describeMasking, maskText } from "../src/response/mask.js";
import { expiresIn, formatBytes, isFixtureAddress, languageOf, offersCapture, reasonShort, reasonText, responseFor } from "../src/response/state.js";

// All values below are FAKE. Masking is best effort: these tests also pin down what it does NOT catch.

const FAKE = {
  jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlLXVzZXIifQ.c2lnbmF0dXJlLWZha2U",
  aws: "AKIAFAKEFAKEFAKE1234",
  google: ["AIza", "FakeFakeFakeFakeFakeFakeFakeFake123"].join(""),
  gh: "ghp_FAKEfakeFAKEfakeFAKEfake1234",
  slack: "xoxb-1234567890-FAKEFAKEFAKE",
  stripe: "sk_test_FAKEFAKEFAKE1234",
};

test("masking hides the shapes it knows and keeps the code around them readable", () => {
  const src = [
    `const jwt = "${FAKE.jwt}";`,
    `fetch(u, { headers: { Authorization: "Bearer abcdefghijklmnop1234" } });`,
    `const aws = "${FAKE.aws}", g = "${FAKE.google}", h = "${FAKE.gh}", s = "${FAKE.slack}", k = "${FAKE.stripe}";`,
    `var config = { apiKey: "hunter2hunter2", password: 'correct-horse-battery', note: "hello world" };`,
    `// owner: fake.person@fixture.test`,
    `const id = "${"ab".repeat(20)}";`,
  ].join("\n");
  const { text, count, kinds } = maskText(src);
  for (const secret of [FAKE.jwt, FAKE.aws, FAKE.google, FAKE.gh, FAKE.slack, FAKE.stripe, "abcdefghijklmnop1234", "hunter2hunter2", "correct-horse-battery", "fake.person@fixture.test", "ab".repeat(20)]) {
    assert.ok(!text.includes(secret), `${secret.slice(0, 12)}... is still visible`);
  }
  assert.ok(text.includes("apiKey:") && text.includes("password:"), "names stay, only values go");
  assert.ok(text.includes('note: "hello world"'), "ordinary text is untouched");
  assert.ok(text.includes("const jwt = ") && text.includes("fetch(u, {"), "the surrounding code is intact");
  assert.equal(text.split("\n").length, src.split("\n").length, "same number of lines");
  assert.ok(count >= 10);
  assert.ok(kinds.JWT === 1 && kinds["email address"] === 1);
  assert.match(describeMasking({ count, kinds }), /values hidden: .*JWT 1/);
});

test("a private key block is hidden but keeps its line count, so line numbers and search stay aligned", () => {
  const block = "-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBAKfake\nfakefakefakefake\n-----END RSA PRIVATE KEY-----";
  const { text } = maskText(`a\n${block}\nz`);
  assert.ok(!text.includes("MIIBOg"));
  assert.equal(text.split("\n").length, 6);
  assert.ok(text.startsWith("a\n[masked: private key]") && text.endsWith("\nz"));
});

test("what masking does NOT catch is stated, and pinned by tests (best effort, never a guarantee)", () => {
  const misses = {
    "a split string": `var k = "AK" + "IAFAKEFAKEFAKE1234";`,
    "an encoded secret": `var b = "${Buffer.from(FAKE.aws).toString("base64")}";`,
    "an escaped secret": `var u = "\\u0041KIAFAKEFAKEFAKE1234";`,
    "a short password": `var o = { password: "hunter2" };`,
    "an unknown name": `var cfg = { zeta: "Zx9-fake-value-12345" };`,
    "a value built from parts": `const t = prefix + "-" + "FAKESECRET12345";`,
    "a percent-encoded token": `var q = "token%3DFAKESECRET12345";`,
  };
  for (const [what, src] of Object.entries(misses)) {
    const { text, count } = maskText(src);
    assert.equal(count, 0, `${what} is not recognised`);
    assert.equal(text, src, `${what} passes through unchanged`);
  }
});

test("masking can hide harmless text too (a hash that looks like a secret): over-masking is the safe direction", () => {
  const { text } = maskText(`integrity = "${"0123456789abcdef".repeat(4)}"`);
  assert.ok(text.includes("[masked: long hex string]"));
});

test("masking is bounded: hostile inputs are fast, and an over-long text is never returned unmasked", () => {
  const hostile = [
    "-----BEGIN PRIVATE KEY-----".repeat(20_000), // many starts, no end
    "a".repeat(250_000),
    "token=".repeat(60_000),
    `token = "${"x".repeat(250_000)}`, // an unterminated value
    "eyJ".repeat(80_000) + ".",
    "Bearer ".repeat(60_000),
    ("a".repeat(31) + " ").repeat(8_000), // near-hex runs
    "@".repeat(200_000),
    "a@b.".repeat(60_000),
    "\n".repeat(200_000),
  ];
  for (const s of hostile) {
    const t0 = performance.now();
    maskText(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 1500, `took ${Math.round(ms)} ms on a ${s.length}-character hostile input`);
  }
  const tail = "SECRET-AT-THE-END-" + FAKE.aws;
  const long = "a ".repeat(MAX_MASK_CHARS / 2) + tail;
  const { text, omitted } = maskText(long);
  assert.ok(omitted > 0 && !text.includes(FAKE.aws), "the part that was not masked is not shown at all");
  assert.match(text, /more characters not shown/);
});

// ---- what the tab says ----
const report = (over = {}) => ({ requested: true, state: "captured", reason: null, saved: 1, bytes: 10, expiresAt: 1, skipped: {}, requests: [], items: [], ...over });
const entry = (url, type = "script") => ({ url, type });

test("each request resolves to exactly one plain state", () => {
  const items = [{ seq: 0, url: "https://fx.test/app.js", type: "script", mime: "application/javascript", bytes: 10 }];
  const requests = [{ url: "https://fx.test/c.js", reason: "set-cookie" }];
  const r = report({ items, requests });
  assert.equal(responseFor(entry("https://fx.test/app.js"), null).kind, "loading");
  assert.equal(responseFor(entry("https://fx.test/app.js"), r).kind, "captured");
  assert.equal(responseFor(entry("https://fx.test/app.js"), r).item.seq, 0);
  const sk = responseFor(entry("https://fx.test/c.js"), r);
  assert.deepEqual([sk.kind, sk.reason], ["skipped", "set-cookie"]);
  assert.match(sk.text, /set a cookie/);
  assert.equal(responseFor(entry("https://fx.test/other.js"), r).kind, "not-observed");
  assert.equal(responseFor(entry("https://fx.test/pic.png", "image"), r).kind, "not-eligible");
  assert.equal(responseFor(entry("https://fx.test/app.js"), report({ requested: false, state: "none" })).kind, "not-requested");
  for (const [state, reason] of [["disabled", "chromium-version-not-validated"], ["unavailable", "key-unavailable"], ["expired", null], ["deleted", null]]) {
    assert.equal(responseFor(entry("https://fx.test/pic.png", "image"), report({ state, reason })).kind, state, `${state} applies to every request`);
  }
});

test("the wording never claims wire-byte identity or a re-fetch, and every reason has a sentence", () => {
  const all = ["expired", "deleted", "disabled", "unavailable", "none"].map((state) => responseFor(entry("https://fx.test/a.js"), report({ state, requested: state !== "none" })).text).join(" ");
  assert.ok(!/original (file|bytes)|exactly what the server sent|fetched again\b(?! )/.test(all.replace("nothing was fetched again", "")), all);
  for (const reason of ["set-cookie", "too-large", "quota", "key-unavailable", "chromium-version-not-validated", "html-like-content", "not-valid-utf8-or-lossy-decode"]) {
    assert.notEqual(reasonText(reason), "It was not kept.", reason);
  }
  assert.equal(reasonText("something-new"), "It was not kept.", "an unknown reason still says something true");
});

test("small helpers", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KiB");
  assert.equal(formatBytes(3 * 1024 * 1024), "3.00 MiB");
  assert.equal(expiresIn(1_000_000 + 40 * 60000, 1_000_000), "in 40 minutes");
  assert.equal(expiresIn(1_000_000 + 23 * 3600000, 1_000_000), "in 23 hours");
  assert.equal(expiresIn(5, 10), "expired");
  assert.equal(languageOf({ type: "stylesheet" }), "css");
  assert.equal(languageOf({ type: "script", mime: "text/javascript" }), "javascript");
  assert.ok(isFixtureAddress(["fx.test"], "https://FX.test/page"));
  assert.ok(!isFixtureAddress(["fx.test"], "https://example.com/") && !isFixtureAddress(["fx.test"], "") && !isFixtureAddress(["fx.test"], "nonsense"));
});

test("a value that was already masked by a more specific rule is not relabelled as a generic secret", () => {
  const { text, kinds } = maskText(`const token = "${FAKE.jwt}";\nconst password = "correct-horse-battery";`);
  assert.ok(text.includes('const token = "[masked: JWT]"'), text);
  assert.ok(text.includes('const password = "[masked: secret value]"'), text);
  assert.deepEqual(kinds, { JWT: 1, "secret value": 1 });
});

// ---- real mode (built, off everywhere): the offer and the wording ----
test("real mode offers the opt-in for ordinary public addresses only; synthetic mode still only for its fixtures", () => {
  const real = { mode: "real", hosts: [] };
  for (const u of ["https://example.org/", "http://example.org/page", "https://example.org:443/x", "https://[2606:2800:220:1:248:1893:25c8:1946]/"]) assert.ok(offersCapture(real, u), u);
  for (const u of ["", "nonsense", "ftp://example.org/", "https://example.org:8080/", "http://localhost/", "http://app.localhost/", "http://intranet/", "https://u:p@example.org/"]) {
    assert.ok(!offersCapture(real, u), u);
  }
  const synthetic = { mode: "synthetic", hosts: ["fx.test"] };
  assert.ok(offersCapture(synthetic, "https://fx.test/page") && !offersCapture(synthetic, "https://example.org/"), "synthetic mode never offers it for a real site");
  assert.ok(!offersCapture(null, "https://example.org/"), "nothing is offered while the server announces nothing");
});

test("real mode words its reasons without test fixtures, and synthetic wording is unchanged", () => {
  assert.match(reasonText("host-not-allowed"), /test fixtures/);
  assert.match(reasonText("host-not-allowed", "real"), /ordinary public web addresses/);
  assert.doesNotMatch(reasonText("final-host-not-allowed", "real"), /fixture/);
  assert.equal(reasonShort("host-not-allowed", "real"), "not a public address");
  assert.equal(reasonText("set-cookie", "real"), reasonText("set-cookie"), "every other reason reads the same in both modes");
  const notRequested = responseFor(entry("https://example.org/a.js"), report({ requested: false, state: "none" }), "real");
  assert.equal(notRequested.kind, "not-requested");
  assert.doesNotMatch(notRequested.text, /fixture/);
  assert.doesNotMatch(responseFor(entry("https://example.org/p.png", "image"), report(), "real").text, /test build/);
  const sk = responseFor(entry("https://example.org/x.js"), report({ requests: [{ url: "https://example.org/x.js", reason: "host-not-allowed" }] }), "real");
  assert.deepEqual([sk.kind, sk.reason], ["skipped", "host-not-allowed"]);
  assert.match(sk.text, /public web addresses/);
});

test("an over-long address says it was not kept, matched by the shortened address the scanner reported", () => {
  const long = `https://cdn.example.com/lib.js?q=${"a".repeat(2100)}`;
  const r = report({ requests: [{ url: long.slice(0, 2048), reason: "url-too-long" }] });
  const v = responseFor(entry(long), r);
  assert.deepEqual([v.kind, v.reason], ["skipped", "url-too-long"]);
  assert.match(v.text, /longer than 2048 characters/);
  assert.equal(responseFor(entry(long), r, "real").kind, "skipped", "the same in real mode");
  assert.equal(responseFor(entry(`https://cdn.example.com/other.js?q=${"a".repeat(2100)}`), r).kind, "not-observed", "only the address that starts with it");
  assert.equal(responseFor(entry(long), report({ requests: [{ url: long.slice(0, 2048), reason: "set-cookie" }] })).kind, "not-observed", "a prefix match only for this reason");
});
