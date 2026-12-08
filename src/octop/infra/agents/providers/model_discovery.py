"""Provider-specific model discovery, independent of HTTP routers and chat probes.

An adapter is a ``(matches, fetch)`` pair. They are ordered from specific to
generic and the first match wins; each owns its endpoint, credentials and
response mapping.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

import httpx

from octop.infra.agents.providers.codex_apply import CHATGPT_OAUTH_AUTH_MODES
from octop.infra.agents.providers.codex_oauth import (
    CHATGPT_PLAN_BASE_URL,
    MODELS_URL,
    parse_chatgpt_model_catalog,
)
from octop.infra.agents.providers.headers import assemble_provider_headers
from octop.infra.agents.providers.magpie import is_magpie_provider, magpie_catalog_model

_DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
_TIMEOUT_S = 30.0

_STATIC_CATALOG_PRESETS = frozenset(
    {
        "tencent-coding-plan",
        "tencent-token-plan",
        "tencent-token-plan-enterprise-cn",
        "tencent-hy-token-plan",
    }
)


class ModelDiscoveryError(ValueError):
    """A credential-free error suitable for returning to the caller."""


@dataclass(frozen=True)
class ModelDiscoveryContext:
    base_url: str | None
    api_key: str = field(repr=False)
    provider_name: str | None = None
    extra: dict[str, Any] = field(default_factory=dict, repr=False)
    extra_headers: dict[str, str] = field(default_factory=dict, repr=False)
    presets: list[dict[str, Any]] = field(default_factory=list)

    @property
    def root(self) -> str:
        return (self.base_url or "").strip().rstrip("/") or _DEFAULT_OPENAI_BASE_URL


def _bearer_headers(context: ModelDiscoveryContext, *, probe: bool = True) -> dict[str, str]:
    headers = {"Authorization": f"Bearer {context.api_key}"}
    headers.update(
        assemble_provider_headers(
            context.provider_name,
            context.extra_headers,
            base_url=context.base_url,
            extra=context.extra,
            probe=probe,
        )
        or {}
    )
    return headers


async def _get_json(url: str, headers: dict[str, str]) -> Any:
    async with httpx.AsyncClient(timeout=_TIMEOUT_S) as client:
        response = await client.get(url, headers=headers)
    if response.status_code >= 400:
        detail = response.text.strip()
        if len(detail) > 300:
            detail = detail[:300] + "…"
        raise ModelDiscoveryError(
            f"HTTP {response.status_code}" + (f": {detail}" if detail else "")
        )
    try:
        return response.json()
    except Exception:
        raise ModelDiscoveryError("response is not valid JSON (expected a model list)") from None


def _openai_items(payload: Any) -> list[dict[str, Any]]:
    data = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(data, list):
        raise ModelDiscoveryError("response is not OpenAI-compatible (expected {data: [{id, …}]})")
    return [item for item in data if isinstance(item, dict)]


def _dedupe(models: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_id: dict[str, dict[str, Any]] = {}
    for model in models:
        by_id.setdefault(str(model["id"]), model)
    return list(by_id.values())


# --- static preset catalogs (Token Plan and HY Token Plan share a URL) -------


def _static_catalog(context: ModelDiscoveryContext) -> list[dict[str, Any]] | None:
    for preset in context.presets:
        if (
            preset["id"] in _STATIC_CATALOG_PRESETS
            and context.provider_name in {preset["id"], preset["name"]}
            and context.root == (preset.get("base_url") or "").strip().rstrip("/")
        ):
            return list(preset["models"])
    return None


async def _fetch_static(context: ModelDiscoveryContext) -> list[dict[str, Any]]:
    return _static_catalog(context) or []


# --- Sign in with ChatGPT -----------------------------------------------------


def _is_chatgpt_plan(context: ModelDiscoveryContext) -> bool:
    # Both conditions: a same-named custom row must never receive the OAuth token.
    return (
        context.extra.get("auth_mode") in CHATGPT_OAUTH_AUTH_MODES
        or bool(context.extra.get("chatgpt_plan"))
    ) and context.root == CHATGPT_PLAN_BASE_URL


async def _fetch_chatgpt_plan(context: ModelDiscoveryContext) -> list[dict[str, Any]]:
    """The account catalog, as the official docs describe.

    ``GET https://api.openai.com/v1/models`` with the plan access token only;
    keep ``visibility == "list"`` entries in server order, show ``display_name``.
    https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
    """
    payload = await _get_json(MODELS_URL, {"Authorization": f"Bearer {context.api_key}"})
    if not isinstance(payload, dict) or not isinstance(payload.get("models"), list):
        raise ModelDiscoveryError(
            "response is not a ChatGPT plan catalog (expected {models: [{slug, …}]})"
        )
    return _dedupe(parse_chatgpt_model_catalog(payload))


# --- Magpie ---------------------------------------------------------------------


def _is_magpie(context: ModelDiscoveryContext) -> bool:
    return is_magpie_provider(
        provider_name=context.provider_name, base_url=context.base_url, extra=context.extra
    )


async def _fetch_magpie(context: ModelDiscoveryContext) -> list[dict[str, Any]]:
    # Listing must not invent a Magpie session, hence probe=False.
    payload = await _get_json(f"{context.root}/models", _bearer_headers(context, probe=False))
    models = [m for item in _openai_items(payload) if (m := magpie_catalog_model(item)) is not None]
    return sorted(_dedupe(models), key=lambda m: str(m["id"]))


# --- OpenAI-compatible fallback ---------------------------------------------------


async def _fetch_openai_compatible(context: ModelDiscoveryContext) -> list[dict[str, Any]]:
    payload = await _get_json(f"{context.root}/models", _bearer_headers(context))
    models = [
        {"id": raw.strip(), "name": raw.strip()}
        for item in _openai_items(payload)
        if isinstance(raw := item.get("id"), str) and raw.strip()
    ]
    return sorted(_dedupe(models), key=lambda m: str(m["id"]))


ModelDiscoveryAdapter = tuple[
    Callable[[ModelDiscoveryContext], bool],
    Callable[[ModelDiscoveryContext], Awaitable[list[dict[str, Any]]]],
]

# Specific adapters precede the OpenAI-compatible fallback.
MODEL_DISCOVERY_ADAPTERS: tuple[ModelDiscoveryAdapter, ...] = (
    (_is_chatgpt_plan, _fetch_chatgpt_plan),
    (lambda context: _static_catalog(context) is not None, _fetch_static),
    (_is_magpie, _fetch_magpie),
    (lambda context: True, _fetch_openai_compatible),
)


async def discover_provider_models(context: ModelDiscoveryContext) -> list[dict[str, Any]]:
    for matches, fetch in MODEL_DISCOVERY_ADAPTERS:
        if matches(context):
            return await fetch(context)
    raise ModelDiscoveryError("no model discovery adapter")
