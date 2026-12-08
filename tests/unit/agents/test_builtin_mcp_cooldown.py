"""Unit tests for builtin MCP failure cooldown and 401/403 auth surfacing."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from octop_harness.mcp import McpLoadFailure, McpLoadResult

from octop.infra.agents.manager import AgentManager


def _make_manager(tmp_path: Any) -> tuple[AgentManager, SimpleNamespace]:
    mgr = object.__new__(AgentManager)
    mgr._paths = SimpleNamespace(root=tmp_path)
    mgr._mcp_tool_cache = {}
    mgr._mcp_tool_cache_locks = {}
    mgr._mcp_tool_cache_global_gen = 0
    mgr._mcp_tool_cache_user_gen = {}
    mgr._mcp_tool_cache_entry_gen = {}
    mgr._builtin_mcp_failures = {}
    mgr._connector_user_override = {}

    agent = SimpleNamespace(
        config=SimpleNamespace(
            mcp_server_configs={
                "github": {
                    "transport": "streamable_http",
                    "url": "https://api.github.com/mcp",
                }
            }
        ),
        _mcp_tool_name_set=frozenset(),
        append_mcp_tools=MagicMock(),
    )
    mgr.get_agent = MagicMock(return_value=agent)
    mgr._repos = SimpleNamespace(
        agent_repo=SimpleNamespace(
            get=MagicMock(return_value=SimpleNamespace(agent_id="agt-1", user_id=7, kind="native"))
        ),
        connector_repo=SimpleNamespace(list_for_user=MagicMock(return_value=[])),
    )
    mgr._connector_svc = SimpleNamespace(
        auth_blocked_servers=AsyncMock(return_value=[]),
        ensure_fresh_credentials=AsyncMock(return_value=None),
        ensure_fresh_custom_servers=AsyncMock(return_value=None),
        custom_harness_configs=MagicMock(return_value={}),
    )
    mgr.reload_connectors = AsyncMock(return_value=None)
    return mgr, agent


@pytest.mark.asyncio
async def test_builtin_mcp_failure_cooldown_and_auth_blocked(
    tmp_path: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    mgr, _agent = _make_manager(tmp_path)
    load_mock = AsyncMock(
        return_value=McpLoadResult(
            tools=[],
            failures={
                "github": McpLoadFailure(
                    server="github",
                    status_code=401,
                    message="McpError: Session terminated",
                )
            },
        )
    )
    monkeypatch.setattr(
        "octop_harness.mcp.aload_mcp_tools_with_diagnostics", load_mock, raising=False
    )
    monkeypatch.setattr(
        "octop.infra.agents.manager.gateway_mcp_server_names",
        lambda **_kwargs: set(),
    )

    # First turn: attempts reload + targeted load, records 401 failure & cooldown.
    missing_first = await mgr.prepare_chat_mcp("agt-1", ["github"], connector_user_id=7)
    assert missing_first == ["github"]
    assert mgr.reload_connectors.await_count == 1
    assert load_mock.await_count == 1

    # Second turn within cooldown: skips reload and remote load.
    missing_second = await mgr.prepare_chat_mcp("agt-1", ["github"], connector_user_id=7)
    assert missing_second == ["github"]
    assert mgr.reload_connectors.await_count == 1
    assert load_mock.await_count == 1

    # Auth-blocked check surfaces the 401 failure so callers return CONNECTOR_AUTH_REQUIRED.
    blocked = await mgr.connector_auth_blocked(7, ["github"])
    assert len(blocked) == 1
    assert blocked[0]["server_name"] == "github"
    assert blocked[0]["status"] == "auth_failed"
    assert blocked[0]["http_status"] == 401

    # Invalidating the user's cache clears cooldown so the next turn retries immediately.
    mgr.invalidate_mcp_tool_cache(7)
    await mgr.prepare_chat_mcp("agt-1", ["github"], connector_user_id=7)
    assert mgr.reload_connectors.await_count == 2
    assert load_mock.await_count == 2
