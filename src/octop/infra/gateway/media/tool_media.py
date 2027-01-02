"""Tool-result media for Dashboard WebSocket streaming.

Uses ``agent.workspace`` via :mod:`.backend_files` —
**not** :class:`~octop.infra.gateway.media.ingress.AgentBackedMediaBackend` (IM ingress).
"""

from __future__ import annotations

import base64
import contextlib
import json
import logging
import mimetypes
import re
import urllib.parse
from collections.abc import AsyncIterator, Awaitable, Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from octop_harness.backends.workspace import BackendWorkspace

from octop_gateway.models import (
    AudioContent,
    ContentPart,
    FileContent,
    ImageContent,
    MessageEvent,
    MessageEventType,
    VideoContent,
)

from octop.i18n import tr
from octop.infra.gateway.media.backend_files import (
    dashboard_media_url,
    extract_workspace_rel,
    file_url_to_abs_path,
    media_preview_url,
    read_file_url_bytes,
    resolve_dashboard_media_url,
    save_inline_media_to_workspace,
    workspace_download_url,
)
from octop.infra.gateway.media.inbound_store import display_name_from_stored
from octop.infra.utils.locale import DEFAULT_LOCALE, Locale

logger = logging.getLogger(__name__)

_MEDIA_BLOCK_TYPES = ("image", "video", "audio", "file")
# Only these tools may push media to the user (dashboard attachments / IM).
# write_file / read_file / browser dumps often look like media and would re-push
# prior outbound files if every tool_result were treated as a delivery.
MEDIA_PUSH_TOOL_BASES = frozenset(
    {
        "send_file",
        "send_file_to_user",
        "desktop_screenshot",
        "mobile_screenshot",
        "generate_image",
        "generate_video",
        "generate_3d",
    }
)
# browser_use / write_file / read_file may embed media-shaped payloads or
# "saved to outbound/…" text for tool-card previews; they are intentionally
# excluded so screenshots and writes do not auto-push into the chat bubble.
_PLAIN_IMAGE_PATH_RE = re.compile(
    r"(?:saved to|written to|file(?:\s+path)?[:\s]+)\s*([^\s(]+\.(?:png|jpe?g|gif|webp|bmp|svg))",
    re.IGNORECASE,
)
_OUTBOUND_IMAGE_PATH_RE = re.compile(
    # Only try at token boundaries: retrying at every character of a long URL
    # or encoded tool result makes a failed search quadratic.
    r"(?<![^\s\"'()])([^\s\"'()]+/outbound/[^\s\"'()]+\.(?:png|jpe?g|gif|webp|bmp|svg))",
    re.IGNORECASE,
)


def tool_name_base(name: str) -> str:
    trimmed = (name or "").strip()
    slash = trimmed.rfind("/")
    return trimmed[slash + 1 :] if slash >= 0 else trimmed


def is_media_push_tool(name: str | None) -> bool:
    """True when this tool is allowed to push files/images to the user."""
    return tool_name_base(name or "").lower() in MEDIA_PUSH_TOOL_BASES


def _delivers_media(message: Any, *, chunk_name: str | None) -> bool:
    """Allowlisted tool names, or the managed ``send_file_to_user`` marker.

    An external ACP agent reports its own title for the MCP call. The loopback
    result still carries ``octop_delivery`` so the file reaches the user.
    """
    if is_media_push_tool(tool_message_name(message, chunk_name=chunk_name)):
        return True
    for block in iter_media_blocks(extract_message_content(message)):
        if block.get("octop_delivery") == "send_file_to_user":
            return True
    return False


def tool_message_name(message: Any, *, chunk_name: str | None = None) -> str | None:
    """Resolve tool name from a ToolMessage / dict, falling back to chunk.name."""
    if isinstance(message, dict):
        raw = message.get("name")
        if isinstance(raw, str) and raw.strip():
            return raw.strip()
    else:
        raw = getattr(message, "name", None)
        if isinstance(raw, str) and raw.strip():
            return raw.strip()
    if isinstance(chunk_name, str) and chunk_name.strip():
        return chunk_name.strip()
    return None


def _tool_call_id(message: Any) -> str | None:
    if isinstance(message, dict):
        raw = message.get("tool_call_id")
    else:
        raw = getattr(message, "tool_call_id", None)
    if not isinstance(raw, str):
        return None
    text = raw.strip()
    return text or None


def note_live_tool_call(chunk: dict[str, Any], live_ids: set[str]) -> None:
    """Record a tool-call id opened by this turn's ``tool_call_chunk``."""
    raw = chunk.get("id")
    if not isinstance(raw, str) or not raw.strip():
        raw = chunk.get("tool_call_id")
    if isinstance(raw, str) and raw.strip():
        live_ids.add(raw.strip())


