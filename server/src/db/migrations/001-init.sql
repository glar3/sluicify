-- Accounts, sessions, saved scans and shares. Times are integer milliseconds
-- since the epoch from the server clock. See docs/devel/plans/accounts-and-sharing.md.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  created_at    INTEGER NOT NULL,
  fresh_seconds INTEGER NOT NULL DEFAULT 3600,
  history_days  INTEGER NOT NULL DEFAULT 30,
  share_hours   INTEGER NOT NULL DEFAULT 168
);

-- One row per linked sign-in. Keyed by the provider's immutable user id;
-- label (email or username) is display only and never used for matching.
CREATE TABLE identities (
  provider         TEXT NOT NULL CHECK (provider IN ('google', 'github')),
  provider_user_id TEXT NOT NULL,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label            TEXT,
  created_at       INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_user_id),
  UNIQUE (user_id, provider)
);

-- Only a SHA-256 of the cookie value is stored.
CREATE TABLE sessions (
  token_hash          BLOB PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at          INTEGER NOT NULL,
  last_seen_at        INTEGER NOT NULL,
  idle_expires_at     INTEGER NOT NULL,
  absolute_expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

-- A sign-in in progress: single use, bound to the browser that started it.
CREATE TABLE login_flows (
  state_hash    BLOB PRIMARY KEY,
  browser_hash  BLOB NOT NULL,
  provider      TEXT NOT NULL,
  purpose       TEXT NOT NULL CHECK (purpose IN ('login', 'link')),
  link_user_id  TEXT REFERENCES users(id) ON DELETE CASCADE,
  code_verifier TEXT NOT NULL,
  nonce         TEXT,
  expires_at    INTEGER NOT NULL
);

-- One row per completed scan; a rescan is a new row. The unredacted target
-- URL is never stored, only its hash in cache_key.
CREATE TABLE scans (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cache_key   BLOB NOT NULL,
  url         TEXT NOT NULL,
  grade       TEXT,
  total       INTEGER NOT NULL,
  trackers    INTEGER NOT NULL,
  captured_at INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  snapshot    TEXT NOT NULL,
  screenshot  BLOB,
  bytes       INTEGER NOT NULL
);
CREATE INDEX scans_cache   ON scans (user_id, cache_key, captured_at DESC);
CREATE INDEX scans_list    ON scans (user_id, captured_at DESC);
CREATE INDEX scans_expires ON scans (expires_at);

-- A frozen public copy. Revoking or expiring wipes snapshot/screenshot and
-- keeps a tombstone (so viewers see "revoked"/"expired") until the scan goes.
CREATE TABLE shares (
  id         TEXT PRIMARY KEY,
  scan_id    TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  snapshot   TEXT,
  screenshot BLOB
);
CREATE INDEX shares_owner   ON shares (user_id, created_at DESC);
CREATE INDEX shares_scan    ON shares (scan_id);
CREATE INDEX shares_expires ON shares (expires_at);
