"""An accepted dashboard decision belongs to the server, even after an SSE abort."""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import Request
from langchain_core.messages import AIMessage, ToolMessage
from starlette.requests import ClientDisconnect
from starlette.websockets import WebSocketDisconnect, WebSocketState

from octop.api.routers.chat import history, routes, ws
from octop.api.routers.chat.models import HitlResumeBody
from octop.infra.agents.middleware.live_control import MODEL_CALLS
from octop.infra.gateway.hitl.coordinator import HitlChannelCoordinator
from octop.infra.gateway.process.processor import GlobalProcessor
from octop.infra.gateway.slash.dispatcher import SlashDispatcher
from octop.infra.gateway.steer import SteerCoordinator
from octop.infra.gateway.ws import ws_channel


def _paused(processor=None):
    hitl = HitlChannelCoordinator() if processor is None else processor.hitl_coordinator
    pending = hitl.store.register(
        thread_id="thread",
        agent_id="agent",
        user_id=7,
        session_key="session",
        channel_type="dashboard",
        action_requests=[{"name": "ask_user_question", "args": {}}],
        review_configs=None,
    )
    steer = SteerCoordinator()
    steer.begin_turn("thread")
    steer.admit(
        "thread",
        text="next",
        client_pending_id="pending",
        expected_turn_id=None,
        delivery="auto",
    )
    steer.set_phase("thread", "hitl_paused")
    steer.end_turn("thread")
    gateway = SimpleNamespace(
        processor=processor or SimpleNamespace(hitl_coordinator=hitl),
        steer=steer,
        ws_hub=AsyncMock(),
        channel_manager=SimpleNamespace(
            _queues={ws_channel.WS_CHANNEL_ID: object()}, enqueue=MagicMock()
        ),
    )
    return SimpleNamespace(app_runtime=SimpleNamespace(gateway=gateway)), hitl, pending


def _start(server, hitl, pending):
    return routes.iter_dashboard_hitl_resume_sse(
        server=server,
        processor=server.app_runtime.gateway.processor,
        hitl_coordinator=hitl,
        agent_id="agent",
        thread_id="thread",
        user_id=7,
        decisions=[{"type": "respond", "message": "answer"}],
        pending=pending,
        session_key="session",
        channel_type="dashboard",
        locale="en",
        is_disconnected=AsyncMock(return_value=False),
    )


@pytest.mark.parametrize("spec", ["2.3", "2.4"])
async def test_asgi_disconnect_keeps_history_and_drains_steers(spec, monkeypatch):
    release = asyncio.Event()
    disconnected = asyncio.Event()
    history_repo = MagicMock()
    manager = MagicMock()

    async def resume(*args, **kwargs):
        yield {"type": "usage", "usage": {"input_tokens": 10, "output_tokens": 1}}
        await release.wait()
        yield {
            "type": "state_snapshot",
            "data": {
                "messages": [
                    ToolMessage(content="answer", tool_call_id="ask", id="tool-result"),
                    AIMessage(content="final answer", id="reply"),
                ]
            },
        }

    manager.resume_hitl = resume
    processor = GlobalProcessor(
        agent_manager=manager,
        thread_registry=MagicMock(),
        audit_repo=MagicMock(),
        agent_repo=MagicMock(),
        user_repo=MagicMock(),
        connector_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
        thread_message_repo=history_repo,
        gateway=None,
    )
    server, hitl, pending = _paused(processor)
    gateway = server.app_runtime.gateway
    row = SimpleNamespace(contributed=False, user_id=7)
    monkeypatch.setattr(history, "_require_thread", lambda *_: row)
    scope = {"type": "http", "asgi": {"spec_version": spec}, "headers": [], "query_string": b""}

    async def receive():
        await disconnected.wait()
        return {"type": "http.disconnect"}

    async def send(message):
        if message["type"] == "http.response.body":
            disconnected.set()
            if spec == "2.4":
                raise OSError("connection dropped")

    body = HitlResumeBody(
        thread_id="thread",
        pending_id=pending.pending_id,
        decisions=[{"type": "respond", "message": "answer"}],
    )
    response = await routes.resume_hitl(
        "agent", body, Request(scope, receive), user=SimpleNamespace(id=7), server=server
    )
    async with asyncio.timeout(5):
        if spec == "2.4":
            with pytest.raises(ClientDisconnect):
                await response(scope, receive, send)
        else:
            await response(scope, receive, send)
        assert disconnected.is_set()
        assert hitl.store.get(pending.pending_id).status == "approved"
        assert ws._thread_hitl_paused(gateway, "thread", "agent")
        assert gateway.steer.has_pending("thread")
        assert not history_repo.append_if_ready.called
        release.set()
        while hitl.dashboard_resume_active("thread"):
            await asyncio.sleep(0.001)
    history_repo.append_if_ready.assert_called_once()
    _, projected = history_repo.append_if_ready.call_args.args
    assert [item.message_id for item in projected] == ["tool-result", "reply"]
    assert not gateway.steer.is_hitl_paused("thread")
    gateway.channel_manager.enqueue.assert_called_once()


