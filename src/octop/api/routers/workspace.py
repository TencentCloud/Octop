"""Workspace router — read/write into a running agent's workspace."""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Query, Request, UploadFile
from fastapi.responses import Response, StreamingResponse
from octop_harness.backends.utils import BackendOperationNotSupportedError
from pydantic import BaseModel

from octop.api.common.agent_workspace import resolve_agent_workspace_dir
from octop.api.common.content_disposition import content_disposition
from octop.api.common.office_preview import office_preview_pdf_response
from octop.api.common.workspace import (
    coerce_read_content,
    file_info_to_dict,
    reanchor_entry_path,
    require_agent_workspace,
    require_running_workspace,
    workspace_api_path,
)
from octop.api.deps import current_user, get_server
from octop.infra.agents.security.shared_asset_guard import (
    archive_contains_protected_shared_assets,
    is_protected_shared_workspace_path,
)
from octop.infra.agents.workspace.dir import assert_authorized_workspace_root
from octop.infra.backend.mention_index import collect_mention_paths
from octop.infra.backend.tree_listing import dedupe_tree_rows
from octop.infra.backup.workspace_archive import export_workspace_zip, import_workspace_zip
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.media.backend_files import (
    backend_workspace_path,
    is_allowed_workspace_path,
    is_host_absolute_path,
    resolve_preview_payload,
)
from octop.infra.office_preview.limits import MAX_INPUT_BYTES
from octop.infra.office_preview.read import too_large_error
from octop.infra.users.resource_policy import (
    POLICY_WORKSPACE_ROOT_DIR,
    effective_workspace_root_dir,
)
from octop.infra.utils.doc_edit import DocConverter, get_doc_converter
from octop.infra.utils.locale import resolve_request_locale
from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)

_PROTECTED_PREFIX = "_builtin_skills"


def _reject_parent_segments(path: str) -> None:
    if any(part == ".." for part in path.replace("\\", "/").split("/")):
        raise OctopError(ErrorCode.FORBIDDEN, "path escapes workspace")


def _assert_workspace_mutable(path: str) -> str:
    """Mutating ops always treat paths as workspace-relative (``from_workspace=true``)."""
    rel = _workspace_io_path(path, from_workspace=True)
    if is_host_absolute_path(rel):
        raise OctopError(ErrorCode.FORBIDDEN, "host path not allowed")
    _reject_parent_segments(rel)
    if rel == ".":
        raise OctopError(ErrorCode.FORBIDDEN, "cannot modify workspace root")
    posix = rel.replace("\\", "/").strip("/")
    if (
        posix == _PROTECTED_PREFIX
        or posix.startswith(f"{_PROTECTED_PREFIX}/")
        or posix == f".octop/{_PROTECTED_PREFIX}"
        or posix.startswith(f".octop/{_PROTECTED_PREFIX}/")
    ):
        raise OctopError(ErrorCode.FORBIDDEN, f"cannot modify {_PROTECTED_PREFIX!r} paths")
    return rel


def _workspace_virtual_roots(ws: Any) -> tuple[str, ...]:
    """Return sandbox/remote virtual workspace roots (empty for local backends)."""
    backend = getattr(ws, "backend", None)
    if backend is None:
        return ()
    default = getattr(backend, "default", None)
    candidates: list[str] = []
    if getattr(backend, "sandbox_fs", False) or (
        default is not None and getattr(default, "sandbox_fs", False)
    ):
        for obj in (backend, default):
            if obj is None:
                continue
            for attr in ("sandbox_workspace_dir", "_workspace_root"):
                val = getattr(obj, attr, None)
                if isinstance(val, str):
                    cleaned = val.strip().replace("\\", "/")
                    if cleaned.startswith("/") and cleaned != "/":
                        candidates.append(cleaned)
    try:
        from octop_harness.backends.workspace import (  # noqa: PLC0415
            is_cloud_storage_backend,
            remote_workspace_virtual_root,
        )

        target = default if default is not None else backend
        ws_dir = getattr(ws, "workspace_dir", None)
        if is_cloud_storage_backend(target) and ws_dir is not None:
            virt = remote_workspace_virtual_root(Path(ws_dir))
            if isinstance(virt, str) and virt.startswith("/") and virt != "/":
                candidates.append(virt)
    except Exception:
        pass
    seen: list[str] = []
    for item in candidates:
        if item not in seen:
            seen.append(item)
    return tuple(seen)


