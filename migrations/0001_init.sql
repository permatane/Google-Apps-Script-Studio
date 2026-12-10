CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, owner TEXT NOT NULL, token TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_exp ON sessions(expires);
CREATE TABLE IF NOT EXISTS projects (owner TEXT NOT NULL, script_id TEXT NOT NULL, title TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(owner,script_id));
CREATE TABLE IF NOT EXISTS backups (id TEXT PRIMARY KEY, owner TEXT NOT NULL, script_id TEXT NOT NULL, created INTEGER NOT NULL, chunks INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS backup_owner ON backups(owner,script_id,created DESC);
CREATE TABLE IF NOT EXISTS backup_chunks (backup_id TEXT NOT NULL REFERENCES backups(id) ON DELETE CASCADE, part INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(backup_id,part));