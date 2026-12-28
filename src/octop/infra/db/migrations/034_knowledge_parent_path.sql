-- Schema v34: seek directly to the ordered children of a knowledge folder.
ALTER TABLE knowledge_documents ADD COLUMN parent_path TEXT NOT NULL DEFAULT '';

-- The trim set contains every character except '/'. Stop at the last slash,
-- then remove that separator. Root entries already have the column default.
UPDATE knowledge_documents
SET parent_path = rtrim(rtrim(path, replace(path, '/', '')), '/')
WHERE instr(path, '/') > 0;

CREATE INDEX IF NOT EXISTS idx_knowledge_documents_kb_parent_order
    ON knowledge_documents(kb_id, parent_path, is_dir DESC, path);
UPDATE _schema_version SET version = 34;