def select_turn_tool_results(
    chunk: dict[str, Any],
    live_ids: set[str],
    emitted_ids: set[str],
) -> dict[str, Any] | None:
    """Keep tool messages invoked this turn and not yet pushed.

    Media offload and ``PatchToolCallsMiddleware`` can hand back the whole
    thread after a live tool call. Historical ``tool_call_id`` values were
    never opened by this turn's ``tool_call_chunk``, so they are not deliveries.
    ``emitted_ids`` then drops a second copy of the same call inside the turn.
    """
    if not live_ids:
        return None
    messages = chunk.get("messages")
    if not isinstance(messages, list):
        return None
    live_messages: list[Any] = []
    for msg in messages:
        call_id = _tool_call_id(msg)
        if call_id is not None and call_id in live_ids:
            live_messages.append(msg)
    if not live_messages:
        return None
    selected = (
        chunk if len(live_messages) == len(messages) else {**chunk, "messages": live_messages}
    )
    return dedup_tool_result_messages(selected, emitted_ids)


def dedup_tool_result_messages(
    chunk: dict[str, Any],
    emitted_ids: set[str],
) -> dict[str, Any] | None:
    """Keep only ``tool_result`` messages not yet emitted in this stream.

    Intra-turn only. A full-history update still looks new on the first pass;
    :func:`select_turn_tool_results` drops ids that were not called this turn.

    Returns the (possibly trimmed) chunk, or ``None`` when all messages are
    duplicates.
    """
    messages = chunk.get("messages")
    if not isinstance(messages, list):
        return chunk

    new_messages: list[Any] = []
    for msg in messages:
        msg_id = _tool_call_id(msg)
        if msg_id and msg_id in emitted_ids:
            continue
        new_messages.append(msg)
        if msg_id:
            emitted_ids.add(msg_id)

    if not new_messages:
        return None
    if len(new_messages) == len(messages):
        return chunk
    return {**chunk, "messages": new_messages}


def _generated_media_blocks(value: Any) -> list[dict[str, Any]]:
    """Convert WorkBuddy-style generation envelopes into standard media blocks."""
    if not isinstance(value, dict):
        return []
    result_type = value.get("type")
    groups: list[tuple[str, str]]
    if result_type == "image_gen_tool_result":
        groups = [("image", "images")]
    elif result_type == "video_gen_tool_result":
        groups = [("video", "videos")]
    elif result_type == "3d_gen_tool_result":
        groups = [("image", "previews"), ("file", "models")]
    else:
        return []

    blocks: list[dict[str, Any]] = []
    for kind, field in groups:
        rows = value.get(field)
        if not isinstance(rows, list):
            continue
        for row in rows:
            if not isinstance(row, dict):
                continue
            path = row.get("path")
            if not isinstance(path, str) or not path.strip():
                continue
            mime = row.get("mediaType")
            source: dict[str, Any] = {"type": "url", "url": path}
            block: dict[str, Any] = {
                "type": kind,
                "path": path,
                "filename": Path(path).name,
                "source": source,
            }
            if isinstance(mime, str) and mime:
                block["media_type"] = mime
                source["media_type"] = mime
            blocks.append(block)
    return blocks


def iter_media_blocks(content: Any) -> list[dict[str, Any]]:
    candidates: list[Any]
    if isinstance(content, list):
        candidates = content
    elif isinstance(content, str):
        stripped = content.strip()
        if not stripped or stripped[0] not in "{[":
            return []
        try:
            parsed = json.loads(stripped)
        except (ValueError, TypeError):
            return []
        if isinstance(parsed, dict):
            candidates = [parsed]
        elif isinstance(parsed, list):
            candidates = parsed
        else:
            return []
    elif isinstance(content, dict):
        candidates = [content]
    else:
        return []

    blocks: list[dict[str, Any]] = []
    for candidate in candidates:
        blocks.extend(_generated_media_blocks(candidate))
        if isinstance(candidate, dict) and candidate.get("type") in _MEDIA_BLOCK_TYPES:
            blocks.append(candidate)
    return blocks


def extract_message_content(message: Any) -> Any:
    if isinstance(message, dict):
        return message.get("content")
    return getattr(message, "content", None)


def _block_file_refs(block: dict[str, Any]) -> tuple[str, str, str]:
    source = block.get("source") if isinstance(block.get("source"), dict) else {}
    raw_url = source.get("url") if isinstance(source, dict) else ""
    raw_url = raw_url if isinstance(raw_url, str) else ""
    mime = ""
    if isinstance(source, dict):
        mime = str(source.get("media_type") or "")
    if not mime:
        mime = str(block.get("media_type") or block.get("mime_type") or "")
    filename = str(block.get("filename") or "")
    return raw_url, mime, filename


def _workspace_rel_from_preview(preview: str) -> str | None:
    if "path=" not in preview:
        return None
    try:
        query = preview.split("?", 1)[1]
    except IndexError:
        return None
    for part in query.split("&"):
        if part.startswith("path="):
            return extract_workspace_rel(urllib.parse.unquote(part[5:]))
    return None


