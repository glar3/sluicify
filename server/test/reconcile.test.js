import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { openDb } from "../src/db/db.js";
import { backup, cleanup, restoreBackup, startMaintenance } from "../src/db/maintenance.js";
import { applyReconcile, checkRestoreAgainstLedger, verifyReconciled, waiveReconciliation } from "../src/db/reconcile.js";
import { LedgerError, attachLedger, bootstrapLedger, getMeta, hashId, openLedger, settle } from "../src/ledger.js";
import { createRecovery } from "../src/recovery.js";
import { createSession } from "../src/store/accounts.js";
import { deleteScan } from "../src/store/scans.js";
import { revokeShare } from "../src/store/shares.js";
import { RECOVERY_DAYS, restoreIfPending, scheduleDeletion } from "../src/store/profile.js";
import { client, startApp } from "./helpers/harness.js";

// Acceptance tests for docs/devel/plans/backup-reconciliation-design.md. Synthetic data only, disposable
// directories only. The "restore" is the real restoreBackup() or a plain file copy.

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 18, 12);
const NOTHING = { purge: 0, soft: 0, cancel: 0, revokeFor: 0, scans: 0, shares: 0 };

function lab() {
  const d = mkdtempSync(join(tmpdir(), "sluicify-recon-"));
  mkdirSync(join(d, "data"));
  const clock = { t: T0 };
  const file = join(d, "data", "sluicify.db");
  const ledgerDir = join(d, "ledger");
  const backups = join(d, "data", "backups");
  const open = () => {
    const db = openDb(file);
    const ledger = openLedger(ledgerDir, { now: () => clock.t });
    attachLedger(db, ledger);
    bootstrapLedger(db, ledger);
    settle(db);
    return { db, ledger, recovery: createRecovery(db, ledger) };
  };
  return { d, clock, file, ledgerDir, backups, open };
}

function seed(db) {
  for (const u of ["u1", "u2", "u3", "u4", "u5"]) db.prepare("INSERT INTO users (id, created_at) VALUES (?, ?)").run(u, T0);
  const scans = [["s1", "u1"], ["s2", "u1"], ["s3", "u2"], ["s4", "u2"], ["s5", "u3"], ["s6", "u5"], ["s7", "u4"]];
  for (const [id, user] of scans) {
    db.prepare("INSERT INTO scans (id, user_id, cache_key, url, total, trackers, captured_at, expires_at, snapshot, bytes) VALUES (?, ?, x'00', 'https://synthetic.example/', 1, 0, ?, ?, '{}', 2)").run(id, user, T0, T0 + 90 * DAY);
  }
  for (const [id, scan, user] of [["h1", "s1", "u1"], ["h2", "s3", "u2"], ["h3", "s5", "u3"], ["h4", "s7", "u4"], ["h5", "s6", "u5"]]) {
    db.prepare("INSERT INTO shares (id, scan_id, user_id, created_at, expires_at, snapshot) VALUES (?, ?, ?, ?, ?, ?)").run(id, scan, user, T0, T0 + 90 * DAY, '{"public":"copy"}');
  }
  for (const u of ["u1", "u2", "u5"]) createSession(db, u, T0);
}

// What the owners do after backup B0 was taken.
function decisions(db, clock) {
  clock.t = T0 + 1 * DAY;
  scheduleDeletion(db, "u1", clock.t); // purged below
  scheduleDeletion(db, "u4", clock.t);
  clock.t += 1000;
  assert.ok(restoreIfPending(db, "u4")); // signed back in within the window
  clock.t = T0 + 5 * DAY;
  assert.ok(revokeShare(db, "u2", "h2", clock.t));
  assert.ok(deleteScan(db, "u2", "s4"));
  const purgeDay = RECOVERY_DAYS + 2; // u1's recovery window is over by then
  clock.t = T0 + (purgeDay - 1) * DAY;
  scheduleDeletion(db, "u3", clock.t); // its own window is still open at purgeDay
  clock.t = T0 + purgeDay * DAY;
  cleanup(db, clock.t); // u1 is purged, u3 is not
}

const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const count = (db, table, where = "1=1") => one(db, `SELECT count(*) n FROM ${table} WHERE ${where}`).n;
const lines = (file) => readFileSync(file, "utf8").trim().split("\n");

