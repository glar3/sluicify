import { test } from "node:test";
import assert from "node:assert/strict";
import { LIMITS, createSeenJobs, newJobId, resultMac, signTicket, validateCapture, verifyResultMac, verifyTicket } from "../src/scanner/protocol.js";
import { JPEG } from "./helpers/fakeScanner.js";

const key = Buffer.alloc(32, 9);
const now = 1_700_000_000_000;
const ticket = (over = {}) => {
  const t = { job: newJobId(), url: "https://example.com/", exp: now + 60_000, ...over };
  return { ...t, text: signTicket(key, t) };
};

test("a ticket verifies once signed, and names exactly its job, URL and expiry", () => {
  const t = ticket();
  assert.deepEqual(verifyTicket(key, t.text, now), { job: t.job, url: t.url, exp: t.exp });
});

test("tickets are refused when tampered, unsigned, signed with another key, expired, or dated too far ahead", () => {
  const t = ticket();
  const body = JSON.parse(t.text);
  const code = (text, k = key) => {
    try {
      verifyTicket(k, text, now);
      return "accepted";
    } catch (e) {
      return e.code;
    }
  };
  assert.equal(code(JSON.stringify({ ...body, url: "https://example.org/" })), "bad_ticket");
  assert.equal(code(JSON.stringify({ ...body, job: newJobId() })), "bad_ticket");
  assert.equal(code(JSON.stringify({ ...body, exp: body.exp + 1 })), "bad_ticket");
  assert.equal(code(JSON.stringify({ ...body, mac: "" })), "bad_ticket");
  assert.equal(code(JSON.stringify({ ...body, mac: undefined })), "bad_ticket");
  assert.equal(code("not json"), "bad_ticket");
  assert.equal(code("null"), "bad_ticket");
  assert.equal(code(t.text, Buffer.alloc(32, 1)), "bad_ticket");
  assert.equal(code(JSON.stringify({ ...body, v: 2 })), "bad_ticket");
  assert.equal(code(ticket({ job: "short" }).text), "bad_ticket");
  assert.equal(code(ticket({ exp: now - 1 }).text), "expired");
  assert.equal(code(ticket({ exp: now + LIMITS.ticketMaxAheadMs + 1 }).text), "expired");
  assert.equal(code(t.text), "accepted");
});

test("a job id is accepted once, remembered until its ticket expires, and the memory is bounded", () => {
  const seen = createSeenJobs(3);
  assert.equal(seen.firstUse("a", now + 1000, now), true);
  assert.equal(seen.firstUse("a", now + 1000, now), false, "replay");
  assert.equal(seen.firstUse("a", now + 1000, now + 1001), true, "forgotten once it could no longer be used");
  for (const id of ["b", "c", "d", "e"]) seen.firstUse(id, now + 5000, now);
  assert.ok(seen.size <= 3, "never grows past its bound");
});

test("an answer's signature is bound to its job and its exact bytes", () => {
  const body = JSON.stringify({ job: "J".repeat(22), capture: {} });
  const mac = resultMac(key, "J".repeat(22), body);
  assert.equal(verifyResultMac(key, "J".repeat(22), body, mac), true);
  assert.equal(verifyResultMac(key, "K".repeat(22), body, mac), false, "another job");
  assert.equal(verifyResultMac(key, "J".repeat(22), `${body} `, mac), false, "changed byte");
  assert.equal(verifyResultMac(Buffer.alloc(32, 2), "J".repeat(22), body, mac), false, "another key");
  assert.equal(verifyResultMac(key, "J".repeat(22), body, undefined), false);
});

const entry = (over = {}) => ({ url: "https://a.example/x.js", method: "GET", type: "script", status: 200, contentType: "text/javascript", size: 10, error: null, blocked: false, headers: { accept: "*/*" }, ...over });

