"""Admin endpoints for discovering, switching, uploading, and deleting frontend themes."""

from __future__ import annotations

import asyncio
from dataclasses import asdict
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from octop.api.deps import get_server, require_permission
from octop.config import DEFAULT_THEME
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.server import OctopServer
from octop.infra.theme_sync import (
    THEME_SYNC_LOCK,
    delete_theme_from_db,
    ensure_theme_published,
    get_db_active_theme,
    is_cluster_theme_sync_enabled,
    publish_theme_archive,
    set_db_active_theme,
    sync_themes_from_db,
)
from octop.infra.themes import (
    MAX_THEME_ZIP_BYTES,
    active_theme_env_override,
    build_theme_template_zip,
    bundled_default_theme_preview,
    delete_theme,
    find_theme_preview,
    install_theme_zip,
    list_themes,
    preview_media_type,
    read_persisted_theme,
    render_default_theme_preview_svg,
    render_theme_preview_svg,
    resolve_active_theme,
    set_persisted_theme,
)
from octop.infra.utils.paths import is_single_path_segment

router = APIRouter(prefix="/admin/themes", tags=["admin"])


def _builtin_dashboard_dir() -> Path:
    return Path(__file__).resolve().parent.parent.parent / "dashboard"


class ThemeItemView(BaseModel):
    id: str
    name: str
    version: str
    entry: str
    builtin: bool
    valid: bool
    error: str | None = None
    author: str = ""
    description: str = ""
    min_octop_version: str = ""
    preview: str = ""
    path: str = ""
    has_preview: bool = False


class ThemesListView(BaseModel):
    active_theme: str
    configured_theme: str
    env_override: str | None = None
    themes_dir: str
    themes: list[ThemeItemView]


class SetActiveThemeBody(BaseModel):
    theme: str = Field(description="Theme id to activate (e.g. 'default' or custom theme id).")


def _current_active_theme(request: Request, server: OctopServer) -> str:
    state_theme = getattr(request.app.state, "active_theme", None)
    if isinstance(state_theme, str) and state_theme:
        return state_theme
    cfg = server.services.config if server.services else getattr(server, "config", None)
    return cfg.theme if cfg else DEFAULT_THEME


def _list_view(request: Request, server: OctopServer) -> ThemesListView:
    env_override = active_theme_env_override()
    active_theme = env_override or _current_active_theme(request, server)
    configured_theme = read_persisted_theme(server.paths.config, fallback=active_theme)
    items = list_themes(server.paths.themes_dir, _builtin_dashboard_dir())
    return ThemesListView(
        active_theme=active_theme,
        configured_theme=configured_theme,
        env_override=env_override,
        themes_dir=str(server.paths.themes_dir),
        themes=[ThemeItemView(**asdict(item)) for item in items],
    )


@router.get("", summary="List installed frontend themes", response_model=ThemesListView)
async def get_themes(
    request: Request,
    _: Any = Depends(require_permission("app_config")),
    server: OctopServer = Depends(get_server),
) -> ThemesListView:
    if is_cluster_theme_sync_enabled(server) and server.services is not None:
        synced = await asyncio.to_thread(
            sync_themes_from_db,
            server.services.repos.control_file_repo,
            server.services.settings_repo,
            server.paths.themes_dir,
            server.paths.config,
        )
        if synced is not None:
            server.cluster_active_theme = synced
            if active_theme_env_override() is None:
                request.app.state.active_theme = synced
    return _list_view(request, server)


@router.put("/active", summary="Switch the active frontend theme", response_model=ThemesListView)
async def put_active_theme(
    body: SetActiveThemeBody,
    request: Request,
    _: Any = Depends(require_permission("app_config")),
    server: OctopServer = Depends(get_server),
) -> ThemesListView:
    resolution = resolve_active_theme(
        body.theme,
        server.paths.themes_dir,
        _builtin_dashboard_dir(),
    )
    if not resolution.valid:
        raise OctopError(
            ErrorCode.APP_CONFIG_INVALID,
            resolution.error or "invalid theme",
            details={"detail": resolution.error or "invalid theme"},
        )
    if is_cluster_theme_sync_enabled(server) and server.services is not None:
        await asyncio.to_thread(
            ensure_theme_published,
            server.services.repos.control_file_repo,
            server.paths.themes_dir,
            resolution.theme_id,
        )
        await asyncio.to_thread(
            set_db_active_theme,
            server.services.settings_repo,
            resolution.theme_id,
        )
        server.cluster_active_theme = resolution.theme_id
    try:
        persisted = set_persisted_theme(server.paths.config, resolution.theme_id)
    except OSError:
        if not is_cluster_theme_sync_enabled(server):
            raise
        persisted = resolution.theme_id
    if active_theme_env_override() is None:
        request.app.state.active_theme = persisted
    return _list_view(request, server)


