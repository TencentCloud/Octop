"""Targeted tests for sync ask_agent delegation MCP mounting (#2943)."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from octop.infra.agents.manager import AgentManager
from octop.infra.agents.teams.team_manager import TeamManager, wire_host_dispatch


class _FakeRequest:
    def __init__(
        self,
        *,
        agent_id: str = "agent_b",
        user: str = "7",
        thread_id: str | None = "thr_peer",
        source: str = "ask_agent",
        configurable: dict[str, Any] | None = None,
        mcp_servers: list[str] | None = None,
    ) -> None:
        self.messages = "hello"
        self.agent_id = agent_id
        self.user = user
        self.thread_id = thread_id
        self.source = source
        self.model: str | None = None
        self.configurable = configurable
        self.mcp_servers = mcp_servers
        self.mcp_use_default = False
        self.conversation_mode: str | None = None


@pytest.mark.asyncio
async def test_wire_host_dispatch_prepares_member_before_call_agent_lookup() -> None:
    """Sync ask_agent prepares/reloads target MCP BEFORE registry.get(agent_id)."""
    order: list[str] = []
    registry: dict[str, str] = {"agent_b": "stale-agent"}
    seen_agent: list[str] = []
    seen_mcp: list[list[str] | None] = []

    class _FakeHarnessTeam:
        enabled = True

        async def call_peer(self, **kwargs: Any) -> Any:
            return await self._invoke_peer(**kwargs)

        async def _call_agent(self, agent_id: str, request: Any) -> dict[str, Any]:
            # Mirrors octop_harness.teams.team_manager.TeamManager._call_agent:
            # entry is fetched BEFORE _enrich_request runs.
            entry = registry[agent_id]
            order.append(f"lookup:{entry}")
            if self._enrich_request is not None:
                request = await self._enrich_request(agent_id, request)
            seen_agent.append(entry)
            seen_mcp.append(request.mcp_servers)
            return {"ok": True}

        _enrich_request: Any = None

    team = _FakeHarnessTeam()

    async def prepare_member(agent_id: str, request: Any) -> None:
        if isinstance(request.configurable, dict) and request.configurable.get(
            "octop_peer_resources"
        ):
            return
        order.append(f"prepare:{agent_id}")
        registry[agent_id] = "reloaded-agent"
        request.mcp_servers = ["pubmed"]
        request.configurable = {**(request.configurable or {}), "octop_peer_resources": True}

    wire_host_dispatch(
        team,
        is_team=lambda aid: aid == "team_host",
        take_prompt=None,
        prepare_member=prepare_member,
    )

    req = _FakeRequest(agent_id="agent_b")
    result = await team._call_agent("agent_b", req)

    assert result == {"ok": True}
    assert order == ["prepare:agent_b", "lookup:reloaded-agent"]
    assert seen_agent == ["reloaded-agent"]
    assert seen_mcp == [["pubmed"]]


@pytest.mark.asyncio
async def test_wire_host_dispatch_wires_enrich_even_when_take_prompt_is_none() -> None:
    """Omitting take_prompt must not skip prepare_member wiring on _enrich_request."""
    prepared: list[str] = []

    class _FakeHarnessTeam:
        enabled = True
        _enrich_request: Any = None

    team = _FakeHarnessTeam()

    async def prepare_member(agent_id: str, request: Any) -> None:
        prepared.append(agent_id)
        request.mcp_servers = ["openviking"]

    wire_host_dispatch(
        team,
        is_team=lambda aid: aid == "team_host",
        take_prompt=None,
        prepare_member=prepare_member,
    )

    assert team._enrich_request is not None
    req = _FakeRequest(agent_id="agent_b")
    enriched = await team._enrich_request("agent_b", req)
    assert prepared == ["agent_b"]
    assert enriched.mcp_servers == ["openviking"]


def test_install_team_host_dispatch_fallback_passes_prepare_member(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Fallback branch in _install_team_host_dispatch must pass prepare_member."""
    captured: dict[str, Any] = {}

    def _fake_wire(harness_team: Any, **kwargs: Any) -> None:
        captured["team"] = harness_team
        captured.update(kwargs)

    monkeypatch.setattr(
        "octop.infra.agents.teams.team_manager.wire_host_dispatch",
        _fake_wire,
    )

    async def _prepare(agent_id: str, req: Any) -> None:
        return None

    fake_room = SimpleNamespace(
        stream_peer_to_room=lambda *a, **kw: None,
        stream_host_followup_to_room=lambda *a, **kw: None,
        take_peer_prompt=lambda *a, **kw: None,
        _prepare_member_request=_prepare,
    )
    fake_manager = AgentManager.__new__(AgentManager)
    fake_manager._harness_manager = SimpleNamespace(team=object())  # type: ignore[assignment]
    fake_manager._team_processor = SimpleNamespace(teams=fake_room)
    fake_manager.get_row = lambda aid: None  # type: ignore[method-assign]

    fake_manager._install_team_host_dispatch()

    assert captured["prepare_member"] is _prepare


