-- Schema v31: singleton Tailscale owner lease (one userspace node per install).

CREATE TABLE IF NOT EXISTS tailscale_runtime (
  singleton   SMALLINT PRIMARY KEY CHECK (singleton = 1),
  lease_owner TEXT,
  lease_token TEXT,
  lease_until BIGINT
);
INSERT INTO tailscale_runtime (singleton) VALUES (1)
  ON CONFLICT (singleton) DO NOTHING;

UPDATE _schema_version SET version = 31;
