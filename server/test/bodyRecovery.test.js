import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db/db.js";
import { backup, restoreBackup } from "../src/db/maintenance.js";
import { applyReconcile } from "../src/db/reconcile.js";
import { attachLedger, bootstrapLedger, hashId, openLedger, record, settle } from "../src/ledger.js";
import { createRecovery } from "../src/recovery.js";
import { createBodyService } from "../src/bodies/service.js";
import { parseFixtureHosts } from "../src/scanner/captureBoundary.js";
import { deleteScan } from "../src/store/scans.js";
import { RECOVERY_DAYS, restoreIfPending, scheduleDeletion } from "../src/store/profile.js";
import { purgeDeletedUsers } from "../src/store/profile.js";
import { config as baseConfig } from "../src/config.js";

// What happens to saved response text when OLD STATE comes back: an older database backup, or an older copy of the body
// store's own files. Synthetic data, disposable directories, the real restore and reconcile code.

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 18, 12);
const SECRET = "FAKE-RECOVERY-SECRET-77";
const text = (n) => `/* ${SECRET} ${n} */ window.v = ${n};\n`;
const sid = (c) => String(c).repeat(22).slice(0, 22);
const kept = (n = 1) => ({ bodies: Array.from({ length: n }, (_, i) => ({ url: `https://fx.test/a${i}.js`, type: "script", mime: "application/javascript", bytes: Buffer.byteLength(text(i)), text: text(i) })), bodiesStatus: { state: "captured", reason: null, skipped: {}, requests: [] } });

function lab() {
  const d = mkdtempSync(join(tmpdir(), "sluicify-brec-"));
  for (const x of ["data", "ledger", "bodies", "keys"]) mkdirSync(join(d, x));
  const clock = { t: T0 };
  const file = join(d, "data", "sluicify.db");
  const dirs = { ledger: join(d, "ledger"), bodies: join(d, "bodies"), keys: join(d, "keys"), backups: join(d, "data", "backups") };
  const cfg = { ...baseConfig, bodies: { requested: "synthetic", mode: "synthetic", fixtureHosts: parseFixtureHosts("fx.test").hosts, rejectedHosts: [], storeDir: dirs.bodies, keyDir: dirs.keys, globalMaxBytes: 64 * 1024 * 1024 } };
  const open = () => {
    const db = openDb(file);
    const ledger = openLedger(dirs.ledger, { now: () => clock.t });
    attachLedger(db, ledger);
    bootstrapLedger(db, ledger);
    settle(db);
    const recovery = createRecovery(db, ledger);
    const bodies = createBodyService({ config: cfg, db, now: () => clock.t });
    return { db, ledger, recovery, bodies, close: () => (bodies.close(), db.close()) };
  };
  return { d, clock, file, dirs, open };
}
function seed(db) {
  for (const u of ["u1", "u2"]) db.prepare("INSERT INTO users (id, created_at) VALUES (?, ?)").run(u, T0);
  for (const [id, user] of [["a", "u1"], ["b", "u1"], ["c", "u2"], ["d", "u2"]]) {
    db.prepare("INSERT INTO scans (id, user_id, cache_key, url, total, trackers, captured_at, expires_at, snapshot, bytes) VALUES (?, ?, x'00', 'https://fx.test/', 1, 0, ?, ?, '{}', 2)").run(sid(id), user, T0, T0 + 90 * DAY);
  }
}
const keep = (s, user, scan, n = 1) => s.bodies.saveFromScan({ userId: user, scanId: sid(scan), ...kept(n) });
// What a volume snapshot of the body store would hold: the store's files at one moment (checkpointed first).
function snapshot(s, dirs) {
  s.bodies.sweep();
  const copy = mkdtempSync(join(tmpdir(), "sluicify-snap-"));
  copyFileSync(join(dirs.bodies, "bodies.db"), join(copy, "bodies.db"));
  return copy;
}
function putBack(s, dirs, copy, reopen) {
  s.close();
  for (const f of readdirSync(dirs.bodies)) rmSync(join(dirs.bodies, f), { force: true });
  copyFileSync(join(copy, "bodies.db"), join(dirs.bodies, "bodies.db"));
  return reopen();
}

test("an owner's deletion of saved responses is written to the ledger first, by hash, and the store obeys it", () => {
  const L = lab();
  const s = L.open();
  seed(s.db);
  keep(s, "u1", "a", 2);
  assert.equal(s.bodies.list("u1", sid("a")).length, 2);
  const before = s.ledger.read().records.length;
  s.bodies.deleteBodies("u1", sid("a"));
  const recs = s.ledger.read().records;
  assert.equal(recs.length, before + 1);
  const last = recs[recs.length - 1];
  assert.equal(last.type, "bodies_deleted");
  assert.equal(last.h, hashId("scan", sid("a")));
  assert.ok(!readFileSync(s.ledger.file, "utf8").includes(sid("a")), "the ledger never holds the scan id, only its hash");
  assert.equal(s.bodies.list("u1", sid("a")).length, 0);
  assert.equal(s.bodies.report("u1", sid("a")).state, "deleted");
  assert.equal(Number(s.db.prepare("SELECT value FROM meta WHERE key = 'ledger_applied_seq'").get().value), last.seq, "and the database's applied position moved with it");
  assert.equal(s.recovery.refresh().locked, false);
  s.close();
});

