"""Settings KV store — lightweight key/value pairs backed by SQLite."""

from __future__ import annotations

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos.secrets import put_secret


class SettingsRepo:
    _KEY_ACTIVE_MODEL = "active_model"

    def __init__(self, db: DatabasePool):
        self._db = db

    def get(self, key: str) -> str | None:
        with self._db.connect() as conn:
            r = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        return r["value"] if r else None

    def get_knowledge_settings(self) -> dict[str, str]:
        """Read all knowledge capability settings in one snapshot."""
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT key, value FROM settings WHERE key LIKE ? ESCAPE '!'",
                ("knowledge!_%",),
            ).fetchall()
        return {row["key"]: row["value"] for row in rows}

    def set(self, key: str, value: str) -> None:
        self.set_many({key: value})

    def compare_and_set(self, key: str, expected: str | None, value: str) -> bool:
        """Replace exactly the observed value, or insert if the key was absent."""
        with self._db.transaction() as conn:
            if expected is None:
                cursor = conn.execute(
                    "INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO NOTHING",
                    (key, value),
                )
            else:
                cursor = conn.execute(
                    "UPDATE settings SET value = ? WHERE key = ? AND value = ?",
                    (value, key, expected),
                )
            return int(cursor.rowcount or 0) == 1

    def set_many(
        self, values: dict[str, str], *, sealed_secrets: dict[str, bytes] | None = None
    ) -> None:
        with self._db.transaction() as conn:
            conn.executemany(
                "INSERT INTO settings(key, value) VALUES(?, ?)"
                " ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                list(values.items()),
            )
            if sealed_secrets:
                for key, value in sealed_secrets.items():
                    put_secret(conn, key, value)

    def delete(self, key: str) -> None:
        with self._db.transaction() as conn:
            conn.execute("DELETE FROM settings WHERE key = ?", (key,))

    def get_active_model(self) -> tuple[str, str]:
        """Return (provider_name, model_id); empty strings if not set."""
        raw = self.get(self._KEY_ACTIVE_MODEL) or ""
        name, _, model = raw.partition("/")
        return name, model

    def set_active_model(self, provider_name: str, model_id: str) -> None:
        self.set(self._KEY_ACTIVE_MODEL, f"{provider_name}/{model_id}")

    def set_initial_active_model(self, provider_name: str, model_id: str) -> None:
        """Initialize the wizard default without replacing an administrator's selection."""
        with self._db.transaction() as conn:
            conn.execute(
                "INSERT INTO settings(key, value) VALUES(?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE settings.value = ''",
                (self._KEY_ACTIVE_MODEL, f"{provider_name}/{model_id}"),
            )
