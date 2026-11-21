import { createHash, randomBytes } from "node:crypto";
import { dbBytes, tx } from "../db/db.js";
import { intend, settle } from "../ledger.js";
import { readOnboarding, readPrefs } from "./profile.js";

const DAY = 24 * 60 * 60 * 1000;
export const MAX_SCANS = 100; // saved scans per account
const MAX_SNAPSHOT_CHARS = 3_000_000;
// Bump when scan options change (viewport, device, wait times), so results
// taken a different way are never reused for each other.
export const SCAN_OPTIONS_VERSION = "v1";

// Settings each account can change, with the bounds we document.
export const SETTINGS = {
  freshSeconds: { column: "fresh_seconds", min: 0, max: 24 * 60 * 60 },
  historyDays: { column: "history_days", min: 1, max: 90 },
  shareHours: { column: "share_hours", min: 1, max: 30 * 24 },
};

export const newId = () => randomBytes(16).toString("base64url"); // 128 bits

// Same page, same key: host case, default port and #fragment don't matter;
// the full query does. The URL itself is never stored, only this hash.
export function cacheKey(raw) {
  try {
    const url = new URL(raw);
    url.hash = "";
    return createHash("sha256").update(`${SCAN_OPTIONS_VERSION} ${url.href}`).digest();
  } catch {
    return null;
  }
}

// ---- Shaping what's saved -------------------------------------------------

const JPEG_DATA_URL = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/;

export function screenshotBytes(dataUrl) {
  const match = typeof dataUrl === "string" && JPEG_DATA_URL.exec(dataUrl);
  if (!match) return null;
  const bytes = Buffer.from(match[1], "base64");
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null; // JPEG magic
}
export const screenshotDataUrl = (bytes) => (bytes ? `data:image/jpeg;base64,${Buffer.from(bytes).toString("base64")}` : null);

// The saved copy: the already-redacted result without the screenshot,
// trimmed to a size bound. Huge pages lose headers first, then requests.
export function savedSnapshot(result) {
  const { screenshot: _screenshot, ...rest } = result;
  // Video stills are for the live result only; they are never saved.
  const groups = Object.fromEntries(Object.entries(rest.groups).map(([g, list]) => [g, list.map(({ thumb: _thumb, ...e }) => e)]));
  let snapshot = { ...rest, groups };
  let json = JSON.stringify(snapshot);
  if (json.length > MAX_SNAPSHOT_CHARS) {
    const groups = Object.fromEntries(
      Object.entries(snapshot.groups).map(([g, list]) => [g, list.map(({ headers: _h, ...e }) => e)]),
    );
    snapshot = { ...snapshot, groups, trimmed: true };
    json = JSON.stringify(snapshot);
  }
  for (let ratio = MAX_SNAPSHOT_CHARS / json.length; json.length > MAX_SNAPSHOT_CHARS; ratio *= 0.8) {
    const groups = Object.fromEntries(
      Object.entries(snapshot.groups).map(([g, list]) => [g, list.slice(0, Math.floor(list.length * ratio))]),
    );
    json = JSON.stringify({ ...snapshot, groups, trimmed: true });
  }
  return json;
}

// ---- Scans ------------------------------------------------------------------

const settingsOf = (db, userId) => db.prepare("SELECT * FROM users WHERE id = ?").get(userId);