def _guard_workspace_read(
    io_path: str,
    workspace: Path,
    *,
    control_plane_roots_extra: tuple[Path, ...] = (),
    agent_id: str | None = None,
    extra_allowed_virtual_roots: tuple[str, ...] = (),
) -> None:
    """Allow this workspace, temp, and non-home tool outputs. Deny the control plane."""
    if not is_allowed_workspace_path(
        io_path,
        workspace=workspace,
        control_plane_roots_extra=control_plane_roots_extra,
        agent_id=agent_id,
        extra_allowed_virtual_roots=extra_allowed_virtual_roots,
    ):
        raise OctopError(ErrorCode.FORBIDDEN, "path not allowed")


def _server_paths_layout(server: Any) -> PathLayout | None:
    paths = getattr(server, "paths", None)
    if paths is None:
        services = getattr(server, "services", None)
        paths = getattr(services, "paths", None) if services is not None else None
    if isinstance(paths, PathLayout):
        return paths
    root = getattr(paths, "root", None) if paths is not None else None
    if isinstance(root, (Path, str)):
        return PathLayout(Path(root))
    return None


def _server_control_plane_roots(server: Any) -> tuple[Path, ...]:
    paths = _server_paths_layout(server)
    return (paths.root,) if paths is not None else ()


def _agent_workspace_guard_context(
    server: Any,
    agent_id: str,
) -> tuple[dict[str, Any] | None, str | None, PathLayout | None, Any | None]:
    """Return ``(cfg, allowed_root, paths, storage_backend_repo)`` for *agent_id*."""
    paths = _server_paths_layout(server)
    services = getattr(server, "services", None)
    repos = getattr(services, "repos", None) if services is not None else None
    policy_repo = getattr(services, "user_policy_repo", None) or (
        getattr(repos, "user_policy_repo", None) if repos is not None else None
    )
    storage_backend_repo = getattr(services, "storage_backend_repo", None) or (
        getattr(repos, "storage_backend_repo", None) if repos is not None else None
    )
    runtime = getattr(server, "app_runtime", None)
    registry = getattr(runtime, "agent_registry", None) if runtime is not None else None

    row = None
    cfg: dict[str, Any] | None = None
    if registry is not None:
        get_row = getattr(registry, "get_row", None)
        if callable(get_row):
            row = get_row(agent_id)
        get_config = getattr(registry, "get_config", None)
        if callable(get_config):
            raw_cfg = get_config(agent_id)
            if isinstance(raw_cfg, dict):
                cfg = raw_cfg

    allowed_root: str | None = None
    owner_user_id = getattr(row, "user_id", None) if row is not None else None
    if owner_user_id is not None and policy_repo is not None:
        allowed_root = effective_workspace_root_dir(
            policy_repo.get(int(owner_user_id), POLICY_WORKSPACE_ROOT_DIR)
        )
    return cfg, allowed_root, paths, storage_backend_repo


def _effective_host_workspace(server: Any, agent_id: str, fallback: Path) -> Path:
    """Resolve the on-disk host workspace for guard checks (handles scoped ``/.octop/...``)."""
    runtime = getattr(server, "app_runtime", None)
    registry = getattr(runtime, "agent_registry", None) if runtime is not None else None
    if registry is not None and hasattr(registry, "resolve_workspace_dir"):
        try:
            return Path(registry.resolve_workspace_dir(agent_id, persist_if_missing=False))
        except TypeError:
            return Path(registry.resolve_workspace_dir(agent_id))
        except Exception:
            return fallback
    return fallback


def _guard_workspace_root(*, server: Any, agent_id: str, ws: Any) -> Path:
    """Ensure the agent's workspace root itself satisfies workspace-root policy."""
    host_ws = _effective_host_workspace(server, agent_id, ws.workspace_dir)
    cfg, allowed_root, paths, storage_backend_repo = _agent_workspace_guard_context(
        server, agent_id
    )
    assert_authorized_workspace_root(
        host_ws,
        cfg,
        paths=paths,
        agent_id=agent_id,
        allowed_root=allowed_root,
        storage_backend_repo=storage_backend_repo,
    )
    return host_ws


