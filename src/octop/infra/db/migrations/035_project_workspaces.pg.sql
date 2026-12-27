-- Project workspaces and per-thread immutable cwd snapshots (PostgreSQL).

CREATE TABLE IF NOT EXISTS workspaces (
    workspace_id     TEXT PRIMARY KEY,
    user_id          BIGINT NOT NULL,
    path             TEXT NOT NULL,
    title            TEXT NOT NULL,
    description      TEXT NOT NULL DEFAULT '',
    default_agent_id TEXT,
    pinned           INTEGER NOT NULL DEFAULT 0,
    position         INTEGER NOT NULL DEFAULT 0,
    deleted_at       BIGINT,
    created_at       BIGINT NOT NULL,
    updated_at       BIGINT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_workspaces_user_active_path
    ON workspaces(user_id, path) WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_workspaces_user_order
    ON workspaces(user_id, deleted_at, pinned DESC, position ASC, updated_at DESC);

ALTER TABLE threads ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE threads ADD COLUMN IF NOT EXISTS cwd TEXT;

CREATE INDEX IF NOT EXISTS idx_threads_user_workspace
    ON threads(user_id, workspace_id, last_active DESC);
