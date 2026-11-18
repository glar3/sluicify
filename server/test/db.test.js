import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb, schemaVersion } from "../src/db/db.js";
import { backup, cleanup } from "../src/db/maintenance.js";

const tempDir = () => mkdtempSync(join(tmpdir(), "sluicify-"));

function seed(db, { scanExpires, shareExpires }) {
  db.prepare("INSERT INTO users (id, created_at) VALUES ('u1', 0)").run();
  db.prepare(
    `INSERT INTO scans (id, user_id, cache_key, url, total, trackers, captured_at, expires_at, snapshot, bytes)
     VALUES ('s1', 'u1', x'00', 'https://a.test/', 1, 0, 0, ?, '{}', 2)`,
  ).run(scanExpires);
  db.prepare(
    "INSERT INTO shares (id, scan_id, user_id, created_at, expires_at, snapshot) VALUES ('h1', 's1', 'u1', 0, ?, '{}')",
  ).run(shareExpires);
}

test("data survives closing and reopening the database file", () => {
  const file = join(tempDir(), "sluicify.db");
  let db = openDb(file);
  seed(db, { scanExpires: 100, shareExpires: 50 });
  db.close();
  db = openDb(file); // a restart: migrations don't rerun or wipe anything
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, schemaVersion());
  assert.equal(db.prepare("SELECT count(*) n FROM scans").get().n, 1);
  assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
  db.close();
});

test("a database newer than the app is refused", () => {
  const file = join(tempDir(), "sluicify.db");
  const db = openDb(file);
  db.exec("PRAGMA user_version = 99");
  db.close();
  assert.throws(() => openDb(file), /newer than this app/);
});

test("cleanup wipes expired shares to tombstones, then removes expired scans with their shares", () => {
  const db = openDb(":memory:");
  seed(db, { scanExpires: 100, shareExpires: 50 });

  assert.deepEqual(cleanup(db, 49), { accounts: 0, scans: 0, shares: 0, sessions: 0, flows: 0 });
  assert.equal(cleanup(db, 50).shares, 1);
  const share = db.prepare("SELECT snapshot FROM shares WHERE id = 'h1'").get();
  assert.equal(share.snapshot, null);

  assert.equal(cleanup(db, 100).scans, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM shares").get().n, 0);
});

test("backup writes one copy a day and keeps only the newest ones", () => {
  const db = openDb(":memory:");
  const dir = tempDir();
  for (const day of ["2026-01-01", "2026-01-02", "2026-01-03"]) writeFileSync(join(dir, `sluicify-${day}.db`), "");
  writeFileSync(join(dir, "notes.txt"), "not a backup");

  backup(db, dir, 2, Date.parse("2026-01-04T12:00:00Z"));
  assert.deepEqual(readdirSync(dir).sort(), ["notes.txt", "sluicify-2026-01-03.db", "sluicify-2026-01-04.db"]);
  const copy = openDb(join(dir, "sluicify-2026-01-04.db"));
  assert.equal(copy.prepare("SELECT count(*) n FROM users").get().n, 0);
  copy.close();
});
