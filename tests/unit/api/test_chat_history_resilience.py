"""History data errors are local to a row or block. Storage failures still propagate."""

from __future__ import annotations

import json
import sqlite3
import sys
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock

import pytest
from langchain_core.messages import (
    AIMessage,
    BaseMessage,
    HumanMessage,
    ToolMessage,
    message_to_dict,
)

from octop.api.routers.chat import serialize
from octop.infra.errors import ErrorCode, OctopError


def _page(*items: BaseMessage | str) -> tuple[list[dict[str, Any]], bool]:
    rows = [
        SimpleNamespace(
            seq=i + 10,
            message_json=item if isinstance(item, str) else json.dumps(message_to_dict(item)),
            created_at=1_700_000_000,
            turn_user_message_id=None,
        )
        for i, item in enumerate(items)
    ]
    server = Mock()
    server.services.thread_message_repo.page.return_value = rows, True
    result = serialize._load_projected_thread_messages(
        server, "agt", "thread", 25, offset=25, user=None
    )
    server.services.thread_message_repo.page.assert_called_once_with("thread", limit=25, offset=25)
    return result


def _tool(content: str, name: str = "read_file") -> ToolMessage:
    return ToolMessage(content=content, name=name, id="tool", tool_call_id="call")


def test_bad_row_preserves_order_pagination_and_log_privacy(
    caplog: pytest.LogCaptureFixture,
) -> None:
    messages, more = _page(
        HumanMessage(id="first", content="before"),
        '{"type":"private_token","data":{"content":"private body"}}',
        AIMessage(id="last", content="after"),
    )
    assert more
    assert [m["id"] for m in messages] == ["first", "last"]
    assert "thread_id=thread offset=25 seq=11 page_index=1 stage=row_decode" in caplog.text
    assert "exc_type=ValueError" in caplog.text
    assert "private" not in caplog.text
    assert all(r.exc_info is None for r in caplog.records)


def test_failed_serialization_affects_only_its_row(monkeypatch: pytest.MonkeyPatch) -> None:
    original = serialize._serialize_history_message

    def serialize_one(msg: BaseMessage, **kwargs: Any) -> Any:
        if msg.id == "bad":
            raise ValueError("private")
        return original(msg, **kwargs)

    monkeypatch.setattr(serialize, "_serialize_history_message", serialize_one)
    messages, more = _page(
        HumanMessage(id="bad", content="bad"), AIMessage(id="ok", content="keep")
    )
    assert more and [m["id"] for m in messages] == ["ok"]


@pytest.mark.parametrize(
    "error", [PermissionError(), MemoryError(), OctopError(ErrorCode.FORBIDDEN, "denied")]
)
def test_non_data_exceptions_propagate(error: Exception, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(serialize, "_serialize_history_message", Mock(side_effect=error))
    with pytest.raises(type(error)):
        _page(HumanMessage(content="hi"))


def test_storage_failure_propagates() -> None:
    server = Mock()
    server.services.thread_message_repo.page.side_effect = sqlite3.OperationalError("locked")
    with pytest.raises(sqlite3.OperationalError):
        serialize._load_projected_thread_messages(server, "agt", "thread", 25, user=None)


def test_invalid_uri_keeps_tool_output_and_valid_sibling_preview(
    caplog: pytest.LogCaptureFixture,
) -> None:
    bad = r'{"type":"file","source":{"type":"url","url":"file://C:\\private\\[cover].png"}}'
    good = '{"type":"image","source":{"type":"url","url":"file:///C:/cover.png","media_type":"image/png"}}'
    blocks = [
        {"type": "tool_result", "id": str(i), "output": value}
        for i, value in enumerate((bad, good))
    ]
    page = serialize._enrich_history_tool_media(
        [{"role": "tool", "content": blocks}], agent_id="agt"
    )
    one, two = page[0]["content"]
    assert one == blocks[0]
    assert json.loads(two["output"])["preview_url"].startswith("/api/agents/agt/media/preview?")
    assert "stage=tool_media" in caplog.text
    assert "private" not in caplog.text


def test_oversize_json_integer_preserves_text_and_next_tool_alias(
    caplog: pytest.LogCaptureFixture,
) -> None:
    limit = sys.get_int_max_str_digits()
    if not limit:
        pytest.skip("Python integer conversion limit disabled")
    giant = '{"v":' + "9" * max(4500, limit + 1) + "}"
    delivery = '{"type":"file","path":"C:/doc.pdf","octop_delivery":"send_file_to_user"}'
    messages, more = _page(
        giant,
        ToolMessage(content=giant, name="read_file", tool_call_id="other"),
        AIMessage(content="", tool_calls=[{"id": "call", "name": "DeferExecuteTool", "args": {}}]),
        _tool(delivery, "DeferExecuteTool"),
    )
    assert more and len(messages) == 3
    assert messages[0]["content"][0]["output"] == giant
    assert [m["content"][0]["name"] for m in messages[1:]] == ["send_file_to_user"] * 2
    assert "stage=tool_alias" in caplog.text and "999999" not in caplog.text


def test_nested_json_repairs_lone_surrogates_preserving_emoji(
    caplog: pytest.LogCaptureFixture,
) -> None:
    messages, _ = _page(
        _tool(r'{"type":"text","text":"\ud83d \ud83d\ude00 📚"}'),
        _tool(
            r'{"type":"file","path":"C:/report.txt","filename":"doc_\ud83d.txt","source":{"type":"url","url":"file:///C:/report.txt","media_type":"text/plain"}}',
            "send_file_to_user",
        ),
    )
    json.dumps(messages, ensure_ascii=False).encode("utf-8")
    assert json.loads(messages[0]["content"][0]["output"])["text"] == "� 😀 📚"
    assert any(b.get("filename") == "doc_�.txt" for b in messages[1]["content"])
    assert "stage=tool_media_utf8" in caplog.text
    assert "report" not in caplog.text