@router.post(
    "/upload", summary="Upload and install a theme ZIP archive", response_model=ThemeItemView
)
async def upload_theme(
    file: UploadFile = File(...),
    _: Any = Depends(require_permission("app_config")),
    server: OctopServer = Depends(get_server),
) -> ThemeItemView:
    payload = await file.read(MAX_THEME_ZIP_BYTES + 1)
    if len(payload) > MAX_THEME_ZIP_BYTES:
        raise OctopError(
            ErrorCode.APP_CONFIG_INVALID,
            f"theme archive exceeds {MAX_THEME_ZIP_BYTES // (1024 * 1024)} MiB limit",
        )

    def _install_and_publish() -> Any:
        with THEME_SYNC_LOCK:
            installed = install_theme_zip(server.paths.themes_dir, payload)
            if is_cluster_theme_sync_enabled(server) and server.services is not None:
                publish_theme_archive(
                    server.services.repos.control_file_repo,
                    server.paths.themes_dir,
                    installed.id,
                    payload,
                )
            return installed

    try:
        installed = await asyncio.to_thread(_install_and_publish)
    except ValueError as exc:
        raise OctopError(
            ErrorCode.APP_CONFIG_INVALID,
            str(exc),
            details={"detail": str(exc)},
        ) from exc
    return ThemeItemView(**asdict(installed))


@router.get("/template", summary="Download starter theme template ZIP")
async def download_theme_template(
    _: Any = Depends(require_permission("app_config")),
) -> Response:
    return Response(
        build_theme_template_zip(),
        media_type="application/zip",
        headers={
            "Content-Disposition": 'attachment; filename="octop-theme-starter.zip"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/{theme_id}/preview", summary="Theme screenshot")
async def get_theme_preview(
    theme_id: str,
    _: Any = Depends(require_permission("app_config")),
    server: OctopServer = Depends(get_server),
) -> Response:
    """Return the theme screenshot, or a generated card when none was shipped."""
    if not is_single_path_segment(theme_id):
        raise HTTPException(status_code=404, detail="theme not found")
    builtin = _builtin_dashboard_dir()
    if theme_id == DEFAULT_THEME:
        bundled = bundled_default_theme_preview()
        if bundled.is_file():
            return FileResponse(
                bundled,
                media_type="image/png",
                headers={"Cache-Control": "no-cache"},
            )
        preview = find_theme_preview(builtin) if builtin.is_dir() else None
        if preview is not None:
            return FileResponse(
                preview,
                media_type=preview_media_type(preview),
                headers={"Cache-Control": "no-cache"},
            )
        return Response(
            render_default_theme_preview_svg(),
            media_type="image/svg+xml",
            headers={"Cache-Control": "no-cache"},
        )
    theme_dir = server.paths.themes_dir / theme_id
    preview = find_theme_preview(theme_dir) if theme_dir.is_dir() else None
    if preview is not None:
        return FileResponse(
            preview,
            media_type=preview_media_type(preview),
            headers={"Cache-Control": "no-cache"},
        )
    return Response(
        render_theme_preview_svg(theme_id, theme_id),
        media_type="image/svg+xml",
        headers={"Cache-Control": "no-cache"},
    )


@router.delete(
    "/{theme_id}", summary="Delete a custom frontend theme", response_model=ThemesListView
)
async def remove_theme(
    theme_id: str,
    request: Request,
    _: Any = Depends(require_permission("app_config")),
    server: OctopServer = Depends(get_server),
) -> ThemesListView:
    active_theme = active_theme_env_override() or _current_active_theme(request, server)
    if is_cluster_theme_sync_enabled(server) and server.services is not None:
        db_active = await asyncio.to_thread(get_db_active_theme, server.services.settings_repo)
        if db_active == theme_id:
            raise OctopError(
                ErrorCode.APP_CONFIG_INVALID,
                "cannot delete the active theme; switch to another theme first",
                details={"detail": "cannot delete the active theme; switch to another theme first"},
            )

    def _delete_local_and_remote() -> None:
        with THEME_SYNC_LOCK:
            delete_theme(server.paths.themes_dir, theme_id, active_theme=active_theme)
            if is_cluster_theme_sync_enabled(server) and server.services is not None:
                delete_theme_from_db(server.services.repos.control_file_repo, theme_id)

    try:
        await asyncio.to_thread(_delete_local_and_remote)
    except ValueError as exc:
        raise OctopError(
            ErrorCode.APP_CONFIG_INVALID,
            str(exc),
            details={"detail": str(exc)},
        ) from exc
    return _list_view(request, server)
