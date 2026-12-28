"""Assemble octop-harness stream requests and multimodal user content."""

from __future__ import annotations

from collections.abc import Sequence
from copy import deepcopy
from typing import Any

from octop_gateway.media import MediaBackend
from octop_gateway.models import ContentPart, FileContent, ImageContent, InboundMessage, TextContent

from octop.i18n.domains.attachment import (
    attachment_empty_image,
    attachment_empty_message,
    attachment_extracted_body,
)
from octop.i18n.domains.channel import telegram_quote_prompt
from octop.infra.gateway.media.attachment_hints import (
    VISION_MAX_COUNT,
    content_blocks_need_vision,
    hints_from_content_parts,
    materialize_image_part,
)
from octop.infra.gateway.media.ingress import AgentBackedMediaBackend
from octop.infra.gateway.process.message_keys import images_from_message
from octop.infra.utils.anydoc_convert import (
    extract_markdown,
    prefers_anydoc,
    truncate_for_chat,
)
from octop.infra.utils.locale import Locale, normalize_locale

_EXTENSIONS_NOT_PROVIDED = object()


def _image_part_signature(part: ImageContent) -> str:
    return part.local_path or part.url or part.data or ""


def _collect_group_context_images(
    msg: InboundMessage,
    *,
    existing_images: Sequence[ImageContent],
    max_count: int,
) -> list[tuple[int, int, ImageContent]]:
    """Select recent unique images from ``group_context`` within remaining vision quota."""
    remaining = max(0, max_count - len(existing_images))
    if remaining <= 0 or msg.group_context is None or not msg.group_context.messages:
        return []
    seen = {sig for part in existing_images if (sig := _image_part_signature(part))}
    candidates: list[tuple[int, int, ImageContent]] = []
    for msg_idx, item in enumerate(msg.group_context.messages):
        for part_idx, part in enumerate(item.content):
            if isinstance(part, ImageContent) and _image_part_signature(part):
                candidates.append((msg_idx, part_idx, part))
    selected: list[tuple[int, int, ImageContent]] = []
    for msg_idx, part_idx, part in reversed(candidates):
        if len(selected) >= remaining:
            break
        sig = _image_part_signature(part)
        if sig in seen:
            continue
        seen.add(sig)
        selected.append((msg_idx, part_idx, part))
    selected.reverse()
    return selected


def _group_message_segments(
    item: Any,
    *,
    msg_idx: int,
    workspace: Any,
    locale: str | Locale,
    promoted_bg_parts: set[tuple[int, int]] | None,
) -> list[str]:
    remaining_parts: list[ContentPart] = []
    has_promoted = False
    for part_idx, part in enumerate(item.content):
        if (
            promoted_bg_parts
            and isinstance(part, ImageContent)
            and (msg_idx, part_idx) in promoted_bg_parts
        ):
            has_promoted = True
            continue
        remaining_parts.append(part)
    base_text = item.text or ""
    if has_promoted:
        language = normalize_locale(str(locale))
        marker = "[图片]" if language == "zh" else "[image]"
        if "[图片]" not in base_text and "[image]" not in base_text.lower():
            base_text = f"{base_text} {marker}".strip() if base_text else marker
    segments = [base_text] if base_text else []
    segments.extend(
        hints_from_content_parts(
            remaining_parts,
            workspace=workspace,
            locale=locale,
            skip_vision_images=False,
        )
    )
    return segments


def _workspace_from_media_backend(media_backend: MediaBackend | None) -> Any:
    if isinstance(media_backend, AgentBackedMediaBackend):
        return media_backend._workspace
    return None


async def _extracted_document_texts(
    msg: InboundMessage,
    *,
    media_backend: MediaBackend | None,
    locale: str | Locale,
) -> list[str]:
    """Inline Markdown for OLE office attachments (``.wps`` / ``.doc``) via anydoc."""
    if media_backend is None or not hasattr(media_backend, "read"):
        return []
    blocks: list[str] = []
    for part in msg.content:
        if not isinstance(part, FileContent) or not part.local_path:
            continue
        filename = part.filename or part.local_path.rsplit("/", 1)[-1]
        media_type = part.mime_type or ""
        if not prefers_anydoc(filename=filename, media_type=media_type):
            continue
        try:
            data = await media_backend.read(part.local_path)
        except Exception:
            continue
        markdown = truncate_for_chat(extract_markdown(data, filename=filename))
        if not markdown:
            continue
        blocks.append(attachment_extracted_body(filename=filename, body=markdown, locale=locale))
    return blocks


