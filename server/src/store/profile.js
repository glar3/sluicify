import { tx } from "../db/db.js";
import { intend, settle } from "../ledger.js";

const DAY = 24 * 60 * 60 * 1000;
export const RECOVERY_DAYS = 7;
export const RECENT_SIGN_IN_MS = 10 * 60 * 1000;

const bad = (message) => Object.assign(new Error(message), { status: 400 });

// ---- Display names ----------------------------------------------------------
// Chosen by the person, shown on the site and (only if they choose) on a
// share. Strict, because a share page on our domain saying "Shared by Google
// Security" would help phishing.

const RESERVED = ["sluicify", "admin", "support", "official", "staff", "security", "moderator", "google", "github"];

export function cleanName(raw) {
  if (raw === null || raw === "") return null; // clearing it is fine
  if (typeof raw !== "string") throw bad("Name must be text");
  const name = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  const length = [...name].length;
  if (length < 2 || length > 40) throw bad("Names are 2 to 40 characters");
  // Letters, marks, digits, spaces and . ' _ - only: no @, slashes, emoji or
  // invisible characters.
  if (!/^[\p{L}\p{M}\p{N} .'_-]+$/u.test(name)) throw bad("Use letters, numbers, spaces and . ' _ - only");
  if (/\.\p{L}{2,}/u.test(name)) throw bad("Names can't look like web addresses");
  const squashed = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (RESERVED.some((word) => squashed.includes(word))) throw bad("That name is reserved");
  return name;
}

export function setDisplayName(db, userId, raw) {
  const name = cleanName(raw);
  db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(name, userId);
  return name;
}

// ---- Preferences ------------------------------------------------------------

const oneOf = (...values) => (v) => values.includes(v);
const PREFS = {
  narrator: { ok: (v) => typeof v === "boolean", default: true },
  narratorVolume: { ok: (v) => typeof v === "number" && v >= 0 && v <= 1, default: 0.8 },
  narratorSpeed: { ok: oneOf(0.9, 1, 1.1), default: 1 },
  reduceMotion: { ok: oneOf("system", "on", "off"), default: "system" },
  density: { ok: oneOf("comfortable", "compact"), default: "comfortable" },
  defaultTab: { ok: oneOf("verdict", "requests", "media", "cookies"), default: "verdict" },
  requestsView: { ok: oneOf("list", "grid"), default: "list" },
  shortcuts: { ok: (v) => typeof v === "boolean", default: true },
  shareScreenshot: { ok: (v) => typeof v === "boolean", default: true },
  shareShowName: { ok: (v) => typeof v === "boolean", default: false },
};
export const PREF_DEFAULTS = Object.fromEntries(Object.entries(PREFS).map(([k, p]) => [k, p.default]));

export function readPrefs(db, userId) {
  const { prefs } = db.prepare("SELECT prefs FROM users WHERE id = ?").get(userId);
  const stored = JSON.parse(prefs);
  // Ignore anything stored that's no longer valid, rather than failing.
  return Object.fromEntries(Object.entries(PREFS).map(([k, p]) => [k, k in stored && p.ok(stored[k]) ? stored[k] : p.default]));
}

export function updatePrefs(db, userId, patch) {
  const entries = Object.entries(patch ?? {});
  if (!entries.length) throw bad("Nothing to change");
  for (const [k, v] of entries) {
    if (!PREFS[k]) throw bad(`Unknown preference: ${k}`);
    if (!PREFS[k].ok(v)) throw bad(`Invalid value for ${k}`);
  }
  const next = { ...readPrefs(db, userId), ...Object.fromEntries(entries) };
  db.prepare("UPDATE users SET prefs = ? WHERE id = ?").run(JSON.stringify(next), userId);
  return next;
}

// ---- Onboarding ---------------------------------------------------------------

const FOUND = ["friend", "search", "social", "news", "other", "none"];
const PURPOSE = ["check", "debug", "research", "media", "curious", "other"];
const shortText = (v, field) => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || [...v].length > 100 || /[\p{Cc}\p{Cf}]/u.test(v)) throw bad(`${field}: up to 100 characters`);
  return v.trim();
};

export function readOnboarding(db, userId) {
  const user = db.prepare("SELECT onboarded_at FROM users WHERE id = ?").get(userId);
  const row = db.prepare("SELECT * FROM onboarding WHERE user_id = ?").get(userId);
  return {
    needed: !user.onboarded_at,
    foundVia: row?.found_via ?? null,
    foundOther: row?.found_other ?? null,
    purpose: row?.purpose ?? null,
    purposeOther: row?.purpose_other ?? null,
    completedAt: row?.completed_at ?? null,
    skippedAt: row?.skipped_at ?? null,
    tour: JSON.parse(row?.tour_state ?? "{}"),
  };
}

