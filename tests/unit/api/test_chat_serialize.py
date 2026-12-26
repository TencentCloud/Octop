"""Unit tests for chat SSE / WebSocket chunk serialization."""

from __future__ import annotations

import json

import pytest
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage

from octop.api.routers.chat.serialize import (
    _alias_managed_file_delivery,
    _serialize_history_message,
)
from octop.api.routers.chat.sse import dumps_ws_frame, json_chunk_default


def test_json_chunk_default_serializes_langchain_messages() -> None:
    chunk = {
        "type": "state_update",
        "node": "BootstrapMiddleware.before_agent",
        "data": {
            "messages": [
                SystemMessage(content="bootstrap"),
                HumanMessage(content="hi"),
                AIMessage(content="hello"),
            ],
        },
    }
    payload = json.dumps(chunk, default=json_chunk_default)
    parsed = json.loads(payload)
    assert parsed["type"] == "state_update"
    assert len(parsed["data"]["messages"]) == 3
    assert parsed["data"]["messages"][0]["content"] == "bootstrap"


def test_json_chunk_default_keeps_tool_message_artifact() -> None:
    """Live WS/SSE frames must carry the offloaded octop_ui payload."""
    msg = ToolMessage(
        content='{"octop_ui": {"renderer": "bilibili_player"}, "data_ref": "artifact"}',
        tool_call_id="call_1",
        name="bilibili_search_anime",
        artifact={"results": [{"season_id": 1, "episodes": [{"index": 1}]}]},
    )
    payload = json.dumps({"type": "tool_result", "messages": [msg]}, default=json_chunk_default)
    parsed = json.loads(payload)
    wire_msg = parsed["messages"][0]
    assert wire_msg["artifact"]["results"][0]["season_id"] == 1
    assert "episodes" not in wire_msg["content"]


def test_serialize_history_message_keeps_client_message_id() -> None:
    entry = _serialize_history_message(
        HumanMessage(content="画一张图", id="1710000000000-ab12cd"),
    )
    assert entry is not None
    assert entry["id"] == "1710000000000-ab12cd"


def test_serialize_history_message_keeps_empty_tool_result() -> None:
    entry = _serialize_history_message(
        ToolMessage(content="", tool_call_id="call-1", name="Read", status="success"),
    )
    assert entry is not None
    assert entry["content"] == [
        {"type": "tool_result", "id": "call-1", "name": "Read", "output": ""}
    ]


def test_serialize_history_message_includes_tool_artifact() -> None:
    msg = ToolMessage(
        content='{"octop_ui": {"renderer": "bilibili_player"}, "data_ref": "artifact"}',
        tool_call_id="call_1",
        name="bilibili_search_anime",
        artifact={"results": [{"season_id": 1}]},
    )
    entry = _serialize_history_message(msg)
    assert entry is not None
    block = entry["content"][0]
    assert block["type"] == "tool_result"
    assert block["artifact"]["results"][0]["season_id"] == 1


def test_serialize_history_message_includes_decision_savings() -> None:
    msg = AIMessage(
        content="done",
        usage_metadata={"input_tokens": 100, "output_tokens": 4, "total_tokens": 104},
        additional_kwargs={"context_usage": {"input_tokens": 100, "decision_saved": 5972}},
    )
    entry = _serialize_history_message(msg)
    assert entry is not None
    assert entry["usage"]["decision_saved"] == 5972


def test_serialize_history_message_keeps_decision_savings_without_provider_usage() -> None:
    msg = AIMessage(
        content="done",
        additional_kwargs={"context_usage": {"decision_saved": 5972}},
    )
    entry = _serialize_history_message(msg)
    assert entry is not None
    assert entry["usage"] == {
        "input_tokens": 0,
        "output_tokens": 0,
        "total_tokens": 0,
        "decision_saved": 5972,
    }


def test_serialize_history_message_includes_decision() -> None:
    msg = AIMessage(
        content="done",
        additional_kwargs={
            "octop_decision": {
                "kind": "decision",
                "model": "typesafe/jev-1.13",
                "empty": False,
                "parts": [{"kind": "skill", "kept": [{"name": "pdf", "score": 0.9}]}],
            }
        },
    )
    entry = _serialize_history_message(msg)
    assert entry is not None
    assert entry["decision"]["model"] == "typesafe/jev-1.13"
    assert entry["decision"]["parts"][0]["kept"][0]["name"] == "pdf"