def _group_turn_text(
    msg: InboundMessage,
    current_text: str,
    *,
    workspace: Any = None,
    locale: str | Locale = "en",
    promoted_bg_parts: set[tuple[int, int]] | None = None,
) -> str:
    """Render short-lived group context without creating durable fake turns."""
    context = msg.group_context
    if context is None:
        return current_text

    language = normalize_locale(str(locale))
    anonymous_labels: dict[str, str] = {}

    def sender_label(sender_id: str, sender_name: str) -> str:
        safe_id = " ".join(sender_id.split()) or "unknown"
        safe_name = " ".join(sender_name.split())
        if safe_name and safe_name != safe_id:
            return safe_name
        if safe_id not in anonymous_labels:
            index = len(anonymous_labels) + 1
            anonymous_labels[safe_id] = (
                f"群成员{index}" if language == "zh" else f"Group member {index}"
            )
        return anonymous_labels[safe_id]

    context_header = (
        "【群聊背景｜仅供参考】" if language == "zh" else "[Group context | reference only]"
    )
    current_header = (
        "【当前群消息｜请回复这条消息】"
        if language == "zh"
        else "[Current group message | reply to this]"
    )

    lines: list[str] = []
    if context.messages:
        lines.append(context_header)
        for msg_idx, item in enumerate(context.messages):
            label = sender_label(item.sender_id, item.sender_name)
            segments = _group_message_segments(
                item,
                msg_idx=msg_idx,
                workspace=workspace,
                locale=locale,
                promoted_bg_parts=promoted_bg_parts,
            )
            for segment in segments:
                segment_lines = segment.splitlines() or [""]
                lines.append(f"[{label}] {segment_lines[0]}")
                lines.extend(f"  {line}" for line in segment_lines[1:])
        lines.append("")

    sender_id = str(msg.metadata.get("sender_id") or "unknown")
    sender_name = str(msg.metadata.get("sender_name") or "")
    lines.extend(
        [
            current_header,
            f"[{sender_label(sender_id, sender_name)}] {current_text}",
        ]
    )
    return "\n".join(lines)


async def build_content_from_message(
    msg: InboundMessage,
    *,
    media_backend: MediaBackend | None = None,
    locale: str | Locale = "en",
) -> str | list[dict[str, Any]]:
    """Convert ``InboundMessage.content`` into harness user content.

    Images within :data:`VISION_MAX_COUNT` / size limits become ``image_url``
    blocks; excess / oversized / non-image attachments become path-hint text.
    """
    workspace = _workspace_from_media_backend(media_backend)
    images = images_from_message(msg)

    vision_parts: list[ImageContent] = []
    excess_images: list[ImageContent] = []
    for i, part in enumerate(images):
        if i < VISION_MAX_COUNT:
            vision_parts.append(part)
        else:
            excess_images.append(part)

    file_hints = hints_from_content_parts(
        msg.content,
        workspace=workspace,
        locale=locale,
        skip_vision_images=True,
    )
    # Vision parts that cannot be re-encoded may still degrade to hints inside
    # materialize; excess images always become path hints.
    if excess_images:
        file_hints.extend(
            hints_from_content_parts(
                excess_images,
                workspace=workspace,
                locale=locale,
                skip_vision_images=False,
            )
        )

    image_blocks: list[dict[str, Any]] = []
    promoted_sigs: set[str] = set()
    for part in vision_parts:
        block = await materialize_image_part(
            part,
            media_backend=media_backend,
            workspace=workspace,
            locale=locale,
        )
        if block is None:
            continue
        if block.get("type") == "text":
            # Degraded to path hint (oversized / unloadable).
            text = str(block.get("text") or "").strip()
            if text:
                file_hints.append(text)
            continue
        image_blocks.append(block)
        sig = _image_part_signature(part)
        if sig:
            promoted_sigs.add(sig)

    promoted_bg_parts: set[tuple[int, int]] = set()
    for msg_idx, part_idx, bg_part in _collect_group_context_images(
        msg,
        existing_images=vision_parts,
        max_count=VISION_MAX_COUNT,
    ):
        block = await materialize_image_part(
            bg_part,
            media_backend=media_backend,
            workspace=workspace,
            locale=locale,
        )
        if block is None or block.get("type") == "text":
            continue
        image_blocks.append(block)
        promoted_bg_parts.add((msg_idx, part_idx))
        sig = _image_part_signature(bg_part)
        if sig:
            promoted_sigs.add(sig)
    if promoted_sigs and msg.group_context is not None:
        for msg_idx, item in enumerate(msg.group_context.messages):
            for part_idx, ctx_part in enumerate(item.content):
                if (
                    isinstance(ctx_part, ImageContent)
                    and _image_part_signature(ctx_part) in promoted_sigs
                ):
                    promoted_bg_parts.add((msg_idx, part_idx))

    extracted = await _extracted_document_texts(msg, media_backend=media_backend, locale=locale)
    current_text = "\n\n".join(part for part in [msg.text or "", *file_hints, *extracted] if part)
    # Commands and HITL answers are consumed before request assembly. Keep their
    # control text intact and add quoted context only to the model's user turn.
    # Telegram replies may refer to another expert, topic, or an older message
    # outside the current history. Keep their context even when we sent it.
    if msg.channel_type in (
        "telegram",
        "qq",
        "discord",
        "slack",
        "whatsapp",
        "feishu",
        "wecom",
    ):
        quote = msg.metadata.get("reply_quote_text") or (
            None
            if msg.channel_type == "qq" and msg.metadata.get("reply_to_is_own_bot")
            else msg.metadata.get("reply_to_text")
        )
        if isinstance(quote, str) and quote:
            current_text = telegram_quote_prompt(quote, locale) + current_text
    combined_text = _group_turn_text(
        msg,
        current_text,
        workspace=workspace,
        locale=locale,
        promoted_bg_parts=promoted_bg_parts or None,
    )
    if not image_blocks:
        return combined_text or attachment_empty_message(locale)

    blocks: list[dict[str, Any]] = [
        {"type": "text", "text": combined_text or attachment_empty_image(locale)}
    ]
    blocks.extend(image_blocks)
    return blocks