// A lab with backup B0 (before the decisions) and the decisions made; the live database is closed.
function scenario() {
  const L = lab();
  const { db, ledger } = L.open();
  seed(db);
  const b0 = backup(db, L.backups, 7, T0);
  decisions(db, L.clock);
  assert.equal(count(db, "users", "id = 'u1'"), 0, "live: u1 is purged");
  const lastSeq = ledger.read().last;
  assert.equal(Number(getMeta(db, "ledger_applied_seq")), lastSeq, "live: the database is in step with the ledger");
  db.close();
  return { ...L, b0, lastSeq };
}

test("a restored OLD backup is locked at start-up, the plan names exactly the decisions made since, and reconcile + verify bring it right", async () => {
  const L = scenario();
  restoreBackup(join(L.backups, L.b0), L.file, { overwrite: true });
  const { db, ledger, recovery } = L.open();
  assert.equal(recovery.status().locked, true);
  assert.equal(recovery.status().code, "behind");
  assert.equal(count(db, "users", "id = 'u1'"), 1, "the restored file really has the purged account back");

  // while locked: only /health answers
  const app = await startApp({ db, recovery });
  const b = client(app.base);
  assert.deepEqual(await (await b.request("/health")).json(), { ok: true, locked: true, reason: "behind" });
  for (const path of ["/api/me", "/auth/google/start", "/", "/history"]) {
    const r = await b.request(path);
    assert.equal(r.status, 503, `${path} is refused while locked`);
    assert.ok(!(await r.text()).includes("copy"), "no data in the refusal");
  }
  assert.equal((await b.request("/api/shared", { method: "POST", body: { id: "h2" } })).status, 503, "a share link is not served while locked");

  // dry run: counts, changes nothing
  const dry = applyReconcile(db, ledger, { now: L.clock.t, dryRun: true });
  assert.deepEqual(dry, { plan: { purge: 1, soft: 1, cancel: 0, revokeFor: 1, scans: 1, shares: 1 }, applied: false });
  assert.equal(count(db, "users", "id = 'u1'"), 1, "dry run changed nothing");
  assert.ok(verifyReconciled(db, ledger, L.clock.t).length > 0, "and verify says it is not reconciled");

  const done = applyReconcile(db, ledger, { now: L.clock.t });
  assert.equal(done.applied, true);
  // u1 purged for good, with everything it owned
  assert.deepEqual([count(db, "users", "id = 'u1'"), count(db, "scans", "user_id = 'u1'"), count(db, "shares", "id = 'h1'")], [0, 0, 0]);
  // u2: its deleted scan is gone and its revoked link is revoked and wiped
  assert.equal(count(db, "scans", "id = 's4'"), 0);
  const h2 = one(db, "SELECT revoked_at, snapshot FROM shares WHERE id = 'h2'");
  assert.deepEqual({ revoked: h2.revoked_at, copy: h2.snapshot }, { revoked: T0 + 5 * DAY, copy: null });
  // u3: soft-deleted with the ORIGINAL window, link revoked
  const u3 = one(db, "SELECT deleted_at, purge_at FROM users WHERE id = 'u3'");
  assert.deepEqual({ ...u3 }, { deleted_at: T0 + (RECOVERY_DAYS + 1) * DAY, purge_at: T0 + (RECOVERY_DAYS + 1 + RECOVERY_DAYS) * DAY });
  assert.equal(one(db, "SELECT snapshot FROM shares WHERE id = 'h3'").snapshot, null);
  // u4 signed back in during its window: active, but the link the request revoked stays revoked
  assert.equal(one(db, "SELECT deleted_at FROM users WHERE id = 'u4'").deleted_at, null);
  assert.equal(one(db, "SELECT snapshot FROM shares WHERE id = 'h4'").snapshot, null);
  // an untouched user is untouched
  assert.equal(count(db, "users", "id = 'u5'"), 1);
  assert.notEqual(one(db, "SELECT snapshot FROM shares WHERE id = 'h5'").snapshot, null);
  // old sessions are not valid again
  assert.equal(count(db, "sessions"), 0);

  assert.deepEqual(verifyReconciled(db, ledger, L.clock.t), []);
  assert.equal(Number(getMeta(db, "ledger_applied_seq")), L.lastSeq);
  assert.equal(recovery.refresh().locked, false, "the lock is released only now");
  assert.equal((await b.request("/api/me")).status, 200);
  assert.equal((await (await b.request("/health")).json()).locked, undefined);

  // idempotent: a second run has nothing to do
  assert.deepEqual(applyReconcile(db, ledger, { now: L.clock.t }).plan, NOTHING);
  await app.close();
  db.close();
});

