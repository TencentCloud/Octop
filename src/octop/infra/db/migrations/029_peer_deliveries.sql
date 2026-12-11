-- Schema v29: durable delivery ledger for cross-agent messages.
--
-- One row per ask_agent dispatch (sync or background). The row is written
-- BEFORE the dispatch is attempted, so a message that was accepted but not
-- yet consumed survives a process restart instead of vanishing with it.
-- Rows that are still non-terminal when the process starts again are
-- re-delivered by the queue.

CREATE TABLE IF NOT EXISTS peer_deliveries (
    id               TEXT PRIMARY KEY,
    mode             TEXT NOT NULL,
    source_agent_id  TEXT NOT NULL,
    target_agent_id  TEXT NOT NULL,
    message          TEXT NOT NULL,
    user_id          TEXT NOT NULL,
    source_thread_id TEXT,
    session_key      TEXT,
    job_id           TEXT,
    status           TEXT NOT NULL DEFAULT 'queued',
    attempts         INTEGER NOT NULL DEFAULT 1,
    error_text       TEXT,
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_peer_deliveries_status ON peer_deliveries(status);
CREATE INDEX IF NOT EXISTS idx_peer_deliveries_job_id ON peer_deliveries(job_id);

UPDATE _schema_version SET version = 29;