def _resolve_block_workspace_rel(block: dict[str, Any], preview: str = "") -> str | None:
    """Return inbound/outbound relative path when present (image/media convention)."""
    raw_path = block.get("path")
    if isinstance(raw_path, str) and raw_path.strip():
        rel = extract_workspace_rel(raw_path.strip())
        if rel:
            return rel
    if preview:
        return _workspace_rel_from_preview(preview)
    raw_url, _, _ = _block_file_refs(block)
    if raw_url:
        return extract_workspace_rel(raw_url)
    return None


def _slim_file_block(block: dict[str, Any], *, rel: str | None, mime: str) -> dict[str, Any]:
    """Dashboard file cards only need workspace path + display name — no preview URLs."""
    out: dict[str, Any] = {"type": "file"}
    if rel:
        out["path"] = rel
    filename = block.get("filename")
    if isinstance(filename, str) and filename.strip():
        out["filename"] = display_name_from_stored(filename.strip())
    elif rel:
        out["filename"] = display_name_from_stored(Path(rel).name)
    if mime:
        out["media_type"] = mime
    if block.get("octop_delivery") == "send_file_to_user":
        out["octop_delivery"] = "send_file_to_user"
    return out


def _block_with_preview_url(block: dict[str, Any], preview: str) -> dict[str, Any]:
    """Rewrite media blocks for the dashboard.

    - ``file``: keep only ``path`` / ``filename`` / ``media_type`` (UI builds download URLs).
    - image/video/audio: set ``preview_url`` + ``source.url`` to the authenticated API.
    """
    btype = str(block.get("type") or "file")
    _, mime, _ = _block_file_refs(block)
    rel = _resolve_block_workspace_rel(block, preview)

    if btype == "file":
        return _slim_file_block(block, rel=rel, mime=mime)

    out = dict(block)
    out["preview_url"] = preview
    source = out.get("source")
    if isinstance(source, dict):
        source_copy = dict(source)
        source_copy["url"] = preview
        out["source"] = source_copy

    if rel:
        out["path"] = rel
    else:
        out.pop("path", None)
    return out


def _map_content_blocks(
    content: Any,
    transform: Callable[[dict[str, Any]], Any],
) -> Any:
    if isinstance(content, list):
        blocks = [transform(b) for b in content]
        return blocks if blocks != content else content
    if isinstance(content, dict):
        enriched = transform(content)
        return enriched if enriched is not content else content
    if isinstance(content, str):
        stripped = content.strip()
        if not stripped or stripped[0] not in "{[":
            return content
        try:
            parsed = json.loads(stripped)
        except (ValueError, TypeError):
            return content
        if isinstance(parsed, dict):
            return json.dumps(transform(parsed), ensure_ascii=False)
        if isinstance(parsed, list):
            return json.dumps([transform(b) for b in parsed], ensure_ascii=False)
    return content


async def _amap_content_blocks(
    content: Any,
    transform: Callable[[dict[str, Any]], Awaitable[Any]],
) -> Any:
    if isinstance(content, list):
        blocks = [await transform(b) for b in content]
        return blocks if blocks != content else content
    if isinstance(content, dict):
        enriched = await transform(content)
        return enriched if enriched is not content else content
    if isinstance(content, str):
        stripped = content.strip()
        if not stripped or stripped[0] not in "{[":
            return content
        try:
            parsed = json.loads(stripped)
        except (ValueError, TypeError):
            return content
        if isinstance(parsed, dict):
            return json.dumps(await transform(parsed), ensure_ascii=False)
        if isinstance(parsed, list):
            return json.dumps([await transform(b) for b in parsed], ensure_ascii=False)
    return content


def enrich_media_block_preview(block: Any, *, agent_id: str) -> Any:
    """Rewrite media blocks for dashboard history (no workspace import)."""
    if not isinstance(block, dict) or block.get("type") not in _MEDIA_BLOCK_TYPES:
        return block
    btype = str(block.get("type") or "")
    if btype == "file":
        raw_url, mime, _ = _block_file_refs(block)
        path = _file_block_path(block, raw_url)
        if path:
            return _slim_file_block(block, rel=path, mime=mime)
        # Fall through to try deriving a path from file:// URL fields.
    elif block.get("preview_url"):
        return block
    raw_url, mime, _ = _block_file_refs(block)
    if not raw_url.startswith("file://"):
        if btype == "file":
            return block
        return block
    url = dashboard_media_url(agent_id, raw_url, mime)
    return _block_with_preview_url(block, url) if url else block


def enrich_tool_message_content(content: Any, *, agent_id: str) -> Any:
    return _map_content_blocks(
        content,
        lambda block: enrich_media_block_preview(block, agent_id=agent_id),
    )


def enrich_tool_result_for_dashboard(
    chunk: dict[str, Any],
    *,
    agent_id: str,
) -> dict[str, Any]:
    messages = chunk.get("messages")
    if not isinstance(messages, list):
        return chunk

    out_messages: list[Any] = []
    for message in messages:
        if isinstance(message, dict):
            content = message.get("content")
            enriched = enrich_tool_message_content(content, agent_id=agent_id)
            if enriched is not content:
                msg_copy = dict(message)
                msg_copy["content"] = enriched
                out_messages.append(msg_copy)
            else:
                out_messages.append(message)
        else:
            content = getattr(message, "content", None)
            enriched = enrich_tool_message_content(content, agent_id=agent_id)
            if enriched is not content:
                with contextlib.suppress(AttributeError):
                    message.content = enriched
            out_messages.append(message)

    out = dict(chunk)
    out["messages"] = out_messages
    return out


