"""Host-global non-secret settings for web-search providers (SQLite ``settings``)."""

from __future__ import annotations

import json
import logging
import os
from dataclasses import dataclass
from typing import Any, Literal

from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.errors import ErrorCode, OctopError

logger = logging.getLogger(__name__)

KIMI_SEARCH_SETTINGS_KEY = "search.kimi"
KimiSearchRegion = Literal["cn", "intl"]
DEFAULT_KIMI_REGION: KimiSearchRegion = "cn"
MOONSHOT_SEARCH_REGION_ENV = "MOONSHOT_SEARCH_REGION"
_VALID_KIMI_REGIONS: frozenset[str] = frozenset({"cn", "intl"})


@dataclass(frozen=True)
class KimiSearchSettings:
    """Persisted non-secret settings for Kimi Search under ``search.kimi``."""

    region: KimiSearchRegion = DEFAULT_KIMI_REGION

    def to_storage_dict(self) -> dict[str, str]:
        return {"region": self.region}


def search_settings_key(provider_id: str) -> str:
    """Return the per-provider ``SettingsRepo`` key (e.g. ``search.kimi``)."""
    return f"search.{provider_id}"


def normalize_kimi_region(value: Any, *, strict: bool = False) -> KimiSearchRegion:
    """Normalize a Kimi search region string to ``'cn'`` or ``'intl'``."""
    if value is None:
        if strict:
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                "Kimi search region must be 'cn' or 'intl'",
            )
        return DEFAULT_KIMI_REGION
    if not isinstance(value, str):
        if strict:
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                "Kimi search region must be 'cn' or 'intl'",
            )
        return DEFAULT_KIMI_REGION
    normalized = value.strip().lower()
    if not normalized:
        if strict:
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                "Kimi search region must be 'cn' or 'intl'",
            )
        return DEFAULT_KIMI_REGION
    if normalized not in _VALID_KIMI_REGIONS:
        if strict:
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                f"invalid Kimi search region: {normalized!r} (expected 'cn' or 'intl')",
            )
        return DEFAULT_KIMI_REGION
    return "intl" if normalized == "intl" else "cn"


def load_kimi_search_settings(settings_repo: SettingsRepo | None) -> KimiSearchSettings:
    """Load ``search.kimi`` from ``SettingsRepo``; degrades corrupt JSON to default."""
    if settings_repo is None:
        return KimiSearchSettings()
    raw = settings_repo.get(KIMI_SEARCH_SETTINGS_KEY)
    if not raw:
        return KimiSearchSettings()
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        logger.warning(
            "Corrupt %s JSON in settings table; using defaults", KIMI_SEARCH_SETTINGS_KEY
        )
        return KimiSearchSettings()
    if not isinstance(parsed, dict):
        return KimiSearchSettings()
    return KimiSearchSettings(region=normalize_kimi_region(parsed.get("region")))


def save_kimi_search_settings(
    settings_repo: SettingsRepo,
    *,
    region: Any,
) -> KimiSearchSettings:
    """Validate, persist ``search.kimi`` in ``SettingsRepo``, and sync runtime env."""
    normalized = normalize_kimi_region(region, strict=True)
    saved = KimiSearchSettings(region=normalized)
    settings_repo.set(
        KIMI_SEARCH_SETTINGS_KEY,
        json.dumps(saved.to_storage_dict(), ensure_ascii=False),
    )
    os.environ[MOONSHOT_SEARCH_REGION_ENV] = saved.region
    return saved


def delete_kimi_search_settings(settings_repo: SettingsRepo) -> KimiSearchSettings:
    """Delete ``search.kimi`` from ``SettingsRepo`` and clear runtime env override."""
    settings_repo.delete(KIMI_SEARCH_SETTINGS_KEY)
    os.environ.pop(MOONSHOT_SEARCH_REGION_ENV, None)
    return KimiSearchSettings()


def sync_search_settings_env(settings_repo: SettingsRepo | None) -> None:
    """Sync persisted ``SettingsRepo`` search options into process env for harness."""
    if settings_repo is None:
        return
    raw = settings_repo.get(KIMI_SEARCH_SETTINGS_KEY)
    if not raw:
        return
    settings = load_kimi_search_settings(settings_repo)
    os.environ[MOONSHOT_SEARCH_REGION_ENV] = settings.region


__all__ = [
    "DEFAULT_KIMI_REGION",
    "KIMI_SEARCH_SETTINGS_KEY",
    "KimiSearchRegion",
    "KimiSearchSettings",
    "MOONSHOT_SEARCH_REGION_ENV",
    "delete_kimi_search_settings",
    "load_kimi_search_settings",
    "normalize_kimi_region",
    "save_kimi_search_settings",
    "search_settings_key",
    "sync_search_settings_env",
]
