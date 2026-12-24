"""Guardrails preventing cancelled turns from resuming HITL or polluting history."""

from __future__ import annotations

from collections.abc import AsyncIterator
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from octop.infra.gateway.hitl.coordinator import iter_with_session_auto_approve
from octop.infra.gateway.process.processor import GlobalProcessor
from octop.infra.gateway.process.turn import ChatTurn


@pytest.mark.asyncio
async def test_auto_approve_skips_resume_and_stops_when_stopped() -> None:
    stopped = False
    resume_called = False

    async def _source() -> AsyncIterator[dict[str, Any]]:
        nonlocal stopped
        yield {"type": "token", "content": "part1"}
        yield {
            "type": "hitl_required",
            "request": {"action_requests": [{"name": "execute", "args": {"command": "sleep 45"}}]},
        }
        stopped = True
        yield {"type": "token", "content": "should-not-emit"}

    async def _resume(_decisions: list[dict[str, Any]]) -> AsyncIterator[dict[str, Any]]:
        nonlocal resume_called
        resume_called = True
        yield {"type": "token", "content": "resumed"}

    policies = MagicMock()
    policies.allowed_tools.return_value = {"execute"}

    out = [
        chunk
        async for chunk in iter_with_session_auto_approve(
            _source(),
            thread_id="thr_1",
            policies=policies,
            resume=_resume,
            is_stopped=lambda: stopped,
        )
    ]

    assert out == [{"type": "token", "content": "part1"}]
    assert resume_called is False


@pytest.mark.asyncio
async def test_iter_turn_chunks_stopped_mid_stream_discards_and_defers_finish_to_ws() -> None:
    turn = ChatTurn(id="turn_1", agent_id="a1", thread_id="thr_ws", user_id=1, expected=None)

    async def _stream(_agent_id: str, _request: dict[str, Any]) -> AsyncIterator[dict[str, Any]]:
        yield {"type": "token", "content": "before-stop"}
        turn.stopped = True
        yield {"type": "tool_result", "node": "tools", "messages": [{"content": "slept-done"}]}
        yield {"type": "token", "content": "slept-done"}

    proc = object.__new__(GlobalProcessor)
    proc._agent_repo = MagicMock(get=MagicMock(return_value=SimpleNamespace(user_id=1, name="bot")))
    proc._user_repo = MagicMock()
    proc._thread_registry = MagicMock(get_thread=MagicMock(return_value=None))
    proc._thread_message_repo = None
    proc._usage_repo = None
    proc._agent_manager = SimpleNamespace(
        stream=_stream,
        resume_hitl=AsyncMock(),
        get_agent=MagicMock(return_value=SimpleNamespace(discard_file_changes=MagicMock())),
    )
    proc._hitl = MagicMock(
        session_policies=MagicMock(),
        resolve_ask_pending=MagicMock(return_value=None),
    )
    proc._phrase_to_apply = MagicMock(return_value=None)
    proc._slash_ctx = MagicMock(return_value=MagicMock())
    proc.teams = MagicMock()
    proc._chat_turns = {"thr_ws": turn}
    proc._dispatcher = MagicMock()
    proc._schedule_auto_thread_title = MagicMock()
    proc._scheduled_occupancy_notice = MagicMock(return_value=None)
    proc._begin_chat = AsyncMock(return_value=turn)
    proc._build_dashboard_request = AsyncMock(
        return_value={"messages": [{"role": "user", "content": "run sleep"}], "thread_id": "thr_ws"}
    )
    proc._mark_care_replied = MagicMock()
    proc._atouch_thread_after_turn = AsyncMock()
    proc._record_turn_history = AsyncMock()
    proc._persist_incomplete_turn = AsyncMock()
    proc.finish_chat = AsyncMock()
    proc._done_chunk = lambda tid, duration_ms=None: {
        "type": "done",
        "thread_id": tid,
        "duration_ms": duration_ms,
    }

    from contextlib import asynccontextmanager

    @asynccontextmanager
    async def _noop_traj(**_kw: Any):
        yield SimpleNamespace(observe=AsyncMock())

    proc.trajectory_turn = _noop_traj

    msg = SimpleNamespace(
        tenant_id="a1",
        text="run sleep",
        channel_type="dashboard",
        channel_id="ws",
        metadata={"thread_id": "thr_ws", "_turn_id": "turn_1"},
        content=[],
        allowed_tools=None,
    )

    with (
        pytest.MonkeyPatch.context() as mp,
    ):
        mp.setattr(
            "octop.infra.gateway.process.processor.resolve_user_id_for_message",
            lambda *_a, **_kw: 1,
        )
        mp.setattr(
            "octop.infra.gateway.process.processor.session_key_from_message",
            lambda *_a, **_kw: "sk",
        )
        mp.setattr(
            "octop.infra.gateway.process.processor.session_metadata_from_message",
            lambda *_a, **_kw: {},
        )
        mp.setattr(
            "octop.infra.gateway.process.processor.resolve_user_locale",
            lambda **_kw: "en",
        )
        mp.setattr(
            "octop.infra.gateway.process.processor.try_handle_slash",
            AsyncMock(return_value=(False, [], [])),
        )
        mp.setattr(
            "octop.infra.gateway.process.processor.harness_workspace_for_agent",
            lambda *_a, **_kw: None,
        )
        mp.setattr(
            "octop.infra.gateway.process.processor.enrich_tool_stream_chunk",
            lambda chunk, *_a, **_kw: chunk,
        )
        discard_spy = MagicMock()
        mp.setattr(
            "octop.infra.gateway.process.processor.discard_agent_file_changes",
            discard_spy,
        )

        chunks = [c async for c in proc.iter_turn_chunks(msg)]

    assert [c["type"] for c in chunks] == ["token", "done"]
    assert chunks[0]["content"] == "before-stop"
    assert chunks[-1]["duration_ms"] is None
    proc._record_turn_history.assert_not_awaited()
    proc._persist_incomplete_turn.assert_awaited_once()
    discard_spy.assert_called_once_with(proc._agent_manager, "a1", "thr_ws")
    # WS path sets _turn_id, so finish_chat is deferred to ws_channel finally.
    proc.finish_chat.assert_not_awaited()


