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

-- Private copies explicitly saved from chat.
CREATE TABLE IF NOT EXISTS ui_artifacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    artifact_id TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    title TEXT NOT NULL,
    kind TEXT NOT NULL,
    favorite INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 1,
    versions_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ui_artifacts_owner ON ui_artifacts(user_id, updated_at DESC);

UPDATE _schema_version SET version = 36;