@pytest.mark.parametrize("failure", ["error_chunk", "raise", "shutdown"])
@pytest.mark.parametrize("followup", [False, True])
async def test_failed_resume_clears_only_its_park(failure, followup):
    server, hitl, pending = _paused()
    gateway = server.app_runtime.gateway
    running = asyncio.Event()

    async def resume(**kwargs):
        if followup:
            yield {
                "type": "hitl_required",
                "request": {"action_requests": [{"name": "execute", "args": {}}]},
            }
        running.set()
        if failure == "shutdown":
            await asyncio.Event().wait()
        if failure == "raise":
            raise RuntimeError("resume failed")
        yield {"type": "error", "message": "failed"}

    gateway.processor.iter_hitl_resume_chunks = resume
    stream = _start(server, hitl, pending)
    async with asyncio.timeout(2):
        await running.wait()
        if failure == "shutdown":
            await hitl.stop_dashboard_resumes()
        frames = [frame async for frame in stream]
    assert not any("hitl_required" in frame for frame in frames)
    assert hitl.store.resolve_pending_for_thread("thread", agent_id="agent", user_id=7) is None
    if failure != "shutdown":
        assert any("error" in frame for frame in frames)
    assert hitl.store.get(pending.pending_id).status == "expired"
    assert not hitl.dashboard_resume_active("thread")
    assert not gateway.steer.is_hitl_paused("thread")
    gateway.channel_manager.enqueue.assert_not_called()


async def test_shutdown_before_first_tick_never_hangs_sse():
    server, hitl, pending = _paused()
    stream = _start(server, hitl, pending)
    async with asyncio.timeout(2):
        await hitl.stop_dashboard_resumes()
        assert [frame async for frame in stream] == []
    assert hitl.store.get(pending.pending_id).status == "pending"
    assert "error" in await anext(_start(server, hitl, pending))
    assert not hitl.dashboard_resume_active("thread")


async def test_done_precedes_drain_and_new_park_survives(monkeypatch):
    server, hitl, pending = _paused()
    gateway = server.app_runtime.gateway
    release = asyncio.Event()
    calls = 0

    async def resume(**kwargs):
        nonlocal calls
        calls += 1
        yield {"type": "token", "content": "ok"}

    async def drain(*args, **kwargs):
        await release.wait()
        gateway.steer.begin_turn("thread", phase="hitl_paused")

    monkeypatch.setattr(ws_channel, "resume_parked_steers", drain)
    gateway.processor.iter_hitl_resume_chunks = resume
    stream = _start(server, hitl, pending)
    duplicate = _start(server, hitl, pending)
    async with asyncio.timeout(2):
        assert "error" in await anext(duplicate)
        assert "token" in await anext(stream)
        assert "done" in await anext(stream)
        release.set()
        assert [frame async for frame in stream] == []
    assert calls == 1
    assert gateway.steer.is_hitl_paused("thread")


async def test_shutdown_closes_inner_resume_in_its_own_task(monkeypatch):
    server, hitl, pending = _paused()
    blocked = asyncio.Event()
    closed_by_owner = []

    async def resume(**kwargs):
        owner = asyncio.current_task()
        try:
            yield {"type": "token", "content": "in flight"}
        finally:
            closed_by_owner.append(asyncio.current_task() is owner)

    async def blocked_send(self, chunk):
        blocked.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(routes._ResumeRelay, "send", blocked_send)
    server.app_runtime.gateway.processor.iter_hitl_resume_chunks = resume
    stream = _start(server, hitl, pending)
    async with asyncio.timeout(5):
        await blocked.wait()
        await hitl.stop_dashboard_resumes()
        assert [frame async for frame in stream] == []
    assert closed_by_owner == [True]


async def test_stalled_reader_cannot_block_followup_approval(monkeypatch):
    server, hitl, pending = _paused()
    gateway = server.app_runtime.gateway
    monkeypatch.setattr(routes._ResumeRelay, "_PUT_TIMEOUT", 0.05)

    async def resume(**kwargs):
        for _ in range(200):
            yield {"type": "token", "content": "burst"}
        yield {
            "type": "hitl_required",
            "request": {"action_requests": [{"name": "execute", "args": {}}]},
        }

    gateway.processor.iter_hitl_resume_chunks = resume
    # No HTTP consumer ever asks for a frame.
    stream = _start(server, hitl, pending)
    async with asyncio.timeout(2):
        while hitl.dashboard_resume_active("thread"):
            await asyncio.sleep(0.001)
        assert [frame async for frame in stream] == []
    followup = hitl.store.resolve_pending_for_thread("thread", agent_id="agent", user_id=7)
    assert followup and followup.pending_id != pending.pending_id
    assert gateway.steer.is_hitl_paused("thread")
    assert gateway.steer.has_pending("thread")
    gateway.channel_manager.enqueue.assert_not_called()


