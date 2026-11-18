import { DatabaseSync } from "node:sqlite";
import { tx } from "./db.js";
import { cleanup } from "./maintenance.js";
import { LedgerError, getMeta, hashId, setMeta } from "../ledger.js";

// Re-applies the decisions in the ledger to a database that may have been restored from an older backup, and
// proves afterwards that nothing the ledger says is gone is still there. See
// docs/devel/plans/backup-reconciliation-design.md.

// The last word on each identifier. Records are in sequence order, so a later one wins, except that a purge
// is final.
export function finalStates(records) {
  const users = new Map(); // hash -> { state, purgeAt, t }
  const scans = new Set();
  const shares = new Map(); // hash -> t
  for (const r of records) {
    if (r.type === "user_purged") users.set(r.h, { state: "purged", t: r.t });
    else if (r.type === "deletion_requested" && users.get(r.h)?.state !== "purged") users.set(r.h, { state: "requested", purgeAt: r.purgeAt, t: r.t, requestedAt: users.get(r.h)?.requestedAt ?? r.t });
    // Cancelling a deletion does not bring its revoked links back (revoking is final), so requestedAt is kept.
    else if (r.type === "deletion_cancelled" && users.get(r.h)?.state !== "purged") users.set(r.h, { state: "cancelled", t: r.t, requestedAt: users.get(r.h)?.requestedAt });
    else if (r.type === "scan_deleted") scans.add(r.h);
    else if (r.type === "share_revoked") shares.set(r.h, r.t);
  }
  return { users, scans, shares };
}

// Which rows in this database the ledger says must not be as they are. Counts and ids only, nothing is changed.
export function planReconcile(db, records, now) {
  const { users, scans, shares } = finalStates(records);
  const plan = { purge: [], soft: [], cancel: [], revokeFor: [], scans: [], shares: [] };
  const liveShares = db.prepare("SELECT 1 FROM shares WHERE user_id = ? AND (revoked_at IS NULL OR snapshot IS NOT NULL OR screenshot IS NOT NULL)");
  for (const { id, deleted_at: deletedAt, purge_at: purgeAt } of db.prepare("SELECT id, deleted_at, purge_at FROM users").all()) {
    const s = users.get(hashId("user", id));
    if (!s) continue;
    if (s.state === "purged" || (s.state === "requested" && s.purgeAt <= now)) plan.purge.push(id);
    else if (s.state === "requested" && (deletedAt === null || purgeAt !== s.purgeAt || liveShares.get(id))) plan.soft.push({ id, purgeAt: s.purgeAt, t: s.t });
    else if (s.state === "cancelled") {
      if (deletedAt !== null) plan.cancel.push(id);
      if (s.requestedAt !== undefined && liveShares.get(id)) plan.revokeFor.push({ id, t: s.requestedAt });
    }
  }
  for (const { id } of db.prepare("SELECT id FROM scans").all()) if (scans.has(hashId("scan", id))) plan.scans.push(id);
  for (const { id, revoked_at: revokedAt, snapshot } of db.prepare("SELECT id, revoked_at, snapshot FROM shares").all()) {
    const t = shares.get(hashId("share", id));
    if (t !== undefined && (revokedAt === null || snapshot !== null)) plan.shares.push({ id, t });
  }
  return plan;
}

const counts = (plan) => ({ purge: plan.purge.length, soft: plan.soft.length, cancel: plan.cancel.length, revokeFor: plan.revokeFor.length, scans: plan.scans.length, shares: plan.shares.length });

// Everything that must be true before the lock may be released. Read-only. Returns a list of problems.
export function verifyReconciled(db, ledger, now) {
  const problems = [];
  let led;
  try {
    led = ledger.read();
  } catch (err) {
    return [`ledger: ${err.message}`];
  }
  if (getMeta(db, "ledger_id") !== led.id) problems.push("database does not belong to this ledger");
  const stale = planReconcile(db, led.records, now);
  const c = counts(stale);
  if (c.purge) problems.push(`${c.purge} purged account(s) still present`);
  if (c.soft) problems.push(`${c.soft} account(s) with a deletion request not applied`);
  if (c.revokeFor) problems.push(`${c.revokeFor} account(s) with links that a deletion request had revoked`);
  if (c.cancel) problems.push(`${c.cancel} cancelled deletion(s) still pending`);
  if (c.scans) problems.push(`${c.scans} deleted scan(s) still present`);
  if (c.shares) problems.push(`${c.shares} revoked link(s) still live or still holding their public copy`);
  if (db.prepare("SELECT count(*) n FROM users WHERE purge_at IS NOT NULL AND purge_at <= ?").get(now).n) problems.push("an account past its purge time remains");
  if (db.prepare("SELECT count(*) n FROM shares WHERE revoked_at IS NOT NULL AND (snapshot IS NOT NULL OR screenshot IS NOT NULL)").get().n) problems.push("a revoked link still holds its public copy");
  const check = db.prepare("PRAGMA integrity_check").all().map((r) => Object.values(r)[0]);
  if (check.length !== 1 || check[0] !== "ok") problems.push("SQLite integrity check failed");
  if (db.prepare("PRAGMA foreign_key_check").all().length) problems.push("foreign key check failed");
  return problems;
}