def test_gateway_cancel_thread_turn_and_broadcaster_seam() -> None:
    from octop.infra.gateway.gateway import Gateway

    agent_manager = MagicMock()
    gw = Gateway(agent_manager=agent_manager, repos=MagicMock())
    steer = MagicMock()
    steer.discard.return_value = {"seq": 1}
    processor = MagicMock()
    executions = MagicMock()
    gw._steer = steer
    gw._processor = processor
    gw._session_executions = executions

    broadcasts: list[tuple[str, str]] = []
    gw.set_cancel_broadcaster(lambda aid, tid: broadcasts.append((aid, tid)))

    discarded = gw.cancel_thread_turn("a1", "thr_1")
    assert discarded == {"seq": 1}
    steer.mark_cancelling.assert_called_once_with("thr_1")
    steer.discard.assert_called_once_with("thr_1", reason="turn_cancelled")
    processor.mark_turn_stopped.assert_called_once_with("thr_1")
    agent_manager.cancel_stream.assert_called_once_with("a1", "thr_1")
    executions.cancel.assert_called_once_with("thr_1")
    assert broadcasts == [("a1", "thr_1")]

    # Peer replica handling a remote cancel must not re-broadcast.
    broadcasts.clear()
    gw.cancel_thread_turn("a1", "thr_1", propagate=False)
    assert broadcasts == []

    # Broadcaster errors must never break local cancellation.
    def _boom(_aid: str, _tid: str) -> None:
        raise RuntimeError("notify down")

    gw.set_cancel_broadcaster(_boom)
    gw.cancel_thread_turn("a1", "thr_1")
    assert agent_manager.cancel_stream.call_count == 3
