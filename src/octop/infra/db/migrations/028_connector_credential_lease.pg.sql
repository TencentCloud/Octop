-- Schema v28: connector credential rotation uses the same row lease as
-- channel runtime and cron runs.

ALTER TABLE connectors ADD COLUMN IF NOT EXISTS cred_lease_owner TEXT;
ALTER TABLE connectors ADD COLUMN IF NOT EXISTS cred_lease_token TEXT;
ALTER TABLE connectors ADD COLUMN IF NOT EXISTS cred_lease_until BIGINT;

UPDATE _schema_version SET version = 28;
