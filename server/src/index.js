import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { config, startupProblems } from "./config.js";
import { openDb } from "./db/db.js";
import { startMaintenance } from "./db/maintenance.js";
import { attachLedger, bootstrapLedger, openLedger, settle } from "./ledger.js";
import { createRecovery } from "./recovery.js";
import { createBodyService } from "./bodies/service.js";
import { createApp } from "./app.js";
import { createProviders } from "./auth/providers.js";
import { createRemoteScanner, provisionTicketKeys } from "./scanner/remoteScan.js";
import { withScanSlot } from "./scanner/scanSlots.js";

const problems = startupProblems(config);
if (problems.length) {
  for (const p of problems) console.error(p);
  process.exit(1);
}

mkdirSync(config.dataDir, { recursive: true });
const db = openDb(join(config.dataDir, "sluicify.db"));

// The decision ledger lives outside the database and its backups. A database that is out of step with it (restored
// from an older backup, or the ledger is missing or damaged) is LOCKED: it serves only /health until
// scripts/reconcile.js has re-applied the decisions and verified the result.
const ledger = openLedger(config.ledgerDir);
attachLedger(db, ledger);
bootstrapLedger(db, ledger);
settle(db); // decisions made just before the last stop
const recovery = createRecovery(db, ledger);
// Response-text capture (off unless BODY_CAPTURE_MODE is synthetic or real, which startupProblems has already
// validated). Its store and keys are outside the database, the ledger and every backup. While the database is out of step
// with the ledger it holds nothing: bodies are ephemeral, so the fail-closed answer is to purge them.
const bodies = config.bodies.mode === "synthetic" || config.bodies.mode === "real" ? createBodyService({ config, db }) : undefined;
const bodiesCheck = () => {
  recovery.refresh();
  if (bodies && recovery.status().locked) bodies.failClosed();
};
setInterval(bodiesCheck, 60 * 1000).unref();
if (recovery.status().locked) console.error(JSON.stringify({ event: "recovery_locked", code: recovery.status().code, reason: recovery.status().reason }));
startMaintenance(db, config, recovery.isLocked);
bodies?.startMaintenance(recovery.isLocked);

// The exact addresses each sign-in app must have registered (nothing secret): a mismatch with what
// the provider has on file is what shows up as redirect_uri_mismatch.
if (config.publicUrl) {
  for (const name of Object.keys(createProviders(config))) console.log(`Sign-in callback for ${name}: ${config.publicUrl}/auth/${name}/callback`);
}

// Scans run in the separate scanner container. If scanning is switched off there is no key and no client.
// Admission (how many at once, how many may wait, leaving the queue when the visitor goes) stays here.
const remote = config.scanner.enabled
  ? createRemoteScanner({ socketPath: config.scanner.socket, privateKey: provisionTicketKeys(config.scanner.pubKeyFile), scanTimeoutMs: config.scanTimeoutMs })
  : undefined;
const scanner = remote && ((url, opts = {}) => withScanSlot(() => remote(url, opts), config, opts.signal));
console.log(JSON.stringify({ event: "scanning", enabled: Boolean(scanner), maxConcurrent: config.maxConcurrentScans }));

const server = createApp({ db, scanner, recovery, bodies }).listen(config.port, () => console.log(`Listening on :${config.port}`));

// docker stop sends SIGTERM: stop taking requests, let in-flight ones finish, close the
// database cleanly, and give up after 10 s (Docker kills the process at 15 s).
function shutdown(signal) {
  console.log(JSON.stringify({ event: "shutdown", signal }));
  server.close(() => {
    try {
      bodies?.close();
      db.close();
    } catch {
      // already closed
    }
    process.exit(0);
  });
  server.closeIdleConnections();
  setTimeout(() => server.closeAllConnections(), 5000).unref();
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
