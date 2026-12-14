CREATE TABLE IF NOT EXISTS project_locks (
  script_id TEXT PRIMARY KEY,
  lock_token TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS project_locks_exp ON project_locks(expires);
