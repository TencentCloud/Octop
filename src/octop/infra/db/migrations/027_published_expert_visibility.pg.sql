-- Schema v27: owner-only vs shared published expert templates.
-- Existing templates stay visible to every signed-in user (shared = 1).
ALTER TABLE published_experts ADD COLUMN shared INTEGER NOT NULL DEFAULT 1;
UPDATE _schema_version SET version = 27;
