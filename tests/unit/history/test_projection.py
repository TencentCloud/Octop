from __future__ import annotations

import asyncio
import json
from typing import Any

import pytest
from langchain_core.messages import HumanMessage

from octop.infra.gateway.history_backfill import HistoryBackfillQueue
from octop.infra.gateway.process.message_keys import (
    CHECKPOINT_TS_KEY,
    STREAM_ERROR_FLAG,
    parse_checkpoint_ts_ms,
)
from octop.infra.history.projection import (
    TurnHistoryTracker,
    _wire_text,
    live_message_input,
    message_input,
    message_inputs,
)


def test_note_turn_duration_stamps_the_assistant_reply() -> None:
    tracker = TurnHistoryTracker.from_request({"messages": []})
    tracker.observe({"type": "token", "content": "你好"})
    tracker.note_turn_duration(3200)
    items = tracker.inputs
    assert items
    wire = json.loads(items[-1].message_json)
    assert wire["data"]["additional_kwargs"]["turn_duration_ms"] == 3200


def test_message_input_preserves_existing_checkpoint_ts() -> None:
    item = message_input(
        HumanMessage(
            content="hi",
            additional_kwargs={CHECKPOINT_TS_KEY: 1_700_000_000_000},
        )
    )
    assert item is not None
    wire = json.loads(item.message_json)
    assert wire["data"]["additional_kwargs"][CHECKPOINT_TS_KEY] == 1_700_000_000_000
    assert item.created_at == 1_700_000_000


def test_message_input_does_not_invent_stamp_by_default() -> None:
    item = message_input(HumanMessage(content="hi"))
    assert item is not None
    wire = json.loads(item.message_json)
    assert CHECKPOINT_TS_KEY not in (wire["data"].get("additional_kwargs") or {})


def test_live_message_input_stamps_when_missing() -> None:
    item = live_message_input(
        HumanMessage(content="hi"),
        now_ms=1_700_000_000_123,
    )
    assert item is not None
    wire = json.loads(item.message_json)
    assert wire["data"]["additional_kwargs"][CHECKPOINT_TS_KEY] == 1_700_000_000_123
    assert item.created_at == 1_700_000_000


def test_live_message_input_preserves_existing_stamp() -> None:
    item = live_message_input(
        HumanMessage(
            content="hi",
            additional_kwargs={CHECKPOINT_TS_KEY: 1_700_000_000_000},
        ),
        now_ms=9,
    )
    assert item is not None
    wire = json.loads(item.message_json)
    assert wire["data"]["additional_kwargs"][CHECKPOINT_TS_KEY] == 1_700_000_000_000


def test_parse_checkpoint_ts_ms() -> None:
    assert parse_checkpoint_ts_ms(1_700_000_000) == 1_700_000_000_000
    assert parse_checkpoint_ts_ms(1_700_000_000_000) == 1_700_000_000_000
    assert parse_checkpoint_ts_ms(0) is None
    assert parse_checkpoint_ts_ms(True) is None
    assert parse_checkpoint_ts_ms(None) is None


def test_stream_tokens_stamp_checkpoint_ts() -> None:
    tracker = TurnHistoryTracker.from_request(
        {"messages": [{"role": "user", "content": "hi", "id": "u1"}]}
    )
    tracker.observe({"type": "token", "content": "hello"})
    assistant = next(item for item in tracker.inputs if item.role in ("ai", "assistant"))
    wire = json.loads(assistant.message_json)
    assert CHECKPOINT_TS_KEY in (wire["data"].get("additional_kwargs") or {})


