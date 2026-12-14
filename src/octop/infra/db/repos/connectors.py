"""Connector database access."""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from typing import Any

from octop.infra.db.lease import cell, claim_lease_sql, release_lease_sql
from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import DbRow, bool_int, map_rows, now_ts
from octop.infra.users.groups import RESOURCE_CONNECTOR, group_visibility_sql


@dataclass(frozen=True)
class ConnectorRow:
    id: int
    instance_id: str
    user_id: int
    kind: str
    display_name: str
    status: str
    shared: bool
    mcp_server_name: str
    credential_blob: bytes | None
    credential_expires_at: int | None
    credential_rotated_at: int | None
    config_json: str | None
    created_at: int
    updated_at: int
    cred_lease_owner: str | None = None
    cred_lease_token: str | None = None
    cred_lease_until: int | None = None

    @classmethod
    def from_row(cls, r: DbRow) -> ConnectorRow:
        return cls(
            id=r["id"],
            instance_id=r["instance_id"],
            user_id=r["user_id"],
            kind=r["kind"],
            display_name=r["display_name"],
            status=r["status"],
            shared=bool(r["shared"]),
            mcp_server_name=r["mcp_server_name"],
            credential_blob=_coerce_credential_blob(r["credential_blob"]),
            credential_expires_at=r["credential_expires_at"],
            credential_rotated_at=r["credential_rotated_at"],
            config_json=r["config_json"],
            created_at=r["created_at"],
            updated_at=r["updated_at"],
            cred_lease_owner=cell(r, "cred_lease_owner") or None,
            cred_lease_token=cell(r, "cred_lease_token") or None,
            cred_lease_until=(
                int(cell(r, "cred_lease_until"))
                if cell(r, "cred_lease_until") not in (None, "")
                else None
            ),
        )

    @property
    def has_credentials(self) -> bool:
        return bool(self.credential_blob)


def _coerce_credential_blob(blob: Any) -> bytes | None:
    """Normalize a credential value read from SQLite or PostgreSQL.

    A pre-1.0.3 custom-MCP save bound a ``str``. SQLite kept it as TEXT, and
    ``bytes(str)`` then failed every connector read. Fernet tokens are ASCII,
    so UTF-8 is the same conversion as ``CAST(x AS BLOB)``.
    """
    if blob is None:
        return None
    if isinstance(blob, str):
        return blob.encode("utf-8")
    return bytes(blob)


@dataclass(frozen=True)
class ConnectorOAuthStateRow:
    id: int
    state_id: str
    state: str
    user_id: int
    kind: str
    code_verifier: str
    redirect_after: str | None
    created_at: int

    @classmethod
    def from_row(cls, r: DbRow) -> ConnectorOAuthStateRow:
        return cls(
            id=r["id"],
            state_id=r["state_id"],
            state=r["state"],
            user_id=r["user_id"],
            kind=r["kind"],
            code_verifier=r["code_verifier"],
            redirect_after=r["redirect_after"],
            created_at=r["created_at"],
        )


