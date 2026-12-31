-- Schema v36: persist sandbox IDs and serialize bind/create with a row lease.

CREATE TABLE IF NOT EXISTS sandbox_bindings (
  bind_key    TEXT PRIMARY KEY,
  sandbox_id  TEXT NOT NULL DEFAULT '',
  lease_owner TEXT,
  lease_token TEXT,
  lease_until BIGINT,
  created_at  BIGINT NOT NULL,
  updated_at  BIGINT NOT NULL
);

UPDATE _schema_version SET version = 36;
