-- Schema v33: match folders first, then path ascending within each folder listing.
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_kb_dir_path
    ON knowledge_documents(kb_id, is_dir DESC, path);

-- Global thread search: projection generation/write_version, search meta/lease, activation, state and outbox.

ALTER TABLE thread_history_projection
  ADD COLUMN generation INTEGER NOT NULL DEFAULT 1;
ALTER TABLE thread_history_projection
  ADD COLUMN write_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS search_index_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS search_worker_lease (
  lease_name  TEXT PRIMARY KEY,
  owner       TEXT,
  token       TEXT,
  lease_until INTEGER
);
INSERT OR IGNORE INTO search_worker_lease(lease_name) VALUES ('search_index_worker');

CREATE TABLE IF NOT EXISTS search_user_activation (
  user_id      INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  activated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS search_thread_state (
  thread_id          TEXT PRIMARY KEY REFERENCES threads(thread_id) ON DELETE CASCADE,
  build_epoch        INTEGER NOT NULL DEFAULT 0,
  indexed_generation INTEGER NOT NULL DEFAULT 0,
  indexed_max_seq    INTEGER NOT NULL DEFAULT 0,
  title_synced_at    INTEGER NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'pending',
  error              TEXT,
  updated_at         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_search_thread_state_status
  ON search_thread_state(status, build_epoch);

CREATE TABLE IF NOT EXISTS search_index_outbox (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  op          TEXT NOT NULL,
  thread_id   TEXT,
  agent_id    TEXT,
  user_id     INTEGER,
  generation  INTEGER NOT NULL DEFAULT 0,
  seq_start   INTEGER NOT NULL DEFAULT 0,
  seq_end     INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_search_outbox_thread
  ON search_index_outbox(thread_id) WHERE thread_id IS NOT NULL;

UPDATE _schema_version SET version = 33;
