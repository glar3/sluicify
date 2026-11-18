// Restore a daily backup as the live database, after checking it.
//
//   docker compose stop app
//   docker compose run --rm --no-deps -v <backup-dir>:/restore:ro app node scripts/restore-backup.js /restore/sluicify-2026-11-18.db /data/sluicify.db --replace
//   docker compose up -d app
//
// Stop the app first. Without --replace it refuses to touch an existing database. A copy that fails
// SQLite's integrity check, or was written by a newer version of the app, is refused.
import { restoreBackup, verifyBackup } from "../src/db/maintenance.js";
import { schemaVersion } from "../src/db/db.js";
import { checkRestoreAgainstLedger } from "../src/db/reconcile.js";
import { openLedger } from "../src/ledger.js";

const [file, target, flag] = process.argv.slice(2);
if (!file || !target) {
  console.error("Usage: node scripts/restore-backup.js <backup-file> <target-db> [--replace]");
  process.exit(2);
}
const problem = verifyBackup(file, schemaVersion());
if (problem) {
  console.error(`Not restoring: ${problem}`);
  process.exit(1);
}
// A backup that is AHEAD of the decision ledger means the ledger has lost records: refuse.
if (process.env.LEDGER_DIR) {
  const ahead = checkRestoreAgainstLedger(file, openLedger(process.env.LEDGER_DIR));
  if (ahead) {
    console.error(`Not restoring: ${ahead}`);
    process.exit(1);
  }
}
restoreBackup(file, target, { overwrite: flag === "--replace", maxVersion: schemaVersion() });
console.log(`Restored ${file} to ${target}.`);
console.log("If decisions were made after this backup (deleted accounts or scans, revoked links) the app will stay LOCKED and serve only /health.");
console.log("Run scripts/reconcile.js (--dry-run, then --apply) on this database with the ledger, then start the app.");
