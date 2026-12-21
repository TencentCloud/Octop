-- Schema v32: thread result and one accounting record per chat turn.
ALTER TABLE threads ADD COLUMN IF NOT EXISTS last_turn_id TEXT;
ALTER TABLE threads ADD COLUMN IF NOT EXISTS last_turn_json TEXT;
ALTER TABLE usage_log ADD COLUMN IF NOT EXISTS turn_id TEXT;
ALTER TABLE usage_log ADD COLUMN IF NOT EXISTS outcome_json TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_usage_chat_turn ON usage_log(thread_id, turn_id) WHERE turn_id IS NOT NULL;
UPDATE _schema_version SET version = 32;
