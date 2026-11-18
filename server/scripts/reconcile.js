// Re-apply the decision ledger (deleted accounts and scans, revoked links) to a database that was restored from an
// older backup, then verify it. Until this has succeeded the app stays locked and serves only /health.
//
//   docker compose stop app
//   docker compose run --rm --no-deps app node scripts/reconcile.js /data/sluicify.db /ledger --dry-run   # what would change
//   docker compose run --rm --no-deps app node scripts/reconcile.js /data/sluicify.db /ledger --apply     # change it, verify it
//   docker compose run --rm --no-deps app node scripts/reconcile.js /data/sluicify.db /ledger --verify     # check only
//   docker compose up -d app
//
// --adopt          accept a ledger whose id differs from the one recorded in the database
// --waive "why"    BREAK GLASS, only when the ledger is missing or damaged: ends every session, revokes and wipes
//                  EVERY share link, starts a new ledger and records the waiver. Deleted accounts and scans may be
//                  back. It does not make the data clean.
import { openDb } from "../src/db/db.js";
import { applyReconcile, verifyReconciled, waiveReconciliation } from "../src/db/reconcile.js";
import { openLedger } from "../src/ledger.js";

const [dbFile, ledgerDir, mode, ...rest] = process.argv.slice(2);
const modes = ["--dry-run", "--apply", "--verify", "--waive"];
if (!dbFile || !ledgerDir || !modes.includes(mode)) {
  console.error("Usage: node scripts/reconcile.js <db-file> <ledger-dir> --dry-run | --apply | --verify | --waive \"reason\" [--adopt]");
  process.exit(2);
}
const db = openDb(dbFile);
const ledger = openLedger(ledgerDir);
const adopt = rest.includes("--adopt");
try {
  if (mode === "--waive") {
    const reason = rest.filter((a) => a !== "--adopt")[0];
    if (!reason) throw new Error("--waive needs a reason, for the record");
    const r = waiveReconciliation(db, ledger, { reason });
    console.log(`WAIVED. All sessions ended and every share link revoked. New ledger ${r.ledgerId}${r.quarantined ? `; the damaged one was kept as ${r.quarantined}` : ""}.`);
    console.log("Deleted accounts and scans may be present again. Start the app only if you accept that.");
  } else if (mode === "--verify") {
    const problems = verifyReconciled(db, ledger, Date.now());
    if (problems.length) {
      console.error(`NOT reconciled:\n- ${problems.join("\n- ")}`);
      process.exitCode = 1;
    } else console.log("Verified: nothing the ledger says is gone is present.");
  } else {
    const r = applyReconcile(db, ledger, { dryRun: mode === "--dry-run", adopt });
    console.log(mode === "--dry-run" ? "Would change (nothing was changed):" : "Reconciled and verified:", JSON.stringify(r.plan));
  }
} catch (err) {
  console.error(`Failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  db.close();
}
