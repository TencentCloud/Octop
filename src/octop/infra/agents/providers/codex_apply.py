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
# Responses fields this OAuth route rejects. Harness drops whatever names it
# is given; this list stays with the host that knows the route.
CHATGPT_OAUTH_UNSUPPORTED_PARAMS: tuple[str, ...] = (
    "background",
    "conversation",
    "max_output_tokens",
    "max_tool_calls",
    "metadata",
    "moderation",
    "multi_agent",
    "previous_response_id",
    "prompt",
    "prompt_cache_retention",
    "safety_identifier",
    "temperature",
    "top_logprobs",
    "top_p",
    "truncation",
    "user",
)


def is_chatgpt_plan_row(
    *,
    name: str | None = None,
    base_url: str | None = None,
    extra: dict[str, Any] | None = None,
) -> bool:
    """Return True when a provider row authenticates via Sign in with ChatGPT."""
    if isinstance(extra, dict) and (
        extra.get("auth_mode") == CHATGPT_PLAN_AUTH_MODE or bool(extra.get("chatgpt_plan"))
    ):
        return True
    if name == CODEX_PROVIDER_NAME:
        return True
    return bool(base_url and "chatgpt.com/backend-api/codex" in base_url)


def apply_codex_credentials(
    services: Any,
    paths: PathLayout,
    cred: ChatGPTCredentials,
) -> int:
    """Bind credentials before discovery, retaining the last catalog on failure."""
    save_credentials(paths, cred)
    row = services.provider_repo.get_by_name(CODEX_PROVIDER_NAME)
    # Reauthorization replaces account-specific headers, not user settings.
    try:
        previous = json.loads(row.extra_json or "{}") if row else {}
    except json.JSONDecodeError:
        previous = {}
    settings = {
        key: previous[key]
        for key in ("display_name", "default_model", "stream_usage")
        if isinstance(previous, dict) and key in previous
    }
    extra_json = json.dumps(
        {
            **settings,
            "auth_mode": CHATGPT_PLAN_AUTH_MODE,
            "chatgpt_email": cred.get("email", ""),
            "chatgpt_client_id": cred.get("client_id", ""),
        }
    )
    if row is None:
        pid = services.provider_repo.create(
            name=CODEX_PROVIDER_NAME,
            kind="openai",
            base_url=CHATGPT_PLAN_BASE_URL,
            api_key=cred["access_token"],
            extra_json=extra_json,
            models_json="[]",
            note="Sign in with ChatGPT",
        )
    else:
        services.provider_repo.update(
            row.id,
            kind="openai",
            base_url=CHATGPT_PLAN_BASE_URL,
            api_key=cred["access_token"],
            extra_json=extra_json,
            enabled=True,
        )
        pid = row.id
    return int(pid)


def sync_refreshed_codex_api_key(services: Any, paths: PathLayout, access_token: str) -> None:
    row = services.provider_repo.get_by_name(CODEX_PROVIDER_NAME)
    if row is not None:
        services.provider_repo.update(row.id, api_key=access_token)
