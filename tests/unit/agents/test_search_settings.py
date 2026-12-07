"""Unit tests for host-global search provider settings persisted in SettingsRepo."""

from __future__ import annotations

import json
import os

import pytest

from octop.infra.agents.settings.search import (
    KIMI_SEARCH_SETTINGS_KEY,
    MOONSHOT_SEARCH_REGION_ENV,
    KimiSearchSettings,
    delete_kimi_search_settings,
    load_kimi_search_settings,
    save_kimi_search_settings,
    sync_search_settings_env,
)
from octop.infra.errors import OctopError


class _MemSettingsRepo:
    def __init__(self) -> None:
        self._data: dict[str, str] = {}

    def get(self, key: str) -> str | None:
        return self._data.get(key)

    def set(self, key: str, value: str) -> None:
        self._data[key] = value

    def delete(self, key: str) -> None:
        self._data.pop(key, None)


def test_kimi_search_settings_roundtrip_and_corrupt_recovery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv(MOONSHOT_SEARCH_REGION_ENV, raising=False)
    repo = _MemSettingsRepo()

    assert load_kimi_search_settings(repo) == KimiSearchSettings(region="cn")

    saved = save_kimi_search_settings(repo, region=" INTL ")
    assert saved == KimiSearchSettings(region="intl")
    assert json.loads(repo.get(KIMI_SEARCH_SETTINGS_KEY) or "{}") == {"region": "intl"}
    assert load_kimi_search_settings(repo) == saved
    assert os.environ[MOONSHOT_SEARCH_REGION_ENV] == "intl"

    delete_kimi_search_settings(repo)
    assert repo.get(KIMI_SEARCH_SETTINGS_KEY) is None
    assert MOONSHOT_SEARCH_REGION_ENV not in os.environ

    repo.set(KIMI_SEARCH_SETTINGS_KEY, "{not-json")
    assert load_kimi_search_settings(repo) == KimiSearchSettings(region="cn")


def test_save_kimi_search_settings_rejects_invalid_region() -> None:
    repo = _MemSettingsRepo()
    with pytest.raises(OctopError, match="invalid Kimi search region"):
        save_kimi_search_settings(repo, region="eu")


def test_sync_search_settings_env_overrides_stale_env(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo = _MemSettingsRepo()
    monkeypatch.setenv(MOONSHOT_SEARCH_REGION_ENV, "intl")
    sync_search_settings_env(repo)
    assert os.environ[MOONSHOT_SEARCH_REGION_ENV] == "intl"

    repo.set(KIMI_SEARCH_SETTINGS_KEY, json.dumps({"region": "cn"}))
    sync_search_settings_env(repo)
    assert os.environ[MOONSHOT_SEARCH_REGION_ENV] == "cn"
