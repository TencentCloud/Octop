"""Coding-agent settings merge user and trusted project files."""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

from octop.code.settings import (
    agent_hooks,
    agent_settings,
    bind_agent,
    harness_mcp_spec,
    load_settings,
)


def _write(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")


def test_project_settings_override_user_and_merge_hooks(tmp_path: Path) -> None:
    home = tmp_path / "home"
    project = tmp_path / "project"
    _write(
        home / "settings.json",
        {
            "mcpServers": {"user": {"command": "user-server"}},
            "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "user-hook"}]}]},
            "ui": {"enableFollowupSuggestions": True},
        },
    )
    _write(
        project / ".octop" / "settings.json",
        {
            "mcpServers": {
                "user": {"command": "project-server"},
                "extra": {"url": "https://mcp.test"},
            },
            "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "project-hook"}]}]},
            "ui": {"enableFollowupSuggestions": False},
        },
    )

    loaded = load_settings(home, project, trusted=True)

    assert loaded.mcp_servers["user"]["command"] == "project-server"
    assert "extra" in loaded.mcp_servers
    assert [group["hooks"][0]["command"] for group in loaded.hooks["Stop"]] == [
        "user-hook",
        "project-hook",
    ]
    assert loaded.followup_suggestions is False


def test_untrusted_project_settings_are_ignored(tmp_path: Path) -> None:
    home = tmp_path / "home"
    project = tmp_path / "project"
    _write(home / "settings.json", {"mcpServers": {"user": {"command": "user-server"}}})
    _write(project / ".octop" / "settings.json", {"mcpServers": {"project": {"command": "nope"}}})

    loaded = load_settings(home, project, trusted=False)

    assert list(loaded.mcp_servers) == ["user"]


def test_harness_mcp_spec_accepts_command_and_url() -> None:
    stdio = harness_mcp_spec({"command": "npx", "args": ["-y", "demo"], "env": {"A": "1"}})
    remote = harness_mcp_spec({"httpUrl": "https://mcp.test", "headers": {"Authorization": "x"}})

    assert stdio == {
        "transport": "stdio",
        "command": "npx",
        "args": ["-y", "demo"],
        "env": {"A": "1"},
    }
    assert remote == {
        "transport": "http",
        "url": "https://mcp.test",
        "headers": {"Authorization": "x"},
    }
    assert harness_mcp_spec({"note": "missing"}) is None


def test_settings_bind_to_an_agent_that_cannot_be_weakly_referenced() -> None:
    agent = SimpleNamespace()
    settings = load_settings(Path("/missing-home"), Path("/missing-project"), trusted=False)
    hooks = object()

    bind_agent(agent, settings, hooks)

    assert agent_settings(agent) is settings
    assert agent_hooks(agent) is hooks
    assert agent_settings(SimpleNamespace()) is None
    assert agent_hooks(SimpleNamespace()) is None


def test_only_user_can_change_colors_and_shortcuts(tmp_path: Path) -> None:
    home, project = tmp_path / "home", tmp_path / "project"
    _write(
        home / "settings.json",
        {
            "ui": {
                "keybindings": {"todos": "f4", "stash": "f4", "expand": "escape"},
                "colors": {"accent": "#abcdef", "warn": "bad"},
            }
        },
    )
    _write(
        project / ".octop" / "settings.json",
        {"ui": {"keybindings": {"todos": "f6"}, "colors": {"accent": "#000000"}}},
    )
    settings = load_settings(home, project, trusted=True)
    assert settings.shortcuts == {"todos": "f4"}
    assert settings.colors == {"accent": "#abcdef"}
