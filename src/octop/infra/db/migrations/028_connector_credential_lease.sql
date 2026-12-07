-- Schema v28: connector credential rotation uses the same row lease as
-- channel runtime and cron runs.

ALTER TABLE connectors ADD COLUMN cred_lease_owner TEXT;
ALTER TABLE connectors ADD COLUMN cred_lease_token TEXT;
ALTER TABLE connectors ADD COLUMN cred_lease_until INTEGER;

UPDATE _schema_version SET version = 28;