// Partial and repeatable, so the welcome can save each screen and resume.
export function saveOnboarding(db, userId, body, now) {
  const b = body ?? {};
  if (b.foundVia !== undefined && b.foundVia !== null && !FOUND.includes(b.foundVia)) throw bad("Unknown foundVia");
  if (b.purpose !== undefined && b.purpose !== null && !PURPOSE.includes(b.purpose)) throw bad("Unknown purpose");
  if (b.done !== undefined && !["completed", "skipped"].includes(b.done)) throw bad('done is "completed" or "skipped"');
  let tour;
  if (b.tour !== undefined) {
    const t = b.tour;
    const valid =
      t && typeof t === "object" && !Array.isArray(t) &&
      Object.keys(t).every((k) => ["chapter", "finished"].includes(k)) &&
      (t.chapter === undefined || (typeof t.chapter === "string" && /^[a-z-]{1,30}$/.test(t.chapter))) &&
      (t.finished === undefined || typeof t.finished === "boolean");
    if (!valid) throw bad("tour is { chapter?, finished? }");
    tour = JSON.stringify(t);
  }
  tx(db, () => {
    db.prepare("INSERT INTO onboarding (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING").run(userId);
    const set = (column, value) => db.prepare(`UPDATE onboarding SET ${column} = ? WHERE user_id = ?`).run(value, userId);
    if (b.foundVia !== undefined) set("found_via", b.foundVia);
    if (b.foundOther !== undefined) set("found_other", shortText(b.foundOther, "foundOther"));
    if (b.purpose !== undefined) set("purpose", b.purpose);
    if (b.purposeOther !== undefined) set("purpose_other", shortText(b.purposeOther, "purposeOther"));
    if (tour !== undefined) set("tour_state", tour);
    if (b.done) {
      set(b.done === "completed" ? "completed_at" : "skipped_at", now);
      db.prepare("UPDATE users SET onboarded_at = coalesce(onboarded_at, ?) WHERE id = ?").run(now, userId);
    }
  });
  return readOnboarding(db, userId);
}

// ---- Deletion -------------------------------------------------------------------

// The numbers the delete screen shows: what the person is about to lose.
export function deletePreview(db, userId, now) {
  const one = (sql, ...args) => db.prepare(sql).get(...args).n;
  return {
    scans: one("SELECT count(*) n FROM scans WHERE user_id = ? AND expires_at > ?", userId, now),
    liveShares: one(
      "SELECT count(*) n FROM shares WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?",
      userId,
      now,
    ),
    signIns: one("SELECT count(*) n FROM identities WHERE user_id = ?", userId),
    sessions: one("SELECT count(*) n FROM sessions WHERE user_id = ?", userId),
    recoveryDays: RECOVERY_DAYS,
    // When a recoverable deletion made right now would be purged (the server's clock, not the browser's).
    recoverUntil: now + RECOVERY_DAYS * DAY,
  };
}

// Recoverable deletion: everything stops at once (sessions end, every share
// link is turned off and its public copy wiped); the data itself is purged
// after RECOVERY_DAYS unless the person signs in again first.
export function scheduleDeletion(db, userId, now) {
  tx(db, () => {
    intend(db, "deletion_requested", userId, { purgeAt: now + RECOVERY_DAYS * DAY });
    db.prepare("UPDATE users SET deleted_at = ?, purge_at = ? WHERE id = ?").run(now, now + RECOVERY_DAYS * DAY, userId);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    db.prepare(
      "UPDATE shares SET revoked_at = coalesce(revoked_at, ?), snapshot = NULL, screenshot = NULL WHERE user_id = ?",
    ).run(now, userId);
  });
  settle(db);
}

// Signing in during the recovery window brings the account back (its share
// links stay off: they were revoked, and revoking is final).
export function restoreIfPending(db, userId) {
  if (db.prepare("SELECT 1 FROM users WHERE id = ? AND deleted_at IS NOT NULL").get(userId)) intend(db, "deletion_cancelled", userId);
  const restored = db.prepare("UPDATE users SET deleted_at = NULL, purge_at = NULL WHERE id = ? AND deleted_at IS NOT NULL").run(userId).changes > 0;
  settle(db);
  return restored;
}

// Called inside cleanup()'s transaction, which settles the ledger once it has committed.
export function purgeDeletedUsers(db, now) {
  for (const { id } of db.prepare("SELECT id FROM users WHERE purge_at IS NOT NULL AND purge_at <= ?").all(now)) intend(db, "user_purged", id);
  return db.prepare("DELETE FROM users WHERE purge_at IS NOT NULL AND purge_at <= ?").run(now).changes;
}
