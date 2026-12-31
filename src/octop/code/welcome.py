"""The expert's welcome line and quick prompts, resolved the way the web chat does."""

from __future__ import annotations

from typing import Any

from octop.infra.agents.experts.catalog import (
    ExpertCatalog,
    default_library_root,
    default_welcome_payload,
    read_workspace_manifest_data,
    welcome_payload_from_expert,
    welcome_payload_from_manifest_data,
)
from octop.infra.agents.settings.profile import welcome_from_row

_QUICK = 4


def _text(value: Any, locale: str) -> str:
    if not isinstance(value, dict):
        return ""
    return str(value.get(locale) or value.get("en") or value.get("zh") or "").strip()


async def load_welcome(row: Any, workspace: Any, locale: str) -> tuple[str, list[tuple[str, str]]]:
    """``(welcome, [(title, prompt), ...])`` for the start screen."""
    catalog = ExpertCatalog(default_library_root())
    catalog.refresh()
    manifest = await read_workspace_manifest_data(workspace)
    own = welcome_payload_from_manifest_data(manifest) if manifest else {}
    expert = catalog.get(str(getattr(row, "template_name", None) or ""))
    template = welcome_payload_from_expert(expert) if expert else {}
    fallback = default_welcome_payload(catalog)
    layers = (own, template, fallback)

    welcome = welcome_from_row(row) or next(
        (text for p in layers if (text := _text(p.get("welcome_message"), locale))), ""
    )
    cards: list[dict[str, Any]] = next(
        (p["quick_prompts"] for p in layers if p.get("quick_prompts")), []
    )
    quick = [
        (title, prompt)
        for card in cards
        if (title := _text(card.get("title"), locale))
        and (prompt := _text(card.get("prompt"), locale))
    ]
    return welcome, quick[:_QUICK]
