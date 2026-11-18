-- A private name for a share link, set by its owner ("For security review").
-- It is never copied into the public snapshot or any /api/shared response.
ALTER TABLE shares ADD COLUMN name TEXT;
