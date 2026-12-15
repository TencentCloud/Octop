-- Schema v29: store optional default expert template choice on user invites.

ALTER TABLE user_invites ADD COLUMN IF NOT EXISTS create_default_expert INTEGER NOT NULL DEFAULT 1;
ALTER TABLE user_invites ADD COLUMN IF NOT EXISTS expert_template_id TEXT;

UPDATE _schema_version SET version = 29;
