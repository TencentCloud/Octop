"""Team allowlists can see shared experts owned by another account."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from octop_harness.config import HarnessAgentConfig, ModelConfig, ProviderConfig
from octop_harness.manager import HarnessAgentManager

from octop.infra.agents.teams.team_manager import wire_host_dispatch, wire_shared_member_peers


def _config(
    tmp_path: Path, *, name: str = "agent", team_peers: tuple[str, ...] | None = None
) -> HarnessAgentConfig:
    cfg = HarnessAgentConfig(
        workspace_dir=tmp_path,
        providers=[
            ProviderConfig(
                id="openai",
                base_url="https://api.openai.com/v1",
                api_key="sk-test",
                models=[ModelConfig(id="gpt-4", enabled=True)],
            )
        ],
        default_model="openai/gpt-4",
        name=name,
    )
    if team_peers is None:
        return cfg
    return replace(cfg, team_peers=team_peers)


def _row(
    *,
    agent_id: str = "",
    user_id: int,
    name: str = "",
    description: str | None = None,
    is_shared: int = 0,
    kind: str = "expert",
    enabled: bool = True,
    last_state: str | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        agent_id=agent_id,
        user_id=user_id,
        name=name,
        description=description,
        is_shared=is_shared,
        kind=kind,
        enabled=enabled,
        last_state=last_state,
    )


def _registry(tmp_path: Path) -> tuple[HarnessAgentManager, dict[str, SimpleNamespace]]:
    rows = {
        "host": _row(user_id=3, kind="team"),
        "exp-a": _row(user_id=1, is_shared=1),
        "exp-b": _row(user_id=2, is_shared=1),
        "mine": _row(user_id=3),
        "private": _row(user_id=1, is_shared=0),
    }
    mock_agent = MagicMock()
    mock_agent.init_workspace.return_value = MagicMock()
    mock_agent.call = AsyncMock(return_value={"messages": []})
    with patch("octop_harness.manager.HarnessAgent", return_value=mock_agent):
        mgr = HarnessAgentManager()
        mgr.create_agent(
            _config(
                tmp_path / "host",
                name="host",
                team_peers=("mine", "exp-a", "exp-b", "private", "ghost"),
            ),
            agent_id="host",
            metadata={"user_id": 3, "display_name": "团队"},
        )
        mgr.create_agent(
            _config(tmp_path / "a", name="agent_a"),
            agent_id="exp-a",
            metadata={"user_id": 1, "display_name": "专家甲"},
        )
        mgr.create_agent(
            _config(tmp_path / "b", name="agent_b"),
            agent_id="exp-b",
            metadata={"user_id": 2, "display_name": "专家乙"},
        )
        mgr.create_agent(
            _config(tmp_path / "mine", name="mine"),
            agent_id="mine",
            metadata={"user_id": 3, "display_name": "自己的"},
        )
        mgr.create_agent(
            _config(tmp_path / "private", name="private"),
            agent_id="private",
            metadata={"user_id": 1, "display_name": "私有"},
        )
    return mgr, rows


def _wire(
    mgr: HarnessAgentManager,
    rows: dict[str, SimpleNamespace],
    *,
    admin: bool = False,
    roster_visible: Any = None,
) -> None:
    def load_user(user_id: int) -> Any:
        return SimpleNamespace(id=user_id, is_admin=admin)

    wire_shared_member_peers(
        mgr.team,
        load_agent=rows.get,
        load_user=load_user,
        roster_visible=roster_visible,
    )


def test_host_lists_shared_members_and_skips_private(tmp_path: Path) -> None:
    mgr, rows = _registry(tmp_path)
    _wire(mgr, rows)
    peers = mgr.team.list_peers(3, exclude_agent_id="host")
    assert {entry.agent_id for entry in peers} == {"mine", "exp-a", "exp-b"}
    found = mgr.team.resolve_peer(3, "专家甲", exclude_agent_id="host")
    assert found is not None
    assert found.agent_id == "exp-a"
    assert mgr.team._resolve_peer_entry("host", "exp-a", 3).agent_id == "exp-a"
    with pytest.raises(ValueError, match="not owned by user"):
        mgr.team._resolve_peer_entry("host", "private", 3)


def test_request_allowlist_narrows_host_roster(tmp_path: Path) -> None:
    mgr, rows = _registry(tmp_path)
    _wire(mgr, rows)
    peers = mgr.team.list_peers(3, exclude_agent_id="host", team_peers=["exp-b", "private"])
    assert [entry.agent_id for entry in peers] == ["exp-b"]


def test_member_request_allowlist_sees_shared_colleague(tmp_path: Path) -> None:
    mgr, rows = _registry(tmp_path)
    _wire(mgr, rows)
    peers = mgr.team.list_peers(3, exclude_agent_id="exp-a", team_peers=("exp-b", "private"))
    assert [entry.agent_id for entry in peers] == ["exp-b"]
    with patch(
        "octop_harness.teams.team_manager._request_team_peers",
        return_value=("exp-b",),
    ):
        entry = mgr.team._resolve_peer_entry("exp-a", "exp-b", 3)
    assert entry.agent_id == "exp-b"
    with (
        patch(
            "octop_harness.teams.team_manager._request_team_peers",
            return_value=("private",),
        ),
        pytest.raises(ValueError, match="not owned by user"),
    ):
        mgr.team._resolve_peer_entry("exp-a", "private", 3)


def test_ordinary_expert_does_not_list_other_users_shared_experts(tmp_path: Path) -> None:
    mgr, rows = _registry(tmp_path)
    _wire(mgr, rows)
    peers = mgr.team.list_peers(1, exclude_agent_id="exp-a")
    assert [entry.agent_id for entry in peers] == ["private"]


def test_wire_twice_does_not_duplicate_members(tmp_path: Path) -> None:
    mgr, rows = _registry(tmp_path)
    _wire(mgr, rows)
    _wire(mgr, rows)
    peers = mgr.team.list_peers(3, exclude_agent_id="host")
    assert [entry.agent_id for entry in peers].count("exp-a") == 1


def test_shared_team_viewer_may_dispatch_unshared_roster_member(tmp_path: Path) -> None:
    mgr, rows = _registry(tmp_path)
    private = rows["private"]

    def roster_visible(viewer: Any, row: SimpleNamespace, from_agent_id: str) -> bool:
        return getattr(viewer, "id", None) == 9 and from_agent_id == "host" and row is private

    _wire(mgr, rows, roster_visible=roster_visible)
    peers = mgr.team.list_peers(9, exclude_agent_id="host")
    assert {entry.agent_id for entry in peers} == {"exp-a", "exp-b", "private"}
    assert mgr.team._resolve_peer_entry("host", "private", 9).agent_id == "private"
    with pytest.raises(ValueError, match="not owned by user"):
        mgr.team._resolve_peer_entry("host", "mine", 9)


def test_admin_may_dispatch_private_member_on_roster(tmp_path: Path) -> None:
    mgr, rows = _registry(tmp_path)
    _wire(mgr, rows, admin=True)
    peers = mgr.team.list_peers(3, exclude_agent_id="host")
    assert {entry.agent_id for entry in peers} == {"mine", "exp-a", "exp-b", "private"}
    assert mgr.team._resolve_peer_entry("host", "private", 3).agent_id == "private"


def test_cold_team_members_appear_in_list_and_resolve_without_loading(tmp_path: Path) -> None:
    """Issue #3823: unloaded running/pending members stay visible to agent_list & ask_agent."""
    rows = {
        "host": _row(agent_id="host", user_id=3, name="团队", kind="team", last_state="running"),
        "cold-mine": _row(
            agent_id="cold-mine",
            user_id=3,
            name="冷启动专家",
            description="负责写代码",
            last_state="running",
        ),
        "cold-shared": _row(
            agent_id="cold-shared",
            user_id=1,
            name="共享冷专家",
            is_shared=1,
            last_state="running",
        ),
        "cold-pending": _row(
            agent_id="cold-pending",
            user_id=3,
            name="待初始化专家",
            last_state="created",
        ),
        "stopped": _row(
            agent_id="stopped",
            user_id=3,
            name="已停止专家",
            last_state="stopped",
        ),
        "disabled": _row(
            agent_id="disabled",
            user_id=3,
            name="已禁用专家",
            enabled=False,
            last_state="running",
        ),
        "failed": _row(
            agent_id="failed",
            user_id=3,
            name="失败专家",
            last_state="failed",
        ),
        "cold-private": _row(
            agent_id="cold-private",
            user_id=1,
            name="他人私有",
            is_shared=0,
            last_state="running",
        ),
    }
    mock_agent = MagicMock()
    mock_agent.init_workspace.return_value = MagicMock()
    mock_agent.call = AsyncMock(return_value={"messages": []})
    with patch("octop_harness.manager.HarnessAgent", return_value=mock_agent):
        mgr = HarnessAgentManager()
        # Only the host is loaded in memory after restart.
        mgr.create_agent(
            _config(
                tmp_path / "host",
                name="host",
                team_peers=(
                    "cold-mine",
                    "cold-shared",
                    "cold-pending",
                    "stopped",
                    "disabled",
                    "failed",
                    "cold-private",
                ),
            ),
            agent_id="host",
            metadata={"user_id": 3, "display_name": "团队"},
        )

    wire_shared_member_peers(
        mgr.team,
        load_agent=rows.get,
        load_user=lambda uid: SimpleNamespace(id=uid, is_admin=False),
        is_runtime_pending=lambda row: row.agent_id == "cold-pending",
    )

    peers = mgr.team.list_peers(3, exclude_agent_id="host")
    assert {entry.agent_id for entry in peers} == {"cold-mine", "cold-shared", "cold-pending"}
    # Listing must not eagerly load any cold member into the harness registry.
    assert [entry.agent_id for entry in mgr.team._registry.list()] == ["host"]

    found = mgr.team.resolve_peer(3, "冷启动专家", exclude_agent_id="host")
    assert found is not None
    assert found.agent_id == "cold-mine"
    assert found.metadata["description"] == "负责写代码"

    resolved = mgr.team._resolve_peer_entry("host", "cold-shared", 3)
    assert resolved.agent_id == "cold-shared"
    assert mgr.team.peer_display_name(resolved) == "共享冷专家"

    for blocked in ("stopped", "disabled", "failed", "cold-private"):
        with pytest.raises(KeyError):
            mgr.team._resolve_peer_entry("host", blocked, 3)


