import { DatabaseSync } from "node:sqlite";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { tx } from "../db/db.js";
import { dayOf } from "./keyRing.js";

// The store for captured response TEXT (V1a, fixture-only test facility).
//
// Its own SQLite file in its own directory, never the main database and never in its backups: bodies are derived,
// short-lived evidence, so losing them on a restore costs nothing, and a restore can never bring one back. Each body
// is encrypted (AES-256-GCM) under the day key of the day it was written, with the scan, sequence number, owner,
// expiry and key day as authenticated data, so a row cannot be moved to another scan, owner or lifetime.
//
// What it guarantees, and what it does not:
//   - a body is READABLE only while expires_at is in the future (every read checks, whether or not a sweep has run);
//   - quotas and the global cap are checked and the insert made in ONE immediate transaction, so concurrent writers
//     (other connections or processes) cannot jointly exceed them;
//   - a deletion (scan, account, saved responses) leaves a tombstone, and an insert for a deleted scan or account is
//     refused in the same transaction, so a scan that finishes after its deletion saves nothing;
//   - deleted rows are overwritten in the file (secure_delete) and the log is truncated by the sweep. That is not an
//     erasure guarantee: filesystem snapshots, copies of the volume and SSD remapping are outside it.

export const TTL_MS = 24 * 60 * 60 * 1000;
const TOMBSTONE_KEEP_MS = 48 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export const BODY_LIMITS = {
  accountBytes: 20 * 1024 * 1024, // live (unexpired) bodies per account
  scanBytes: 2 * 1024 * 1024,
  bodiesPerScan: 50,
};

const sha256 = (text) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
// What a stored body is bound to. A copy moved to another scan, owner, sequence, lifetime or key day does not decrypt.
const aad = ({ scan_id, user_id, seq, expires_at, key_day }) => Buffer.from(["sluicify-body-v1", scan_id, user_id, seq, expires_at, key_day].join("\n"));

function encrypt(key, row, text) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad(row));
  const ct = Buffer.concat([cipher.update(Buffer.from(text, "utf8")), cipher.final(), cipher.getAuthTag()]);
  return { nonce, ct };
}

function decrypt(key, row) {
  const ct = Buffer.from(row.ct);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(row.nonce));
  decipher.setAAD(aad(row));
  decipher.setAuthTag(ct.subarray(ct.length - 16));
  return Buffer.concat([decipher.update(ct.subarray(0, ct.length - 16)), decipher.final()]).toString("utf8");
}

