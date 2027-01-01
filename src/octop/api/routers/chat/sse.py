"""SSE / WebSocket frame formatting helpers."""

from __future__ import annotations

import asyncio
import json
from typing import Any

# A frame at least this large is serialized off the event loop. The dashboard
# document is served by the same loop, and dumping a multi-megabyte tool
# result inline leaves a refresh unserved until dumps returns.
_OFFLOOP_FRAME_CHARS = 32_768
_OFFLOOP_FRAME_TYPES = frozenset({"tool_result", "attachment", "frame"})


def json_chunk_default(obj: Any) -> Any:
    """Fallback serializer for types json.dumps can't handle natively."""
    if hasattr(obj, "model_dump"):
        try:
            return obj.model_dump()
        except Exception:
            pass
    if hasattr(obj, "dict"):
        try:
            return obj.dict()
        except Exception:
            pass
    return repr(obj)


def _value_is_heavy(value: Any, limit: int) -> bool:
    if isinstance(value, str):
        return len(value) >= limit
    if isinstance(value, dict):
        return any(_value_is_heavy(item, limit) for item in value.values())
    if isinstance(value, list):
        if len(value) > 32:
            return True
        return any(_value_is_heavy(item, limit) for item in value)
    return False


def frame_is_heavy(frame: dict[str, Any]) -> bool:
    """True when serializing *frame* on the event loop would stall page loads."""
    kind = frame.get("type")
    if isinstance(kind, str) and kind in _OFFLOOP_FRAME_TYPES:
        return True
    return _value_is_heavy(frame, _OFFLOOP_FRAME_CHARS)


def dumps_frame(frame: dict[str, Any]) -> str:
    return json.dumps(frame, ensure_ascii=False, default=json_chunk_default)


async def dumps_ws_frame(frame: dict[str, Any]) -> str:
    """Serialize a dashboard WebSocket frame, off-loop when the payload is large."""
    if frame_is_heavy(frame):
        return await asyncio.to_thread(dumps_frame, frame)
    return dumps_frame(frame)


def format_sse(event: str, data: Any) -> str:
    if isinstance(data, str):
        payload = data
    else:
        try:
            payload = json.dumps(data, ensure_ascii=False, default=json_chunk_default)
        except Exception:
            payload = json.dumps({"type": "error", "message": "chunk not serializable"})
    return f"event: {event}\ndata: {payload}\n\n"
