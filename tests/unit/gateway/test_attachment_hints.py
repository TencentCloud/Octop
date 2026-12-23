"""Unit tests for inbound attachment LLM hints."""

from __future__ import annotations

import base64
import io
import tempfile
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from deepagents.backends.local_shell import LocalShellBackend
from langchain_core.messages import HumanMessage
from octop_gateway.models import FileContent, ImageContent, InboundMessage, TextContent
from octop_harness.backends.workspace import BackendWorkspace
from PIL import Image

from octop.api.routers.chat.models import ChatTurnBody
from octop.api.routers.chat.serialize import _serialize_history_message
from octop.api.routers.chat.turn import (
    COMPOSER_CTX_KEY,
    INBOUND_ATTACHMENTS_KEY,
    build_dashboard_inbound,
    content_parts_from_dashboard_turn,
)
from octop.infra.gateway.media.attachment_hints import (
    VISION_MAX_BYTES,
    VISION_SAFE_MAX_SIDE,
    format_attachment_path_hint,
    hints_from_content_parts,
    inbound_attachments_from_parts,
    materialize_image_part,
)
from octop.infra.gateway.media.inbound_store import (
    resolve_inbound_attachment_path,
    write_inbound,
)
from octop.infra.gateway.media.ingress import AgentBackedMediaBackend
from octop.infra.gateway.process.harness_request import build_content_from_message
from octop.infra.gateway.process.processor import GlobalProcessor
from octop.infra.gateway.slash.dispatcher import SlashDispatcher
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.gateway.ws import WS_CHANNEL_ID


def _workspace(root: str) -> BackendWorkspace:
    backend = LocalShellBackend(root_dir=root, virtual_mode=False)
    return BackendWorkspace(backend, root)