@pytest.mark.asyncio
async def test_prepare_member_request_mounts_target_mcp_and_is_idempotent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """_prepare_member_request mounts target MCPs, marks configurable idempotent, and fails open."""
    from octop.infra.agents.turn_resources import ResolvedTurnMcp

    resolve_calls: list[dict[str, Any]] = []

    async def _fake_resolve(
        agent_manager: Any,
        *,
        agent_id: str,
        user_id: int,
        explicit: list[str] | None,
        apply_defaults: bool | None = None,
    ) -> ResolvedTurnMcp:
        resolve_calls.append(
            {
                "agent_id": agent_id,
                "user_id": user_id,
                "explicit": explicit,
                "apply_defaults": apply_defaults,
            }
        )
        return ResolvedTurnMcp(
            requested=["pubmed"],
            harness=["pubmed"],
            shown=["pubmed"],
            failed=[],
        )

    monkeypatch.setattr("octop.infra.agents.turn_resources.resolve_turn_mcp", _fake_resolve)
    monkeypatch.setattr(
        "octop.infra.agents.acp.turn.attach_managed_turn",
        AsyncMock(return_value=None),
    )

    target_row = SimpleNamespace(
        agent_id="agent_b",
        user_id=7,
        kind="local",
        role="assistant",
        default_model=None,
        knowledge_base_ids="[]",
        mcp_servers='["pubmed"]',
    )
    agent_manager = MagicMock()
    agent_manager.ensure_expert_runtime = AsyncMock(return_value=None)
    agent_manager.get_row.return_value = target_row
    agent_manager.default_mcp_servers.return_value = ["pubmed"]

    tm = TeamManager.__new__(TeamManager)
    tm._agent_manager = agent_manager
    tm._stamp_member_knowledge = MagicMock()  # type: ignore[method-assign]
    tm._stamp_member_model = MagicMock()  # type: ignore[method-assign]
    tm._bind_team_file_target = AsyncMock(return_value=None)  # type: ignore[method-assign]
    tm._payload_user_id = lambda payload, room_thread_id: 7  # type: ignore[method-assign]

    req = _FakeRequest(agent_id="agent_b", configurable=None, mcp_servers=None)
    await tm._prepare_member_request("agent_b", req)

    agent_manager.ensure_expert_runtime.assert_awaited_once_with("agent_b")

    assert req.mcp_servers == ["pubmed"]
    assert isinstance(req.configurable, dict)
    assert req.configurable.get("octop_peer_resources") is True
    assert resolve_calls == [
        {
            "agent_id": "agent_b",
            "user_id": 7,
            "explicit": None,
            "apply_defaults": True,
        }
    ]

    # Second call on the same request must be a no-op.
    await tm._prepare_member_request("agent_b", req)
    assert len(resolve_calls) == 1

    # Fail-open when MCP resolution raises.
    monkeypatch.setattr(
        "octop.infra.agents.turn_resources.resolve_turn_mcp",
        AsyncMock(side_effect=RuntimeError("mcp offline")),
    )
    req2 = _FakeRequest(agent_id="agent_b", configurable=None, mcp_servers=None)
    await tm._prepare_member_request("agent_b", req2)
    assert req2.mcp_servers is None
    assert isinstance(req2.configurable, dict)
    assert req2.configurable.get("octop_peer_resources") is True
