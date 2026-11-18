import { tx } from "../db/db.js";
import { intend, settle } from "../ledger.js";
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

export function createShare(db, userId, { scanId, hours, snapshot, screenshot, name = null }, now) {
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
      "INSERT INTO shares (id, scan_id, user_id, created_at, expires_at, snapshot, screenshot, name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(id, scanId, userId, now, expiresAt, JSON.stringify({ ...snapshot, expiresAt }), screenshot ?? null, name);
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
      `SELECT h.id, h.scan_id, h.created_at, h.expires_at, h.revoked_at, h.snapshot IS NOT NULL AS has_data,
              h.screenshot IS NOT NULL AS has_screenshot, json_extract(h.snapshot, '$.sharedBy') AS shared_by,
              h.name AS link_name, c.url, c.name, c.group_id, c.expires_at AS scan_expires_at, c.screenshot IS NOT NULL AS scan_has_screenshot
       FROM shares h JOIN scans c ON c.id = h.scan_id
       WHERE h.user_id = ? AND c.expires_at > ? ORDER BY h.created_at DESC`,
    )
    .all(userId, now)
    .map((s) => ({ ...s, status: statusOf(s, now) }));
}

// The owner's private label for a link. Allowed on any of their links, ended or not: it is only
// organisation, so it never touches the address, expiry, visibility or the public copy.
export const renameShare = (db, userId, id, name) =>
  db.prepare("UPDATE shares SET name = ? WHERE id = ? AND user_id = ?").run(name, id, userId).changes > 0;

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

// Change one live link's settings in place: its address stays the same, and so does everything
// else (the account's defaults, the scan, its retention). Each field is optional.
//   hours: a new lifetime counted from now, never past the scan's own deletion date.
//   screenshot / showName: what the public copy includes, rebuilt from the saved scan.
// A link that is revoked, expired or whose copy is gone can't be edited (make a new one).
export function updateShare(db, userId, id, { hours, screenshot, showName }, displayName, now) {
  return tx(db, () => {
    const s = db
      .prepare(
        `SELECT h.*, c.expires_at AS scan_expires_at, c.screenshot AS scan_screenshot
         FROM shares h JOIN scans c ON c.id = h.scan_id WHERE h.id = ? AND h.user_id = ?`,
      )
      .get(id, userId);
    if (!s) return { refused: "missing" };
    if (s.revoked_at || s.expires_at <= now || s.scan_expires_at <= now || !s.snapshot) return { refused: "inactive" };
    const current = JSON.parse(s.snapshot);
    const { expiresAt, clamped } = hours === undefined ? { expiresAt: s.expires_at, clamped: false } : shareExpiry(s.scan_expires_at, hours, now);
    // The name is frozen into the link; keeping it on keeps the one already there.
    const sharedBy = showName === undefined ? current.sharedBy : showName ? (current.sharedBy ?? displayName ?? null) : null;
    const shot = screenshot === undefined ? s.screenshot : screenshot ? s.scan_screenshot : null;
    db.prepare("UPDATE shares SET expires_at = ?, snapshot = ?, screenshot = ? WHERE id = ? AND user_id = ?").run(
      expiresAt,
      JSON.stringify({ ...current, sharedBy, expiresAt }),
      shot,
      id,
      userId,
    );
    return { id, expiresAt, clamped, showName: Boolean(sharedBy), screenshot: Boolean(shot) };
  });
}

// Revoking wipes the public copy now; a tombstone stays so the link says
// "revoked" instead of "not found".
export function revokeShare(db, userId, id, now) {
  intend(db, "share_revoked", id);
  const done = db
    .prepare("UPDATE shares SET revoked_at = ?, snapshot = NULL, screenshot = NULL WHERE id = ? AND user_id = ? AND revoked_at IS NULL")
    .run(now, id, userId).changes > 0;
  settle(db);
  return done;
}

// Deleting a link removes it for good, which is a revocation too: an older backup must not bring it back.
export function deleteShare(db, userId, id) {
  intend(db, "share_revoked", id);
  const done = db.prepare("DELETE FROM shares WHERE id = ? AND user_id = ?").run(id, userId).changes > 0;
  settle(db);
  return done;
}
