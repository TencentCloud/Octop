"""Unit tests for IM channel → managed CLI connector synchronization."""

from __future__ import annotations

import json
import threading
import time
from types import SimpleNamespace
from typing import Any

import pytest

from octop.infra.connectors.channel_sync import (
    cleanup_channel_connector,
    get_managed_connector_summary,
    on_connector_authorized,
    sync_channel_connector,
)
from octop.infra.connectors.gateway.cli_install import (
    reset_cli_install_state,
    start_background_cli_install,
)
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.services import RepoBundle


def _make_repos(tmp_path: Any) -> RepoBundle:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    return RepoBundle.from_pool(pool)


def _seed_user_and_agent(repos: RepoBundle) -> tuple[int, str]:
    user_id = repos.user_repo.create(username="alice", password_hash="x", role="admin")
    agent_id = "agent-1"
    repos.agent_repo.create(agent_id=agent_id, user_id=user_id, name="Alice Expert")
    return user_id, agent_id


def _channel_row(
    *,
    channel_id: str = "ch-1",
    agent_id: str = "agent-1",
    user_id: int = 1,
    kind: str = "wecom",
    name: str = "My WeCom",
    config: dict[str, Any] | None = None,
) -> Any:
    return SimpleNamespace(
        channel_id=channel_id,
        agent_id=agent_id,
        user_id=user_id,
        kind=kind,
        name=name,
        enabled=1,
        config_json=json.dumps(config or {}),
    )


