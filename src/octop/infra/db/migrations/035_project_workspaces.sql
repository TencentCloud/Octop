-- Project workspaces and per-thread immutable cwd snapshots.

CREATE TABLE IF NOT EXISTS workspaces (
    workspace_id         TEXT PRIMARY KEY,
    user_id              INTEGER NOT NULL,
    path                 TEXT NOT NULL,
    title                TEXT NOT NULL,
    description          TEXT NOT NULL DEFAULT '',
    default_agent_id     TEXT,
    storage_kind         TEXT NOT NULL DEFAULT 'host_dir',
    storage_backend_name TEXT,
    location             TEXT NOT NULL DEFAULT '',
    config_json          TEXT NOT NULL DEFAULT '{}',
    visibility           TEXT NOT NULL DEFAULT 'private',
    pinned               INTEGER NOT NULL DEFAULT 0,
    position             INTEGER NOT NULL DEFAULT 0,
    deleted_at           INTEGER,
    created_at           INTEGER NOT NULL,
    updated_at           INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_workspaces_user_active_path
    ON workspaces(user_id, path) WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_workspaces_user_order
    ON workspaces(user_id, deleted_at, pinned DESC, position ASC, updated_at DESC);

ALTER TABLE threads ADD COLUMN workspace_id TEXT;
ALTER TABLE threads ADD COLUMN cwd TEXT;
ALTER TABLE threads ADD COLUMN expert_id TEXT;
ALTER TABLE threads ADD COLUMN workspace_snapshot_json TEXT;
ALTER TABLE threads ADD COLUMN turn_lease_owner TEXT;
ALTER TABLE threads ADD COLUMN turn_lease_token TEXT;
ALTER TABLE threads ADD COLUMN turn_lease_until INTEGER;
ALTER TABLE threads ADD COLUMN archived_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_threads_user_workspace
    ON threads(user_id, workspace_id, last_active DESC);

CREATE INDEX IF NOT EXISTS idx_threads_user_archived
    ON threads(user_id, archived_at, last_active DESC);