def _big_noise_png() -> bytes:
    """A real PNG large enough to exceed :data:`VISION_MAX_BYTES` (Pillow-decodable)."""
    img = Image.effect_noise((2048, 2048), 100).convert("RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _tiny_png() -> bytes:
    """A small solid-color PNG (compression must leave it byte-identical)."""
    img = Image.new("RGB", (64, 64), (200, 40, 90))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _jpeg(size: tuple[int, int]) -> bytes:
    img = Image.new("RGB", size, (12, 80, 160))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return buf.getvalue()


def _long_side(data: bytes) -> int:
    with Image.open(io.BytesIO(data)) as img:
        return max(img.size)


def test_hints_from_file_content() -> None:
    parts = [
        TextContent(text="summarize"),
        FileContent(
            filename="report.pdf",
            mime_type="application/pdf",
            local_path="dingtalk/ch1/123_report.pdf",
            size=1024,
        ),
        ImageContent(url="http://example.com/x.png"),
    ]
    hints = hints_from_content_parts(parts)
    assert len(hints) == 1
    assert "inbound/dingtalk/ch1/123_report.pdf" in hints[0]


@pytest.mark.asyncio
async def test_hints_from_file_content_with_workspace_resolve_path() -> None:
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = _workspace(ws_dir)
        stored = await write_inbound(
            workspace,
            b"%PDF-1.4",
            filename="report.pdf",
            media_type="application/pdf",
        )
        parts = [
            FileContent(
                filename="report.pdf",
                mime_type="application/pdf",
                local_path=stored.path,
                size=1024,
            ),
        ]
        hints = hints_from_content_parts(parts, workspace=workspace)
        resolved = resolve_inbound_attachment_path(workspace, stored.path)
        assert len(hints) == 1
        assert f"Workspace path: {resolved}" in hints[0] or f"工作区路径：{resolved}" in hints[0]
        assert resolved.replace("\\", "/").endswith(f"/{stored.path}")
        # Must not invent a host root_dir prefix beyond the workspace itself.
        # Canonicalize ws_dir: tempfile may yield an 8.3 short path on Windows
        # while the resolved attachment path uses the long form.
        ws_root = str(Path(ws_dir).resolve()).replace("\\", "/")
        assert resolved.replace("\\", "/").startswith(ws_root)


def test_format_pdf_hint() -> None:
    text = format_attachment_path_hint(
        filename="a.pdf",
        path="inbound/x.pdf",
        media_type="application/pdf",
    )
    assert "pdf" in text.lower()
    assert "[附件]" in text or "Attachment" in text


@pytest.mark.asyncio
async def test_materialize_image_part_from_workspace_path() -> None:
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = _workspace(ws_dir)
        stored = await write_inbound(
            workspace,
            b"png-bytes",
            filename="shot.png",
            media_type="image/png",
        )
        backend = AgentBackedMediaBackend(workspace)
        part = ImageContent(local_path=stored.path, mime_type="image/png")
        block = await materialize_image_part(part, media_backend=backend, workspace=workspace)
        assert block is not None
        assert block["type"] == "image_url"
        assert block["workspace_path"] == stored.path
        assert block["image_url"]["url"] == f"workspace://{stored.path}"
        # Bytes are rematerialized only at model-call time.
        from octop.infra.gateway.media.attachment_hints import expand_workspace_image_ref

        expanded = await expand_workspace_image_ref(block, workspace=workspace)
        url = expanded["image_url"]["url"]
        assert url.startswith("data:image/png;base64,")
        assert base64.b64decode(url.split(",", 1)[1]) == b"png-bytes"


@pytest.mark.asyncio
async def test_file_typed_image_path_still_materializes_via_content_parts() -> None:
    """Dashboard mis-tagged type:file with image mime → ImageContent → vision."""
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = _workspace(ws_dir)
        stored = await write_inbound(
            workspace,
            b"png-bytes",
            filename="paste.png",
            media_type="image/png",
        )
        turn = ChatTurnBody(
            text="what",
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "what"},
                        {
                            "type": "file",
                            "workspace_path": stored.path,
                            "filename": "paste.png",
                            "media_type": "image/png",
                        },
                    ],
                }
            ],
        )
        parts = content_parts_from_dashboard_turn(turn)
        assert any(isinstance(p, ImageContent) for p in parts)
        backend = AgentBackedMediaBackend(workspace)
        from octop_gateway.models import InboundMessage

        msg = InboundMessage(
            channel_id=WS_CHANNEL_ID,
            channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
            content=parts,
        )
        content = await build_content_from_message(msg, media_backend=backend)
        assert isinstance(content, list)
        img = next(b for b in content if b.get("type") == "image_url")
        assert img["image_url"]["url"].startswith("workspace://")
        assert img["workspace_path"] == stored.path
        from octop.infra.gateway.media.attachment_hints import expand_workspace_image_ref

        expanded = await expand_workspace_image_ref(img, workspace=workspace)
        assert base64.b64decode(expanded["image_url"]["url"].split(",", 1)[1]) == b"png-bytes"


@pytest.mark.asyncio
async def test_oversized_undecodable_image_stays_path_ref_until_expand() -> None:
    """Undecodable oversized bytes stay a path ref; expand degrades to a path hint."""
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = _workspace(ws_dir)
        big = b"x" * (VISION_MAX_BYTES + 1)
        stored = await write_inbound(
            workspace,
            big,
            filename="huge.png",
            media_type="image/png",
        )
        backend = AgentBackedMediaBackend(workspace)
        part = ImageContent(local_path=stored.path, mime_type="image/png", size=len(big))
        block = await materialize_image_part(part, media_backend=backend, workspace=workspace)
        assert block is not None
        assert block["type"] == "image_url"
        assert block["workspace_path"] == stored.path
        from octop.infra.gateway.media.attachment_hints import expand_workspace_image_ref

        expanded = await expand_workspace_image_ref(block, workspace=workspace)
        assert expanded["type"] == "text"
        hint = expanded["text"].replace("\\", "/")
        assert stored.path.replace("\\", "/") in hint or "inbound/" in hint


