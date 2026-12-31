"""Direct host project-workspace file browser, editor, upload, and preview endpoints."""

from __future__ import annotations

import asyncio
import mimetypes
import os
import shutil
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from octop.api.common.content_disposition import content_disposition
from octop.api.common.project_workspace import (
    resolve_user_project_workspace,
    user_workspace_root_policy,
)
from octop.api.common.upload_limit import read_upload_capped
from octop.api.common.workspace import file_info_to_dict, reanchor_entry_path
from octop.api.deps import current_user, get_server
from octop.config import DEFAULT_MAX_UPLOAD_MB, upload_mb_to_bytes
from octop.infra.backend.mention_index import collect_mention_paths
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.media.inbound_store import INBOUND_EXTENSION_MEDIA_TYPES
from octop.infra.users.identity import User
from octop.infra.utils.doc_edit import DocConverter, get_doc_converter
from octop.infra.utils.host_dirs import assert_safe_host_path

router = APIRouter(prefix="/workspaces")

_MAX_TEXT_READ_BYTES = 2 * 1024 * 1024
_MAX_TREE_ENTRIES = 500


class WriteWorkspaceFileBody(BaseModel):
    content: str


class MoveWorkspaceFileBody(BaseModel):
    destination: str


def _clean_rel(raw: str) -> str:
    text = (raw or "").strip().replace("\\", "/")
    if "\0" in text:
        raise OctopError(ErrorCode.FORBIDDEN, "invalid path")
    stripped = text.strip("/")
    if not stripped or stripped == ".":
        return ""
    parts = [p for p in stripped.split("/") if p]
    if any(p in {".", ".."} for p in parts):
        raise OctopError(ErrorCode.FORBIDDEN, "path escapes workspace")
    return "/".join(parts)


def _resolve_existing_or_new_path(
    ws_root: Path,
    raw_rel: str,
    *,
    user_id: int,
    server: Any,
    allow_root: bool = False,
) -> tuple[Path, str]:
    """Resolve *raw_rel* inside *ws_root* while blocking symlink/path escapes."""
    rel = _clean_rel(raw_rel)
    if not rel and not allow_root:
        raise OctopError(ErrorCode.FORBIDDEN, "cannot modify workspace root")

    ws_real = Path(os.path.realpath(os.fspath(ws_root)))
    candidate = ws_real if not rel else ws_real / rel

    # Walk nearest existing ancestor to catch symlink escape even for non-existent leaf paths.
    probe = candidate
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    probe_real = Path(os.path.realpath(os.fspath(probe)))
    if probe_real != ws_real and ws_real not in probe_real.parents:
        raise OctopError(ErrorCode.FORBIDDEN, "path escapes workspace")

    if candidate.exists() or os.path.lexists(candidate):
        resolved = Path(os.path.realpath(os.fspath(candidate)))
    else:
        resolved = probe_real / candidate.relative_to(probe)

    if resolved != ws_real and ws_real not in resolved.parents:
        raise OctopError(ErrorCode.FORBIDDEN, "path escapes workspace")

    allowed_root = user_workspace_root_policy(server, user_id)
    try:
        assert_safe_host_path(
            os.fspath(resolved),
            restrict_to_home=False,
            restrict_to_root=allowed_root,
        )
    except ValueError as exc:
        raise OctopError(ErrorCode.FORBIDDEN, str(exc)) from exc

    api_path = "/" if not rel else f"/{rel}"
    return resolved, api_path


def _iso_mtime(stat_res: os.stat_result) -> str:
    return datetime.fromtimestamp(stat_res.st_mtime, tz=UTC).isoformat()