test("a plain file copy over the live database (no script) is locked too: the lock is derived, not a flag", () => {
  const L = scenario();
  copyFileSync(join(L.backups, L.b0), L.file);
  const { db, recovery } = L.open();
  assert.equal(recovery.status().locked, true);
  assert.equal(recovery.status().code, "behind");
  db.close();
});

test("no decisions since the backup means no lock and nothing to reconcile", () => {
  const L = lab();
  const first = L.open();
  seed(first.db);
  const name = backup(first.db, L.backups, 7, T0);
  first.db.close();
  restoreBackup(join(L.backups, name), L.file, { overwrite: true });
  const r = L.open();
  assert.equal(r.recovery.status().locked, false);
  assert.deepEqual(applyReconcile(r.db, r.ledger, { dryRun: true, now: T0 }).plan, NOTHING);
  r.db.close();
});

test("a ledger that is missing, edited, cut short, from another database or garbage keeps the service locked, each with its own reason, and is never applied", () => {
  const cases = {
    missing: [(L) => rmSync(L.ledgerDir, { recursive: true }), "ledger_missing"],
    edited: [(L) => {
      const f = join(L.ledgerDir, "ledger.jsonl");
      const ls = lines(f);
      ls[2] = ls[2].replace(/"t":\d+/, '"t":1');
      writeFileSync(f, `${ls.join("\n")}\n`);
    }, "ledger_inconsistent"],
    "a middle line removed": [(L) => {
      const f = join(L.ledgerDir, "ledger.jsonl");
      const ls = lines(f);
      ls.splice(2, 1);
      writeFileSync(f, `${ls.join("\n")}\n`);
    }, "ledger_inconsistent"],
    "the tail removed": [(L) => {
      const f = join(L.ledgerDir, "ledger.jsonl");
      writeFileSync(f, `${lines(f).slice(0, -2).join("\n")}\n`);
    }, "ledger_shorter"],
    "another database's ledger": [(L) => {
      rmSync(L.ledgerDir, { recursive: true });
      openLedger(L.ledgerDir).initialize();
    }, "ledger_mismatch"],
    garbage: [(L) => writeFileSync(join(L.ledgerDir, "ledger.jsonl"), "this is not a ledger\n"), "ledger_inconsistent"],
  };
  for (const [name, [damage, code]] of Object.entries(cases)) {
    const L = scenario();
    damage(L);
    // the live database was in step with the ledger before the damage: the lock must engage on the ledger alone
    const { db, ledger, recovery } = L.open();
    assert.equal(recovery.status().locked, true, name);
    assert.equal(recovery.status().code, code, name);
    if (name !== "the tail removed") assert.throws(() => applyReconcile(db, ledger, { now: L.clock.t }), LedgerError, `${name}: never applied`);
    db.close();
  }
});

test("a backup that is AHEAD of the ledger is refused at restore time (the ledger has lost records)", () => {
  const L = scenario();
  const { db } = L.open();
  const b1 = backup(db, L.backups, 7, T0 + 41 * DAY); // carries the applied position
  db.close();
  const f = join(L.ledgerDir, "ledger.jsonl");
  writeFileSync(f, `${lines(f).slice(0, -2).join("\n")}\n`); // the ledger loses its tail
  const ledger = openLedger(L.ledgerDir);
  assert.match(checkRestoreAgainstLedger(join(L.backups, b1), ledger), /ahead of the ledger/);
  assert.equal(checkRestoreAgainstLedger(join(L.backups, L.b0), ledger), null, "an older backup is fine: it will be reconciled");
});

