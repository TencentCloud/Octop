"""Map A2A parts to gateway content without fetching peer-controlled URLs."""

from __future__ import annotations

import base64
import json
from typing import TYPE_CHECKING, Any
from urllib.parse import parse_qs, urlsplit

import httpx
from a2a.types import Message, Part, SendMessageConfiguration
from google.protobuf.json_format import MessageToDict
from octop_gateway.models import ContentPart, FileContent, ImageContent, TextContent

from octop.infra.gateway.media.backend_files import extract_workspace_rel
from octop.infra.gateway.media.inbound_store import (
    ALLOWED_INBOUND_MEDIA_TYPES,
    sanitize_inbound_filename,
    validate_inbound_media_type,
    validate_inbound_size,
    write_inbound,
)
from octop.infra.gateway.slash.parser import parse_slash

if TYPE_CHECKING:
    from octop.infra.agents.manager import AgentManager

MEDIA_TYPES = sorted(
    ALLOWED_INBOUND_MEDIA_TYPES | {"application/octet-stream", "application/json", "text/plain"}
)


def output_modes(config: SendMessageConfiguration | None) -> set[str]:
    """Compare media type and subtype independently of case and parameters."""
    if not config:
        return set()
    return {m.partition(";")[0].strip().lower() for m in config.accepted_output_modes}


def _link(value: str) -> str:
    url = httpx.URL(value)
    if url.scheme != "https" or not url.host or url.userinfo:
        raise ValueError("Expected an HTTPS file reference")
    return str(url)


async def inbound_parts(
    message: Message, manager: AgentManager | None, expert: str
) -> list[ContentPart]:
    """Validate the whole message before writing any attachments to the expert workspace."""
    parts: list[ContentPart | Part] = []
    total = 0
    for part in message.parts:
        kind = part.WhichOneof("content")
        if kind == "text":
            parts.append(TextContent(text=part.text))
        elif kind == "data":
            parts.append(
                TextContent(
                    text=json.dumps(MessageToDict(part.data), ensure_ascii=False, allow_nan=False)
                )
            )
        elif kind == "url":
            parts.append(TextContent(text=_link(part.url)))
        elif kind == "raw" and part.raw and manager:
            total += len(part.raw)
            if total > manager.octop_config.max_upload_bytes:
                raise ValueError("Attachment limit exceeded")
            validate_inbound_media_type(
                part.media_type or "application/octet-stream", part.filename
            )
            parts.append(part)
        else:
            raise ValueError("Invalid part")
    text = "\n".join(p.text for p in parts if isinstance(p, TextContent))
    if len(text) > 100_000 or parse_slash(text) or (not text.strip() and not total):
        raise ValueError("Invalid message")
    content: list[ContentPart] = []
    if total:
        assert manager
        await manager.ensure_expert_runtime(expert)
    for item in parts:
        if not isinstance(item, Part):
            content.append(item)
            continue
        assert manager
        stored = await write_inbound(
            manager.get_agent(expert).workspace,
            item.raw,
            filename=item.filename or "attachment",
            media_type=item.media_type or "application/octet-stream",
            max_bytes=manager.octop_config.max_upload_bytes,
        )
        if stored.media_type.startswith("image/"):
            content.append(
                ImageContent(local_path=stored.path, mime_type=stored.media_type, size=stored.size)
            )
        else:
            content.append(
                FileContent(
                    local_path=stored.path,
                    filename=stored.filename,
                    mime_type=stored.media_type,
                    size=stored.size,
                )
            )
    return content


async def attachment_part(chunk: dict[str, Any], manager: AgentManager | None, expert: str) -> Part:
    """Only export explicit gateway attachments, never arbitrary host paths or preview URLs."""
    filename = sanitize_inbound_filename(chunk.get("filename") or "attachment")
    media = validate_inbound_media_type(
        chunk.get("mime_type") or "application/octet-stream", filename
    )
    if chunk.get("data"):
        data = base64.b64decode(chunk["data"], validate=True)
    elif str(chunk.get("url", "")).startswith("https://"):
        return Part(url=_link(chunk["url"]), filename=filename, media_type=media)
    else:
        preview = urlsplit(chunk.get("preview_url") or "").query
        path = chunk.get("path") or parse_qs(preview).get("path", [""])[0]
        rel = extract_workspace_rel(path)
        if not rel or not manager:
            raise ValueError("Invalid attachment path")
        downloaded = await manager.get_agent(expert).workspace.adownload_bytes(rel)
        if downloaded is None:
            raise ValueError("Missing attachment")
        data = downloaded
    validate_inbound_size(
        data, max_bytes=manager.octop_config.max_upload_bytes if manager else None
    )
    return Part(raw=data, filename=filename, media_type=media)
