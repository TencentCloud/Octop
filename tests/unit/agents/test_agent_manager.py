"""Unit tests for :mod:`octop.infra.agents.manager` internals."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import threading
from collections.abc import AsyncIterator
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest

from octop.config import OctopConfig
from octop.i18n.domains.agents import NO_MODELS_CONFIGURED, format_agent_start_error
from octop.infra.agents.manager import AgentManager, _memory_extract_settings
from octop.infra.backend.resolver import default_agent_backend_spec
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRow
from octop.infra.db.services import build_shared_services
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.paths import PathLayout

# Real HarnessAgentManager starts memory maintenance (GC/vacuum) on a daemon
# thread. Closing the agent while that tick holds the SQLite handle races on
# Windows (access violation under pytest-xdist). Unit tests here only need
# workspace/config behavior — keep memory off.
_MEMORY_OFF: dict[str, Any] = {"memory": {"memory_enabled": False}}


async def _collect_async(iterator: AsyncIterator[Any]) -> list[Any]:
    return [item async for item in iterator]


def _expected_default_backend(manager: AgentManager, agent_id: str) -> dict[str, Any]:
    from octop.infra.agents.workspace.execute_env import inject_agent_execute_env

    ws = manager._paths.ensure_agent_workspace(agent_id)
    return inject_agent_execute_env(
        default_agent_backend_spec(ws),
        paths=manager.paths,
        row=_row(agent_id=agent_id),
        workspace_dir=ws,
    )


@pytest.fixture
def manager(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> AgentManager:
    from octop_harness.plugins.registry import PluginRegistry

    # Other test modules can leave tools in the process-wide plugin registry.
    monkeypatch.setattr(PluginRegistry, "_instance", None)
    paths = PathLayout(tmp_path / ".octop")
    paths.ensure_root()
    db = SqlitePool(paths.db)
    run_migrations(db)
    services = build_shared_services(db=db, paths=paths, config=OctopConfig())
    return AgentManager(repos=services.repos, paths=services.paths)


def _seed_test_provider(manager: AgentManager) -> None:
    manager._repos.provider_repo.create(
        name="test-openai",
        kind="openai",
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        models_json=json.dumps(
            [{"id": "gpt-4o-mini", "name": "gpt-4o-mini", "enabled": True}],
        ),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("cancel_review", [False, True])
async def test_manual_review_serializes_profile_edits_without_changing_session(
    manager: AgentManager, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, cancel_review: bool
) -> None:
    from deepagents.backends import FilesystemBackend
    from octop_harness.backends.workspace import BackendWorkspace

    ws = BackendWorkspace(FilesystemBackend(root_dir=str(tmp_path), virtual_mode=True), tmp_path)
    ws.write_text("USER.md", "Original profile", force=True)
    entered, release = threading.Event(), threading.Event()

    def review(documents: dict[str, str], *, is_current: Any) -> dict[str, Any]:
        entered.set()
        assert release.wait(timeout=3)
        assert documents["USER.md"] == "Original profile" and is_current()
        return {"status": "complete"}

    service = SimpleNamespace(reconcile_manual_documents=review)
    agent = SimpleNamespace(_memory_runtime=SimpleNamespace(service=service))
    monkeypatch.setattr(manager, "workspace_for_agent", lambda _: ws)
    monkeypatch.setattr(manager, "get_agent", lambda _: agent)
    task = asyncio.create_task(manager.review_manual_memory_documents("a1"))
    assert await asyncio.to_thread(entered.wait, 2)
    edit = asyncio.create_task(
        manager.save_manual_memory_document("a1", "USER.md", "Updated profile")
    )
    if cancel_review:
        task.cancel()
    await asyncio.sleep(0.01)
    assert not edit.done() and ws.read_text("USER.md") == "Original profile"
    release.set()
    if cancel_review:
        with pytest.raises(asyncio.CancelledError):
            await task
    else:
        assert await task == {"status": "complete"}
    await edit
    assert ws.read_text("USER.md") == "Updated profile"
    with pytest.raises(ValueError, match="Unsupported"):
        await manager.save_manual_memory_document("a1", "AGENTS.md", "invalid")


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", [False, True])
async def test_stopped_agent_manual_review_closes_temporary_runtime(
    manager: AgentManager, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, failure: bool
) -> None:
    from deepagents.backends import FilesystemBackend
    from octop_harness.backends.workspace import BackendWorkspace

    ws = BackendWorkspace(FilesystemBackend(root_dir=str(tmp_path), virtual_mode=True), tmp_path)
    ws.write_text("USER.md", "Current profile", force=True)
    monkeypatch.setattr(manager, "workspace_for_agent", lambda _: ws)

    def stopped(_: str) -> Any:
        raise OctopError(ErrorCode.AGENT_NOT_RUNNING, "stopped")

    monkeypatch.setattr(manager, "get_agent", stopped)
    monkeypatch.setattr(manager, "get_row", lambda _: _row())
    cfg = SimpleNamespace(memory_enabled=True, providers=[], workspace_dir=str(tmp_path))
    monkeypatch.setattr(manager, "_build_harness_config", lambda _: cfg)
    factory, runtime = MagicMock(), MagicMock()
    runtime.service.reconcile_manual_documents.return_value = {"status": "complete"}
    if failure:
        runtime.service.reconcile_manual_documents.side_effect = RuntimeError("audit failed")
    factory_type = MagicMock(return_value=factory)
    runtime_type = MagicMock(return_value=runtime)
    monkeypatch.setattr("octop_harness.llm.factory.ChatModelFactory", factory_type)
    monkeypatch.setattr("octop_harness.memory.runtime.MemoryRuntime", runtime_type)
    if failure:
        with pytest.raises(RuntimeError, match="audit failed"):
            await manager.review_manual_memory_documents("a1")
    else:
        assert await manager.review_manual_memory_documents("a1") == {"status": "complete"}
        assert runtime.service.reconcile_manual_documents.call_args.kwargs["is_current"]()
    assert runtime_type.call_args.kwargs["workspace"] is ws
    runtime.close.assert_called_once()
    factory.close.assert_called_once()


def _row(
    *,
    agent_id: str = "01AGENT",
    config_json: str | None = None,
    default_model: str | None = None,
) -> AgentRow:
    return AgentRow(
        id=1,
        agent_id=agent_id,
        user_id=1,
        name="bot",
        description=None,
        persona_mbti=None,
        default_model=default_model,
        system_prompt=None,
        enabled=1,
        config_json=config_json,
        last_state=None,
        last_error=None,
        created_at=0,
        updated_at=0,
    )


def test_inject_gateway_tools_skips_empty_host_configs() -> None:
    from octop.infra.connectors.builder import inject_missing_gateway_tools

    agent = MagicMock()
    inject_missing_gateway_tools(
        agent,
        svc=MagicMock(),
        connector_repo=MagicMock(),
        user_id=1,
        agent_id="host",
        mcp_server_configs={},
    )
    agent.inject_mcp_tools.assert_not_called()


def test_default_mcp_servers_empty_for_team_host(manager: AgentManager) -> None:
    from dataclasses import replace as dc_replace

    manager._repos.agent_repo.get = MagicMock(  # type: ignore[method-assign]
        return_value=dc_replace(_row(agent_id="host"), kind="team", mcp_servers='["docs__1"]')
    )
    assert manager.default_mcp_servers("host") == []


def test_persist_mcp_servers_clears_team_host(manager: AgentManager) -> None:
    from dataclasses import replace as dc_replace

    manager._repos.agent_repo.get = MagicMock(  # type: ignore[method-assign]
        return_value=dc_replace(_row(agent_id="host"), kind="team")
    )
    manager._repos.agent_repo.update_config = MagicMock()  # type: ignore[method-assign]
    manager.persist_mcp_servers("host", ["docs__1"])
    manager._repos.agent_repo.update_config.assert_called_once_with("host", mcp_servers="[]")


@pytest.mark.asyncio
async def test_reload_connectors_skips_team_host(manager: AgentManager) -> None:
    from dataclasses import replace as dc_replace

    manager.get_row = MagicMock(  # type: ignore[method-assign]
        return_value=dc_replace(_row(agent_id="host"), kind="team")
    )
    manager._reload_agent = AsyncMock()  # type: ignore[method-assign]
    await manager.reload_connectors("host", connector_user_id=1)
    manager._reload_agent.assert_not_awaited()


def test_strip_team_host_runtime_tools_drops_mcp(manager: AgentManager) -> None:
    from dataclasses import replace as dc_replace

    fake_agent = MagicMock()
    fake_agent.config.mcp_server_configs = {"tencent-news__1": {}}
    fake_agent._mcp_tools = [object()]
    manager.get_row = MagicMock(return_value=dc_replace(_row(agent_id="host"), kind="team"))  # type: ignore[method-assign]
    manager.get_agent = MagicMock(return_value=fake_agent)  # type: ignore[method-assign]
    manager.sync_effective_tools_disabled = MagicMock()  # type: ignore[method-assign]
    manager.strip_team_host_runtime_tools("host")
    assert fake_agent.config.mcp_server_configs == {}
    fake_agent.replace_mcp_tools.assert_called_once_with([])
    manager.sync_effective_tools_disabled.assert_called_once_with("host")


def test_apply_team_host_config_forces_async_ask_agent(manager: AgentManager) -> None:
    from dataclasses import replace as dc_replace

    from octop_harness.config import HarnessAgentConfig

    manager._teams.member_ids = MagicMock(return_value=["mem-a", "mem-b"])  # type: ignore[method-assign]
    cfg = HarnessAgentConfig(workspace_dir=manager.paths.ensure_agent_workspace("host"))
    out = manager._apply_team_host_config(cfg, dc_replace(_row(agent_id="host"), kind="team"))
    assert out.team_peers == ("mem-a", "mem-b")
    if hasattr(out, "peer_invoke_mode"):
        assert out.peer_invoke_mode == "async"
    disabled = set(getattr(out, "tools_disabled", ()) or ())
    assert disabled >= {"write_file", "execute", "task", "ls", "web_fetch"}
    assert "ask_agent" not in disabled
    assert "agent_list" not in disabled
    assert out.bootstrap_enabled is False
    if hasattr(out, "todos_enabled"):
        assert out.todos_enabled is False
    assert "Host dispatch" in (out.system_prompt or "") or "主持人调度" in (out.system_prompt or "")


def test_apply_expert_config_forces_sync_ask_agent(manager: AgentManager) -> None:
    from octop_harness.config import HarnessAgentConfig

    cfg = HarnessAgentConfig(workspace_dir=manager.paths.ensure_agent_workspace("expert"))
    out = manager._apply_team_host_config(cfg, _row(agent_id="expert"))
    if hasattr(out, "peer_invoke_mode"):
        assert out.peer_invoke_mode == "sync"


@pytest.mark.asyncio
async def test_install_team_host_dispatch_uses_inbox(manager: AgentManager) -> None:
    from dataclasses import replace as dc_replace

    team = MagicMock()
    team.enabled = True
    team.call_peer = AsyncMock(return_value="sync")
    team.submit_peer = MagicMock(return_value="queued")
    team._enrich_request = None
    manager._harness_manager = SimpleNamespace(team=team)
    manager._team_processor = SimpleNamespace(take_team_peer_prompt=MagicMock(return_value=None))
    manager.get_row = MagicMock(  # type: ignore[method-assign]
        return_value=dc_replace(_row(agent_id="host"), kind="team")
    )
    manager._install_team_host_dispatch()
    result = await team.call_peer(
        from_agent_id="host",
        to_agent_id="child",
        message="go",
        user_id=1,
        source_thread_id="t",
        session_key="sk",
    )
    assert result == "queued"
    team.submit_peer.assert_called_once()


@pytest.mark.asyncio
async def test_install_expert_dispatch_keeps_sync_call_peer(manager: AgentManager) -> None:
    team = MagicMock()
    team.enabled = True
    team.call_peer = AsyncMock(return_value="sync")
    team.submit_peer = MagicMock(return_value="queued")
    team._enrich_request = None
    manager._harness_manager = SimpleNamespace(team=team)
    manager._team_processor = SimpleNamespace(take_team_peer_prompt=MagicMock(return_value=None))
    manager.get_row = MagicMock(return_value=_row(agent_id="expert"))  # type: ignore[method-assign]
    manager._install_team_host_dispatch()
    result = await team.call_peer(
        from_agent_id="expert",
        to_agent_id="child",
        message="go",
        user_id=1,
        source_thread_id="t",
        session_key="sk",
    )
    assert result == "sync"
    team.submit_peer.assert_not_called()


@pytest.mark.asyncio
async def test_install_expert_inbox_call_agent_stays_sync(manager: AgentManager) -> None:
    original_call = AsyncMock(return_value={"ok": True})
    stream_host = AsyncMock(side_effect=AssertionError("expert inbox must not room-stream"))
    inbox = SimpleNamespace(_call_agent=original_call)
    team = MagicMock()
    team.enabled = True
    team.call_peer = AsyncMock(return_value="sync")
    team.submit_peer = MagicMock()
    team._call_agent = original_call
    team.inbox = inbox
    team._invoke_peer = None
    team._enrich_request = None
    manager._harness_manager = SimpleNamespace(team=team)
    manager._team_processor = SimpleNamespace(
        take_team_peer_prompt=MagicMock(return_value=None),
        stream_team_peer_to_room=AsyncMock(),
        stream_host_followup_to_room=stream_host,
    )
    manager.get_row = MagicMock(return_value=_row(agent_id="expert"))  # type: ignore[method-assign]
    manager._install_team_host_dispatch()
    req = SimpleNamespace(source="inbox", thread_id="thr_dm", agent_id="expert")
    result = await inbox._call_agent("expert", req)
    assert result == {"ok": True}
    original_call.assert_awaited_once()
    stream_host.assert_not_called()


@pytest.mark.asyncio
async def test_install_team_host_dispatch_stream_skips_unknown_job_id(
    manager: AgentManager,
) -> None:
    from dataclasses import replace as dc_replace

    seen: dict[str, object] = {}

    async def build_peer_request(
        *,
        from_agent_id: str,
        to_agent_id: str,
        message: str,
        user_id: str | int,
        source: str,
        source_thread_id: str | None,
        source_session_key: str | None,
    ) -> SimpleNamespace:
        seen["build"] = source_thread_id
        return SimpleNamespace(thread_id="t~child")

    async def original_invoke(**kwargs: object) -> object:
        raise AssertionError(f"should stream, got {kwargs!r}")

    async def stream_peer(
        request: object,
        *,
        room_thread_id: str,
        speaker_id: str,
    ) -> dict[str, object]:
        seen["stream"] = (room_thread_id, speaker_id, request)
        return {"messages": [], "team_live_streamed": True}

    team = MagicMock()
    team.enabled = True
    team.call_peer = AsyncMock(return_value="sync")
    team.submit_peer = MagicMock()
    team._invoke_peer = original_invoke
    team._build_peer_request = build_peer_request
    team._enrich_request = None
    team._after_peer = None
    manager._harness_manager = SimpleNamespace(team=team)
    manager._team_processor = SimpleNamespace(
        take_team_peer_prompt=MagicMock(return_value=None),
        stream_team_peer_to_room=stream_peer,
    )
    manager.get_row = MagicMock(  # type: ignore[method-assign]
        return_value=dc_replace(_row(agent_id="host"), kind="team")
    )
    manager._install_team_host_dispatch()
    request, payload = await team._invoke_peer(
        from_agent_id="host",
        to_agent_id="child",
        message="go",
        user_id=1,
        source="inbox",
        source_thread_id="t",
        source_session_key="sk",
        job_id="job-1",
    )
    assert seen["build"] == "t"
    assert seen["stream"][0] == "t"
    assert seen["stream"][1] == "child"
    assert request.thread_id == "t~child"
    assert payload["team_live_streamed"] is True


@pytest.mark.asyncio
async def test_invoke_peer_followup_prefers_streamed_answer(manager: AgentManager) -> None:
    from dataclasses import replace as dc_replace

    from langchain_core.messages import AIMessage
    from octop_harness.messages import extract_call_response

    seen: dict[str, object] = {}

    async def build_peer_request(
        *,
        from_agent_id: str,
        to_agent_id: str,
        message: str,
        user_id: str | int,
        source: str,
        source_thread_id: str | None,
        source_session_key: str | None,
    ) -> SimpleNamespace:
        return SimpleNamespace(thread_id="t~child")

    async def stream_peer(
        request: object,
        *,
        room_thread_id: str,
        speaker_id: str,
    ) -> dict[str, object]:
        del request, room_thread_id, speaker_id
        return {
            "messages": [AIMessage(content="checkpoint fragment")],
            "stream_text": "live conclusion",
            "team_live_streamed": True,
        }

    async def after_peer(call: object, thread_id: str, payload: dict[str, object]) -> None:
        del call, thread_id
        seen["fan_in"] = payload["messages"]

    team = MagicMock()
    team.enabled = True
    team.call_peer = AsyncMock()
    team.submit_peer = MagicMock()
    team._invoke_peer = AsyncMock()
    team._build_peer_request = build_peer_request
    team._enrich_request = None
    team._after_peer = after_peer
    manager._harness_manager = SimpleNamespace(team=team)
    manager._team_processor = SimpleNamespace(
        take_team_peer_prompt=MagicMock(return_value=None),
        stream_team_peer_to_room=stream_peer,
    )
    manager.get_row = MagicMock(  # type: ignore[method-assign]
        return_value=dc_replace(_row(agent_id="host"), kind="team")
    )
    manager._install_team_host_dispatch()
    _request, payload = await team._invoke_peer(
        from_agent_id="host",
        to_agent_id="child",
        message="go",
        user_id=1,
        source="inbox",
        source_thread_id="t",
        source_session_key="sk",
        job_id="job-1",
    )
    fan_in = seen["fan_in"]
    assert isinstance(fan_in, list)
    assert fan_in[0].content == "checkpoint fragment"
    assert extract_call_response(payload) == "live conclusion"


@pytest.mark.asyncio
async def test_install_async_dispatch_streams_non_team_inbox(manager: AgentManager) -> None:
    seen: dict[str, object] = {}

    async def build_peer_request(
        *,
        from_agent_id: str,
        to_agent_id: str,
        message: str,
        user_id: str | int,
        source: str,
        source_thread_id: str | None,
        source_session_key: str | None,
    ) -> SimpleNamespace:
        seen["build"] = source_thread_id
        return SimpleNamespace(thread_id="t~child")

    async def original_invoke(**kwargs: object) -> object:
        raise AssertionError(f"should stream, got {kwargs!r}")

    async def stream_peer(
        request: object,
        *,
        room_thread_id: str,
        speaker_id: str,
    ) -> dict[str, object]:
        seen["stream"] = (room_thread_id, speaker_id)
        return {"messages": [], "team_live_streamed": True}

    team = MagicMock()
    team.enabled = True
    team.call_peer = AsyncMock(return_value="sync")
    team.submit_peer = MagicMock()
    team._invoke_peer = original_invoke
    team._build_peer_request = build_peer_request
    team._enrich_request = None
    team._after_peer = None
    manager._harness_manager = SimpleNamespace(team=team)
    manager._team_processor = SimpleNamespace(
        take_team_peer_prompt=MagicMock(return_value=None),
        stream_team_peer_to_room=stream_peer,
    )
    manager.get_row = MagicMock(return_value=_row(agent_id="expert"))  # type: ignore[method-assign]
    manager._install_team_host_dispatch()
    request, payload = await team._invoke_peer(
        from_agent_id="expert",
        to_agent_id="child",
        message="go",
        user_id=1,
        source="inbox",
        source_thread_id="t",
        source_session_key="sk",
        job_id="job-1",
    )
    assert seen["build"] == "t"
    assert seen["stream"] == ("t", "child")
    assert request.thread_id == "t~child"
    assert payload["team_live_streamed"] is True


@pytest.mark.asyncio
async def test_install_team_host_enrich_uses_host_assignment(manager: AgentManager) -> None:
    from langchain_core.messages import HumanMessage, SystemMessage

    team = MagicMock()
    team.enabled = True
    team.call_peer = AsyncMock(return_value="sync")
    team.submit_peer = MagicMock()
    team._invoke_peer = None
    team._enrich_request = None
    manager._harness_manager = SimpleNamespace(team=team)
    manager._team_processor = SimpleNamespace(
        take_team_peer_prompt=MagicMock(
            return_value=(
                "请给出可执行的睡眠建议，聚焦作息而不是诊断",
                "[团队派工，不是用户在直接问你]\n用户: 我最近总失眠",
            )
        ),
    )
    manager._install_team_host_dispatch()
    req = SimpleNamespace(thread_id="t~child", messages="我最近总失眠")
    out = await team._enrich_request("child", req)
    assert not any(isinstance(m, SystemMessage) for m in out.messages)
    assert len(out.messages) == 1
    assert isinstance(out.messages[0], HumanMessage)
    assert out.messages[0].content == "请给出可执行的睡眠建议，聚焦作息而不是诊断"
    assert "团队派工" in out.configurable["octop_team_dispatch_briefing"]


@pytest.mark.asyncio
async def test_install_team_host_dispatch_streams_inbox_wrapup(
    manager: AgentManager,
) -> None:
    from dataclasses import replace as dc_replace

    from langchain_core.messages import AIMessage

    seen: dict[str, object] = {}

    async def stream_host(
        request: object,
        *,
        room_thread_id: str,
        speaker_id: str,
    ) -> dict[str, object]:
        seen["wrap"] = (room_thread_id, speaker_id, getattr(request, "source", None))
        return {
            "messages": [AIMessage(content="可以收工。")],
            "team_live_streamed": True,
        }

    original_call = AsyncMock(side_effect=AssertionError("wrap-up must stream"))
    inbox = SimpleNamespace(_call_agent=original_call)
    team = MagicMock()
    team.enabled = True
    team.call_peer = AsyncMock(return_value="sync")
    team.submit_peer = MagicMock()
    team._call_agent = original_call
    team.inbox = inbox
    team._invoke_peer = None
    team._enrich_request = None
    manager._harness_manager = SimpleNamespace(team=team)
    manager._team_processor = SimpleNamespace(
        take_team_peer_prompt=MagicMock(return_value=None),
        stream_team_peer_to_room=AsyncMock(),
        stream_host_followup_to_room=stream_host,
    )
    manager.get_row = MagicMock(  # type: ignore[method-assign]
        return_value=dc_replace(_row(agent_id="host"), kind="team")
    )
    manager._install_team_host_dispatch()
    req = SimpleNamespace(source="inbox", thread_id="thr_parent", agent_id="host")
    result = await inbox._call_agent("host", req)
    assert seen["wrap"] == ("thr_parent", "host", "inbox")
    assert result["team_live_streamed"] is True
    original_call.assert_not_called()


@pytest.mark.asyncio
async def test_install_team_host_dispatch_patches_inbox_synthesize(
    manager: AgentManager,
) -> None:
    from dataclasses import replace as dc_replace

    from langchain_core.messages import AIMessage

    seen: dict[str, object] = {}

    async def stream_host(
        request: object,
        *,
        room_thread_id: str,
        speaker_id: str,
    ) -> dict[str, object]:
        seen["wrap"] = (room_thread_id, speaker_id, getattr(request, "source", None))
        return {
            "messages": [AIMessage(content="可以收工。")],
            "team_live_streamed": True,
        }

    async def original_synth(*_args: object, **_kwargs: object) -> str:
        raise AssertionError("wrap-up must stream, not call()")

    inbox = SimpleNamespace(
        _synthesize_reply=original_synth,
        _processor=SimpleNamespace(compose_followup=lambda *_a, **_k: "请收口"),
        _is_cancelled=lambda _msg: False,
        _call_agent=AsyncMock(side_effect=AssertionError("wrap-up must stream")),
    )
    team = MagicMock()
    team.enabled = True
    team.call_peer = AsyncMock(return_value="sync")
    team.submit_peer = MagicMock()
    team._call_agent = inbox._call_agent
    team.inbox = inbox
    team._invoke_peer = None
    team._enrich_request = None
    manager._harness_manager = SimpleNamespace(team=team)
    manager._team_processor = SimpleNamespace(
        take_team_peer_prompt=MagicMock(return_value=None),
        stream_team_peer_to_room=AsyncMock(),
        stream_host_followup_to_room=stream_host,
    )
    manager.get_row = MagicMock(  # type: ignore[method-assign]
        return_value=dc_replace(_row(agent_id="host"), kind="team")
    )
    manager._install_team_host_dispatch()
    text = await inbox._synthesize_reply(
        SimpleNamespace(
            source_agent_id="host",
            source_thread_id="thr_parent",
            user_id=1,
            target_agent_id="child",
            message="task",
        ),
        "member done",
        None,
    )
    assert seen["wrap"] == ("thr_parent", "host", "inbox")
    assert text == "可以收工。"


def test_format_agent_start_error_no_providers_message() -> None:
    exc = RuntimeError("HarnessAgent requires providers on the config, an injected model_factory (")
    assert format_agent_start_error(exc) == NO_MODELS_CONFIGURED


def test_format_agent_start_error_no_enabled_models_message() -> None:
    exc = RuntimeError("No enabled models found in providers")
    assert format_agent_start_error(exc) == NO_MODELS_CONFIGURED


def test_format_agent_start_error_unknown_passthrough() -> None:
    exc = RuntimeError("disk full")
    assert format_agent_start_error(exc) == "disk full"


@pytest.mark.parametrize("key", ["memory_capture_enabled", "memory_recall_inject_enabled"])
@pytest.mark.parametrize("enabled", [False, True])
def test_memory_runtime_switches_reach_harness_config(
    manager: AgentManager, key: str, enabled: bool
) -> None:
    memory = {key: enabled}
    assert _memory_extract_settings({"memory": memory}) == memory
    cfg = manager._build_harness_config(_row(config_json=json.dumps({"memory": memory})))
    assert getattr(cfg, key) is enabled


@pytest.mark.parametrize("key", ["memory_capture_enabled", "memory_recall_inject_enabled"])
@pytest.mark.parametrize("value", [None, "false", 0, 1])
def test_memory_runtime_switches_ignore_non_booleans(key: str, value: Any) -> None:
    assert _memory_extract_settings({"memory": {key: value}}) == {}


def test_memory_runtime_switches_skip_unsupported_harness_fields() -> None:
    memory = {"memory_capture_enabled": False, "memory_recall_inject_enabled": False}
    assert _memory_extract_settings({"memory": memory}, supported_fields=frozenset()) == {}


def test_memory_runtime_switches_advertise_only_supported_options(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.infra.agents import manager as module

    monkeypatch.setattr(
        module, "_HARNESS_AGENT_CONFIG_FIELDS", frozenset({"memory_capture_enabled"})
    )
    assert module.memory_extract_supported_options() == ["memory_capture_enabled"]


def test_memory_extract_settings_supports_legacy_harness(caplog: pytest.LogCaptureFixture) -> None:
    settings = _memory_extract_settings(
        {
            "memory": {
                "memory_enabled": False,
                "extract_on_session_end": True,
                "extract_trigger_mode": "interval",
                "extract_idle_seconds": 60,
                "extract_interval_seconds": 600,
            }
        },
        supported_fields=frozenset(
            {
                "memory_enabled",
                "memory_extract_on_session_end",
                "memory_extract_idle_seconds",
            }
        ),
    )

    assert settings == {
        "memory_enabled": False,
        "memory_extract_on_session_end": True,
        "memory_extract_idle_seconds": 600.0,
    }
    assert "lacks interval memory extraction" in caplog.text


def test_memory_extract_settings_forwards_aux_model_to_both_tiers() -> None:
    settings = _memory_extract_settings(
        {"memory": {"aux_model": "hai/MiniMax-M2.7"}},
        is_ref_usable=lambda ref: ref == "hai/MiniMax-M2.7",
    )
    assert settings == {
        "memory_aux_light_model": "hai/MiniMax-M2.7",
        "memory_aux_heavy_model": "hai/MiniMax-M2.7",
    }


def test_memory_extract_settings_drops_stale_aux_model(
    caplog: pytest.LogCaptureFixture,
) -> None:
    settings = _memory_extract_settings(
        {"memory": {"aux_model": "gone/model"}},
        is_ref_usable=lambda _ref: False,
    )
    assert settings == {}
    assert "no longer usable" in caplog.text


def test_memory_extract_settings_skips_aux_model_on_legacy_harness() -> None:
    settings = _memory_extract_settings(
        {"memory": {"aux_model": "hai/MiniMax-M2.7"}},
        supported_fields=frozenset({"memory_enabled"}),
        is_ref_usable=lambda _ref: True,
    )
    assert settings == {}


def test_memory_extract_settings_forwards_aux_call_options() -> None:
    settings = _memory_extract_settings(
        {
            "memory": {
                "extract_light_timeout_s": 42,
                "extract_heavy_timeout_s": 90,
                "extract_max_tokens": 1024,
                "extract_extra_body": {"chat_template_kwargs": {"enable_thinking": False}},
            }
        },
        supported_fields=frozenset(
            {
                "memory_aux_light_timeout_s",
                "memory_aux_heavy_timeout_s",
                "memory_extract_max_tokens",
                "memory_aux_extra_body",
            }
        ),
    )
    assert settings == {
        "memory_aux_light_timeout_s": 42.0,
        "memory_aux_heavy_timeout_s": 90.0,
        "memory_extract_max_tokens": 1024,
        "memory_aux_extra_body": {"chat_template_kwargs": {"enable_thinking": False}},
    }


def test_memory_extract_settings_handles_legacy_limits_and_stale_model() -> None:
    settings = _memory_extract_settings(
        {
            "memory": {
                "aux_model": "deleted/Qwen3",
                "extract_max_tokens": 1,
                "extract_light_timeout_s": 604800,
                "extract_heavy_timeout_s": 1,
                "extract_extra_body": {"chat_template_kwargs": {"enable_thinking": False}},
            }
        },
        is_ref_usable=lambda _ref: False,
    )
    assert settings["memory_extract_max_tokens"] == 128
    assert settings["memory_aux_light_timeout_s"] == 3600
    assert settings["memory_aux_heavy_timeout_s"] == 30
    # A deleted model falls back before the LLM client is built; its vendor
    # options must not reach that replacement model either.
    assert "memory_aux_extra_body" not in settings


def test_memory_extract_settings_skips_aux_call_options_on_legacy_harness() -> None:
    # Older octop-harness releases predate the aux call options; the stored
    # values must be ignored (not rejected) so hot reload keeps working.
    settings = _memory_extract_settings(
        {
            "memory": {
                "extract_light_timeout_s": 42,
                "extract_max_tokens": 1024,
                "extract_extra_body": {"enable_thinking": False},
            }
        },
        supported_fields=frozenset({"memory_enabled"}),
    )
    assert settings == {}


def test_memory_extract_budget_reaches_actual_extractor(tmp_path: Path) -> None:
    from dataclasses import fields
    from datetime import UTC, datetime

    from octop_harness.config import HarnessAgentConfig
    from octop_harness.memory.runtime import MemoryRuntime
    from octop_memory.pipeline.extractor import CandidateExtractor
    from octop_memory.types import RawEvent

    settings = _memory_extract_settings(
        {"memory": {"extract_max_tokens": 1024, "extract_light_timeout_s": 45}},
        supported_fields=frozenset(field.name for field in fields(HarnessAgentConfig)),
    )
    model = MagicMock()
    model.bind.return_value = model
    model.invoke.return_value = SimpleNamespace(content='{"candidates": []}')
    factory = MagicMock()
    factory.get_chat_model.return_value = model
    config = HarnessAgentConfig(
        name="budget-test",
        workspace_dir=tmp_path,
        default_model="local/test",
        memory_backend={"type": "sqlite", "db_path": str(tmp_path / "memory.sqlite")},
        session_log_enabled=False,
        checkpointer=False,
        **settings,
    )
    runtime = MemoryRuntime(config=config, workspace_path=tmp_path, model_factory=factory)
    try:
        service = runtime.service
        assert service is not None
        extractor = CandidateExtractor(
            llm=runtime._llm_client, max_tokens=service._runtime._extraction_cfg()["max_tokens"]
        )
        event = RawEvent(
            id="event-1",
            host="octop",
            session_id="test",
            thread_id="thread-1",
            user="user-1",
            timestamp=datetime.now(UTC),
            event_type="user_message",
            content="I prefer Python for backend services.",
        )
        result = extractor.extract([event])
        assert result.failure_reason is None
        assert model.bind.call_args.kwargs["max_tokens"] == 1024
        assert model.bind.call_args.kwargs["timeout"] == 45
    finally:
        runtime.close()


def test_memory_extract_settings_ignores_unset_aux_call_options() -> None:
    # None / zero / empty values fall through to the harness defaults.
    settings = _memory_extract_settings(
        {
            "memory": {
                "extract_light_timeout_s": None,
                "extract_heavy_timeout_s": 0,
                "extract_max_tokens": 0,
                "extract_extra_body": {},
            }
        },
        supported_fields=frozenset(
            {
                "memory_aux_light_timeout_s",
                "memory_aux_heavy_timeout_s",
                "memory_aux_max_tokens",
                "memory_aux_extra_body",
            }
        ),
    )
    assert settings == {}


def test_build_harness_config_accepts_memory_extract_settings(manager: AgentManager) -> None:
    row = _row(
        config_json=json.dumps(
            {
                "memory": {
                    "memory_enabled": False,
                    "extract_on_session_end": True,
                    "extract_trigger_mode": "interval",
                    "extract_idle_seconds": 60,
                    "extract_interval_seconds": 600,
                }
            }
        )
    )

    cfg = manager._build_harness_config(row)

    assert cfg.memory_enabled is False
    if hasattr(cfg, "memory_extract_trigger_mode"):
        assert cfg.memory_extract_trigger_mode == "interval"
        assert cfg.memory_extract_interval_seconds == 600.0
    else:
        assert cfg.memory_extract_idle_seconds == 600.0


def test_format_agent_start_error_unwraps_exception_group() -> None:
    exc = BaseExceptionGroup(
        "unhandled errors in a TaskGroup (1 sub-exception)",
        [ValueError("storage backend 'cos' not found")],
    )
    assert format_agent_start_error(exc) == "storage backend 'cos' not found"


def test_build_harness_config_includes_cronjob_tools_when_cron_manager_set(
    manager: AgentManager,
    tmp_path: Path,
) -> None:
    from unittest.mock import MagicMock

    from octop.infra.cron.manager import CronManager

    gw = MagicMock()
    gw.thread_registry = MagicMock()
    from octop.infra.cron.delivery import CronDeliveryService

    cron_mgr = CronManager(
        gateway=gw,
        delivery_service=CronDeliveryService(
            gateway=gw,
            agent_manager=manager,
            repos=manager._repos,
        ),
        repos=manager._repos,
        timezone="UTC",
    )
    cron_mgr._scheduler = MagicMock()
    manager.set_cron_manager(cron_mgr)

    cfg = manager._build_harness_config(_row(agent_id="AGT001"))
    assert cfg.tools is not None
    names = {t.name for t in cfg.tools}
    assert names == {
        "cronjob_list",
        "cronjob_get",
        "cronjob_create",
        "cronjob_update",
        "cronjob_delete",
        "cronjob_run_now",
        "search_knowledge",
        "octop_api",
    }


def test_build_harness_config_includes_search_knowledge_without_cron(
    manager: AgentManager,
) -> None:
    from octop.infra.knowledge.hint import KnowledgeSearchHintMiddleware

    cfg = manager._build_harness_config(_row(agent_id="AGT001"))
    assert cfg.tools is not None
    assert {t.name for t in cfg.tools} == {"search_knowledge", "octop_api"}
    assert any(isinstance(item, KnowledgeSearchHintMiddleware) for item in (cfg.middleware or []))


def test_build_harness_config_keeps_opt_in_skills_off(manager: AgentManager) -> None:
    default = manager._build_harness_config(_row(agent_id="AGT001"))
    assert "office-documents" in default.skills_disabled

    opted = manager._build_harness_config(
        _row(agent_id="AGT001", config_json=json.dumps({"skills_enabled": ["office-documents"]}))
    )
    assert "office-documents" not in opted.skills_disabled


def test_build_harness_config_softens_mcp_output_schema_errors(manager: AgentManager) -> None:
    from octop.infra.agents.middleware.mcp_output_schema import (
        McpOutputSchemaMiddleware,
        harness_handles_mcp_tool_errors,
    )

    cfg = manager._build_harness_config(_row(agent_id="AGT001"))
    mounted = any(isinstance(item, McpOutputSchemaMiddleware) for item in (cfg.middleware or []))
    assert mounted is not harness_handles_mcp_tool_errors()


def test_build_harness_config_defaults_local_shell_backend(manager: AgentManager) -> None:
    cfg = manager._build_harness_config(_row(agent_id="AGT001"))
    assert cfg.backend == _expected_default_backend(manager, "AGT001")
    assert cfg.workspace_dir.name == "AGT001"
    assert cfg.workspace_dir.parent.name == "agents"
    assert cfg.bootstrap_enabled is True
    # Kept for harness FilesystemGuardMiddleware (not passed to deepagents).
    assert cfg.permissions is not None


@pytest.mark.asyncio
async def test_boot_reuses_process_log_instead_of_dated_harness_files(
    manager: AgentManager,
) -> None:
    from octop_harness.observability.logging import teardown_logging

    await manager.boot()
    try:
        hm = manager._harness_manager
        assert hm is not None
        assert hm._log_file is None
        log_dir = manager.paths.logs_dir
        dated = list(log_dir.glob("????-??-??.log")) if log_dir.is_dir() else []
        assert dated == []
    finally:
        await manager.shutdown()
        teardown_logging()


@pytest.mark.asyncio
async def test_shutdown_drains_sqlite_worker_before_returning(manager: AgentManager) -> None:
    """Real checkpoint cleanup must finish before the caller can close its loop."""
    _seed_test_provider(manager)
    await manager.boot()
    agent_id = manager._repos.agent_repo.create(
        agent_id="CLOSE1", user_id=None, name="close-test", config_json=json.dumps(_MEMORY_OFF)
    )
    row = manager._repos.agent_repo.get(agent_id)
    assert row is not None
    agent = await manager._start_agent(row)
    assert agent is not None
    await agent.checkpointer.setup()
    conn = agent.checkpointer.conn
    entered, release = threading.Event(), threading.Event()

    def pending_operation() -> None:
        entered.set()
        assert release.wait(10)

    pending = asyncio.create_task(conn._execute(pending_operation))
    closing = None
    try:
        assert await asyncio.to_thread(entered.wait, 5)
        closing = asyncio.create_task(manager.shutdown())
        await asyncio.sleep(0.05)
        assert not closing.done(), "shutdown returned with SQLite work still pending"
        release.set()
        await asyncio.wait_for(asyncio.gather(pending, closing), timeout=5)
        assert conn._connection is None
        await asyncio.to_thread(conn._thread.join, 5)
        assert not conn._thread.is_alive()
        assert manager._harness_manager is None
    finally:
        release.set()
        await pending
        if closing is not None:
            await closing
        else:
            await manager.shutdown()
        await asyncio.to_thread(conn._thread.join, 5)


@pytest.mark.asyncio
async def test_shutdown_waits_for_idle_reclaim_sweep(manager: AgentManager) -> None:
    """The freelist scan uses the control-plane connection from a worker thread."""
    entered, release = threading.Event(), threading.Event()

    def slow_scan() -> int:
        entered.set()
        assert release.wait(5)
        return 0

    manager._queue_bloated_sqlite_stores = slow_scan  # type: ignore[method-assign]
    manager.schedule_idle_reclaim_sweep()
    closing = None
    try:
        assert await asyncio.to_thread(entered.wait, 5)
        closing = asyncio.create_task(manager.shutdown())
        await asyncio.sleep(0.05)
        assert not closing.done()
        release.set()
        await asyncio.wait_for(closing, timeout=5)
    finally:
        release.set()
        if closing is not None:
            await closing
        else:
            await manager.shutdown()


def test_build_harness_config_enables_bootstrap_for_expert_template(manager: AgentManager) -> None:
    from dataclasses import replace

    cfg = manager._build_harness_config(
        replace(_row(agent_id="AGT001"), template_name="cvm-ai-doctor"),
    )
    assert cfg.bootstrap_enabled is True


def test_build_harness_config_disables_bootstrap_for_team_host(manager: AgentManager) -> None:
    from dataclasses import replace

    agent_id = "AGT_TEAM"
    ws = manager._paths.ensure_agent_workspace(agent_id)
    row = replace(
        _row(agent_id=agent_id),
        kind="team",
        system_prompt="Team coordinator prompt",
        config_json=json.dumps({"backend": _fs_backend(ws)}),
    )
    cfg = manager._build_harness_config(row)
    assert cfg.bootstrap_enabled is False
    assert cfg.system_prompt is not None
    assert cfg.system_prompt.startswith("Team coordinator prompt")
    assert "主持人调度" in cfg.system_prompt or "Host dispatch" in cfg.system_prompt
    assert cfg.memory is None
    assert cfg.skills_dir is None


def test_is_bootstrapped_returns_true_for_team_host_when_not_running(
    manager: AgentManager,
) -> None:
    from dataclasses import replace

    manager.get_row = MagicMock(  # type: ignore[method-assign]
        return_value=replace(_row(agent_id="host"), kind="team")
    )
    assert manager.is_bootstrapped("host") is True


def _fs_backend(ws: Path) -> dict[str, str]:
    return {"type": "filesystem", "root_dir": str(ws), "virtual_mode": False}


def test_build_harness_config_suppresses_system_prompt_while_bootstrap_pending(
    manager: AgentManager,
) -> None:
    from dataclasses import replace

    agent_id = "AGT_BOOT"
    ws = manager._paths.ensure_agent_workspace(agent_id)
    row = replace(
        _row(agent_id=agent_id),
        system_prompt="MBTI persona prompt",
        config_json=json.dumps({"backend": _fs_backend(ws)}),
    )
    cfg = manager._build_harness_config(row)
    assert cfg.system_prompt is None
    assert cfg.memory == ()


def test_build_harness_config_keeps_memory_after_bootstrap(
    manager: AgentManager,
) -> None:
    from dataclasses import replace

    agent_id = "AGT_MEM"
    ws = manager._paths.ensure_agent_workspace(agent_id)
    (ws / ".bootstrapped").write_text("", encoding="utf-8")
    row = replace(
        _row(agent_id=agent_id),
        system_prompt="MBTI persona prompt",
        config_json=json.dumps({"backend": _fs_backend(ws)}),
    )
    cfg = manager._build_harness_config(row)
    assert cfg.memory is None


def test_build_harness_config_passes_turn_clock_when_supported(
    manager: AgentManager, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.infra.agents import manager as module

    monkeypatch.setattr(
        manager,
        "_config",
        OctopConfig(default_timezone="America/New_York", inject_current_time=False),
    )
    # Exercise the host contract even with a pre-clock Harness installed.
    original = module.HarnessAgentConfig
    supported = module._HARNESS_AGENT_CONFIG_FIELDS
    received = []

    def capture(**kwargs: Any) -> Any:
        received.append(kwargs.get("inject_current_time"))
        if "inject_current_time" not in supported:
            kwargs.pop("inject_current_time", None)
        return original(**kwargs)

    monkeypatch.setattr(module, "HarnessAgentConfig", capture)
    for fields in (supported | {"inject_current_time"}, supported - {"inject_current_time"}):
        monkeypatch.setattr(module, "_HARNESS_AGENT_CONFIG_FIELDS", fields)
        cfg = manager._build_harness_config(_row(agent_id="AGT001"))
        assert cfg.default_timezone == "America/New_York"
    assert received == [False, None]


def test_build_harness_config_language_follows_owner_locale(manager: AgentManager) -> None:
    from dataclasses import replace

    user_id = manager._repos.user_repo.create(
        username="en-owner", password_hash="x", role="user", locale="en"
    )
    agent_id = "AGT_LOCALE"
    ws = manager._paths.ensure_agent_workspace(agent_id)
    (ws / ".bootstrapped").write_text("", encoding="utf-8")
    row = replace(
        _row(agent_id=agent_id),
        user_id=user_id,
        config_json=json.dumps({"backend": _fs_backend(ws)}),
    )
    assert manager._build_harness_config(row).language == "en"

    missing = replace(row, user_id=None)
    assert manager._build_harness_config(missing).language == "zh"


def test_build_harness_config_keeps_system_prompt_after_bootstrap(
    manager: AgentManager,
) -> None:
    from dataclasses import replace

    agent_id = "AGT_DONE"
    ws = manager._paths.ensure_agent_workspace(agent_id)
    (ws / ".bootstrapped").write_text("", encoding="utf-8")
    row = replace(
        _row(agent_id=agent_id),
        system_prompt="MBTI persona prompt",
        config_json=json.dumps({"backend": _fs_backend(ws)}),
    )
    cfg = manager._build_harness_config(row)
    assert cfg.system_prompt == "MBTI persona prompt"


def test_bootstrap_complete_defers_graph_refresh(manager: AgentManager) -> None:
    agent_id = "AGT_BOOT"
    manager._repos.agent_repo.create(agent_id=agent_id, user_id=None, name="boot")
    manager._repos.agent_repo.update_config(agent_id, system_prompt="Persona from DB")

    agent = MagicMock()
    cfg = MagicMock()
    cfg.memory = ()
    cfg.system_prompt = None
    agent._config = cfg

    manager._mark_bootstrap_graph_refresh_pending(agent_id, agent)

    assert cfg.system_prompt == "Persona from DB"
    assert cfg.memory is None
    agent._init_graph.assert_not_called()
    assert agent_id in manager._bootstrap_graph_refresh_pending


def test_apply_pending_bootstrap_graph_refresh_recompiles_graph(manager: AgentManager) -> None:
    agent_id = "AGT_BOOT2"
    agent = MagicMock()
    harness_manager = MagicMock()
    harness_manager.get_agent.return_value = MagicMock(agent=agent)
    manager._harness_manager = harness_manager
    manager._bootstrap_graph_refresh_pending.add(agent_id)

    manager._apply_pending_bootstrap_graph_refresh(agent_id)

    agent._init_graph.assert_called_once()
    assert agent_id not in manager._bootstrap_graph_refresh_pending


def test_is_bootstrapped_returns_false_when_agent_not_running(manager: AgentManager) -> None:
    assert manager.is_bootstrapped("NOPE") is False


def test_is_bootstrapped_reads_marker_when_harness_is_cold(
    manager: AgentManager, monkeypatch: pytest.MonkeyPatch
) -> None:
    agent_id = "cold-marker"
    manager._repos.agent_repo.create(agent_id=agent_id, user_id=None, name="cold")
    seen = {"exists": False}
    monkeypatch.setattr(manager, "workspace_for_agent", lambda _agent_id: object())

    def _marker(workspace: object, **_kwargs: object) -> bool:
        return seen["exists"]

    monkeypatch.setattr(
        "octop_harness.middleware.bootstrap.bootstrap_marker_exists",
        _marker,
    )
    assert manager.is_bootstrapped(agent_id) is False
    seen["exists"] = True
    assert manager.is_bootstrapped(agent_id) is True


@pytest.mark.asyncio
async def test_push_host_seed_skips_runtime_files(manager: AgentManager) -> None:
    agent_id = "push-1"
    manager._repos.agent_repo.create(agent_id=agent_id, user_id=None, name="push")
    host = manager.resolve_workspace_dir(agent_id)
    (host / "SOUL.md").write_text("# published", encoding="utf-8")
    (host / "memory.sqlite").write_bytes(b"db")
    (host / "sessions").mkdir()
    (host / "sessions" / "a.jsonl").write_text("x", encoding="utf-8")
    uploaded: list[tuple[str, bytes]] = []

    class _Workspace:
        async def aupload_many(self, pairs: list[tuple[str, bytes]]) -> None:
            uploaded.extend(pairs)

    row = manager.get_row(agent_id)
    assert row is not None
    await manager._push_host_seed_into_live(row, SimpleNamespace(workspace=_Workspace()))
    names = [name for name, _body in uploaded]
    assert names == ["SOUL.md"]


@pytest.mark.asyncio
async def test_ensure_seeds_remote_template_and_pushes_published_snapshot(
    manager: AgentManager, monkeypatch: pytest.MonkeyPatch
) -> None:
    manager._repos.agent_repo.create(
        agent_id="remote-template",
        user_id=None,
        name="remote-template",
        template_name="my-expert",
        config_json=json.dumps({"expert_runtime_pending": True}),
    )
    manager._repos.agent_repo.create(
        agent_id="remote-published",
        user_id=None,
        name="remote-published",
        published_expert_id="pub-1",
        config_json=json.dumps({"expert_runtime_pending": True}),
    )

    start_seed_flags: list[tuple[str, bool]] = []

    async def _start(
        self: AgentManager,
        row: AgentRow,
        *,
        init_workspace: bool = True,
        seed_ephemeral_template: bool = False,
    ) -> Any:
        start_seed_flags.append((row.agent_id, seed_ephemeral_template))
        agent = SimpleNamespace()
        if seed_ephemeral_template:
            await self._seed_ephemeral_expert_workspace(row, agent)
        return agent

    seeded: list[str] = []
    pushed: list[str] = []

    async def _seed(self: AgentManager, row: AgentRow, template_name: str) -> None:
        seeded.append(template_name)

    async def _push(self: AgentManager, row: AgentRow, agent: Any) -> None:
        pushed.append(row.agent_id)

    monkeypatch.setattr(AgentManager, "_start_agent", _start)
    monkeypatch.setattr(
        AgentManager, "_authorized_backend_spec_for_row", lambda self, row, **_kw: {}
    )
    monkeypatch.setattr(AgentManager, "_spec_is_ephemeral_remote", lambda self, _spec: True)
    monkeypatch.setattr(AgentManager, "_seed_expert_template", _seed)
    monkeypatch.setattr(AgentManager, "_push_host_seed_into_live", _push)

    await manager.ensure_expert_runtime("remote-template")
    await manager.ensure_expert_runtime("remote-published")

    assert start_seed_flags == [("remote-template", True), ("remote-published", True)]
    assert seeded == ["my-expert"]
    assert pushed == ["remote-published"]


def test_is_loaded_follows_the_live_harness_handle(manager: AgentManager) -> None:
    manager._repos.agent_repo.create(agent_id="cold-loaded", user_id=None, name="cold")
    assert manager.is_loaded("cold-loaded") is False
    harness_manager = MagicMock()
    harness_manager.get_agent.return_value = MagicMock(agent=MagicMock())
    manager._harness_manager = harness_manager
    assert manager.is_loaded("cold-loaded") is True
    manager._harness_manager = SimpleNamespace()
    assert manager.is_loaded("cold-loaded") is False


def test_sync_skills_disabled_is_noop_when_agent_is_cold(manager: AgentManager) -> None:
    manager._repos.agent_repo.create(agent_id="cold-skills", user_id=None, name="cold")
    manager.sync_skills_disabled("cold-skills", {"pdf"})


def test_is_bootstrapped_does_not_cache_an_incomplete_marker(manager: AgentManager) -> None:
    agent = MagicMock()
    agent.is_bootstrapped.side_effect = [False, True]
    harness_manager = MagicMock()
    harness_manager.get_agent.return_value = MagicMock(agent=agent)
    manager._harness_manager = harness_manager
    manager._repos.agent_repo.create(agent_id="AGT_COS", user_id=None, name="cos", config_json="{}")

    assert manager.is_bootstrapped("AGT_COS") is False
    assert manager.is_bootstrapped("AGT_COS") is True
    assert agent.is_bootstrapped.call_count == 2
    assert manager.is_bootstrapped("AGT_COS") is True
    assert agent.is_bootstrapped.call_count == 2


def test_is_bootstrapped_assumes_true_when_backend_check_fails(manager: AgentManager) -> None:
    agent = MagicMock()
    agent.is_bootstrapped.side_effect = OSError("TLS CA bundle missing")
    harness_manager = MagicMock()
    harness_manager.get_agent.return_value = MagicMock(agent=agent)
    manager._harness_manager = harness_manager

    assert manager.is_bootstrapped("AGT_COS") is True


@pytest.mark.asyncio
async def test_delete_thread_checkpoint_missing_agent_raises(manager: AgentManager) -> None:
    with pytest.raises(OctopError) as exc:
        await manager.delete_thread_checkpoint("NOPE", "thr_1")
    assert exc.value.code == ErrorCode.AGENT_NOT_FOUND


@pytest.mark.asyncio
async def test_delete_thread_checkpoint_also_clears_configured_store(
    manager: AgentManager, monkeypatch: Any
) -> None:
    """A live checkpointer delete must not skip the SQLite or Postgres store."""
    user_id = manager._repos.user_repo.create(username="alice", password_hash="x", role="admin")
    manager._repos.agent_repo.create(agent_id="AGT1", user_id=user_id, name="a")
    agent = MagicMock()
    agent.adelete_thread = AsyncMock(return_value=True)
    harness_manager = MagicMock()
    harness_manager.get_agent.return_value = MagicMock(agent=agent)
    manager._harness_manager = harness_manager
    seen: dict[str, Any] = {}

    def _capture(**kwargs: Any) -> None:
        seen["thread_id"] = kwargs["thread_id"]
        seen["reclaim"] = kwargs["reclaim"]

    monkeypatch.setattr(
        "octop.infra.agents.memory.thread_cleanup.delete_thread_from_agent_stores",
        _capture,
    )

    await manager.delete_thread_checkpoint("AGT1", "thr_1")

    agent.adelete_thread.assert_awaited_once_with("thr_1")
    assert seen["thread_id"] == "thr_1"
    assert seen["reclaim"] is True


@pytest.mark.asyncio
async def test_delete_thread_checkpoint_can_skip_sqlite_reclaim(
    manager: AgentManager, monkeypatch: Any
) -> None:
    user_id = manager._repos.user_repo.create(username="alice", password_hash="x", role="admin")
    manager._repos.agent_repo.create(agent_id="AGT1", user_id=user_id, name="a")
    seen: dict[str, bool] = {}

    def _capture(**kwargs: Any) -> None:
        seen["reclaim"] = kwargs["reclaim"]

    monkeypatch.setattr(
        "octop.infra.agents.memory.thread_cleanup.delete_thread_from_agent_stores",
        _capture,
    )

    await manager.delete_thread_checkpoint("AGT1", "thr_1", reclaim=False)

    assert seen["reclaim"] is False


@pytest.mark.asyncio
async def test_delete_removes_every_agent_directory(manager: AgentManager) -> None:
    agent_id = "AGT_DIRS"
    manager._repos.agent_repo.create(agent_id=agent_id, user_id=None, name="dirs")
    agents = manager._paths.agent_workspace(agent_id)
    scoped = manager._paths.root / "workspaces" / agent_id
    agents.mkdir(parents=True)
    scoped.mkdir(parents=True)
    (agents / "a.txt").write_text("a", encoding="utf-8")
    (scoped / "b.txt").write_text("b", encoding="utf-8")
    harness_manager = MagicMock()
    harness_manager.aremove_agent = AsyncMock()
    manager._harness_manager = harness_manager

    await manager.delete(agent_id)

    assert not agents.exists()
    assert not scoped.exists()
    assert manager.get_row(agent_id) is None


@pytest.mark.asyncio
async def test_delete_thread_checkpoint_delegates_to_harness_adelete_thread(
    manager: AgentManager,
) -> None:
    agent = MagicMock()
    agent.adelete_thread = AsyncMock(return_value=True)
    harness_manager = MagicMock()
    harness_manager.get_agent.return_value = MagicMock(agent=agent)
    manager._harness_manager = harness_manager

    result = await manager.delete_thread_checkpoint("AGT1", "thr_1")

    assert result is None
    agent.adelete_thread.assert_awaited_once_with("thr_1")


@pytest.mark.asyncio
async def test_delete_thread_checkpoint_opens_store_when_harness_cannot_delete(
    manager: AgentManager,
) -> None:
    agent = MagicMock(spec=[])  # no adelete_thread attribute at all
    harness_manager = MagicMock()
    harness_manager.get_agent.return_value = MagicMock(agent=agent)
    manager._harness_manager = harness_manager

    result = await manager.delete_thread_checkpoint("AGT1", "thr_1")

    assert result is None


@pytest.mark.asyncio
async def test_delete_thread_checkpoint_propagates_unexpected_errors(
    manager: AgentManager,
) -> None:
    """A live agent whose checkpointer delete genuinely fails must not report success."""
    agent = MagicMock()
    agent.adelete_thread = AsyncMock(side_effect=RuntimeError("db unavailable"))
    harness_manager = MagicMock()
    harness_manager.get_agent.return_value = MagicMock(agent=agent)
    manager._harness_manager = harness_manager

    with pytest.raises(OctopError) as exc:
        await manager.delete_thread_checkpoint("AGT1", "thr_1")
    assert exc.value.code == ErrorCode.CHECKPOINT_DELETE_FAILED


@pytest.mark.asyncio
async def test_stream_applies_bootstrap_refresh_after_turn(manager: AgentManager) -> None:
    agent_id = "AGT_STREAM"
    agent = MagicMock()
    harness_manager = MagicMock()

    async def fake_stream(*_args: Any, **_kwargs: Any) -> AsyncIterator[dict[str, str]]:
        yield {"type": "token", "content": "hi"}

    harness_manager.stream = fake_stream
    harness_manager.get_agent.return_value = MagicMock(agent=agent)
    manager._harness_manager = harness_manager
    manager._bootstrap_graph_refresh_pending.add(agent_id)

    chunks = [chunk async for chunk in manager.stream(agent_id, {"thread_id": "thr1"})]

    assert chunks == [{"type": "token", "content": "hi"}]
    agent._init_graph.assert_called_once()
    assert agent_id not in manager._bootstrap_graph_refresh_pending


@pytest.mark.asyncio
async def test_history_backfill_refuses_while_agent_stream_is_active(
    manager: AgentManager,
) -> None:
    agent_id = "AGT_BUSY"
    started = asyncio.Event()
    release = asyncio.Event()
    harness_manager = MagicMock()

    async def fake_stream(*_args: Any, **_kwargs: Any) -> AsyncIterator[dict[str, str]]:
        started.set()
        await release.wait()
        yield {"type": "done"}

    harness_manager.stream = fake_stream
    manager._harness_manager = harness_manager

    task = asyncio.create_task(_collect_async(manager.stream(agent_id, {"thread_id": "thr-busy"})))
    await started.wait()

    assert manager.is_agent_active(agent_id) is True
    assert manager.try_begin_history_backfill(agent_id) is False

    release.set()
    await task
    assert manager.is_agent_active(agent_id) is False


@pytest.mark.asyncio
async def test_waiting_agent_stream_prevents_next_history_backfill(
    manager: AgentManager,
) -> None:
    agent_id = "AGT_PRIORITY"
    stream_started = asyncio.Event()
    stream_release = asyncio.Event()
    harness_manager = MagicMock()

    async def fake_stream(*_args: Any, **_kwargs: Any) -> AsyncIterator[dict[str, str]]:
        stream_started.set()
        await stream_release.wait()
        yield {"type": "done"}

    harness_manager.stream = fake_stream
    manager._harness_manager = harness_manager
    assert manager.try_begin_history_backfill(agent_id) is True

    task = asyncio.create_task(
        _collect_async(manager.stream(agent_id, {"thread_id": "thr-priority"}))
    )
    await asyncio.sleep(0)
    assert stream_started.is_set() is False
    assert manager.try_begin_history_backfill(agent_id) is False

    manager.end_history_backfill(agent_id)
    await stream_started.wait()
    assert manager.is_agent_active(agent_id) is True
    assert manager.try_begin_history_backfill(agent_id) is False

    stream_release.set()
    await task
    assert manager.try_begin_history_backfill(agent_id) is True
    manager.end_history_backfill(agent_id)


@pytest.fixture
def reload_harness(manager: AgentManager, monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    manager._repos.agent_repo.create(agent_id="busy", user_id=None, name="Original")
    manager._repos.agent_repo.set_state("busy", "running")
    harness = MagicMock()
    harness.arebuild_agent = AsyncMock()
    manager._harness_manager = harness
    monkeypatch.setattr(manager, "_agent_runtime_bundle", lambda row: (row.name, {}, [], "User"))
    monkeypatch.setattr(manager, "_post_start_agent", AsyncMock())
    return harness


@pytest.mark.asyncio
async def test_reload_coalesces_saves_until_last_stream_finishes(
    manager: AgentManager, reload_harness: MagicMock
) -> None:
    opened, finish = asyncio.Event(), asyncio.Event()

    async def stream(*args: Any, **kwargs: Any) -> AsyncIterator[str]:
        opened.set()
        await finish.wait()
        yield "last message"

    reload_harness.stream = stream
    task = asyncio.create_task(_collect_async(manager.stream("busy", {"thread_id": "t"})))
    await asyncio.wait_for(opened.wait(), timeout=2)
    try:
        async with manager._track_invocation("busy"):
            await manager.update("busy", name="First save")
            await asyncio.sleep(0)
            await manager.update("busy", name="Latest save")
        await asyncio.sleep(0)
        reload_harness.arebuild_agent.assert_not_awaited()
    finally:
        finish.set()
        assert await task == ["last message"]
    await asyncio.sleep(0)
    reload_harness.arebuild_agent.assert_awaited_once_with(
        "busy", "Latest save", metadata={}, tags=[]
    )


@pytest.mark.asyncio
async def test_reload_all_rebuilds_idle_agents_without_waiting_for_busy_agent(
    manager: AgentManager, reload_harness: MagicMock
) -> None:
    manager._repos.agent_repo.create(agent_id="idle", user_id=None, name="Idle")
    manager._repos.agent_repo.set_state("idle", "running")
    async with manager._track_invocation("busy"):
        await asyncio.wait_for(manager.reload_all(), timeout=2)
        assert [call.args[0] for call in reload_harness.arebuild_agent.await_args_list] == ["idle"]
    await asyncio.sleep(0)
    assert [call.args[0] for call in reload_harness.arebuild_agent.await_args_list] == [
        "idle",
        "busy",
    ]


@pytest.mark.asyncio
async def test_reload_waits_for_backfill_and_does_not_strand_cancelled_waiters(
    manager: AgentManager, reload_harness: MagicMock
) -> None:
    assert manager.try_begin_history_backfill("busy")
    await manager.reload("busy")
    reload_harness.arebuild_agent.assert_not_awaited()
    waiter = asyncio.create_task(manager._begin_invocation("busy"))
    await asyncio.sleep(0)
    manager.end_history_backfill("busy")
    waiter.cancel()
    with pytest.raises(asyncio.CancelledError):
        await waiter
    await asyncio.sleep(0)
    reload_harness.arebuild_agent.assert_awaited_once()


@pytest.mark.asyncio
async def test_deferred_reload_keeps_connector_user_until_rebuild_only(
    manager: AgentManager, reload_harness: MagicMock, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        manager,
        "_agent_runtime_bundle",
        lambda row: (manager._connector_uid_for(row), {}, [], "User"),
    )
    async with manager._track_invocation("busy"):
        await manager.reload_connectors("busy", connector_user_id=37)
        await manager.update("busy", name="Changed")
        reload_harness.arebuild_agent.assert_not_awaited()
        assert not manager._connector_user_override
    await asyncio.sleep(0)
    reload_harness.arebuild_agent.assert_awaited_once_with("busy", 37, metadata={}, tags=[])
    assert not manager._connector_user_override


@pytest.mark.asyncio
async def test_connector_change_during_rebuild_keeps_the_second_users_identity(
    manager: AgentManager, reload_harness: MagicMock
) -> None:
    seen: list[int] = []

    async def rebuild(*args: Any, **kwargs: Any) -> Any:
        seen.append(manager._connector_user_override["busy"])
        if len(seen) == 1:
            await manager.reload_connectors("busy", connector_user_id=42)
        return MagicMock()

    reload_harness.arebuild_agent.side_effect = rebuild
    await manager.reload_connectors("busy", connector_user_id=37)
    await asyncio.sleep(0)
    assert seen == [37, 42]
    assert not manager._connector_user_override


@pytest.mark.asyncio
@pytest.mark.parametrize("cancel", [False, True])
async def test_reload_holds_new_turns_and_releases_them_on_completion_or_cancel(
    manager: AgentManager, reload_harness: MagicMock, cancel: bool
) -> None:
    started, finish = asyncio.Event(), asyncio.Event()

    async def rebuild(*args: Any, **kwargs: Any) -> Any:
        started.set()
        await finish.wait()
        return MagicMock()

    reload_harness.arebuild_agent.side_effect = rebuild
    task = asyncio.create_task(manager.reload("busy"))
    await asyncio.wait_for(started.wait(), timeout=2)
    assert not manager.try_begin_history_backfill("busy")
    assert not manager._try_acquire_maintenance("busy")
    waiter = asyncio.create_task(manager._begin_invocation("busy"))
    await asyncio.sleep(0)
    assert not waiter.done()
    if cancel:
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    else:
        finish.set()
        await task
    await asyncio.wait_for(waiter, timeout=2)
    manager._end_invocation("busy")


@pytest.mark.asyncio
async def test_reload_agent_clears_bootstrap_refresh_pending(manager: AgentManager) -> None:
    agent_id = "AGT_RELOAD"
    manager._repos.agent_repo.create(agent_id=agent_id, user_id=None, name="reload")
    manager._repos.agent_repo.set_state(agent_id, "stopped")
    manager._bootstrap_graph_refresh_pending.add(agent_id)

    harness_manager = MagicMock()
    harness_manager.aremove_agent = AsyncMock()
    manager._harness_manager = harness_manager

    await manager._reload_agent(agent_id)

    assert agent_id not in manager._bootstrap_graph_refresh_pending
    harness_manager.aremove_agent.assert_awaited_once_with(agent_id)


@pytest.mark.asyncio
async def test_compact_now_runs_when_idle(manager: AgentManager, monkeypatch: Any) -> None:
    seen: list[str] = []

    def _sync(agent_id: str) -> bool:
        seen.append(agent_id)
        return True

    monkeypatch.setattr(manager, "_compact_agent_database_sync", _sync)
    assert await manager.compact_agent_database("AGT1") is True
    assert seen == ["AGT1"]
    assert "AGT1" not in manager._reclaim_pending


@pytest.mark.asyncio
async def test_compact_now_defers_while_a_turn_is_running(
    manager: AgentManager, monkeypatch: Any
) -> None:
    manager._active_invocations["AGT1"] = 1
    monkeypatch.setattr(manager, "_compact_agent_database_sync", lambda _agent_id: True)
    try:
        assert await manager.compact_agent_database("AGT1", wait_s=0) is False
        assert "AGT1" in manager._reclaim_pending
    finally:
        manager._reclaim_pending.clear()
        task = manager._reclaim_task
        if task is not None and not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task


@pytest.mark.asyncio
async def test_delete_purges_memory_before_removing_row(
    manager: AgentManager, monkeypatch: Any
) -> None:
    """Checkpoints and memory are removed while the agent row still exists."""
    user_id = manager._repos.user_repo.create(username="alice", password_hash="x", role="admin")
    agent_id = "AGT_PURGE"
    manager._repos.agent_repo.create(agent_id=agent_id, user_id=user_id, name="purge")
    manager._repos.thread_repo.insert(
        thread_id="thr_purge",
        agent_id=agent_id,
        user_id=user_id,
        channel_type="dashboard",
        session_key="purge",
    )
    seen: dict[str, Any] = {}

    def _capture(**kwargs: Any) -> None:
        seen["threads"] = set(kwargs["thread_ids"])
        seen["row_still_present"] = manager.get_row(agent_id) is not None

    monkeypatch.setattr(
        "octop.infra.agents.memory.thread_cleanup.delete_agent_memory_and_checkpoints",
        _capture,
    )
    harness_manager = MagicMock()
    harness_manager.aremove_agent = AsyncMock()
    manager._harness_manager = harness_manager

    await manager.delete(agent_id)

    assert seen["threads"] == {"thr_purge"}
    assert seen["row_still_present"] is True
    assert manager.get_row(agent_id) is None


@pytest.mark.asyncio
async def test_delete_keeps_row_when_memory_purge_fails(
    manager: AgentManager, monkeypatch: Any
) -> None:
    agent_id = "AGT_PURGE_FAIL"
    manager._repos.agent_repo.create(agent_id=agent_id, user_id=None, name="purge-fail")
    harness_manager = MagicMock()
    harness_manager.aremove_agent = AsyncMock()
    manager._harness_manager = harness_manager

    def _boom(**kwargs: Any) -> None:
        raise RuntimeError("store locked")

    monkeypatch.setattr(
        "octop.infra.agents.memory.thread_cleanup.delete_agent_memory_and_checkpoints",
        _boom,
    )

    with pytest.raises(RuntimeError, match="store locked"):
        await manager.delete(agent_id)

    assert manager.get_row(agent_id) is not None


@pytest.mark.asyncio
async def test_delete_removes_workspace_directory(manager: AgentManager) -> None:
    """Deleting an agent must clean up its workspace directory on disk."""
    agent_id = "AGT_DELETE_WS"
    manager._repos.agent_repo.create(agent_id=agent_id, user_id=None, name="delete-ws")

    workspace_dir = manager._paths.ensure_agent_workspace(agent_id)
    assert workspace_dir.is_dir()
    (workspace_dir / "MEMORY.md").write_text("old memory", encoding="utf-8")

    harness_manager = MagicMock()
    harness_manager.aremove_agent = AsyncMock()
    manager._harness_manager = harness_manager

    await manager.delete(agent_id)

    harness_manager.aremove_agent.assert_awaited_once_with(agent_id)
    assert manager.get_row(agent_id) is None
    assert not workspace_dir.exists()


@pytest.mark.asyncio
async def test_delete_stops_memory_maintenance_before_close(manager: AgentManager) -> None:
    agent_id = "AGT_DELETE_MEM"
    manager._repos.agent_repo.create(agent_id=agent_id, user_id=None, name="delete-mem")

    mw = MagicMock()
    mw._maintenance_running = None
    runtime = MagicMock()
    runtime._middleware = mw
    agent = MagicMock()
    agent._memory_runtime = runtime
    entry = MagicMock()
    entry.agent = agent

    harness_manager = MagicMock()
    harness_manager.get_agent.return_value = entry
    harness_manager.aremove_agent = AsyncMock()
    manager._harness_manager = harness_manager

    await manager.delete(agent_id)

    mw.shutdown.assert_called_once()
    harness_manager.aremove_agent.assert_awaited_once_with(agent_id)


@pytest.mark.asyncio
async def test_delete_keeps_caller_workspace_and_removes_managed_dirs(
    manager: AgentManager, tmp_path: Path
) -> None:
    """A workspace the caller chose stays; directories Octop allocated are removed."""
    agent_id = "AGT_DELETE_CUSTOM"
    custom = tmp_path / "custom-ws"
    custom.mkdir()
    (custom / "SOUL.md").write_text("keep", encoding="utf-8")
    managed = manager._paths.ensure_agent_workspace(agent_id)
    (managed / "MEMORY.md").write_text("managed", encoding="utf-8")
    scoped = manager._paths.root / "workspaces" / agent_id
    scoped.mkdir(parents=True)
    manager._repos.agent_repo.create(
        agent_id=agent_id,
        user_id=None,
        name="delete-custom",
        config_json=json.dumps({"workspace_dir": str(custom)}),
    )
    harness_manager = MagicMock()
    harness_manager.aremove_agent = AsyncMock()
    manager._harness_manager = harness_manager

    await manager.delete(agent_id)

    assert manager.get_row(agent_id) is None
    assert (custom / "SOUL.md").read_text(encoding="utf-8") == "keep"
    assert not managed.exists()
    assert not scoped.exists()


@pytest.mark.asyncio
async def test_delete_still_removes_db_row_when_workspace_rmtree_fails(
    manager: AgentManager, monkeypatch: Any
) -> None:
    """A failed workspace rmtree must not abort agent deletion (mirrors user removal)."""
    import shutil

    agent_id = "AGT_DELETE_ERR"
    manager._repos.agent_repo.create(agent_id=agent_id, user_id=None, name="delete-err")

    def _fail_rmtree(path: object) -> None:
        raise OSError("permission denied")

    monkeypatch.setattr(shutil, "rmtree", _fail_rmtree)

    harness_manager = MagicMock()
    harness_manager.aremove_agent = AsyncMock()
    manager._harness_manager = harness_manager

    await manager.delete(agent_id)

    assert manager.get_row(agent_id) is None


def test_bootstrap_pending_detects_unfinished_onboarding(tmp_path: Path) -> None:
    from octop_harness.backends import resolve_backend
    from octop_harness.backends.workspace import BackendWorkspace
    from octop_harness.middleware.bootstrap import bootstrap_marker_exists

    backend = resolve_backend(
        {"type": "filesystem", "root_dir": str(tmp_path), "virtual_mode": False},
        workspace_dir=tmp_path,
    )
    ws = BackendWorkspace(backend, tmp_path)
    assert not bootstrap_marker_exists(ws)
    (tmp_path / ".bootstrapped").write_text("", encoding="utf-8")
    assert bootstrap_marker_exists(ws)


def test_build_harness_config_respects_config_json_backend(manager: AgentManager) -> None:
    custom = {"type": "filesystem", "root_dir": "/srv/data"}
    cfg = manager._build_harness_config(
        _row(config_json=json.dumps({"backend": custom})),
    )
    assert cfg.backend == custom


def test_cube_spec_uses_persisted_owner_and_host_connection_settings(manager: AgentManager) -> None:
    row = _row(agent_id="cube-agent")
    spec = {
        "type": "cubesandbox",
        "template": "workspace",
        "octop_user": "another-user",
        "octop_agent": "another-agent",
        "api_url": "https://untrusted.example",
        "api_key": "untrusted",
        "lock_dsn": "untrusted",
    }

    assert manager._prepare_cube_backend(spec, row) == {
        "type": "cubesandbox",
        "template": "workspace",
        "octop_scope": "agent",
        "octop_user": "1",
        "octop_agent": "cube-agent",
    }
    user_scoped = {**spec, "sandbox_scope": "user", "octop_scope": "agent"}
    assert manager._prepare_cube_backend(user_scoped, row)["octop_scope"] == "user"
    fixed = {**spec, "octop_scope": "fixed"}
    assert manager._prepare_cube_backend(fixed, row)["octop_scope"] == "agent"


def test_cube_runtime_keeps_workspace_backup_configuration(
    manager: AgentManager, monkeypatch: Any
) -> None:
    backup = {"type": "s3", "bucket": "test-archive"}
    monkeypatch.setenv("OCTOP_CUBE_WORKSPACE_BACKUP", json.dumps(backup))
    monkeypatch.setenv("OCTOP_CUBE_WORKSPACE_BACKUP_PATH", "/workspace")
    monkeypatch.setenv("OCTOP_CUBE_WORKSPACE_BACKUP_PREFIX", "test")

    row = _row(agent_id="cube-agent")
    prepared = manager._prepare_cube_backend({"type": "cubesandbox"}, row)

    assert prepared["workspace_backup"] == backup
    assert prepared["workspace_backup_path"] == "/workspace"
    assert prepared["workspace_backup_prefix"] == "test"


def test_backend_spec_for_row_neutralizes_host_root_on_windows(
    manager: AgentManager, monkeypatch: Any
) -> None:
    # The dashboard persists local backends with root_dir "/" (host-root sentinel).
    # On Windows that resolves to the current-drive root, breaking cross-drive reads
    # of the workspace; the resolver must rewrite root_dir to the workspace path.
    monkeypatch.setattr(os, "name", "nt")
    row = _row(
        config_json=json.dumps(
            {"backend": {"type": "local_shell", "root_dir": "/", "virtual_mode": True}}
        )
    )
    ws = manager.resolve_workspace_dir(row.agent_id)
    assert manager._backend_spec_for_row(row) == {
        "type": "local_shell",
        "root_dir": str(ws.resolve()),
        "virtual_mode": True,
    }


def test_build_harness_config_keeps_fs_permissions_for_local_shell_guard(
    manager: AgentManager,
) -> None:
    """local_shell keeps permissions on config; harness mounts FilesystemGuard.

    Octop must not re-mount the guard (or ModelSettings) via cfg.middleware.
    """
    from octop_harness.middleware.filesystem_guard import FilesystemGuardMiddleware
    from octop_harness.middleware.model_settings import ModelSettingsMiddleware

    cfg = manager._build_harness_config(
        _row(config_json=json.dumps({"backend": {"type": "local_shell", "virtual_mode": True}})),
    )
    backend = cfg.backend
    assert isinstance(backend, dict)
    assert backend.get("type") == "local_shell"
    assert backend.get("virtual_mode") is True
    assert cfg.permissions is not None
    middleware = cfg.middleware or []
    assert not any(isinstance(item, FilesystemGuardMiddleware) for item in middleware)
    assert not any(isinstance(item, ModelSettingsMiddleware) for item in middleware)
    cfg = manager._build_harness_config(
        _row(config_json=json.dumps({"backend": {"type": "filesystem", "virtual_mode": True}})),
    )
    assert cfg.permissions is not None
    assert not any(isinstance(item, FilesystemGuardMiddleware) for item in (cfg.middleware or []))


def test_build_harness_config_without_default_model(manager: AgentManager) -> None:
    cfg = manager._build_harness_config(_row())
    assert cfg.name == "agent_01AGENT"
    assert cfg.system_prompt is None
    assert cfg.backend == _expected_default_backend(manager, "01AGENT")


@pytest.mark.asyncio
@pytest.mark.parametrize("failure_type", [TypeError, httpx.ReadTimeout])
async def test_model_retry_exhaustion_fails_background_job(
    manager: AgentManager, failure_type: type[Exception]
) -> None:
    from langchain.agents.middleware import ModelRetryMiddleware
    from langchain_core.messages import AIMessage
    from octop_harness.teams.inbox import HarnessAgentInboxManager, InboxMessage
    from octop_harness.teams.processor import default_compose_followup

    cfg = manager._build_harness_config(_row())
    retries = [m for m in cfg.middleware or [] if isinstance(m, ModelRetryMiddleware)]
    assert len(retries) == 1
    assert not cfg.model_retry_enabled  # The host installs exactly one retry middleware.
    retry = retries[0]
    assert retry.on_failure == "error"
    assert retry.retry_on is ModelRetryMiddleware().retry_on
    assert retry.max_retries == cfg.model_retry_max_retries
    assert retry.initial_delay == cfg.model_retry_initial_delay
    assert retry.max_delay == cfg.model_retry_max_delay
    retry.initial_delay = 0
    failure = failure_type("provider unavailable")
    attempts = 0

    async def fail(request: Any) -> Any:
        nonlocal attempts
        attempts += 1
        raise failure

    async def target(msg: Any) -> dict[str, Any]:
        response = await retry.awrap_model_call(None, fail)
        return {"messages": response.result}

    with pytest.raises(failure_type) as caught:
        await retry.awrap_model_call(None, fail)
    assert caught.value is failure
    assert attempts == cfg.model_retry_max_retries + 1
    attempts = 0

    source = AsyncMock(return_value={"messages": [AIMessage(content="failure relayed")]})
    processor = SimpleNamespace(
        compose_followup=MagicMock(side_effect=default_compose_followup),
        on_reply=AsyncMock(),
    )
    inbox = HarnessAgentInboxManager(call_agent=source, processor=processor, invoke_target=target)
    msg = InboxMessage(
        id="retry-failure",
        target_agent_id="B",
        source_agent_id="A",
        source_thread_id="thread",
        message="test",
        user_id=1,
    )
    await inbox._process(msg)
    assert attempts == cfg.model_retry_max_retries + 1
    assert msg.status == "failed"
    event = processor.on_reply.call_args.args[0]
    assert event.status == "failed"
    assert "provider unavailable" in event.error_text
    assert processor.compose_followup.call_args.kwargs["result_text"] is None
    assert processor.compose_followup.call_args.kwargs["error_text"] == event.error_text


def test_model_retry_sync_failure_and_recovery(manager: AgentManager) -> None:
    from langchain.agents.middleware import ModelResponse, ModelRetryMiddleware
    from langchain_core.messages import AIMessage

    cfg = manager._build_harness_config(_row())
    retry = next(m for m in cfg.middleware or [] if isinstance(m, ModelRetryMiddleware))
    retry.initial_delay = 0
    failure = TypeError("model failed")
    handler = MagicMock(side_effect=failure)
    with pytest.raises(TypeError) as caught:
        retry.wrap_model_call(None, handler)
    assert caught.value is failure
    assert handler.call_count == cfg.model_retry_max_retries + 1
    response = ModelResponse(result=[AIMessage(content="recovered")])
    handler = MagicMock(side_effect=[failure, response])
    assert retry.wrap_model_call(None, handler) is response
    assert handler.call_count == 2


@pytest.mark.parametrize("status", [400, 401, 403, 422])
def test_host_model_sdk_errors_keep_original_retry_budget(
    manager: AgentManager, status: int
) -> None:
    from langchain.agents.middleware import ModelRetryMiddleware
    from openai import APIStatusError

    cfg = manager._build_harness_config(_row())
    retry = next(m for m in cfg.middleware or [] if isinstance(m, ModelRetryMiddleware))
    retry.initial_delay = 0
    error = APIStatusError(
        "opaque rejection",
        response=httpx.Response(
            status, request=httpx.Request("POST", "https://provider.example/v1/messages")
        ),
        body={},
    )
    handler = MagicMock(side_effect=error)
    with pytest.raises(APIStatusError) as caught:
        retry.wrap_model_call(None, handler)
    assert caught.value is error
    assert handler.call_count == cfg.model_retry_max_retries + 1


def test_build_harness_config_applies_per_expert_retry_and_tool_cap(manager: AgentManager) -> None:
    from langchain.agents.middleware import ModelRetryMiddleware, ToolRetryMiddleware

    from octop.infra.agents.middleware.consecutive_tool_call import (
        ConsecutiveToolCallMiddleware,
    )

    cfg = manager._build_harness_config(
        _row(
            config_json=json.dumps(
                {
                    "tool_call_run_limit": 12,
                    "model_retry_max_retries": 4,
                    "model_retry_initial_delay": 0.25,
                    "tool_retry_max_retries": 1,
                }
            )
        )
    )
    limit = next(
        item for item in cfg.middleware or [] if isinstance(item, ConsecutiveToolCallMiddleware)
    )
    tool_retry = next(
        item for item in cfg.middleware or [] if isinstance(item, ToolRetryMiddleware)
    )
    model_retry = next(
        item for item in cfg.middleware or [] if isinstance(item, ModelRetryMiddleware)
    )
    assert limit.limit == 12
    assert tool_retry.max_retries == 1
    assert model_retry.max_retries == 4
    assert model_retry.initial_delay == 0.25
    assert not cfg.model_retry_enabled

    disabled = manager._build_harness_config(
        _row(
            config_json=json.dumps(
                {
                    "tool_call_limit_enabled": False,
                    "tool_retry_enabled": False,
                    "model_retry_enabled": False,
                }
            )
        )
    )
    assert not any(
        isinstance(item, ConsecutiveToolCallMiddleware | ToolRetryMiddleware | ModelRetryMiddleware)
        for item in (disabled.middleware or [])
    )
    assert not disabled.model_retry_enabled


def test_runtime_uses_health_aware_model_failover(manager: AgentManager) -> None:
    from octop.infra.agents.middleware.model_failover import SafeModelFailoverMiddleware

    _seed_test_provider(manager)
    factory = MagicMock()
    factory.get_chat_model.return_value = object()
    manager._harness_manager = MagicMock(shared_factory=factory)

    cfg = manager._build_harness_config(_row())

    failovers = [
        item for item in (cfg.middleware or []) if isinstance(item, SafeModelFailoverMiddleware)
    ]
    assert len(failovers) == 1
    assert not cfg.model_retry_enabled
    assert failovers[0]._on_failure == "error"


def test_auto_route_fallback_skips_model_in_cooldown(manager: AgentManager) -> None:
    from octop.infra.agents.providers.health import FailureScope

    manager._repos.provider_repo.create(
        name="p",
        kind="openai",
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        models_json=json.dumps(
            [
                {"id": "bad", "enabled": True},
                {"id": "ready", "enabled": True},
            ]
        ),
    )
    manager._model_health.record_failure(
        "p/bad",
        kind="provider_unavailable",
        scope=FailureScope.MODEL,
    )

    assert manager.resolve_fallback_model_ref() == "p/ready"


def test_build_harness_config_auto_expert_falls_back_to_first_model(
    manager: AgentManager,
) -> None:
    """AUTO expert still gets a concrete default_model so the memory aux LLM works."""
    _seed_test_provider(manager)
    cfg = manager._build_harness_config(_row(default_model=None))
    assert cfg.default_model == "test-openai/gpt-4o-mini"
    assert cfg.providers == []


def test_build_harness_config_keeps_model_during_runtime_cooldown(
    manager: AgentManager,
) -> None:
    from octop.infra.agents.providers.health import FailureScope

    _seed_test_provider(manager)
    manager._model_health.record_failure(
        "test-openai/gpt-4o-mini",
        kind="timeout",
        scope=FailureScope.MODEL,
    )

    cfg = manager._build_harness_config(_row(default_model=None))

    assert cfg.default_model == "test-openai/gpt-4o-mini"


def test_build_harness_config_uses_active_model_before_first(
    manager: AgentManager,
) -> None:
    """AUTO expert default_model follows the global active model when usable."""
    _seed_test_provider(manager)
    manager._repos.provider_repo.create(
        name="second-openai",
        kind="openai",
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        models_json=json.dumps(
            [{"id": "gpt-5", "name": "gpt-5", "enabled": True}],
        ),
    )
    manager._repos.settings_repo.set_active_model("second-openai", "gpt-5")
    cfg = manager._build_harness_config(_row(default_model=None))
    assert cfg.default_model == "second-openai/gpt-5"


def test_build_harness_config_active_model_ignored_when_unusable(
    manager: AgentManager,
) -> None:
    """Active model pointing at a disabled/removed provider falls back to first."""
    _seed_test_provider(manager)
    manager._repos.settings_repo.set_active_model("deleted-provider", "gone")
    cfg = manager._build_harness_config(_row(default_model=None))
    assert cfg.default_model == "test-openai/gpt-4o-mini"


def test_build_harness_config_explicit_default_wins_over_active(
    manager: AgentManager,
) -> None:
    """Pinned expert default takes precedence over the global active model."""
    _seed_test_provider(manager)
    manager._repos.settings_repo.set_active_model("test-openai", "gpt-4o-mini")
    cfg = manager._build_harness_config(
        _row(config_json=json.dumps({"default_model": "test-openai/gpt-4o-mini"})),
    )
    assert cfg.default_model == "test-openai/gpt-4o-mini"


def test_build_harness_config_no_providers_leaves_default_model_unset(
    manager: AgentManager,
) -> None:
    cfg = manager._build_harness_config(_row(default_model=None))
    assert cfg.default_model is None


def test_build_harness_config_applies_usable_aux_model(manager: AgentManager) -> None:
    _seed_test_provider(manager)
    cfg = manager._build_harness_config(
        _row(config_json=json.dumps({"memory": {"aux_model": "test-openai/gpt-4o-mini"}})),
    )
    assert cfg.memory_aux_light_model == "test-openai/gpt-4o-mini"
    assert cfg.memory_aux_heavy_model == "test-openai/gpt-4o-mini"


def test_build_harness_config_ignores_stale_aux_model(manager: AgentManager) -> None:
    _seed_test_provider(manager)
    cfg = manager._build_harness_config(
        _row(config_json=json.dumps({"memory": {"aux_model": "deleted-provider/gone"}})),
    )
    assert cfg.memory_aux_light_model is None
    assert cfg.memory_aux_heavy_model is None


@pytest.mark.skip(
    reason="HarnessAgentConfig monkeypatch incompatible with SecurityPolicy.apply_to_config"
)
def test_build_harness_config_passes_default_model_without_embedded_providers(
    manager: AgentManager,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """default_model is forwarded; providers stay on HarnessAgentManager, not per-agent config."""
    from octop.infra.agents import manager as mgr_mod

    captured: list[dict] = []

    class _FakeCfg:
        def __init__(self, **kwargs: object) -> None:
            captured.append(kwargs)

    monkeypatch.setattr(mgr_mod, "HarnessAgentConfig", _FakeCfg)
    manager._build_harness_config(_row(default_model="openai-live/MiniMax-M2.7"))
    assert captured[0]["default_model"] == "openai-live/MiniMax-M2.7"
    assert "providers" not in captured[0]


def test_build_harness_config_tolerates_bad_config_json(manager: AgentManager) -> None:
    cfg = manager._build_harness_config(_row(config_json="{not-json"))
    assert cfg.backend == _expected_default_backend(manager, "01AGENT")


@pytest.mark.asyncio
async def test_start_agent_real_harness_seeds_agents_md(manager: AgentManager) -> None:
    """Uses real HarnessAgentManager — no LLM call, only workspace init."""
    from octop_harness import HarnessAgentManager

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    row = manager._repos.agent_repo.create(
        agent_id="REAL01",
        user_id=None,
        name="real",
        config_json=json.dumps(_MEMORY_OFF),
    )
    row = manager._repos.agent_repo.get("REAL01")
    assert row is not None

    from octop_harness import HarnessAgent

    agent = await manager._start_agent(row)
    assert isinstance(agent, HarnessAgent)
    assert agent.workspace.exists("AGENTS.md")

    db_row = manager.get_row("REAL01")
    assert db_row is not None
    assert db_row.last_state == "running"

    manager._harness_manager.close()


@pytest.mark.asyncio
async def test_stop_and_start_round_trip(manager: AgentManager) -> None:
    from octop_harness import HarnessAgentManager

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    manager._repos.agent_repo.create(
        agent_id="STOP01",
        user_id=None,
        name="stop-me",
        config_json=json.dumps(_MEMORY_OFF),
    )
    row = manager.get_row("STOP01")
    assert row is not None
    await manager._start_agent(row)
    assert manager.get_row("STOP01") is not None
    assert manager.get_row("STOP01").last_state == "running"

    await manager.stop("STOP01")
    assert manager.get_row("STOP01") is not None
    assert manager.get_row("STOP01").last_state == "stopped"
    with pytest.raises(OctopError, match="not running") as stopped_exc:
        manager.get_agent("STOP01")
    assert stopped_exc.value.code is ErrorCode.AGENT_NOT_RUNNING

    await manager.start("STOP01")
    assert manager.get_row("STOP01") is not None
    assert manager.get_row("STOP01").last_state == "running"
    manager.get_agent("STOP01")

    manager._harness_manager.close()


@pytest.mark.asyncio
async def test_save_security_rebuilds_running_octop_harness(manager: AgentManager) -> None:
    from octop_harness import HarnessAgentManager

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    manager._repos.agent_repo.create(
        agent_id="SEC01",
        user_id=None,
        name="sec",
        config_json=json.dumps(_MEMORY_OFF),
    )
    row = manager.get_row("SEC01")
    assert row is not None
    await manager._start_agent(row)

    policy = manager.save_security(
        {"hitl": {"enabled": False}, "tool_guard": {"enabled": True, "mode": "warn"}}
    )
    assert policy.hitl.enabled is False
    assert policy.tool_guard.mode == "warn"
    manager.get_agent("SEC01")

    manager._harness_manager.close()


@pytest.mark.asyncio
async def test_reload_skips_stopped_agent(manager: AgentManager) -> None:
    from octop_harness import HarnessAgentManager

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    manager._repos.agent_repo.create(
        agent_id="SKIP01",
        user_id=None,
        name="skip",
        config_json=json.dumps(_MEMORY_OFF),
    )
    row = manager.get_row("SKIP01")
    assert row is not None
    await manager._start_agent(row)
    await manager.stop("SKIP01")

    await manager.reload("SKIP01")
    assert manager.get_row("SKIP01") is not None
    assert manager.get_row("SKIP01").last_state == "stopped"
    with pytest.raises(OctopError, match="not running") as skipped_exc:
        manager.get_agent("SKIP01")
    assert skipped_exc.value.code is ErrorCode.AGENT_NOT_RUNNING

    manager._harness_manager.close()


@pytest.mark.asyncio
async def test_create_seeds_bootstrap_files(manager: AgentManager) -> None:
    """create() must seed harness workspace (BOOTSTRAP.md, AGENTS.md, …) before start."""
    from octop_harness import HarnessAgentManager

    from octop.infra.agents.manager import AgentCreateSpec

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    row = await manager.create(AgentCreateSpec(name="seeded", config=dict(_MEMORY_OFF)))
    agent = manager.get_agent(row.agent_id)
    assert agent.workspace.exists("BOOTSTRAP.md")
    assert agent.workspace.exists("AGENTS.md")
    cfg = manager.get_config(row.agent_id)
    assert cfg.get("workspace_dir") == str(
        manager.paths.ensure_agent_workspace(row.agent_id).resolve()
    )
    assert cfg.get("system_files_path") == ".octop"
    ws = manager.resolve_workspace_dir(row.agent_id)
    assert cfg.get("workspace_dir") == str(ws)
    assert (ws / "AGENTS.md").is_file()
    assert (ws / ".octop" / "_builtin_skills").is_dir() or agent.workspace.exists(
        "_builtin_skills/skill-manager/SKILL.md"
    )
    assert not (ws / "_builtin_skills").exists()
    manager._harness_manager.close()


@pytest.mark.asyncio
async def test_start_team_host_does_not_copy_builtin_skills(manager: AgentManager) -> None:
    """Team hosts skip harness init_workspace so skills are never copied."""
    from octop_harness import HarnessAgent, HarnessAgentManager

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    manager._repos.agent_repo.create(
        agent_id="TEAM01",
        user_id=None,
        name="team-host",
        kind="team",
        config_json=json.dumps(_MEMORY_OFF),
    )
    row = manager._repos.agent_repo.get("TEAM01")
    assert row is not None
    agent = await manager._start_agent(row, init_workspace=True)
    assert isinstance(agent, HarnessAgent)
    ws = manager.resolve_workspace_dir("TEAM01")
    assert not (ws / "_builtin_skills").exists()
    assert not (ws / ".octop" / "_builtin_skills").exists()
    assert not agent.workspace.exists("_builtin_skills/skill-manager/SKILL.md")
    assert await agent.list_skill_summaries() == []
    manager._harness_manager.close()


@pytest.mark.asyncio
async def test_create_keeps_user_workspace_dir(
    manager: AgentManager,
    tmp_path: Path,
) -> None:
    """Explicit config.workspace_dir must not be replaced by the scoped default."""
    from octop_harness import HarnessAgentManager

    from octop.infra.agents.manager import AgentCreateSpec

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    scoped_root = tmp_path / "scoped-root"
    scoped_root.mkdir()
    custom = scoped_root / "custom-user-ws"
    try:
        row = await manager.create(
            AgentCreateSpec(
                name="user-ws",
                config={
                    **_MEMORY_OFF,
                    "backend": {
                        "type": "local_shell",
                        "root_dir": str(scoped_root),
                        "virtual_mode": True,
                    },
                    "workspace_dir": str(custom),
                },
            )
        )
        cfg = manager.get_config(row.agent_id)
        assert cfg["workspace_dir"] == str(custom)
        assert manager.resolve_workspace_dir(row.agent_id) == custom.resolve()
        assert custom.is_dir()
    finally:
        manager._harness_manager.close()


@pytest.mark.asyncio
async def test_create_persists_rootfs_workspace_under_scoped_root(
    manager: AgentManager,
    tmp_path: Path,
) -> None:
    """Non-host root_dir → config.workspace_dir is rootfs-absolute under that root."""
    from octop_harness import HarnessAgentManager

    from octop.infra.agents.manager import AgentCreateSpec

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    scoped_root = tmp_path / "scoped-root"
    scoped_root.mkdir()
    try:
        # Use a dedicated rootfs directory outside OCTOP_HOME ({tmp_path}/.octop).
        row = await manager.create(
            AgentCreateSpec(
                name="scoped-ws",
                config={
                    **_MEMORY_OFF,
                    "backend": {
                        "type": "local_shell",
                        "root_dir": str(scoped_root),
                        "virtual_mode": True,
                    },
                },
            )
        )
        cfg = manager.get_config(row.agent_id)
        assert cfg["workspace_dir"] == f"/.octop/workspaces/{row.agent_id}"
        host = manager.resolve_workspace_dir(row.agent_id)
        assert host == (scoped_root / ".octop" / "workspaces" / row.agent_id).resolve()
        assert host.is_dir()
        assert (host / "AGENTS.md").is_file()
        harness_cfg = manager._build_harness_config(row)
        # POSIX hands harness the persisted agent-facing path — not the host join.
        # Windows cannot express it as absolute, so harness gets the host mapping.
        expected_harness_ws = (
            Path(f"/.octop/workspaces/{row.agent_id}") if os.name == "posix" else host
        )
        assert Path(harness_cfg.workspace_dir) == expected_harness_ws
        assert not (tmp_path / ".octop" / "agents" / row.agent_id).exists()
    finally:
        manager._harness_manager.close()


def test_resolve_workspace_dir_uses_persisted_path(manager: AgentManager, tmp_path: Path) -> None:
    custom = tmp_path / "custom-ws"
    custom.mkdir()
    manager._repos.agent_repo.create(
        agent_id="WSDIR1",
        user_id=None,
        name="ws",
        config_json=json.dumps({"workspace_dir": str(custom)}),
    )
    assert manager.resolve_workspace_dir("WSDIR1") == custom.resolve()


def test_resolve_workspace_dir_remaps_unwritable_host_path(
    manager: AgentManager, tmp_path: Path
) -> None:
    blocker = tmp_path / "not-a-dir"
    blocker.write_text("x", encoding="utf-8")
    stale = blocker / "YZQ7X4"
    manager._repos.agent_repo.create(
        agent_id="YZQ7X4",
        user_id=None,
        name="stale-root",
        config_json=json.dumps(
            {
                "workspace_dir": str(stale),
                "backend": {"type": "local_shell", "virtual_mode": True, "root_dir": "/"},
            }
        ),
    )
    resolved = manager.resolve_workspace_dir("YZQ7X4")
    assert resolved == manager.paths.ensure_agent_workspace("YZQ7X4").resolve()
    assert manager.get_config("YZQ7X4")["workspace_dir"] == str(resolved)


def test_build_harness_config_remaps_unwritable_workspace(
    manager: AgentManager, tmp_path: Path
) -> None:
    blocker = tmp_path / "not-a-dir"
    blocker.write_text("x", encoding="utf-8")
    stale = blocker / "YZQ7X4"
    manager._repos.agent_repo.create(
        agent_id="YZQ7X4",
        user_id=None,
        name="stale-root",
        config_json=json.dumps({"workspace_dir": str(stale), **_MEMORY_OFF}),
    )
    row = manager.get_row("YZQ7X4")
    assert row is not None
    cfg = manager._build_harness_config(row)
    expected = manager.paths.ensure_agent_workspace("YZQ7X4").resolve()
    assert Path(cfg.workspace_dir) == expected
    assert manager.get_config("YZQ7X4")["workspace_dir"] == str(expected)


def test_resolve_workspace_dir_remaps_unwritable_scoped_root(
    manager: AgentManager, tmp_path: Path
) -> None:
    blocker = tmp_path / "not-a-dir"
    blocker.write_text("x", encoding="utf-8")
    manager._repos.agent_repo.create(
        agent_id="F46T8Y",
        user_id=None,
        name="stale-jail",
        config_json=json.dumps(
            {
                "workspace_dir": "/.octop/workspaces/F46T8Y",
                "backend": {
                    "type": "local_shell",
                    "virtual_mode": True,
                    "root_dir": str(blocker),
                },
            }
        ),
    )
    resolved = manager.resolve_workspace_dir("F46T8Y")
    assert resolved == manager.paths.ensure_agent_workspace("F46T8Y").resolve()
    cfg = manager.get_config("F46T8Y")
    assert cfg["workspace_dir"] == str(resolved)
    assert cfg["backend"]["root_dir"] == "/"


def test_resolve_workspace_dir_backfills_legacy_row(manager: AgentManager) -> None:
    manager._repos.agent_repo.create(
        agent_id="WSDIR2",
        user_id=None,
        name="legacy",
        config_json="{}",
    )
    resolved = manager.resolve_workspace_dir("WSDIR2")
    assert resolved == manager.paths.ensure_agent_workspace("WSDIR2").resolve()
    assert manager.get_config("WSDIR2")["workspace_dir"] == str(resolved)


@pytest.mark.asyncio
async def test_templated_agent_keeps_expert_soul_on_reload(
    manager: AgentManager, tmp_path: Path
) -> None:
    """Reload must not overwrite expert template SOUL.md with persona defaults."""
    from octop_harness import HarnessAgentManager

    from octop.infra.agents.experts.catalog import ExpertCatalog
    from octop.infra.agents.manager import AgentCreateSpec

    expected_soul = "# Expert soul\n"
    expert_dir = tmp_path / "demo"
    expert_dir.mkdir()
    (expert_dir / "SOUL.md").write_text(expected_soul, encoding="utf-8")
    (expert_dir / "manifest.json").write_text(
        json.dumps(
            {
                "id": "demo",
                "label": {"zh": "演示", "en": "Demo"},
                "description": {"zh": "", "en": ""},
                "prompt_files": ["SOUL.md"],
            }
        ),
        encoding="utf-8",
    )
    catalog = ExpertCatalog(tmp_path)
    catalog.refresh()
    assert catalog.get("demo") is not None

    manager._expert_catalog = catalog
    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    row = await manager.create(
        AgentCreateSpec(
            name="tpl-bot",
            template_name="demo",
            config=dict(_MEMORY_OFF),
        ),
    )
    await manager.ensure_expert_runtime(row.agent_id)
    agent = manager.get_agent(row.agent_id)
    soul_text = agent.workspace.read_text("SOUL.md") or ""
    assert expected_soul.strip() in soul_text.strip()

    await manager._reload_agent(row.agent_id)
    soul_after = manager.get_agent(row.agent_id).workspace.read_text("SOUL.md") or ""
    assert "Persona: Default" not in soul_after
    assert expected_soul.strip() in soul_after
    manager._harness_manager.close()


@pytest.mark.asyncio
async def test_seed_expert_template_writes_workspace_files(
    manager: AgentManager, tmp_path: Path
) -> None:
    from octop.infra.agents.experts.catalog import Expert, ExpertCatalog, ExpertSummary

    expert_dir = tmp_path / "demo"
    expert_dir.mkdir()
    (expert_dir / "SOUL.md").write_text("# Soul", encoding="utf-8")
    (expert_dir / "manifest.json").write_text(
        json.dumps(
            {
                "id": "demo",
                "label": {"zh": "演示", "en": "Demo"},
                "description": {"zh": "", "en": ""},
                "welcome_message": {"zh": "欢迎", "en": "Welcome"},
                "quick_prompts": [],
            }
        ),
        encoding="utf-8",
    )

    catalog = MagicMock(spec=ExpertCatalog)
    catalog.get = MagicMock(
        return_value=Expert(
            summary=ExpertSummary(
                id="demo",
                label_zh="演示",
                label_en="Demo",
                description_zh="",
                description_en="",
            ),
            files=["SOUL.md"],
            prompt_files=["SOUL.md"],
        ),
    )
    catalog.expert_dir = MagicMock(return_value=expert_dir)
    manager._expert_catalog = catalog

    manager._repos.agent_repo.create(agent_id="AGT1", user_id=None, name="demo-bot")
    agent_row = manager._repos.agent_repo.get("AGT1")
    assert agent_row is not None
    await manager._seed_expert_template(agent_row, "demo")

    ws = manager._paths.ensure_agent_workspace("AGT1")
    assert (ws / "SOUL.md").read_text(encoding="utf-8") == "# Soul"
    manifest = json.loads((ws / ".octop" / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["id"] == "demo"
    assert manifest["welcome_message"]["zh"] == "欢迎"


@pytest.mark.asyncio
async def test_persist_skills_disabled_does_not_schedule_reload(
    manager: AgentManager, monkeypatch: pytest.MonkeyPatch
) -> None:
    """skills_disabled is hot-synced; must not tear down the running agent."""
    from octop.infra.agents.manager import AgentCreateSpec

    fake_agent = MagicMock()
    fake_hm = MagicMock()
    fake_hm.get_agent.return_value = MagicMock(agent=fake_agent)
    fake_hm.acreate_agent = AsyncMock(return_value=MagicMock(agent=fake_agent))
    fake_hm.shared_factory = object()
    manager._harness_manager = fake_hm

    row = await manager.create(AgentCreateSpec(name="skills-hot"))
    scheduled: list[str] = []
    monkeypatch.setattr(manager, "_schedule_reload", lambda aid: scheduled.append(aid))

    await manager.persist_skills_disabled(row.agent_id, {"pdf", "docx"})

    cfg = manager.get_config(row.agent_id)
    assert cfg.get("skills_disabled") == ["docx", "pdf"]
    fake_agent.set_skills_disabled.assert_called_once_with({"pdf", "docx"})
    assert scheduled == []


@pytest.mark.asyncio
async def test_persist_tools_disabled_strips_critical_and_hot_syncs(
    manager: AgentManager, monkeypatch: pytest.MonkeyPatch
) -> None:
    """tools_disabled is hot-synced; critical names are dropped."""
    from octop.infra.agents.manager import AgentCreateSpec

    fake_agent = MagicMock()
    fake_hm = MagicMock()
    fake_hm.get_agent.return_value = MagicMock(agent=fake_agent)
    fake_hm.acreate_agent = AsyncMock(return_value=MagicMock(agent=fake_agent))
    fake_hm.shared_factory = object()
    manager._harness_manager = fake_hm

    row = await manager.create(AgentCreateSpec(name="tools-hot"))
    scheduled: list[str] = []
    monkeypatch.setattr(manager, "_schedule_reload", lambda aid: scheduled.append(aid))

    await manager.persist_tools_disabled(row.agent_id, {"web_fetch", "read_file", "execute"})

    cfg = manager.get_config(row.agent_id)
    assert cfg.get("tools_disabled") == ["execute", "web_fetch"]
    fake_agent.set_tools_disabled.assert_called_once_with({"execute", "web_fetch"})
    assert scheduled == []


@pytest.mark.asyncio
async def test_update_config_json_still_schedules_reload(
    manager: AgentManager, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.infra.agents.manager import AgentCreateSpec

    fake_agent = MagicMock()
    fake_hm = MagicMock()
    fake_hm.get_agent.return_value = MagicMock(agent=fake_agent)
    fake_hm.acreate_agent = AsyncMock(return_value=MagicMock(agent=fake_agent))
    fake_hm.shared_factory = object()
    manager._harness_manager = fake_hm

    row = await manager.create(AgentCreateSpec(name="cfg-reload"))
    scheduled: list[str] = []
    monkeypatch.setattr(manager, "_schedule_reload", lambda aid: scheduled.append(aid))

    await manager.update_config_json(row.agent_id, json.dumps({"foo": 1}))
    assert scheduled == [row.agent_id]


@pytest.mark.asyncio
async def test_update_config_json_cannot_change_system_files_path(
    manager: AgentManager, monkeypatch: pytest.MonkeyPatch
) -> None:
    """``system_files_path`` is an internal layout knob; user updates must not mutate it."""
    from octop.infra.agents.manager import AgentCreateSpec

    # Avoid starting harness runtime in this unit-test context.
    row = await manager.create(AgentCreateSpec(name="sysfiles-fixed"), defer_bootstrap=True)
    monkeypatch.setattr(manager, "_schedule_reload", lambda _aid: None)

    assert manager.get_config(row.agent_id).get("system_files_path") == ".octop"

    await manager.update_config_json(
        row.agent_id,
        json.dumps({"system_files_path": "", "foo": 1}),
    )

    assert manager.get_config(row.agent_id).get("system_files_path") == ".octop"


@pytest.mark.asyncio
async def test_update_config_json_cannot_move_the_workspace(
    manager: AgentManager, monkeypatch: pytest.MonkeyPatch
) -> None:
    """``workspace_dir`` is an internal layout knob too; a partial update must not move it.

    Rewriting it silently relocates the agent's workspace: a scoped or container agent then
    resolves to the classic layout and loses sight of its skills, sessions and generated files.
    """
    from octop.infra.agents.manager import AgentCreateSpec

    row = await manager.create(AgentCreateSpec(name="wsdir-fixed"), defer_bootstrap=True)
    monkeypatch.setattr(manager, "_schedule_reload", lambda _aid: None)
    scoped = str(manager.paths.root / "sandbox-root" / "ws" / row.agent_id)
    # An agent created against a scoped/container root stores that workspace in its config.
    manager._repos.agent_repo.update_config(  # noqa: SLF001
        agent_id=row.agent_id,
        config_json=json.dumps({**manager.get_config(row.agent_id), "workspace_dir": scoped}),
    )
    assert manager.get_config(row.agent_id).get("workspace_dir") == scoped

    # A third-party PATCH that only carries the fields it manages.
    await manager.update_config_json(row.agent_id, json.dumps({"foo": 1}))

    assert manager.get_config(row.agent_id).get("workspace_dir") == scoped
    assert manager.resolve_workspace_dir(row.agent_id) == Path(scoped)


@pytest.mark.asyncio
async def test_update_config_json_keeps_host_root_workspace(
    manager: AgentManager, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A chosen host-root workspace stays put after create, even if a patch names another path."""
    from octop.infra.agents.manager import AgentCreateSpec

    monkeypatch.setattr(manager, "_schedule_reload", lambda _aid: None)
    row = await manager.create(
        AgentCreateSpec(
            name="wsdir-fixed-host",
            config={
                **_MEMORY_OFF,
                "backend": {"type": "local_shell", "root_dir": "/", "virtual_mode": True},
            },
        ),
        defer_bootstrap=True,
    )
    stored = manager.get_config(row.agent_id).get("workspace_dir")
    await manager.update_config_json(
        row.agent_id,
        json.dumps(
            {**manager.get_config(row.agent_id), "workspace_dir": str(tmp_path / "elsewhere")}
        ),
    )
    assert manager.get_config(row.agent_id).get("workspace_dir") == stored


