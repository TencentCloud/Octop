"""Which threads were started in which project, newest first."""

from __future__ import annotations

import os
import time
import uuid
from pathlib import Path
from typing import Any

from octop.infra.utils.json_file import JsonFileCorruptError, read_json_object, write_json_atomic

_KEEP = 30


def new_thread_id() -> str:
    return f"octop-{uuid.uuid4().hex}"


def list_sessions(
    store: Path, project: Path, *, agent_id: str | None = None
) -> list[dict[str, Any]]:
    return _entries(read_json_object(store) or {}, project, agent_id)


def _entries(
    data: dict[str, Any], project: Path, agent_id: str | None = None
) -> list[dict[str, Any]]:
    entry = data.get(str(project))
    # The first format kept a single object per project.
    items = entry if isinstance(entry, list) else [entry]
    result = []
    for item in items:
        if not isinstance(item, dict):
            continue
        thread = item.get("thread_id")
        owner = item.get("agent_id")
        if (
            not isinstance(thread, str)
            or not thread
            or thread in (".", "..")
            or any(c in thread for c in "/\\:\0")
        ):
            continue
        if not isinstance(owner, str) or not owner or (agent_id is not None and agent_id != owner):
            continue
        row = dict(item)
        if not isinstance(row.get("title"), str):
            row["title"] = thread
        stamp = row.get("at")
        if stamp is not None and (
            not isinstance(stamp, (float, int)) or not 0 <= stamp < 253402214400
        ):
            row.pop("at", None)
        result.append(row)
    return result


def _backup_corrupt(store: Path) -> Path:
    raw = store.read_bytes()
    index = 0
    while True:
        suffix = ".corrupt" if index == 0 else f".corrupt.{index}"
        backup = store.with_name(store.name + suffix)
        try:
            fd = os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            index += 1
            continue
        with os.fdopen(fd, "wb") as handle:
            handle.write(raw)
        return backup


def _read_for_write(store: Path) -> tuple[dict[str, Any], Path | None]:
    try:
        return read_json_object(store) or {}, None
    except JsonFileCorruptError:
        return {}, _backup_corrupt(store)


def save_session(
    store: Path, project: Path, *, thread_id: str, agent_id: str, title: str, parent: str = ""
) -> Path | None:
    """Save a session. A corrupt index is backed up first; the backup path is returned."""
    data, backup = _read_for_write(store)
    items = _entries(data, project)
    old = next((item for item in items if item["thread_id"] == thread_id), None)
    item = {
        "thread_id": thread_id,
        "agent_id": agent_id,
        "title": (old or {}).get("title") or " ".join(title.split())[:80],
        "at": int(time.time()),
    }
    if parent or (old or {}).get("parent"):
        item["parent"] = parent or (old or {})["parent"]
    data[str(project)] = [item, *[i for i in items if i["thread_id"] != thread_id]][:_KEEP]
    write_json_atomic(store, data)
    return backup


def rename_session(store: Path, project: Path, thread_id: str, title: str) -> bool:
    """Rename one saved session. False when that thread is not in the index."""
    cleaned = " ".join(title.split())[:80]
    if not cleaned:
        return False
    data, _backup = _read_for_write(store)
    items = _entries(data, project)
    found = False
    updated: list[dict[str, Any]] = []
    for item in items:
        if item["thread_id"] == thread_id:
            updated.append({**item, "title": cleaned})
            found = True
        else:
            updated.append(item)
    if not found:
        return False
    data[str(project)] = updated
    write_json_atomic(store, data)
    return True


def delete_session(store: Path, project: Path, thread_id: str) -> bool:
    """Drop one session from the index. The checkpoint itself is left in place."""
    data, _backup = _read_for_write(store)
    items = _entries(data, project)
    kept = [item for item in items if item["thread_id"] != thread_id]
    if len(kept) == len(items):
        return False
    data[str(project)] = kept
    write_json_atomic(store, data)
    return True


def import_session(store: Path, project: Path, item: dict[str, Any]) -> None:
    """Append a legacy session after existing ones, keeping its original timestamp."""
    data, _backup = _read_for_write(store)
    items = _entries(data, project)
    thread_id = str(item["thread_id"])
    if any(i["thread_id"] == thread_id for i in items):
        return
    migrated = {
        "thread_id": thread_id,
        "agent_id": str(item["agent_id"]),
        "title": " ".join(str(item.get("title") or thread_id).split())[:80],
        "at": item.get("at") or int(time.time()),
    }
    data[str(project)] = [*items, migrated][:_KEEP]
    write_json_atomic(store, data)


def project_sessions(store: Path, agent_id: str) -> list[tuple[Path, dict[str, Any]]]:
    """Read an expert's index once, without opening any listed project."""
    data = read_json_object(store) or {}
    return [
        (project, row)
        for key in data
        if "\0" not in key and (project := Path(key)).is_absolute()
        for row in _entries(data, project, agent_id)
    ]
