"""Tests for BinaryReadGuardMiddleware."""

from __future__ import annotations

from unittest.mock import AsyncMock

import pytest
from langchain_core.messages import HumanMessage
from langgraph.prebuilt.tool_node import ToolCallRequest

from octop.infra.agents.middleware.binary_read_guard import (
    BinaryReadGuardMiddleware,
    _workspace_path,
    read_file_block_reason,
)


@pytest.mark.parametrize(
    ("path", "media_type"),
    [
        ("archive.zip", ""),
        ("clip.dat", "video/mp4"),
        ("inbound/payload.unknown", "application/octet-stream"),
    ],
)
def test_binary_read_guidance_uses_current_shell_tool(path: str, media_type: str) -> None:
    reason = read_file_block_reason(path, media_type=media_type)
    assert reason is not None
    assert "`execute`" in reason
    assert "execute_shell_command" not in reason


def test_allows_inbound_pdf() -> None:
    # deepagents maps ".pdf" to a base64 "file" content block, so the guard must
    # not push the model into a shell workaround for PDFs.
    assert read_file_block_reason("inbound/01KWB9MG2Z570P7QB367KDJ75R.pdf") is None


def test_allows_inbound_pdf_labeled_application_pdf() -> None:
    assert (
        read_file_block_reason(
            "inbound/01KWB9MG2Z570P7QB367KDJ75R.pdf", media_type="application/pdf"
        )
        is None
    )


def test_allows_inbound_txt() -> None:
    assert read_file_block_reason("inbound/01JTEST.txt") is None


def test_allows_inbound_log() -> None:
    assert read_file_block_reason("inbound/1793071556_octop.log") is None


def test_allows_unlisted_text_suffix() -> None:
    assert read_file_block_reason("inbound/1793071556_app.conf") is None


def test_allows_text_suffix_labeled_octet_stream() -> None:
    assert (
        read_file_block_reason(
            "inbound/1793071556_app.conf",
            media_type="application/octet-stream",
        )
        is None
    )


def test_blocks_unlabeled_unknown_inbound_suffix() -> None:
    reason = read_file_block_reason(
        "inbound/payload.unknown",
        media_type="application/octet-stream",
    )
    assert reason is not None
    assert "inbound attachment" in reason


def test_blocks_inbound_without_suffix() -> None:
    assert read_file_block_reason("inbound/payload") is not None


def test_allows_unknown_inbound_suffix_with_text_media() -> None:
    assert read_file_block_reason("inbound/notes.go", media_type="text/x-go") is None


def test_allows_workspace_file_with_unknown_suffix() -> None:
    assert (
        read_file_block_reason(
            "src/payload.unknown",
            media_type="application/octet-stream",
        )
        is None
    )


def test_allows_workspace_image_for_multimodal_read() -> None:
    assert read_file_block_reason("inbound/1793071556_shot.png") is None
    assert read_file_block_reason("/home/octop/agents/W8DWAJ/inbound/shot.jpg") is None
    assert read_file_block_reason("notes.webp", media_type="image/webp") is None


def test_image_mime_does_not_unblock_non_image_binary() -> None:
    reason = read_file_block_reason("upload.bin", media_type="image/png")
    assert reason is not None
    assert "binary file" in reason


def test_blocks_binary_mime_with_an_unknown_extension() -> None:
    reason = read_file_block_reason(
        "inbound/1793071556_upload.dat",
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )
    assert reason is not None
    assert "binary attachment" in reason


def test_allows_pdf_anywhere() -> None:
    assert read_file_block_reason("docs/report.pdf") is None


def test_blocks_extensionless_path_labeled_application_pdf() -> None:
    # No ".pdf" suffix means deepagents cannot map it to a file block, so the
    # raw bytes would land in the context.
    reason = read_file_block_reason(
        "inbound/01KWB9MG2Z570P7QB367KDJ75R", media_type="application/pdf"
    )
    assert reason is not None
    assert "binary attachment" in reason


def test_workspace_path_accepts_inbound_prefix() -> None:
    assert _workspace_path("inbound/1793159656_iron-man.pptx") == "inbound/1793159656_iron-man.pptx"


def test_workspace_path_strips_virtual_prefix() -> None:
    assert (
        _workspace_path("/.octop/workspaces/C10WX7/inbound/1793159656_iron-man.pptx")
        == "inbound/1793159656_iron-man.pptx"
    )


@pytest.mark.asyncio
async def test_inbound_pptx_is_blocked_without_reading() -> None:
    request = ToolCallRequest(
        tool_call={
            "name": "read_file",
            "args": {"file_path": "inbound/1793159656_iron-man.pptx"},
            "id": "call-1",
        },
        tool=None,
        state={
            "messages": [
                HumanMessage(
                    content="看看",
                    additional_kwargs={
                        "octop_inbound_attachments": [
                            {
                                "workspace_path": "/.octop/workspaces/C10WX7/inbound/1793159656_iron-man.pptx",
                                "media_type": (
                                    "application/vnd.openxmlformats-officedocument"
                                    ".presentationml.presentation"
                                ),
                            }
                        ]
                    },
                )
            ]
        },
        runtime=None,  # type: ignore[arg-type]
    )
    handler = AsyncMock()

    result = await BinaryReadGuardMiddleware().awrap_tool_call(request, handler)

    handler.assert_not_awaited()
    assert getattr(result, "status", None) == "error"
    assert "binary" in str(getattr(result, "content", "")).lower()


@pytest.mark.asyncio
async def test_inbound_text_still_reaches_read_file() -> None:
    request = ToolCallRequest(
        tool_call={"name": "read_file", "args": {"file_path": "inbound/notes.txt"}, "id": "call-1"},
        tool=None,
        state={},
        runtime=None,  # type: ignore[arg-type]
    )
    handler = AsyncMock(return_value="ok")

    result = await BinaryReadGuardMiddleware().awrap_tool_call(request, handler)

    assert result == "ok"
    assert handler.await_args.args[0] is request
