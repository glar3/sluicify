import { LedgerError, getMeta } from "./ledger.js";

// Is this database in step with the decision ledger? If not (it was restored from an older backup, or the
// ledger is missing, short or damaged) the service is LOCKED: it answers /health and a plain 503 for everything
// else until `scripts/reconcile.js` has re-applied the decisions and verified the result.
//
// The lock is derived, not a flag someone has to remember to set, so it engages however the old file arrived.

export function recoveryStatus(db, ledger) {
  const dbId = getMeta(db, "ledger_id");
  let led;
  try {
    led = ledger.read();
  } catch (err) {
    if (err instanceof LedgerError && err.code === "missing") {
      return dbId ? { locked: true, code: "ledger_missing", reason: "the decision ledger is missing" } : { locked: true, code: "ledger_missing", reason: "the decision ledger has not been created" };
    }
    return { locked: true, code: "ledger_inconsistent", reason: `the decision ledger does not verify (${err.message})` };
  }
  if (!dbId) return { locked: true, code: "behind", reason: "this database predates the ledger's decisions" };
  if (dbId !== led.id) return { locked: true, code: "ledger_mismatch", reason: "this database belongs to a different ledger" };
  const applied = Number(getMeta(db, "ledger_applied_seq") ?? -1);
  if (applied > led.last) return { locked: true, code: "ledger_shorter", reason: "the ledger is shorter than this database expects (records lost)" };
  if (applied < led.last) return { locked: true, code: "behind", reason: "this database is behind the ledger (restored from an older backup?)" };
  return { locked: false, code: "ok", reason: null };
}

// Holds the last answer; refresh() recomputes it (start-up, then on a timer, and after a reconcile).
export function createRecovery(db, ledger) {
  let status = { locked: true, code: "starting", reason: "starting" };
  const refresh = () => {
    try {
      status = recoveryStatus(db, ledger);
    } catch (err) {
      status = { locked: true, code: "ledger_inconsistent", reason: `recovery check failed (${String(err.message).slice(0, 100)})` };
    }
    return status;
  };
  refresh();
  return { status: () => status, refresh, isLocked: () => (status.locked ? status.reason : null) };
}

// Everything but /health is refused while locked. No session, share, scan or sign-in works, and nothing from
// the web build is served either.
export function lockGate(recovery) {
  return (req, res, next) => {
    if (!recovery.status().locked || req.path === "/health") return next();
    res.set("Retry-After", "600").set("Cache-Control", "no-store");
    if (req.path.startsWith("/api") || req.path.startsWith("/auth")) {
      return res.status(503).json({ error: "Sluicify is being restored and is unavailable for now." });
    }
    res.status(503).type("text/plain").send("Sluicify is being restored and is unavailable for now.");
  };
}