@pytest.fixture(autouse=True)
def _reset_bg_install(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    reset_cli_install_state()


def test_wecom_ready_attaches_immediately(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> None:
    repos = _make_repos(tmp_path)
    user_id, agent_id = _seed_user_and_agent(repos)
    monkeypatch.setattr(
        "octop.infra.connectors.channel_sync.cli_install_status",
        lambda kind, **_kw: {
            "kind": kind,
            "installed": True,
            "installing": False,
            "last_error": None,
            "install_command": "npm install -g @wecom/cli",
        },
    )
    row = _channel_row(
        agent_id=agent_id,
        user_id=user_id,
        kind="wecom",
        config={"bot_id": "b1", "secret": "s1"},
    )
    summary = sync_channel_connector(repos=repos, channel_row=row, can_install_cli=True)
    assert summary is not None
    assert summary["kind"] == "wecom-cli"
    assert summary["status"] == "ready"
    assert summary["auto_attached"] is True

    agent = repos.agent_repo.get(agent_id)
    assert agent is not None
    assert json.loads(agent.mcp_servers or "[]") == [summary["mcp_server_name"]]


def test_dingtalk_waits_for_auth_then_attaches(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    repos = _make_repos(tmp_path)
    user_id, agent_id = _seed_user_and_agent(repos)
    monkeypatch.setattr(
        "octop.infra.connectors.channel_sync.cli_install_status",
        lambda kind, **_kw: {
            "kind": kind,
            "installed": True,
            "installing": False,
            "last_error": None,
            "install_command": "npm install -g dingtalk-workspace-cli",
        },
    )
    row = _channel_row(
        agent_id=agent_id,
        user_id=user_id,
        kind="dingtalk",
        config={"client_id": "ding1", "client_secret": "sec1"},
    )
    summary = sync_channel_connector(repos=repos, channel_row=row, can_install_cli=True)
    assert summary is not None
    assert summary["status"] == "awaiting_auth"
    assert summary["auto_attached"] is False

    agent = repos.agent_repo.get(agent_id)
    assert agent is not None
    assert json.loads(agent.mcp_servers or "[]") == []

    attached = on_connector_authorized(repos=repos, instance_id=summary["instance_id"])
    assert attached is True
    refreshed = get_managed_connector_summary(
        connector_repo=repos.connector_repo, user_id=user_id, channel_id=row.channel_id
    )
    assert refreshed is not None
    assert refreshed["status"] == "ready"
    assert refreshed["auto_attached"] is True


def test_auto_enable_tools_false_skips_creation(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    repos = _make_repos(tmp_path)
    user_id, agent_id = _seed_user_and_agent(repos)
    row = _channel_row(
        agent_id=agent_id,
        user_id=user_id,
        kind="feishu",
        config={"app_id": "cli_1", "app_secret": "sec_1", "auto_enable_tools": False},
    )
    summary = sync_channel_connector(repos=repos, channel_row=row, can_install_cli=True)
    assert summary is None
    assert repos.connector_repo.list_by_user(user_id) == []


def test_cleanup_detaches_and_deletes_connector(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    repos = _make_repos(tmp_path)
    user_id, agent_id = _seed_user_and_agent(repos)
    monkeypatch.setattr(
        "octop.infra.connectors.channel_sync.cli_install_status",
        lambda kind, **_kw: {
            "kind": kind,
            "installed": True,
            "installing": False,
            "last_error": None,
            "install_command": "",
        },
    )
    row = _channel_row(
        agent_id=agent_id,
        user_id=user_id,
        kind="feishu",
        config={"app_id": "cli_1", "app_secret": "sec_1"},
    )
    summary = sync_channel_connector(repos=repos, channel_row=row, can_install_cli=True)
    assert summary is not None

    cleanup_channel_connector(repos=repos, channel_row=row)
    assert repos.connector_repo.list_by_user(user_id) == []
    agent = repos.agent_repo.get(agent_id)
    assert agent is not None
    assert json.loads(agent.mcp_servers or "[]") == []


def test_background_cli_install_deduplicates_and_calls_callback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    gate = threading.Event()
    calls = 0

    def _fake_status(kind: str) -> dict[str, Any]:
        return {
            "kind": kind,
            "installed": False,
            "installing": False,
            "last_error": None,
            "install_command": "npm install -g @wecom/cli",
        }

    def _fake_install(kind: str) -> dict[str, Any]:
        nonlocal calls
        calls += 1
        gate.wait(timeout=2.0)
        return {"ok": True, "kind": kind, "installed": True}

    monkeypatch.setattr(
        "octop.infra.connectors.gateway.cli_install.cli_install_status", _fake_status
    )
    monkeypatch.setattr(
        "octop.infra.connectors.gateway.cli_install.install_connector_cli", _fake_install
    )

    done: list[dict[str, Any]] = []
    r1 = start_background_cli_install("wecom-cli", on_complete=done.append)
    r2 = start_background_cli_install("wecom-cli", on_complete=done.append)
    assert r1["state"] == "installing"
    assert r2["state"] == "installing"
    gate.set()
    for _ in range(50):
        if len(done) == 2:
            break
        time.sleep(0.02)
    assert calls == 1
    assert len(done) == 2
    assert all(item["ok"] for item in done)


def test_toggle_auto_enable_tools_detaches_and_reattaches(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    repos = _make_repos(tmp_path)
    user_id, agent_id = _seed_user_and_agent(repos)
    monkeypatch.setattr(
        "octop.infra.connectors.channel_sync.cli_install_status",
        lambda kind, **_kw: {
            "kind": kind,
            "installed": True,
            "installing": False,
            "last_error": None,
            "install_command": "",
        },
    )
    changed_count = 0

    def _on_changed() -> None:
        nonlocal changed_count
        changed_count += 1

    row_on = _channel_row(
        agent_id=agent_id,
        user_id=user_id,
        kind="wecom",
        config={"bot_id": "b1", "secret": "s1", "auto_enable_tools": True},
    )
    summary = sync_channel_connector(
        repos=repos, channel_row=row_on, can_install_cli=True, on_changed=_on_changed
    )
    assert summary is not None and summary["auto_attached"] is True
    assert changed_count == 1

    row_off = _channel_row(
        agent_id=agent_id,
        user_id=user_id,
        kind="wecom",
        config={"bot_id": "b1", "secret": "s1", "auto_enable_tools": False},
    )
    assert (
        sync_channel_connector(
            repos=repos, channel_row=row_off, can_install_cli=True, on_changed=_on_changed
        )
        is None
    )
    agent = repos.agent_repo.get(agent_id)
    assert agent is not None
    assert json.loads(agent.mcp_servers or "[]") == []
    assert changed_count == 2

    re_enabled = sync_channel_connector(
        repos=repos, channel_row=row_on, can_install_cli=True, on_changed=_on_changed
    )
    assert re_enabled is not None and re_enabled["auto_attached"] is True
    agent = repos.agent_repo.get(agent_id)
    assert agent is not None
    assert json.loads(agent.mcp_servers or "[]") == [summary["mcp_server_name"]]


def test_cli_install_status_skip_version_avoids_subprocess(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from tests.support.fakes import fake_bin_path

    from octop.infra.connectors.gateway.cli_install import cli_install_status

    monkeypatch.setattr(
        "octop.infra.connectors.gateway.cli_install._locate_binary",
        lambda _spec: fake_bin_path("wecom-cli"),
    )

    def _fail_read_version(_path: str) -> str | None:
        raise AssertionError("_read_version must not be called when include_version=False")

    monkeypatch.setattr(
        "octop.infra.connectors.gateway.cli_install._read_version", _fail_read_version
    )
    status = cli_install_status("wecom-cli", include_version=False)
    assert status["installed"] is True
    assert status["version"] is None


def test_duplicate_channel_name_across_agents_avoids_display_name_collision(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    repos = _make_repos(tmp_path)
    user_id, agent1 = _seed_user_and_agent(repos)
    agent2 = "agent-2"
    repos.agent_repo.create(agent_id=agent2, user_id=user_id, name="Second Expert")
    monkeypatch.setattr(
        "octop.infra.connectors.channel_sync.cli_install_status",
        lambda kind, **_kw: {
            "kind": kind,
            "installed": True,
            "installing": False,
            "last_error": None,
            "install_command": "",
        },
    )
    r1 = _channel_row(
        channel_id="ch-0001",
        agent_id=agent1,
        user_id=user_id,
        kind="wecom",
        name="wecom",
        config={"bot_id": "b1", "secret": "s1"},
    )
    r2 = _channel_row(
        channel_id="ch-0002",
        agent_id=agent2,
        user_id=user_id,
        kind="wecom",
        name="wecom",
        config={"bot_id": "b2", "secret": "s2"},
    )
    s1 = sync_channel_connector(repos=repos, channel_row=r1, can_install_cli=True)
    s2 = sync_channel_connector(repos=repos, channel_row=r2, can_install_cli=True)
    assert s1 is not None and s2 is not None
    assert s1["display_name"] != s2["display_name"]
    assert "企业微信" in s1["display_name"]
    assert len(repos.connector_repo.list_by_user(user_id)) == 2


def test_friendly_display_name_zh_and_en(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> None:
    repos = _make_repos(tmp_path)
    user_id, agent_id = _seed_user_and_agent(repos)
    repos.agent_repo.update_config(agent_id, name="小通")
    monkeypatch.setattr(
        "octop.infra.connectors.channel_sync.cli_install_status",
        lambda kind, **_kw: {
            "kind": kind,
            "installed": True,
            "installing": False,
            "last_error": None,
            "install_command": "",
        },
    )
    feishu_row = _channel_row(
        channel_id="ch-feishu-zh",
        agent_id=agent_id,
        user_id=user_id,
        kind="feishu",
        name="feishu",
        config={"app_id": "cli_a", "app_secret": "sec_a"},
    )
    zh_summary = sync_channel_connector(repos=repos, channel_row=feishu_row, locale="zh")
    assert zh_summary is not None
    assert zh_summary["display_name"] == "小通 · 飞书"

    ding_row = _channel_row(
        channel_id="ch-ding-en",
        agent_id=agent_id,
        user_id=user_id,
        kind="dingtalk",
        name="dingtalk",
        config={"client_id": "cid", "client_secret": "csec"},
    )
    en_summary = sync_channel_connector(repos=repos, channel_row=ding_row, locale="en")
    assert en_summary is not None
    assert en_summary["display_name"] == "小通 · DingTalk"

    # Very long + multiline agent name: collapsed, truncated to <= 64 chars, platform suffix preserved,
    # and duplicate suffix still stays within 64 chars.
    repos.agent_repo.update_config(agent_id, name="超长专家名称\n" + "测试" * 40)
    long_row_1 = _channel_row(
        channel_id="ch-long-0001",
        agent_id=agent_id,
        user_id=user_id,
        kind="wecom",
        name="wecom",
        config={"bot_id": "b1", "secret": "s1"},
    )
    long_row_2 = _channel_row(
        channel_id="ch-long-0002",
        agent_id=agent_id,
        user_id=user_id,
        kind="wecom",
        name="wecom",
        config={"bot_id": "b2", "secret": "s2"},
    )
    l1 = sync_channel_connector(repos=repos, channel_row=long_row_1, locale="zh")
    l2 = sync_channel_connector(repos=repos, channel_row=long_row_2, locale="zh")
    assert l1 is not None and l2 is not None
    assert "\n" not in l1["display_name"]
    assert len(l1["display_name"]) <= 64
    assert l1["display_name"].endswith(" · 企业微信")
    assert len(l2["display_name"]) <= 64
    assert l2["display_name"] != l1["display_name"]


def test_gateway_can_user_install_cli_and_sync_hooks(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    from octop.infra.gateway.gateway import Gateway

    repos = _make_repos(tmp_path)
    user_id, agent_id = _seed_user_and_agent(repos)
    invalidated: list[int] = []
    gw = object.__new__(Gateway)
    gw._repos = repos  # type: ignore[attr-defined]
    gw._agent_manager = SimpleNamespace(  # type: ignore[attr-defined]
        invalidate_mcp_tool_cache=invalidated.append
    )
    monkeypatch.setattr(
        "octop.infra.connectors.channel_sync.cli_install_status",
        lambda kind, **_kw: {
            "kind": kind,
            "installed": True,
            "installing": False,
            "last_error": None,
            "install_command": "",
        },
    )

    assert gw._can_user_install_cli(user_id) is True
    row = _channel_row(
        channel_id="ch-gw-1",
        agent_id=agent_id,
        user_id=user_id,
        kind="wecom",
        name="wecom",
        config={"bot_id": "b1", "secret": "s1"},
    )
    gw._sync_managed_connector(row)
    summary = gw.managed_connector_summary(row)
    assert summary is not None and summary["status"] == "ready"
    assert invalidated == [user_id]

    gw._cleanup_managed_connector(row)
    assert gw.managed_connector_summary(row) is None
    assert invalidated == [user_id, user_id]


def test_attach_pending_managed_connectors_for_kind(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    from octop.infra.connectors.channel_sync import attach_pending_managed_connectors_for_kind

    repos = _make_repos(tmp_path)
    user_id, agent_id = _seed_user_and_agent(repos)
    # Sync while CLI is missing and cannot auto-install -> connector created but not attached yet.
    monkeypatch.setattr(
        "octop.infra.connectors.channel_sync.cli_install_status",
        lambda kind, **_kw: {
            "kind": kind,
            "installed": False,
            "installing": False,
            "last_error": None,
            "install_command": "npm install -g @wecom/cli",
        },
    )
    row = _channel_row(
        channel_id="ch-pending-1",
        agent_id=agent_id,
        user_id=user_id,
        kind="wecom",
        name="wecom",
        config={"bot_id": "b1", "secret": "s1"},
    )
    summary = sync_channel_connector(repos=repos, channel_row=row, can_install_cli=False)
    assert summary is not None and summary["auto_attached"] is False

    touched = attach_pending_managed_connectors_for_kind(repos=repos, kind="wecom-cli")
    assert touched == {user_id}
    agent = repos.agent_repo.get(agent_id)
    assert agent is not None
    assert summary["mcp_server_name"] in json.loads(agent.mcp_servers or "[]")
    # Idempotent on second call.
    assert attach_pending_managed_connectors_for_kind(repos=repos, kind="wecom-cli") == set()
