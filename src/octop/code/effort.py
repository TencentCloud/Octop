"""Thinking-effort choices for the model a coding session is using."""

from __future__ import annotations

from typing import Any

from octop.infra.agents.providers.reasoning import reasoning_request_parameters
from octop.infra.agents.providers.store import ProviderStore


def capability_for(services: Any, model_ref: str) -> dict[str, Any] | None:
    if not model_ref or services is None:
        return None
    repo = getattr(services, "provider_repo", None)
    paths = getattr(services, "paths", None)
    if repo is None or paths is None:
        return None
    store = ProviderStore(provider_repo=repo, paths=paths)
    return store.get_model_reasoning_capability(model_ref)


def effort_choices(capability: dict[str, Any] | None) -> list[str]:
    """``auto``, optional ``off``, then the model's effort names."""
    if capability is None:
        return []
    choices = ["auto"]
    if capability.get("toggle"):
        choices.append("off")
    choices.extend(str(item) for item in capability.get("efforts") or [])
    return choices


def reasoning_overrides(services: Any, model_ref: str, effort: str) -> dict[str, Any] | None:
    """Provider overrides for *effort*. ``None`` means leave the model default."""
    wanted = effort.strip().lower()
    if not wanted or wanted == "auto":
        return None
    capability = capability_for(services, model_ref)
    if capability is None:
        return None
    if wanted in {"off", "disabled"}:
        if not capability.get("toggle"):
            return None
        return reasoning_request_parameters(capability, mode="disabled", effort=None) or None
    if wanted not in effort_choices(capability):
        return None
    return reasoning_request_parameters(capability, mode="enabled", effort=wanted) or None
