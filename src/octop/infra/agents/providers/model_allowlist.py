"""Normalize expert model allowlists before persisting agent config."""

from __future__ import annotations

import logging
from typing import Any

logger = logging.getLogger(__name__)


def normalize_model_allowlist(raw: Any) -> list[str]:
    """Keep valid ``provider/model`` refs, preserving order."""
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, str):
            continue
        ref = item.strip()
        provider, sep, model_id = ref.partition("/")
        if not sep or not provider or not model_id or ref in seen:
            continue
        seen.add(ref)
        out.append(ref)
    return out


def apply_model_allowlist(
    config: dict[str, Any],
    default_model: str | None,
) -> tuple[dict[str, Any], str | None]:
    """Clean ``config.models``; fall back to AUTO if the default is outside it."""
    cleaned = normalize_model_allowlist(config.get("models"))
    result = dict(config)
    if cleaned:
        result["models"] = cleaned
    else:
        result.pop("models", None)

    default = (default_model or "").strip() or None
    if cleaned and default and default.lower() != "auto" and default not in cleaned:
        logger.warning("default_model %r is not in config.models; falling back to AUTO", default)
        default = None
    return result, default
