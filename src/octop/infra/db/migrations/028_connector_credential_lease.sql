-- Schema v28: connector credential leases, cron run history, pending approvals, care generation.
-- migrate.py applies this through idempotent helpers. SQLite ALTER is not replay-safe.

ALTER TABLE connectors ADD COLUMN cred_lease_owner TEXT;
ALTER TABLE connectors ADD COLUMN cred_lease_token TEXT;
ALTER TABLE connectors ADD COLUMN cred_lease_until INTEGER;
ALTER TABLE cron_jobs ADD COLUMN knowledge_base_ids TEXT NOT NULL DEFAULT '[]';

CREATE TABLE IF NOT EXISTS cron_runs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id       TEXT NOT NULL UNIQUE,
  cron_id      TEXT NOT NULL,
  agent_id     TEXT NOT NULL,
  user_id      INTEGER NOT NULL,
  thread_id    TEXT NOT NULL DEFAULT '',
  session_key  TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL,
  started_at   INTEGER,
  finished_at  INTEGER,
  summary      TEXT NOT NULL DEFAULT '',
  error        TEXT,
  pending_id   TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cron_runs_cron ON cron_runs(cron_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cron_runs_thread ON cron_runs(thread_id, status);

CREATE TABLE IF NOT EXISTS hitl_pending (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  pending_id          TEXT NOT NULL UNIQUE,
  thread_id           TEXT NOT NULL,
  agent_id            TEXT NOT NULL,
  user_id             INTEGER NOT NULL,
  session_key         TEXT NOT NULL,
  channel_type        TEXT NOT NULL,
  action_requests     TEXT NOT NULL,
  review_configs      TEXT,
  status              TEXT NOT NULL,
  ask_question_index  INTEGER NOT NULL DEFAULT 0,
  ask_answers         TEXT NOT NULL DEFAULT '[]',
  resume_agent_id     TEXT,
  resume_thread_id    TEXT,
  created_at          REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hitl_pending_session ON hitl_pending(session_key, status);
CREATE INDEX IF NOT EXISTS idx_hitl_pending_thread ON hitl_pending(thread_id, status);

-- Per-agent model, reasoning effort and deadline for proactive care generation.
ALTER TABLE proactive_care_config ADD COLUMN model_ref TEXT;
ALTER TABLE proactive_care_config ADD COLUMN reasoning_effort TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE proactive_care_config ADD COLUMN generation_timeout_seconds INTEGER NOT NULL DEFAULT 30;
UPDATE _schema_version SET version = 28;
