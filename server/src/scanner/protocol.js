import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { CAPTURE_LIMITS } from "./captureBoundary.js";

// The one narrow channel between the app (accounts, database) and the scanner (Chromium).
//
//   app ── GET /health ──────────────▶ scanner          which scanner instance (epoch) is this?
//   app ── POST /scan { ticket } ────▶ scanner          over a Unix socket on a volume only these two share
//   app ◀── { job, epoch, capture } ── scanner          the answer to that same request, nothing else
//
// There is no callback into the app and no general proxy endpoint.
//
// Authority to scan flows one way. The app holds an Ed25519 PRIVATE key that exists only in its own
// memory; the scanner is given the PUBLIC key. A ticket names one job (a random id), one scanner
// epoch, one URL and an expiry, and carries the app's signature over all of them. So the scanner can
// check a ticket but can never make one, and neither can Chromium, even a compromised one running as
// the scanner's own user: there is nothing here for it to read that lets it mint authority.
//
// The epoch is a random value the scanner makes up at every start. The app reads it from /health and
// signs it into each ticket, so a ticket only works on the scanner instance it was written for: after
// a restart every earlier ticket, used or not, fails on the epoch before anything else is looked at.
// The epoch itself is not authenticated and does not need to be: a scanner that announced a wrong one
// would only be refusing its own tickets.
//
// Answers are NOT signed. The signer would be the scanner, which is exactly the party a signature
// would have to protect against, so it would prove nothing. What the app relies on instead is where the
// answer comes from (the one Unix socket only these two containers mount), that it is the answer to the
// request it just made, that it names the job and epoch asked for, and that everything in it is treated
// as untrusted: counted while it arrives, rebuilt from a schema, clipped, then redacted. None of that
// makes what a compromised scanner reports TRUE. It limits what the report can do to the app.

export const LIMITS = {
  ticketBytes: 4096, // the request body: one URL plus a signature
  ticketMaxAheadMs: 120_000, // a ticket can't be dated further ahead than this
  resultBytes: 8 * 1024 * 1024, // the whole answer, counted as it arrives
  errorBytes: 4096,
  healthBytes: 1024,
  entries: 10_000,
  url: 8192,
  headers: 100,
  headerName: 128,
  headerValue: 4096,
  cookies: 500,
  videos: 4,
  screenshotChars: 280_000, // a 200 KB JPEG as base64
  thumbChars: 57_344, // what the scanner itself accepts for a thumbnail (40 KB as base64, plus 40% slack)
  bodies: CAPTURE_LIMITS.bodies, // response-text bodies (fixture-only test facility)
  bodyBytes: CAPTURE_LIMITS.bodyBytes,
  bodiesBytes: CAPTURE_LIMITS.scanBytes,
  bodyUrl: CAPTURE_LIMITS.urlChars,
  statusReasons: 40,
};

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const ID = /^[A-Za-z0-9_-]{22}$/;
export const newJobId = () => randomBytes(16).toString("base64url");
export const newEpoch = newJobId;
export const isId = (v) => typeof v === "string" && ID.test(v);

// ---- Keys ----------------------------------------------------------------------------------------

// A fresh pair for this app run. The private half stays a KeyObject in memory and is never written
// anywhere; `pub` is the text the scanner is given.
export function newTicketKeys() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { privateKey, pub: publicKey.export({ type: "spki", format: "der" }).toString("base64url") };
}

// The scanner's side: read the text back into a key it can only verify with. Null if it is not one.
export function parsePublicKey(text) {
  try {
    const key = createPublicKey({ key: Buffer.from(String(text).trim(), "base64url"), format: "der", type: "spki" });
    return key.asymmetricKeyType === "ed25519" ? key : null;
  } catch {
    return null;
  }
}

// For tests that need to hold a private key as bytes (the app never does).
export const privateKeyFromPem = (pem) => createPrivateKey(pem);

// ---- Tickets (app signs, scanner verifies) -----------------------------------------------------

// v3: the capture flag is inside the signature, so nothing between the app and the scanner can turn response-text
// capture on (or off) for a ticket. A v2 ticket is not accepted at all.
const ticketText = ({ job, epoch, url, exp, capture }) => Buffer.from(["sluicify-ticket-v3", job, epoch, exp, capture ? "capture" : "plain", url].join("\n"));

export function signTicket(privateKey, { job, epoch, url, exp, capture = false }) {
  capture = capture === true;
  return JSON.stringify({ v: 3, job, epoch, url, exp, capture, sig: b64(sign(null, ticketText({ job, epoch, url, exp, capture }), privateKey)) });
}

