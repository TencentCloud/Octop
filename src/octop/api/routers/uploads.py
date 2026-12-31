"""Dashboard chat attachments — stored in agent workspace ``inbound/``."""

from __future__ import annotations

import mimetypes
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, UploadFile

from octop.api.common.attachments import (
    StoredAttachment,
    dashboard_inbound_preview_url,
    save_attachment,
)
from octop.api.common.upload_limit import read_upload_capped
from octop.api.common.workspace import require_running_workspace
from octop.api.deps import current_user, get_server
from octop.config import DEFAULT_MAX_UPLOAD_MB, upload_mb_to_bytes
from octop.infra.gateway.media.attachment_hints import sniff_image_media_type
from octop.infra.gateway.media.inbound_store import INBOUND_EXTENSION_MEDIA_TYPES

router = APIRouter()


def _resolve_media_type(filename: str, content_type: str | None, data: bytes = b"") -> str:
    raw = (content_type or "").split(";", 1)[0].strip().lower()
    if raw and raw != "application/octet-stream":
        return raw
    ext = Path(filename or "").suffix.lower()
    if ext in INBOUND_EXTENSION_MEDIA_TYPES:
        return INBOUND_EXTENSION_MEDIA_TYPES[ext]
    guessed, _ = mimetypes.guess_type(filename or "")
    if guessed:
        return guessed.lower()
    sniffed = sniff_image_media_type(data)
    if sniffed:
        return sniffed
    return "application/octet-stream"


def _attachment_payload(agent_id: str, stored: StoredAttachment) -> dict[str, str]:
    path = stored.data_path
    preview_url = dashboard_inbound_preview_url(
        agent_id,
        path,
        media_type=stored.media_type,
    )
    return {
        "path": path,
        "workspace_path": path,
        "url": preview_url,
        "access_url": preview_url,
        "filename": stored.filename,
        "media_type": stored.media_type,
    }


@router.post("/agents/{agent_id}/upload", summary="Upload a chat attachment")
async def upload_attachment(
    agent_id: str,
    file: UploadFile = File(...),  # noqa: B008
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, str]:
    ws = await require_running_workspace(agent_id, user=user, as_user=as_user, server=server)
    max_bytes = (
        int(server.services.config.max_upload_bytes) if server.services is not None else None
    )
    fallback = upload_mb_to_bytes(DEFAULT_MAX_UPLOAD_MB)
    data = await read_upload_capped(file, max_bytes=max_bytes or fallback)
    filename = file.filename or "upload.bin"
    media_type = _resolve_media_type(filename, file.content_type, data)
    stored = await save_attachment(
        ws,
        owner_id=user.id,
        filename=filename,
        media_type=media_type,
        data=data,
        max_bytes=max_bytes,
    )
    app_runtime = getattr(server, "app_runtime", None)
    registry = getattr(app_runtime, "agent_registry", None)
    schedule_archive = getattr(registry, "schedule_workspace_archive", None)
    if callable(schedule_archive):
        schedule_archive(agent_id)
    return _attachment_payload(agent_id, stored)


