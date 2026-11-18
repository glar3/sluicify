-- Private organisation of saved scans: an optional name, and one group per scan.
-- Neither is ever copied into a share link or any public response, and neither
-- changes when a scan is deleted (expires_at is untouched).

CREATE TABLE scan_groups (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX scan_groups_name ON scan_groups (user_id, lower(name));

ALTER TABLE scans ADD COLUMN name TEXT;
-- Deleting a group leaves its scans in place, ungrouped.
ALTER TABLE scans ADD COLUMN group_id TEXT REFERENCES scan_groups(id) ON DELETE SET NULL;
CREATE INDEX scans_group ON scans (group_id);
