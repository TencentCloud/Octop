"""Resolved model list across enabled providers."""

from __future__ import annotations

import json
from typing import Any

from octop.infra.agents.providers.model_flags import (
    is_chat_eligible_model,
    is_embedding_provider,
)
from octop.infra.agents.providers.reasoning import reasoning_capability
from octop.infra.agents.providers.store import resolve_provider_display_name


def _provider_extra(provider: Any) -> dict[str, Any] | None:
    raw = getattr(provider, "extra_json", None)
    if not raw:
        return None
    try:
        parsed = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, json.JSONDecodeError):
        return None
    return parsed if isinstance(parsed, dict) else None


def list_resolved_models(providers: list[Any]) -> list[dict[str, Any]]:
    """Return chat-eligible enabled models for providers with credentials.

    Embedding-only models (``embedding: true`` / ``task: embedding`` / ONNX
    local) and entire ``purpose=embedding`` providers are excluded so they
    never appear in chat pickers or auto-route.
    """
    resolved: list[dict[str, Any]] = []
    for provider in providers:
        if not provider.enabled or not provider.api_key:
            continue
        provider_name = str(getattr(provider, "name", "") or "")
        provider_api_key = str(getattr(provider, "api_key", "") or "") or None
        extra = _provider_extra(provider)
        provider_display_name = resolve_provider_display_name(extra)
        models = provider.get_models()
        if is_embedding_provider(
            provider_name=provider_name,
            provider_api_key=provider_api_key,
            extra=extra,
            models=models,
        ):
            continue
        for m in models:
            if not is_chat_eligible_model(
                m, provider_name=provider_name, provider_api_key=provider_api_key
            ):
                continue
            # Total context drives the UI ring; prompt and output caps remain
            # separately available for runtime budgeting and model settings.
            window = m.get("context_window") or m.get("max_input_tokens")
            max_input = m.get("max_input_tokens") or window
            max_output = m.get("max_output_tokens") or m.get("max_tokens")
            resolved.append(
                {
                    "provider_id": provider.id,
                    "provider_name": provider.name,
                    "provider_display_name": provider_display_name,
                    "provider_kind": provider.kind,
                    "model": m["id"],
                    "name": m.get("name") or m["id"],
                    "input": m.get("input") or ["text"],
                    "reasoning": reasoning_capability(m, base_url=provider.base_url) is not None,
                    "reasoning_config": reasoning_capability(m, base_url=provider.base_url),
                    "context_window": window,
                    "max_tokens": max_output,
                    "max_output_tokens": max_output,
                    "max_input_tokens": max_input,
                }
            )
    return resolved