test("an interrupted reconcile changes nothing, and running it again completes", () => {
  const L = scenario();
  restoreBackup(join(L.backups, L.b0), L.file, { overwrite: true });
  const { db, ledger } = L.open();
  const flaky = {
    exec: (s) => db.exec(s),
    prepare: (sql) => {
      if (/DELETE FROM scans WHERE id/.test(sql)) throw new Error("power cut");
      return db.prepare(sql);
    },
  };
  assert.throws(() => applyReconcile(flaky, ledger, { now: L.clock.t }), /power cut/);
  assert.equal(count(db, "users", "id = 'u1'"), 1, "nothing was half-applied");
  assert.ok(count(db, "sessions") > 0, "not even the session wipe");
  assert.equal(applyReconcile(db, ledger, { now: L.clock.t }).applied, true);
  assert.deepEqual(verifyReconciled(db, ledger, L.clock.t), []);
  db.close();
});

test("a decision survives a crash: outbox covers a failed ledger write, a half-finished decision and a missing position update", () => {
  const L = lab();
  const { db, ledger } = L.open();
  seed(db);
  const quiet = (fn) => {
    const e = console.error;
    console.error = () => {};
    try {
      return fn();
    } finally {
      console.error = e;
    }
  };
  // (a) the decision commits but the ledger cannot be written: the row waits in the outbox
  const real = ledger.append;
  ledger.append = () => {
    throw new Error("disk full");
  };
  quiet(() => assert.ok(deleteScan(db, "u2", "s4")));
  assert.equal(count(db, "scans", "id = 's4'"), 0, "the user's deletion is honoured immediately");
  assert.equal(count(db, "ledger_outbox"), 1);
  const lastBefore = ledger.read().last;
  ledger.append = real;
  settle(db);
  assert.equal(count(db, "ledger_outbox"), 0);
  assert.equal(ledger.read().last, lastBefore + 1, "recorded once the ledger works again");
  assert.equal(Number(getMeta(db, "ledger_applied_seq")), ledger.read().last);
  // (b) an intent whose decision never happened is dropped, and nothing is recorded for something still live
  db.prepare("INSERT INTO ledger_outbox (nonce, type, id) VALUES ('crash1', 'share_revoked', 'h5')").run();
  db.prepare("INSERT INTO ledger_outbox (nonce, type, id) VALUES ('crash2', 'user_purged', 'u5')").run();
  const n = ledger.read().last;
  settle(db);
  assert.equal(count(db, "ledger_outbox"), 0);
  assert.equal(ledger.read().last, n, "h5 and u5 are alive: no tombstone");
  // (c) the ledger got the record but the position update was lost: no duplicate, position repaired
  assert.ok(revokeShare(db, "u2", "h2", T0 + 1));
  const rec = ledger.read().records.at(-1);
  db.prepare("INSERT INTO ledger_outbox (nonce, type, id) VALUES (?, 'share_revoked', 'h2')").run(rec.nonce);
  db.prepare("UPDATE meta SET value = ? WHERE key = 'ledger_applied_seq'").run(String(rec.seq - 1));
  settle(db);
  assert.equal(ledger.read().last, rec.seq, "no duplicate record");
  assert.equal(Number(getMeta(db, "ledger_applied_seq")), rec.seq);
  db.close();
});

test("a new account after a purge is untouched by the old tombstone (a purged id is never reused)", () => {
  const L = scenario();
  restoreBackup(join(L.backups, L.b0), L.file, { overwrite: true });
  const { db, ledger } = L.open();
  db.prepare("INSERT INTO users (id, created_at) VALUES ('u1-new', ?)").run(T0);
  applyReconcile(db, ledger, { now: L.clock.t });
  assert.equal(count(db, "users", "id = 'u1-new'"), 1);
  assert.equal(count(db, "users", "id = 'u1'"), 0);
  db.close();
});

test("break glass: ends every session, revokes and wipes EVERY link, records the waiver, keeps a damaged ledger aside, and does not pretend the data is clean", () => {
  const L = scenario();
  restoreBackup(join(L.backups, L.b0), L.file, { overwrite: true });
  writeFileSync(join(L.ledgerDir, "ledger.jsonl"), "damaged\n");
  const { db, ledger, recovery } = L.open();
  assert.equal(recovery.status().locked, true);
  const r = waiveReconciliation(db, ledger, { now: L.clock.t, reason: "ledger lost in a disk failure" });
  assert.ok(r.quarantined && existsSync(r.quarantined), "the damaged ledger was set aside, not deleted");
  assert.equal(count(db, "sessions"), 0);
  assert.equal(count(db, "shares", "snapshot IS NOT NULL OR revoked_at IS NULL"), 0, "every link is revoked and wiped");
  const led = ledger.read();
  assert.equal(led.records.at(-1).type, "reconciliation_waived");
  assert.equal(led.records.at(-1).reason, "ledger lost in a disk failure");
  assert.equal(recovery.refresh().locked, false);
  assert.equal(count(db, "users", "id = 'u1'"), 1, "the purged account is still there: the waiver does not fix that");
  db.close();
});

