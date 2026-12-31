"""Checkpoints for team-member writes that land on the host workspace.

Harness file capture snapshots the member's own workspace, and the host turn
ends before members run. Neither record is the bytes the member actually
wrote. This buffer keeps before/after of the host workspace for one member
turn, then the room fan-in stores it under the persisted assistant message.
"""

from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Any

from octop.infra.agents.file_checkpoints import save_checkpoints
from octop.infra.utils.read_content import coerce_read_content

logger = logging.getLogger(__name__)

# Same ceiling as harness file capture: an unreadable or oversized file is
# skipped. Recording None would make rewind delete a file we never read.
_SNAPSHOT_LIMIT = 10_000_000

_LOCK = threading.Lock()
# (room thread, speaker) -> path -> merged write
_BUFFER: dict[tuple[str, str], dict[str, dict[str, Any]]] = {}


def snapshot_workspace_text(workspace: Any, path: str) -> tuple[str | None, bool]:
    """Return ``(text, skip)`` for one host-workspace path.

    ``(None, False)`` means the file is confirmed absent. ``skip`` means the
    bytes are unknown, so the caller must not record the path.
    """
    if not path or workspace is None:
        return None, True
    try:
        strict = getattr(workspace, "exists_strict", None)
        if callable(strict):
            probe = strict(path)
            if probe is None:
                return None, True
            if not probe:
                return None, False
            materialize = getattr(workspace, "materialize_local", None)
            if not callable(materialize):
                return None, True
            local = materialize(path, map_system_paths=False)
            if local is None:
                return None, True
            if local.stat().st_size > _SNAPSHOT_LIMIT:
                return None, True
            text = local.read_bytes().decode("utf-8")
            if len(text) > _SNAPSHOT_LIMIT:
                return None, True
            return text, False
        if not workspace.exists(path):
            return None, False
        text = coerce_read_content(workspace.read_text(path))
        if len(text) > _SNAPSHOT_LIMIT:
            return None, True
        return text, False
    except Exception:
        logger.debug("team host checkpoint snapshot failed for %r", path, exc_info=True)
        return None, True


def note_team_host_write(
    *,
    host_id: str,
    room_thread: str,
    speaker_id: str,
    path: str,
    before: str | None,
    after: str | None,
    tool_name: str,
) -> None:
    """Remember one successful host-workspace write for this member turn."""
    if not host_id or not room_thread or not speaker_id or not path:
        return
    key = (room_thread, speaker_id)
    with _LOCK:
        bucket = _BUFFER.setdefault(key, {})
        current = bucket.get(path)
        if current is None:
            bucket[path] = {
                "path": path,
                "before": before,
                "after": after,
                "write_count": 1,
                "tool_names": [tool_name] if tool_name else [],
            }
            return
        current["after"] = after
        current["write_count"] = int(current["write_count"]) + 1
        names = current["tool_names"]
        if tool_name and tool_name not in names:
            names.append(tool_name)


def take_team_host_writes(room_thread: str, speaker_id: str) -> list[dict[str, Any]]:
    """Remove and return this member's host writes. Same-path edits collapse."""
    if not room_thread or not speaker_id:
        return []
    with _LOCK:
        bucket = _BUFFER.pop((room_thread, speaker_id), None)
    if not bucket:
        return []
    changes: list[dict[str, Any]] = []
    for item in bucket.values():
        if item.get("before") == item.get("after"):
            continue
        changes.append(item)
    return changes


def drop_team_host_writes(room_thread: str, speaker_id: str) -> None:
    """Discard a turn that will not be fanned into the room."""
    if not room_thread or not speaker_id:
        return
    with _LOCK:
        _BUFFER.pop((room_thread, speaker_id), None)


def persist_team_host_checkpoints(
    workspace: Path,
    room_thread: str,
    message_id: str,
    changes: list[dict[str, Any]],
) -> None:
    if not changes or not room_thread or not message_id:
        return
    save_checkpoints(workspace, room_thread, message_id, changes)