def test_ordinary_expert_lists_and_resolves_same_user_cold_peers(tmp_path: Path) -> None:
    """Unloaded same-user experts are discoverable by ordinary experts without loading."""
    rows = {
        "caller": _row(agent_id="caller", user_id=3, name="主助手", last_state="running"),
        "cold-peer": _row(
            agent_id="cold-peer",
            user_id=3,
            name="数据分析师",
            description="分析报表",
            last_state="running",
        ),
        "cold-team": _row(
            agent_id="cold-team",
            user_id=3,
            name="团队",
            kind="team",
            last_state="running",
        ),
        "stopped-peer": _row(
            agent_id="stopped-peer",
            user_id=3,
            name="已停用",
            last_state="stopped",
        ),
        "other-shared": _row(
            agent_id="other-shared",
            user_id=1,
            name="他人共享",
            is_shared=1,
            last_state="running",
        ),
    }
    mock_agent = MagicMock()
    mock_agent.init_workspace.return_value = MagicMock()
    mock_agent.call = AsyncMock(return_value={"messages": []})
    with patch("octop_harness.manager.HarnessAgent", return_value=mock_agent):
        mgr = HarnessAgentManager()
        mgr.create_agent(
            _config(tmp_path / "caller", name="caller"),
            agent_id="caller",
            metadata={"user_id": 3, "display_name": "主助手"},
        )

    wire_shared_member_peers(
        mgr.team,
        load_agent=rows.get,
        load_user=lambda uid: SimpleNamespace(id=uid, is_admin=False),
        list_user_agents=lambda uid: [
            row for row in rows.values() if row.user_id == uid and row.enabled
        ],
    )

    peers = mgr.team.list_peers(3, exclude_agent_id="caller")
    assert [entry.agent_id for entry in peers] == ["cold-peer"]
    assert mgr.team.resolve_peer(3, "数据分析师", exclude_agent_id="caller") is not None
    assert mgr.team._resolve_peer_entry("caller", "cold-peer", 3).agent_id == "cold-peer"
    with pytest.raises(ValueError, match="not owned by user"):
        mgr.team._resolve_peer_entry("caller", "other-shared", 3)
    with pytest.raises(KeyError):
        mgr.team._resolve_peer_entry("caller", "stopped-peer", 3)


