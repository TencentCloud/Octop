-- Schema v33: match folders first, then path ascending within each folder listing.
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_kb_dir_path
    ON knowledge_documents(kb_id, is_dir DESC, path);
UPDATE _schema_version SET version = 33;
