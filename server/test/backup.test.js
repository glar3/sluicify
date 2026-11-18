import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { openDb, schemaVersion } from "../src/db/db.js";
import { backup, restoreBackup, verifyBackup } from "../src/db/maintenance.js";

// Synthetic data only: nothing here comes from a real account.
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 18, 12);
const dir = () => mkdtempSync(join(tmpdir(), "sluicify-backup-"));

function seed(db) {
  db.prepare("INSERT INTO users (id, created_at) VALUES ('u1', ?), ('u2', ?)").run(T0, T0);
  for (const [i, user] of [["s1", "u1"], ["s2", "u1"], ["s3", "u2"]]) {
    db.prepare("INSERT INTO scans (id, user_id, cache_key, url, total, trackers, captured_at, expires_at, snapshot, bytes) VALUES (?, ?, x'00', 'https://synthetic.example/', 1, 0, ?, ?, '{}', 2)").run(i, user, T0, T0 + DAY);
  }
  db.prepare("INSERT INTO shares (id, scan_id, user_id, created_at, expires_at) VALUES ('h1', 's1', 'u1', ?, ?)").run(T0, T0 + DAY);
}
const count = (db, table) => db.prepare(`SELECT count(*) n FROM ${table}`).get().n;

test("a backup is written whole, verified, and only then named for the day", () => {
  const d = dir();
  const db = openDb(join(d, "live.db"));
  seed(db);
  const name = backup(db, join(d, "b"), 7, T0);
  assert.equal(name, "sluicify-2026-11-18.db");
  assert.deepEqual(readdirSync(join(d, "b")), [name], "no temporary file left behind");
  assert.equal(verifyBackup(join(d, "b", name), schemaVersion()), null);
  db.close();
});

test("a partial file left by a crash never counts as today's backup, and is cleaned up", () => {
  const d = dir();
  const db = openDb(join(d, "live.db"));
  seed(db);
  const b = join(d, "b");
  backup(db, b, 7, T0 - DAY); // yesterday's, so the directory exists
  writeFileSync(join(b, "sluicify-2026-11-18.db.partial"), "half a file");
  const name = backup(db, b, 7, T0);
  assert.ok(!readdirSync(b).some((f) => f.endsWith(".partial")));
  assert.equal(verifyBackup(join(b, name), schemaVersion()), null, "today's backup is a real one");
  db.close();
});

test("a damaged copy is detected, and never restored", () => {
  const d = dir();
  const db = openDb(join(d, "live.db"));
  seed(db);
  const name = backup(db, join(d, "b"), 7, T0);
  const file = join(d, "b", name);
  assert.equal(verifyBackup(file), null);

  // truncated
  const cut = join(d, "cut.db");
  writeFileSync(cut, readFileSync(file));
  truncateSync(cut, 5000);
  assert.ok(verifyBackup(cut), "truncated file is reported");
  assert.throws(() => restoreBackup(cut, join(d, "target.db")), /refusing to restore/);
  assert.ok(!existsSync(join(d, "target.db")), "nothing was written");

  // garbage in the middle
  const flipped = join(d, "flipped.db");
  const bytes = Buffer.from(readFileSync(file));
  for (let i = 4096; i < Math.min(bytes.length, 4096 + 600); i++) bytes[i] = 0xff;
  writeFileSync(flipped, bytes);
  assert.ok(verifyBackup(flipped), "corrupted pages are reported");

  // not a database at all, and a database from a newer app
  writeFileSync(join(d, "text.db"), "this is not a database");
  assert.ok(verifyBackup(join(d, "text.db")));
  assert.match(verifyBackup(file, 1), /newer than this app/);
  db.close();
});