class ConnectorRepo:
    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    def create(
        self,
        *,
        instance_id: str,
        user_id: int,
        kind: str,
        display_name: str,
        mcp_server_name: str,
        config_json: str | None = None,
        shared: bool = False,
    ) -> str:
        ts = now_ts()
        with self._db.transaction() as conn:
            conn.execute(
                "INSERT INTO connectors("
                "instance_id, user_id, kind, display_name, status, shared, mcp_server_name, "
                "config_json, created_at, updated_at"
                ") VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)",
                (
                    instance_id,
                    user_id,
                    kind,
                    display_name,
                    bool_int(shared),
                    mcp_server_name,
                    config_json,
                    ts,
                    ts,
                ),
            )
        return instance_id

    def get(self, instance_id: str) -> ConnectorRow | None:
        with self._db.connect() as conn:
            r = conn.execute(
                "SELECT * FROM connectors WHERE instance_id = ?", (instance_id,)
            ).fetchone()
        return ConnectorRow.from_row(r) if r else None

    def get_by_user_kind(self, user_id: int, kind: str) -> ConnectorRow | None:
        with self._db.connect() as conn:
            r = conn.execute(
                "SELECT * FROM connectors WHERE user_id = ? AND kind = ?",
                (user_id, kind),
            ).fetchone()
        return ConnectorRow.from_row(r) if r else None

    def list_all(self) -> list[ConnectorRow]:
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM connectors ORDER BY display_name, instance_id"
            ).fetchall()
        return map_rows(rows, ConnectorRow)

    def list_by_user(self, user_id: int) -> list[ConnectorRow]:
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM connectors WHERE user_id = ? ORDER BY display_name",
                (user_id,),
            ).fetchall()
        return map_rows(rows, ConnectorRow)

    def list_visible(self, user_id: int) -> list[ConnectorRow]:
        """Owned instances plus shared ones that pass the per-instance group layer."""
        with self._db.connect() as conn:
            clause = group_visibility_sql(RESOURCE_CONNECTOR, "c.instance_id")
            rows = conn.execute(
                "SELECT c.* FROM connectors c "
                "WHERE (c.user_id = ? OR c.shared = 1) "
                f"AND (c.user_id = ? OR {clause}) "
                "ORDER BY c.display_name, c.instance_id",
                (user_id, user_id, user_id),
            ).fetchall()
        return map_rows(rows, ConnectorRow)

    def connector_feature_allows(self, user_id: int) -> bool:
        """Deprecated feature-wide gate. Always True; visibility is per instance."""
        del user_id
        return True

    def list_by_kind(self, kind: str) -> list[ConnectorRow]:
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM connectors WHERE kind = ? ORDER BY id",
                (kind,),
            ).fetchall()
        return map_rows(rows, ConnectorRow)

    def name_exists(
        self,
        user_id: int,
        display_name: str,
        *,
        exclude_instance_id: str | None = None,
    ) -> bool:
        sql = (
            "SELECT 1 FROM connectors "
            "WHERE user_id = ? AND display_name = ? AND kind <> 'custom-mcp'"
        )
        params: list[object] = [user_id, display_name]
        if exclude_instance_id is not None:
            sql += " AND instance_id <> ?"
            params.append(exclude_instance_id)
        with self._db.connect() as conn:
            return conn.execute(sql, tuple(params)).fetchone() is not None

    def update_status(self, instance_id: str, status: str) -> None:
        with self._db.transaction() as conn:
            conn.execute(
                "UPDATE connectors SET status = ?, updated_at = ? WHERE instance_id = ?",
                (status, now_ts(), instance_id),
            )

    def update_config_json(self, instance_id: str, config_json: str | None) -> None:
        with self._db.transaction() as conn:
            conn.execute(
                "UPDATE connectors SET config_json = ?, updated_at = ? WHERE instance_id = ?",
                (config_json, now_ts(), instance_id),
            )

    def update_metadata(
        self,
        instance_id: str,
        *,
        display_name: str | None = None,
        shared: bool | None = None,
    ) -> None:
        updates: list[str] = []
        params: list[object] = []
        if display_name is not None:
            updates.append("display_name = ?")
            params.append(display_name)
        if shared is not None:
            updates.append("shared = ?")
            params.append(bool_int(shared))
        if not updates:
            return
        updates.append("updated_at = ?")
        params.extend((now_ts(), instance_id))
        with self._db.transaction() as conn:
            conn.execute(
                f"UPDATE connectors SET {', '.join(updates)} WHERE instance_id = ?",
                tuple(params),
            )

    def upsert_credentials(
        self,
        *,
        instance_id: str,
        blob: bytes,
        expires_at: int | None = None,
    ) -> None:
        ts = now_ts()
        with self._db.transaction() as conn:
            conn.execute(
                "UPDATE connectors SET credential_blob = ?, credential_expires_at = ?, "
                "credential_rotated_at = ?, updated_at = ? WHERE instance_id = ?",
                (blob, expires_at, ts, ts, instance_id),
            )

    def claim_credential_lease(
        self,
        instance_id: str,
        *,
        owner: str,
        lease_seconds: int,
    ) -> ConnectorRow | None:
        """Take the credential lease when it is free or expired."""
        token = uuid.uuid4().hex
        sql = claim_lease_sql(
            self._db.dialect,
            table="connectors",
            id_column="instance_id",
            owner_column="cred_lease_owner",
            token_column="cred_lease_token",
            until_column="cred_lease_until",
        )
        with self._db.transaction() as conn:
            row = conn.execute(sql, (owner, token, int(lease_seconds), instance_id)).fetchone()
        return ConnectorRow.from_row(row) if row else None

    def release_credential_lease(self, instance_id: str, *, token: str) -> bool:
        sql = release_lease_sql(
            table="connectors",
            id_column="instance_id",
            owner_column="cred_lease_owner",
            token_column="cred_lease_token",
            until_column="cred_lease_until",
        )
        with self._db.transaction() as conn:
            cur = conn.execute(sql, (instance_id, token))
            return int(cur.rowcount or 0) > 0

    def delete(self, instance_id: str) -> None:
        with self._db.transaction() as conn:
            conn.execute("DELETE FROM connectors WHERE instance_id = ?", (instance_id,))

    def list_active_mcp_server_names_for_user(self, user_id: int) -> list[str]:
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT mcp_server_name FROM connectors "
                "WHERE user_id = ? AND status = 'active' AND credential_blob IS NOT NULL "
                "ORDER BY display_name",
                (user_id,),
            ).fetchall()
        return [str(r["mcp_server_name"]) for r in rows]

    def validate_mcp_servers_for_user(self, user_id: int, names: list[str]) -> list[str]:
        allowed = set(self.list_active_mcp_server_names_for_user(user_id))
        unknown = sorted(set(names) - allowed)
        if unknown:
            raise ValueError(f"mcp_servers not available for user: {unknown}")
        return list(names)

    def create_oauth_state(
        self,
        *,
        state_id: str,
        state: str,
        user_id: int,
        kind: str,
        code_verifier: str,
        redirect_after: str | None = None,
    ) -> None:
        with self._db.transaction() as conn:
            conn.execute(
                "INSERT INTO connector_oauth_states("
                "state_id, state, user_id, kind, code_verifier, redirect_after, created_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?)",
                (state_id, state, user_id, kind, code_verifier, redirect_after, now_ts()),
            )

    def consume_oauth_state(self, state: str) -> ConnectorOAuthStateRow | None:
        with self._db.transaction() as conn:
            r = conn.execute(
                "SELECT * FROM connector_oauth_states WHERE state = ?", (state,)
            ).fetchone()
            if not r:
                return None
            conn.execute("DELETE FROM connector_oauth_states WHERE state = ?", (state,))
        return ConnectorOAuthStateRow.from_row(r)

    def prune_old_oauth_states(self, older_than_ts: int) -> None:
        with self._db.transaction() as conn:
            conn.execute(
                "DELETE FROM connector_oauth_states WHERE created_at < ?", (older_than_ts,)
            )

    @staticmethod
    def parse_config_json(row: ConnectorRow) -> dict[str, object]:
        if not row.config_json:
            return {}
        try:
            data = json.loads(row.config_json)
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}