@pytest.mark.asyncio
async def test_oversized_image_is_compressed_on_expand() -> None:
    """A real oversized PNG stays a path ref; rematerialize downscales for vision."""
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = _workspace(ws_dir)
        big = _big_noise_png()
        assert len(big) > VISION_MAX_BYTES
        stored = await write_inbound(
            workspace,
            big,
            filename="huge.png",
            media_type="image/png",
        )
        backend = AgentBackedMediaBackend(workspace)
        part = ImageContent(local_path=stored.path, mime_type="image/png", size=len(big))
        block = await materialize_image_part(part, media_backend=backend, workspace=workspace)
        assert block is not None
        assert block["type"] == "image_url"
        assert block["image_url"]["url"].startswith("workspace://")
        assert block["workspace_path"] == stored.path
        from octop.infra.gateway.media.attachment_hints import expand_workspace_image_ref

        expanded = await expand_workspace_image_ref(block, workspace=workspace)
        url = expanded["image_url"]["url"]
        assert url.startswith("data:image/jpeg;base64,")
        assert len(base64.b64decode(url.split(",", 1)[1])) <= VISION_MAX_BYTES


@pytest.mark.asyncio
async def test_oversized_image_in_data_branch_is_compressed() -> None:
    """Oversized base64-embedded image (``part.data``) is compressed before inlining."""
    big = _big_noise_png()
    part = ImageContent(data=base64.b64encode(big).decode(), mime_type="image/png")
    block = await materialize_image_part(part, media_backend=None)
    assert block is not None
    assert block["type"] == "image_url"
    url = block["image_url"]["url"]
    assert url.startswith("data:image/jpeg;base64,")
    assert len(base64.b64decode(url.split(",", 1)[1])) <= VISION_MAX_BYTES


@pytest.mark.asyncio
async def test_small_image_is_path_ref_then_byte_identical_on_expand() -> None:
    """Images under the limit stay path refs; expand returns original bytes."""
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = _workspace(ws_dir)
        small = _tiny_png()
        stored = await write_inbound(
            workspace,
            small,
            filename="tiny.png",
            media_type="image/png",
        )
        backend = AgentBackedMediaBackend(workspace)
        part = ImageContent(local_path=stored.path, mime_type="image/png", size=len(small))
        block = await materialize_image_part(part, media_backend=backend, workspace=workspace)
        assert block is not None
        assert block["type"] == "image_url"
        assert block["image_url"]["url"].startswith("workspace://")
        from octop.infra.gateway.media.attachment_hints import expand_workspace_image_ref

        expanded = await expand_workspace_image_ref(block, workspace=workspace)
        url = expanded["image_url"]["url"]
        assert base64.b64decode(url.split(",", 1)[1]) == small


@pytest.mark.asyncio
async def test_image_at_safe_edge_stays_byte_identical() -> None:
    """A photo already inside the shared provider edge is not re-encoded."""
    raw = _jpeg((VISION_SAFE_MAX_SIDE, 8))
    assert len(raw) <= VISION_MAX_BYTES
    part = ImageContent(data=base64.b64encode(raw).decode(), mime_type="image/jpeg")
    block = await materialize_image_part(part, media_backend=None)
    assert block is not None
    url = block["image_url"]["url"]
    assert base64.b64decode(url.split(",", 1)[1]) == raw


@pytest.mark.asyncio
async def test_inline_long_screenshot_is_fitted_to_safe_edge() -> None:
    """A small-file long screenshot is scaled before it is inlined."""
    raw = _jpeg((64, VISION_SAFE_MAX_SIDE + 1000))
    assert len(raw) <= VISION_MAX_BYTES
    part = ImageContent(data=base64.b64encode(raw).decode(), mime_type="image/jpeg")
    block = await materialize_image_part(part, media_backend=None)
    assert block is not None
    fitted = base64.b64decode(block["image_url"]["url"].split(",", 1)[1])
    assert len(fitted) <= VISION_MAX_BYTES
    assert _long_side(fitted) <= VISION_SAFE_MAX_SIDE