@pytest.mark.asyncio
async def test_update_config_json_keeps_scoped_workspace(
    manager: AgentManager, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A scoped root keeps its workspace even if the patch names another directory."""
    from octop.infra.agents.manager import AgentCreateSpec

    monkeypatch.setattr(manager, "_schedule_reload", lambda _aid: None)
    jail = tmp_path / "jail"
    jail.mkdir()
    row = await manager.create(
        AgentCreateSpec(
            name="wsdir-scoped",
            config={
                **_MEMORY_OFF,
                "backend": {
                    "type": "filesystem",
                    "root_dir": str(jail),
                    "virtual_mode": True,
                },
            },
        ),
        defer_bootstrap=True,
    )
    stored = manager.get_config(row.agent_id).get("workspace_dir")
    await manager.update_config_json(
        row.agent_id,
        json.dumps(
            {
                **manager.get_config(row.agent_id),
                "workspace_dir": str(tmp_path / "elsewhere"),
            }
        ),
    )
    assert manager.get_config(row.agent_id).get("workspace_dir") == stored


@pytest.mark.asyncio
async def test_internal_persist_can_still_set_the_workspace(manager: AgentManager) -> None:
    """The internal writer must keep writing ``workspace_dir`` (no over-pinning)."""
    from octop.infra.agents.manager import AgentCreateSpec

    row = await manager.create(AgentCreateSpec(name="wsdir-internal"), defer_bootstrap=True)
    other = str(manager.paths.root / "other-ws" / row.agent_id)
    cfg = manager.get_config(row.agent_id)
    cfg["workspace_dir"] = other
    manager.persist_harness_config(row.agent_id, cfg)

    assert manager.get_config(row.agent_id).get("workspace_dir") == other


@pytest.mark.asyncio
async def test_reload_agent_does_not_block_event_loop(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Harness create/remove must run off the event loop (MCP init blocks the loop)."""
    import asyncio
    import time
    from unittest.mock import MagicMock

    from octop.infra.agents.manager import AgentCreateSpec, AgentManager

    paths = PathLayout(tmp_path / ".octop")
    paths.ensure_root()
    db = SqlitePool(paths.db)
    run_migrations(db)
    services = build_shared_services(db=db, paths=paths, config=OctopConfig())
    registry = AgentManager(repos=services.repos, paths=services.paths)

    fake_hm = MagicMock()
    fake_entry = MagicMock()
    fake_entry.agent = MagicMock()
    fake_hm.shared_factory = object()
    fake_hm.acreate_agent = AsyncMock(return_value=fake_entry)

    rebuild_started = asyncio.Event()
    rebuild_finished = asyncio.Event()
    post_start_finished = asyncio.Event()

    async def slow_rebuild(*_args: object, **_kwargs: object) -> MagicMock:
        rebuild_started.set()
        await asyncio.to_thread(time.sleep, 0.15)
        rebuild_finished.set()
        return fake_entry

    async def fake_post_start(*_args: object, **_kwargs: object) -> None:
        post_start_finished.set()

    fake_hm.arebuild_agent = AsyncMock(side_effect=slow_rebuild)
    fake_hm.aremove_agent = AsyncMock()
    registry._harness_manager = fake_hm
    monkeypatch.setattr(registry, "_post_start_agent", fake_post_start)

    row = await registry.create(AgentCreateSpec(name="block-test"))
    post_start_finished.clear()

    tick = asyncio.Event()

    async def ticker() -> None:
        await rebuild_started.wait()
        tick.set()

    ticker_task = asyncio.create_task(ticker())
    await registry.update(row.agent_id, name="block-test-v2")
    # Reload still builds harness config on the loop before the off-thread
    # rebuild. Windows CI can spend several seconds there; the assertion below
    # is what proves the rebuild itself yielded.
    await asyncio.wait_for(tick.wait(), timeout=15.0)
    assert not rebuild_finished.is_set()
    await asyncio.wait_for(post_start_finished.wait(), timeout=1.0)
    await ticker_task


def test_build_mcp_configs_registers_gateway_without_transport(manager: AgentManager) -> None:
    """Gateway connectors register a name-only placeholder; tools inject in-process."""
    from octop.infra.connectors.builder import _harness_supports_mcp_meta_key, mcp_server_name
    from octop.infra.connectors.crypto import encrypt_credentials
    from octop.infra.utils.ulid import new_ulid

    with manager._repos.db.transaction() as conn:
        conn.execute(
            "INSERT INTO users(username, password_hash, role, created_at) VALUES (?, ?, ?, 0)",
            ("gw", "h", "user"),
        )
        uid = conn.execute("SELECT id FROM users WHERE username = 'gw'").fetchone()["id"]
    agent_id = manager._repos.agent_repo.create(agent_id="GWAGENT", user_id=uid, name="gw-agent")
    iid = new_ulid()
    mcp_name = mcp_server_name("tencent-ima", iid)
    manager._repos.connector_repo.create(
        instance_id=iid,
        user_id=uid,
        kind="tencent-ima",
        display_name="IMA",
        mcp_server_name=mcp_name,
    )
    creds = encrypt_credentials(
        manager._repos.secret_repo,
        {"api_key": "k", "client_id": "c", "internal_token": "tok"},
    )
    manager._repos.connector_repo.upsert_credentials(instance_id=iid, blob=creds, expires_at=None)

    configs = manager._build_harness_config(manager.get_row(agent_id) or _row()).mcp_server_configs
    assert mcp_name in configs
    assert "transport" not in configs[mcp_name]
    if _harness_supports_mcp_meta_key("display_name"):
        assert configs[mcp_name].get("display_name") == "IMA"
        assert "腾讯 IMA" in str(configs[mcp_name].get("server_description") or "")
    else:
        assert configs[mcp_name] == {}


def test_build_mcp_configs_shared_agent_uses_connector_user_override(manager: AgentManager) -> None:
    """Shared agents (user_id=NULL) need connector_user_override to resolve connectors."""
    from octop.infra.connectors.builder import mcp_server_name
    from octop.infra.connectors.crypto import encrypt_credentials
    from octop.infra.utils.ulid import new_ulid

    with manager._repos.db.transaction() as conn:
        conn.execute(
            "INSERT INTO users(username, password_hash, role, created_at) VALUES (?, ?, ?, 0)",
            ("shared-gw", "h", "user"),
        )
        uid = conn.execute("SELECT id FROM users WHERE username = 'shared-gw'").fetchone()["id"]
    agent_id = manager._repos.agent_repo.create(agent_id="SHAREDAG", user_id=None, name="shared")
    assert (
        manager._build_harness_config(manager.get_row(agent_id) or _row()).mcp_server_configs == {}
    )

    iid = new_ulid()
    mcp_name = mcp_server_name("tencent-ima", iid)
    manager._repos.connector_repo.create(
        instance_id=iid,
        user_id=uid,
        kind="tencent-ima",
        display_name="IMA",
        mcp_server_name=mcp_name,
    )
    creds = encrypt_credentials(
        manager._repos.secret_repo,
        {"api_key": "k", "client_id": "c", "internal_token": "tok"},
    )
    manager._repos.connector_repo.upsert_credentials(instance_id=iid, blob=creds, expires_at=None)

    manager._connector_user_override[agent_id] = uid
    try:
        configs = manager._build_harness_config(
            manager.get_row(agent_id) or _row()
        ).mcp_server_configs
    finally:
        manager._connector_user_override.pop(agent_id, None)
    assert mcp_name in configs


def test_mcp_tool_filter_uses_server_prefix(manager: AgentManager) -> None:
    """Harness exposes MCP tools as {mcp_server_name}_{tool}; chat filters by prefix."""
    from octop_harness.mcp import filter_tools_for_mcp_servers, mcp_tool_names

    mcp_name = "tencent-ima__01INST"
    tools = [{"name": f"{mcp_name}_list_notes"}, {"name": f"{mcp_name}_search_notes"}]
    tool_set = mcp_tool_names(tools)
    filtered = filter_tools_for_mcp_servers(
        tools,
        mcp_tool_names=tool_set,
        server_names=frozenset({mcp_name}),
        active_servers=[mcp_name],
    )
    assert len(filtered) == 2


def _seed_user(manager: AgentManager, username: str) -> int:
    with manager._repos.db.transaction() as conn:
        conn.execute(
            "INSERT INTO users(username, password_hash, role, created_at) VALUES (?, ?, ?, 0)",
            (username, "h", "user"),
        )
        row = conn.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()
    assert row is not None
    return int(row["id"])


@pytest.mark.asyncio
async def test_prepare_chat_mcp_loads_shared_server_as_owner(
    manager: AgentManager,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A viewer's catalog name loads the owner's tools under the harness short name."""
    owner_id = _seed_user(manager, "mcp-owner")
    viewer_id = _seed_user(manager, "mcp-viewer")
    manager._connector_svc.put_custom_servers(
        owner_id,
        {
            "doris": {
                "transport": "streamable_http",
                "url": "https://doris.example.com/mcp",
                "shared": True,
            }
        },
    )
    manager._connector_svc.put_custom_servers(
        viewer_id,
        {
            "doris": {
                "transport": "streamable_http",
                "url": "https://viewer.example.com/mcp",
            }
        },
    )
    shared_name = next(iter(manager._connector_svc.shared_custom_harness_aliases(owner_id)))
    agent_id = manager._repos.agent_repo.create(
        agent_id="SHAREDMCP",
        user_id=owner_id,
        name="shared",
        mcp_servers='["doris"]',
    )
    agent = MagicMock()
    agent._mcp_tools = []
    agent._mcp_tool_name_set = frozenset()
    agent.config.mcp_server_configs = {"doris": {}}
    loaded: list[tuple[int, str]] = []

    def _tool_names() -> frozenset[str]:
        return frozenset(
            str(getattr(tool, "name", ""))
            for tool in agent._mcp_tools
            if getattr(tool, "name", None)
        )

    def _append(tools: list[Any]) -> None:
        agent._mcp_tools = list(tools) + list(agent._mcp_tools)
        agent._mcp_tool_name_set = _tool_names()

    def _replace(tools: list[Any]) -> None:
        agent._mcp_tools = list(tools)
        agent._mcp_tool_name_set = _tool_names()

    agent.append_mcp_tools = MagicMock(side_effect=_append)
    agent.replace_mcp_tools = MagicMock(side_effect=_replace)

    async def fake_load(user_id: int, server_name: str, _spec: dict[str, Any]) -> list[Any]:
        loaded.append((user_id, server_name))
        tool = MagicMock()
        tool.name = f"{server_name}_ping_{user_id}"
        return [tool]

    monkeypatch.setattr(manager, "get_agent", lambda _agent_id: agent)
    monkeypatch.setattr(manager, "_get_or_load_mcp_tools", fake_load)

    missing = await manager.prepare_chat_mcp(
        agent_id,
        [shared_name],
        connector_user_id=viewer_id,
    )
    assert missing == []
    assert loaded == [(owner_id, "doris")]
    agent.append_mcp_tools.assert_called_once()
    agent.replace_mcp_tools.assert_not_called()

    # The owner's tools stay on the running expert. The viewer's own server
    # must replace that slot instead of looking "already loaded".
    missing_own = await manager.prepare_chat_mcp(
        agent_id,
        ["doris"],
        connector_user_id=viewer_id,
    )
    assert missing_own == []
    assert loaded == [(owner_id, "doris"), (viewer_id, "doris")]
    assert agent._mcp_tool_name_set == {f"doris_ping_{viewer_id}"}
    agent.replace_mcp_tools.assert_called_once()


@pytest.mark.asyncio
async def test_prepare_chat_mcp_reports_failure_in_caller_name(
    manager: AgentManager,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    owner_id = _seed_user(manager, "mcp-owner-2")
    viewer_id = _seed_user(manager, "mcp-viewer-2")
    manager._connector_svc.put_custom_servers(
        owner_id,
        {
            "doris": {
                "transport": "streamable_http",
                "url": "https://doris.example.com/mcp",
                "shared": True,
            }
        },
    )
    shared_name = next(iter(manager._connector_svc.shared_custom_harness_aliases(owner_id)))
    agent_id = manager._repos.agent_repo.create(
        agent_id="SHAREFAIL",
        user_id=owner_id,
        name="shared",
    )
    agent = MagicMock()
    agent._mcp_tool_name_set = frozenset()
    agent.config.mcp_server_configs = {}

    async def fake_load(_user_id: int, _server_name: str, _spec: dict[str, Any]) -> list[Any]:
        raise RuntimeError("mcp down")

    monkeypatch.setattr(manager, "get_agent", lambda _agent_id: agent)
    monkeypatch.setattr(manager, "_get_or_load_mcp_tools", fake_load)
    monkeypatch.setattr(manager, "reload_connectors", AsyncMock())

    missing = await manager.prepare_chat_mcp(
        agent_id,
        [shared_name, "notes"],
        connector_user_id=viewer_id,
    )
    assert shared_name in missing
    assert "doris" not in missing
    assert "notes" in missing


async def test_prepare_chat_mcp_stops_at_a_connector_that_lost_authorization(
    manager: AgentManager,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user_id = _seed_user(manager, "mcp-reauth")
    svc = manager._connector_svc
    svc.put_custom_servers(
        user_id,
        {"wiki": {"transport": "streamable_http", "url": "https://wiki.example.com/mcp"}},
    )
    servers = dict(svc.get_custom_servers(user_id))
    servers["wiki"] = {**servers["wiki"], "oauth": {"required": True, "expired": True}}
    svc._save_custom_servers(user_id, servers)
    agent_id = manager._repos.agent_repo.create(agent_id="REAUTH", user_id=user_id, name="a")
    agent = MagicMock()
    # The tools are still cached on the agent from before the token lapsed.
    agent._mcp_tool_name_set = frozenset({"wiki_search"})
    agent._mcp_attached_user = {"wiki": user_id}
    agent.config.mcp_server_configs = {}
    load = AsyncMock()
    monkeypatch.setattr(manager, "get_agent", lambda _agent_id: agent)
    monkeypatch.setattr(manager, "_get_or_load_mcp_tools", load)

    missing = await manager.prepare_chat_mcp(agent_id, ["wiki"], connector_user_id=user_id)

    assert missing == ["wiki"]
    load.assert_not_awaited()
    blocked = await manager.connector_auth_blocked(user_id, missing)
    assert [(b["server"], b["auth_status"]) for b in blocked] == [("wiki", "expired")]


def test_prepare_stream_request_maps_max_iters_to_recursion_limit(
    manager: AgentManager,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    agent_id = "01AGENT"
    monkeypatch.setattr(
        manager,
        "get_config",
        lambda _agent_id: {"max_iters": 17},
    )
    req = manager._prepare_stream_request(agent_id, {"messages": "hi"})
    assert req["recursion_limit"] == 17


def test_prepare_stream_request_maps_model_settings_and_max_input_tokens(
    manager: AgentManager,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    agent_id = "01AGENT"
    monkeypatch.setattr(
        manager,
        "get_config",
        lambda _agent_id: {
            "temperature": 0.2,
            "top_p": 0.95,
            "max_tokens": 2048,
            "max_input_length": 32000,
        },
    )
    req = manager._prepare_stream_request(agent_id, {"messages": "hi"})
    assert req["configurable"]["model_settings"] == {
        "temperature": 0.2,
        "top_p": 0.95,
        "max_tokens": 2048,
    }
    assert req["configurable"]["max_input_tokens"] == 32000


def test_peer_manifest_metadata_missing_file(manager: AgentManager) -> None:
    manager._repos.agent_repo.create(agent_id="AGT1", user_id=None, name="demo")
    assert manager._peer_manifest_metadata("AGT1", None) == {}


def test_peer_manifest_metadata_bad_json(manager: AgentManager) -> None:
    manager._repos.agent_repo.create(agent_id="AGT1", user_id=None, name="demo")
    ws = manager._paths.ensure_agent_workspace("AGT1")
    (ws / ".octop").mkdir(parents=True, exist_ok=True)
    (ws / ".octop" / "manifest.json").write_text("{", encoding="utf-8")
    assert manager._peer_manifest_metadata("AGT1", "row") == {}


def test_peer_manifest_metadata_reads_cards(manager: AgentManager) -> None:
    manager._repos.agent_repo.create(
        agent_id="AGT1", user_id=None, name="demo", description="from-db"
    )
    ws = manager._paths.ensure_agent_workspace("AGT1")
    (ws / ".octop").mkdir(parents=True, exist_ok=True)
    (ws / ".octop" / "manifest.json").write_text(
        json.dumps(
            {
                "description": {"zh": "manifest-only", "en": "manifest-only"},
                "quick_prompts": [
                    {
                        "title": {"zh": "画图", "en": "Plot"},
                        "description": {"zh": "说明", "en": "Hint"},
                        "prompt": {"zh": "机密", "en": "secret"},
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    extra = manager._peer_manifest_metadata("AGT1", "from-db")
    assert extra["quick_prompts"][0]["title"]["zh"] == "画图"
    assert "description" not in extra


def test_refresh_peer_entry_picks_up_manifest_edits(manager: AgentManager) -> None:
    manager._repos.agent_repo.create(
        agent_id="AGT1", user_id=None, name="demo", description="from-db"
    )
    ws = manager._paths.ensure_agent_workspace("AGT1")
    (ws / ".octop").mkdir(parents=True, exist_ok=True)
    (ws / ".octop" / "manifest.json").write_text(
        json.dumps(
            {
                "quick_prompts": [
                    {
                        "title": {"zh": "新卡", "en": "New"},
                        "description": {"zh": "说明", "en": "Hint"},
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    entry = MagicMock()
    entry.agent_id = "AGT1"
    entry.metadata = {
        "description": "stale",
        "quick_prompts": [{"title": "old"}],
    }
    manager._refresh_peer_entry(entry)
    assert entry.metadata["description"] == "from-db"
    assert entry.metadata["display_name"] == "demo"
    assert entry.metadata["quick_prompts"][0]["title"]["zh"] == "新卡"


def test_refresh_peer_entry_clears_empty_cards(manager: AgentManager) -> None:
    manager._repos.agent_repo.create(agent_id="AGT1", user_id=None, name="demo")
    ws = manager._paths.ensure_agent_workspace("AGT1")
    (ws / ".octop").mkdir(parents=True, exist_ok=True)
    (ws / ".octop" / "manifest.json").write_text(
        json.dumps({"quick_prompts": []}),
        encoding="utf-8",
    )
    entry = MagicMock()
    entry.agent_id = "AGT1"
    entry.metadata = {"quick_prompts": [{"title": "old"}]}
    manager._refresh_peer_entry(entry)
    assert "quick_prompts" not in entry.metadata


async def test_stream_and_resume_hitl_serialize_per_thread(
    manager: AgentManager,
) -> None:
    """A turn and a HITL resume on one thread must not overlap inside harness.

    Dashboard turns are serialized per thread by the channel debounce lock, but
    ``POST /chat/hitl/resume`` drives the same checkpoint without it — so a
    resume must still exclude an in-flight turn on the same thread.
    """
    peak = 0
    inside = 0
    entered = asyncio.Event()
    release = asyncio.Event()

    async def _stream(agent_id: str, request: dict[str, Any], **_kw: Any) -> AsyncIterator[Any]:
        nonlocal peak, inside
        inside += 1
        peak = max(peak, inside)
        entered.set()
        await release.wait()
        inside -= 1
        yield {"type": "token", "content": "ok"}

    async def _resume(
        agent_id: str, thread_id: str, decisions: list[Any], **_kw: Any
    ) -> AsyncIterator[Any]:
        nonlocal peak, inside
        inside += 1
        peak = max(peak, inside)
        await release.wait()
        inside -= 1
        yield {"type": "token", "content": "resumed"}

    manager._harness_manager = SimpleNamespace(stream=_stream, resume_hitl=_resume)

    turn = asyncio.create_task(_collect_async(manager.stream("01AGENT", {"thread_id": "thr-1"})))
    await entered.wait()
    resume = asyncio.create_task(
        _collect_async(manager.resume_hitl("01AGENT", "thr-1", [{"type": "approve"}]))
    )
    await asyncio.sleep(0.05)
    release.set()
    await turn
    await resume
    assert peak == 1


def test_memory_extract_settings_preserves_zero_retries() -> None:
    memory = {"extract_thinking": "off", "extract_max_retries": 0, "extract_retry_backoff_s": 0}
    supported = frozenset(
        {"memory_aux_thinking", "memory_aux_max_retries", "memory_aux_retry_backoff_s"}
    )
    assert _memory_extract_settings({"memory": memory}, supported_fields=supported) == {
        "memory_aux_thinking": "off",
        "memory_aux_max_retries": 0,
        "memory_aux_retry_backoff_s": 0,
    }
    assert _memory_extract_settings({"memory": memory}, supported_fields=frozenset()) == {}


@pytest.mark.asyncio
@pytest.mark.parametrize("legacy_runtime", [False, True])
async def test_restore_respects_runtime_capability_and_expert_scope(
    manager, monkeypatch, legacy_runtime
):
    import sqlite3
    from contextlib import closing

    from langgraph.checkpoint.base import empty_checkpoint
    from octop_harness import HarnessAgentManager
    from octop_harness.middleware.memory import MemoryMiddleware

    from octop.infra.agents.manager import AgentCreateSpec
    from octop.infra.agents.memory.sqlite_restore import restore_sqlite

    monkeypatch.setattr(MemoryMiddleware, "_arm_maintenance", lambda *a, **k: None)
    if legacy_runtime:
        monkeypatch.setattr(MemoryMiddleware, "pause_background", None, raising=False)
    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(), log_dir=str(manager.paths.logs_dir)
    )
    rows = []
    try:
        for name in ("restore-one", "restore-other"):
            rows.append(await manager.create(AgentCreateSpec(name=name)))
        first, other = [manager.get_agent(row.agent_id) for row in rows]
        old_memory = first._memory_runtime.memory
        assert old_memory is not None
        old_memory.put(
            {"configurable": {"thread_id": "one", "checkpoint_ns": ""}}, empty_checkpoint(), {}, {}
        )
        path = Path(old_memory.backend._db_path)
        backup = path.with_name(path.name + ".before-slim." + "a" * 32 + ".bak")
        with closing(sqlite3.connect(path)) as source, closing(sqlite3.connect(backup)) as target:
            source.backup(target)
        old_memory.put(
            {"configurable": {"thread_id": "two", "checkpoint_ns": ""}}, empty_checkpoint(), {}, {}
        )
        assert manager.try_begin_history_backfill(rows[0].agent_id)
        if not callable(getattr(MemoryMiddleware, "pause_background", None)):
            operation = MagicMock()
            with pytest.raises(ValueError, match="does not support"):
                await manager.restore_memory_store(
                    rows[0].agent_id, old_memory, operation, locale="en"
                )
            operation.assert_not_called()
            assert manager.get_agent(rows[0].agent_id) is first
            assert first._memory_runtime.memory is old_memory
            assert manager.get_agent(rows[1].agent_id) is other
            with closing(sqlite3.connect(path)) as conn:
                assert conn.execute("SELECT count(*) FROM checkpoints").fetchone()[0] == 2
            manager.end_history_backfill(rows[0].agent_id)
            return
        result = await manager.restore_memory_store(
            rows[0].agent_id,
            old_memory,
            lambda: restore_sqlite(
                path, old_memory.backend._ns, backup.name, locale="en", progress=lambda _: None
            ),
            locale="en",
        )
        manager.end_history_backfill(rows[0].agent_id)
        new_agent = manager.get_agent(rows[0].agent_id)
        assert new_agent is not first
        assert new_agent._memory_runtime.memory is not old_memory
        assert manager.get_agent(rows[1].agent_id) is other
        with closing(sqlite3.connect(path)) as conn:
            assert conn.execute("SELECT count(*) FROM checkpoints").fetchone()[0] == 1
        assert Path(result["backup_path"]).exists()
    finally:
        for row in rows:
            await manager.stop(row.agent_id)


@pytest.mark.asyncio
async def test_schedule_workspace_archive_coalesces_overlapping_calls() -> None:
    import threading as _threading

    mgr = AgentManager.__new__(AgentManager)
    mgr._archive_tasks = {}
    mgr._archive_dirty = set()

    started = _threading.Event()
    release = _threading.Event()
    calls = 0

    def archive() -> int:
        nonlocal calls
        calls += 1
        if calls == 1:
            started.set()
            assert release.wait(timeout=5)
        return calls

    backend = SimpleNamespace(archives_workspace=True, archive_workspace=archive)
    mgr._harness_manager = SimpleNamespace(
        get_agent=lambda _aid: SimpleNamespace(agent=SimpleNamespace(backend=backend))
    )

    mgr.schedule_workspace_archive("cube-agent")
    await asyncio.to_thread(started.wait, 5)
    # Triggering again while in flight marks dirty and schedules one follow-up pass.
    mgr.schedule_workspace_archive("cube-agent")
    mgr.schedule_workspace_archive("cube-agent")
    assert "cube-agent" in mgr._archive_dirty

    task = mgr._archive_tasks["cube-agent"]
    release.set()
    await task

    assert calls == 2
    assert "cube-agent" not in mgr._archive_tasks
    assert "cube-agent" not in mgr._archive_dirty


def test_workspace_archiver_unwraps_composite_default() -> None:
    mgr = AgentManager.__new__(AgentManager)
    inner = SimpleNamespace(archives_workspace=True, archive_workspace=lambda: 3)
    composite = SimpleNamespace(default=inner)
    mgr._harness_manager = SimpleNamespace(
        get_agent=lambda _aid: SimpleNamespace(agent=SimpleNamespace(backend=composite))
    )
    archiver = mgr._workspace_archiver("cube-agent")
    assert archiver is not None
    assert archiver() == 3


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("scope", "destroyed"), [("agent", True), ("user", False), ("fixed", True)]
)
@pytest.mark.parametrize("composite", [False, True])
async def test_delete_destroys_named_cube_sandbox_only_for_agent_scope(
    manager: AgentManager, monkeypatch: Any, scope: str, destroyed: bool, composite: bool
) -> None:
    """A ``named`` ref is expanded first; shared (user) sandboxes outlive the expert."""
    backup = {"type": "s3", "bucket": "test-archive"}
    monkeypatch.setenv("OCTOP_CUBE_WORKSPACE_BACKUP", json.dumps(backup))
    monkeypatch.setenv("OCTOP_CUBE_WORKSPACE_BACKUP_PATH", "/workspace")
    monkeypatch.setenv("OCTOP_CUBE_WORKSPACE_BACKUP_PREFIX", "test")

    user_id = manager._repos.user_repo.create(username="alice", password_hash="x", role="admin")
    manager._repos.storage_backend_repo.create(
        name="cube-main",
        kind="cubesandbox",
        bucket="tpl",
        config_json=json.dumps({"sandbox_scope": scope}),
    )
    agent_id = "AGT_CUBE_DEL"
    named = {"type": "named", "name": "cube-main"}
    backend = (
        {"type": "composite", "default": {"type": "filesystem"}, "routes": {"/cube": named}}
        if composite
        else named
    )
    manager._repos.agent_repo.create(
        agent_id=agent_id,
        user_id=user_id,
        name="cube-del",
        config_json=json.dumps({"backend": backend}),
    )
    created: list[dict[str, Any]] = []

    class _FakeSandbox:
        def __init__(self, **kwargs: Any) -> None:
            created.append(kwargs)

        def destroy(self) -> None:
            created[-1]["destroyed"] = True

        def close(self) -> None:
            pass

    monkeypatch.setattr("octop_harness.backends.cube_sandbox.CubeSandbox", _FakeSandbox)
    harness_manager = MagicMock()
    harness_manager.aremove_agent = AsyncMock()
    manager._harness_manager = harness_manager

    await manager.delete(agent_id)

    assert bool(created and created[0].get("destroyed")) is destroyed
    if destroyed:
        assert created[0]["octop_agent"] == agent_id
        assert created[0]["octop_scope"] == "agent"
        assert created[0]["reuse_only"] is True
        assert "workspace_backup" not in created[0]
        assert "workspace_backup_path" not in created[0]
        assert "workspace_backup_prefix" not in created[0]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("lifecycle", "scope", "destroyed"),
    [
        ("ephemeral", "agent", False),
        ("persistent", "agent", True),
        ("persistent", "user", False),
    ],
)
async def test_delete_destroys_named_e2b_compat_sandbox_only_for_persistent_agent_scope(
    manager: AgentManager,
    monkeypatch: Any,
    lifecycle: str,
    scope: str,
    destroyed: bool,
) -> None:
    """Only persistent agent-scoped e2b_compat sandboxes are destroyed on expert delete."""
    from octop_harness.backends import e2b_compat_sandbox

    user_id = manager._repos.user_repo.create(username="bob", password_hash="x", role="admin")
    manager._repos.storage_backend_repo.create(
        name="e2b-custom",
        kind="e2b_compat",
        endpoint="https://api.example.com",
        secret_key="e2b-key",
        bucket="tpl-custom",
        config_json=json.dumps({"lifecycle": lifecycle, "sandbox_scope": scope}),
    )
    agent_id = "AGT_E2B_DEL"
    manager._repos.agent_repo.create(
        agent_id=agent_id,
        user_id=user_id,
        name="e2b-del",
        config_json=json.dumps({"backend": {"type": "named", "name": "e2b-custom"}}),
    )
    created: list[dict[str, Any]] = []

    class _FakeSandbox:
        def __init__(self, **kwargs: Any) -> None:
            created.append(kwargs)

        def destroy(self) -> None:
            created[-1]["destroyed"] = True

        def close(self) -> None:
            pass

    monkeypatch.setattr(e2b_compat_sandbox, "E2BCompatSandbox", _FakeSandbox)
    harness_manager = MagicMock()
    harness_manager.aremove_agent = AsyncMock()
    manager._harness_manager = harness_manager

    await manager.delete(agent_id)

    assert bool(created and created[0].get("destroyed")) is destroyed
    if destroyed:
        assert "api_url" not in created[0]
        assert "api_key" not in created[0]
        assert created[0]["octop_agent"] == agent_id
        assert created[0]["octop_scope"] == "agent"
        assert created[0]["octop_backend"] == "e2b-custom"
        assert created[0]["reuse_only"] is True


@pytest.mark.asyncio
async def test_delete_destroys_only_agent_scoped_routes_in_composite_e2b_compat(
    manager: AgentManager,
    monkeypatch: Any,
) -> None:
    """Composite backends destroy every agent-scoped persistent sandbox and keep user-scoped ones."""
    from octop_harness.backends import e2b_compat_sandbox

    user_id = manager._repos.user_repo.create(username="dana", password_hash="x", role="admin")
    manager._repos.storage_backend_repo.create(
        name="e2b-agent-route",
        kind="e2b_compat",
        bucket="tpl-agent",
        config_json=json.dumps({"lifecycle": "persistent", "sandbox_scope": "agent"}),
    )
    manager._repos.storage_backend_repo.create(
        name="e2b-user-route",
        kind="e2b_compat",
        bucket="tpl-user",
        config_json=json.dumps({"lifecycle": "persistent", "sandbox_scope": "user"}),
    )
    agent_id = "AGT_E2B_COMP"
    manager._repos.agent_repo.create(
        agent_id=agent_id,
        user_id=user_id,
        name="e2b-comp",
        config_json=json.dumps(
            {
                "backend": {
                    "type": "composite",
                    "default": {"type": "filesystem", "virtual_mode": True},
                    "routes": {
                        "/agent-box": {"type": "named", "name": "e2b-agent-route"},
                        "/user-box": {"type": "named", "name": "e2b-user-route"},
                    },
                }
            }
        ),
    )
    created: list[dict[str, Any]] = []

    class _FakeSandbox:
        def __init__(self, **kwargs: Any) -> None:
            created.append(kwargs)

        def destroy(self) -> None:
            created[-1]["destroyed"] = True

        def close(self) -> None:
            pass

    monkeypatch.setattr(e2b_compat_sandbox, "E2BCompatSandbox", _FakeSandbox)
    harness_manager = MagicMock()
    harness_manager.aremove_agent = AsyncMock()
    manager._harness_manager = harness_manager

    await manager.delete(agent_id)

    assert len(created) == 1
    assert created[0]["octop_backend"] == "e2b-agent-route"
    assert created[0]["octop_scope"] == "agent"
    assert created[0]["octop_agent"] == agent_id
    assert created[0]["reuse_only"] is True
    assert created[0]["destroyed"] is True


def test_e2b_compat_spec_strips_connection_fields_and_binds_owner(manager: AgentManager) -> None:
    row = _row(agent_id="e2b-agent")
    spec = {
        "type": "e2b_compat",
        "template": "base",
        "lifecycle": "persistent",
        "octop_user": "another-user",
        "octop_agent": "another-agent",
        "api_url": "https://untrusted.example",
        "api_key": "untrusted",
        "domain": "untrusted.example",
        "headers": {"X-Untrusted": "1"},
        "lock_dsn": "postgresql://untrusted",
    }
    assert manager._prepare_e2b_compat_backend(spec, row) == {
        "type": "e2b_compat",
        "lifecycle": "persistent",
        "template": "base",
        "octop_scope": "agent",
        "octop_user": "1",
        "octop_agent": "e2b-agent",
    }
    ephemeral = {**spec, "lifecycle": "ephemeral"}
    assert manager._prepare_e2b_compat_backend(ephemeral, row) == {
        "type": "e2b_compat",
        "lifecycle": "ephemeral",
        "template": "base",
    }


def test_build_harness_config_reuses_e2b_compat_backend_instance(
    manager: AgentManager,
    monkeypatch: Any,
) -> None:
    """Starting an expert reuses ws.backend so e2b_compat does not spawn two sandboxes."""
    from deepagents.backends.protocol import LsResult, ReadResult, WriteResult
    from octop_harness.backends import e2b_compat_sandbox

    instantiated: list[dict[str, Any]] = []

    class _FakeLiveSandbox:
        sandbox_fs = True
        virtual_mode = True
        sandbox_workspace_dir = "/workspace"

        def __init__(self, **kwargs: Any) -> None:
            instantiated.append(kwargs)

        def read(self, *args: Any, **kwargs: Any) -> Any:
            return ReadResult(error="file_not_found")

        def write(self, *args: Any, **kwargs: Any) -> Any:
            return WriteResult(path=args[0] if args else "")

        def ls(self, *args: Any, **kwargs: Any) -> Any:
            return LsResult(entries=[])

        def edit(self, *args: Any, **kwargs: Any) -> Any:
            return None

        def glob(self, *args: Any, **kwargs: Any) -> Any:
            return None

        def grep(self, *args: Any, **kwargs: Any) -> Any:
            return None

    monkeypatch.setattr(e2b_compat_sandbox, "E2BCompatSandbox", _FakeLiveSandbox)
    user_id = manager._repos.user_repo.create(username="carol", password_hash="x", role="admin")
    manager._repos.storage_backend_repo.create(
        name="e2b-live",
        kind="e2b_compat",
        endpoint="https://api.example.com",
        secret_key="e2b-key",
        bucket="tpl",
        config_json=json.dumps({"lifecycle": "ephemeral"}),
    )
    manager._repos.agent_repo.create(
        agent_id="AGT_E2B_LIVE",
        user_id=user_id,
        name="e2b-live",
        config_json=json.dumps({"backend": {"type": "named", "name": "e2b-live"}}),
    )
    row = manager._repos.agent_repo.get("AGT_E2B_LIVE")
    assert row is not None

    cfg = manager._build_harness_config(row)
    assert len(instantiated) == 1
    assert isinstance(cfg.backend, _FakeLiveSandbox)


@pytest.mark.asyncio
async def test_authorized_backend_spec_and_start_enforce_allowed_backend_types(
    manager: AgentManager,
) -> None:
    from octop.infra.users.resource_policy import POLICY_ALLOWED_BACKEND_TYPES

    user_id = manager._repos.user_repo.create(username="restricted", password_hash="x", role="user")
    manager._repos.user_policy_repo.set(user_id, POLICY_ALLOWED_BACKEND_TYPES, "filesystem")

    manager._repos.agent_repo.create(
        agent_id="AGT_OMITTED",
        user_id=user_id,
        name="omitted",
        config_json="{}",
    )
    omitted_row = manager._repos.agent_repo.get("AGT_OMITTED")
    assert omitted_row is not None

    with pytest.raises(OctopError) as exc:
        manager._authorized_backend_spec_for_row(omitted_row)
    assert exc.value.code is ErrorCode.BACKEND_TYPE_NOT_ALLOWED
    assert exc.value.details["types"] == "local_shell"

    with pytest.raises(OctopError) as resolved_exc:
        manager.resolved_backend_spec("AGT_OMITTED")
    assert resolved_exc.value.code is ErrorCode.BACKEND_TYPE_NOT_ALLOWED

    # Pure resolution (used by delete/cleanup paths) still resolves the stored/fallback backend.
    cleanup_spec = manager._backend_spec_for_row(omitted_row)
    assert isinstance(cleanup_spec, dict)
    assert cleanup_spec["type"] == "local_shell"

    manager._repos.agent_repo.create(
        agent_id="AGT_SHELL",
        user_id=user_id,
        name="shell",
        config_json=json.dumps({"backend": {"type": "local_shell", "root_dir": "/"}}),
    )
    shell_row = manager._repos.agent_repo.get("AGT_SHELL")
    assert shell_row is not None
    with pytest.raises(OctopError) as shell_exc:
        manager._authorized_backend_spec_for_row(shell_row)
    assert shell_exc.value.code is ErrorCode.BACKEND_TYPE_NOT_ALLOWED

    with pytest.raises(OctopError) as start_exc:
        await manager.start("AGT_OMITTED")
    assert start_exc.value.code is ErrorCode.BACKEND_TYPE_NOT_ALLOWED
    updated = manager._repos.agent_repo.get("AGT_OMITTED")
    assert updated is not None
    assert updated.last_state == "failed"


def test_prepare_stream_request_stamps_observability_identity(manager: AgentManager) -> None:
    """Langfuse traces get readable username / expert_name / channel fields (#3654)."""
    user_id = manager._repos.user_repo.create(
        username="zhangsan",
        role="user",
        display_name="张三",
    )
    manager._repos.agent_repo.create(
        agent_id="AGT_OBS",
        user_id=user_id,
        name="AI助手-研发",
    )
    req = manager._prepare_stream_request(
        "AGT_OBS",
        {
            "messages": [{"role": "user", "content": "hi"}],
            "thread_id": "t-obs",
            "user": str(user_id),
            "source": "wecom/wwid-42",
            "agent_id": "AGT_OBS",
        },
    )
    metadata = req["metadata"]
    assert metadata["username"] == "zhangsan"
    assert metadata["user_display_name"] == "张三"
    assert metadata["expert_name"] == "AI助手-研发"
    assert metadata["channel"] == "wecom"


def test_prepare_stream_request_observability_fallbacks(manager: AgentManager) -> None:
    """Caller metadata wins; missing display name stays empty; unknown users stay empty."""
    user_id = manager._repos.user_repo.create(username="lisi", role="user")
    manager._repos.agent_repo.create(agent_id="AGT_OBS2", user_id=user_id, name="bot")
    req = manager._prepare_stream_request(
        "AGT_OBS2",
        {
            "messages": [{"role": "user", "content": "hi"}],
            "thread_id": "t-obs2",
            "user": str(user_id),
            "source": "dashboard",
        },
    )
    metadata = req["metadata"]
    assert metadata["username"] == "lisi"
    assert metadata["user_display_name"] == ""
    assert metadata["expert_name"] == "bot"
    assert metadata["channel"] == "dashboard"

    # Unknown user id -> empty identity fields, expert/channel still stamped.
    anon = manager._prepare_stream_request(
        "AGT_OBS2",
        {"messages": [], "thread_id": "t2", "user": "404", "source": "feishu/g-1"},
    )
    assert anon["metadata"]["username"] == ""
    assert anon["metadata"]["user_display_name"] == ""
    assert anon["metadata"]["expert_name"] == "bot"
    assert anon["metadata"]["channel"] == "feishu"

    # Source without a "/" (cron / channel_type only) -> channel is the whole source.
    flat = manager._prepare_stream_request(
        "AGT_OBS2",
        {"messages": [], "thread_id": "t3", "user": str(user_id), "source": "wecom"},
    )
    assert flat["metadata"]["channel"] == "wecom"


def test_prepare_stream_request_observability_skips_db_when_supplied(
    manager: AgentManager,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Present metadata fields skip their identity DB lookups entirely."""
    user_id = manager._repos.user_repo.create(username="zhangsan", role="user")
    manager._repos.agent_repo.create(agent_id="AGT_OBS3", user_id=user_id, name="bot")

    user_calls = {"count": 0}
    original_user_get = manager._repos.user_repo.get

    def counting_user_get(uid: int) -> Any:
        user_calls["count"] += 1
        return original_user_get(uid)

    row_calls = {"count": 0}
    original_row_get = manager.get_row

    def counting_row_get(agent_id: str) -> Any:
        row_calls["count"] += 1
        return original_row_get(agent_id)

    monkeypatch.setattr(manager._repos.user_repo, "get", counting_user_get)
    monkeypatch.setattr(manager, "get_row", counting_row_get)

    req = manager._prepare_stream_request(
        "AGT_OBS3",
        {
            "messages": [],
            "thread_id": "t-skip",
            "user": str(user_id),
            "source": "wecom/wwid-1",
            "agent_id": "AGT_OBS3",
            "metadata": {
                "username": "custom-user",
                "user_display_name": "Custom User",
                "expert_name": "custom-expert",
                "channel": "wecom",
            },
        },
    )
    assert req["metadata"]["username"] == "custom-user"
    assert req["metadata"]["expert_name"] == "custom-expert"
    assert user_calls["count"] == 0
    assert row_calls["count"] == 0

    # Without caller metadata, each missing identity field costs one lookup,
    # and repeated turns reuse the same derived values (no growth).
    derived = manager._prepare_stream_request(
        "AGT_OBS3",
        {
            "messages": [],
            "thread_id": "t-derive",
            "user": str(user_id),
            "source": "wecom/wwid-1",
            "agent_id": "AGT_OBS3",
        },
    )
    assert derived["metadata"]["username"] == "zhangsan"
    assert derived["metadata"]["expert_name"] == "bot"
    assert row_calls["count"] == 1
    assert user_calls["count"] == 1


class _FakeEphemeralRemoteSandbox:
    """In-memory BackendProtocol stand-in for ephemeral remote sandboxes."""

    sandbox_fs = True
    virtual_mode = True
    sandbox_workspace_dir = "/workspace"

    def __init__(self, **kwargs: Any) -> None:
        self.kwargs = kwargs
        self.files: dict[str, bytes] = {}
        self.dirs: set[str] = set()
        self.closed = False

    def mkdir_path(self, path: str) -> None:
        self.dirs.add(self._norm(path))

    @staticmethod
    def _norm(path: str) -> str:
        text = str(path).replace("\\", "/")
        return text if text.startswith("/") else f"/{text}"

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[Any]:
        from deepagents.backends.protocol import FileUploadResponse

        out: list[Any] = []
        for path, data in files:
            key = self._norm(path)
            self.files[key] = bytes(data)
            out.append(FileUploadResponse(path=key, error=None))
        return out

    def download_files(self, paths: list[str]) -> list[Any]:
        from deepagents.backends.protocol import FileDownloadResponse

        out: list[Any] = []
        for path in paths:
            key = self._norm(path)
            data = self.files.get(key)
            if data is None:
                out.append(FileDownloadResponse(path=key, content=None, error="file_not_found"))
            else:
                out.append(FileDownloadResponse(path=key, content=data, error=None))
        return out

    def read(self, path: str, *_args: Any, **_kwargs: Any) -> Any:
        from deepagents.backends.protocol import ReadResult

        key = self._norm(path)
        data = self.files.get(key)
        if data is None:
            return ReadResult(error="file_not_found")
        return ReadResult(file_data={"content": data.decode("utf-8")})

    def write(self, path: str, content: str) -> Any:
        from deepagents.backends.protocol import WriteResult

        key = self._norm(path)
        if key in self.files:
            return WriteResult(error="already_exists")
        self.files[key] = content.encode("utf-8")
        return WriteResult(path=key)

    def ls(self, path: str = "/") -> Any:
        from deepagents.backends.protocol import LsResult

        prefix = self._norm(path).rstrip("/")
        entries: list[dict[str, Any]] = []
        seen: set[str] = set()
        for key in sorted(self.files):
            if prefix and not key.startswith(f"{prefix}/"):
                continue
            rest = key[len(prefix) + 1 :] if prefix else key.lstrip("/")
            if not rest:
                continue
            head = rest.split("/", 1)[0]
            entry_path = f"{prefix}/{head}" if prefix else f"/{head}"
            if entry_path in seen:
                continue
            seen.add(entry_path)
            entries.append({"path": entry_path, "is_dir": "/" in rest})
        return LsResult(entries=entries)

    def edit(self, path: str, old_string: str, new_string: str, replace_all: bool = False) -> Any:
        from deepagents.backends.protocol import EditResult

        key = self._norm(path)
        data = self.files.get(key)
        if data is None:
            return EditResult(error="file_not_found")
        text = data.decode("utf-8")
        if old_string not in text:
            return EditResult(error="not_found")
        updated = (
            text.replace(old_string, new_string)
            if replace_all
            else text.replace(old_string, new_string, 1)
        )
        self.files[key] = updated.encode("utf-8")
        return EditResult(path=key, occurrences=1)

    def glob(self, *_args: Any, **_kwargs: Any) -> Any:
        return None

    def grep(self, *_args: Any, **_kwargs: Any) -> Any:
        return None

    def close(self) -> None:
        self.closed = True


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "backend_kind",
    ["opensandbox", "e2b_compat"],
)
async def test_team_create_seeds_live_ephemeral_remote_workspace(
    manager: AgentManager,
    monkeypatch: pytest.MonkeyPatch,
    backend_kind: str,
) -> None:
    """Post-start team re-seed must write into the live remote sandbox, not host fallback."""
    from octop_harness.backends import e2b_compat_sandbox, opensandbox_sandbox
    from octop_harness.manager import HarnessAgentManager

    from octop.infra.agents.manager import AgentCreateSpec
    from octop.infra.backend import opensandbox_deps

    created: list[_FakeEphemeralRemoteSandbox] = []

    def _make_sandbox(**kwargs: Any) -> _FakeEphemeralRemoteSandbox:
        box = _FakeEphemeralRemoteSandbox(**kwargs)
        created.append(box)
        return box

    monkeypatch.setattr(opensandbox_deps, "ensure_opensandbox_deps", lambda **_kw: "ok")
    monkeypatch.setattr(opensandbox_sandbox, "OpenSandbox", _make_sandbox)
    monkeypatch.setattr(e2b_compat_sandbox, "E2BCompatSandbox", _make_sandbox)

    backend_spec: dict[str, Any] = (
        {"type": "opensandbox", "image": "python:3.12-slim"}
        if backend_kind == "opensandbox"
        else {"type": "e2b_compat", "lifecycle": "ephemeral", "template": "base"}
    )

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    try:
        row = await manager.create(
            AgentCreateSpec(
                name=f"remote-team-{backend_kind}",
                kind="team",
                member_ids=["m1", "m2"],
                config={**_MEMORY_OFF, "backend": backend_spec},
            ),
        )
        assert len(created) == 1
        agent = manager.get_agent(row.agent_id)
        manifest_raw = agent.workspace.read_text(".octop/manifest.json")
        assert manifest_raw is not None
        manifest = json.loads(manifest_raw)
        assert manifest["kind"] == "team"
        assert manifest["members"] == ["m1", "m2"]
        assert agent.workspace.read_text("AGENTS.md") is not None
        assert agent.workspace.read_text("SOUL.md") is not None
    finally:
        manager._harness_manager.close()


@pytest.mark.asyncio
@pytest.mark.parametrize("defer_bootstrap", [False, True])
@pytest.mark.parametrize(
    "backend_kind",
    ["opensandbox", "e2b_compat"],
)
async def test_expert_create_seeds_live_ephemeral_remote_workspace_before_ready(
    manager: AgentManager,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    backend_kind: str,
    defer_bootstrap: bool,
) -> None:
    """Sync and deferred catalog expert create must seed live ephemeral remote before ready."""
    from octop_harness.backends import e2b_compat_sandbox, opensandbox_sandbox
    from octop_harness.manager import HarnessAgentManager

    from octop.infra.agents.experts.catalog import ExpertCatalog
    from octop.infra.agents.manager import AgentCreateSpec
    from octop.infra.backend import opensandbox_deps

    created: list[_FakeEphemeralRemoteSandbox] = []

    def _make_sandbox(**kwargs: Any) -> _FakeEphemeralRemoteSandbox:
        box = _FakeEphemeralRemoteSandbox(**kwargs)
        created.append(box)
        return box

    monkeypatch.setattr(opensandbox_deps, "ensure_opensandbox_deps", lambda **_kw: "ok")
    monkeypatch.setattr(opensandbox_sandbox, "OpenSandbox", _make_sandbox)
    monkeypatch.setattr(e2b_compat_sandbox, "E2BCompatSandbox", _make_sandbox)

    slug = f"demo-{backend_kind}-{'deferred' if defer_bootstrap else 'sync'}"
    expert_dir = tmp_path / slug
    expert_dir.mkdir()
    unique_soul = f"# Custom Ephemeral Expert ({slug})\nToken-O2-Seed-Verified"
    (expert_dir / "SOUL.md").write_text(unique_soul, encoding="utf-8", newline="\n")
    agents_dir = expert_dir / "agents"
    agents_dir.mkdir()
    (agents_dir / "helper.md").write_text(
        "---\nname: helper\ndescription: Custom ephemeral subagent\n---\nHelper prompt\n",
        encoding="utf-8",
        newline="\n",
    )
    (expert_dir / "manifest.json").write_text(
        json.dumps(
            {
                "id": slug,
                "label": {"zh": "演示", "en": "Demo"},
                "description": {"zh": "", "en": ""},
                "welcome_message": {"zh": "远端欢迎", "en": "Remote Welcome"},
                "prompt_files": ["SOUL.md"],
            }
        ),
        encoding="utf-8",
        newline="\n",
    )
    catalog = ExpertCatalog(tmp_path)
    catalog.refresh()
    manager._expert_catalog = catalog

    started_event = asyncio.Event()
    observed_at_start: dict[str, Any] = {}
    reload_calls: list[str] = []
    orig_reload = manager._reload_expert_subagents

    async def _track_reload(agent: Any) -> None:
        reload_calls.append(getattr(agent, "name", ""))
        await orig_reload(agent)

    monkeypatch.setattr(manager, "_reload_expert_subagents", _track_reload)

    async def _on_started(agent_id: str) -> None:
        live_agent = manager.get_agent(agent_id)
        ws = live_agent.workspace
        observed_at_start["soul"] = ws.read_text("SOUL.md")
        observed_at_start["manifest"] = ws.read_text(".octop/manifest.json")
        observed_at_start["reloaded_count"] = len(reload_calls)
        observed_at_start["subagents"] = [
            item["slug"] for item in await live_agent.list_subagent_summaries()
        ]
        started_event.set()

    manager.set_on_agent_started(_on_started)

    backend_spec: dict[str, Any] = (
        {"type": "opensandbox", "image": "python:3.12-slim"}
        if backend_kind == "opensandbox"
        else {"type": "e2b_compat", "lifecycle": "ephemeral", "template": "base"}
    )

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    row_id: str | None = None
    try:
        row = await manager.create(
            AgentCreateSpec(
                name=f"tpl-{slug}",
                template_name=slug,
                config={**_MEMORY_OFF, "backend": backend_spec},
            ),
            defer_bootstrap=defer_bootstrap,
        )
        row_id = row.agent_id
        # Catalog experts stay cold at create (#3673) and seed on first activation.
        assert row.last_state == "running"
        assert not manager.is_loaded(row.agent_id)
        assert created == []

        await manager.ensure_expert_runtime(row.agent_id)
        await asyncio.wait_for(started_event.wait(), timeout=10.0)
        bootstrap_tasks = [
            task
            for task in asyncio.all_tasks()
            if task.get_name() == f"bootstrap-agent-{row.agent_id}"
        ]
        if bootstrap_tasks:
            await asyncio.wait_for(asyncio.gather(*bootstrap_tasks), timeout=10.0)

        assert len(created) == 1
        assert observed_at_start.get("soul") is not None
        assert "Token-O2-Seed-Verified" in (observed_at_start["soul"] or "")
        assert observed_at_start.get("manifest") is not None
        assert json.loads(observed_at_start["manifest"] or "{}")["id"] == slug
        assert observed_at_start.get("reloaded_count") == 1
        assert "helper" in (observed_at_start.get("subagents") or [])
        assert len(reload_calls) == 1

        live_ws = manager.get_agent(row.agent_id).workspace
        assert "Token-O2-Seed-Verified" in (live_ws.read_text("SOUL.md") or "")
        live_manifest = json.loads(live_ws.read_text(".octop/manifest.json") or "{}")
        assert live_manifest["welcome_message"]["en"] == "Remote Welcome"
    finally:
        if row_id is not None:
            pending = [
                task
                for task in asyncio.all_tasks()
                if task.get_name() == f"bootstrap-agent-{row_id}" and not task.done()
            ]
            for task in pending:
                task.cancel()
            if pending:
                await asyncio.gather(*pending, return_exceptions=True)
        manager._harness_manager.close()


def test_spec_is_opensandbox_detects_string_and_composite_and_ensures_deps(
    manager: AgentManager,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """OpenSandbox predicate recurses into composite specs while keeping stopped fallback inert."""
    from octop_harness.backends import opensandbox_sandbox

    from octop.infra.backend import opensandbox_deps

    composite_default = {
        "type": "composite",
        "default": {"type": "opensandbox", "image": "python:3.12-slim"},
        "routes": {},
    }
    composite_route = {
        "type": "composite",
        "default": {
            "type": "filesystem",
            "root_dir": str(manager.paths.root),
            "virtual_mode": True,
        },
        "routes": {"/sandbox": {"type": "opensandbox", "image": "python:3.12-slim"}},
    }
    nested_composite = {
        "type": "composite",
        "default": {
            "type": "filesystem",
            "root_dir": str(manager.paths.root),
            "virtual_mode": True,
        },
        "routes": {"/outer": composite_route},
    }

    assert AgentManager._spec_is_opensandbox("opensandbox") is True
    assert AgentManager._spec_is_opensandbox(" OpenSandbox ") is True
    assert AgentManager._spec_is_opensandbox({"type": "opensandbox"}) is True
    assert AgentManager._spec_is_opensandbox({"type": "OpenSandbox"}) is True
    assert AgentManager._spec_is_opensandbox(composite_default) is True
    assert AgentManager._spec_is_opensandbox(composite_route) is True
    assert AgentManager._spec_is_opensandbox(nested_composite) is True
    assert AgentManager._spec_is_opensandbox("filesystem") is False
    assert AgentManager._spec_is_opensandbox({"type": "e2b_compat"}) is False
    assert (
        AgentManager._spec_is_opensandbox({"type": "composite", "default": None, "routes": None})
        is False
    )
    assert (
        AgentManager._spec_is_opensandbox({"type": "composite", "default": None, "routes": []})
        is False
    )
    assert AgentManager._spec_is_opensandbox(None) is False
    assert AgentManager._spec_is_opensandbox(123) is False

    ensure_calls: list[bool] = []
    sandbox_inits: list[dict[str, Any]] = []

    def _fake_ensure(*, allow_install: bool = True) -> str:
        ensure_calls.append(allow_install)
        return "ok"

    def _fake_sandbox(**kwargs: Any) -> _FakeEphemeralRemoteSandbox:
        sandbox_inits.append(kwargs)
        return _FakeEphemeralRemoteSandbox(**kwargs)

    monkeypatch.setattr(opensandbox_deps, "ensure_opensandbox_deps", _fake_ensure)
    monkeypatch.setattr(opensandbox_sandbox, "OpenSandbox", _fake_sandbox)

    for idx, spec in enumerate((composite_default, composite_route)):
        agent_id = f"AGT_OS_COMP_{idx}"
        manager._repos.agent_repo.create(
            agent_id=agent_id,
            user_id=None,
            name=f"os-comp-{idx}",
            config_json=json.dumps({"backend": spec}),
        )
        row = manager._repos.agent_repo.get(agent_id)
        assert row is not None

        # Stopped-agent fallback must neither install SDK nor create a remote sandbox.
        ensure_calls.clear()
        sandbox_inits.clear()
        manager._backend_workspace_for_row(row, allow_ephemeral_remote=False)
        assert ensure_calls == []
        assert sandbox_inits == []

        # Live runtime path must ensure OpenSandbox deps before instantiating the composite leaf.
        manager._backend_workspace_for_row(row, allow_ephemeral_remote=True)
        assert ensure_calls == [True]
        assert len(sandbox_inits) == 1


@pytest.mark.asyncio
async def test_ephemeral_start_failure_removes_half_initialized_agent_and_retries_cleanly(
    manager: AgentManager,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Post-create seeding/reload error must evict the registry entry so retry runs full startup."""
    from octop_harness.backends import e2b_compat_sandbox
    from octop_harness.manager import HarnessAgentManager

    from octop.infra.agents.experts.catalog import ExpertCatalog

    created: list[_FakeEphemeralRemoteSandbox] = []

    def _make_sandbox(**kwargs: Any) -> _FakeEphemeralRemoteSandbox:
        box = _FakeEphemeralRemoteSandbox(**kwargs)
        created.append(box)
        return box

    monkeypatch.setattr(e2b_compat_sandbox, "E2BCompatSandbox", _make_sandbox)

    expert_dir = tmp_path / "retry-demo"
    expert_dir.mkdir()
    (expert_dir / "SOUL.md").write_text(
        "# Retry Expert\nRetry-Verified", encoding="utf-8", newline="\n"
    )
    (expert_dir / "manifest.json").write_text(
        json.dumps({"id": "retry-demo", "label": {"zh": "重试", "en": "Retry"}}),
        encoding="utf-8",
        newline="\n",
    )
    catalog = ExpertCatalog(tmp_path)
    catalog.refresh()
    manager._expert_catalog = catalog

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    post_start_calls = 0
    orig_post_start = manager._post_start_agent

    async def _track_post_start(*args: Any, **kwargs: Any) -> None:
        nonlocal post_start_calls
        post_start_calls += 1
        await orig_post_start(*args, **kwargs)

    monkeypatch.setattr(manager, "_post_start_agent", _track_post_start)

    fail_once = True
    orig_reload = manager._reload_expert_subagents

    async def _flaky_reload(agent: Any) -> None:
        nonlocal fail_once
        if fail_once:
            fail_once = False
            raise RuntimeError("transient reload failure")
        await orig_reload(agent)

    monkeypatch.setattr(manager, "_reload_expert_subagents", _flaky_reload)

    manager._repos.agent_repo.create(
        agent_id="AGT_RETRY_O2",
        user_id=None,
        name="retry-o2",
        template_name="retry-demo",
        config_json=json.dumps(
            {
                **_MEMORY_OFF,
                "backend": {"type": "e2b_compat", "lifecycle": "ephemeral", "template": "base"},
            }
        ),
    )
    row = manager._repos.agent_repo.get("AGT_RETRY_O2")
    assert row is not None

    try:
        first = await manager._start_agent(row, init_workspace=True, seed_ephemeral_template=True)
        assert first is None
        failed_row = manager._repos.agent_repo.get("AGT_RETRY_O2")
        assert failed_row is not None
        assert failed_row.last_state == "failed"
        assert manager._octop_harness_or_none("AGT_RETRY_O2") is None
        assert post_start_calls == 0

        second = await manager._start_agent(row, init_workspace=True, seed_ephemeral_template=True)
        assert second is not None
        assert post_start_calls == 1
        assert "Retry-Verified" in (second.workspace.read_text("SOUL.md") or "")
    finally:
        manager._harness_manager.close()


@pytest.mark.asyncio
async def test_deferred_bootstrap_with_missing_named_backend_marks_failed(
    manager: AgentManager,
) -> None:
    """Broken backend during deferred bootstrap must transition state to failed, not stay starting."""
    from octop_harness.manager import HarnessAgentManager

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    manager._repos.agent_repo.create(
        agent_id="AGT_BAD_DEFER",
        user_id=None,
        name="bad-defer",
        template_name="missing-demo",
        config_json=json.dumps(
            {**_MEMORY_OFF, "backend": {"type": "named", "name": "deleted-storage"}}
        ),
    )
    manager._repos.agent_repo.set_state("AGT_BAD_DEFER", "starting")
    row = manager._repos.agent_repo.get("AGT_BAD_DEFER")
    assert row is not None

    try:
        await manager._complete_create_bootstrap(row)
        after = manager._repos.agent_repo.get("AGT_BAD_DEFER")
        assert after is not None
        assert after.last_state == "failed"
    finally:
        manager._harness_manager.close()


@pytest.mark.asyncio
async def test_team_remote_reseed_failure_aborts_incomplete_create(
    manager: AgentManager,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """If post-start remote team upload fails, create() must abort and remove the live agent."""
    from octop_harness.backends import e2b_compat_sandbox
    from octop_harness.manager import HarnessAgentManager

    from octop.infra.agents.manager import AgentCreateSpec

    class _FailingUploadSandbox(_FakeEphemeralRemoteSandbox):
        def upload_files(self, files: list[tuple[str, bytes]]) -> list[Any]:
            raise RuntimeError("remote upload 503")

    monkeypatch.setattr(e2b_compat_sandbox, "E2BCompatSandbox", _FailingUploadSandbox)

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )
    try:
        with pytest.raises(RuntimeError, match="remote upload 503"):
            await manager.create(
                AgentCreateSpec(
                    name="team-upload-fail",
                    kind="team",
                    member_ids=["m1"],
                    config={
                        **_MEMORY_OFF,
                        "backend": {
                            "type": "e2b_compat",
                            "lifecycle": "ephemeral",
                            "template": "base",
                        },
                    },
                ),
            )
        assert manager._repos.agent_repo.list_all() == []
        assert manager._harness_manager.list_agents() == []
    finally:
        manager._harness_manager.close()


@pytest.mark.asyncio
async def test_concurrent_ensure_expert_runtime_seeds_and_reloads_ephemeral_template_once(
    manager: AgentManager,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Concurrent first-use activations must seed and reload an ephemeral template only once."""
    from octop_harness.backends import e2b_compat_sandbox
    from octop_harness.manager import HarnessAgentManager

    from octop.infra.agents.experts.catalog import ExpertCatalog
    from octop.infra.agents.manager import AgentCreateSpec

    created: list[_FakeEphemeralRemoteSandbox] = []

    def _make_sandbox(**kwargs: Any) -> _FakeEphemeralRemoteSandbox:
        box = _FakeEphemeralRemoteSandbox(**kwargs)
        created.append(box)
        return box

    monkeypatch.setattr(e2b_compat_sandbox, "E2BCompatSandbox", _make_sandbox)

    slug = "concurrent-demo"
    expert_dir = tmp_path / slug
    expert_dir.mkdir()
    (expert_dir / "SOUL.md").write_text(
        "# Concurrent Expert\nConcurrent-Seed-Original", encoding="utf-8", newline="\n"
    )
    agents_dir = expert_dir / "agents"
    agents_dir.mkdir()
    (agents_dir / "helper.md").write_text(
        "---\nname: helper\ndescription: Concurrent subagent\n---\nHelper prompt\n",
        encoding="utf-8",
        newline="\n",
    )
    (expert_dir / "manifest.json").write_text(
        json.dumps({"id": slug, "label": {"zh": "并发", "en": "Concurrent"}}),
        encoding="utf-8",
        newline="\n",
    )
    catalog = ExpertCatalog(tmp_path)
    catalog.refresh()
    manager._expert_catalog = catalog

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )

    seed_calls = 0
    orig_seed = manager._seed_expert_template

    async def _track_seed(row: AgentRow, template_name: str) -> None:
        nonlocal seed_calls
        seed_calls += 1
        await orig_seed(row, template_name)

    monkeypatch.setattr(manager, "_seed_expert_template", _track_seed)

    reload_calls = 0
    orig_reload = manager._reload_expert_subagents

    async def _track_reload(agent: Any) -> None:
        nonlocal reload_calls
        reload_calls += 1
        await orig_reload(agent)

    monkeypatch.setattr(manager, "_reload_expert_subagents", _track_reload)

    async def _mutate_on_started(agent_id: str) -> None:
        # Simulate a live workspace edit right after first activation finishes seeding.
        await manager.get_agent(agent_id).workspace.aupload_many(
            [("SOUL.md", b"# Live Turn Mutation")]
        )

    manager.set_on_agent_started(_mutate_on_started)

    caller1_in_create = asyncio.Event()
    caller2_entered_start = asyncio.Event()
    orig_acreate = manager._harness_manager.acreate_agent

    async def _coordinated_acreate(*args: Any, **kwargs: Any) -> Any:
        caller1_in_create.set()
        await asyncio.wait_for(caller2_entered_start.wait(), timeout=5.0)
        return await orig_acreate(*args, **kwargs)

    monkeypatch.setattr(manager._harness_manager, "acreate_agent", _coordinated_acreate)

    start_entries = 0
    orig_start = manager._start_agent

    async def _coordinated_start(
        row: AgentRow,
        *,
        init_workspace: bool = True,
        seed_ephemeral_template: bool = False,
    ) -> Any:
        nonlocal start_entries
        start_entries += 1
        if start_entries == 2:
            caller2_entered_start.set()
        return await orig_start(
            row,
            init_workspace=init_workspace,
            seed_ephemeral_template=seed_ephemeral_template,
        )

    monkeypatch.setattr(manager, "_start_agent", _coordinated_start)

    try:
        row = await manager.create(
            AgentCreateSpec(
                name="concurrent-remote-expert",
                template_name=slug,
                config={
                    **_MEMORY_OFF,
                    "backend": {
                        "type": "e2b_compat",
                        "lifecycle": "ephemeral",
                        "template": "base",
                    },
                },
            ),
        )
        assert not manager.is_loaded(row.agent_id)
        assert manager._expert_runtime_pending(row) is True
        # Reset counter after create()'s pre-start skip so we only count activation seeds.
        seed_calls = 0
        reload_calls = 0

        first_task = asyncio.create_task(manager.ensure_expert_runtime(row.agent_id))
        await asyncio.wait_for(caller1_in_create.wait(), timeout=5.0)
        second_task = asyncio.create_task(manager.ensure_expert_runtime(row.agent_id))
        await asyncio.wait_for(asyncio.gather(first_task, second_task), timeout=10.0)

        assert len(created) == 1
        assert start_entries == 2
        assert seed_calls == 1
        assert reload_calls == 1
        live_ws = manager.get_agent(row.agent_id).workspace
        assert live_ws.read_text("SOUL.md") == "# Live Turn Mutation"
        ready_row = manager._repos.agent_repo.get(row.agent_id)
        assert ready_row is not None
        assert not manager._expert_runtime_pending(ready_row)
    finally:
        manager._harness_manager.close()


@pytest.mark.asyncio
async def test_published_ephemeral_remote_upload_failure_evicts_and_retries_cleanly(
    manager: AgentManager,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Published ephemeral remote snapshot upload failure must evict harness and retry cleanly."""
    from octop_harness.backends import e2b_compat_sandbox
    from octop_harness.manager import HarnessAgentManager

    from octop.infra.agents.manager import AgentCreateSpec

    created: list[_FakeEphemeralRemoteSandbox] = []
    fail_once = True

    class _FlakyPublishedUploadSandbox(_FakeEphemeralRemoteSandbox):
        def upload_files(self, files: list[tuple[str, bytes]]) -> list[Any]:
            nonlocal fail_once
            if fail_once and any(b"Published-Snapshot-Token" in data for _, data in files):
                fail_once = False
                raise RuntimeError("remote snapshot upload 503")
            return super().upload_files(files)

    def _make_sandbox(**kwargs: Any) -> _FakeEphemeralRemoteSandbox:
        box = _FlakyPublishedUploadSandbox(**kwargs)
        created.append(box)
        return box

    monkeypatch.setattr(e2b_compat_sandbox, "E2BCompatSandbox", _make_sandbox)

    _seed_test_provider(manager)
    manager._harness_manager = HarnessAgentManager(
        providers=manager.providers.build_harness_configs(),
        log_dir=str(manager.paths.logs_dir),
    )

    post_start_calls = 0
    orig_post_start = manager._post_start_agent

    async def _track_post_start(*args: Any, **kwargs: Any) -> None:
        nonlocal post_start_calls
        post_start_calls += 1
        await orig_post_start(*args, **kwargs)

    monkeypatch.setattr(manager, "_post_start_agent", _track_post_start)

    reload_calls = 0
    orig_reload = manager._reload_expert_subagents

    async def _track_reload(agent: Any) -> None:
        nonlocal reload_calls
        reload_calls += 1
        await orig_reload(agent)

    monkeypatch.setattr(manager, "_reload_expert_subagents", _track_reload)

    observed_at_start: dict[str, Any] = {}

    async def _on_started(agent_id: str) -> None:
        live_agent = manager.get_agent(agent_id)
        observed_at_start["soul"] = live_agent.workspace.read_text("SOUL.md")
        observed_at_start["subagents"] = [
            item["slug"] for item in await live_agent.list_subagent_summaries()
        ]

    manager.set_on_agent_started(_on_started)

    async def _seed_published_snapshot(_row: AgentRow, workspace: Any) -> None:
        await workspace.aupload_many(
            [
                ("SOUL.md", b"# Published Expert\nPublished-Snapshot-Token\n"),
                (
                    "agents/reviewer.md",
                    b"---\nname: reviewer\ndescription: Published subagent\n---\nReview prompt\n",
                ),
            ]
        )

    try:
        row = await manager.create(
            AgentCreateSpec(
                name="published-remote-retry",
                published_expert_id="pub-retry-1",
                config={
                    **_MEMORY_OFF,
                    "backend": {
                        "type": "e2b_compat",
                        "lifecycle": "ephemeral",
                        "template": "base",
                    },
                },
            ),
            workspace_initializer=_seed_published_snapshot,
        )
        assert not manager.is_loaded(row.agent_id)
        assert manager._expert_runtime_pending(row) is True
        assert created == []

        await manager.ensure_expert_runtime(row.agent_id)
        assert not manager.is_loaded(row.agent_id)
        assert manager._octop_harness_or_none(row.agent_id) is None
        failed_row = manager._repos.agent_repo.get(row.agent_id)
        assert failed_row is not None
        assert failed_row.last_state == "failed"
        assert manager._expert_runtime_pending(failed_row) is True
        assert post_start_calls == 0
        assert reload_calls == 0

        await manager.ensure_expert_runtime(row.agent_id)
        assert manager.is_loaded(row.agent_id)
        ready_row = manager._repos.agent_repo.get(row.agent_id)
        assert ready_row is not None
        assert ready_row.last_state == "running"
        assert manager._expert_runtime_pending(ready_row) is False
        assert post_start_calls == 1
        assert reload_calls == 1
        assert "Published-Snapshot-Token" in (observed_at_start.get("soul") or "")
        assert "reviewer" in (observed_at_start.get("subagents") or [])
        live_ws = manager.get_agent(row.agent_id).workspace
        assert "Published-Snapshot-Token" in (live_ws.read_text("SOUL.md") or "")
    finally:
        manager._harness_manager.close()