def content_from_parts(
    parts: Sequence[ContentPart],
    *,
    media_backend: MediaBackend | None = None,
    locale: str | Locale = "en",
) -> str | list[dict[str, Any]]:
    """Sync helper for tests — no vision size gate (inline/url only)."""
    texts: list[str] = []
    images: list[ImageContent] = []
    for part in parts:
        if isinstance(part, TextContent):
            if part.text:
                texts.append(part.text)
        elif isinstance(part, ImageContent):
            images.append(part)
    texts.extend(
        hints_from_content_parts(
            parts,
            workspace=_workspace_from_media_backend(media_backend),
            locale=locale,
        )
    )
    return _build_content_sync(
        text="\n\n".join(texts),
        images=images or None,
        media_backend=media_backend,
        locale=locale,
    )


def build_content(
    *,
    text: str = "",
    images: Sequence[ImageContent | dict[str, Any]] | None = None,
    media_backend: MediaBackend | None = None,
    locale: str | Locale = "en",
) -> str | list[dict[str, Any]]:
    """Sync build for unit tests / callers with already-resolved image bytes."""
    return _build_content_sync(
        text=text,
        images=images,
        media_backend=media_backend,
        locale=locale,
    )


def _build_content_sync(
    *,
    text: str,
    images: Sequence[ImageContent | dict[str, Any]] | None,
    media_backend: MediaBackend | None,
    locale: str | Locale,
) -> str | list[dict[str, Any]]:
    from octop.infra.gateway.media.attachment_hints import make_image_url_block  # noqa: PLC0415

    image_blocks: list[dict[str, Any]] = []
    for part in images or ():
        if isinstance(part, ImageContent):
            if part.data:
                mime = part.mime_type or "image/png"
                image_blocks.append(make_image_url_block(part.data, mime))
            elif part.url and part.url.startswith(("http://", "https://")):
                image_blocks.append({"type": "image_url", "image_url": {"url": part.url}})
            elif part.local_path and media_backend is not None:
                # Best-effort sync read for tests using FileSystemMediaBackend.
                from pathlib import Path  # noqa: PLC0415

                local = media_backend.get_local_path(part.local_path)
                if local is not None and Path(local).is_file():
                    import base64  # noqa: PLC0415
                    import mimetypes  # noqa: PLC0415

                    raw = Path(local).read_bytes()
                    mime = part.mime_type or mimetypes.guess_type(part.local_path)[0] or "image/png"
                    image_blocks.append(make_image_url_block(base64.b64encode(raw).decode(), mime))
        elif isinstance(part, dict):
            image_blocks.append(part)

    if not image_blocks:
        return text or attachment_empty_message(locale)

    blocks: list[dict[str, Any]] = [
        {"type": "text", "text": text or attachment_empty_image(locale)}
    ]
    blocks.extend(image_blocks)
    return blocks