@pytest.mark.asyncio
async def test_long_screenshot_refit_on_expand_keeps_stored_bytes() -> None:
    """History replays the original file; only the outgoing request is scaled."""
    raw = _jpeg((64, VISION_SAFE_MAX_SIDE + 1000))
    assert len(raw) <= VISION_MAX_BYTES
    with tempfile.TemporaryDirectory() as ws_dir:
        workspace = _workspace(ws_dir)
        stored = await write_inbound(
            workspace,
            raw,
            filename="long.jpg",
            media_type="image/jpeg",
        )
        backend = AgentBackedMediaBackend(workspace)
        part = ImageContent(local_path=stored.path, mime_type="image/jpeg", size=len(raw))
        block = await materialize_image_part(part, media_backend=backend, workspace=workspace)
        assert block is not None
        assert block["image_url"]["url"].startswith("workspace://")
        from octop.infra.gateway.media.attachment_hints import expand_workspace_image_ref

        expanded = await expand_workspace_image_ref(block, workspace=workspace)
        fitted = base64.b64decode(expanded["image_url"]["url"].split(",", 1)[1])
        assert len(fitted) <= VISION_MAX_BYTES
        assert _long_side(fitted) <= VISION_SAFE_MAX_SIDE
        assert await workspace.adownload_bytes(stored.path) == raw


def test_inbound_attachments_from_parts() -> None:
    parts = [
        TextContent(text="see"),
        ImageContent(local_path="inbound/01KWB9MG2Z570P7QB367KDJ75R.png", mime_type="image/png"),
        FileContent(
            local_path="inbound/01KWB9MG2Z570P7QB367KDJ75R.pdf",
            filename="report.pdf",
            mime_type="application/pdf",
        ),
    ]
    extracted = inbound_attachments_from_parts(parts)
    assert len(extracted) == 2
    assert extracted[0]["kind"] == "image"
    assert extracted[0]["workspace_path"] == "inbound/01KWB9MG2Z570P7QB367KDJ75R.png"
    assert "file_id" not in extracted[0]
    assert extracted[1]["kind"] == "file"


def test_build_dashboard_inbound_uses_content_parts_not_messages_meta() -> None:
    from octop.api.routers.chat.turn import PreparedDashboardTurn

    parts = [
        TextContent(text="hi"),
        FileContent(
            local_path="inbound/x.pdf",
            filename="x.pdf",
            mime_type="application/pdf",
        ),
    ]
    prepared = PreparedDashboardTurn(
        thread_id="t1",
        session_key="sk",
        mcp_servers=None,
        skills=None,
        model_ref=None,
        inbound_content=parts,
        composer_context={"skills": ["pdf"]},
        inbound_attachments=inbound_attachments_from_parts(parts),
    )
    inbound = build_dashboard_inbound(
        agent_id="agent-1",
        user_id=1,
        prepared=prepared,
        turn=ChatTurnBody(text="hi"),
        ws_connection_id="conn",
    )
    assert "messages" not in inbound.metadata
    assert "client_message_id" not in inbound.metadata
    assert inbound.metadata[COMPOSER_CTX_KEY] == {"skills": ["pdf"]}
    assert INBOUND_ATTACHMENTS_KEY in inbound.metadata
    assert any(isinstance(p, FileContent) for p in inbound.content)