test("while locked nothing is purged or backed up", () => {
  const L = lab();
  const { db } = L.open();
  seed(db);
  db.prepare("UPDATE scans SET expires_at = 1").run();
  const e = console.error;
  console.error = () => {};
  startMaintenance(db, { backupDir: L.backups, backupKeep: 7 }, () => "locked for recovery");
  console.error = e;
  assert.equal(count(db, "scans"), 7, "expired scans were not swept");
  assert.equal(existsSync(L.backups), false, "and no backup was written");
  db.close();
});

test("the command line: dry run, apply, verify and the exit codes; restore refuses a backup ahead of the ledger", () => {
  const L = scenario();
  restoreBackup(join(L.backups, L.b0), L.file, { overwrite: true });
  const run = (...args) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, ["scripts/reconcile.js", L.file, L.ledgerDir, ...args], { encoding: "utf8", stdio: "pipe" }) };
    } catch (e) {
      return { code: e.status, out: `${e.stdout}${e.stderr}` };
    }
  };
  assert.equal(run("--verify").code, 1, "not reconciled yet");
  const dry = run("--dry-run");
  assert.equal(dry.code, 0);
  assert.match(dry.out, /nothing was changed/);
  assert.equal(run("--apply").code, 0);
  assert.equal(run("--verify").code, 0);
  assert.equal(run("--nonsense").code, 2);

  // the restore script: a backup taken in step with the ledger, then the ledger loses its tail
  const { db } = L.open();
  const b1 = backup(db, L.backups, 7, T0 + 41 * DAY);
  db.close();
  const f = join(L.ledgerDir, "ledger.jsonl");
  writeFileSync(f, `${lines(f).slice(0, -2).join("\n")}\n`);
  let refused = "";
  try {
    execFileSync(process.execPath, ["scripts/restore-backup.js", join(L.backups, b1), join(L.d, "x.db")], { stdio: "pipe", env: { ...process.env, LEDGER_DIR: L.ledgerDir } });
  } catch (e) {
    refused = `${e.stderr}`;
  }
  assert.match(refused, /ahead of the ledger/);
  assert.equal(existsSync(join(L.d, "x.db")), false, "nothing was written");
});

test("ledger content after a full scenario: hashes only, no identifier, email, URL or link secret anywhere", () => {
  const L = scenario();
  const text = readFileSync(join(L.ledgerDir, "ledger.jsonl"), "utf8");
  const stripped = text.replace(/"[0-9a-f]{64}"/g, '""').replace(/"(nonce|id)":"[^"]*"/g, ""); // random ledger id and nonces
  for (const raw of ["u1", "u2", "u3", "u4", "s4", "h1", "h2", "synthetic.example", "@", "copy"]) assert.ok(!stripped.includes(raw), `${raw} must not appear`);
  assert.ok(text.includes(hashId("user", "u1")));
});

test("the recovery drill: restore the OLD backup into a scratch location, reconcile, verify, and compare with the live database", () => {
  const L = scenario();
  const live = L.open();
  const shape = (db) => ({ users: count(db, "users"), scans: count(db, "scans"), live: count(db, "shares", "revoked_at IS NULL AND snapshot IS NOT NULL") });
  const liveShape = shape(live.db);
  live.db.close();
  const scratch = join(L.d, "scratch.db");
  restoreBackup(join(L.backups, L.b0), scratch);
  const sdb = openDb(scratch);
  const ledger = openLedger(L.ledgerDir);
  applyReconcile(sdb, ledger, { now: L.clock.t });
  assert.deepEqual(verifyReconciled(sdb, ledger, L.clock.t), []);
  assert.deepEqual(shape(sdb), liveShape, "after reconcile the old backup holds what the live database holds");
  sdb.close();
});