@router.post(
    "/workspaces/{workspace_id}/chat/upload",
    summary="Upload a chat attachment into project isolated data dir (or shared backend)",
)
async def upload_project_chat_attachment(
    workspace_id: str,
    file: UploadFile = File(...),  # noqa: B008
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, str]:
    """Store a chat attachment in ``project-data/<workspace_id>/inbound/`` or shared backend."""
    import asyncio  # noqa: PLC0415

    from octop.api.common.project_workspace import resolve_user_project_workspace  # noqa: PLC0415
    from octop.infra.agents.project_runtime import (  # noqa: PLC0415
        is_ungrouped_runtime_id,
        project_backend_workspace,
        require_ungrouped_runtime_access,
        ungrouped_backend_workspace,
    )

    if is_ungrouped_runtime_id(workspace_id):
        require_ungrouped_runtime_access(workspace_id, user_id=user.id)
        ws = ungrouped_backend_workspace(server.app_runtime.agent_registry, workspace_id)
    else:
        resolved = await asyncio.to_thread(
            resolve_user_project_workspace,
            workspace_id,
            user_id=user.id,
            server=server,
            instantiate_backend=False,
        )
        ws_row = resolved.row
        use_shared = bool(
            resolved.capabilities.is_cluster_shared
            and ws_row.storage_kind in {"remote_storage", "sandbox"}
        )
        if use_shared:
            live_resolved = await asyncio.to_thread(
                resolve_user_project_workspace,
                workspace_id,
                user_id=user.id,
                server=server,
                instantiate_backend=True,
            )
            ws = live_resolved.workspace
        else:
            ws = project_backend_workspace(server.app_runtime.agent_registry, ws_row)
    max_bytes = (
        int(server.services.config.max_upload_bytes) if server.services is not None else None
    )
    fallback = upload_mb_to_bytes(DEFAULT_MAX_UPLOAD_MB)
    data = await read_upload_capped(file, max_bytes=max_bytes or fallback)
    filename = file.filename or "upload.bin"
    media_type = _resolve_media_type(filename, file.content_type, data)
    stored = await save_attachment(
        ws,
        owner_id=user.id,
        filename=filename,
        media_type=media_type,
        data=data,
        max_bytes=max_bytes,
    )
    from urllib.parse import quote  # noqa: PLC0415

    path = stored.data_path
    preview_url = (
        f"/api/workspaces/{quote(workspace_id, safe='')}/chat/media?path={quote(path, safe='')}"
    )
    return {
        "path": path,
        "workspace_path": path,
        "url": preview_url,
        "access_url": preview_url,
        "filename": stored.filename,
        "media_type": stored.media_type,
    }


@router.get(
    "/workspaces/{workspace_id}/chat/media",
    summary="Read a chat attachment stored in project isolated data dir (or shared backend)",
)
async def get_project_chat_media(
    workspace_id: str,
    path: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Any:
    """Serve a chat attachment from ``project-data/<workspace_id>/inbound/`` or shared backend."""
    import asyncio  # noqa: PLC0415

    from fastapi.responses import StreamingResponse  # noqa: PLC0415

    from octop.api.common.project_workspace import resolve_user_project_workspace  # noqa: PLC0415
    from octop.infra.agents.project_runtime import (  # noqa: PLC0415
        is_ungrouped_runtime_id,
        project_backend_workspace,
        require_ungrouped_runtime_access,
        ungrouped_backend_workspace,
    )
    from octop.infra.errors import ErrorCode, OctopError  # noqa: PLC0415
    from octop.infra.gateway.media.inbound_store import inbound_rel_path  # noqa: PLC0415

    rel = inbound_rel_path(path.strip())
    if not rel or ".." in Path(rel).parts:
        raise OctopError(ErrorCode.FORBIDDEN, "invalid attachment path")
    if is_ungrouped_runtime_id(workspace_id):
        require_ungrouped_runtime_access(workspace_id, user_id=user.id)
        ws = ungrouped_backend_workspace(server.app_runtime.agent_registry, workspace_id)
    else:
        resolved = await asyncio.to_thread(
            resolve_user_project_workspace,
            workspace_id,
            user_id=user.id,
            server=server,
            instantiate_backend=False,
        )
        ws_row = resolved.row
        use_shared = bool(
            resolved.capabilities.is_cluster_shared
            and ws_row.storage_kind in {"remote_storage", "sandbox"}
        )
        if use_shared:
            live_resolved = await asyncio.to_thread(
                resolve_user_project_workspace,
                workspace_id,
                user_id=user.id,
                server=server,
                instantiate_backend=True,
            )
            ws = live_resolved.workspace
        else:
            ws = project_backend_workspace(server.app_runtime.agent_registry, ws_row)
    data = await ws.adownload_bytes(rel)
    if data is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"attachment {rel!r} not found")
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
