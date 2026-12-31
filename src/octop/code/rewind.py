"""Undo or redo the most recent checkpoint, preserving subsequent user edits."""

from pathlib import Path
from typing import Any

from octop.infra.agents import file_checkpoints as checkpoints


def rewind(home: Path, thread: str, workspace: Any, redo: bool) -> list[str] | None:
    key = checkpoints.latest_message_id(home, thread)
    if not key:
        return []
    state = checkpoints.load_turn_state(home, thread, key)
    if state["reverted"] != redo:
        return []
    changes = state["changes"]
    if redo:
        changes = [{**c, "before": c["after"], "after": c["before"]} for c in changes]
    current: dict[str, str | None] = {}
    for change in changes:
        path = change["path"]
        # Match the harness snapshot byte-for-byte, including CRLF and BOM.
        try:
            exists = workspace.exists_strict(path)
            if exists is None:
                return None
            data = workspace.download_bytes(path) if exists else None
            if exists and data is None:
                return None
            current[path] = data.decode("utf-8") if data is not None else None
        except (OSError, UnicodeDecodeError):
            return None
    groups = checkpoints.classify_rewind(changes, current)
    if groups["unsafe"]:
        return None
    paths = checkpoints.apply_rewind(workspace, groups["safe"])
    if redo:
        checkpoints.save_checkpoints(home, thread, key, state["changes"])
    else:
        checkpoints.mark_turn_reverted(home, thread, key)
    return paths
