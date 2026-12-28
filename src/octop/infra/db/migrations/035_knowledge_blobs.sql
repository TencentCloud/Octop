-- Schema v35: empty keys keep pre-v35 originals in docs/. SQLite stores bytes on disk.
ALTER TABLE knowledge_documents ADD COLUMN blob_key TEXT NOT NULL DEFAULT '';
UPDATE _schema_version SET version = 35;