def test_turn_tracker_keeps_only_latest_user_turn_and_dedupes_replay() -> None:
    tracker = TurnHistoryTracker.from_request(
        {"messages": [{"role": "user", "content": "latest", "id": "u2"}]}
    )
    state = [
        {"role": "user", "content": "old", "id": "u1"},
        {"role": "assistant", "content": "old answer", "id": "a1"},
        {"role": "user", "content": "latest", "id": "u2"},
        {"role": "assistant", "content": "new answer", "id": "a2"},
    ]
    tracker.observe({"type": "state_snapshot", "data": {"messages": state}})
    tracker.observe({"type": "state_update", "data": {"messages": state}})

    assert [item.message_id for item in tracker.inputs] == ["u2", "a2"]


def test_turn_tracker_keeps_streamed_tokens_and_error() -> None:
    tracker = TurnHistoryTracker.from_request(
        {"messages": [{"role": "user", "content": "continue this", "id": "u1"}]}
    )
    tracker.observe({"type": "token", "content": "partial "})
    tracker.observe({"type": "token", "content": "answer"})
    tracker.observe(
        {
            "type": "error",
            "message": "模型服务返回余额或额度不足。",
            "error_code": "TOKEN_QUOTA_EXCEEDED",
        }
    )

    texts = [_wire_text(item) for item in tracker.inputs]
    assert any("continue this" in text for text in texts)
    assert "partial answer" in texts
    assert any("余额或额度不足" in text for text in texts)
    error = next(item for item in tracker.inputs if "余额或额度不足" in _wire_text(item))
    assert STREAM_ERROR_FLAG in error.message_json


def test_turn_tracker_does_not_duplicate_reasoning_only_stream() -> None:
    tracker = TurnHistoryTracker.from_request(
        {"messages": [{"role": "user", "content": "写点代码", "id": "u1"}]}
    )
    tracker.observe({"type": "reasoning", "content": "需求有点宽泛，先问清楚。"})
    tracker.observe(
        {
            "type": "state_snapshot",
            "data": {
                "messages": [
                    {"role": "user", "content": "写点代码", "id": "u1"},
                    {
                        "role": "assistant",
                        "content": "",
                        "additional_kwargs": {"reasoning_content": "需求有点宽泛，先问清楚。"},
                        "id": "a1",
                    },
                ]
            },
        }
    )
    tracker.observe(
        {
            "type": "error",
            "message": "模型调用失败",
            "error_code": "stream_error",
        }
    )
    roles = [item.role for item in tracker.inputs]
    assert roles == ["human", "ai", "ai"]
    ids = [item.message_id for item in tracker.inputs]
    assert ids[0] == "u1"
    assert ids[1] == "a1"
    assert STREAM_ERROR_FLAG in tracker.inputs[2].message_json


def test_turn_tracker_does_not_duplicate_split_assistant_stream() -> None:
    tracker = TurnHistoryTracker.from_request(
        {"messages": [{"role": "user", "content": "写一篇", "id": "u1"}]}
    )
    tracker.observe({"type": "token", "content": "先看看团队。"})
    tracker.observe({"type": "token", "content": "已安排，稍等。"})
    tracker.observe(
        {
            "type": "state_snapshot",
            "data": {
                "messages": [
                    {"role": "user", "content": "写一篇", "id": "u1"},
                    {
                        "role": "assistant",
                        "content": "<think>派工</think>先看看团队。",
                        "id": "a1",
                    },
                    {
                        "role": "assistant",
                        "content": "<think>等待</think>已安排，稍等。",
                        "id": "a2",
                    },
                ]
            },
        }
    )

    texts = [_wire_text(item) for item in tracker.inputs if item.role in ("ai", "assistant")]
    assert texts == [
        "<think>派工</think>先看看团队。",
        "<think>等待</think>已安排，稍等。",
    ]


def test_turn_tracker_does_not_duplicate_state_assistant() -> None:
    tracker = TurnHistoryTracker.from_request(
        {"messages": [{"role": "user", "content": "hi", "id": "u1"}]}
    )
    tracker.observe({"type": "token", "content": "hello"})
    tracker.observe(
        {
            "type": "state_snapshot",
            "data": {
                "messages": [
                    {"role": "user", "content": "hi", "id": "u1"},
                    {"role": "assistant", "content": "hello world", "id": "a1"},
                ]
            },
        }
    )

    texts = [_wire_text(item) for item in tracker.inputs]
    assert texts.count("hello") == 0
    assert any(text == "hello world" for text in texts)


