-- Schema v29: published expert template audience.
ALTER TABLE published_experts ADD COLUMN visibility TEXT NOT NULL DEFAULT 'all';

UPDATE _schema_version SET version = 29;