test("restoring an older copy of the body store's own files cannot bring a deleted response back", () => {
  for (const [name, decide] of [
    ["the owner deleted its saved responses", (s) => s.bodies.deleteBodies("u1", sid("a"))],
    ["the scan was deleted", (s) => (deleteScan(s.db, "u1", sid("a")), settle(s.db), s.bodies.deleteScan(sid("a")))],
    ["the account was deleted for good", (s) => (s.db.prepare("DELETE FROM users WHERE id = 'u1'").run(), s.db.prepare("INSERT INTO ledger_outbox (nonce, type, id, extra) VALUES ('n1', 'user_purged', 'u1', '{}')").run(), settle(s.db), s.bodies.deleteUser("u1", { permanent: true }))],
    ["the account asked to be deleted", (s) => (scheduleDeletion(s.db, "u1", T0), s.bodies.deleteUser("u1"))],
  ]) {
    const L = lab();
    let s = L.open();
    seed(s.db);
    keep(s, "u1", "a");
    keep(s, "u2", "c");
    const snap = snapshot(s, L.dirs); // the old copy: both bodies present
    decide(s);
    assert.equal(s.bodies.store.stats().rows, 1, `${name}: only the other account's body is left`);
    s = putBack(s, L.dirs, snap, L.open); // the old files come back
    // Before any sweep has run: the store's files hold the old row, but reading it is refused.
    assert.equal(s.bodies.list("u1", sid("a")).length, 0, `${name}: not listed`);
    assert.equal(s.bodies.read("u1", sid("a"), 0), null, `${name}: not readable`);
    assert.equal(s.bodies.report("u1", sid("a")).state, "deleted", `${name}: the record says deleted, whatever the old copy held`);
    assert.equal(s.bodies.read("u2", sid("c"), 0).text, text(0), `${name}: the other account's body is untouched`);
    assert.equal(s.bodies.sweep().ledger >= 1, true, `${name}: the sweep removes the revived row`);
    assert.equal(s.bodies.report("u1", sid("a")).state, "none", `${name}: and its record`);
    assert.equal(s.bodies.store.stats().rows, 1);
    s.close();
  }
});

test("a deletion that was only half done is finished at the next start (the ledger is written before the act)", () => {
  const L = lab();
  let s = L.open();
  seed(s.db);
  keep(s, "u1", "a");
  record(s.db, "bodies_deleted", sid("a")); // the process died right after recording, before deleting
  s.close();
  s = L.open();
  assert.equal(s.bodies.read("u1", sid("a"), 0), null, "not readable even before the start-up sweep");
  assert.equal(s.bodies.sweep().ledger, 1);
  assert.equal(s.bodies.store.stats().rows, 0);
  s.close();
});

test("a cancelled deletion request does not block the account's responses", () => {
  const L = lab();
  const s = L.open();
  seed(s.db);
  keep(s, "u1", "a");
  scheduleDeletion(s.db, "u1", T0 + 1000);
  assert.equal(s.bodies.read("u1", sid("a"), 0), null, "while the deletion is pending nothing is shown");
  assert.ok(restoreIfPending(s.db, "u1"));
  assert.equal(s.bodies.read("u1", sid("a"), 0).text, text(0), "cancelled: the body (still unexpired) is readable again");
  s.close();
});

test("expired responses stay expired when an old copy of the store is put back", () => {
  const L = lab();
  let s = L.open();
  seed(s.db);
  keep(s, "u1", "a");
  const snap = snapshot(s, L.dirs);
  L.clock.t = T0 + DAY + 1000; // the day passes
  s = putBack(s, L.dirs, snap, L.open);
  assert.equal(s.bodies.read("u1", sid("a"), 0), null, "the expiry time is inside the row: the old copy cannot extend it");
  assert.equal(s.bodies.report("u1", sid("a")).state, "expired");
  assert.equal(s.bodies.sweep().expired, 1);
  s.close();
});