const refuse = (code) => Object.assign(new Error(code), { code });

// Returns { job, epoch, url, exp } or throws an Error with .code:
//   "bad_ticket"   not a ticket we could have been sent: malformed, or the signature does not check
//   "stale_epoch"  properly signed, but for another scanner instance (this one has restarted since)
//   "expired"      properly signed for this instance, but past its time or dated too far ahead
// The signature is checked first, so only the app's own tickets reach the epoch and time checks.
export function verifyTicket(publicKey, body, { epoch, now = Date.now() }) {
  let t;
  try {
    t = JSON.parse(body);
  } catch {
    throw refuse("bad_ticket");
  }
  if (!t || t.v !== 3 || typeof t.capture !== "boolean" || !isId(t.job) || !isId(t.epoch) || typeof t.url !== "string" || t.url.length > 2048 || !Number.isInteger(t.exp) || typeof t.sig !== "string") {
    throw refuse("bad_ticket");
  }
  let ok = false;
  try {
    ok = verify(null, ticketText(t), publicKey, Buffer.from(t.sig, "base64url"));
  } catch {
    ok = false;
  }
  if (!ok) throw refuse("bad_ticket");
  if (t.epoch !== epoch) throw refuse("stale_epoch");
  if (t.exp <= now || t.exp > now + LIMITS.ticketMaxAheadMs) throw refuse("expired");
  return { job: t.job, epoch: t.epoch, url: t.url, exp: t.exp, capture: t.capture };
}

// A job id is accepted once. Remembered until its ticket would have expired. The check and the
// remembering are one synchronous step, so two identical tickets arriving together cannot both win.
// It never forgets an entry that could still be replayed to make room: when it is full of unexpired
// ones it says "full" and the caller refuses the job (fail closed), rather than evicting.
// Returns "new", "replay" or "full".
export function createSeenJobs(max = 2048) {
  const seen = new Map(); // job -> exp
  return {
    firstUse(job, exp, now = Date.now()) {
      for (const [id, until] of seen) if (until <= now) seen.delete(id);
      if (seen.has(job)) return "replay";
      if (seen.size >= max) return "full";
      seen.set(job, exp);
      return "new";
    },
    get size() {
      return seen.size;
    },
  };
}

// ---- Schema ------------------------------------------------------------------------------------

const JPEG_URL = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
const clip = (v, max) => (typeof v === "string" ? v.slice(0, max) : null);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bad = (what) => Object.assign(new Error(`invalid scan result: ${what}`), { code: "bad_result" });
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function jpegUrl(v, maxChars) {
  if (v == null) return null;
  if (typeof v !== "string" || v.length > maxChars || !JPEG_URL.test(v)) return null;
  const head = Buffer.from(v.slice(23, 31), "base64");
  return head[0] === 0xff && head[1] === 0xd8 ? v : null;
}

function headers(v) {
  const out = {};
  if (!isObject(v)) return out;
  for (const [name, value] of Object.entries(v).slice(0, LIMITS.headers)) {
    if (typeof value === "string") out[name.slice(0, LIMITS.headerName)] = value.slice(0, LIMITS.headerValue);
  }
  return out;
}

// Rebuilds the capture from scratch with only the fields the app uses, every one typed and bounded.
// Unknown fields are dropped, so the scanner cannot smuggle extra data into the app. Cookie values
// are never part of it (the app only needs a cookie's name, domain, path, lifetime and flags).
export function validateCapture(raw) {
  if (!isObject(raw)) throw bad("not an object");
  if (!Array.isArray(raw.entries)) throw bad("entries");
  if (!Array.isArray(raw.cookies ?? [])) throw bad("cookies");
  if (typeof raw.finalUrl !== "string") throw bad("finalUrl");

  const entries = [];
  for (const e of raw.entries.slice(0, LIMITS.entries)) {
    if (!isObject(e) || typeof e.url !== "string") throw bad("entry");
    const status = Number.isInteger(e.status) && e.status >= 0 && e.status <= 999 ? e.status : null;
    entries.push({
      url: e.url.slice(0, LIMITS.url),
      method: clip(e.method, 16) ?? "GET",
      type: clip(e.type, 32) ?? "other",
      status,
      contentType: clip(e.contentType, 256),
      size: num(e.size) !== null && e.size >= 0 ? e.size : null,
      error: clip(e.error, 256),
      blocked: e.blocked === true,
      headers: headers(e.headers),
    });
  }

  const cookies = [];
  for (const c of (raw.cookies ?? []).slice(0, LIMITS.cookies)) {
    if (!isObject(c) || typeof c.name !== "string") throw bad("cookie");
    cookies.push({
      name: c.name.slice(0, 256),
      domain: clip(c.domain, 256) ?? "",
      path: clip(c.path, 1024) ?? "/",
      expires: num(c.expires) ?? -1,
      httpOnly: c.httpOnly === true,
      secure: c.secure === true,
      sameSite: clip(c.sameSite, 16),
    });
  }

  const videos = [];
  for (const v of (Array.isArray(raw.videos) ? raw.videos : []).slice(0, LIMITS.videos)) {
    const thumb = isObject(v) ? jpegUrl(v.thumb, LIMITS.thumbChars) : null;
    if (thumb && typeof v.src === "string") videos.push({ src: v.src.slice(0, 2000), thumb });
  }

  const { bodies, bodiesStatus } = captureBodies(raw);
  return { entries, finalUrl: raw.finalUrl.slice(0, LIMITS.url), screenshot: jpegUrl(raw.screenshot, LIMITS.screenshotChars), cookies, videos, bodies, bodiesStatus };
}