def test_build_dashboard_inbound_keeps_client_message_id() -> None:
    from octop.api.routers.chat.turn import PreparedDashboardTurn, client_message_id_from_turn

    prepared = PreparedDashboardTurn(
        thread_id="t1",
        session_key="sk",
        mcp_servers=None,
        skills=None,
        model_ref=None,
        inbound_content=[TextContent(text="画一张图")],
        composer_context=None,
        inbound_attachments=[],
    )
    turn = ChatTurnBody(
        text="画一张图",
        messages=[{"role": "user", "content": "画一张图", "id": "1710000000000-ab12cd"}],
    )
    assert client_message_id_from_turn(turn) == "1710000000000-ab12cd"
    inbound = build_dashboard_inbound(
        agent_id="agent-1",
        user_id=1,
        prepared=prepared,
        turn=turn,
        ws_connection_id="conn",
    )
    assert inbound.metadata["client_message_id"] == "1710000000000-ab12cd"
    rejected = ChatTurnBody(
        text="画一张图",
        messages=[{"role": "user", "content": "画一张图", "id": "../etc/passwd"}],
    )
    assert client_message_id_from_turn(rejected) is None


def test_serialize_history_exposes_inbound_attachments() -> None:
    from langchain_core.messages import HumanMessage

    from octop.api.routers.chat.serialize import _serialize_history_message

    attachments = [
        {
            "workspace_path": "inbound/01KWB9MG2Z570P7QB367KDJ75R.png",
            "filename": "shot.png",
            "media_type": "image/png",
            "kind": "image",
        }
    ]
    msg = HumanMessage(
        content=[{"type": "text", "text": "hi"}],
        additional_kwargs={INBOUND_ATTACHMENTS_KEY: attachments},
    )
    entry = _serialize_history_message(msg)
    assert entry is not None
    assert entry["inbound_attachments"] == attachments


@pytest.mark.asyncio
async def test_weixin_pdf_history_is_downloadable_attachment() -> None:
    manager = MagicMock()
    manager.get_row.return_value = None
    manager.get_thread_model.return_value = None
    manager.providers.resolve_explicit_default_model.return_value = None
    manager.resolve_fallback_model_ref.return_value = None
    manager.default_mcp_servers.return_value = None
    manager.merge_turn_mcp_servers.return_value = None
    manager.prepare_chat_mcp = AsyncMock(return_value=[])
    registry = MagicMock()
    registry.get_thread.return_value = None
    registry.get_or_create_by_key = AsyncMock(return_value="thread-1")
    agent_repo = MagicMock()
    agent_repo.get.return_value = MagicMock(
        user_id=1, default_model=None, kind="expert", config_json="{}"
    )
    user_repo = MagicMock()
    user_repo.get.return_value = None
    processor = GlobalProcessor(
        agent_manager=manager,
        thread_registry=registry,
        audit_repo=MagicMock(),
        agent_repo=agent_repo,
        user_repo=user_repo,
        connector_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
    )
    processor.teams.stamp_host_runtime = MagicMock()
    inbound = InboundMessage(
        channel_id="weixin-1",
        channel_type="weixin",
        tenant_id="agent-1",
        content=[
            FileContent(
                local_path="weixin/01M3KH/1790583376_笔试准考证.pdf",
                filename="笔试准考证.pdf",
                mime_type="application/pdf",
                size=409157,
            )
        ],
    )

    captured: dict[str, object] = {}

    async def fake_project_stream(_manager, _agent_id, request, **_kwargs):
        captured["request"] = request
        yield MagicMock()

    with (
        patch("octop.infra.gateway.process.processor.media_backend_for_agent", return_value=None),
        patch("octop.infra.gateway.process.processor.project_stream", new=fake_project_stream),
    ):
        _ = [event async for event in processor(inbound)]

    request = captured["request"]
    assert isinstance(request, dict)
    raw = request["messages"][0]
    persisted = raw if isinstance(raw, HumanMessage) else HumanMessage(content=raw["content"])
    entry = _serialize_history_message(persisted)
    assert entry is not None
    assert entry["content"] == []
    assert entry["inbound_attachments"] == [
        {
            "filename": "笔试准考证.pdf",
            "media_type": "application/pdf",
            "kind": "file",
            "workspace_path": "inbound/weixin/01M3KH/1790583376_笔试准考证.pdf",
        }
    ]


