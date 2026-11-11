-- Schema v27: guard scripts, extra delivery targets, and supervised tasks.

ALTER TABLE cron_jobs ADD COLUMN script_spec TEXT;
ALTER TABLE cron_jobs ADD COLUMN script_last_result TEXT;
ALTER TABLE cron_jobs ADD COLUMN extra_session_keys TEXT NOT NULL DEFAULT '[]';
ALTER TABLE cron_jobs ADD COLUMN supervisor_spec TEXT;
ALTER TABLE cron_jobs ADD COLUMN supervisor_state TEXT;

UPDATE _schema_version SET version = 27;
