-- Schema v27: preserve usage_log history when agents or users are deleted,
-- and snapshot agent_name / username at write time.

PRAGMA foreign_keys = OFF;

ALTER TABLE usage_log RENAME TO usage_log_legacy;

CREATE TABLE usage_log (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  ts                    INTEGER NOT NULL,
  agent_id              TEXT NOT NULL,
  user_id               INTEGER NOT NULL,
  thread_id             TEXT NOT NULL DEFAULT '',
  model                 TEXT NOT NULL DEFAULT '',
  input_tokens          INTEGER NOT NULL DEFAULT 0,
  uncached_input_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens     INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens    INTEGER NOT NULL DEFAULT 0,
  output_tokens         INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens      INTEGER NOT NULL DEFAULT 0,
  total_tokens          INTEGER NOT NULL DEFAULT 0,
  model_calls           INTEGER NOT NULL DEFAULT 1,
  source                TEXT NOT NULL DEFAULT 'chat',
  agent_name            TEXT NOT NULL DEFAULT '',
  username              TEXT NOT NULL DEFAULT ''
);

INSERT INTO usage_log (
  id, ts, agent_id, user_id, thread_id, model,
  input_tokens, uncached_input_tokens,
  cache_read_tokens, cache_write_tokens,
  output_tokens, reasoning_tokens, total_tokens,
  model_calls, source, agent_name, username
)
SELECT
  u.id, u.ts, u.agent_id, u.user_id, u.thread_id, u.model,
  u.input_tokens, u.uncached_input_tokens,
  u.cache_read_tokens, u.cache_write_tokens,
  u.output_tokens, u.reasoning_tokens, u.total_tokens,
  u.model_calls, u.source,
  COALESCE(a.name, ''),
  COALESCE(usr.username, '')
FROM usage_log_legacy AS u
LEFT JOIN agents AS a ON a.agent_id = u.agent_id
LEFT JOIN users AS usr ON usr.id = u.user_id;

DROP TABLE usage_log_legacy;

CREATE INDEX idx_usage_log_ts ON usage_log(ts);
CREATE INDEX idx_usage_log_user ON usage_log(user_id, ts);
CREATE INDEX idx_usage_log_agent ON usage_log(agent_id, ts);
CREATE INDEX idx_usage_log_thread ON usage_log(thread_id, ts);

PRAGMA foreign_keys = ON;

UPDATE _schema_version SET version = 27;