// Applies the ledger. All or nothing: one transaction for the changes, then the expiry sweep, then a full verify;
// only a verified database gets its applied position moved to the end of the ledger (which is what lifts the
// lock). `dryRun` changes nothing and returns the plan.
export function applyReconcile(db, ledger, { now = Date.now(), dryRun = false, adopt = false } = {}) {
  const led = ledger.read(); // throws LedgerError: a ledger that does not verify is never applied
  const dbId = getMeta(db, "ledger_id");
  if (dbId && dbId !== led.id && !adopt) throw new LedgerError("mismatch", "this database belongs to a different ledger (pass adopt to accept this one)");
  const plan = planReconcile(db, led.records, now);
  if (dryRun) return { plan: counts(plan), applied: false };

  tx(db, () => {
    // An old backup's sessions and half-finished sign-ins must not become valid again.
    db.prepare("DELETE FROM sessions").run();
    db.prepare("DELETE FROM login_flows").run();
    for (const id of plan.purge) db.prepare("DELETE FROM users WHERE id = ?").run(id);
    for (const { id, purgeAt, t } of plan.soft) {
      db.prepare("UPDATE users SET deleted_at = ?, purge_at = ? WHERE id = ?").run(t, purgeAt, id);
      db.prepare("UPDATE shares SET revoked_at = coalesce(revoked_at, ?), snapshot = NULL, screenshot = NULL WHERE user_id = ?").run(t, id);
    }
    for (const id of plan.cancel) db.prepare("UPDATE users SET deleted_at = NULL, purge_at = NULL WHERE id = ?").run(id);
    for (const { id, t } of plan.revokeFor) db.prepare("UPDATE shares SET revoked_at = coalesce(revoked_at, ?), snapshot = NULL, screenshot = NULL WHERE user_id = ?").run(t, id);
    for (const id of plan.scans) db.prepare("DELETE FROM scans WHERE id = ?").run(id);
    for (const { id, t } of plan.shares) db.prepare("UPDATE shares SET revoked_at = coalesce(revoked_at, ?), snapshot = NULL, screenshot = NULL WHERE id = ?").run(t, id);
    setMeta(db, "ledger_id", led.id);
  });
  cleanup(db, now); // the ordinary expiry sweep (no ledger attached here, so it records nothing)
  const problems = verifyReconciled(db, ledger, now);
  if (problems.length) throw new LedgerError("verify", `reconcile did not verify: ${problems.join("; ")}`);
  setMeta(db, "ledger_applied_seq", led.last);
  return { plan: counts(plan), applied: true, ledgerSeq: led.last };
}

// Break glass: the ledger is missing or damaged and the operator chooses to go on anyway. Never claims the data is
// clean: it ends every session, revokes and wipes EVERY share link, starts a new ledger (a damaged one is set
// aside, not deleted) and writes the waiver into it. Accounts and scans that were deleted may be back.
export function waiveReconciliation(db, ledger, { now = Date.now(), reason = "operator override" } = {}) {
  let aside = null;
  if (ledger.exists()) {
    try {
      ledger.read();
    } catch {
      aside = ledger.quarantine();
    }
  }
  let id;
  if (ledger.exists()) id = ledger.read().id; // a good ledger: keep it, and just record the waiver
  else id = ledger.initialize().id;
  tx(db, () => {
    db.prepare("DELETE FROM sessions").run();
    db.prepare("DELETE FROM login_flows").run();
    db.prepare("UPDATE shares SET revoked_at = coalesce(revoked_at, ?), snapshot = NULL, screenshot = NULL").run(now);
    setMeta(db, "ledger_id", id);
  });
  const rec = ledger.append("reconciliation_waived", null, { reason: String(reason).slice(0, 200) });
  setMeta(db, "ledger_applied_seq", rec.seq);
  return { ledgerId: id, quarantined: aside, seq: rec.seq };
}

// Before restoring a backup: refuse one that is AHEAD of the ledger. A ledger that has lost records is worse
// than none, because everything would look reconciled when it is not.
export function checkRestoreAgainstLedger(backupFile, ledger) {
  let copy;
  try {
    copy = new DatabaseSync(backupFile, { readOnly: true });
    const has = copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
    if (!has) return null; // older than the ledger: it will be reconciled at start-up
    const id = getMeta(copy, "ledger_id");
    const applied = Number(getMeta(copy, "ledger_applied_seq") ?? -1);
    if (!id) return null;
    let led;
    try {
      led = ledger.read();
    } catch (err) {
      return `the ledger cannot be used (${err.message}); restoring would leave nothing to reconcile against`;
    }
    if (led.id !== id) return "this backup belongs to a different ledger";
    if (applied > led.last) return `the backup is ahead of the ledger (backup position ${applied}, ledger ends at ${led.last}): the ledger has lost records`;
    return null;
  } finally {
    try {
      copy?.close();
    } catch {
      // not open
    }
  }
}
