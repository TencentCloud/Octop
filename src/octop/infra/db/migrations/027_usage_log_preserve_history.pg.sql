-- Schema v27: preserve usage_log history when agents or users are deleted,
-- and snapshot agent_name / username at write time.

ALTER TABLE usage_log DROP CONSTRAINT IF EXISTS usage_log_agent_id_fkey;
ALTER TABLE usage_log DROP CONSTRAINT IF EXISTS usage_log_user_id_fkey;

ALTER TABLE usage_log ADD COLUMN IF NOT EXISTS agent_name TEXT NOT NULL DEFAULT '';
ALTER TABLE usage_log ADD COLUMN IF NOT EXISTS username TEXT NOT NULL DEFAULT '';

UPDATE usage_log AS u
SET agent_name = COALESCE(a.name, '')
FROM agents AS a
WHERE a.agent_id = u.agent_id AND u.agent_name = '';

UPDATE usage_log AS u
SET username = COALESCE(usr.username, '')
FROM users AS usr
WHERE usr.id = u.user_id AND u.username = '';

UPDATE _schema_version SET version = 27;
