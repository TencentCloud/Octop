-- Schema v36: empty keys keep pre-v36 originals in docs/. SQLite stores bytes on disk.
ALTER TABLE knowledge_documents ADD COLUMN blob_key TEXT NOT NULL DEFAULT '';
UPDATE _schema_version SET version = 36;
