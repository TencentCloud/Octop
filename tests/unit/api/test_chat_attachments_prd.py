"""Unit tests for PRD chat attachment backend support."""

from __future__ import annotations

from octop_gateway.models import FileContent, TextContent

from octop.api.routers.chat.models import ChatTurnBody
from octop.api.routers.chat.serialize import _strip_attachment_hints_from_text
from octop.api.routers.chat.turn import content_parts_from_dashboard_turn
from octop.infra.gateway.media.attachment_hints import is_image_inbound, is_vision_attachment


def test_svg_remains_vision_attachment() -> None:
    assert (
        is_vision_attachment(kind="image", media_type="image/svg+xml", path="inbound/a.svg") is True
    )
    assert is_vision_attachment(media_type="image/svg+xml", path="inbound/a.svg") is True
    assert is_image_inbound(media_type="image/svg+xml", path="inbound/a.svg") is True
    assert is_vision_attachment(kind="image", media_type="image/png", path="inbound/a.png") is True


def test_dashboard_turn_supports_inline_text_folder_and_force_file_link() -> None:
    turn = ChatTurnBody(
        text="check these",
        messages=[
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "check these"},
                    {
                        "type": "file",
                        "filename": "notes.md",
                        "media_type": "text/markdown",
                        "workspace_path": "inbound/notes.md",
                        "inline_content": "# Hello\n\nParagraph 2",
                    },
                    {
                        "type": "file",
                        "kind": "folder",
                        "filename": "src",
                        "folder_summary": "src/\n  index.ts",
                    },
                    {
                        "type": "file",
                        "filename": "anim.gif",
                        "media_type": "image/gif",
                        "workspace_path": "inbound/anim.gif",
                        "force_file_link": True,
                    },
                ],
            }
        ],
    )
    parts = content_parts_from_dashboard_turn(turn)
    assert any(
        isinstance(p, TextContent) and "[Attachment Content: notes.md]" in p.text for p in parts
    )
    assert any(isinstance(p, TextContent) and "[Attachment Folder: src]" in p.text for p in parts)
    gif_parts = [p for p in parts if isinstance(p, FileContent) and p.filename == "anim.gif"]
    assert len(gif_parts) == 1


def test_strip_attachment_hints_removes_tagged_inline_and_folder_blocks() -> None:
    raw = (
        "请分析一下\n\n"
        "[Attachment Content: notes.md]\n# Hello\n\nParagraph 2\n[/Attachment Content]\n\n"
        "[Attachment Folder: src]\nsrc/\n  index.ts\n[/Attachment Folder]"
    )
    assert _strip_attachment_hints_from_text(raw) == "请分析一下"
