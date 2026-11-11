-- Schema v27: guard scripts, extra delivery targets, and supervised tasks.

ALTER TABLE cron_jobs ADD COLUMN IF NOT EXISTS script_spec TEXT;
ALTER TABLE cron_jobs ADD COLUMN IF NOT EXISTS script_last_result TEXT;
ALTER TABLE cron_jobs ADD COLUMN IF NOT EXISTS extra_session_keys TEXT NOT NULL DEFAULT '[]';
ALTER TABLE cron_jobs ADD COLUMN IF NOT EXISTS supervisor_spec TEXT;
ALTER TABLE cron_jobs ADD COLUMN IF NOT EXISTS supervisor_state TEXT;

UPDATE _schema_version SET version = 27;
