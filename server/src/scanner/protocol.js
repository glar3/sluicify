import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// The one narrow channel between the app (accounts, database) and the scanner (Chromium).
//
//   app ── POST /scan { ticket } ──▶ scanner          over a Unix socket on a volume only these two share
//   app ◀── { job, capture } + MAC ── scanner          the answer to that same request, nothing else
//
// There is no callback into the app and no general proxy endpoint. A ticket names one job (a random
// id), one URL and an expiry, and is signed with a key the scanner can only use to check tickets.
// The scanner accepts a job id once. The app accepts one completion per job it is waiting for.
// Everything the scanner sends back is treated as untrusted: counted while it arrives, checked
// against a schema, and clipped, before the app redacts it and stores anything.

export const LIMITS = {
  ticketBytes: 4096, // the request body: one URL plus a signature
  ticketMaxAheadMs: 120_000, // a ticket can't be dated further ahead than this
  resultBytes: 8 * 1024 * 1024, // the whole answer, counted as it arrives
  errorBytes: 4096,
  entries: 10_000,
  url: 8192,
  headers: 100,
  headerName: 128,
  headerValue: 4096,
  cookies: 500,
  videos: 4,
  screenshotChars: 280_000, // a 200 KB JPEG as base64
  thumbChars: 57_344, // what the scanner itself accepts for a thumbnail (40 KB as base64, plus 40% slack)
};

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const ID = /^[A-Za-z0-9_-]{22}$/;
export const newJobId = () => randomBytes(16).toString("base64url");

const mac = (key, text) => createHmac("sha256", key).update(text).digest();
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);

// ---- Tickets (app signs, scanner verifies) -----------------------------------------------------

export function signTicket(key, { job, url, exp }) {
  return JSON.stringify({ v: 1, job, url, exp, mac: b64(mac(key, `sluicify-ticket-v1\n${job}\n${exp}\n${url}`)) });
}

// Returns { job, url, exp } or throws an Error with .code: "bad_ticket" | "expired".
export function verifyTicket(key, body, now = Date.now()) {
  let t;
  try {
    t = JSON.parse(body);
  } catch {
    throw Object.assign(new Error("malformed"), { code: "bad_ticket" });
  }
  if (!t || t.v !== 1 || typeof t.job !== "string" || !ID.test(t.job) || typeof t.url !== "string" || t.url.length > 2048 || !Number.isInteger(t.exp) || typeof t.mac !== "string") {
    throw Object.assign(new Error("malformed"), { code: "bad_ticket" });
  }
  const expected = mac(key, `sluicify-ticket-v1\n${t.job}\n${t.exp}\n${t.url}`);
  let given;
  try {
    given = Buffer.from(t.mac, "base64url");
  } catch {
    throw Object.assign(new Error("malformed"), { code: "bad_ticket" });
  }
  if (!same(expected, given)) throw Object.assign(new Error("signature"), { code: "bad_ticket" });
  if (t.exp <= now || t.exp > now + LIMITS.ticketMaxAheadMs) throw Object.assign(new Error("expired"), { code: "expired" });
  return { job: t.job, url: t.url, exp: t.exp };
}

// A job id is accepted once. Remembered until its ticket would have expired, with a hard size bound
// (when full, the oldest entries go, and an expired ticket is refused anyway).
export function createSeenJobs(max = 2048) {
  const seen = new Map(); // job -> exp
  return {
    firstUse(job, exp, now = Date.now()) {
      for (const [id, until] of seen) if (until <= now) seen.delete(id);
      if (seen.has(job)) return false;
      while (seen.size >= max) seen.delete(seen.keys().next().value);
      seen.set(job, exp);
      return true;
    },
    get size() {
      return seen.size;
    },
  };
}

// ---- Results (scanner signs, app verifies) -----------------------------------------------------

export const resultMac = (key, job, body) => b64(mac(key, `sluicify-result-v1\n${job}\n${createHash("sha256").update(body).digest("hex")}`));

export function verifyResultMac(key, job, body, given) {
  if (typeof given !== "string") return false;
  return same(Buffer.from(resultMac(key, job, body), "base64url"), Buffer.from(given, "base64url"));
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

  return { entries, finalUrl: raw.finalUrl.slice(0, LIMITS.url), screenshot: jpegUrl(raw.screenshot, LIMITS.screenshotChars), cookies, videos };
}
