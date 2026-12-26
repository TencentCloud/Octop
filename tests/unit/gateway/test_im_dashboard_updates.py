"""An IM turn updates its owner's Dashboard without leaking conversation data."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from tests.unit.db.test_thread_messages_repo import _repos
from tests.unit.gateway.test_processor_im_reasoning import _im_message, _processor

from octop.infra.gateway.ws.ws_hub import WebSocketHub


@pytest.mark.parametrize("end", ["complete", "cancel", "error", "approval"])
async def test_im_turn_invalidates_history_after_writes_and_releases_activity(end: str) -> None:
    processor = _processor(None)
    processor._schedule_auto_thread_title = MagicMock()
    hub = WebSocketHub()
    processor._gateway = SimpleNamespace(ws_hub=hub, get_channel=lambda _: None)
    repo = MagicMock()
    processor.replace_thread_message_repo(repo)
    observed = []

    async def observe(frame):
        observed.append((frame, hub.is_turn_active("thr-im"), repo.append_if_ready.call_count))

    wrong_user = AsyncMock()
    hub.register("owner", observe, user_id=7)
    hub.register("other", wrong_user, user_id=8)

    async def stream(_mgr, _aid, request, **kwargs):
        yield MagicMock()
        if end == "error":
            raise RuntimeError("model unavailable")
        if end == "approval":
            kwargs["projection_state"].hitl_paused = True
        kwargs["history_tracker"].observe({"type": "token", "content": "answer"})

    with patch("octop.infra.gateway.process.processor.project_stream", new=stream):
        source = processor(_im_message())
        try:
            await anext(source)  # typing
            await anext(source)  # first projected event
            assert hub.is_turn_active("thr-im")
            assert not hub.is_streaming_turn("thr-im")
            assert repo.append_if_ready.call_count == 1
            seed = repo.append_if_ready.call_args.args[1]
            assert len(seed) == 1 and "hello" in seed[0].message_json
            assert seed[0].message_id
            if end != "cancel":
                async for _ in source:
                    pass
        finally:
            await source.aclose()

    assert not hub.is_turn_active("thr-im")
    wrong_user.assert_not_awaited()
    frame = {"type": "im.thread_changed", "thread_id": "thr-im", "agent_id": "agent-1"}
    assert observed == [(frame, True, 1), (frame, False, repo.append_if_ready.call_count)]
    if end == "complete":
        assert repo.append_if_ready.call_count == 2
        final = repo.append_if_ready.call_args.args[1]
        assert final[0].message_id == seed[0].message_id
        assert "answer" in final[-1].message_json


async def test_im_notification_failure_does_not_interrupt_delivery() -> None:
    processor = _processor(None)
    processor._schedule_auto_thread_title = MagicMock()
    hub = WebSocketHub()
    processor._gateway = SimpleNamespace(ws_hub=hub, get_channel=lambda _: None)
    hub.push_to_user = AsyncMock(side_effect=OSError("offline"))

    async def stream(*args, **kwargs):
        yield MagicMock()

    with patch("octop.infra.gateway.process.processor.project_stream", new=stream):
        events = [event async for event in processor(_im_message())]
    assert events
    assert hub.push_to_user.await_count == 2
    assert not hub.is_turn_active("thr-im")


async def test_im_history_contains_the_question_once_during_and_after_the_turn(
    tmp_path: Path,
) -> None:
    pool, threads, messages = _repos(tmp_path)
    threads.insert(
        thread_id="thr-im",
        agent_id="agt",
        user_id=1,
        channel_type="feishu",
        session_key="agt:feishu:u1:dm",
        last_active=0,
    )
    processor = _processor(None)
    processor._schedule_auto_thread_title = MagicMock()
    processor.replace_thread_message_repo(messages)
    processor._thread_registry.touch_last_active.side_effect = threads.touch_last_active

    async def stream(_mgr, _aid, request, **kwargs):
        from langchain_core.messages import AIMessage

        items, _ = messages.page("thr-im", limit=10)
        assert threads.get("thr-im").last_active > 0
        assert len(items) == 1 and "hello" in items[0].message_json
        kwargs["history_tracker"].observe(
            {
                "type": "state_snapshot",
                "data": {"messages": [*request["messages"], AIMessage(content="answer", id="a1")]},
            }
        )
        yield MagicMock()

    try:
        with patch("octop.infra.gateway.process.processor.project_stream", new=stream):
            async for _ in processor(_im_message()):
                pass
        items, _ = messages.page("thr-im", limit=10)
        assert [item.role for item in items] == ["human", "ai"]
        assert "answer" in items[-1].message_json
    finally:
        pool.close()
