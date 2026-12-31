-- Schema v36: retain legacy knowledge_files for read-through without rewriting uploads.
ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS blob_key TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS public.knowledge_blobs (
    blob_key TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL,
    content BYTEA NOT NULL,
    byte_size BIGINT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_knowledge_blobs_kb ON public.knowledge_blobs (kb_id);
UPDATE _schema_version SET version = 36;