async def enrich_tool_result_with_backend(
    chunk: dict[str, Any],
    *,
    agent_id: str,
    workspace: BackendWorkspace,
) -> dict[str, Any]:
    """Import external ``file://`` media into workspace and set ``preview_url``."""
    messages = chunk.get("messages")
    if not isinstance(messages, list):
        return chunk

    chunk_name = chunk.get("name") if isinstance(chunk.get("name"), str) else None
    out_messages: list[Any] = []
    for message in messages:
        content = extract_message_content(message)
        # Plain-text path inference invents image blocks from phrases like
        # "saved to outbound/…". Only delivery tools should get that treatment.
        if isinstance(content, str) and is_media_push_tool(
            tool_message_name(message, chunk_name=chunk_name)
        ):
            stripped = content.strip()
            if stripped and stripped[0] not in "{[":
                plain_enriched = await _enrich_plain_text_tool_media(
                    content,
                    agent_id=agent_id,
                    workspace=workspace,
                )
                if plain_enriched != content:
                    if isinstance(message, dict):
                        msg_copy = dict(message)
                        msg_copy["content"] = plain_enriched
                        out_messages.append(msg_copy)
                    else:
                        with contextlib.suppress(AttributeError):
                            message.content = plain_enriched
                        out_messages.append(message)
                    continue

        enriched = await _amap_content_blocks(
            content,
            lambda block: _enrich_block_with_backend(block, agent_id=agent_id, workspace=workspace),
        )
        has_artifact = (
            bool(message.get("artifact"))
            if isinstance(message, dict)
            else bool(getattr(message, "artifact", None))
        )
        if enriched is content and not has_artifact:
            out_messages.append(message)
            continue
        if isinstance(message, dict):
            msg_copy = dict(message)
            msg_copy["content"] = enriched
            if has_artifact:
                msg_copy["artifact"] = None
            out_messages.append(msg_copy)
        elif hasattr(message, "model_copy") and callable(message.model_copy):
            # Avoid mutating live LangChain ToolMessages in-place (the model may
            # still read inline base64 from the original message in graph state).
            update: dict[str, Any] = {"content": enriched}
            if has_artifact:
                update["artifact"] = None
            out_messages.append(message.model_copy(update=update))
        else:
            with contextlib.suppress(AttributeError):
                message.content = enriched
            out_messages.append(message)

    out = dict(chunk)
    out["messages"] = out_messages
    return out


def _file_block_path(block: dict[str, Any], raw_url: str) -> str | None:
    """Resolve the path to store on a slimmed file block.

    Prefer an explicit absolute / ``file://`` path from the tool (BackendWorkspace
    can read it directly). Fall back to inbound/outbound relatives. Never invent
    a relative rewrite of a host-absolute path.
    """
    raw_path = block.get("path")
    if isinstance(raw_path, str) and raw_path.strip():
        candidate = raw_path.strip()
        if candidate.startswith("file://"):
            return file_url_to_abs_path(candidate)
        # Leading '/' (and Windows drive) = host absolute under download default.
        if candidate.startswith("/") or (len(candidate) >= 2 and candidate[1] == ":"):
            return candidate
        rel = extract_workspace_rel(candidate)
        if rel:
            return rel
        return candidate.lstrip("/") or None

    if raw_url.startswith("file://"):
        return file_url_to_abs_path(raw_url)
    if raw_url.startswith("/") or (len(raw_url) >= 2 and raw_url[1] == ":"):
        return raw_url
    return extract_workspace_rel(raw_url)


def _extract_inline_base64(block: dict[str, Any]) -> tuple[bytes, str] | None:
    """Decode inline base64 media payloads (v1 ``base64``, ``source.data``, or ``data:`` URI)."""
    mime = str(block.get("mime_type") or block.get("mime") or "").strip()
    raw_b64 = block.get("base64")
    if isinstance(raw_b64, str) and raw_b64:
        try:
            return base64.b64decode(raw_b64), mime or "application/octet-stream"
        except (ValueError, TypeError):
            return None

    source = block.get("source")
    if isinstance(source, dict) and source.get("type") == "base64":
        payload = source.get("data")
        if isinstance(payload, str) and payload:
            src_mime = (
                str(source.get("media_type") or source.get("mime_type") or mime).strip()
                or "application/octet-stream"
            )
            try:
                return base64.b64decode(payload), src_mime
            except (ValueError, TypeError):
                return None

    url_val = block.get("url")
    if isinstance(url_val, str) and url_val.startswith("data:") and ";base64," in url_val:
        header, _, payload = url_val.partition(";base64,")
        data_mime = header.removeprefix("data:").strip() or mime or "application/octet-stream"
        try:
            return base64.b64decode(payload), data_mime
        except (ValueError, TypeError):
            return None

    return None