def build_harness_request(
    *,
    thread_id: str,
    user_id: int,
    source: str,
    agent_id: str | None = None,
    session_key: str | None = None,
    text: str = "",
    images: Sequence[ImageContent | dict[str, Any]] | None = None,
    content: str | list[dict[str, Any]] | None = None,
    messages: list[Any] | None = None,
    extensions: Any = _EXTENSIONS_NOT_PROVIDED,
    model: str | None = None,
    auto_route: bool = False,
    message_kwargs: dict[str, Any] | None = None,
    reasoning_overrides: dict[str, Any] | None = None,
    allowed_tools: list[str] | None = None,
    message_id: str | None = None,
    api_user_id: int | None = None,
) -> dict[str, Any]:
    if messages is not None:
        req: dict[str, Any] = {
            "messages": messages,
            "thread_id": thread_id,
            "user": str(user_id),
            "source": source,
        }
        if agent_id is not None:
            req["agent_id"] = agent_id
        configurable = _turn_configurable(
            auto_route=auto_route,
            session_key=session_key,
            reasoning_overrides=reasoning_overrides,
            api_user_id=api_user_id,
            extensions=extensions,
        )
        if configurable:
            req["configurable"] = configurable
        if model:
            req["model"] = model
        if allowed_tools is not None:
            req["allowed_tools"] = list(allowed_tools)
        return req

    payload = content if content is not None else build_content(text=text, images=images)
    stored_id = (message_id or "").strip() or None
    from octop.infra.gateway.process.message_keys import AUTHOR_USER_ID_KEY  # noqa: PLC0415

    kwargs = dict(message_kwargs or {})
    if user_id > 0:
        kwargs[AUTHOR_USER_ID_KEY] = user_id
    if isinstance(payload, list) or kwargs or stored_id:
        from langchain_core.messages import HumanMessage  # noqa: PLC0415

        msg_list: list[Any] = [
            HumanMessage(
                content=payload,  # type: ignore[arg-type]
                additional_kwargs=kwargs,
                **({"id": stored_id} if stored_id else {}),
            )
        ]
    else:
        msg_list = [{"role": "user", "content": payload}]

    req = {
        "messages": msg_list,
        "thread_id": thread_id,
        "user": str(user_id),
        "source": source,
    }
    if agent_id is not None:
        req["agent_id"] = agent_id
    configurable = _turn_configurable(
        auto_route=auto_route,
        session_key=session_key,
        reasoning_overrides=reasoning_overrides,
        api_user_id=api_user_id,
        extensions=extensions,
    )
    if configurable:
        req["configurable"] = configurable
    if model:
        req["model"] = model
    if allowed_tools is not None:
        req["allowed_tools"] = list(allowed_tools)
    return req


def _turn_configurable(
    *,
    auto_route: bool,
    session_key: str | None,
    reasoning_overrides: dict[str, Any] | None,
    api_user_id: int | None,
    extensions: Any,
) -> dict[str, Any]:
    """Runtime config Octop sets. The model cannot supply ``octop_api_user``."""
    from octop.infra.auth.agent_access import OCTOP_API_USER_KEY  # noqa: PLC0415

    configurable: dict[str, Any] = {}
    if auto_route:
        configurable["octop_auto_route"] = True
    if session_key is not None:
        configurable["session_key"] = session_key
    if reasoning_overrides:
        configurable["octop_reasoning_overrides"] = reasoning_overrides
    if api_user_id is not None and api_user_id > 0:
        configurable[OCTOP_API_USER_KEY] = int(api_user_id)
    if extensions is not _EXTENSIONS_NOT_PROVIDED:
        configurable["octop_extensions"] = deepcopy(extensions)
    return configurable


# Re-export for callers that previously imported from here.
__all__ = [
    "build_content",
    "build_content_from_message",
    "build_harness_request",
    "content_blocks_need_vision",
    "content_from_parts",
]
