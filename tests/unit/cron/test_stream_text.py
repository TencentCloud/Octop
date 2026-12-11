"""Terminal and multi-tool boundaries for cron-only text filtering."""

from collections.abc import AsyncIterator
from typing import Any

import pytest

from octop.infra.cron.stream_text import withhold_pretool_stream_chunks
from octop.infra.gateway.session_execution import CronRunCancelled


@pytest.mark.parametrize("terminal", ["error", "hitl_required"])
@pytest.mark.asyncio
async def test_terminal_chunk_drops_pending_text_and_closes_producer(terminal: str) -> None:
    closed = False

    async def source() -> AsyncIterator[dict[str, Any]]:
        nonlocal closed
        try:
            yield {"type": "token", "content": "unconfirmed"}
            yield {"type": terminal, "message": "original detail"}
            pytest.fail("terminal events must stop consuming the source")
        finally:
            closed = True

    assert [event async for event in withhold_pretool_stream_chunks(source())] == [
        {"type": terminal, "message": "original detail"}
    ]
    assert closed


@pytest.mark.asyncio
async def test_cancel_checks_the_input_even_when_no_text_has_been_published() -> None:
    closed = False
    seen = 0

    async def source() -> AsyncIterator[dict[str, Any]]:
        nonlocal closed
        try:
            for value in ("one", "two", "three"):
                yield {"type": "token", "content": value}
        finally:
            closed = True

    def check_cancelled() -> None:
        nonlocal seen
        seen += 1
        if seen == 2:
            raise CronRunCancelled()

    with pytest.raises(CronRunCancelled):
        async for _event in withhold_pretool_stream_chunks(
            source(), check_cancelled=check_cancelled
        ):
            pytest.fail("buffered preamble must not have been published")
    assert closed


@pytest.mark.asyncio
async def test_mixed_batch_drops_preamble_and_keeps_next_answer() -> None:
    async def source() -> AsyncIterator[dict[str, Any]]:
        yield {"type": "token", "content": "mixed preamble"}
        yield {"type": "tool_call_chunk", "name": "ask_", "id": "a", "index": 0}
        yield {"type": "tool_call_chunk", "name": "agent", "index": 0}
        yield {"type": "tool_call_chunk", "name": "current_time", "id": "b", "index": 1}
        yield {
            "type": "tool_result",
            "messages": [
                {"type": "tool", "name": "ask_agent", "tool_call_id": "a"},
                {"type": "tool", "name": "current_time", "tool_call_id": "b"},
            ],
        }
        yield {"type": "reasoning", "content": "reasoning event"}
        yield {"type": "delta", "text": "final"}
        yield {"type": "usage", "usage": {"input_tokens": 2}}

    events = [event async for event in withhold_pretool_stream_chunks(source())]
    assert [event["type"] for event in events].count("tool_call_chunk") == 3
    assert [event for event in events if event["type"] in {"token", "delta"}] == [
        {"type": "delta", "text": "final"}
    ]
    assert {"tool_result", "usage", "reasoning"} <= {event["type"] for event in events}
