"""Workspace file size probing and local-mount resolution (#3229).

Uses ``BackendWorkspace.astat`` / ``local_file_path`` when running on a newer
``octop-harness`` release, while staying 100% compatible with
``octop-harness==1.0.14`` without ever triggering full remote downloads.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

from octop_harness.backends.utils import materialize_storage_path
from octop_harness.backends.workspace import BackendWorkspace

from octop.infra.errors import ErrorCode, OctopError

MAX_PREVIEW_FILE_BYTES = 10 * 1024 * 1024  # 10 MiB


def has_local_mount(workspace: BackendWorkspace) -> bool:
    backend = getattr(workspace, "backend", None)
    if backend is None or getattr(backend, "sandbox_fs", False):
        return False
    return materialize_storage_path("/", backend=backend, must_exist=False) is not None


def resolve_local_workspace_file(workspace: BackendWorkspace, io_path: str) -> Path | None:
    """Return a host filesystem ``Path`` for *io_path* if locally mounted.

    Never triggers ``_materialize_via_download`` on remote or sandbox backends.
    """
    local_fn = getattr(workspace, "local_file_path", None)
    if callable(local_fn):
        result = local_fn(io_path)
        return result if isinstance(result, Path) and result.is_file() else None
    if not has_local_mount(workspace):
        return None
    try:
        local = workspace.materialize_local(io_path)
    except Exception:
        return None
    if local is not None and local.is_file():
        return local
    return None


async def _probe_remote_size_via_ls(workspace: BackendWorkspace, io_path: str) -> int | None:
    cleaned = io_path.strip().replace("\\", "/").rstrip("/")
    if not cleaned or cleaned == ".":
        return None
    parent = cleaned.rsplit("/", 1)[0] if "/" in cleaned else "."
    if not parent:
        parent = "."
    basename = cleaned.rsplit("/", 1)[-1]
    try:
        ls_res = await workspace.als(parent)
    except Exception:
        return None
    entries: list[Any] = getattr(ls_res, "entries", None) or []
    for entry in entries:
        entry_path = entry.get("path") if isinstance(entry, dict) else getattr(entry, "path", None)
        if not isinstance(entry_path, str):
            continue
        norm_entry = entry_path.strip().replace("\\", "/").rstrip("/")
        if norm_entry != cleaned and norm_entry.rsplit("/", 1)[-1] != basename:
            continue
        raw_size = entry.get("size") if isinstance(entry, dict) else getattr(entry, "size", None)
        if isinstance(raw_size, int) and raw_size >= 0:
            return raw_size
    return None


async def probe_workspace_file_size(workspace: BackendWorkspace, io_path: str) -> int | None:
    """Return byte size of *io_path* without reading its content, or ``None`` if unknown."""
    astat_fn = getattr(workspace, "astat", None)
    if callable(astat_fn):
        try:
            st = await astat_fn(io_path)
        except Exception:
            st = None
        if st is not None:
            if getattr(st, "is_dir", False):
                return None
            raw = getattr(st, "size", None)
            if isinstance(raw, int) and raw >= 0:
                return raw

    local = await asyncio.to_thread(resolve_local_workspace_file, workspace, io_path)
    if local is not None:
        try:
            return int(local.stat().st_size)
        except OSError:
            return None

    return await _probe_remote_size_via_ls(workspace, io_path)


async def assert_workspace_preview_size(
    workspace: BackendWorkspace,
    io_path: str,
    *,
    max_bytes: int = MAX_PREVIEW_FILE_BYTES,
) -> None:
    """Raise ``413 WORKSPACE_FILE_TOO_LARGE`` when *io_path* exceeds the preview cap."""
    size = await probe_workspace_file_size(workspace, io_path)
    if size is not None and size > max_bytes:
        max_mb = max(1, max_bytes // (1024 * 1024))
        raise OctopError(
            ErrorCode.WORKSPACE_FILE_TOO_LARGE,
            f"file exceeds {max_mb}MB preview limit",
            details={"max_mb": max_mb, "size": size},
        )


__all__ = [
    "MAX_PREVIEW_FILE_BYTES",
    "assert_workspace_preview_size",
    "has_local_mount",
    "probe_workspace_file_size",
    "resolve_local_workspace_file",
]
