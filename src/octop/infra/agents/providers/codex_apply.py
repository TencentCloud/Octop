"""Apply Sign in with ChatGPT credentials to the Octop provider store."""

from __future__ import annotations

import json
from typing import Any

from octop.infra.agents.providers.codex_oauth import (
    CHATGPT_PLAN_BASE_URL,
    ChatGPTCredentials,
    save_credentials,
)
from octop.infra.utils.paths import PathLayout

CODEX_PROVIDER_NAME = "openai-codex"
CHATGPT_PLAN_AUTH_MODE = "chatgpt_plan"

CODEX_MODELS: list[dict[str, Any]] = [
    {
        "id": "gpt-5.4",
        "name": "GPT-5.4",
        "enabled": True,
        "input": ["text"],
        "api_mode": "responses",
    },
    {
        "id": "gpt-5.4-mini",
        "name": "GPT-5.4 mini",
        "enabled": True,
        "input": ["text"],
        "api_mode": "responses",
    },
    {
        "id": "gpt-5.5",
        "name": "GPT-5.5",
        "enabled": True,
        "input": ["text"],
        "api_mode": "responses",
    },
]


def is_chatgpt_plan_row(
    *,
    name: str | None = None,
    base_url: str | None = None,
    extra: dict[str, Any] | None = None,
) -> bool:
    """Return True when a provider row authenticates via Sign in with ChatGPT."""
    if isinstance(extra, dict) and extra.get("auth_mode") == CHATGPT_PLAN_AUTH_MODE:
        return True
    if name == CODEX_PROVIDER_NAME:
        return True
    return bool(base_url and "chatgpt.com/backend-api/codex" in base_url)


def _normalize_models(models: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    if not models:
        return [dict(m) for m in CODEX_MODELS]
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in models:
        mid = str(item.get("id") or "").strip()
        if not mid or mid in seen:
            continue
        seen.add(mid)
        out.append(
            {
                "id": mid,
                "name": str(item.get("name") or mid),
                "enabled": True,
                "input": list(item.get("input") or ["text"]),
                "api_mode": "responses",
            }
        )
    return out or [dict(m) for m in CODEX_MODELS]


def apply_codex_credentials(
    services: Any,
    paths: PathLayout,
    cred: ChatGPTCredentials,
    *,
    models: list[dict[str, Any]] | None = None,
    set_active: bool = True,
) -> int:
    """Create or update the ``openai-codex`` provider row. Returns provider id."""
    save_credentials(paths, cred)
    extra_json = json.dumps(
        {
            "auth_mode": CHATGPT_PLAN_AUTH_MODE,
            "chatgpt_email": cred.get("email", ""),
            "chatgpt_client_id": cred.get("client_id", ""),
        }
    )
    normalized_models = _normalize_models(models)
    models_json = json.dumps(normalized_models)
    row = services.provider_repo.get_by_name(CODEX_PROVIDER_NAME)
    if row is None:
        pid = services.provider_repo.create(
            name=CODEX_PROVIDER_NAME,
            kind="openai",
            base_url=CHATGPT_PLAN_BASE_URL,
            api_key=cred["access_token"],
            extra_json=extra_json,
            models_json=models_json,
            note="Sign in with ChatGPT",
        )
    else:
        services.provider_repo.update(
            row.id,
            kind="openai",
            base_url=CHATGPT_PLAN_BASE_URL,
            api_key=cred["access_token"],
            extra_json=extra_json,
            models_json=models_json,
            enabled=True,
        )
        pid = row.id
    if set_active:
        preferred = next(
            (m["id"] for m in normalized_models if m["id"] == "gpt-5.4"),
            normalized_models[0]["id"],
        )
        services.settings_repo.set_active_model(CODEX_PROVIDER_NAME, preferred)
    return int(pid)


def sync_refreshed_codex_api_key(services: Any, paths: PathLayout, access_token: str) -> None:
    row = services.provider_repo.get_by_name(CODEX_PROVIDER_NAME)
    if row is not None:
        services.provider_repo.update(row.id, api_key=access_token)
