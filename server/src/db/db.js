import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MIGRATIONS = fileURLToPath(new URL("./migrations/", import.meta.url));

// The one durable store: a SQLite file on the data volume. One process
// writes it; WAL lets reads carry on during a write.
export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA secure_delete = ON; -- overwrite deleted rows in the file
  `);
  migrate(db);
  return db;
}

// The schema version this build of the app writes (how many migration files it ships).
export const schemaVersion = () => readdirSync(MIGRATIONS).filter((f) => /^\d{3}-.+\.sql$/.test(f)).length;

// Files named 001-*.sql, 002-*.sql… applied in order, each in a transaction,
// tracked by PRAGMA user_version.
export function migrate(db) {
  const files = readdirSync(MIGRATIONS).filter((f) => /^\d{3}-.+\.sql$/.test(f)).sort();
  const current = db.prepare("PRAGMA user_version").get().user_version;
  if (current > files.length) {
    throw new Error(`Database is at version ${current}, newer than this app (${files.length}). Refusing to start.`);
  }
  files.slice(current).forEach((file, i) => {
    tx(db, () => {
      db.exec(readFileSync(MIGRATIONS + file, "utf8"));
      db.exec(`PRAGMA user_version = ${current + i + 1}`);
    });
  });
}

export function tx(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function dbBytes(db) {
  const { page_count } = db.prepare("PRAGMA page_count").get();
  const { page_size } = db.prepare("PRAGMA page_size").get();
  return page_count * page_size;
}
