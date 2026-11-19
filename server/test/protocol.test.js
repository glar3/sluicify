import { test } from "node:test";
import assert from "node:assert/strict";
import { LIMITS, createSeenJobs, isId, newEpoch, newJobId, newTicketKeys, parsePublicKey, signTicket, validateCapture, verifyTicket } from "../src/scanner/protocol.js";
import { JPEG } from "./helpers/fakeScanner.js";

const keys = newTicketKeys();
const pub = parsePublicKey(keys.pub);
const epoch = newEpoch();
const now = 1_700_000_000_000;
const ticket = (over = {}, key = keys.privateKey) => {
  const t = { job: newJobId(), epoch, url: "https://example.com/", exp: now + 60_000, ...over };
  return { ...t, text: signTicket(key, t) };
};
const code = (text, k = pub, over = {}) => {
  try {
    verifyTicket(k, text, { epoch, now, ...over });
    return "accepted";
  } catch (e) {
    return e.code;
  }
};

test("a ticket verifies once signed, and names exactly its job, scanner epoch, URL and expiry", () => {
  const t = ticket();
  assert.deepEqual(verifyTicket(pub, t.text, { epoch, now }), { job: t.job, epoch, url: t.url, exp: t.exp, capture: false });
});

test("tickets are refused when tampered, unsigned, signed by another key, expired, or dated too far ahead", () => {
  const t = ticket();
  const body = JSON.parse(t.text);
  assert.equal(code(JSON.stringify({ ...body, url: "https://example.org/" })), "bad_ticket");
  assert.equal(code(JSON.stringify({ ...body, job: newJobId() })), "bad_ticket");
  assert.equal(code(JSON.stringify({ ...body, exp: body.exp + 1 })), "bad_ticket");
  assert.equal(code(JSON.stringify({ ...body, epoch: newEpoch() })), "bad_ticket", "an epoch cannot be relabelled without breaking the signature");
  assert.equal(code(JSON.stringify({ ...body, sig: "" })), "bad_ticket");
  assert.equal(code(JSON.stringify({ ...body, sig: undefined })), "bad_ticket");
  assert.equal(code("not json"), "bad_ticket");
  assert.equal(code("null"), "bad_ticket");
  assert.equal(code(JSON.stringify({ ...body, v: 1 })), "bad_ticket");
  assert.equal(code(ticket({ job: "short" }).text), "bad_ticket");
  assert.equal(code(ticket({}, newTicketKeys().privateKey).text), "bad_ticket", "signed by someone who is not the app");
  assert.equal(code(ticket({ exp: now - 1 }).text), "expired");
  assert.equal(code(ticket({ exp: now + LIMITS.ticketMaxAheadMs + 1 }).text), "expired");
  assert.equal(code(t.text), "accepted");
});

test("a ticket for another scanner instance is stale, whether or not it was ever used; only the app's own tickets get that far", () => {
  const earlier = newEpoch();
  const old = ticket({ epoch: earlier });
  assert.equal(code(old.text), "stale_epoch");
  assert.equal(code(old.text, pub, { epoch: earlier }), "accepted", "it was good for the instance it was written for");
  assert.equal(code(ticket({ epoch: earlier }, newTicketKeys().privateKey).text), "bad_ticket", "a forger learns nothing about epochs");
  assert.equal(code(ticket({ epoch: earlier, exp: now - 1 }).text), "stale_epoch", "stale wins over expired, so the app asks again rather than giving up");
});

test("the scanner's side holds nothing that can make a ticket: the public key is a different, verify-only object", () => {
  assert.equal(pub.type, "public");
  assert.equal(pub.asymmetricKeyType, "ed25519");
  assert.throws(() => signTicket(pub, { job: newJobId(), epoch, url: "https://example.com/", exp: now + 1 }), "a public key cannot sign");
  assert.equal(parsePublicKey("garbage"), null);
  assert.equal(parsePublicKey(""), null);
  assert.equal(parsePublicKey(Buffer.alloc(32, 7).toString("base64url")), null, "random bytes (the old shared-secret format) are not a key");
  assert.ok(!keys.pub.includes("PRIVATE"));
  assert.ok(isId(newEpoch()) && !isId("x"));
});

test("a job id is accepted once, remembered until its ticket expires, never evicted early, and the memory is bounded", () => {
  const seen = createSeenJobs(3);
  assert.equal(seen.firstUse("a", now + 1000, now), "new");
  assert.equal(seen.firstUse("a", now + 1000, now), "replay");
  assert.equal(seen.firstUse("a", now + 1000, now + 1001), "new", "forgotten once it could no longer be used");
  assert.equal(seen.firstUse("b", now + 5000, now), "new");
  assert.equal(seen.firstUse("c", now + 5000, now), "new");
  assert.equal(seen.size, 3);
  assert.equal(seen.firstUse("d", now + 5000, now), "full", "full of live entries: refuse the new job, do not forget an old one");
  assert.equal(seen.firstUse("b", now + 5000, now), "replay", "so nothing still valid became replayable");
  assert.equal(seen.firstUse("d", now + 9000, now + 6000), "new", "room again once those expired");
  assert.ok(seen.size <= 3);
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
  assert.deepEqual(Object.keys(out).sort(), ["bodies", "bodiesStatus", "cookies", "entries", "finalUrl", "screenshot", "videos"]);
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