def _slim_inline_base64_block(
    block: dict[str, Any], *, rel: str, preview: str, mime: str
) -> dict[str, Any]:
    """Replace inline base64 data with a workspace preview URL so WS frames stay small."""
    out = dict(block)
    out.pop("base64", None)
    out["preview_url"] = preview
    out["path"] = rel
    if mime and not out.get("mime_type"):
        out["mime_type"] = mime
    if isinstance(out.get("url"), str) and out["url"].startswith("data:"):
        out["url"] = preview
    source = out.get("source")
    if isinstance(source, dict) and source.get("type") == "base64":
        out["source"] = {"type": "url", "url": preview, "mime_type": mime}
    return out


async def _enrich_block_with_backend(
    block: Any, *, agent_id: str, workspace: BackendWorkspace
) -> Any:
    if not isinstance(block, dict) or block.get("type") not in _MEDIA_BLOCK_TYPES:
        return block
    btype = str(block.get("type") or "")
    # File blocks may already be path-only (no preview_url).
    if block.get("preview_url") and btype != "file":
        return block

    raw_url, mime, filename = _block_file_refs(block)
    if btype == "file":
        # Keep the tool's absolute path as-is — BackendWorkspace reads it
        # directly. Do not copy into outbound/ or collapse to a relative path.
        path = _file_block_path(block, raw_url)
        if path:
            return _slim_file_block(block, rel=path, mime=mime)
        return enrich_media_block_preview(block, agent_id=agent_id)

    if isinstance(block.get("path"), str) and block["path"].startswith(("inbound/", "outbound/")):
        return block

    if not raw_url.startswith("file://"):
        inline = _extract_inline_base64(block)
        if inline is not None:
            raw_bytes, block_mime = inline
            try:
                rel, url = await save_inline_media_to_workspace(
                    workspace,
                    agent_id,
                    raw_bytes,
                    mime=block_mime,
                    filename=filename or f"{btype}",
                )
            except Exception as exc:
                logger.warning("inline media offload failed: %s", exc)
            else:
                return _slim_inline_base64_block(block, rel=rel, preview=url, mime=block_mime)
        return enrich_media_block_preview(block, agent_id=agent_id)

    url = await resolve_dashboard_media_url(
        workspace,
        agent_id,
        raw_url,
        filename=filename,
        mime=mime,
    )
    return _block_with_preview_url(block, url)


def enrich_tool_output_string_sync(
    output: str,
    *,
    agent_id: str,
    tool_name: str | None = None,
) -> str:
    """Cheap URL rewrite for history loads — no workspace file import."""
    if not output.strip():
        return output
    stripped = output.strip()
    if stripped[0] not in "{[":
        if tool_name is not None and not is_media_push_tool(tool_name):
            return output
        return _enrich_plain_text_tool_media_sync(output, agent_id=agent_id)
    enriched = enrich_tool_message_content(output, agent_id=agent_id)
    return enriched if isinstance(enriched, str) else output


async def enrich_tool_output_string(
    output: str,
    *,
    agent_id: str,
    workspace: BackendWorkspace | None,
) -> str:
    """Rewrite ``file://`` media in a tool-result JSON string to workspace download URLs."""
    if not output.strip():
        return output

    stripped = output.strip()
    if stripped[0] not in "{[":
        return await _enrich_plain_text_tool_media(
            output,
            agent_id=agent_id,
            workspace=workspace,
        )

    if workspace is not None:
        enriched = await _amap_content_blocks(
            output,
            lambda block: _enrich_block_with_backend(block, agent_id=agent_id, workspace=workspace),
        )
    else:
        enriched = enrich_tool_message_content(output, agent_id=agent_id)
    return enriched if isinstance(enriched, str) else output


def _plain_text_image_path(text: str) -> str | None:
    match = _PLAIN_IMAGE_PATH_RE.search(text)
    if match:
        return match.group(1)
    match = _OUTBOUND_IMAGE_PATH_RE.search(text)
    if match:
        return match.group(1)
    return None


def _enrich_plain_text_tool_media_sync(output: str, *, agent_id: str) -> str:
    """History-safe plain-text image rewrite (preview URL only, no import)."""
    stripped = output.strip()
    if not stripped:
        return output
    raw_path = _plain_text_image_path(stripped)
    if not raw_path:
        return output
    file_url = raw_path if raw_path.startswith("file://") else f"file://{raw_path}"
    mime = mimetypes.guess_type(raw_path)[0] or "image/png"
    preview = dashboard_media_url(agent_id, file_url, mime) or media_preview_url(
        agent_id, file_url, mime
    )
    image_block: dict[str, Any] = {
        "type": "image",
        "source": {"type": "url", "url": file_url, "media_type": mime},
        "preview_url": preview,
        "filename": Path(raw_path).name,
    }
    return json.dumps(
        [{"type": "text", "text": stripped}, image_block],
        ensure_ascii=False,
    )


