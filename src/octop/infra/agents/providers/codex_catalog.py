"""Synchronize the signed-in ChatGPT account's model catalog."""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from octop.infra.agents.providers.codex_apply import CHATGPT_PLAN_AUTH_MODE, CODEX_PROVIDER_NAME
from octop.infra.agents.providers.codex_oauth import (
    CHATGPT_PLAN_BASE_URL,
    get_valid_access_token,
    load_credentials,
    plan_usage_enabled,
)
from octop.infra.agents.providers.model_discovery import (
    ModelDiscoveryContext,
    discover_provider_models,
)
from octop.infra.agents.providers.probe import parse_provider_extra
from octop.infra.agents.providers.store import clear_stale_pins_for_provider
from octop.infra.users.groups import RESOURCE_MODEL, GroupAccess, model_resource_key

logger = logging.getLogger(__name__)


async def sync_codex_catalog(services: Any, *, access_token: str | None = None) -> dict[str, Any]:
    """A failed discovery must never turn an existing catalog into an empty one."""
    repo = services.provider_repo
    row = repo.get_by_name(CODEX_PROVIDER_NAME)
    if not row or not row.api_key or row.base_url != CHATGPT_PLAN_BASE_URL:
        return {"ok": False, "reason": "authorization"}
    extra = parse_provider_extra(row)
    if extra.get("auth_mode") != CHATGPT_PLAN_AUTH_MODE:
        return {"ok": False, "reason": "authorization"}
    try:
        if access_token is None:
            if not plan_usage_enabled(load_credentials(services.paths)):
                return {"ok": False, "reason": "authorization"}
            access_token = await asyncio.to_thread(get_valid_access_token, services.paths)
        if not access_token:
            return {"ok": False, "reason": "authorization"}
        catalog = await asyncio.wait_for(
            discover_provider_models(
                ModelDiscoveryContext(
                    base_url=CHATGPT_PLAN_BASE_URL,
                    api_key=access_token,
                    provider_name=CODEX_PROVIDER_NAME,
                    extra=extra,
                )
            ),
            timeout=15,
        )
    except Exception as exc:
        logger.warning("ChatGPT catalog discovery failed (%s)", type(exc).__name__)
        return {"ok": False, "reason": "unavailable"}
    if not catalog:
        return {"ok": False, "reason": "empty"}

    # Reload after network I/O. A logout/account switch or another sync wins
    # over this request. Never overwrite concurrent edits with an old snapshot.
    current = repo.get(row.id)
    if (
        not current
        or current.api_key != row.api_key
        or current.models_json != row.models_json
        or current.extra_json != row.extra_json
        or current.base_url != row.base_url
    ):
        return {"ok": False, "reason": "changed"}

    saved = {m["id"]: m for m in current.get_models() if m.get("id")}
    models: list[dict[str, Any]] = []
    for item in catalog:
        mid = item["id"]
        previous = saved.get(mid, {})
        models.append(
            {
                **previous,
                **item,
                "enabled": previous.get("enabled", True),
                "api_mode": "responses",
                "api_fallback": "none",
            }
        )
    ids = {m["id"] for m in models}
    removed = [mid for mid in saved if mid not in ids]
    added = [m["id"] for m in models if m["id"] not in saved]
    enabled = {m["id"] for m in models if m["enabled"]}
    updates: dict[str, Any] = {}
    if current.get_models() != models:
        updates["models_json"] = json.dumps(models)
    if extra.get("default_model") and extra["default_model"] not in enabled:
        extra.pop("default_model")
        updates["extra_json"] = json.dumps(extra)
    if access_token != current.api_key:
        updates["api_key"] = access_token
    if updates:
        repo.update(row.id, **updates)
    if removed:
        access = GroupAccess(services.repos)
        for mid in removed:
            access.clear(RESOURCE_MODEL, model_resource_key(CODEX_PROVIDER_NAME, mid))
        clear_stale_pins_for_provider(
            agent_repo=services.agent_repo,
            settings_repo=services.settings_repo,
            provider_name=CODEX_PROVIDER_NAME,
            models=models,
        )
    return {
        "ok": True,
        "total": len(models),
        "enabled": len(enabled),
        "added": added,
        "removed": removed,
        "changed": bool(updates),
    }
