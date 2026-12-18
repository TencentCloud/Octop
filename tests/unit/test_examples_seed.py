"""Tests for one-time first-boot seeding of bundled example themes and plugins."""

from __future__ import annotations

import shutil
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from octop.infra.examples_seed import (
    EXAMPLES_DIR_ENV,
    EXAMPLES_SEEDED_KEY,
    resolve_examples_dir,
    seed_examples_once,
)


class _MemSettingsRepo:
    def __init__(self) -> None:
        self.data: dict[str, str] = {}

    def get(self, key: str) -> str | None:
        return self.data.get(key)

    def set(self, key: str, value: str) -> None:
        self.data[key] = value


def _make_example_tree(root: Path) -> Path:
    theme_dir = root / "themes" / "demo-theme"
    theme_dir.mkdir(parents=True)
    (theme_dir / "theme.json").write_text('{"id": "demo-theme"}', encoding="utf-8")

    plugin_dir = root / "plugins" / "demo-plugin"
    plugin_dir.mkdir(parents=True)
    (plugin_dir / "plugin.yaml").write_text("id: demo-plugin\n", encoding="utf-8")
    return root


def _make_server(tmp_path: Path, settings: _MemSettingsRepo) -> Any:
    persisted: list[str] = []
    paths = SimpleNamespace(
        themes_dir=tmp_path / "themes",
        plugins_dir=tmp_path / "plugins",
        config=tmp_path / "config.json",
    )
    plugin_manager = SimpleNamespace(
        persist_plugin_tree=lambda pid: persisted.append(pid),
        persisted=persisted,
    )
    services = SimpleNamespace(
        settings_repo=settings,
        repos=SimpleNamespace(control_file_repo=None),
    )
    return SimpleNamespace(
        paths=paths,
        services=services,
        plugin_manager=plugin_manager,
        config=None,
    )


def test_seed_examples_once_copies_on_first_boot_only(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    src = _make_example_tree(tmp_path / "src_examples")
    monkeypatch.setenv(EXAMPLES_DIR_ENV, str(src))

    settings = _MemSettingsRepo()
    server = _make_server(tmp_path / "home", settings)

    themes, plugins = seed_examples_once(server)
    assert themes == ["demo-theme"]
    assert plugins == ["demo-plugin"]
    assert (server.paths.themes_dir / "demo-theme" / "theme.json").is_file()
    assert (server.paths.plugins_dir / "demo-plugin" / "plugin.yaml").is_file()
    assert settings.get(EXAMPLES_SEEDED_KEY) == "1"
    assert server.plugin_manager.persisted == ["demo-plugin"]

    # User deletes both examples; subsequent boot must NOT re-copy them.
    shutil.rmtree(server.paths.themes_dir / "demo-theme")
    shutil.rmtree(server.paths.plugins_dir / "demo-plugin")

    themes2, plugins2 = seed_examples_once(server)
    assert themes2 == []
    assert plugins2 == []
    assert not (server.paths.themes_dir / "demo-theme").exists()
    assert not (server.paths.plugins_dir / "demo-plugin").exists()


def test_resolve_examples_dir_can_be_disabled_via_env(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv(EXAMPLES_DIR_ENV, "off")
    assert resolve_examples_dir() is None
