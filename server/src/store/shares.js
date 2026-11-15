import { tx } from "../db/db.js";
import { newId } from "./scans.js";

const HOUR = 60 * 60 * 1000;
export const MAX_LIVE_SHARES = 50;

const statusOf = (s, now) => (s.revoked_at ? "revoked" : s.expires_at <= now || !s.has_data ? "expired" : "active");

// A share can never outlive its scan: the expiry is clamped to the scan's
// own deletion date, and the scan's retention is never extended for it.
export function shareExpiry(scanExpiresAt, hours, now) {
  const requested = now + hours * HOUR;
  return { expiresAt: Math.min(requested, scanExpiresAt), clamped: scanExpiresAt < requested };
}

export function createShare(db, userId, { scanId, hours, snapshot, screenshot }, now) {
  return tx(db, () => {
    const scan = db.prepare("SELECT expires_at FROM scans WHERE id = ? AND user_id = ? AND expires_at > ?").get(scanId, userId, now);
    if (!scan) return { refused: "missing" };
    const { n } = db
      .prepare("SELECT count(*) n FROM shares WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?")
      .get(userId, now);
    if (n >= MAX_LIVE_SHARES) return { refused: "full" };
    const { expiresAt, clamped } = shareExpiry(scan.expires_at, hours, now);
    const id = newId();
    db.prepare(
      "INSERT INTO shares (id, scan_id, user_id, created_at, expires_at, snapshot, screenshot) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(id, scanId, userId, now, expiresAt, JSON.stringify({ ...snapshot, expiresAt }), screenshot ?? null);
    return { id, expiresAt, clamped };
  });
}

// What a viewer gets. Expired, revoked or deleted links fail here, at once,
// whether or not cleanup has run.
export function viewShare(db, id, now) {
  const s = db
    .prepare(
      `SELECT h.*, h.snapshot IS NOT NULL AS has_data, c.expires_at AS scan_expires_at
       FROM shares h JOIN scans c ON c.id = h.scan_id WHERE h.id = ?`,
    )
    .get(id);
  if (!s) return { status: "missing" };
  const status = s.scan_expires_at <= now ? "expired" : statusOf(s, now);
  if (status !== "active") return { status };
  return { status, snapshot: JSON.parse(s.snapshot), screenshot: s.screenshot, expiresAt: s.expires_at };
}

export function listShares(db, userId, now) {
  return db
    .prepare(
      `SELECT h.id, h.scan_id, h.created_at, h.expires_at, h.revoked_at, h.snapshot IS NOT NULL AS has_data, c.url
       FROM shares h JOIN scans c ON c.id = h.scan_id
       WHERE h.user_id = ? AND c.expires_at > ? ORDER BY h.created_at DESC`,
    )
    .all(userId, now)
    .map((s) => ({ ...s, status: statusOf(s, now) }));
}

// Only ever earlier, only for a live share. A longer link is a new share.
export function shortenShare(db, userId, id, expiresAt, now) {
  return (
    db
      .prepare(
        `UPDATE shares SET expires_at = ?
         WHERE id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > ? AND ? < expires_at AND ? > ?`,
      )
      .run(expiresAt, id, userId, now, expiresAt, expiresAt, now).changes > 0
  );
}

// Revoking wipes the public copy now; a tombstone stays so the link says
// "revoked" instead of "not found".
export const revokeShare = (db, userId, id, now) =>
  db
    .prepare("UPDATE shares SET revoked_at = ?, snapshot = NULL, screenshot = NULL WHERE id = ? AND user_id = ? AND revoked_at IS NULL")
    .run(now, id, userId).changes > 0;

export const deleteShare = (db, userId, id) =>
  db.prepare("DELETE FROM shares WHERE id = ? AND user_id = ?").run(id, userId).changes > 0;