test("a ledger that cannot be read blocks every response (fail closed) and the sweep leaves nothing", () => {
  const L = lab();
  const s = L.open();
  seed(s.db);
  keep(s, "u1", "a");
  assert.ok(s.bodies.read("u1", sid("a"), 0));
  writeFileSync(s.ledger.file, "not a ledger\n"); // damaged
  assert.equal(s.bodies.read("u1", sid("a"), 0), null);
  assert.deepEqual(s.bodies.list("u1", sid("a")), []);
  assert.equal(s.recovery.refresh().locked, true, "and the database itself is locked");
  assert.equal(s.bodies.saveFromScan({ userId: "u1", scanId: sid("b"), ...kept() }).saved, 0, "nothing new is kept either");
  const stop = s.bodies.startMaintenance(s.recovery.isLocked);
  stop();
  assert.equal(s.bodies.store.stats().rows, 0, "a locked database holds no bodies");
  s.close();
});

test("restoring an OLDER DATABASE backup: locked, bodies purged, reconcile re-applies the deletions, nothing is revived", () => {
  const L = lab();
  let s = L.open();
  seed(s.db);
  keep(s, "u1", "a");
  keep(s, "u1", "b");
  const b0 = backup(s.db, L.dirs.backups, 7, T0); // the backup is taken now, with both scans alive
  const backupBytes = readFileSync(join(L.dirs.backups, b0));
  assert.ok(!backupBytes.includes(SECRET), "the backup file holds no response text");
  for (const f of readdirSync(L.dirs.keys)) assert.ok(!backupBytes.includes(readFileSync(join(L.dirs.keys, f))), "and none of the key ring");
  // afterwards: scan a is deleted, scan b's saved responses are deleted
  L.clock.t = T0 + 2 * DAY;
  deleteScan(s.db, "u1", sid("a"));
  settle(s.db);
  s.bodies.deleteScan(sid("a"));
  s.bodies.deleteBodies("u1", sid("b"));
  keep(s, "u2", "c"); // another account's later capture
  s.close();

  restoreBackup(join(L.dirs.backups, b0), L.file, { overwrite: true }); // the old database state comes back
  s = L.open();
  assert.equal(s.recovery.status().locked, true, "behind the ledger: the database serves nothing");
  assert.equal(s.recovery.status().code, "behind");
  const stop = s.bodies.startMaintenance(s.recovery.isLocked);
  stop();
  assert.equal(s.bodies.store.stats().rows, 0, "while locked, every body is purged (they are ephemeral)");
  assert.equal(s.bodies.read("u1", sid("a"), 0), null);
  assert.equal(s.bodies.read("u1", sid("b"), 0), null);

  const result = applyReconcile(s.db, s.ledger, { now: L.clock.t });
  assert.equal(result.applied, true);
  assert.equal(s.recovery.refresh().locked, false, "verified: the lock lifts");
  assert.equal(s.db.prepare("SELECT count(*) n FROM scans WHERE id = ?").get(sid("a")).n, 0, "the deleted scan is gone again");
  assert.equal(s.bodies.read("u1", sid("a"), 0), null);
  assert.equal(s.bodies.read("u1", sid("b"), 0), null, "scan b is back in the database but its deleted responses are not");
  assert.equal(s.bodies.report("u1", sid("b")).state, "none", "the purge removed its record too");
  // and the facility works again for new scans
  assert.equal(keep(s, "u2", "d").state, "saved");
  assert.equal(s.bodies.read("u2", sid("d"), 0).text, text(0));
  s.close();
});

test("the body store and key ring are outside the database, its backups and the ledger, and a backup carries neither", () => {
  const L = lab();
  const s = L.open();
  seed(s.db);
  keep(s, "u1", "a");
  const name = backup(s.db, L.dirs.backups, 7, T0);
  const all = readdirSync(L.dirs.backups);
  assert.deepEqual(all, [name], "the backup directory holds the database backup and nothing else");
  assert.ok(!readFileSync(join(L.dirs.backups, name)).includes(SECRET));
  assert.ok(!readFileSync(s.ledger.file, "utf8").includes(SECRET), "nor does the ledger");
  for (const dir of [L.dirs.bodies, L.dirs.keys]) {
    for (const other of [join(L.d, "data"), L.dirs.backups, L.dirs.ledger]) assert.ok(!dir.startsWith(other) && !other.startsWith(dir), `${dir} is apart from ${other}`);
  }
  s.close();
});

test("scans and accounts purged by the ordinary expiry sweep are swept from the store too", () => {
  const L = lab();
  const s = L.open();
  seed(s.db);
  keep(s, "u1", "a");
  keep(s, "u2", "c");
  scheduleDeletion(s.db, "u1", T0);
  s.bodies.deleteUser("u1");
  L.clock.t = T0 + (RECOVERY_DAYS + 1) * DAY;
  purgeDeletedUsers(s.db, L.clock.t); // the account's recovery window ends: it is purged, scans and all
  settle(s.db);
  const swept = s.bodies.sweep();
  assert.equal(s.bodies.store.stats().rows, 0, JSON.stringify(swept));
  s.close();
});
