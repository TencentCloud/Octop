"""Tests for compaction event extraction, deduplication, and /compact trajectory recording."""

from __future__ import annotations

from collections.abc import AsyncIterator
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from octop.infra.gateway.process.compaction_event import (
    compacted_chunk_from_stream_chunk,
    compaction_dedupe_key,
)
from octop.infra.gateway.process.stream_project import _project_chunks
from octop.infra.gateway.slash.ctx import SlashCtx
from octop.infra.gateway.slash.handlers.composite import cmd_compact


def test_compacted_chunk_from_state_update_bridge() -> None:
    chunk = {
        "type": "state_update",
        "node": "model",
        "data": {
            "_summarization_event": {
                "cutoff_index": 12,
                "cutoff_message_id": "m-12",
                "created_at_index": 18,
                "summary_message": SimpleNamespace(content="Summarized earlier context."),
                "file_path": "/.octop/conversation_history/t1.md",
            }
        },
    }
    derived = compacted_chunk_from_stream_chunk(chunk)
    assert derived == {
        "type": "compacted",
        "node": "model",
        "summarized_count": 12,
        "preserved_count": 6,
        "removed_tokens": 0,
        "summary": "Summarized earlier context.",
        "file_path": "/.octop/conversation_history/t1.md",
        "cutoff_message_id": "m-12",
    }
    assert compaction_dedupe_key(derived) == (12, "m-12")


def test_compacted_chunk_ignores_plain_state_update() -> None:
    assert (
        compacted_chunk_from_stream_chunk({"type": "state_update", "data": {"messages": []}})
        is None
    )


@pytest.mark.asyncio
async def test_project_chunks_deduplicates_native_and_bridge_compaction() -> None:
    async def _chunks() -> AsyncIterator[dict[str, Any]]:
        yield {
            "type": "state_update",
            "node": "model",
            "data": {
                "_summarization_event": {
                    "cutoff_index": 10,
                    "cutoff_message_id": "m-10",
                    "created_at_index": 14,
                    "summary_message": {"content": "bridge summary"},
                    "file_path": "/.octop/history/t1.md",
                }
            },
        }
        yield {
            "type": "compacted",
            "node": "model",
            "summarized_count": 10,
            "preserved_count": 4,
            "removed_tokens": 0,
            "summary": "native summary",
            "file_path": "/.octop/history/t1.md",
            "cutoff_message_id": "m-10",
        }

    observed: list[dict[str, Any]] = []

    async def _observer(chunk: dict[str, Any]) -> None:
        observed.append(chunk)

    agent_manager = MagicMock()
    async for _ev in _project_chunks(
        _chunks(),
        agent_manager=agent_manager,
        agent_id="a1",
        locale="en",
        usage_tracker=None,
        history_tracker=None,
        projection_state=None,
        hitl_coordinator=None,
        hitl_ctx=None,
        chunk_observer=_observer,
    ):
        pass

    compacted = [item for item in observed if item.get("type") == "compacted"]
    assert len(compacted) == 1
    assert compacted[0]["summarized_count"] == 10
    assert compacted[0]["cutoff_message_id"] == "m-10"


@pytest.mark.asyncio
async def test_cmd_compact_records_compacted_trajectory_event() -> None:
    trajectory = MagicMock()
    harness = MagicMock()
    harness.acompact_conversation = AsyncMock(
        return_value=SimpleNamespace(
            ok=True,
            reason="ok",
            summarized_count=8,
            preserved_count=3,
            removed_tokens=1500,
            file_path="/.octop/history/t1.md",
            display_path="history/t1.md",
        )
    )
    agent_manager = MagicMock()
    agent_manager.get_agent.return_value = harness
    agent_manager.model_ref_allowed_for_user.return_value = True
    agent_manager.resolve_context_max_tokens.return_value = 128_000

    agent_repo = MagicMock()
    agent_repo.get.return_value = SimpleNamespace(config_json='{"enable_trajectory": true}')

    thread_registry = MagicMock()
    thread_registry.get_bound_thread_id.return_value = "thr-123456"

    ctx = SlashCtx(
        agent_id="a1",
        user_id=1,
        channel_type="dashboard",
        session_key="a1:dashboard:1:dm",
        thread_registry=thread_registry,
        agent_repo=agent_repo,
        agent_manager=agent_manager,
        locale="en",
        model_ref="openai/gpt-4o",
        trajectory_service=trajectory,
    )
    dispatcher = MagicMock()
    dispatcher.get_thread_model_override.return_value = None
    sink = MagicMock()
    sink.text = AsyncMock()

    await cmd_compact(dispatcher, MagicMock(), ctx, sink)

    trajectory.observe_chunk.assert_called_once_with(
        "a1",
        "thr-123456",
        {
            "type": "compacted",
            "summarized_count": 8,
            "preserved_count": 3,
            "removed_tokens": 1500,
            "summary": "compacted 8 messages",
            "file_path": "/.octop/history/t1.md",
        },
    )