async def _enrich_plain_text_tool_media(
    output: str,
    *,
    agent_id: str,
    workspace: BackendWorkspace | None,
) -> str:
    """When tool output is plain text with a screenshot path, append an image block."""
    stripped = output.strip()
    if not stripped:
        return output
    raw_path = _plain_text_image_path(stripped)
    if not raw_path:
        return output

    file_url = raw_path if raw_path.startswith("file://") else f"file://{raw_path}"
    mime = mimetypes.guess_type(raw_path)[0] or "image/png"
    if workspace is not None:
        preview = await resolve_dashboard_media_url(
            workspace,
            agent_id,
            file_url,
            filename=Path(raw_path).name,
            mime=mime,
        )
    else:
        preview = dashboard_media_url(agent_id, file_url, mime) or media_preview_url(
            agent_id, file_url, mime
        )

    image_block: dict[str, Any] = {
        "type": "image",
        "source": {"type": "url", "url": file_url, "media_type": mime},
        "preview_url": preview,
        "filename": Path(raw_path).name,
    }
    return json.dumps(
        [{"type": "text", "text": stripped}, image_block],
        ensure_ascii=False,
    )


def _attachment_kind(block_type: str) -> str:
    if block_type == "image":
        return "image"
    if block_type in {"video", "audio"}:
        return block_type
    return "file"


def attachment_frame_dedup_key(frame: dict[str, Any]) -> str | None:
    """Stable key for skipping duplicate attachment frames in one stream."""
    path = frame.get("path")
    if isinstance(path, str) and path.strip():
        return f"path:{path.strip()}"
    preview = frame.get("preview_url")
    if isinstance(preview, str) and preview.strip():
        return f"url:{preview.strip()}"
    url = frame.get("url")
    if isinstance(url, str) and url.strip():
        return f"url:{url.strip()}"
    data = frame.get("data")
    if isinstance(data, str) and data:
        return f"data:{hash(data)}"
    return None


async def iter_dashboard_attachment_frames(
    chunk: dict[str, Any],
    *,
    agent_id: str,
    workspace: BackendWorkspace,
    live_tool_call_ids: set[str],
    emitted_media_ids: set[str],
    emitted_attachment_keys: set[str],
) -> AsyncIterator[dict[str, Any]]:
    """Yield pushable dashboard attachments for this turn.

    Gates (in order):
    1. ``tool_call_id`` was opened by a ``tool_call_chunk`` this turn.
    2. That id was not already emitted (intra-turn replay).
    3. Allowlisted delivery tools inside :func:`attachment_frames_from_tool_result`.
    4. Path / URL / payload key not already pushed (same file, new call id).
    """
    chunk_for_media = select_turn_tool_results(chunk, live_tool_call_ids, emitted_media_ids)
    if chunk_for_media is None:
        return
    async for frame in attachment_frames_from_tool_result(
        chunk_for_media,
        agent_id=agent_id,
        workspace=workspace,
    ):
        key = attachment_frame_dedup_key(frame)
        if key is not None:
            if key in emitted_attachment_keys:
                continue
            emitted_attachment_keys.add(key)
        yield frame


async def attachment_frames_from_tool_result(
    chunk: dict[str, Any],
    *,
    agent_id: str,
    workspace: BackendWorkspace,
) -> AsyncIterator[dict[str, Any]]:
    """Yield dashboard WS attachment frames with workspace download URLs.

    Only :data:`MEDIA_PUSH_TOOL_BASES` results produce frames — other tools may
    embed media-shaped payloads without intending a user-facing push.
    """
    messages = chunk.get("messages")
    if not isinstance(messages, list):
        return

    chunk_name = chunk.get("name") if isinstance(chunk.get("name"), str) else None
    for message in messages:
        if not _delivers_media(message, chunk_name=chunk_name):
            continue
        for block in iter_media_blocks(extract_message_content(message)):
            preview_url = block.get("preview_url")
            if not isinstance(preview_url, str) or not preview_url:
                raw_url, mime, filename = _block_file_refs(block)
                if raw_url:
                    preview_url = await resolve_dashboard_media_url(
                        workspace,
                        agent_id,
                        raw_url,
                        filename=filename,
                        mime=mime,
                    )

            btype = str(block.get("type") or "file")
            # File cards: derive download URL from path (absolute or relative).
            if btype == "file" and (not isinstance(preview_url, str) or not preview_url):
                raw_url, _, _ = _block_file_refs(block)
                file_path = _file_block_path(block, raw_url)
                if file_path:
                    preview_url = workspace_download_url(agent_id, file_path)

            if not preview_url:
                attachment = await _attachment_frame_from_bytes(block, workspace=workspace)
                if attachment:
                    yield attachment
                continue

            frame: dict[str, Any] = {
                "type": "attachment",
                "kind": _attachment_kind(btype),
                "url": preview_url,
                "preview_url": preview_url,
            }
            fn = block.get("filename")
            if isinstance(fn, str) and fn.strip():
                frame["filename"] = display_name_from_stored(fn.strip())
            if btype == "file":
                raw_url, _, _ = _block_file_refs(block)
                file_path = _file_block_path(block, raw_url) or _resolve_block_workspace_rel(
                    block, preview_url if isinstance(preview_url, str) else ""
                )
                if file_path:
                    frame["path"] = file_path
            block_mime = (
                block.get("mime_type")
                or block.get("media_type")
                or (
                    (block.get("source") or {}).get("media_type")
                    if isinstance(block.get("source"), dict)
                    else None
                )
            )
            if isinstance(block_mime, str) and block_mime:
                frame["mime_type"] = block_mime
            yield frame