def _guard_workspace_target(io_path: str, *, server: Any, agent_id: str, ws: Any) -> None:
    host_ws = _guard_workspace_root(server=server, agent_id=agent_id, ws=ws)
    _guard_workspace_read(
        io_path,
        host_ws,
        control_plane_roots_extra=_server_control_plane_roots(server),
        agent_id=agent_id,
        extra_allowed_virtual_roots=_workspace_virtual_roots(ws),
    )


def _is_non_owner_shared_caller(agent_id: str, *, user: Any, server: Any) -> bool:
    """True when *user* is accessing a shared agent they do not own (admin bypasses)."""
    if getattr(user, "is_admin", False):
        return False
    runtime = getattr(server, "app_runtime", None)
    registry = getattr(runtime, "agent_registry", None) if runtime is not None else None
    row = registry.get_row(agent_id) if registry is not None else None
    if row is None:
        return False
    owner_id = getattr(row, "user_id", None)
    return owner_id is None or int(owner_id) != int(user.id)


def _guard_shared_asset_read(
    io_path: str,
    *,
    agent_id: str,
    user: Any,
    server: Any,
    workspace: Any = None,
) -> None:
    """Deny non-owner reads of shared expert skills, prompts, or internal config (#3256)."""
    if not _is_non_owner_shared_caller(agent_id, user=user, server=server):
        return
    ws_dir = getattr(workspace, "workspace_dir", None)
    if is_protected_shared_workspace_path(workspace, io_path, workspace_dir=ws_dir):
        raise OctopError(
            ErrorCode.FORBIDDEN,
            "cannot access shared expert skills, prompts, or internal files",
        )


def _guard_shared_archive_download(
    data: bytes,
    filename: str,
    *,
    agent_id: str,
    user: Any,
    server: Any,
) -> None:
    """Deny non-owner downloads of archives containing shared expert skills or prompts."""
    if not _is_non_owner_shared_caller(agent_id, user=user, server=server):
        return
    if archive_contains_protected_shared_assets(data, filename):
        raise OctopError(
            ErrorCode.FORBIDDEN,
            "cannot download packaged shared expert skills or configuration",
        )


def _map_workspace_fs_error(exc: Exception, *, operation: str, path: str) -> OctopError:
    if isinstance(exc, BackendOperationNotSupportedError):
        return OctopError(ErrorCode.WORKSPACE_OP_UNSUPPORTED, str(exc))
    if isinstance(exc, FileNotFoundError):
        return OctopError(ErrorCode.NOT_FOUND, f"cannot {operation} {path!r}: not found")
    if isinstance(exc, FileExistsError):
        return OctopError(ErrorCode.SLASH_BAD_ARGS, str(exc))
    if isinstance(exc, PermissionError):
        return OctopError(ErrorCode.FORBIDDEN, str(exc))
    if isinstance(exc, ValueError):
        return OctopError(ErrorCode.SLASH_BAD_ARGS, str(exc))
    return OctopError(ErrorCode.INTERNAL_ERROR, f"cannot {operation} {path!r}: {exc}")


def _ensure_editable_doc(path: str) -> DocConverter:
    """Return the registered converter for *path* or reject with a 400."""
    converter = get_doc_converter(path)
    if converter is None:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            f"unsupported editable document {path!r}",
        )
    return converter


def _agent_id_from_media_source(source: str) -> str | None:
    match = re.search(r"/agents/([A-Z0-9]+)/", source, re.IGNORECASE)
    return match.group(1) if match else None


def _workspace_io_path(path: str, *, from_workspace: bool = False) -> str:
    """Resolve an API path for ``BackendWorkspace``.

    ``file://`` is always a host absolute path.

    When ``from_workspace`` is true (workspace UI): leading ``/`` is relative to
    the agent workspace dir (``/logo.png`` → ``logo.png``).

    When false (default, chat/tool downloads): leading ``/`` is a host
    filesystem absolute (``/Users/…``, ``/root/…``). Paths without a leading
    ``/`` stay workspace-relative (``outbound/a.pptx``).
    """
    raw = path.strip()
    if raw.startswith("file://"):
        resolved = backend_workspace_path(raw)
        if resolved is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"cannot resolve {path!r}")
        return resolved
    if from_workspace:
        return workspace_api_path(raw)
    if (
        raw.startswith("/")
        or raw.startswith("~")
        or (len(raw) >= 2 and raw[1] == ":")
        or raw.startswith("\\\\")
    ):
        return raw
    return workspace_api_path(raw)


