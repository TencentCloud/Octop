-- Schema v28: published expert template audience.
ALTER TABLE published_experts ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'all';

UPDATE _schema_version SET version = 28;