def test_content_blocks_need_vision_detects_image_url() -> None:
    from octop.infra.gateway.media.attachment_hints import content_blocks_need_vision

    content = [
        {"type": "text", "text": "what is this?"},
        {"type": "image_url", "image_url": {"url": "data:image/png;base64,abc"}},
    ]
    assert content_blocks_need_vision(content) is True
    assert content_blocks_need_vision("hello") is False


@pytest.mark.asyncio
async def test_materialize_inline_sniffs_octet_stream_to_real_type() -> None:
    """QQ 渠道把图片报成 application/octet-stream（#1640）：嗅探兜底应还原真实类型。"""
    import base64

    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
    part = ImageContent(
        data=base64.b64encode(png).decode(),
        mime_type="application/octet-stream",
    )
    block = await materialize_image_part(part, media_backend=None, workspace=None)
    assert block is not None
    assert block["image_url"]["url"].startswith("data:image/png;base64,")


@pytest.mark.asyncio
async def test_materialize_inline_sniffs_jpeg_magic_with_png_extension() -> None:
    """文件名 .png 但实际内容是 JPEG（magic bytes ff d8 ff）：按内容嗅探。"""
    import base64

    jpeg = b"\xff\xd8\xff\xe1" + b"\x00" * 32
    part = ImageContent(
        data=base64.b64encode(jpeg).decode(),
        mime_type="application/octet-stream",
    )
    block = await materialize_image_part(part, media_backend=None, workspace=None)
    assert block is not None
    assert block["image_url"]["url"].startswith("data:image/jpeg;base64,")


@pytest.mark.asyncio
async def test_materialize_inline_keeps_octet_stream_when_sniff_fails() -> None:
    """嗅探不出来的内容保持原样——不在无法判定时瞎猜。"""
    import base64

    part = ImageContent(
        data=base64.b64encode(b"\x00\x01\x02\x03not-an-image").decode(),
        mime_type="application/octet-stream",
    )
    block = await materialize_image_part(part, media_backend=None, workspace=None)
    assert block is not None
    assert block["image_url"]["url"].startswith("data:application/octet-stream;base64,")


@pytest.mark.asyncio
@pytest.mark.parametrize("mime", ["", None, "application/octet-stream", "image/png"])
async def test_materialize_inline_handles_missing_and_explicit_mime(mime: str | None) -> None:
    jpeg = b"\xff\xd8\xff\xe1" + b"\x00" * 32
    part = ImageContent(data=base64.b64encode(jpeg).decode(), mime_type=mime)
    block = await materialize_image_part(part, media_backend=None)
    assert block is not None
    expected = "image/png" if mime == "image/png" else "image/jpeg"
    assert block["image_url"]["url"] == f"data:{expected};base64,{part.data}"


@pytest.mark.asyncio
@pytest.mark.parametrize("mime", ["", "application/octet-stream", "image/png"])
async def test_materialize_download_sniffs_generic_mime(mime: str) -> None:
    jpeg = b"\xff\xd8\xff\xe1" + b"\x00" * 32
    with patch(
        "octop.infra.gateway.media.attachment_hints._download_image_url",
        new=AsyncMock(return_value=(jpeg, mime)),
    ):
        block = await materialize_image_part(
            ImageContent(url="https://example.com/mislabeled.png", mime_type=""),
            media_backend=None,
        )
    assert block is not None
    expected = "image/png" if mime == "image/png" else "image/jpeg"
    assert block["image_url"]["url"] == f"data:{expected};base64,{base64.b64encode(jpeg).decode()}"


