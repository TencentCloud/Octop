-- Schema v36: fence document publication and make job leases durable across replicas.
ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS generation INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS knowledge_jobs (
    job_id TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    job_type TEXT NOT NULL,
    status TEXT NOT NULL,
    generation INTEGER NOT NULL DEFAULT 1,
    owner_id TEXT NOT NULL DEFAULT '',
    lease_until BIGINT NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    error_message TEXT NOT NULL DEFAULT '',
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_knowledge_jobs_claim
    ON knowledge_jobs (job_type, status, lease_until, created_at);
CREATE INDEX IF NOT EXISTS idx_knowledge_jobs_doc
    ON knowledge_jobs (kb_id, doc_id, job_type);
UPDATE _schema_version SET version = 36;
