"""A knowledge slot still points at a provider row that has been removed."""

from __future__ import annotations

from typing import Any


class KnowledgeProviderMissing(ValueError):
    """The selected provider id no longer has a row."""

    def __init__(self, slot: str, provider_id: str, model: str) -> None:
        self.slot = slot
        self.provider_id = provider_id
        self.model = model
        super().__init__(f"knowledge {slot} provider {provider_id!r} not found for model {model!r}")


def provider_row(provider_repo: Any, provider_id: str) -> Any | None:
    if provider_repo is None or not provider_id.isdigit():
        return None
    return provider_repo.get(int(provider_id))


def stale_reason(provider_repo: Any, provider_id: str) -> str | None:
    """``provider_not_found`` when a stored id does not resolve to a row."""
    pid = provider_id.strip()
    if not pid or provider_row(provider_repo, pid) is not None:
        return None
    return "provider_not_found"