// blocked(scanId, userId) -> true when something outside the store (the decision ledger) says this scan's bodies must not
// be shown. It is checked on every read and list and in every sweep.
export function openBodyStore({ dir, ring, now = Date.now, limits = {}, globalBytes = 256 * 1024 * 1024, blocked = () => false }) {
  const lim = { ...BODY_LIMITS, ...limits };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, "bodies.db"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS bodies (
      id         INTEGER PRIMARY KEY,
      scan_id    TEXT NOT NULL,
      user_id    TEXT NOT NULL,
      seq        INTEGER NOT NULL,
      url        TEXT NOT NULL,
      type       TEXT NOT NULL,
      mime       TEXT NOT NULL,
      bytes      INTEGER NOT NULL,
      text_sha256 TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      key_day    TEXT NOT NULL,
      nonce      BLOB NOT NULL,
      ct         BLOB NOT NULL,
      UNIQUE (scan_id, seq)
    );
    CREATE INDEX IF NOT EXISTS bodies_user ON bodies (user_id, expires_at);
    CREATE INDEX IF NOT EXISTS bodies_expiry ON bodies (expires_at);
    CREATE TABLE IF NOT EXISTS tombstones (kind TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (kind, id));
    -- What happened to a scan that asked to keep responses: metadata only (state, counts, reasons, addresses), never any
    -- text. It lives and dies with the scan (and is in the same unbacked-up file), so the viewer can say "expired" or
    -- "skipped because ..." instead of showing nothing.
    CREATE TABLE IF NOT EXISTS captures (
      scan_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, state TEXT NOT NULL, reason TEXT, requested_at INTEGER NOT NULL,
      bodies_expires_at INTEGER, saved INTEGER NOT NULL, bytes INTEGER NOT NULL, skipped_json TEXT NOT NULL, requests_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS captures_user ON captures (user_id);
  `);

  const q = {
    deleted: db.prepare("SELECT 1 FROM tombstones WHERE (kind = 'scan' AND id = ?) OR (kind = 'user' AND id = ?) OR (kind = 'bodies' AND id = ?)"),
    accountLive: db.prepare("SELECT coalesce(sum(bytes), 0) AS n FROM bodies WHERE user_id = ? AND expires_at > ?"),
    globalLive: db.prepare("SELECT coalesce(sum(bytes), 0) AS n FROM bodies WHERE expires_at > ?"),
    scanRows: db.prepare("SELECT count(*) AS c, coalesce(sum(bytes), 0) AS n FROM bodies WHERE scan_id = ?"),
    insert: db.prepare(
      `INSERT INTO bodies (scan_id, user_id, seq, url, type, mime, bytes, text_sha256, created_at, expires_at, key_day, nonce, ct)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    list: db.prepare("SELECT seq, url, type, mime, bytes, text_sha256, created_at, expires_at, key_day FROM bodies WHERE scan_id = ? AND user_id = ? AND expires_at > ? ORDER BY seq"),
    one: db.prepare("SELECT * FROM bodies WHERE scan_id = ? AND user_id = ? AND seq = ? AND expires_at > ?"),
    dropRow: db.prepare("DELETE FROM bodies WHERE id = ?"),
    tomb: db.prepare("INSERT OR REPLACE INTO tombstones (kind, id, at) VALUES (?, ?, ?)"),
    putCapture: db.prepare(
      `INSERT OR REPLACE INTO captures (scan_id, user_id, state, reason, requested_at, bodies_expires_at, saved, bytes, skipped_json, requests_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    getCapture: db.prepare("SELECT * FROM captures WHERE scan_id = ? AND user_id = ?"),
  };

  const tombstone = (kind, id) => q.tomb.run(kind, id, now());

  return {
    // Save one finished scan's bodies, or say why each was not saved. Never throws for a quota or a deletion: those are
    // outcomes, not errors. Throws only if the key ring is unusable (the caller treats that as "nothing saved").
    saveBodies({ userId, scanId, bodies }) {
      const t = now();
      const key = ring.current(t);
      if (!key) throw Object.assign(new Error("key unavailable"), { code: "key_unavailable" });
      const skipped = {};
      const bump = (reason, n = 1) => (skipped[reason] = (skipped[reason] ?? 0) + n);
      const saved = [];
      tx(db, () => {
        if (q.deleted.get(scanId, userId, scanId) || blocked(scanId, userId)) return bump("deleted", bodies.length);
        let account = Number(q.accountLive.get(userId, t).n);
        let global = Number(q.globalLive.get(t).n);
        const had = q.scanRows.get(scanId);
        let count = Number(had.c);
        let scan = Number(had.n);
        for (const b of bodies) {
          const bytes = Buffer.byteLength(b.text, "utf8");
          if (bytes > 256 * 1024) bump("too-large");
          else if (count >= lim.bodiesPerScan) bump("count-cap");
          else if (scan + bytes > lim.scanBytes) bump("scan-cap");
          else if (account + bytes > lim.accountBytes) bump("quota");
          else if (global + bytes > globalBytes) bump("storage-full");
          else {
            const row = { scan_id: scanId, user_id: userId, seq: count, expires_at: t + TTL_MS, key_day: key.day };
            const { nonce, ct } = encrypt(key.key, row, b.text);
            q.insert.run(scanId, userId, count, b.url, b.type, b.mime, bytes, sha256(b.text), t, row.expires_at, key.day, nonce, ct);
            saved.push({ seq: count, url: b.url, type: b.type, mime: b.mime, bytes, textSha256: sha256(b.text), expiresAt: row.expires_at });
            count++;
            scan += bytes;
            account += bytes;
            global += bytes;
          }
        }
      });
      return { saved, skipped };
    },

    // Metadata of this account's unexpired bodies for a scan (never the text).
    list(userId, scanId) {
      if (blocked(scanId, userId)) return [];
      // Only rows whose key still exists: a body under a lost key can never be read, so it is not offered.
      return q.list.all(scanId, userId, now()).filter((r) => ring.keyFor(r.key_day)).map((r) => ({ seq: r.seq, url: r.url, type: r.type, mime: r.mime, bytes: r.bytes, textSha256: r.text_sha256, createdAt: r.created_at, expiresAt: r.expires_at }));
    },

    // The text of one body, or null: missing, expired, someone else's, key gone, or the row does not authenticate.
    // A row that cannot be decrypted is deleted (it can never be read again).
    read(userId, scanId, seq) {
      if (blocked(scanId, userId)) return null;
      const row = q.one.get(scanId, userId, seq, now());
      if (!row) return null;
      const key = ring.keyFor(row.key_day);
      if (!key) {
        q.dropRow.run(row.id);
        return null;
      }
      try {
        const text = decrypt(key, row);
        return { text, meta: { seq: row.seq, url: row.url, type: row.type, mime: row.mime, bytes: row.bytes, textSha256: row.text_sha256, expiresAt: row.expires_at } };
      } catch {
        q.dropRow.run(row.id);
        return null;
      }
    },

    // Writes (or replaces) what happened to a scan that asked to keep responses. A scan or account that was deleted
    // meanwhile gets no record.
    recordCapture({ userId, scanId, state, reason = null, saved = 0, bytes = 0, expiresAt = null, skipped = {}, requests = [] }) {
      return tx(db, () => {
        if (q.deleted.get(scanId, userId, scanId) && state !== "deleted") return false;
        q.putCapture.run(scanId, userId, state, reason, now(), expiresAt, saved, bytes, JSON.stringify(skipped), JSON.stringify(requests));
        return true;
      });
    },
    // The record of one scan's capture, or null. `expired` is derived from the clock on every call.
    getCapture(userId, scanId) {
      const r = q.getCapture.get(scanId, userId);
      if (!r) return null;
      // The ledger says this scan's responses were deleted (possibly by a copy of this store that was put back from before
      // the deletion): say so, and show nothing else from the row.
      if (blocked(scanId, userId)) return { state: "deleted", reason: null, requestedAt: r.requested_at, expiresAt: null, expired: false, saved: 0, bytes: 0, skipped: {}, requests: [] };
      return {
        state: r.state,
        reason: r.reason,
        requestedAt: r.requested_at,
        expiresAt: r.bodies_expires_at,
        expired: r.bodies_expires_at != null && r.bodies_expires_at <= now(),
        saved: r.saved,
        bytes: r.bytes,
        skipped: JSON.parse(r.skipped_json),
        requests: JSON.parse(r.requests_json),
      };
    },

    // The owner deletes a scan's saved responses (the scan stays).
    deleteBodies(userId, scanId) {
      return tx(db, () => {
        tombstone("bodies", scanId);
        db.prepare("UPDATE captures SET state = 'deleted', saved = 0, bytes = 0 WHERE scan_id = ? AND user_id = ?").run(scanId, userId);
        return db.prepare("DELETE FROM bodies WHERE scan_id = ? AND user_id = ?").run(scanId, userId).changes;
      });
    },
    // The scan itself was deleted.
    deleteScan(scanId) {
      return tx(db, () => {
        tombstone("scan", scanId);
        db.prepare("DELETE FROM captures WHERE scan_id = ?").run(scanId);
        return db.prepare("DELETE FROM bodies WHERE scan_id = ?").run(scanId).changes;
      });
    },
    // All of an account's bodies. `permanent` (the account itself is gone) also blocks later inserts for it.
    deleteUser(userId, { permanent = false } = {}) {
      return tx(db, () => {
        if (permanent) tombstone("user", userId);
        db.prepare("DELETE FROM captures WHERE user_id = ?").run(userId);
        return db.prepare("DELETE FROM bodies WHERE user_id = ?").run(userId).changes;
      });
    },

    // Fail-closed reset: every body and tombstone gone, log truncated.
    purgeAll() {
      const n = tx(db, () => {
        db.prepare("DELETE FROM captures").run();
        return db.prepare("DELETE FROM bodies").run().changes;
      });
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      return n;
    },

    // Housekeeping (startup, then on a timer). scanExists(scanId, userId) -> boolean tells which bodies have lost their scan.
    sweep({ scanExists = () => true } = {}) {
      const t = now();
      const out = { expired: 0, clockBack: 0, keyLost: 0, orphans: 0, tombstones: 0, ledger: 0 };
      tx(db, () => {
        out.expired = db.prepare("DELETE FROM bodies WHERE expires_at <= ?").run(t).changes;
        // Written in the future of now: the clock moved back, so its lifetime cannot be trusted.
        out.clockBack = db.prepare("DELETE FROM bodies WHERE created_at > ?").run(t + CLOCK_SKEW_MS).changes;
        const days = ring.days();
        const unreadable = db.prepare("SELECT DISTINCT key_day FROM bodies").all().map((r) => r.key_day).filter((d) => !days.includes(d));
        for (const d of unreadable) out.keyLost += db.prepare("DELETE FROM bodies WHERE key_day = ?").run(d).changes;
        out.tombstones = db.prepare("DELETE FROM tombstones WHERE at <= ?").run(t - TOMBSTONE_KEEP_MS).changes;
        for (const r of db.prepare("SELECT DISTINCT scan_id, user_id FROM bodies").all()) {
          // The ledger remembers what was deleted: a body put back from an older copy of this store is removed here.
          if (blocked(r.scan_id, r.user_id)) out.ledger += db.prepare("DELETE FROM bodies WHERE scan_id = ?").run(r.scan_id).changes;
          else if (!scanExists(r.scan_id, r.user_id)) out.orphans += db.prepare("DELETE FROM bodies WHERE scan_id = ?").run(r.scan_id).changes;
        }
        for (const r of db.prepare("SELECT scan_id, user_id FROM captures").all()) {
          if (blocked(r.scan_id, r.user_id) || !scanExists(r.scan_id, r.user_id)) db.prepare("DELETE FROM captures WHERE scan_id = ?").run(r.scan_id);
        }
      });
      db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      return out;
    },

    stats() {
      const t = now();
      const r = db.prepare("SELECT count(*) AS rows, coalesce(sum(bytes), 0) AS bytes FROM bodies WHERE expires_at > ?").get(t);
      return { rows: Number(r.rows), bytes: Number(r.bytes), globalCapBytes: globalBytes, today: dayOf(t) };
    },
    close() {
      db.close();
    },
  };
}