@pytest.mark.asyncio
@pytest.mark.parametrize("with_backend", [False, True])
@pytest.mark.parametrize("mime", ["", None, "application/octet-stream", "image/png"])
async def test_workspace_image_ref_sniffs_mime_when_expanded(
    tmp_path: Path, with_backend: bool, mime: str | None
) -> None:
    from octop.infra.gateway.media.attachment_hints import (
        expand_workspace_image_ref,
        expand_workspace_image_ref_sync,
    )

    workspace = _workspace(str(tmp_path))
    jpeg = b"\xff\xd8\xff\xe1" + b"\x00" * 32
    stored = await write_inbound(workspace, jpeg, filename="mislabeled.png", media_type="image/png")
    part = ImageContent(local_path=stored.path, mime_type=mime)
    backend = AgentBackedMediaBackend(workspace) if with_backend else None
    block = await materialize_image_part(part, media_backend=backend, workspace=workspace)
    assert block is not None
    assert block["image_url"]["url"].startswith("workspace://")
    expected = "image/png" if mime == "image/png" else "image/jpeg"
    expanded = await expand_workspace_image_ref(block, workspace=workspace)
    assert (
        expanded["image_url"]["url"] == f"data:{expected};base64,{base64.b64encode(jpeg).decode()}"
    )
    assert expand_workspace_image_ref_sync(block, workspace=workspace) == expanded


@pytest.mark.asyncio
@pytest.mark.parametrize("mime", ["", "application/octet-stream", "image/png"])
async def test_historical_workspace_ref_sniffs_mime_without_mutating_checkpoint(
    tmp_path: Path, mime: str
) -> None:
    from octop.infra.gateway.media.attachment_hints import (
        expand_workspace_image_ref,
        expand_workspace_image_ref_sync,
        make_workspace_image_ref,
    )

    workspace = _workspace(str(tmp_path))
    jpeg = b"\xff\xd8\xff\xe1" + b"\x00" * 32
    stored = await write_inbound(workspace, jpeg, filename="mislabeled.png", media_type="image/png")
    block = make_workspace_image_ref(workspace_path=stored.path, mime_type=mime)
    original = {**block, "image_url": dict(block["image_url"])}
    expanded = await expand_workspace_image_ref(block, workspace=workspace)
    expected = "image/png" if mime == "image/png" else "image/jpeg"
    assert (
        expanded["image_url"]["url"] == f"data:{expected};base64,{base64.b64encode(jpeg).decode()}"
    )
    assert expanded["workspace_path"] == stored.path
    assert expand_workspace_image_ref_sync(block, workspace=workspace) == expanded
    assert block == original


@pytest.mark.asyncio
@pytest.mark.parametrize("source", ["inline", "url", "workspace"])
@pytest.mark.parametrize("mime", ["", "application/octet-stream"])
async def test_generic_mime_keeps_legacy_fallback_when_bytes_are_unrecognized(
    tmp_path: Path, source: str, mime: str
) -> None:
    from octop.infra.gateway.media.attachment_hints import expand_workspace_image_ref

    data = b"not-an-image"
    workspace = _workspace(str(tmp_path))
    if source == "workspace":
        stored = await write_inbound(
            workspace, data, filename="unknown.png", media_type="image/png"
        )
        part = ImageContent(local_path=stored.path, mime_type=mime)
    elif source == "url":
        part = ImageContent(url="https://example.com/unknown.png", mime_type=mime)
    else:
        part = ImageContent(data=base64.b64encode(data).decode(), mime_type=mime)
    with patch(
        "octop.infra.gateway.media.attachment_hints._download_image_url",
        new=AsyncMock(return_value=(data, mime)),
    ):
        block = await materialize_image_part(part, media_backend=None, workspace=workspace)
    assert block is not None
    if source == "workspace":
        block = await expand_workspace_image_ref(block, workspace=workspace)
    expected = mime or "image/png"
    assert block["image_url"]["url"] == f"data:{expected};base64,{base64.b64encode(data).decode()}"