def _list_dir_sync(
    ws_root: Path,
    rel_dir: str,
    *,
    user_id: int,
    server: Any,
) -> list[dict[str, Any]]:
    target, api_parent = _resolve_existing_or_new_path(
        ws_root,
        rel_dir,
        user_id=user_id,
        server=server,
        allow_root=True,
    )
    if not target.is_dir():
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot list {rel_dir!r}")

    ws_real = Path(os.path.realpath(os.fspath(ws_root)))
    rows: list[dict[str, Any]] = []
    try:
        entries = list(os.scandir(target))
    except OSError as exc:
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot list {rel_dir!r}: {exc}") from exc

    entries.sort(key=lambda e: (not e.is_dir(follow_symlinks=True), e.name.lower()))
    for entry in entries:
        if len(rows) >= _MAX_TREE_ENTRIES:
            break
        try:
            real_child = Path(os.path.realpath(entry.path))
            if real_child != ws_real and ws_real not in real_child.parents:
                continue
            st = entry.stat(follow_symlinks=True)
            is_dir = entry.is_dir(follow_symlinks=True)
        except OSError:
            continue
        child_api = (
            f"/{entry.name}" if api_parent == "/" else f"{api_parent.rstrip('/')}/{entry.name}"
        )
        rows.append(
            {
                "path": child_api,
                "is_dir": is_dir,
                "size": 0 if is_dir else st.st_size,
                "modified_at": _iso_mtime(st),
            }
        )
    return rows


def _sanitize_upload_filename(raw_name: str | None) -> str:
    name = Path((raw_name or "").replace("\\", "/")).name.strip()
    if not name or name in {".", ".."} or "\0" in name:
        return "upload.bin"
    return name


def _dedupe_target_path(directory: Path, filename: str) -> Path:
    candidate = directory / filename
    if not candidate.exists():
        return candidate
    stem = Path(filename).stem
    suffix = Path(filename).suffix
    for idx in range(2, 1000):
        numbered = directory / f"{stem} ({idx}){suffix}"
        if not numbered.exists():
            return numbered
    raise OctopError(ErrorCode.WORKSPACE_OP_UNSUPPORTED, f"too many collisions for {filename!r}")


def _ensure_editable_doc(path: str) -> DocConverter:
    converter = get_doc_converter(path)
    if converter is None:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            f"{path!r} is not an editable document (.docx or .xlsx)",
        )
    return converter


def _backend_rel(raw: str) -> str:
    rel = _clean_rel(raw)
    return rel if rel else "."


async def _resolve_ws_target(workspace_id: str, *, user_id: int, server: Any) -> Any:
    return await asyncio.to_thread(
        resolve_user_project_workspace,
        workspace_id,
        user_id=user_id,
        server=server,
        instantiate_backend=True,
    )