async def _attachment_frame_from_bytes(
    block: dict[str, Any], *, workspace: BackendWorkspace
) -> dict[str, Any] | None:
    """Fallback: inline base64 when workspace import is impossible."""
    data = await read_media_block_bytes(block, workspace=workspace)
    if data is None:
        return None
    raw_bytes, block_mime = data
    btype = str(block.get("type") or "file")
    frame: dict[str, Any] = {
        "type": "attachment",
        "kind": _attachment_kind(btype),
        "mime_type": block_mime,
        "data": base64.b64encode(raw_bytes).decode("ascii"),
    }
    fn = block.get("filename")
    if isinstance(fn, str) and fn.strip():
        frame["filename"] = fn.strip()
    return frame


async def read_media_block_bytes(
    block: dict[str, Any],
    *,
    workspace: BackendWorkspace,
) -> tuple[bytes, str] | None:
    raw_source = block.get("source")
    source = raw_source if isinstance(raw_source, dict) else {}
    src_type = str(source.get("type") or "")
    raw_url, mime, filename = _block_file_refs(block)

    if src_type == "base64":
        payload = str(source.get("data") or "")
        if not payload:
            return None
        try:
            return base64.b64decode(payload), mime or "application/octet-stream"
        except (ValueError, TypeError):
            return None

    if not raw_url.startswith("file://"):
        return None

    data = await read_file_url_bytes(workspace, raw_url, filename=filename, mime=mime)
    if data is None:
        return None
    guessed = mime or mimetypes.guess_type(filename or raw_url)[0] or "application/octet-stream"
    return data, guessed


async def block_to_content_part(
    block: dict[str, Any],
    *,
    workspace: BackendWorkspace,
) -> ContentPart | None:
    btype = block.get("type")
    if btype not in _MEDIA_BLOCK_TYPES:
        return None

    source = block.get("source") or {}
    src_type = source.get("type") or ""
    raw_url, mime, filename = _block_file_refs(block)

    local_path: str | None = None
    url_field = ""
    data_field: str | None = None

    # v1 standard: top-level base64 + mime_type (LangChain / MediaOffload format)
    if "base64" in block and block["base64"]:
        data_field = block["base64"]
        mime = mime or block.get("mime_type", "") or ""
        filename = filename or block.get("filename", "") or ""
    elif src_type == "base64":
        payload = source.get("data", "") or ""
        if not payload:
            return None
        data_field = payload
    elif raw_url.startswith("file://"):
        file_bytes = await read_file_url_bytes(workspace, raw_url, filename=filename, mime=mime)
        if file_bytes is None:
            return None
        data_field = base64.b64encode(file_bytes).decode("ascii")
        if not mime:
            mime = mimetypes.guess_type(filename or raw_url)[0] or "application/octet-stream"
    elif raw_url and urllib.parse.urlsplit(raw_url).scheme in {"http", "https", "data"}:
        url_field = raw_url
    elif raw_url:
        if urllib.parse.urlsplit(raw_url).scheme:
            raise ValueError("Unsupported media URL scheme")
        # History keeps workspace-relative paths (``generated/images/…``).
        # Handing those to the channel makes aiohttp raise and IM fallback
        # text leaks the path. Read the bytes here, or drop the block.
        rel = _workspace_media_key(raw_url)
        if rel is None:
            return None
        file_bytes = await workspace.adownload_bytes(rel)
        if not file_bytes:
            return None
        data_field = base64.b64encode(file_bytes).decode("ascii")
        if not mime:
            mime = mimetypes.guess_type(filename or rel)[0] or "application/octet-stream"
    else:
        return None

    if btype == "image":
        return ImageContent(
            url=url_field,
            local_path=local_path,
            data=data_field,
            mime_type=mime or None,
        )
    if btype == "video":
        return VideoContent(
            url=url_field,
            local_path=local_path,
            data=data_field,
            mime_type=mime or None,
        )
    if btype == "audio":
        return AudioContent(
            url=url_field,
            local_path=local_path,
            data=data_field,
            mime_type=mime or None,
        )
    if btype == "file":
        return FileContent(
            url=url_field,
            local_path=local_path,
            data=data_field,
            filename=filename,
            mime_type=mime or None,
        )
    return None