def test_turn_tracker_does_not_duplicate_split_emoji_in_state_reply() -> None:
    tracker = TurnHistoryTracker.from_request(
        {"messages": [{"role": "user", "content": "hi", "id": "u1"}]}
    )
    tracker.observe({"type": "token", "content": "hello \ud83e"})
    tracker.observe({"type": "token", "content": "\udd16"})
    tracker.observe(
        {
            "type": "state_snapshot",
            "data": {
                "messages": [
                    {"role": "user", "content": "hi", "id": "u1"},
                    {"role": "assistant", "content": "hello \ud83e\udd16", "id": "a1"},
                ],
            },
        }
    )

    assert [_wire_text(item) for item in tracker.inputs] == ["hi", "hello 🤖"]


@pytest.mark.asyncio
async def test_backfill_queue_runs_one_job_at_a_time_and_dedupes() -> None:
    queue = HistoryBackfillQueue(max_pending=2)
    first_started = asyncio.Event()
    release_first = asyncio.Event()
    order: list[str] = []

    async def first() -> None:
        order.append("first:start")
        first_started.set()
        await release_first.wait()
        order.append("first:end")

    async def second() -> None:
        order.append("second")

    assert queue.enqueue("thr-1", first) is True
    assert queue.enqueue("thr-1", first) is True
    assert queue.enqueue("thr-2", second) is True
    assert queue.available_slots == 0
    assert queue.active_jobs == 2
    assert queue.contains("thr-1") is True
    await first_started.wait()
    assert order == ["first:start"]
    assert queue.available_slots == 1
    release_first.set()
    await asyncio.wait_for(queue._queue.join(), timeout=1)  # noqa: SLF001
    assert order == ["first:start", "first:end", "second"]
    assert queue.active_jobs == 0
    assert queue.available_slots == 2
    assert queue.contains("thr-1") is False
    await queue.close()


def _read_image_turn() -> list[Any]:
    """A user asks about an image; deepagents read_file attaches it in a synthetic HumanMessage."""
    from deepagents.middleware.filesystem import add_notification_metadata
    from langchain_core.messages import AIMessage, ToolMessage

    media = add_notification_metadata(
        HumanMessage(
            content_blocks=[{"type": "image", "base64": "AAAA", "mime_type": "image/png"}],
            id="media",
            additional_kwargs={"read_file_media_result": True},
        ),
        source="read_file_media",
        data={"path": "/cat.png", "tool_call_id": "t1"},
    )
    return [
        HumanMessage("what is in cat.png?", id="ask"),
        AIMessage(
            "",
            id="call",
            tool_calls=[{"id": "t1", "name": "read_file", "args": {"file_path": "/cat.png"}}],
        ),
        ToolMessage("Read image /cat.png", tool_call_id="t1", id="result"),
        media,
        AIMessage("It is a cat.", id="answer"),
    ]


def test_read_file_media_is_not_a_user_message() -> None:
    items = message_inputs(_read_image_turn())
    assert [(i.message_id, i.role) for i in items] == [
        ("ask", "human"),
        ("call", "ai"),
        ("result", "tool"),
        ("answer", "ai"),
    ]


def test_read_file_media_does_not_start_a_new_turn() -> None:
    tracker = TurnHistoryTracker()
    tracker.observe({"type": "state_snapshot", "data": {"messages": _read_image_turn()}})
    assert [i.message_id for i in tracker.inputs] == ["ask", "call", "result", "answer"]


def test_role_dict_media_is_recognized() -> None:
    media = {
        "role": "user",
        "content": "",
        "additional_kwargs": {"lc_source": "read_file_media"},
    }
    assert message_inputs([media]) == []
