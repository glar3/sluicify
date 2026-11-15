-- Display names, onboarding answers, preferences, recoverable deletion.
-- See docs/devel/plans/onboarding-and-account-experience.md.

ALTER TABLE users ADD COLUMN display_name TEXT;
ALTER TABLE users ADD COLUMN onboarded_at INTEGER;          -- welcome finished or skipped
ALTER TABLE users ADD COLUMN prefs TEXT NOT NULL DEFAULT '{}';
-- Deletion the person chose to keep recoverable for a few days. While set,
-- the account has no sessions and no live shares; signing in restores it.
ALTER TABLE users ADD COLUMN deleted_at INTEGER;
ALTER TABLE users ADD COLUMN purge_at INTEGER;
CREATE INDEX users_purge ON users (purge_at) WHERE purge_at IS NOT NULL;

-- Answers to the welcome questions. Used only to improve Sluicify and to
-- greet the person; deleted with the account.
CREATE TABLE onboarding (
  user_id       TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  found_via     TEXT CHECK (found_via IN ('friend', 'search', 'social', 'news', 'other', 'none')),
  found_other   TEXT,
  purpose       TEXT CHECK (purpose IN ('check', 'debug', 'research', 'media', 'curious', 'other')),
  purpose_other TEXT,
  completed_at  INTEGER,
  skipped_at    INTEGER,
  tour_state    TEXT NOT NULL DEFAULT '{}'
);

-- Where to send someone after a sign-in (an allowlisted local path).
ALTER TABLE login_flows ADD COLUMN return_to TEXT;
