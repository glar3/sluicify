import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tx } from "./db.js";
import { purgeDeletedUsers } from "../store/profile.js";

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
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); // so deleted pages don't linger in the WAL file
  return removed;
}

// One copy per day as sluicify-YYYY-MM-DD.db, keeping the newest `keep`.
// Deleted data survives in these until they rotate out.
export function backup(db, dir, keep, now = Date.now()) {
  mkdirSync(dir, { recursive: true });
  const name = `sluicify-${new Date(now).toISOString().slice(0, 10)}.db`;
  const existing = readdirSync(dir).filter((f) => /^sluicify-\d{4}-\d{2}-\d{2}\.db$/.test(f));
  if (!existing.includes(name)) {
    db.prepare("VACUUM INTO ?").run(join(dir, name));
    existing.push(name);
  }
  for (const old of existing.sort().slice(0, -keep)) rmSync(join(dir, old));
  return name;
}

export function startMaintenance(db, { backupDir, backupKeep }) {
  const run = () => {
    try {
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
