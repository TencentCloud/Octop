"""tests/unit/test_message_build.py"""

from __future__ import annotations

import base64
import json
from pathlib import Path

import pytest
from octop_gateway.models import ImageContent, TextContent

from octop.infra.gateway.media.tool_media import iter_media_blocks
from octop.infra.gateway.process import (
    build_content,
    build_harness_request,
    content_from_parts,
)


def test_build_content_text_only():
    assert build_content(text="hello") == "hello"


def test_build_content_with_image_url():
    blocks = build_content(text="see", images=[{"type": "image", "url": "http://x"}])
    assert isinstance(blocks, list)
    assert blocks[0]["type"] == "text"
    assert blocks[1]["url"] == "http://x"


def test_build_content_with_image_data():
    payload = base64.b64encode(b"png-bytes").decode()
    blocks = build_content(
        text="see",
        images=[ImageContent(data=payload, mime_type="image/png")],
    )
    assert isinstance(blocks, list)
    img_block = blocks[1]
    assert img_block["type"] == "image_url"
    assert img_block["image_url"]["url"] == f"data:image/png;base64,{payload}"


def test_build_content_reads_media_backend_key(tmp_path: Path) -> None:
    from octop_gateway.media import FileSystemMediaBackend

    media_root = tmp_path / "media"
    media_root.mkdir()
    key = "inbound/photo.png"
    (media_root / "inbound").mkdir()
    (media_root / key).write_bytes(b"img")
    backend = FileSystemMediaBackend(str(media_root))

    blocks = build_content(
        text="see",
        images=[ImageContent(local_path=key, mime_type="image/png")],
        media_backend=backend,
    )
    assert isinstance(blocks, list)
    expected_b64 = base64.b64encode(b"img").decode()
    assert blocks[1]["type"] == "image_url"
    assert blocks[1]["image_url"]["url"] == f"data:image/png;base64,{expected_b64}"


def test_iter_media_blocks_from_json_string():
    blocks = iter_media_blocks(
        '{"type": "image", "source": {"type": "url", "url": "https://x/a.png"}}'
    )
    assert len(blocks) == 1
    assert blocks[0]["type"] == "image"


def test_content_from_parts_text_and_image():
    payload = content_from_parts(
        [TextContent(text="see"), ImageContent(url="http://x")],
    )
    assert isinstance(payload, list)
    assert payload[0]["text"] == "see"
    assert payload[1]["type"] == "image_url"
    assert payload[1]["image_url"]["url"] == "http://x"


@pytest.mark.parametrize("messages", [None, [{"role": "user", "content": "hello"}]])
def test_tool_ceiling_is_preserved_in_both_request_paths(
    messages: list[dict[str, object]] | None,
) -> None:
    request = build_harness_request(
        thread_id="t", user_id=1, source="test", text="hello", messages=messages, allowed_tools=[]
    )
    assert request["allowed_tools"] == []


def test_build_harness_request_with_messages_override():
    req = build_harness_request(
        thread_id="t1",
        user_id=1,
        source="cron",
        messages=[{"role": "user", "content": "ping"}],
    )
    assert req["messages"] == [{"role": "user", "content": "ping"}]
    assert req["thread_id"] == "t1"


@pytest.mark.parametrize(
    "messages",
    [None, [{"role": "user", "content": "hello"}]],
    ids=["content-branch", "messages-branch"],
)
def test_build_harness_request_snapshots_extensions_in_both_paths(
    messages: list[dict[str, object]] | None,
) -> None:
    extensions = {"context": {"values": ["读数", 1, True, None]}}
    req = build_harness_request(
        thread_id="t1",
        user_id=1,
        source="dashboard/ws",
        text="hello",
        messages=messages,
        extensions=extensions,
    )

    snapshot = req["configurable"]["octop_extensions"]
    assert snapshot == extensions
    assert snapshot is not extensions
    assert snapshot["context"] is not extensions["context"]
    assert snapshot["context"]["values"] is not extensions["context"]["values"]
    extensions["context"]["values"].append("changed")
    assert snapshot == {"context": {"values": ["读数", 1, True, None]}}


def test_build_harness_request_distinguishes_missing_and_null_extensions() -> None:
    missing = build_harness_request(
        thread_id="t1",
        user_id=1,
        source="dashboard/ws",
        text="hello",
    )
    explicit = build_harness_request(
        thread_id="t1",
        user_id=1,
        source="dashboard/ws",
        text="hello",
        extensions=None,
    )

    assert "octop_extensions" not in missing.get("configurable", {})
    assert "octop_extensions" in explicit["configurable"]
    assert explicit["configurable"]["octop_extensions"] is None
    serialized = json.dumps(explicit["configurable"], allow_nan=False)
    assert json.loads(serialized)["octop_extensions"] is None


def test_build_harness_request_stores_dashboard_message_id() -> None:
    from langchain_core.messages import HumanMessage

    req = build_harness_request(
        thread_id="t1",
        user_id=1,
        source="dashboard/ws",
        text="画一张图",
        message_id="1710000000000-ab12cd",
    )
    message = req["messages"][0]
    assert isinstance(message, HumanMessage)
    assert message.id == "1710000000000-ab12cd"
    assert message.content == "画一张图"
    assert message.additional_kwargs["octop_author_user_id"] == 1


def test_overwrite_last_user_text_keeps_message_id() -> None:
    from langchain_core.messages import HumanMessage

    from octop.infra.gateway.process.processor import _overwrite_last_user_text

    request = {
        "messages": [HumanMessage(content="原话", id="1710000000000-ab12cd")],
    }
    _overwrite_last_user_text(request, "改写后的计划指令")
    message = request["messages"][0]
    assert isinstance(message, HumanMessage)
    assert message.id == "1710000000000-ab12cd"
    assert message.content == "改写后的计划指令"


def test_build_harness_request_marks_auto_route() -> None:
    req = build_harness_request(
        thread_id="t1",
        user_id=1,
        source="web",
        text="hello",
        model="p/a",
        auto_route=True,
    )

    assert req["configurable"]["octop_auto_route"] is True
    assert "octop_api_user" not in req["configurable"]


def test_build_harness_request_stamps_confirmed_api_user() -> None:
    confirmed = build_harness_request(
        thread_id="t1",
        user_id=7,
        source="dashboard/ws",
        text="hello",
        api_user_id=42,
    )
    im = build_harness_request(
        thread_id="t1",
        user_id=7,
        source="feishu/ch",
        text="hello",
    )

    assert confirmed["user"] == "7"
    assert confirmed["configurable"]["octop_api_user"] == 42
    assert "configurable" not in im or "octop_api_user" not in im.get("configurable", {})


@pytest.mark.asyncio
async def test_block_to_content_part_base64_image():
    from tests.support.fakes import FakeHarnessAgent

    from octop.infra.gateway.media.tool_media import block_to_content_part

    part = await block_to_content_part(
        {
            "type": "image",
            "source": {"type": "base64", "data": "aGVsbG8=", "media_type": "image/png"},
        },
        workspace=FakeHarnessAgent().workspace,
    )
    assert isinstance(part, ImageContent)
    assert part.data == "aGVsbG8="
    assert part.mime_type == "image/png"
