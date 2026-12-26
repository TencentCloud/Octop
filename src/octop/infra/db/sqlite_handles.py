"""Read-only Linux process diagnostics for SQLite handles under OCTOP_HOME."""

from __future__ import annotations

import os
import sys
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from octop.infra.db.sqlite_doctor import discover_sqlite_files


@dataclass(frozen=True)
class SqliteHandleGroup:
    database: int
    component: str
    handles: int
    deleted: int
    stale: int
    generations: int
    path_exists: bool


@dataclass(frozen=True)
class SqliteHandleReport:
    status: Literal["ok", "stale", "no_match", "unsupported", "unavailable", "incomplete"]
    files: list[SqliteHandleGroup]


def inspect_sqlite_handles(
    root: Path, pid: int, *, target_path: Path | None = None
) -> SqliteHandleReport:
    """Compare exact DB/WAL/SHM paths with open files without opening SQLite.

    Only ordinal database IDs and aggregate counts leave this function. Never
    expose other descriptors, raw procfs targets or exception text.
    """
    if sys.platform != "linux":
        return SqliteHandleReport("unsupported", [])
    if pid <= 0:
        raise ValueError("Expected a positive PID.")
    try:
        root = root.resolve(strict=True)
        candidates = discover_sqlite_files(root)
        target = target_path.expanduser().resolve() if target_path is not None else None
    except (OSError, RuntimeError):
        return SqliteHandleReport("unavailable", [])
    if target is not None and target not in candidates:
        raise ValueError("--path must be an existing database discovered under OCTOP_HOME.")

    known: dict[str, tuple[int, str]] = {}
    for index, path in enumerate(candidates, start=1):
        if not path.is_relative_to(root) or (target is not None and path != target):
            continue
        for suffix, component in (("", "db"), ("-wal", "wal"), ("-shm", "shm")):
            known[str(path) + suffix] = (index, component)

    if not known:
        return SqliteHandleReport("no_match", [])

    fd_dir = Path("/proc") / str(pid) / "fd"
    try:
        directory = fd_dir.stat()
        descriptors = list(fd_dir.iterdir())
    except OSError:
        return SqliteHandleReport("unavailable", [])

    handles: dict[str, list[tuple[int, int]]] = defaultdict(list)
    deleted: dict[str, int] = defaultdict(int)
    incomplete = False
    for fd in descriptors:
        try:
            link = os.readlink(fd)
            name = link.removesuffix(" (deleted)")
            if name not in known:
                continue
            info = fd.stat()
            # The process may close and reuse the descriptor while we scan.
            if os.readlink(fd) != link:
                incomplete = True
                continue
        except FileNotFoundError:
            continue
        except OSError:
            incomplete = True
            continue
        handles[name].append((info.st_dev, info.st_ino))
        if name != link or info.st_nlink == 0:
            deleted[name] += 1

    # Discard the sample if the process exited or the PID was reused.
    try:
        if not os.path.samestat(directory, fd_dir.stat()):
            return SqliteHandleReport("incomplete", [])
    except OSError:
        return SqliteHandleReport("unavailable", [])

    files: list[SqliteHandleGroup] = []
    for name, (index, component) in known.items():
        if name not in handles:
            continue
        try:
            info = os.lstat(name)
            current = (info.st_dev, info.st_ino)
        except FileNotFoundError:
            current = None
        except OSError:
            incomplete = True
            continue
        opened = handles[name]
        generations = set(opened)
        if current is not None:
            generations.add(current)
        files.append(
            SqliteHandleGroup(
                database=index,
                component=component,
                handles=len(opened),
                deleted=deleted[name],
                stale=sum(identity != current for identity in opened),
                generations=len(generations),
                path_exists=current is not None,
            )
        )
    if incomplete:
        return SqliteHandleReport("incomplete", files)
    if not files:
        return SqliteHandleReport("no_match", [])
    if any(f.deleted or f.stale for f in files):
        return SqliteHandleReport("stale", files)
    return SqliteHandleReport("ok", files)