@router.get(
    "/{workspace_id}/mention-index",
    summary="Bounded workspace file index for chat @ mentions",
)
async def project_mention_index(
    workspace_id: str,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    resolved = await _resolve_ws_target(workspace_id, user_id=user.id, server=server)
    paths, truncated = await collect_mention_paths(resolved.workspace)
    return {"paths": paths, "truncated": truncated}


@router.get("/{workspace_id}/tree", summary="List one directory level in a project workspace")
async def list_project_tree(
    workspace_id: str,
    path: str = Query(default="/"),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    resolved = await _resolve_ws_target(workspace_id, user_id=user.id, server=server)
    if resolved.local_dir is not None:
        return await asyncio.to_thread(
            _list_dir_sync, resolved.local_dir, path, user_id=user.id, server=server
        )
    rel = _backend_rel(path)
    entries = await resolved.workspace.als(rel)
    out: list[dict[str, Any]] = []
    for info in entries[:_MAX_TREE_ENTRIES]:
        d = file_info_to_dict(info)
        raw_path = str(d.get("path") or "")
        anchored = reanchor_entry_path(raw_path, parent=rel)
        d["path"] = f"/{anchored.lstrip('/')}" if anchored else "/"
        out.append(d)
    return out


@router.get("/{workspace_id}/file", summary="Read a UTF-8 text file from a project workspace")
async def read_project_file(
    workspace_id: str,
    path: str = Query(...),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    resolved = await _resolve_ws_target(workspace_id, user_id=user.id, server=server)
    if resolved.local_dir is not None:
        target, api_path = _resolve_existing_or_new_path(
            resolved.local_dir, path, user_id=user.id, server=server
        )
        if not target.is_file():
            raise OctopError(ErrorCode.NOT_FOUND, f"cannot read {path!r}")

        def _read() -> tuple[str, bool]:
            size = target.stat().st_size
            truncated = size > _MAX_TEXT_READ_BYTES
            with target.open("rb") as f:
                raw = f.read(_MAX_TEXT_READ_BYTES)
            return raw.decode("utf-8", errors="replace"), truncated

        content, truncated = await asyncio.to_thread(_read)
        return {"path": api_path, "content": content, "truncated": truncated}

    rel = _clean_rel(path)
    if not rel:
        raise OctopError(ErrorCode.FORBIDDEN, "cannot read workspace root")
    data = await resolved.workspace.adownload_bytes(rel)
    if data is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot read {path!r}")
    truncated = len(data) > _MAX_TEXT_READ_BYTES
    return {
        "path": f"/{rel}",
        "content": data[:_MAX_TEXT_READ_BYTES].decode("utf-8", errors="replace"),
        "truncated": truncated,
    }


@router.put("/{workspace_id}/file", summary="Write a UTF-8 text file in a project workspace")
async def write_project_file(
    workspace_id: str,
    body: WriteWorkspaceFileBody,
    path: str = Query(...),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    resolved = await _resolve_ws_target(workspace_id, user_id=user.id, server=server)
    if resolved.local_dir is not None:
        target, api_path = _resolve_existing_or_new_path(
            resolved.local_dir, path, user_id=user.id, server=server
        )
        if target.is_dir():
            raise OctopError(ErrorCode.WORKSPACE_OP_UNSUPPORTED, f"{path!r} is a directory")

        def _write() -> int:
            target.parent.mkdir(parents=True, exist_ok=True)
            data = body.content.encode("utf-8")
            target.write_bytes(data)
            return len(data)

        size = await asyncio.to_thread(_write)
        return {"path": api_path, "size": size}

    rel = _clean_rel(path)
    if not rel:
        raise OctopError(ErrorCode.FORBIDDEN, "cannot modify workspace root")
    raw = body.content.encode("utf-8")
    await resolved.workspace.awrite_text(rel, body.content, force=True)
    return {"path": f"/{rel}", "size": len(raw)}


@router.post("/{workspace_id}/mkdir", summary="Create a directory in a project workspace")
async def mkdir_project_dir(
    workspace_id: str,
    path: str = Query(...),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    resolved = await _resolve_ws_target(workspace_id, user_id=user.id, server=server)
    if resolved.local_dir is not None:
        target, api_path = _resolve_existing_or_new_path(
            resolved.local_dir, path, user_id=user.id, server=server
        )
        if target.is_file():
            raise OctopError(ErrorCode.WORKSPACE_OP_UNSUPPORTED, f"{path!r} is a file")
        await asyncio.to_thread(target.mkdir, parents=True, exist_ok=True)
        return {"path": api_path, "is_dir": True}

    rel = _clean_rel(path)
    if not rel:
        raise OctopError(ErrorCode.FORBIDDEN, "cannot modify workspace root")
    # Most object stores / BackendWorkspace adapters materialize directories on write.
    await resolved.workspace.awrite_text(f"{rel}/.gitkeep", "", force=True)
    return {"path": f"/{rel}", "is_dir": True}


@router.post(
    "/{workspace_id}/move", summary="Move or rename a file/directory in a project workspace"
)
async def move_project_entry(
    workspace_id: str,
    body: MoveWorkspaceFileBody,
    path: str = Query(...),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    resolved = await _resolve_ws_target(workspace_id, user_id=user.id, server=server)
    if resolved.local_dir is None:
        raise OctopError(
            ErrorCode.WORKSPACE_OP_UNSUPPORTED,
            "move/rename is not supported for this workspace storage backend",
        )
    ws_root = resolved.local_dir
    src, _ = _resolve_existing_or_new_path(ws_root, path, user_id=user.id, server=server)
    if not src.exists() and not os.path.lexists(src):
        raise OctopError(ErrorCode.NOT_FOUND, f"{path!r} not found")
    dest, dest_api = _resolve_existing_or_new_path(
        ws_root, body.destination, user_id=user.id, server=server
    )
    if dest.exists() or os.path.lexists(dest):
        raise OctopError(ErrorCode.WORKSPACE_OP_UNSUPPORTED, f"{body.destination!r} already exists")

    def _move() -> None:
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(os.fspath(src), os.fspath(dest))

    await asyncio.to_thread(_move)
    return {"path": dest_api}


@router.delete("/{workspace_id}/file", summary="Delete a file or folder in a project workspace")
async def delete_project_entry(
    workspace_id: str,
    path: str = Query(...),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    resolved = await _resolve_ws_target(workspace_id, user_id=user.id, server=server)
    if resolved.local_dir is None:
        raise OctopError(
            ErrorCode.WORKSPACE_OP_UNSUPPORTED,
            "delete is not supported for this workspace storage backend",
        )
    ws_root = resolved.local_dir
    target, api_path = _resolve_existing_or_new_path(ws_root, path, user_id=user.id, server=server)
    if not target.exists() and not os.path.lexists(target):
        raise OctopError(ErrorCode.NOT_FOUND, f"{path!r} not found")

    def _delete() -> None:
        if target.is_symlink() or target.is_file():
            target.unlink()
        elif target.is_dir():
            shutil.rmtree(target)

    await asyncio.to_thread(_delete)
    return {"deleted": True, "path": api_path}


@router.post(
    "/{workspace_id}/upload",
    summary="Explicitly upload a file directly into a project workspace directory",
)
async def upload_project_file(
    workspace_id: str,
    file: UploadFile = File(...),  # noqa: B008
    dir: str | None = Query(default=None, description="Target folder inside workspace (e.g. /src)"),
    path: str | None = Query(
        default=None, description="Explicit target file path inside workspace"
    ),
    overwrite: bool = Query(default=False),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Explicitly save an uploaded file into the selected project directory.

    Unlike chat attachment uploads (which land in Agent Home ``inbound/``),
    this endpoint writes directly into the project folder requested by the user.
    """
    resolved = await _resolve_ws_target(workspace_id, user_id=user.id, server=server)
    max_bytes = (
        int(server.services.config.max_upload_bytes)
        if getattr(server, "services", None) is not None
        else None
    )
    fallback = upload_mb_to_bytes(DEFAULT_MAX_UPLOAD_MB)
    data = await read_upload_capped(file, max_bytes=max_bytes or fallback)
    filename = _sanitize_upload_filename(file.filename)

    if resolved.local_dir is None:
        base_rel = _clean_rel(path) if (path is not None and path.strip()) else ""
        if base_rel:
            target_rel = base_rel
        else:
            dir_rel = _clean_rel(dir or "/")
            target_rel = f"{dir_rel}/{filename}" if dir_rel else filename
        await resolved.workspace.aupload_bytes(target_rel, data)
        return {"path": f"/{target_rel}", "size": len(data), "filename": Path(target_rel).name}

    ws_root = resolved.local_dir
    if path is not None and path.strip():
        target, api_path = _resolve_existing_or_new_path(
            ws_root, path, user_id=user.id, server=server
        )
        if target.is_dir():
            target = target / filename
            api_path = f"{api_path.rstrip('/')}/{filename}"
    else:
        dir_target, dir_api = _resolve_existing_or_new_path(
            ws_root, dir or "/", user_id=user.id, server=server, allow_root=True
        )
        if dir_target.exists() and not dir_target.is_dir():
            raise OctopError(ErrorCode.WORKSPACE_OP_UNSUPPORTED, f"{dir_api!r} is not a directory")
        await asyncio.to_thread(dir_target.mkdir, parents=True, exist_ok=True)
        if overwrite:
            target = dir_target / filename
        else:
            target = await asyncio.to_thread(_dedupe_target_path, dir_target, filename)
        rel_written = target.relative_to(Path(os.path.realpath(os.fspath(ws_root)))).as_posix()
        api_path = f"/{rel_written}"

    def _write() -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

    await asyncio.to_thread(_write)
    return {"path": api_path, "size": len(data), "filename": target.name}


@router.get("/{workspace_id}/download", summary="Download a file from a project workspace")
async def download_project_file(
    workspace_id: str,
    path: str = Query(...),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> StreamingResponse:
    resolved = await _resolve_ws_target(workspace_id, user_id=user.id, server=server)
    if resolved.local_dir is None:
        rel = _clean_rel(path)
        if not rel:
            raise OctopError(ErrorCode.FORBIDDEN, "cannot download workspace root")
        data = await resolved.workspace.adownload_bytes(rel)
        if data is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"cannot download {path!r}")
        return StreamingResponse(
            iter([data]),
            media_type="application/octet-stream",
            headers={"Content-Disposition": content_disposition(Path(rel).name)},
        )
    target, _ = _resolve_existing_or_new_path(
        resolved.local_dir, path, user_id=user.id, server=server
    )
    if not target.is_file():
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot download {path!r}")
    data = await asyncio.to_thread(target.read_bytes)
    return StreamingResponse(
        iter([data]),
        media_type="application/octet-stream",
        headers={"Content-Disposition": content_disposition(target.name)},
    )


@router.get("/{workspace_id}/media", summary="Preview media from a project workspace")
async def preview_project_media(
    workspace_id: str,
    path: str = Query(...),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> StreamingResponse:
    resolved = await _resolve_ws_target(workspace_id, user_id=user.id, server=server)
    if resolved.local_dir is None:
        rel = _clean_rel(path)
        if not rel:
            raise OctopError(ErrorCode.FORBIDDEN, "cannot preview workspace root")
        data = await resolved.workspace.adownload_bytes(rel)
        if data is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"cannot preview {path!r}")
        ext = Path(rel).suffix.lower()
        mime = (
            INBOUND_EXTENSION_MEDIA_TYPES.get(ext)
            or mimetypes.guess_type(rel)[0]
            or "application/octet-stream"
        )
        return StreamingResponse(
            iter([data]),
            media_type=mime,
            headers={
                "Content-Disposition": "inline",
                "Content-Security-Policy": "sandbox",
                "X-Content-Type-Options": "nosniff",
            },
        )
    target, _ = _resolve_existing_or_new_path(
        resolved.local_dir, path, user_id=user.id, server=server
    )
    if not target.is_file():
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot preview {path!r}")
    ext = target.suffix.lower()
    mime = (
        INBOUND_EXTENSION_MEDIA_TYPES.get(ext)
        or mimetypes.guess_type(target.name)[0]
        or "application/octet-stream"
    )
    data = await asyncio.to_thread(target.read_bytes)
    return StreamingResponse(
        iter([data]),
        media_type=mime,
        headers={
            "Content-Disposition": "inline",
            "Content-Security-Policy": "sandbox",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/{workspace_id}/doc", summary="Read an editable Office document as Markdown")
async def read_project_doc(
    workspace_id: str,
    path: str = Query(...),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    converter = _ensure_editable_doc(path)
    resolved = await _resolve_ws_target(workspace_id, user_id=user.id, server=server)
    if resolved.local_dir is None:
        rel = _clean_rel(path)
        blob = await resolved.workspace.adownload_bytes(rel)
        if blob is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"cannot read {path!r}")
        api_path = f"/{rel}"
    else:
        target, api_path = _resolve_existing_or_new_path(
            resolved.local_dir, path, user_id=user.id, server=server
        )
        if not target.is_file():
            raise OctopError(ErrorCode.NOT_FOUND, f"cannot read {path!r}")
        blob = await asyncio.to_thread(target.read_bytes)
    try:
        content = converter.to_markdown(blob)
    except Exception as exc:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, f"cannot parse {path!r}: {exc}") from exc
    return {"path": api_path, "content": content}


@router.put("/{workspace_id}/doc", summary="Save Markdown back into an Office document")
async def write_project_doc(
    workspace_id: str,
    body: WriteWorkspaceFileBody,
    path: str = Query(...),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    converter = _ensure_editable_doc(path)
    resolved = await _resolve_ws_target(workspace_id, user_id=user.id, server=server)
    try:
        data = converter.from_markdown(body.content)
    except Exception as exc:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS, f"cannot build document for {path!r}: {exc}"
        ) from exc
    if resolved.local_dir is None:
        rel = _clean_rel(path)
        await resolved.workspace.aupload_bytes(rel, data)
        return {"path": f"/{rel}", "size": len(data)}
    target, api_path = _resolve_existing_or_new_path(
        resolved.local_dir, path, user_id=user.id, server=server
    )
    if target.is_dir():
        raise OctopError(ErrorCode.WORKSPACE_OP_UNSUPPORTED, f"{path!r} is a directory")

    def _write() -> None:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

    await asyncio.to_thread(_write)
    return {"path": api_path, "size": len(data)}
