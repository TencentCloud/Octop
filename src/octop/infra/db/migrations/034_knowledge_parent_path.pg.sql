-- Schema v34: seek directly to the ordered children of a knowledge folder.
ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS parent_path TEXT NOT NULL DEFAULT '';

UPDATE knowledge_documents
SET parent_path = regexp_replace(path, '/[^/]+$', '')
WHERE strpos(path, '/') > 0;

CREATE INDEX IF NOT EXISTS idx_knowledge_documents_kb_parent_order
    ON knowledge_documents(kb_id, parent_path, is_dir DESC, path);
UPDATE _schema_version SET version = 34;