test("restore: the backup comes back exactly, the live file is protected, and later changes are not resurrected", () => {
  const d = dir();
  const live = join(d, "live.db");
  const db = openDb(live);
  seed(db);
  const name = backup(db, join(d, "b"), 7, T0);
  // after the backup: a scan is deleted and another added
  db.prepare("DELETE FROM scans WHERE id = 's3'").run();
  db.prepare("INSERT INTO users (id, created_at) VALUES ('u3', ?)").run(T0);
  db.close();

  // refuses to overwrite without the explicit flag
  assert.throws(() => restoreBackup(join(d, "b", name), live), /refusing to overwrite/);

  restoreBackup(join(d, "b", name), live, { overwrite: true, maxVersion: schemaVersion() });
  const restored = openDb(live); // the app's own open: migrations are a no-op, the schema is current
  assert.equal(restored.prepare("PRAGMA user_version").get().user_version, schemaVersion());
  assert.equal(count(restored, "users"), 2, "the user added after the backup is not there");
  assert.equal(count(restored, "scans"), 3, "the scan deleted after the backup is there again (it is a point-in-time copy)");
  assert.equal(count(restored, "shares"), 1);
  assert.equal(restored.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  restored.close();

  // restoring to a fresh location works too
  const fresh = join(d, "new", "sluicify.db");
  restoreBackup(join(d, "b", name), fresh);
  const copy = openDb(fresh);
  assert.equal(count(copy, "scans"), 3);
  copy.close();
});

test("the restore script verifies, refuses bad input, and restores a good backup", () => {
  const d = dir();
  const db = openDb(join(d, "live.db"));
  seed(db);
  const name = backup(db, join(d, "b"), 7, T0);
  db.close();
  const run = (...args) => {
    try {
      execFileSync(process.execPath, [join(import.meta.dirname, "..", "scripts", "restore-backup.js"), ...args], { stdio: "pipe" });
      return 0;
    } catch (e) {
      return e.status;
    }
  };
  assert.equal(run(), 2, "usage");
  writeFileSync(join(d, "bad.db"), "nope");
  assert.equal(run(join(d, "bad.db"), join(d, "t.db")), 1);
  assert.equal(run(join(d, "b", name), join(d, "t.db")), 0);
  assert.equal(run(join(d, "b", name), join(d, "t.db")), 1, "does not overwrite without --replace");
  assert.equal(run(join(d, "b", name), join(d, "t.db"), "--replace"), 0);
});

// ---- deletion and revocation versus an older backup ------------------------------------------------

test("KNOWN GAP (documented, not fixed): restoring an older backup brings back deleted accounts, purged scans and revoked links", async () => {
  const { scheduleDeletion, purgeDeletedUsers } = await import("../src/store/profile.js");
  const { revokeShare } = await import("../src/store/shares.js");
  const d = dir();
  const live = join(d, "live.db");
  const db = openDb(live);
  seed(db); // u1 (scans s1, s2, share h1) and u2 (scan s3)
  db.prepare("INSERT INTO shares (id, scan_id, user_id, created_at, expires_at, snapshot) VALUES ('h2', 's3', 'u2', ?, ?, '{\"public\":\"copy of s3\"}')").run(T0, T0 + 30 * DAY);
  db.prepare("UPDATE shares SET snapshot = '{\"public\":\"copy of s1\"}' WHERE id = 'h1'").run();
  const name = backup(db, join(d, "b"), 7, T0);

  // After the backup, the owners ask for the things they care about: u1 deletes their account (and it is purged),
  // and u2 revokes their link.
  scheduleDeletion(db, "u1", T0 + DAY);
  assert.equal(purgeDeletedUsers(db, T0 + 40 * DAY), 1, "u1 is purged for good");
  assert.ok(revokeShare(db, "u2", "h2", T0 + 2 * DAY));
  const gone = (id, table) => db.prepare(`SELECT count(*) n FROM ${table} WHERE id = ?`).get(id).n === 0;
  assert.ok(gone("u1", "users") && gone("s1", "scans") && gone("s2", "scans") && gone("h1", "shares"), "live: u1, their scans and their link are gone");
  const h2live = db.prepare("SELECT revoked_at, snapshot FROM shares WHERE id = 'h2'").get();
  assert.ok(h2live.revoked_at && h2live.snapshot === null, "live: h2 is revoked and its public copy is wiped");
  db.close();

  // Disaster recovery from the older backup.
  restoreBackup(join(d, "b", name), live, { overwrite: true, maxVersion: schemaVersion() });
  const r = openDb(live);
  const row = (sql, ...a) => r.prepare(sql).get(...a);
  assert.equal(row("SELECT count(*) n FROM users WHERE id = 'u1'").n, 1, "the deleted, purged account is back");
  assert.equal(row("SELECT count(*) n FROM scans WHERE user_id = 'u1'").n, 2, "and its scans");
  const h1 = row("SELECT revoked_at, snapshot FROM shares WHERE id = 'h1'");
  assert.deepEqual({ revoked: h1.revoked_at, hasCopy: h1.snapshot !== null }, { revoked: null, hasCopy: true }, "and its share link is live again, with its public copy");
  const h2 = row("SELECT revoked_at, snapshot FROM shares WHERE id = 'h2'");
  assert.deepEqual({ revoked: h2.revoked_at, hasCopy: h2.snapshot !== null }, { revoked: null, hasCopy: true }, "the REVOKED link works again");
  r.close();
  // Nothing in the schema records a deletion or a revocation outside the rows themselves, so a restore has
  // nothing to reconcile against. This test passes only while that is true; building reconciliation (a
  // tombstone list kept outside the backup and replayed after a restore) means changing it on purpose.
});
