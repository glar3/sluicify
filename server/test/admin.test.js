import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../src/db/db.js";
import { run } from "../src/admin.js";

const NOW = Date.UTC(2026, 10, 17, 12);
const DAY = 24 * 60 * 60 * 1000;

function seed() {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO users (id, created_at) VALUES ('u1', ?)").run(NOW);
  db.prepare(
    "INSERT INTO scans (id, user_id, cache_key, url, total, trackers, captured_at, expires_at, snapshot, bytes) VALUES ('s1', 'u1', x'00', 'https://example.test/', 1, 0, ?, ?, '{}', 2)",
  ).run(NOW, NOW + 30 * DAY);
  db.prepare("INSERT INTO shares (id, scan_id, user_id, created_at, expires_at, snapshot) VALUES ('sh1', 's1', 'u1', ?, ?, '{}')").run(NOW, NOW + 7 * DAY);
  return db;
}

test("show-share reports the owner and state, revoke-share wipes the public copy", () => {
  const db = seed();
  assert.equal(JSON.parse(run(["show-share", "sh1"], db, NOW).message).state, "active");
  assert.equal(run(["revoke-share", "sh1"], db, NOW).code, 0);
  assert.equal(JSON.parse(run(["show-share", "sh1"], db, NOW).message).state, "revoked");
  assert.equal(db.prepare("SELECT snapshot FROM shares WHERE id = 'sh1'").get().snapshot, null);
  assert.equal(run(["revoke-share", "sh1"], db, NOW).code, 1, "a second revoke finds nothing live");
  assert.equal(run(["revoke-share", "nope"], db, NOW).code, 1);
});

test("delete-user removes the account and everything it owns", () => {
  const db = seed();
  assert.equal(run(["delete-user", "u1"], db, NOW).code, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM scans").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM shares").get().n, 0);
  assert.equal(run(["delete-user", "u1"], db, NOW).code, 1);
});

test("bad usage prints the help and exits 2", () => {
  const db = seed();
  assert.equal(run([], db).code, 2);
  assert.equal(run(["explode", "x"], db).code, 2);
  assert.match(run(["--help"], db).message, /revoke-share/);
});
