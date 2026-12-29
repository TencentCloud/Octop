"""Helpers for extracting structured compaction events from harness streams."""

from __future__ import annotations

from typing import Any


def _summary_preview(summary_message: Any, *, max_chars: int = 240) -> str:
    if isinstance(summary_message, dict):
        content = summary_message.get("content", "")
    else:
        content = getattr(summary_message, "content", "")
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict):
                text = block.get("text")
                if isinstance(text, str):
                    parts.append(text)
        text = " ".join(part.strip() for part in parts if part.strip())
    else:
        text = str(content or "").strip()
    return text[:max_chars]


def compacted_chunk_from_stream_chunk(chunk: dict[str, Any]) -> dict[str, Any] | None:
    """Return a normalized ``compacted`` chunk if *chunk* represents compaction.

    Handles both native ``type="compacted"`` events (emitted by newer
    ``octop-harness`` releases) and ``state_update`` frames carrying
    ``_summarization_event`` (compat bridge for ``octop-harness==1.0.17``).
    """
    ctype = chunk.get("type")
    if ctype == "compacted":
        return chunk
    if ctype != "state_update":
        return None
    data = chunk.get("data")
    if not isinstance(data, dict):
        return None
    raw_event = data.get("_summarization_event")
    if not isinstance(raw_event, dict):
        return None
    cutoff_index = raw_event.get("cutoff_index")
    created_at_index = raw_event.get("created_at_index")
    summarized_count = (
        cutoff_index
        if isinstance(cutoff_index, int) and not isinstance(cutoff_index, bool) and cutoff_index > 0
        else 0
    )
    if (
        isinstance(created_at_index, int)
        and not isinstance(created_at_index, bool)
        and created_at_index >= summarized_count
    ):
        preserved_count = max(0, created_at_index - summarized_count)
    else:
        preserved_count = 0
    summary = (
        _summary_preview(raw_event.get("summary_message"))
        or f"compacted {summarized_count} messages"
    )
    event: dict[str, Any] = {
        "type": "compacted",
        "node": chunk.get("node", ""),
        "summarized_count": summarized_count,
        "preserved_count": preserved_count,
        "removed_tokens": 0,
        "summary": summary,
    }
    file_path = raw_event.get("file_path")
    if isinstance(file_path, str) and file_path:
        event["file_path"] = file_path
    cutoff_id = raw_event.get("cutoff_message_id")
    if isinstance(cutoff_id, str) and cutoff_id:
        event["cutoff_message_id"] = cutoff_id
    return event


def compaction_dedupe_key(chunk: dict[str, Any]) -> tuple[int, str]:
    """Stable per-turn key to prevent double-recording native + bridge events."""
    raw_count = chunk.get("summarized_count", 0)
    count = (
        raw_count
        if isinstance(raw_count, int) and not isinstance(raw_count, bool) and raw_count >= 0
        else 0
    )
    marker = str(chunk.get("cutoff_message_id") or chunk.get("file_path") or "")
    return (count, marker)