async def test_followup_is_consumable_as_soon_as_published_even_with_full_queue():
    server, hitl, pending = _paused()
    gateway = server.app_runtime.gateway
    saving = asyncio.Event()
    saved = asyncio.Event()

    async def resume(**kwargs):
        for _ in range(32):
            yield {"type": "token", "content": "burst"}
        yield {
            "type": "hitl_required",
            "request": {"action_requests": [{"name": "execute", "args": {}}]},
        }
        saving.set()
        await saved.wait()

    async def next_resume(**kwargs):
        yield {"type": "token", "content": "accepted"}

    gateway.processor.iter_hitl_resume_chunks = resume
    stream = _start(server, hitl, pending)
    async with asyncio.timeout(2):
        await saving.wait()
        assert hitl.store.resolve_pending_for_thread("thread", agent_id="agent", user_id=7) is None
        saved.set()
        await asyncio.sleep(0)
        followup = hitl.store.resolve_pending_for_thread("thread", agent_id="agent", user_id=7)
        assert followup is not None
        assert not hitl.dashboard_resume_active("thread")
        gateway.processor.iter_hitl_resume_chunks = next_resume
        second = _start(server, hitl, followup)
        assert "accepted" in await anext(second)
        assert "done" in await anext(second)
        assert [item async for item in second] == []
        frames = [frame async for frame in stream]
    assert followup.pending_id in frames[-2]
    assert "hitl_paused" in frames[-1]
    gateway.channel_manager.enqueue.assert_called_once()


def _turn_socket(server, monkeypatch):
    gateway = server.app_runtime.gateway
    gateway.ws_hub = MagicMock()
    gateway.ws_hub.push_to_thread = AsyncMock()
    gateway.thread_registry = MagicMock()
    socket = AsyncMock()
    socket.app.state.octop_server = server
    socket.application_state = WebSocketState.CONNECTED
    socket.receive_text.side_effect = [
        '{"type":"user_turn","text":"new","client_pending_id":"correction"}',
        WebSocketDisconnect(),
    ]
    monkeypatch.setattr(ws, "resolve_user_from_token", lambda *_: SimpleNamespace(id=7))
    monkeypatch.setattr(ws, "assert_agent_access", lambda *_: None)
    monkeypatch.setattr(
        ws, "prepare_dashboard_turn", AsyncMock(return_value=SimpleNamespace(thread_id="thread"))
    )

    return socket


async def test_ws_rejects_turn_during_resume_without_park(monkeypatch):
    server, hitl, pending = _paused()
    gateway = server.app_runtime.gateway
    gateway.steer = SteerCoordinator()
    socket = _turn_socket(server, monkeypatch)

    async def resume(**kwargs):
        yield {"type": "token", "content": "running"}
        await asyncio.Event().wait()

    gateway.processor.iter_hitl_resume_chunks = resume
    stream = _start(server, hitl, pending)
    try:
        async with asyncio.timeout(2):
            assert "running" in await anext(stream)
            await ws.dashboard_chat_ws(socket, "agent", "test")
        socket.send_text.assert_awaited_once()
        assert json.loads(socket.send_text.await_args.args[0])["type"] == "turn.busy"
        gateway.channel_manager.enqueue.assert_not_called()
    finally:
        await hitl.stop_dashboard_resumes()


@pytest.mark.parametrize("live", [False, True])
async def test_ws_correction_during_server_owned_resume(monkeypatch, live):
    server, hitl, pending = _paused()
    gateway = server.app_runtime.gateway
    gateway.steer = SteerCoordinator()
    gateway.steer.begin_turn("thread", user_id=7)
    if live:
        gateway.steer.remember_context(
            "thread", {"surface": "live_control", "mcp_servers": ["desk"]}
        )
    gateway.steer.set_phase("thread", "hitl_paused")
    gateway.steer.end_turn("thread")
    socket = _turn_socket(server, monkeypatch)
    gateway.processor.cancel_agent_stream = MagicMock()
    proceed = asyncio.Event()

    async def resume(**kwargs):
        yield {"type": "tool_result", "content": "running"}
        await proceed.wait()
        with MODEL_CALLS.running("thread"):
            yield {"type": "token", "content": "late"}

    gateway.processor.iter_hitl_resume_chunks = resume
    stream = _start(server, hitl, pending)
    try:
        async with asyncio.timeout(5):
            assert "running" in await anext(stream)
            await ws.dashboard_chat_ws(socket, "agent", "test")
            ack = json.loads(socket.send_text.await_args.args[0])
            assert ack["type"] == "steer.ack"
            assert ack["status"] == ("queued" if live else "rejected")
            gateway.processor.cancel_agent_stream.assert_not_called()
            proceed.set()
            rest = "".join([frame async for frame in stream])
        if live:
            gateway.processor.cancel_agent_stream.assert_called_once_with("agent", "thread")
            assert "late" not in rest and "steer_continuing" in rest
            gateway.channel_manager.enqueue.assert_called_once()
            inbound = gateway.channel_manager.enqueue.call_args.args[-1]
            assert inbound.text == "new"
            assert inbound.metadata["mcp_servers"] == ["desk"]
        else:
            assert ack["reason"] == "hitl_paused"
            assert "late" in rest and "steer_continuing" not in rest
            gateway.channel_manager.enqueue.assert_not_called()
    finally:
        await hitl.stop_dashboard_resumes()