@pytest.mark.asyncio
async def test_sync_ask_agent_lazy_loads_cold_peer_only_on_call(tmp_path: Path) -> None:
    """Calling a cold peer triggers lazy load via prepare_member before registry lookup."""
    rows = {
        "caller": _row(agent_id="caller", user_id=3, name="主助手", last_state="running"),
        "cold-peer": _row(
            agent_id="cold-peer",
            user_id=3,
            name="数据分析师",
            last_state="running",
        ),
    }
    mock_agent = MagicMock()
    mock_agent.init_workspace.return_value = MagicMock()
    mock_agent.call = AsyncMock(return_value={"messages": [{"role": "assistant", "content": "ok"}]})
    loaded: list[str] = []

    with patch("octop_harness.manager.HarnessAgent", return_value=mock_agent):
        mgr = HarnessAgentManager()
        mgr.create_agent(
            _config(tmp_path / "caller", name="caller"),
            agent_id="caller",
            metadata={"user_id": 3, "display_name": "主助手"},
        )

        async def prepare_member(agent_id: str, request: Any) -> None:
            del request
            if agent_id not in mgr._registry:
                loaded.append(agent_id)
                mgr.create_agent(
                    _config(tmp_path / agent_id, name="数据分析师"),
                    agent_id=agent_id,
                    metadata={"user_id": 3, "display_name": "数据分析师"},
                )

        wire_shared_member_peers(
            mgr.team,
            load_agent=rows.get,
            load_user=lambda uid: SimpleNamespace(id=uid, is_admin=False),
            list_user_agents=lambda uid: [
                row for row in rows.values() if row.user_id == uid and row.enabled
            ],
        )
        wire_host_dispatch(
            mgr.team,
            is_team=lambda aid: False,
            prepare_member=prepare_member,
        )

        # Discovery must keep cold-peer unloaded.
        peers = mgr.team.list_peers(3, exclude_agent_id="caller")
        assert [entry.agent_id for entry in peers] == ["cold-peer"]
        assert loaded == []

        # Actual call triggers lazy load before registry lookup.
        res = await mgr.team.call_peer(
            from_agent_id="caller",
            to_agent_id="cold-peer",
            message="请分析一下",
            user_id=3,
        )
        assert res.agent_id == "cold-peer"
        assert loaded == ["cold-peer"]
        mock_agent.call.assert_awaited_once()