// ---- Response-text bodies (fixture-only test facility; see captureBoundary.js) -----------------------------------
// The scanner is not trusted to have applied its own limits: every one is checked again here, and a body that
// fails any check is dropped (and counted) rather than failing the whole scan. Rebuilt from scratch: only the
// fields below survive. The app still decides, on its own, whether it may keep any of this (the host list, the
// account's opt-in, the key, the quotas).
const JS_MIMES = new Set(["application/javascript", "text/javascript", "application/x-javascript", "application/ecmascript", "text/ecmascript"]);
const REASON = /^[a-z0-9:_-]{1,48}$/;
const STATES = new Set(["off", "disabled", "captured"]);

function captureBodies(raw) {
  const list = Array.isArray(raw.bodies) ? raw.bodies : [];
  const bodies = [];
  let total = 0;
  let invalid = 0;
  for (const b of list.slice(0, LIMITS.bodies)) {
    let ok = isObject(b) && typeof b.url === "string" && typeof b.text === "string" && typeof b.mime === "string";
    const mime = ok ? b.mime.toLowerCase() : "";
    ok = ok && ((b.type === "Script" && JS_MIMES.has(mime)) || (b.type === "Stylesheet" && mime === "text/css"));
    const bytes = ok ? Buffer.byteLength(b.text, "utf8") : 0;
    ok =
      ok &&
      bytes > 0 &&
      bytes <= LIMITS.bodyBytes &&
      total + bytes <= LIMITS.bodiesBytes &&
      b.bytes === bytes &&
      !b.text.includes("�") &&
      !b.text.includes("\u0000") &&
      !/^\s*</.test(b.text);
    if (!ok) {
      invalid++;
      continue;
    }
    total += bytes;
    bodies.push({ url: b.url.slice(0, LIMITS.bodyUrl), type: b.type === "Script" ? "script" : "stylesheet", mime, bytes, text: b.text });
  }
  const s = isObject(raw.bodiesStatus) ? raw.bodiesStatus : {};
  const skipped = {};
  for (const [k, v] of Object.entries(isObject(s.skipped) ? s.skipped : {}).slice(0, LIMITS.statusReasons)) {
    if (REASON.test(k) && Number.isInteger(v) && v >= 0 && v <= 1_000_000) skipped[k] = v;
  }
  const extra = Math.max(0, list.length - LIMITS.bodies) + invalid;
  if (extra) skipped.invalid = (skipped.invalid ?? 0) + extra;
  const state = STATES.has(s.state) ? s.state : "off";
  const reason = typeof s.reason === "string" && REASON.test(s.reason) ? s.reason : null;
  // Scripts and stylesheets the scanner saw but did not keep: an address and a reason word each, bounded.
  const requests = [];
  for (const r of (Array.isArray(s.requests) ? s.requests : []).slice(0, 200)) {
    if (isObject(r) && typeof r.url === "string" && typeof r.reason === "string" && REASON.test(r.reason)) requests.push({ url: r.url.slice(0, LIMITS.bodyUrl), reason: r.reason });
  }
  // A scanner that says "off" or "disabled" but sent bodies anyway is contradicting itself: keep none.
  return { bodies: state === "captured" ? bodies : [], bodiesStatus: { state, reason, skipped, requests: state === "captured" ? requests : [] } };
}
