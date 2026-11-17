import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { openDb } from "./db/db.js";
import { deleteUser } from "./store/accounts.js";
import { revokeShare } from "./store/shares.js";

// Owner tools for abuse reports and privacy requests. They change the live database,
// so there is no web route for them: run them on the server.
//   docker compose exec app node src/admin.js revoke-share <id>
const HELP = `Usage: node src/admin.js <command> <id>

  show-share <id>     Who owns a share link and what state it is in
  revoke-share <id>   Turn a share link off now and wipe its public copy
  delete-user <id>    Delete an account at once, with its scans, shares and sign-ins (no recovery window)

A share id is the part after the # in a share link. A user id is shown by show-share.
In Docker: docker compose exec app node src/admin.js revoke-share <id>`;

export function showShare(db, id, now = Date.now()) {
  const row = db
    .prepare("SELECT id, user_id, created_at, expires_at, revoked_at, snapshot IS NOT NULL AS has_data FROM shares WHERE id = ?")
    .get(id);
  if (!row) return null;
  const state = row.revoked_at ? "revoked" : row.expires_at <= now || !row.has_data ? "expired" : "active";
  return { id: row.id, userId: row.user_id, state, createdAt: new Date(row.created_at).toISOString(), expiresAt: new Date(row.expires_at).toISOString() };
}

export function revokeAnyShare(db, id, now = Date.now()) {
  const row = db.prepare("SELECT user_id FROM shares WHERE id = ?").get(id);
  return row ? revokeShare(db, row.user_id, id, now) : false;
}

export const deleteAnyUser = deleteUser;

// Returns { code, message }: 0 = done, 1 = nothing matched, 2 = bad usage.
export function run(argv, db, now = Date.now()) {
  const [command, id] = argv;
  if (!command || !id || command === "--help") return { code: command === "--help" ? 0 : 2, message: HELP };
  if (command === "show-share") {
    const found = showShare(db, id, now);
    return found ? { code: 0, message: JSON.stringify(found, null, 2) } : { code: 1, message: "No share with that id." };
  }
  if (command === "revoke-share") {
    return revokeAnyShare(db, id, now)
      ? { code: 0, message: "Share revoked and its public copy wiped." }
      : { code: 1, message: "No live share with that id (it may already be revoked)." };
  }
  if (command === "delete-user") {
    return deleteAnyUser(db, id) ? { code: 0, message: "Account deleted." } : { code: 1, message: "No user with that id." };
  }
  return { code: 2, message: HELP };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "--help" || args.length < 2) {
    console.log(HELP);
    process.exit(args[0] === "--help" ? 0 : 2);
  }
  const db = openDb(join(config.dataDir, "sluicify.db"));
  const { code, message } = run(args, db);
  if (code === 0 && args[0] !== "show-share") console.log(JSON.stringify({ event: "admin", command: args[0], id: args[1] }));
  console.log(message);
  db.close();
  process.exit(code);
}
