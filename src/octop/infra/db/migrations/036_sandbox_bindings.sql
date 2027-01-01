-- Schema v36: persist sandbox IDs and serialize bind/create with a row lease.

CREATE TABLE IF NOT EXISTS sandbox_bindings (
  bind_key    TEXT PRIMARY KEY,
  sandbox_id  TEXT NOT NULL DEFAULT '',
  lease_owner TEXT,
  lease_token TEXT,
  lease_until INTEGER,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS thread_swarm_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL UNIQUE,
  thread_id TEXT NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
  board_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_thread_swarm_runs_thread ON thread_swarm_runs(thread_id);

UPDATE _schema_version SET version = 36;
