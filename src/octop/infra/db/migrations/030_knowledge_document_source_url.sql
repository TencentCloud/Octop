-- Schema v30: remember the web page a knowledge document was fetched from.
-- migrate.py applies this through an idempotent helper. SQLite ALTER is not replay-safe.

ALTER TABLE knowledge_documents ADD COLUMN source_url TEXT NOT NULL DEFAULT '';
UPDATE _schema_version SET version = 30;