// Save one finished scan. Returns the row, or { refused } when the account's
// history or the whole database is full (the scan is still shown, not saved).
export function saveScan(db, userId, { key, result }, now, { dbMaxMb = Infinity } = {}) {
  return tx(db, () => {
    const user = settingsOf(db, userId);
    if (!user) return { refused: "account" };
    const { n } = db.prepare("SELECT count(*) n FROM scans WHERE user_id = ? AND expires_at > ?").get(userId, now);
    if (n >= MAX_SCANS) return { refused: "full" };
    if (dbBytes(db) > dbMaxMb * 1024 * 1024) {
      console.error(JSON.stringify({ event: "storage_full", mb: Math.round(dbBytes(db) / 1048576) }));
      return { refused: "storage" };
    }
    const snapshot = savedSnapshot(result);
    const screenshot = screenshotBytes(result.screenshot);
    const row = {
      id: newId(),
      user_id: userId,
      url: result.url,
      grade: result.report?.grade ?? null,
      total: result.total,
      trackers: result.report?.counts?.trackers ?? 0,
      captured_at: now,
      expires_at: now + user.history_days * DAY,
    };
    db.prepare(
      `INSERT INTO scans (id, user_id, cache_key, url, grade, total, trackers, captured_at, expires_at, snapshot, screenshot, bytes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      row.id,
      userId,
      key,
      row.url,
      row.grade,
      row.total,
      row.trackers,
      row.captured_at,
      row.expires_at,
      snapshot,
      screenshot,
      snapshot.length + (screenshot?.length ?? 0),
    );
    return { ...row, snapshot, screenshot, fresh_seconds: user.fresh_seconds };
  });
}

// This account's newest live scan of the same page taken within its
// freshness window. Never looks at other accounts.
export function findFresh(db, userId, key, now) {
  return (
    db
      .prepare(
        `SELECT s.*, u.fresh_seconds FROM scans s JOIN users u ON u.id = s.user_id
         WHERE s.user_id = ? AND s.cache_key = ? AND s.expires_at > ? AND s.captured_at > ? - u.fresh_seconds * 1000
         ORDER BY s.captured_at DESC LIMIT 1`,
      )
      .get(userId, key, now, now) ?? null
  );
}

// Reading never changes either clock.
export function getScan(db, userId, id, now) {
  return (
    db
      .prepare(
        `SELECT s.*, u.fresh_seconds FROM scans s JOIN users u ON u.id = s.user_id
         WHERE s.id = ? AND s.user_id = ? AND s.expires_at > ?`,
      )
      .get(id, userId, now) ?? null
  );
}

export function listScans(db, userId, now) {
  return db
    .prepare(
      `SELECT s.id, s.url, s.grade, s.total, s.trackers, s.captured_at, s.expires_at, s.name, s.group_id, u.fresh_seconds,
              (SELECT count(*) FROM shares h WHERE h.scan_id = s.id AND h.revoked_at IS NULL AND h.expires_at > ?) AS shares
       FROM scans s JOIN users u ON u.id = s.user_id
       WHERE s.user_id = ? AND s.expires_at > ? ORDER BY s.captured_at DESC`,
    )
    .all(now, userId, now);
}

// Deleting a scan deletes its shares with it (foreign key cascade).
// Both are erasure decisions, so the ledger hears of them (its shares go with them: a scan's link is gone too).
export function deleteScan(db, userId, id) {
  intend(db, "scan_deleted", id);
  const done = db.prepare("DELETE FROM scans WHERE id = ? AND user_id = ?").run(id, userId).changes > 0;
  settle(db);
  return done;
}
export function clearScans(db, userId) {
  for (const { id } of db.prepare("SELECT id FROM scans WHERE user_id = ?").all(userId)) intend(db, "scan_deleted", id);
  const n = db.prepare("DELETE FROM scans WHERE user_id = ?").run(userId).changes;
  settle(db);
  return n;
}

// ---- Settings -----------------------------------------------------------------

export function readSettings(db, userId) {
  const user = settingsOf(db, userId);
  return Object.fromEntries(Object.entries(SETTINGS).map(([k, s]) => [k, user[s.column]]));
}

// New values apply to new scans and shares. Shortening history also pulls in
// existing deadlines (and their shares) in the same transaction; lengthening
// never extends anything already saved.
export function updateSettings(db, userId, patch, now) {
  const entries = Object.entries(patch ?? {});
  if (!entries.length) throw Object.assign(new Error("Nothing to change"), { status: 400 });
  for (const [k, v] of entries) {
    const s = SETTINGS[k];
    if (!s) throw Object.assign(new Error(`Unknown setting: ${k}`), { status: 400 });
    if (!Number.isInteger(v) || v < s.min || v > s.max) {
      throw Object.assign(new Error(`${k} must be a whole number from ${s.min} to ${s.max}`), { status: 400 });
    }
  }
  tx(db, () => {
    for (const [k, v] of entries) db.prepare(`UPDATE users SET ${SETTINGS[k].column} = ? WHERE id = ?`).run(v, userId);
    const { history_days } = settingsOf(db, userId);
    db.prepare("UPDATE scans SET expires_at = min(expires_at, captured_at + ?) WHERE user_id = ?").run(
      history_days * DAY,
      userId,
    );
    db.prepare(
      "UPDATE shares SET expires_at = min(expires_at, (SELECT expires_at FROM scans WHERE scans.id = shares.scan_id)) WHERE user_id = ?",
    ).run(userId);
  });
  return readSettings(db, userId, now);
}

// Everything we hold about the account, as JSON (screenshots left out).
export function exportAccount(db, userId, now) {
  const user = settingsOf(db, userId);
  return {
    exportedAt: new Date(now).toISOString(),
    account: {
      id: user.id,
      createdAt: new Date(user.created_at).toISOString(),
      displayName: user.display_name,
      settings: readSettings(db, userId),
      preferences: readPrefs(db, userId),
      welcomeAnswers: (({ needed: _n, ...answers }) => answers)(readOnboarding(db, userId)),
      signIns: db
        .prepare("SELECT provider, label, created_at FROM identities WHERE user_id = ?")
        .all(userId)
        .map((i) => ({ provider: i.provider, label: i.label, linkedAt: new Date(i.created_at).toISOString() })),
    },
    scans: db
      .prepare(
        `SELECT s.id, s.url, s.name, g.name AS group_name, s.captured_at, s.expires_at, s.snapshot
         FROM scans s LEFT JOIN scan_groups g ON g.id = s.group_id
         WHERE s.user_id = ? AND s.expires_at > ? ORDER BY s.captured_at DESC`,
      )
      .all(userId, now)
      .map((s) => ({
        id: s.id,
        url: s.url,
        name: s.name,
        group: s.group_name,
        capturedAt: new Date(s.captured_at).toISOString(),
        deletesAt: new Date(s.expires_at).toISOString(),
        result: JSON.parse(s.snapshot),
      })),
    shares: db
      .prepare("SELECT id, scan_id, name, created_at, expires_at, revoked_at FROM shares WHERE user_id = ? ORDER BY created_at DESC")
      .all(userId)
      .map((h) => ({
        id: h.id,
        scanId: h.scan_id,
        createdAt: new Date(h.created_at).toISOString(),
        expiresAt: new Date(h.expires_at).toISOString(),
        revokedAt: h.revoked_at ? new Date(h.revoked_at).toISOString() : null,
      })),
  };
}