test("validateCapture rebuilds the capture with only the fields the app uses, and drops cookie values", () => {
  const out = validateCapture({
    finalUrl: "https://a.example/",
    screenshot: JPEG,
    extra: "smuggled",
    entries: [{ ...entry(), secretField: "x", headers: { accept: "a", n: 5 } }],
    cookies: [{ name: "sid", value: "SECRET-COOKIE-VALUE", domain: ".a.example", path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Lax", note: "x" }],
    videos: [{ src: "https://a.example/v.mp4", thumb: JPEG, junk: 1 }],
  });
  assert.deepEqual(Object.keys(out).sort(), ["cookies", "entries", "finalUrl", "screenshot", "videos"]);
  assert.deepEqual(Object.keys(out.entries[0]).sort(), ["blocked", "contentType", "error", "headers", "method", "size", "status", "type", "url"]);
  assert.deepEqual(out.entries[0].headers, { accept: "a" }, "non-string header values are dropped");
  assert.ok(!JSON.stringify(out).includes("SECRET-COOKIE-VALUE"), "cookie values never get through");
  assert.deepEqual(Object.keys(out.cookies[0]).sort(), ["domain", "expires", "httpOnly", "name", "path", "sameSite", "secure"]);
  assert.equal(out.videos.length, 1);
});

test("validateCapture bounds everything: counts, string lengths, header maps, thumbnails and the screenshot", () => {
  const huge = "x".repeat(100_000);
  const out = validateCapture({
    finalUrl: huge,
    screenshot: `data:image/jpeg;base64,${"A".repeat(LIMITS.screenshotChars)}`, // too long
    entries: Array.from({ length: LIMITS.entries + 50 }, () => entry({ url: huge, contentType: huge, error: huge, headers: Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`h${i}`, huge])) })),
    cookies: Array.from({ length: 900 }, (_, i) => ({ name: huge, domain: huge, path: huge, value: huge, expires: i })),
    videos: Array.from({ length: 20 }, () => ({ src: huge, thumb: JPEG })),
  });
  assert.equal(out.entries.length, LIMITS.entries);
  assert.ok(out.entries.every((e) => e.url.length <= LIMITS.url && e.contentType.length <= 256 && e.error.length <= 256));
  assert.ok(Object.keys(out.entries[0].headers).length <= LIMITS.headers);
  assert.ok(Object.values(out.entries[0].headers).every((v) => v.length <= LIMITS.headerValue));
  assert.equal(out.cookies.length, LIMITS.cookies);
  assert.ok(out.cookies.every((c) => c.name.length <= 256 && c.domain.length <= 256 && c.path.length <= 1024));
  assert.ok(out.finalUrl.length <= LIMITS.url);
  assert.equal(out.screenshot, null, "an oversized screenshot is dropped");
  assert.equal(out.videos.length, LIMITS.videos);
  assert.ok(out.videos.every((v) => v.src.length <= 2000));
});

test("validateCapture refuses the wrong shapes and drops anything that is not a real JPEG data URL", () => {
  for (const bad of [null, [], "x", { entries: "no", finalUrl: "x" }, { entries: [], finalUrl: 5 }, { entries: [null], finalUrl: "x" }, { entries: [{ url: 5 }], finalUrl: "x" }, { entries: [], cookies: "no", finalUrl: "x" }, { entries: [], cookies: [{ name: 5 }], finalUrl: "x" }]) {
    assert.throws(() => validateCapture(bad), /invalid scan result/);
  }
  const traps = ["javascript:alert(1)", "data:text/html;base64,PHNjcmlwdD4=", "data:image/jpeg;base64,not base64!", `data:image/jpeg;base64,${Buffer.from("not a jpeg at all").toString("base64")}`, 'data:image/jpeg;base64,AAAA"onerror="alert(1)'];
  for (const t of traps) {
    const out = validateCapture({ finalUrl: "x", entries: [], screenshot: t, videos: [{ src: "s", thumb: t }] });
    assert.equal(out.screenshot, null, t);
    assert.deepEqual(out.videos, [], t);
  }
  assert.equal(validateCapture({ finalUrl: "x", entries: [entry({ status: "200" })] }).entries[0].status, null, "status must be an integer");
  assert.equal(validateCapture({ finalUrl: "x", entries: [entry({ blocked: "yes" })] }).entries[0].blocked, false, "flags must be real booleans");
});
