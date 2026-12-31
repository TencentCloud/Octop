"""Persisted sandbox IDs and bind/create leases for Cube, E2B, OpenSandbox, and Docker."""

from __future__ import annotations

import secrets
from dataclasses import dataclass

from octop.infra.db.lease import (
    cell,
    claim_lease_sql,
    opt_int,
    release_lease_sql,
    renew_lease_sql,
)
from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import now_ts

SANDBOX_BIND_LEASE_SECONDS = 300


@dataclass(frozen=True)
class SandboxBindClaim:
    bind_key: str
    token: str
    sandbox_id: str


class SandboxBindingRepo:
    """Row-lease store for persisted sandbox IDs. Table is ``sandbox_bindings``."""

    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    def ensure_row(self, bind_key: str) -> None:
        ts = now_ts()
        with self._db.transaction() as conn:
            conn.execute(
                """
                INSERT INTO sandbox_bindings (
                  bind_key, sandbox_id, created_at, updated_at
                ) VALUES (?, '', ?, ?)
                ON CONFLICT (bind_key) DO NOTHING
                """,
                (bind_key, ts, ts),
            )

    def get_sandbox_id(self, bind_key: str) -> str:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT sandbox_id FROM sandbox_bindings WHERE bind_key = ?",
                (bind_key,),
            ).fetchone()
        if row is None:
            return ""
        return str(cell(row, "sandbox_id") or "").strip()

    def set_sandbox_id(self, bind_key: str, sandbox_id: str) -> None:
        ts = now_ts()
        with self._db.transaction() as conn:
            conn.execute(
                """
                INSERT INTO sandbox_bindings (
                  bind_key, sandbox_id, created_at, updated_at
                ) VALUES (?, ?, ?, ?)
                ON CONFLICT (bind_key) DO UPDATE SET
                  sandbox_id = excluded.sandbox_id,
                  updated_at = excluded.updated_at
                """,
                (bind_key, sandbox_id, ts, ts),
            )

    def delete(self, bind_key: str) -> None:
        with self._db.transaction() as conn:
            conn.execute("DELETE FROM sandbox_bindings WHERE bind_key = ?", (bind_key,))

    def claim(
        self, bind_key: str, *, owner: str, lease_seconds: int = SANDBOX_BIND_LEASE_SECONDS
    ) -> SandboxBindClaim | None:
        self.ensure_row(bind_key)
        token = secrets.token_hex(16)
        sql = claim_lease_sql(
            self._db.dialect,
            table="sandbox_bindings",
            id_column="bind_key",
            owner_column="lease_owner",
            token_column="lease_token",
            until_column="lease_until",
        )
        with self._db.transaction() as conn:
            row = conn.execute(sql, (owner, token, int(lease_seconds), bind_key)).fetchone()
        if row is None:
            return None
        sandbox_id = str(cell(row, "sandbox_id") or "").strip()
        until = opt_int(cell(row, "lease_until"))
        if until is None:
            return None
        return SandboxBindClaim(bind_key=bind_key, token=token, sandbox_id=sandbox_id)

    def renew(
        self, claim: SandboxBindClaim, *, lease_seconds: int = SANDBOX_BIND_LEASE_SECONDS
    ) -> bool:
        sql = renew_lease_sql(
            self._db.dialect,
            table="sandbox_bindings",
            id_column="bind_key",
            token_column="lease_token",
            until_column="lease_until",
        )
        with self._db.transaction() as conn:
            cur = conn.execute(sql, (int(lease_seconds), claim.bind_key, claim.token))
            return int(cur.rowcount or 0) > 0

    def release(self, claim: SandboxBindClaim) -> None:
        sql = release_lease_sql(
            table="sandbox_bindings",
            id_column="bind_key",
            owner_column="lease_owner",
            token_column="lease_token",
            until_column="lease_until",
        )
        with self._db.transaction() as conn:
            conn.execute(sql, (claim.bind_key, claim.token))
