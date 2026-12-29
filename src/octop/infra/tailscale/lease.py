"""Singleton DB lease so only one Octop replica runs Tailscale.

Uses the same-row conditional UPDATE helpers in ``infra/db/lease.py``
(database clock, token fence, 90s crash timeout) against a singleton
``tailscale_runtime`` row. Desired-connect intent stays in settings.
"""

from __future__ import annotations

import secrets
import socket
from dataclasses import dataclass
from typing import Any

from octop.infra.db.lease import (
    LEASE_SECONDS,
    cell,
    claim_lease_sql,
    opt_int,
    release_lease_sql,
    renew_lease_sql,
    unix_now_sql,
)
from octop.infra.db.repos.settings import SettingsRepo

DESIRED_KEY = "tailscale.desired"
# Legacy JSON blob key from the pre-table settings lease; drop on claim/release.
_LEGACY_LEASE_KEY = "tailscale.runtime_lease"
_SINGLETON_ID = 1


@dataclass
class LeaseClaim:
    owner: str
    token: str
    until: int


def default_owner_id() -> str:
    return f"{socket.gethostname()}:{os_getpid()}"


def os_getpid() -> int:
    import os  # noqa: PLC0415

    return os.getpid()


def _db(settings: SettingsRepo) -> Any:
    return settings._db  # noqa: SLF001


def _drop_legacy_lease_key(settings: SettingsRepo) -> None:
    if settings.get(_LEGACY_LEASE_KEY) is not None:
        settings.delete(_LEGACY_LEASE_KEY)


def claim_tailscale_lease(
    settings: SettingsRepo,
    *,
    owner: str | None = None,
    lease_seconds: int = LEASE_SECONDS,
) -> LeaseClaim | None:
    """Claim a free or expired Tailscale owner lease. None if another replica holds it."""
    owner_id = owner or default_owner_id()
    token = secrets.token_hex(16)
    db = _db(settings)
    sql = claim_lease_sql(
        db.dialect,
        table="tailscale_runtime",
        id_column="singleton",
        owner_column="lease_owner",
        token_column="lease_token",
        until_column="lease_until",
    )
    with db.transaction() as conn:
        row = conn.execute(sql, (owner_id, token, int(lease_seconds), _SINGLETON_ID)).fetchone()
    if row is None:
        return None
    _drop_legacy_lease_key(settings)
    until = opt_int(cell(row, "lease_until"))
    if until is None:
        return None
    return LeaseClaim(owner=owner_id, token=token, until=until)


def renew_tailscale_lease(
    settings: SettingsRepo,
    claim: LeaseClaim,
    *,
    lease_seconds: int = LEASE_SECONDS,
) -> LeaseClaim | None:
    db = _db(settings)
    sql = renew_lease_sql(
        db.dialect,
        table="tailscale_runtime",
        id_column="singleton",
        token_column="lease_token",
        until_column="lease_until",
    )
    with db.transaction() as conn:
        cur = conn.execute(sql, (int(lease_seconds), _SINGLETON_ID, claim.token))
        if int(cur.rowcount or 0) <= 0:
            return None
        now_sql = unix_now_sql(db.dialect)
        row = conn.execute(
            f"SELECT lease_until, {now_sql} AS db_now FROM tailscale_runtime WHERE singleton = ?",
            (_SINGLETON_ID,),
        ).fetchone()
    until = opt_int(cell(row, "lease_until")) if row is not None else None
    if until is None:
        return None
    return LeaseClaim(owner=claim.owner, token=claim.token, until=until)


def release_tailscale_lease(settings: SettingsRepo, claim: LeaseClaim) -> None:
    db = _db(settings)
    sql = release_lease_sql(
        table="tailscale_runtime",
        id_column="singleton",
        owner_column="lease_owner",
        token_column="lease_token",
        until_column="lease_until",
    )
    with db.transaction() as conn:
        conn.execute(sql, (_SINGLETON_ID, claim.token))
    _drop_legacy_lease_key(settings)


def set_desired(settings: SettingsRepo, desired: bool) -> None:
    if desired:
        settings.set(DESIRED_KEY, "1")
    else:
        settings.delete(DESIRED_KEY)


def is_desired(settings: SettingsRepo) -> bool:
    return settings.get(DESIRED_KEY) == "1"


def lease_snapshot(settings: SettingsRepo) -> dict[str, Any]:
    db = _db(settings)
    now_sql = unix_now_sql(db.dialect)
    with db.connect() as conn:
        row = conn.execute(
            f"SELECT lease_owner, lease_token, lease_until, {now_sql} AS db_now "
            "FROM tailscale_runtime WHERE singleton = ?",
            (_SINGLETON_ID,),
        ).fetchone()
    if row is None:
        return {"held": False}
    until = opt_int(cell(row, "lease_until"))
    owner = cell(row, "lease_owner")
    if until is None or not owner:
        return {"held": False}
    db_now = opt_int(cell(row, "db_now")) or 0
    held = until >= db_now
    return {
        "held": held,
        "owner": str(owner),
        "until": until,
        "expired": not held,
    }
