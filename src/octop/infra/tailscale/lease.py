"""Singleton DB lease so only one Octop replica runs Tailscale."""

from __future__ import annotations

import json
import secrets
import socket
import time
from dataclasses import dataclass
from typing import Any

from octop.infra.db.lease import LEASE_SECONDS
from octop.infra.db.repos.settings import SettingsRepo

LEASE_KEY = "tailscale.runtime_lease"
DESIRED_KEY = "tailscale.desired"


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


def _parse_lease(raw: str | None) -> LeaseClaim | None:
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict):
        return None
    owner = str(data.get("owner") or "")
    token = str(data.get("token") or "")
    until = data.get("until")
    if not owner or not token or until is None:
        return None
    try:
        until_i = int(until)
    except (TypeError, ValueError):
        return None
    return LeaseClaim(owner=owner, token=token, until=until_i)


def _dump_lease(claim: LeaseClaim) -> str:
    return json.dumps(
        {"owner": claim.owner, "token": claim.token, "until": claim.until},
        separators=(",", ":"),
    )


def claim_tailscale_lease(
    settings: SettingsRepo,
    *,
    owner: str | None = None,
    lease_seconds: int = LEASE_SECONDS,
) -> LeaseClaim | None:
    """Claim or renew the Tailscale owner lease. None if another replica holds it."""
    owner_id = owner or default_owner_id()
    now = int(time.time())
    current = _parse_lease(settings.get(LEASE_KEY))
    if current is not None and current.until >= now and current.owner != owner_id:
        return None
    if current is not None and current.owner == owner_id and current.until >= now:
        claim = LeaseClaim(owner=owner_id, token=current.token, until=now + lease_seconds)
    else:
        claim = LeaseClaim(owner=owner_id, token=secrets.token_hex(16), until=now + lease_seconds)
    # Re-read inside a tiny race window: if someone else wrote, abort.
    again = _parse_lease(settings.get(LEASE_KEY))
    if (
        again is not None
        and again.until >= now
        and again.owner != owner_id
        and again.token != claim.token
    ):
        return None
    settings.set(LEASE_KEY, _dump_lease(claim))
    return claim


def renew_tailscale_lease(
    settings: SettingsRepo,
    claim: LeaseClaim,
    *,
    lease_seconds: int = LEASE_SECONDS,
) -> LeaseClaim | None:
    now = int(time.time())
    current = _parse_lease(settings.get(LEASE_KEY))
    if current is None or current.token != claim.token or current.owner != claim.owner:
        return None
    updated = LeaseClaim(owner=claim.owner, token=claim.token, until=now + lease_seconds)
    settings.set(LEASE_KEY, _dump_lease(updated))
    return updated


def release_tailscale_lease(settings: SettingsRepo, claim: LeaseClaim) -> None:
    current = _parse_lease(settings.get(LEASE_KEY))
    if current is None or current.token != claim.token:
        return
    settings.delete(LEASE_KEY)


def set_desired(settings: SettingsRepo, desired: bool) -> None:
    if desired:
        settings.set(DESIRED_KEY, "1")
    else:
        settings.delete(DESIRED_KEY)


def is_desired(settings: SettingsRepo) -> bool:
    return settings.get(DESIRED_KEY) == "1"


def lease_snapshot(settings: SettingsRepo) -> dict[str, Any]:
    claim = _parse_lease(settings.get(LEASE_KEY))
    if claim is None:
        return {"held": False}
    now = int(time.time())
    return {
        "held": claim.until >= now,
        "owner": claim.owner,
        "until": claim.until,
        "expired": claim.until < now,
    }
