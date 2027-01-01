"""Tests for security settings store."""

from __future__ import annotations

from unittest.mock import MagicMock

from octop_harness.security.models import SecurityPolicy

from octop.infra.agents.security import SecuritySettingsStore, tool_execution_may_pause


def test_load_defaults_when_missing() -> None:
    repo = MagicMock()
    repo.get.return_value = None
    store = SecuritySettingsStore(settings_repo=repo)
    policy = store.load()
    assert policy.hitl.enabled is False
    assert policy.tool_guard.enabled is True
    assert policy.tool_guard.mode == "warn"
    assert policy.resolve_interrupt_on() is None


def test_save_round_trip() -> None:
    repo = MagicMock()
    repo.get.return_value = None
    store = SecuritySettingsStore(settings_repo=repo)
    policy = SecurityPolicy.from_dict({"hitl": {"enabled": False}})
    saved = store.save(policy)
    assert saved.hitl.enabled is False
    repo.set.assert_called_once()
    key, raw = repo.set.call_args[0]
    assert key == "security_policy"
    assert '"enabled": false' in raw or '"enabled": false' in raw.replace(" ", "")


def test_tool_execution_may_pause() -> None:
    assert tool_execution_may_pause(SecurityPolicy.defaults()) is False
    assert tool_execution_may_pause(SecurityPolicy.from_dict({"hitl": {"enabled": True}})) is True
    assert (
        tool_execution_may_pause(
            SecurityPolicy.from_dict({"tool_guard": {"enabled": True, "mode": "require_approval"}})
        )
        is True
    )
    assert (
        tool_execution_may_pause(
            SecurityPolicy.from_dict({"tool_guard": {"enabled": False, "mode": "require_approval"}})
        )
        is False
    )


def test_harness_policy_covers_write_env_file_for_defaults_and_write_file() -> None:
    repo = MagicMock()
    repo.get.return_value = None
    store = SecuritySettingsStore(settings_repo=repo)
    default_policy = store.harness_policy()
    assert isinstance(default_policy.hitl.tools, list)
    assert "write_file" in default_policy.hitl.tools
    assert "write_env_file" in default_policy.hitl.tools

    repo.get.return_value = '{"hitl": {"enabled": true, "tools": ["execute", "write_file"]}}'
    saved_policy = store.harness_policy()
    assert saved_policy.hitl.tools == ["execute", "write_file", "write_env_file"]

    repo.get.return_value = '{"hitl": {"enabled": true, "tools": ["write_file", "write_env_file"]}}'
    dedup_policy = store.harness_policy()
    assert dedup_policy.hitl.tools == ["write_file", "write_env_file"]

    repo.get.return_value = '{"hitl": {"enabled": true, "tools": ["execute"]}}'
    custom_policy = store.harness_policy()
    assert custom_policy.hitl.tools == ["execute"]
