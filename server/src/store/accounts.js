import { createHash, randomBytes, randomUUID } from "node:crypto";
import { tx } from "../db/db.js";
import { intend, settle } from "../ledger.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
export const SESSION_IDLE_MS = 7 * DAY;
export const SESSION_ABSOLUTE_MS = 30 * DAY;
export const FLOW_MS = 10 * 60 * 1000;

export const sha256 = (value) => createHash("sha256").update(value).digest();
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

export class Conflict extends Error {
  status = 409;
}

// ---- Users and linked sign-ins -------------------------------------------

// Sign in with a provider identity: its existing account, or a new one.
// Never matches on email: only (provider, immutable provider user id).
export function signInIdentity(db, { provider, providerUserId, label }, now) {
  return tx(db, () => {
    const found = db
      .prepare("SELECT user_id FROM identities WHERE provider = ? AND provider_user_id = ?")
      .get(provider, providerUserId);
    if (found) {
      db.prepare("UPDATE identities SET label = ? WHERE provider = ? AND provider_user_id = ?").run(
        label,
        provider,
        providerUserId,
      );
      return { userId: found.user_id, created: false };
    }
    const userId = randomUUID();
    db.prepare("INSERT INTO users (id, created_at) VALUES (?, ?)").run(userId, now);
    db.prepare(
      "INSERT INTO identities (provider, provider_user_id, user_id, label, created_at) VALUES (?, ?, ?, ?, ?)",
    ).run(provider, providerUserId, userId, label, now);
    return { userId, created: true };
  });
}

// Add a second sign-in method to an account that is already signed in.
export function linkIdentity(db, userId, { provider, providerUserId, label }, now) {
  tx(db, () => {
    const owner = db
      .prepare("SELECT user_id FROM identities WHERE provider = ? AND provider_user_id = ?")
      .get(provider, providerUserId);
    if (owner && owner.user_id !== userId) {
      throw new Conflict("That account is already linked to a different Sluicify account.");
    }
    if (owner) return; // already linked here
    const sameProvider = db.prepare("SELECT 1 FROM identities WHERE user_id = ? AND provider = ?").get(userId, provider);
    if (sameProvider) throw new Conflict("This account already has one of those linked. Unlink it first.");
    db.prepare(
      "INSERT INTO identities (provider, provider_user_id, user_id, label, created_at) VALUES (?, ?, ?, ?, ?)",
    ).run(provider, providerUserId, userId, label, now);
  });
}

export function unlinkIdentity(db, userId, provider) {
  tx(db, () => {
    const { n } = db.prepare("SELECT count(*) n FROM identities WHERE user_id = ?").get(userId);
    const has = db.prepare("SELECT 1 FROM identities WHERE user_id = ? AND provider = ?").get(userId, provider);
    if (!has) throw Object.assign(new Error("Not linked"), { status: 404 });
    if (n <= 1) throw new Conflict("You can't remove your only way to sign in.");
    db.prepare("DELETE FROM identities WHERE user_id = ? AND provider = ?").run(userId, provider);
  });
}

export function getUser(db, userId) {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  if (!user) return null;
  const identities = db
    .prepare("SELECT provider, label, created_at FROM identities WHERE user_id = ? ORDER BY created_at")
    .all(userId);
  return { ...user, identities };
}

// Cascades to identities, sessions, scans and shares in one statement.
export function deleteUser(db, userId) {
  intend(db, "user_purged", userId);
  const done = db.prepare("DELETE FROM users WHERE id = ?").run(userId).changes > 0;
  settle(db);
  return done;
}

// ---- Sessions --------------------------------------------------------------
// The cookie holds a random token; only its hash is stored, so a leaked
// database (or backup) can't be used to sign in.

export function createSession(db, userId, now) {
  const token = randomToken();
  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, idle_expires_at, absolute_expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(sha256(token), userId, now, now, now + SESSION_IDLE_MS, now + SESSION_ABSOLUTE_MS);
  return token;
}

export function findSession(db, token, now) {
  if (!token) return null;
  const hash = sha256(token);
  const row = db
    .prepare("SELECT * FROM sessions WHERE token_hash = ? AND idle_expires_at > ? AND absolute_expires_at > ?")
    .get(hash, now, now);
  if (!row) return null;
  // Slide the idle deadline, at most once an hour to keep writes rare.
  if (now - row.last_seen_at > HOUR) {
    db.prepare("UPDATE sessions SET last_seen_at = ?, idle_expires_at = min(?, absolute_expires_at) WHERE token_hash = ?").run(
      now,
      now + SESSION_IDLE_MS,
      hash,
    );
  }
  return { userId: row.user_id, hash, createdAt: row.created_at };
}

export const deleteSession = (db, token) => db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
export const deleteUserSessions = (db, userId) => db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
export const countSessions = (db, userId, now) =>
  db
    .prepare("SELECT count(*) n FROM sessions WHERE user_id = ? AND idle_expires_at > ? AND absolute_expires_at > ?")
    .get(userId, now, now).n;

// ---- Sign-ins in progress -------------------------------------------------

export function createFlow(db, { state, browser, provider, purpose, linkUserId, codeVerifier, nonce, returnTo }, now) {
  db.prepare(
    `INSERT INTO login_flows (state_hash, browser_hash, provider, purpose, link_user_id, code_verifier, nonce, expires_at, return_to)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(sha256(state), sha256(browser), provider, purpose, linkUserId ?? null, codeVerifier, nonce ?? null, now + FLOW_MS, returnTo ?? null);
}

// Single use: the flow is deleted whether or not the checks pass.
export function consumeFlow(db, { state, browser, provider }, now) {
  if (!state || !browser) return null;
  const flow = db.prepare("DELETE FROM login_flows WHERE state_hash = ? RETURNING *").get(sha256(state));
  if (!flow || flow.expires_at <= now || flow.provider !== provider) return null;
  if (!sha256(browser).equals(Buffer.from(flow.browser_hash))) return null;
  return flow;
}
