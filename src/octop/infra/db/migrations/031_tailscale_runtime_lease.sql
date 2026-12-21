-- Schema v31: singleton Tailscale owner lease (one userspace node per install).

CREATE TABLE IF NOT EXISTS tailscale_runtime (
  singleton   INTEGER PRIMARY KEY CHECK (singleton = 1),
  lease_owner TEXT,
  lease_token TEXT,
  lease_until INTEGER
);
INSERT OR IGNORE INTO tailscale_runtime (singleton) VALUES (1);

UPDATE _schema_version SET version = 31;