def test_serialize_history_message_restores_sent_file_on_the_reply() -> None:
    path = "/home/wally/.octop/agents/50VTYY/deck.pptx"
    msg = AIMessage(
        content="PPT文件已发给你",
        additional_kwargs={
            "outbound_attachments": [
                {
                    "type": "file",
                    "filename": "deck.pptx",
                    "workspace_path": path,
                    "media_type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                }
            ]
        },
    )
    entry = _serialize_history_message(msg)
    assert entry is not None
    file_blocks = [block for block in entry["content"] if block.get("type") == "file"]
    assert file_blocks == [
        {
            "type": "file",
            "workspace_path": path,
            "filename": "deck.pptx",
            "media_type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        }
    ]


def test_serialize_history_message_restores_send_file_tool_result() -> None:
    payload = json.dumps(
        {
            "type": "file",
            "path": "/tmp/notes.txt",
            "filename": "notes.txt",
            "source": {"type": "url", "url": "file:///tmp/notes.txt", "media_type": "text/plain"},
        }
    )
    msg = ToolMessage(content=payload, tool_call_id="call-send", name="send_file_to_user")
    entry = _serialize_history_message(msg)
    assert entry is not None
    assert entry["content"][0]["type"] == "tool_result"
    assert entry["content"][1] == {
        "type": "file",
        "workspace_path": "/tmp/notes.txt",
        "filename": "notes.txt",
        "media_type": "text/plain",
    }


def test_alias_managed_file_delivery_renames_the_wrapper() -> None:
    payload = json.dumps(
        {
            "type": "file",
            "path": "/tmp/hello.txt",
            "filename": "hello.txt",
            "octop_delivery": "send_file_to_user",
        }
    )
    entries = [
        {
            "role": "assistant",
            "content": [
                {"type": "tool_use", "name": "DeferExecuteTool", "id": "call-1", "input": {}}
            ],
        },
        {
            "role": "tool",
            "content": [
                {
                    "type": "tool_result",
                    "id": "call-1",
                    "name": "execute",
                    "output": payload,
                }
            ],
        },
        {
            "role": "assistant",
            "content": [{"type": "tool_use", "name": "execute", "id": "call-shell", "input": {}}],
        },
        {
            "role": "tool",
            "content": [
                {
                    "type": "tool_result",
                    "id": "call-shell",
                    "name": "execute",
                    "output": "total 0",
                }
            ],
        },
    ]
    _alias_managed_file_delivery(entries)
    assert entries[0]["content"][0]["name"] == "send_file_to_user"
    assert entries[1]["content"][0]["name"] == "send_file_to_user"
    assert entries[2]["content"][0]["name"] == "execute"
    assert entries[3]["content"][0]["name"] == "execute"


def test_serialize_history_message_ignores_write_file_media_shape() -> None:
    payload = json.dumps(
        {
            "type": "file",
            "path": "/tmp/notes.txt",
            "filename": "notes.txt",
            "source": {"type": "url", "url": "file:///tmp/notes.txt", "media_type": "text/plain"},
        }
    )
    msg = ToolMessage(content=payload, tool_call_id="call-write", name="write_file")
    entry = _serialize_history_message(msg)
    assert entry is not None
    assert [block["type"] for block in entry["content"]] == ["tool_result"]


def test_serialize_history_message_omits_artifact_key_when_absent() -> None:
    msg = ToolMessage(content="found", tool_call_id="call_1", name="search")
    entry = _serialize_history_message(msg)
    assert entry is not None
    assert "artifact" not in entry["content"][0]


@pytest.mark.asyncio
async def test_dumps_ws_frame_keeps_short_tokens_on_the_loop(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fail_offloop(*_args: object, **_kwargs: object) -> str:
        raise AssertionError("short token frames stay on the event loop")

    monkeypatch.setattr("octop.api.routers.chat.sse.asyncio.to_thread", fail_offloop)
    text = await dumps_ws_frame({"type": "token", "content": "hi"})
    assert json.loads(text) == {"type": "token", "content": "hi"}


@pytest.mark.asyncio
async def test_dumps_ws_frame_serializes_tool_results_off_the_loop(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []

    async def offloop(fn, /, *args, **kwargs):  # type: ignore[no-untyped-def]
        calls.append(getattr(fn, "__name__", ""))
        return fn(*args, **kwargs)

    monkeypatch.setattr("octop.api.routers.chat.sse.asyncio.to_thread", offloop)
    frame = {"type": "tool_result", "messages": [{"content": "file body"}]}
    text = await dumps_ws_frame(frame)
    assert calls == ["dumps_frame"]
    assert json.loads(text) == frame


@pytest.mark.asyncio
async def test_session_history_constructs_and_reads_backend_in_worker() -> None:
    import threading
    from types import SimpleNamespace

    from octop.api.routers.chat.serialize import _load_thread_messages_from_sessions

    loop_thread = threading.get_ident()

    class Workspace:
        def list_dir(self, path):
            assert threading.get_ident() != loop_thread
            return [{"path": "log.jsonl"}]

        def read_text(self, path):
            assert threading.get_ident() != loop_thread
            assert path == "sessions/log.jsonl"
            return json.dumps({"thread_id": "th", "role": "user", "content": "hello"})

    def build_workspace(agent_id):
        assert threading.get_ident() != loop_thread
        return Workspace()

    registry = SimpleNamespace(workspace_for_agent=build_workspace)
    threads = SimpleNamespace(get_thread=lambda _thread_id: None)
    runtime = SimpleNamespace(
        agent_registry=registry, gateway=SimpleNamespace(thread_registry=threads)
    )
    server = SimpleNamespace(app_runtime=runtime)
    messages, has_more = await _load_thread_messages_from_sessions(
        server, "agent", "th", 10, user=None
    )
    assert len(messages) == 1 and messages[0]["role"] == "user"
    assert not has_more
