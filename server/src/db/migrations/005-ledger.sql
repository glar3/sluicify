-- Support for the decision ledger (see src/ledger.js). Additive: nothing existing is changed.
--   meta           small key/value facts about this database: the ledger it belongs to and how far into it
--                  this database has applied.
--   ledger_outbox  decisions made but not yet written to the ledger. Emptied as soon as they are written.
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE ledger_outbox (
  nonce TEXT PRIMARY KEY,
  type  TEXT NOT NULL,
  id    TEXT NOT NULL,
  extra TEXT NOT NULL DEFAULT '{}'
);