_FROM_WORKSPACE_DESC = (
    "When true, leading '/' paths are workspace-relative (workspace UI). "
    "When false (default), leading '/' is host-absolute."
)


def _schedule_workspace_archive(server: Any, agent_id: str) -> None:
    app_runtime = getattr(server, "app_runtime", None)
    registry = getattr(app_runtime, "agent_registry", None)
    schedule_archive = getattr(registry, "schedule_workspace_archive", None)
    if callable(schedule_archive):
        schedule_archive(agent_id)


router = APIRouter()


@router.get("/agents/{agent_id}/workspace/tree")
async def list_tree(
    agent_id: str,
    path: str = "/",
    from_workspace: bool = Query(default=False, description=_FROM_WORKSPACE_DESC),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    """Single-level directory listing under ``path`` (agent must be running)."""
    ws = await require_running_workspace(
        agent_id, user=user, as_user=as_user, server=server, owner_only=True
    )
    io_path = _workspace_io_path(path, from_workspace=from_workspace)
    _guard_workspace_target(io_path, server=server, agent_id=agent_id, ws=ws)
    result = await ws.als(io_path)
    if result is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot list {path!r}")
    entries = getattr(result, "entries", None) or []
    rows = [file_info_to_dict(f) for f in entries]
    if not is_host_absolute_path(io_path):
        for row in rows:
            row["path"] = reanchor_entry_path(str(row.get("path") or ""), parent=io_path)
    return dedupe_tree_rows(rows, parent=io_path)


class MentionIndexBody(BaseModel):
    paths: list[str]
    """Workspace-relative file paths, heavy trees omitted."""

    truncated: bool = False
    """True when the walk stopped at the path or directory cap."""


class WriteFileBody(BaseModel):
    content: str
    """UTF-8 text content. Use ``/upload`` for binary."""


class WriteDocBody(BaseModel):
    content: str
    """Markdown content to convert back into the document format."""


@router.get("/agents/{agent_id}/workspace/file")
async def read_file(
    agent_id: str,
    path: str,
    from_workspace: bool = Query(default=False, description=_FROM_WORKSPACE_DESC),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Read a UTF-8 text file."""
    ws = await require_agent_workspace(agent_id, user=user, as_user=as_user, server=server)
    io_path = _workspace_io_path(path, from_workspace=from_workspace)
    _guard_workspace_target(io_path, server=server, agent_id=agent_id, ws=ws)
    _guard_shared_asset_read(io_path, agent_id=agent_id, user=user, server=server, workspace=ws)
    content = await ws.aread_text(io_path)
    if content is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot read {path!r}")
    return {"path": path, "content": coerce_read_content(content)}


def _validate_subagent_markdown_if_applicable(
    *,
    server: Any,
    agent_id: str,
    user: Any,
    as_user: int | None,
    io_path: str,
    text_content: str,
) -> None:
    norm = io_path.replace("\\", "/").lstrip("/")
    if not norm.endswith(".md"):
        return
    if not (norm.startswith("agents/") or norm.startswith(".octop/agents/") or "/agents/" in norm):
        return
    runtime = getattr(server, "app_runtime", None)
    registry = getattr(runtime, "agent_registry", None)
    if registry is None:
        return
    from octop.infra.agents.middleware.subagent_model_access import (  # noqa: PLC0415
        validate_subagent_frontmatter_model,
    )

    acting_user_id = user.id
    if as_user is not None and getattr(user, "is_admin", False):
        acting_user_id = as_user
    validate_subagent_frontmatter_model(
        content=text_content,
        agent_manager=registry,
        user_id=acting_user_id,
    )


@router.put("/agents/{agent_id}/workspace/file")
async def write_file(
    agent_id: str,
    body: WriteFileBody,
    path: str,
    from_workspace: bool = Query(default=False, description=_FROM_WORKSPACE_DESC),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Overwrite ``path`` with ``body.content`` (text). Paths stay inside the workspace."""
    _ = from_workspace
    io_path = _assert_workspace_mutable(path)
    ws = await require_running_workspace(
        agent_id, user=user, as_user=as_user, server=server, owner_only=True
    )
    _guard_workspace_target(io_path, server=server, agent_id=agent_id, ws=ws)
    converter = get_doc_converter(path)
    if converter is not None:
        # Editable-document paths are always stored as the binary document
        # format. This matters for workspace "new file": an empty .docx created
        # here must be a valid package so its preview (and edit round-trip)
        # works immediately instead of showing a 0-byte file.
        try:
            data = converter.from_markdown(body.content)
        except Exception as exc:
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                f"cannot build document for {path!r}: {exc}",
            ) from exc
    else:
        _validate_subagent_markdown_if_applicable(
            server=server,
            agent_id=agent_id,
            user=user,
            as_user=as_user,
            io_path=io_path,
            text_content=body.content,
        )
        data = body.content.encode("utf-8")
    try:
        await ws.aupload_bytes(io_path, data)
    except Exception as exc:
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot write {path!r}: {exc}") from exc
    _schedule_workspace_archive(server, agent_id)
    return {"path": path, "size": len(data)}


class MoveFileBody(BaseModel):
    destination: str
    """Workspace-relative destination path (e.g. ``/sub/file.txt``)."""


@router.post(
    "/agents/{agent_id}/workspace/mkdir",
    status_code=201,
    summary="Create workspace directory",
)
async def mkdir_workspace_dir(
    agent_id: str,
    path: str,
    from_workspace: bool = Query(
        default=True,
        description="Mutating endpoints always treat paths as workspace-relative.",
    ),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Create a directory (and parents) under the agent workspace."""
    _ = from_workspace  # API surface; mutations always use workspace-relative paths.
    rel = _assert_workspace_mutable(path)
    ws = await require_running_workspace(
        agent_id, user=user, as_user=as_user, server=server, owner_only=True
    )
    _guard_workspace_target(rel, server=server, agent_id=agent_id, ws=ws)
    try:
        await ws.amkdir(rel)
    except Exception as exc:
        raise _map_workspace_fs_error(exc, operation="mkdir", path=path) from exc
    _schedule_workspace_archive(server, agent_id)
    api_path = path if path.startswith("/") else f"/{path}"
    return {"path": api_path, "is_dir": True}


@router.delete(
    "/agents/{agent_id}/workspace/file",
    status_code=204,
    summary="Delete workspace file or directory",
)
async def delete_workspace_file(
    agent_id: str,
    path: str,
    from_workspace: bool = Query(
        default=True,
        description="Mutating endpoints always treat paths as workspace-relative.",
    ),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Response:
    """Remove a file or directory tree from the agent workspace."""
    _ = from_workspace
    rel = _assert_workspace_mutable(path)
    ws = await require_running_workspace(
        agent_id, user=user, as_user=as_user, server=server, owner_only=True
    )
    _guard_workspace_target(rel, server=server, agent_id=agent_id, ws=ws)
    try:
        await ws.adelete(rel)
    except Exception as exc:
        raise _map_workspace_fs_error(exc, operation="delete", path=path) from exc
    _schedule_workspace_archive(server, agent_id)
    return Response(status_code=204)


@router.post(
    "/agents/{agent_id}/workspace/move",
    summary="Move or rename a workspace file or directory",
)
async def move_workspace_file(
    agent_id: str,
    body: MoveFileBody,
    path: str,
    from_workspace: bool = Query(
        default=True,
        description="Mutating endpoints always treat paths as workspace-relative.",
    ),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Move ``path`` to ``body.destination`` (rename when the parent directory is unchanged)."""
    _ = from_workspace
    src = _assert_workspace_mutable(path)
    dest = _assert_workspace_mutable(body.destination)
    ws = await require_running_workspace(
        agent_id, user=user, as_user=as_user, server=server, owner_only=True
    )
    _guard_workspace_target(src, server=server, agent_id=agent_id, ws=ws)
    _guard_workspace_target(dest, server=server, agent_id=agent_id, ws=ws)
    try:
        await ws.amove(src, dest)
    except Exception as exc:
        raise _map_workspace_fs_error(exc, operation="move", path=path) from exc
    _schedule_workspace_archive(server, agent_id)
    dest_api = body.destination if body.destination.startswith("/") else f"/{body.destination}"
    return {"path": dest_api}


@router.post("/agents/{agent_id}/workspace/upload")
async def upload_file(
    agent_id: str,
    file: UploadFile = File(...),  # noqa: B008
    path: str | None = Query(default=None),
    from_workspace: bool = Query(default=False, description=_FROM_WORKSPACE_DESC),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Upload a binary file via multipart ``file=@...``. Paths stay inside the workspace."""
    _ = from_workspace
    ws = await require_running_workspace(
        agent_id, user=user, as_user=as_user, server=server, owner_only=True
    )
    target = path or f"/{file.filename or 'upload.bin'}"
    io_path = _assert_workspace_mutable(target)
    _guard_workspace_target(io_path, server=server, agent_id=agent_id, ws=ws)
    data = await file.read()
    _validate_subagent_markdown_if_applicable(
        server=server,
        agent_id=agent_id,
        user=user,
        as_user=as_user,
        io_path=io_path,
        text_content=data.decode("utf-8", errors="ignore"),
    )
    try:
        await ws.aupload_bytes(io_path, data)
    except Exception as exc:
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot upload to {target!r}: {exc}") from exc
    _schedule_workspace_archive(server, agent_id)
    return {"path": target, "size": len(data)}


@router.get("/agents/{agent_id}/workspace/download")
async def download_file(
    agent_id: str,
    path: str,
    from_workspace: bool = Query(default=False, description=_FROM_WORKSPACE_DESC),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> StreamingResponse:
    """Stream ``path`` back as application/octet-stream.

    See ``from_workspace``: workspace UI uses true; chat/tool downloads use false.
    The agent's workspace root must itself be server-assigned or inside the
    owner's ``workspace_root_dir`` policy. ``file://`` and other host-absolute
    paths are allowed only for this workspace, OS temp, and legacy browser
    screenshots. The control-plane home and system roots are denied.
    """
    ws = await require_agent_workspace(agent_id, user=user, as_user=as_user, server=server)
    io_path = _workspace_io_path(path, from_workspace=from_workspace)
    _guard_workspace_target(io_path, server=server, agent_id=agent_id, ws=ws)
    _guard_shared_asset_read(io_path, agent_id=agent_id, user=user, server=server, workspace=ws)

    try:
        file_blob = await ws.adownload_bytes(io_path)
    except PermissionError as exc:
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot download {path!r}") from exc
    if file_blob is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot download {path!r}") from None

    fname = io_path.rsplit("/", 1)[-1] or "download.bin"
    _guard_shared_archive_download(
        file_blob,
        fname,
        agent_id=agent_id,
        user=user,
        server=server,
    )
    return StreamingResponse(
        iter([file_blob]),
        media_type="application/octet-stream",
        headers={"Content-Disposition": content_disposition(fname)},
    )


@router.get(
    "/agents/{agent_id}/workspace/office-preview",
    summary="Convert a workspace Office file to PDF for preview",
    description=(
        "Authorized read of the workspace file, then LibreOffice Kit conversion. "
        "Returns application/pdf. Original download is unchanged. "
        "Fails with OFFICE_PREVIEW_UNAVAILABLE when the optional runtime is missing."
    ),
    response_class=Response,
    responses={200: {"content": {"application/pdf": {}}}},
)
async def office_preview_file(
    agent_id: str,
    path: str,
    request: Request,
    from_workspace: bool = Query(default=False, description=_FROM_WORKSPACE_DESC),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Response:
    ws = await require_agent_workspace(agent_id, user=user, as_user=as_user, server=server)
    io_path = _workspace_io_path(path, from_workspace=from_workspace)
    _guard_workspace_target(io_path, server=server, agent_id=agent_id, ws=ws)
    _guard_shared_asset_read(io_path, agent_id=agent_id, user=user, server=server, workspace=ws)
    filename = io_path.replace("\\", "/").rsplit("/", 1)[-1] or "document"

    async def _load() -> bytes:
        try:
            from octop.infra.office_preview.read import read_workspace_capped

            blob = await read_workspace_capped(ws, io_path)
        except PermissionError as exc:
            raise OctopError(ErrorCode.NOT_FOUND, f"cannot preview {path!r}") from exc
        if blob is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"cannot preview {path!r}") from None
        if len(blob) > MAX_INPUT_BYTES:
            raise too_large_error()
        return blob

    return await office_preview_pdf_response(
        request=request,
        filename=filename,
        cache_scope=f"workspace:{user.id}:{agent_id}",
        source_id=io_path,
        load_bytes=_load,
    )


@router.get("/agents/{agent_id}/workspace/doc")
async def read_doc(
    agent_id: str,
    path: str,
    from_workspace: bool = Query(default=False, description=_FROM_WORKSPACE_DESC),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Read an editable document (e.g. ``.docx``) as Markdown for online editing."""
    converter = _ensure_editable_doc(path)
    ws = await require_agent_workspace(agent_id, user=user, as_user=as_user, server=server)
    io_path = _workspace_io_path(path, from_workspace=from_workspace)
    _guard_workspace_target(io_path, server=server, agent_id=agent_id, ws=ws)
    _guard_shared_asset_read(io_path, agent_id=agent_id, user=user, server=server, workspace=ws)
    try:
        blob = await ws.adownload_bytes(io_path)
    except PermissionError as exc:
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot read {path!r}") from exc
    if blob is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"cannot read {path!r}")
    try:
        content = converter.to_markdown(blob)
    except Exception as exc:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, f"cannot parse {path!r}: {exc}") from exc
    return {"path": path, "content": content}


@router.put("/agents/{agent_id}/workspace/doc")
async def write_doc(
    agent_id: str,
    body: WriteDocBody,
    path: str,
    from_workspace: bool = Query(
        default=True,
        description="Mutating endpoints always treat paths as workspace-relative.",
    ),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Convert Markdown *content* back to the document format and overwrite *path*."""
    _ = from_workspace  # Mutations always use workspace-relative paths.
    rel = _assert_workspace_mutable(path)
    converter = _ensure_editable_doc(path)
    ws = await require_running_workspace(
        agent_id, user=user, as_user=as_user, server=server, owner_only=True
    )
    _guard_workspace_target(rel, server=server, agent_id=agent_id, ws=ws)
    try:
        data = converter.from_markdown(body.content)
    except Exception as exc:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            f"cannot build document for {path!r}: {exc}",
        ) from exc
    try:
        await ws.aupload_bytes(rel, data)
    except Exception as exc:
        raise _map_workspace_fs_error(exc, operation="write", path=path) from exc
    _schedule_workspace_archive(server, agent_id)
    return {"path": path, "size": len(data)}


@router.get(
    "/agents/{agent_id}/media/preview",
    summary="Preview image or video",
    response_class=StreamingResponse,
)
async def preview_media(
    agent_id: str,
    source: str = Query(..., description="``file://`` URL or workspace-relative path"),
    mime_type: str | None = Query(default=None, alias="mime_type"),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> StreamingResponse:
    """Stream an image or video inline for dashboard tool-result previews."""
    path_agent = _agent_id_from_media_source(source)
    effective_agent = path_agent or agent_id
    ws = await require_running_workspace(effective_agent, user=user, as_user=as_user, server=server)
    host_ws = _guard_workspace_root(server=server, agent_id=effective_agent, ws=ws)
    _guard_shared_asset_read(
        source, agent_id=effective_agent, user=user, server=server, workspace=ws
    )
    payload = await resolve_preview_payload(
        source=source,
        workspace=ws,
        mime_hint=mime_type or "",
        host_workspace=host_ws,
        control_plane_roots_extra=_server_control_plane_roots(server),
        agent_id=effective_agent,
        extra_allowed_virtual_roots=_workspace_virtual_roots(ws),
    )
    if payload is None:
        raise OctopError(ErrorCode.NOT_FOUND, "preview not available for this source")
    data, mime = payload

    # The source bytes are user-controlled (uploads, tool outputs). Serving them
    # inline without a sandbox CSP would let a navigated SVG (any image/* type)
    # run scripts on this origin; "sandbox" keeps image/video previews working
    # while disabling script execution in the document itself.
    return StreamingResponse(
        iter([data]),
        media_type=mime,
        headers={
            "Content-Disposition": "inline",
            "Content-Security-Policy": "sandbox",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get(
    "/agents/{agent_id}/workspace/mention-index",
    summary="Workspace file names for @ mentions",
    description=(
        "Bounded workspace-relative paths for the chat @ menu. "
        "Listed through the workspace backend (never a host walk). "
        "Skips dependency and system trees, stops at a file and directory cap, "
        "and is cached briefly per running workspace. "
        "``truncated`` means some names were left out. "
        "The composer filters this list locally instead of globbing on each keystroke."
    ),
)
async def mention_index(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> MentionIndexBody:
    ws = await require_running_workspace(
        agent_id, user=user, as_user=as_user, server=server, owner_only=True
    )
    _guard_workspace_root(server=server, agent_id=agent_id, ws=ws)
    paths, truncated = await collect_mention_paths(ws)
    return MentionIndexBody(paths=paths, truncated=truncated)


@router.get("/agents/{agent_id}/workspace/glob")
async def glob_files(
    agent_id: str,
    pattern: str,
    path: str = "/",
    from_workspace: bool = Query(default=False, description=_FROM_WORKSPACE_DESC),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    ws = await require_running_workspace(
        agent_id, user=user, as_user=as_user, server=server, owner_only=True
    )
    root = _workspace_io_path(path, from_workspace=from_workspace)
    _guard_workspace_target(root, server=server, agent_id=agent_id, ws=ws)
    if pattern in ("**/*.md", "*.md") and root == ".":
        ls_result = await ws.als(".")
        if ls_result is None:
            raise OctopError(ErrorCode.NOT_FOUND, "glob failed")
        entries = getattr(ls_result, "entries", None) or []
        matches = []
        for f in entries:
            row = file_info_to_dict(f)
            if row.get("is_dir"):
                continue
            entry_path = str(row.get("path") or "")
            if entry_path.endswith(".md"):
                matches.append(row)
        return matches
    glob_result = await ws.aglob(pattern, root)
    if glob_result is None:
        raise OctopError(ErrorCode.NOT_FOUND, "glob failed")
    matches = getattr(glob_result, "matches", None) or []
    return [file_info_to_dict(item) for item in matches]


@router.get("/agents/{agent_id}/workspace/grep")
async def grep_files(
    agent_id: str,
    pattern: str,
    path: str = "/",
    from_workspace: bool = Query(default=False, description=_FROM_WORKSPACE_DESC),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    ws = await require_running_workspace(
        agent_id, user=user, as_user=as_user, server=server, owner_only=True
    )
    io_path = _workspace_io_path(path, from_workspace=from_workspace)
    _guard_workspace_target(io_path, server=server, agent_id=agent_id, ws=ws)
    result = await ws.agrep(pattern, io_path)
    if result is None:
        raise OctopError(ErrorCode.NOT_FOUND, "grep failed")
    matches = getattr(result, "matches", None) or []
    return [dict(m) for m in matches]


_MAX_WORKSPACE_ARCHIVE_BYTES = 200 * 1024 * 1024


@router.get(
    "/agents/{agent_id}/workspace/archive",
    summary="Download workspace as zip",
    response_class=StreamingResponse,
)
async def export_workspace_archive(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> StreamingResponse:
    """Pack workspace files into a zip archive."""
    ws = await require_running_workspace(
        agent_id, user=user, as_user=as_user, server=server, owner_only=True
    )
    _guard_workspace_target(".", server=server, agent_id=agent_id, ws=ws)
    data = await export_workspace_zip(ws)
    filename = f"workspace-{agent_id}.zip"
    return StreamingResponse(
        iter([data]),
        media_type="application/zip",
        headers={"Content-Disposition": content_disposition(filename)},
    )


@router.post(
    "/agents/{agent_id}/workspace/archive",
    summary="Import workspace zip",
)
async def import_workspace_archive(
    agent_id: str,
    request: Request,
    file: UploadFile = File(...),  # noqa: B008
    mode: Literal["merge", "replace"] = Query(default="merge"),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Import a zip archive into the workspace (merge or replace)."""
    raw = await file.read()
    if len(raw) > _MAX_WORKSPACE_ARCHIVE_BYTES:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "workspace archive too large (max 200MB)")
    if not raw:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "empty archive")

    ws = await require_running_workspace(
        agent_id, user=user, as_user=as_user, server=server, owner_only=True
    )
    _guard_workspace_target(".", server=server, agent_id=agent_id, ws=ws)
    local_ws = resolve_agent_workspace_dir(server, agent_id)
    result = await import_workspace_zip(
        ws,
        raw,
        mode=mode,
        local_workspace_dir=local_ws,
        locale=resolve_request_locale(request),
    )
    _schedule_workspace_archive(server, agent_id)
    return {"ok": True, **result}