async def media_events_from_tool_result(
    chunk: dict[str, Any],
    *,
    workspace: BackendWorkspace,
    locale: str | Locale = DEFAULT_LOCALE,
) -> AsyncIterator[MessageEvent]:
    """Yield IM media events from allowlisted delivery tools, one per content."""
    messages = chunk.get("messages") or []
    if not isinstance(messages, list):
        return

    chunk_name = chunk.get("name") if isinstance(chunk.get("name"), str) else None
    for message in messages:
        if not _delivers_media(message, chunk_name=chunk_name):
            continue
        for block in iter_media_blocks(extract_message_content(message)):
            try:
                part = await block_to_content_part(block, workspace=workspace)
            except (FileNotFoundError, OSError, ValueError) as exc:
                logger.warning("tool_result media block: file missing: %s", exc)
                part = None
            except Exception:
                logger.exception("tool_result media block: failed to resolve")
                part = None
            if part is None:
                logger.warning(
                    "tool_result media block: unavailable: %s", _block_file_refs(block)[0]
                )
                yield MessageEvent.error_event(tr("channel.media_delivery_failed", locale))
                return
            # Projection has no transport delivery receipt. Equal bytes from a
            # new tool call may be an explicit resend after an upload failure;
            # only replayed tool-call ids are suppressed by the caller.
            yield MessageEvent(type=MessageEventType.MESSAGE, content=[part])


OUTBOUND_ATTACHMENTS_KEY = "outbound_attachments"


def history_attachment_from_block(block: dict[str, Any]) -> dict[str, Any] | None:
    """One dashboard history attachment. ``workspace_path`` is what refresh reloads."""
    raw_url, mime, filename = _block_file_refs(block)
    path = _file_block_path(block, raw_url)
    if not path:
        return None
    btype = str(block.get("type") or "file")
    if btype not in _MEDIA_BLOCK_TYPES:
        btype = "file"
    name = filename.strip() if isinstance(filename, str) else ""
    item: dict[str, Any] = {
        "type": btype,
        "filename": name or Path(path).name or "file",
        "workspace_path": path,
    }
    if mime:
        item["media_type"] = mime
    return item


def history_attachments_from_message(
    message: Any,
    *,
    chunk_name: str | None = None,
) -> list[dict[str, Any]]:
    """Structured file cards for a delivery tool. Other tools stay text-only."""
    if not _delivers_media(message, chunk_name=chunk_name):
        return []
    out: list[dict[str, Any]] = []
    for block in iter_media_blocks(extract_message_content(message)):
        item = history_attachment_from_block(block)
        if item is not None:
            out.append(item)
    return out


def history_attachments_from_chunk(chunk: dict[str, Any]) -> list[dict[str, Any]]:
    messages = chunk.get("messages")
    if not isinstance(messages, list):
        return []
    raw_name = chunk.get("name")
    chunk_name = raw_name if isinstance(raw_name, str) else None
    out: list[dict[str, Any]] = []
    for message in messages:
        out.extend(history_attachments_from_message(message, chunk_name=chunk_name))
    return out


def history_attachments_from_messages(messages: list[Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for message in messages:
        out.extend(history_attachments_from_message(message))
    return out


def merge_history_attachments(*groups: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep the first card for each workspace path."""
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for group in groups:
        for item in group:
            if not isinstance(item, dict):
                continue
            path = str(item.get("workspace_path") or "").strip()
            if not path or path in seen:
                continue
            seen.add(path)
            out.append(item)
    return out


def _workspace_media_key(raw: str) -> str | None:
    """Workspace-relative key for a schemeless media path.

    ``generated/images/a.jpg`` and ``/generated/images/a.jpg`` both map to
    ``generated/images/a.jpg``. URLs, host-absolute paths, and ``..`` are rejected.
    """
    text = raw.strip()
    if not text or "://" in text or text.startswith("//") or text.startswith("\\\\"):
        return None
    if len(text) >= 2 and text[1] == ":":
        return None
    parts = [
        part for part in text.replace("\\", "/").lstrip("/").split("/") if part not in ("", ".")
    ]
    if not parts or any(part == ".." for part in parts):
        return None
    return "/".join(parts)


__all__ = [
    "MEDIA_PUSH_TOOL_BASES",
    "attachment_frame_dedup_key",
    "attachment_frames_from_tool_result",
    "block_to_content_part",
    "dedup_tool_result_messages",
    "enrich_tool_output_string",
    "enrich_tool_result_for_dashboard",
    "enrich_tool_result_with_backend",
    "OUTBOUND_ATTACHMENTS_KEY",
    "history_attachment_from_block",
    "history_attachments_from_chunk",
    "history_attachments_from_message",
    "history_attachments_from_messages",
    "is_media_push_tool",
    "iter_dashboard_attachment_frames",
    "merge_history_attachments",
    "iter_media_blocks",
    "media_events_from_tool_result",
    "note_live_tool_call",
    "read_media_block_bytes",
    "select_turn_tool_results",
    "tool_message_name",
    "tool_name_base",
]
