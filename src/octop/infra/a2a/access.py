"""Invitation scope, one-time redemption and atomic admission for dashboard callers."""

from __future__ import annotations

import secrets
import time
from datetime import datetime
from typing import Any, Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field

from octop.infra.a2a.peers import load_record, permits, save_record
from octop.infra.errors import ErrorCode, OctopError

PAIR_LIFETIME = 900


class Policy(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    mode: Literal["chat", "skills", "collaborate", "custom"] = "collaborate"
    tools: list[str] = Field(default_factory=list, max_length=100)
    days: Literal[0, 1, 7, 30] = 0
    daily_calls: int = Field(default=0, ge=0, le=1_000_000)
    token_limit: int = Field(default=0, ge=0, le=10**12)
    budget: float = Field(default=0, ge=0, le=1e9, allow_inf_nan=False)
    price_per_million: float = Field(default=0, ge=0, le=1e9, allow_inf_nan=False)
    recipient: str = Field(default="", max_length=128)

    def validate_scope(self, kind: str, skills: list[str]) -> None:
        if kind != "expert" and (self.mode != "collaborate" or self.token_limit or self.budget):
            raise ValueError("unsupported scope")
        if (self.mode == "chat" and skills) or (self.mode == "skills" and not skills):
            raise ValueError("skill scope")
        if self.mode not in {"skills", "custom"} and self.tools:
            raise ValueError("tool scope")
        if any(
            not t or len(t) > 128 or not t.replace("_", "").replace("-", "").isalnum()
            for t in self.tools
        ):
            raise ValueError("tool name")
        if self.budget and not self.price_per_million:
            raise ValueError("missing price")

    def ceiling(self) -> list[str] | None:
        return None if self.mode == "collaborate" else self.tools


def valid_link(link: dict[str, Any], now: int | None = None) -> bool:
    expires = link.get("expires_at", 0)
    return not expires or int(expires) > (int(time.time()) if now is None else now)


def issue(link: dict[str, Any], *, pair: bool, now: int) -> dict[str, Any]:
    link.update(token=secrets.token_urlsafe(32), revision=secrets.token_hex(12))
    link.pop("claim", None)
    link.pop("claim_until", None)
    if pair:
        link["claim"] = secrets.token_urlsafe(32)
        link["claim_until"] = min(
            now + PAIR_LIFETIME, link.get("expires_at") or now + PAIR_LIFETIME
        )
        return {"code": link["claim"], "claim_until": link["claim_until"]}
    return {"token": link["token"]}


def redeem(
    repos: Any, row: Any, key: str, code: str, *, uid: int | None = None, preview: bool = False
) -> dict[str, Any]:
    old, data = load_record(repos, row)
    link = data["links"].get(key)
    now = int(time.time())
    if (
        not link
        or not row.enabled
        or not valid_link(link, now)
        or not permits(repos.user_repo.get(row.user_id), "experts")
        or link.get("claim_until", 0) <= now
        or not link.get("claim")
        or (link.get("recipient_id") is not None and uid != link["recipient_id"])
        or not code.isascii()
        or not secrets.compare_digest(code, link["claim"])
    ):
        raise OctopError(ErrorCode.NOT_FOUND, "Invitation unavailable")
    info = {
        "name": row.name,
        "description": row.description or "",
        "skills": [{"id": "octop/skill/" + s, "name": s} for s in link["skills"]],
        "verified": True,
        "policy": link.get("policy", {}),
        "expires_at": link.get("expires_at", 0),
    }
    if not preview:
        del link["claim"]
        link.pop("claim_until", None)
        save_record(repos, row, old, data)
        repos.audit_repo.write(
            actor=str(row.user_id), action="a2a.redeem", target=row.agent_id, payload=key
        )
        info["token"] = link["token"]
    return info


def usage_day(services: Any) -> str:
    tz = getattr(getattr(services, "config", None), "default_timezone", "UTC") or "UTC"
    return datetime.now(ZoneInfo(tz)).date().isoformat()


def charge(server: Any, agent: str, owner: int, key: str, revision: str, *, admit: bool) -> bool:
    """Count invocations atomically. Charge observed usage by isolated Octop thread."""
    services = server.services
    repos = services.repos
    row = repos.agent_repo.get(agent)
    if not row or row.user_id != owner or not row.enabled:
        return False
    old, data = load_record(repos, row)
    link = data["links"].get(key)
    if not link or revision != link["revision"] or not valid_link(link):
        return False
    policy = Policy.model_validate(link.get("policy", {}))
    if not permits(repos.user_repo.get(owner), "experts"):
        return False
    if link.get("recipient_id"):
        recipient = repos.user_repo.get(link["recipient_id"])
        if not permits(recipient, "experts") or not permits(recipient, "connector_custom"):
            return False
    totals = link.setdefault("usage", {})
    if policy.token_limit or policy.budget:
        tokens = totals.get("prior", 0)
        for thread_id in link.get("meter_threads", []):
            tokens += repos.usage_repo.thread_totals(agent_id=agent, thread_id=thread_id)[
                "total_tokens"
            ]
        totals.update(tokens=tokens, cost=tokens * policy.price_per_million / 1_000_000)
        # The provider may omit usage. Never treat an unmetered turn as free.
        previous = link.get("meter_baseline")
        totals["unmeasured"] = previous is not None and tokens <= previous
    day = usage_day(services)
    if totals.get("day") != day:
        totals.update(day=day, calls=0)
    if admit:
        if (
            totals.get("unmeasured")
            or policy.daily_calls
            and totals["calls"] >= policy.daily_calls
            or policy.token_limit
            and totals["tokens"] >= policy.token_limit
            or policy.budget
            and totals["cost"] >= policy.budget
        ):
            save_record(repos, row, old, data)
            return False
        totals["calls"] += 1
        if policy.token_limit or policy.budget:
            link["meter_baseline"] = totals["tokens"]
    save_record(repos, row, old, data)
    return True


def meter_thread(
    server: Any, agent: str, owner: int, key: str, revision: str, thread_id: str
) -> None:
    repos = server.services.repos
    row = repos.agent_repo.get(agent)
    if not row or row.user_id != owner:
        raise ValueError("owner")
    old, data = load_record(repos, row)
    link = data["links"].get(key)
    if not link or link["revision"] != revision:
        raise ValueError("scope")
    threads = link.setdefault("meter_threads", [])
    if thread_id not in threads:
        threads.append(thread_id)
        save_record(repos, row, old, data)
