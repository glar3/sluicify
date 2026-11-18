import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tx } from "./db.js";
import { purgeDeletedUsers } from "../store/profile.js";
import { ledgerOf, settle } from "../ledger.js";

// Every read already checks expiry, so this only reclaims space: expired data
// is unreachable the moment it expires, whether or not this has run.
export function cleanup(db, now = Date.now()) {
  const removed = tx(db, () => ({
    // Recoverable deletions past their window (cascades to everything they own).
    accounts: purgeDeletedUsers(db, now),
    // Cascades to the scans' shares.
    scans: db.prepare("DELETE FROM scans WHERE expires_at <= ?").run(now).changes,
    // Expired shares keep a tombstone (no data) so viewers see "expired".
    shares: db
      .prepare("UPDATE shares SET snapshot = NULL, screenshot = NULL WHERE expires_at <= ? AND snapshot IS NOT NULL")
      .run(now).changes,
    sessions: db
      .prepare("DELETE FROM sessions WHERE idle_expires_at <= ? OR absolute_expires_at <= ?")
      .run(now, now).changes,
    flows: db.prepare("DELETE FROM login_flows WHERE expires_at <= ?").run(now).changes,
  }));
  settle(db); // the purges above are decisions: into the ledger now that they have committed
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); // so deleted pages don't linger in the WAL file
  return removed;
}

// Open a database file read-only and say what is wrong with it, or null if it is sound: SQLite's own
// integrity and foreign-key checks, and a schema version this app knows. Used on every new backup
// and before any restore, so a damaged copy is never kept or restored.
export function verifyBackup(file, maxVersion = Infinity) {
  let copy;
  try {
    copy = new DatabaseSync(file, { readOnly: true });
    const check = copy.prepare("PRAGMA integrity_check").all().map((r) => Object.values(r)[0]);
    if (check.length !== 1 || check[0] !== "ok") return `integrity check failed: ${check.slice(0, 3).join("; ")}`;
    if (copy.prepare("PRAGMA foreign_key_check").all().length) return "foreign key check failed";
    const { user_version } = copy.prepare("PRAGMA user_version").get();
    if (user_version < 1) return "no schema (not a Sluicify database)";
    if (user_version > maxVersion) return `schema version ${user_version} is newer than this app understands (${maxVersion})`;
    if (!copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get()) return "no users table";
    return null;
  } catch (err) {
    return `cannot be read as a database: ${String(err.message).slice(0, 120)}`;
  } finally {
    try {
      copy?.close();
    } catch {
      // not open
    }
  }
}

// One copy per day as sluicify-YYYY-MM-DD.db, keeping the newest `keep`.
// Deleted data survives in these until they rotate out.
// A copy is written under a temporary name, checked, and only then renamed into place, so a crash
// mid-backup can never leave a partial file that counts as today's.
export function backup(db, dir, keep, now = Date.now()) {
  mkdirSync(dir, { recursive: true });
  const name = `sluicify-${new Date(now).toISOString().slice(0, 10)}.db`;
  for (const stale of readdirSync(dir).filter((f) => f.endsWith(".partial"))) rmSync(join(dir, stale), { force: true });
  const existing = readdirSync(dir).filter((f) => /^sluicify-\d{4}-\d{2}-\d{2}\.db$/.test(f));
  if (!existing.includes(name)) {
    const partial = join(dir, `${name}.partial`);
    db.prepare("VACUUM INTO ?").run(partial);
    const problem = verifyBackup(partial);
    if (problem) {
      rmSync(partial, { force: true });
      throw new Error(`backup did not verify: ${problem}`);
    }
    renameSync(partial, join(dir, name));
    existing.push(name);
  }
  for (const old of existing.sort().slice(0, -keep)) rmSync(join(dir, old));
  return name;
}

// Put a verified backup in place as the live database. The app must be stopped first (the script
// that calls this says so). Refuses to overwrite an existing database unless told to, and writes to
// a temporary name first so an interruption leaves the old file untouched.
export function restoreBackup(file, target, { overwrite = false, maxVersion = Infinity } = {}) {
  const problem = verifyBackup(file, maxVersion);
  if (problem) throw new Error(`refusing to restore: ${problem}`);
  if (existsSync(target) && !overwrite) throw new Error(`refusing to overwrite ${target} (pass overwrite to replace it)`);
  mkdirSync(join(target, ".."), { recursive: true });
  const tmp = `${target}.restoring`;
  copyFileSync(file, tmp);
  for (const side of ["-wal", "-shm"]) rmSync(`${target}${side}`, { force: true }); // a stale log must not be replayed onto the restored file
  renameSync(tmp, target);
}

// isLocked: () => reason or null. While the database is waiting for a reconcile nothing is purged, backed up
// or written: a backup of unreconciled data would be a fresh copy of what was meant to be gone.
export function startMaintenance(db, { backupDir, backupKeep, ledgerKeepDays = 60 }, isLocked = () => null) {
  const run = () => {
    try {
      if (isLocked()) return console.error(JSON.stringify({ event: "maintenance_skipped", reason: "recovery_lock" }));
      const ledger = ledgerOf(db);
      if (ledger) {
        settle(db);
        // Records only matter while a backup that predates them can still be restored.
        ledger.prune(Date.now() - Math.max(ledgerKeepDays, backupKeep + 1) * 24 * 60 * 60 * 1000);
      }
      const removed = cleanup(db);
      if (backupKeep > 0) backup(db, backupDir, backupKeep);
      console.log(JSON.stringify({ event: "maintenance", ...removed }));
    } catch (err) {
      console.error(JSON.stringify({ event: "maintenance_failed", error: err.message }));
    }
  };
  run();
  setInterval(run, 60 * 60 * 1000).unref();
}
