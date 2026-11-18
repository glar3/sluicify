// Runs INSIDE the app container, on its real /data volume (the disposable verify volume, never a real one).
// Seeds SYNTHETIC rows, takes a backup with the app's own code, then restores it with the shipped
// restore script into a new file, and checks the rows, the refusal cases and a damaged copy.
import { execFileSync } from "node:child_process";
import { copyFileSync, openSync, readSync, closeSync, writeFileSync, existsSync } from "node:fs";
import { openDb, schemaVersion } from "/app/server/src/db/db.js";
import { backup, verifyBackup } from "/app/server/src/db/maintenance.js";

const results = [];
const note = (name, expect, got) => {
  const ok = JSON.stringify(expect) === JSON.stringify(got);
  results.push(ok);
  console.log(JSON.stringify({ name, expect, got, ok }));
};
const run = (...args) => {
  try {
    execFileSync(process.execPath, ["/app/server/scripts/restore-backup.js", ...args], { stdio: "pipe" });
    return 0;
  } catch (e) {
    return e.status;
  }
};

const now = Date.UTC(2026, 10, 10, 12); // an earlier day, so it is a new backup file rather than the one made at start-up
const db = openDb("/data/sluicify.db"); // the live database the running app is using (WAL: a second connection is safe)
db.prepare("INSERT OR IGNORE INTO users (id, created_at) VALUES ('SYNTHETIC-1', ?), ('SYNTHETIC-2', ?)").run(now, now);
for (const id of ["SYNTHETIC-A", "SYNTHETIC-B"]) {
  db.prepare("INSERT OR IGNORE INTO scans (id, user_id, cache_key, url, total, trackers, captured_at, expires_at, snapshot, bytes) VALUES (?, 'SYNTHETIC-1', x'00', 'https://synthetic.example/', 1, 0, ?, ?, '{}', 2)").run(id, now, now + 86400000);
}
const file = `/data/backups/${backup(db, "/data/backups", 7, now)}`;
note("a backup is taken by the app's own code and verifies", null, verifyBackup(file, schemaVersion()));

note("restore into a new file succeeds", 0, run(file, "/data/restored-check.db"));
const copy = openDb("/data/restored-check.db");
const rows = (d, t, where = "1=1") => d.prepare(`SELECT count(*) n FROM ${t} WHERE ${where}`).get().n;
note("the restored copy has the synthetic users", 2, rows(copy, "users", "id LIKE 'SYNTHETIC-%'"));
note("the restored copy has the synthetic scans", 2, rows(copy, "scans", "id LIKE 'SYNTHETIC-%'"));
note("the restored copy passes SQLite's integrity check", "ok", copy.prepare("PRAGMA integrity_check").get().integrity_check);
copy.close();

// a change after the backup does not come back from it
db.prepare("DELETE FROM scans WHERE id = 'SYNTHETIC-B'").run();
note("restore refuses to overwrite an existing database", 1, run(file, "/data/restored-check.db"));
note("restore overwrites only with --replace", 0, run(file, "/data/restored-check.db", "--replace"));

// a damaged copy: first 5000 bytes only
const fd = openSync(file, "r");
const buf = Buffer.alloc(5000);
readSync(fd, buf, 0, 5000, 0);
closeSync(fd);
writeFileSync("/data/damaged.db", buf);
note("a truncated backup is refused", 1, run("/data/damaged.db", "/data/never-written.db"));
note("and nothing was written for it", false, existsSync("/data/never-written.db"));
writeFileSync("/data/notdb.db", "not a database");
note("a file that is not a database is refused", 1, run("/data/notdb.db", "/data/never-written.db"));
copyFileSync(file, "/data/ok-copy.db");
db.close();

const bad = results.filter((x) => !x).length;
console.log(JSON.stringify({ summary: true, total: results.length, failed: bad }));
process.exit(bad ? 1 : 0);
