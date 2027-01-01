"""Plugin install and agent tool configuration."""

from __future__ import annotations

import asyncio
import mimetypes
import tempfile
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, Header, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, Field

from octop.api.common.agent import assert_agent_owner as _assert_agent_owner
from octop.api.common.upload_limit import read_upload_capped
from octop.api.deps import (
    authenticate_request,
    current_user,
    extract_raw_token,
    get_server,
    require_permission,
)
from octop.infra.agents.plugins.apps import (
    PluginAppDef,
    plugin_app_entry_api_path,
    plugin_app_to_dict,
)
from octop.infra.agents.plugins.manager import PluginManager
from octop.infra.agents.plugins.plugin_tool_defaults import (
    agent_plugin_enabled,
    merge_plugins_enabled_settings,
    merge_plugins_tool_settings,
)
from octop.infra.auth.tokens import (
    PLUGIN_APP_TOKEN_TTL_SECONDS,
    PURPOSE_PLUGIN_APP,
    InvalidToken,
    decode_token,
    sign_token,
    token_purpose,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.server import OctopServer
from octop.infra.users.permissions import user_has_permission

router = APIRouter(prefix="/plugins", tags=["plugins"])

PLUGIN_APP_SESSION_COOKIE = "octop_plugin_app_session"

_UI_CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
}


class PluginInstallBody(BaseModel):
    url: str = Field(..., description="HTTP(S) URL to a plugin ZIP archive")
    force: bool = Field(
        default=False,
        description="Overwrite an already-installed plugin with the same id",
    )


class AgentPluginToolBody(BaseModel):
    enabled: bool | None = None
    config: dict[str, Any] | None = None


class AgentPluginToolsPatch(BaseModel):
    """Patch per-agent plugin tool settings under ``config_json.plugins``."""

    plugins: dict[str, dict[str, Any]]


class PluginToolMeta(BaseModel):
    name: str
    description: str | None = None
    config_fields: list[dict[str, Any]] = Field(default_factory=list)


class AgentPluginItem(BaseModel):
    id: str
    version: str | None = None
    name: str | None = None
    kind: str | None = None
    description: str | None = None
    author: str | None = None
    icon: str | None = None
    group: str | None = None
    loaded: bool = False
    global_enabled: bool = True
    agent_enabled: bool = True
    enabled: bool = True
    tools: list[PluginToolMeta] = Field(default_factory=list)


class AgentPluginsResponse(BaseModel):
    plugins: list[AgentPluginItem]


class AgentPluginEnabledPatch(BaseModel):
    enabled: bool


class AgentPluginsPatch(BaseModel):
    plugins: dict[str, AgentPluginEnabledPatch]


def _plugin_manager(server: OctopServer) -> PluginManager:
    mgr = server.plugin_manager
    if mgr is None:
        raise OctopError(ErrorCode.INTERNAL_ERROR, "plugin manager not initialized")
    return mgr


@router.get("", summary="List installed plugins")
async def list_plugins(
    server: OctopServer = Depends(get_server),
    _user: Any = Depends(current_user),
) -> list[dict[str, Any]]:
    return [
        _with_plugin_visibility(server, item) for item in _plugin_manager(server).list_installed()
    ]


def _user_can_access_plugin_app(server: OctopServer, user: Any, app: PluginAppDef) -> bool:
    from octop.infra.users.groups import RESOURCE_PLUGIN

    is_admin = bool(getattr(user, "is_admin", False) or getattr(user, "role", "") == "admin")
    access = _plugin_group_access(server)
    if not access.allows(
        user_id=int(user.id),
        is_admin=is_admin,
        resource_type=RESOURCE_PLUGIN,
        resource_key=app.plugin_id,
        is_owner=False,
    ):
        return False
    return user_has_permission(user, app.permission_key)


@router.get("/apps", summary="List frontend apps contributed by enabled plugins")
async def list_plugin_apps(
    server: OctopServer = Depends(get_server),
    user: Any = Depends(current_user),
) -> dict[str, list[dict[str, Any]]]:
    """Return all enabled plugin apps the caller has visibility and permission to open."""
    apps = [
        plugin_app_to_dict(app)
        for app in _plugin_manager(server).list_enabled_apps()
        if _user_can_access_plugin_app(server, user, app)
    ]
    return {"apps": apps}


@router.post(
    "/{plugin_id}/apps/{app_id}/session",
    summary="Issue a path-scoped HttpOnly cookie for loading an iframe plugin app",
)
async def create_plugin_app_session(
    plugin_id: str,
    app_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: Any = Depends(current_user),
) -> Response:
    """Mint a short-lived ``plugin_app`` cookie scoped to ``/api/plugins/{plugin_id}/ui/``."""
    app = _plugin_manager(server).get_enabled_app(plugin_id, app_id)
    if app is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"plugin app {plugin_id}:{app_id} not found")
    if not _user_can_access_plugin_app(server, user, app):
        raise OctopError(ErrorCode.FORBIDDEN, "permission required")
    if server.services is None:
        raise OctopError(ErrorCode.INTERNAL_ERROR, "services not initialized")
    secret = server.services.secret_repo.get("jwt")
    if secret is None:
        raise OctopError(ErrorCode.INTERNAL_ERROR, "jwt secret not initialized")
    token = sign_token(
        secret,
        sub=int(user.id),
        uname=str(user.username),
        role=str(user.role),
        purpose=PURPOSE_PLUGIN_APP,
        ttl_seconds=PLUGIN_APP_TOKEN_TTL_SECONDS,
        plugin_id=app.plugin_id,
        app_id=app.app_id,
    )
    entry_url = plugin_app_entry_api_path(app.plugin_id, app.entry)
    resp = JSONResponse(
        {
            "entry_url": entry_url,
            "expires_in": PLUGIN_APP_TOKEN_TTL_SECONDS,
        }
    )
    cookie_path = f"/api/plugins/{app.plugin_id}/ui/"
    resp.set_cookie(
        key=PLUGIN_APP_SESSION_COOKIE,
        value=token,
        max_age=PLUGIN_APP_TOKEN_TTL_SECONDS,
        path=cookie_path,
        httponly=True,
        samesite="strict",
        secure=request.url.scheme == "https",
    )
    return resp


@router.post("/reload", summary="Reload plugins from disk (admin)")
async def reload_plugins(
    server: OctopServer = Depends(get_server),
    _user: Any = Depends(require_permission("plugins")),
) -> dict[str, Any]:
    """Re-read ``~/.octop/plugins`` into the process registry and reload agents.

    Use after a CLI ``octop plugin install`` while ``octop run`` is already up —
    disk install does not update the running server until reload or restart.
    """
    mgr = _plugin_manager(server)
    await mgr.prepare_reload()
    loaded = mgr.load_installed(install_deps=False)
    if server.app_runtime is not None:
        await server.refresh_plugin_channels()
        await server.app_runtime.agent_registry.reload_all()
    return {
        "status": "ok",
        "loaded": [
            {
                "id": p.manifest.id,
                "version": p.manifest.version,
                "kind": p.manifest.kind,
            }
            for p in loaded
        ],
    }


@router.post("/install", summary="Install plugin from URL (admin)")
async def install_plugin(
    body: PluginInstallBody,
    server: OctopServer = Depends(get_server),
    _user: Any = Depends(require_permission("plugins")),
) -> dict[str, Any]:
    mgr = _plugin_manager(server)
    try:
        loaded = await mgr.install_async("install_url", body.url, force=body.force)
    except OctopError:
        raise
    except Exception as exc:
        raise OctopError(
            ErrorCode.PLUGIN_INSTALL_FAILED,
            f"plugin install failed: {exc}",
            details={"reason": str(exc)},
        ) from exc
    if server.app_runtime is not None:
        mgr.load_installed(install_deps=False)
        await server.refresh_plugin_channels()
        await server.app_runtime.agent_registry.reload_all()
    return {
        "id": loaded.manifest.id,
        "version": loaded.manifest.version,
        "name": loaded.manifest.name,
        "kind": loaded.manifest.kind,
    }


@router.post("/upload", summary="Install plugin from an uploaded ZIP (admin)")
async def upload_plugin(
    file: UploadFile = File(...),
    force: bool = Form(default=False),
    server: OctopServer = Depends(get_server),
    _user: Any = Depends(require_permission("plugins")),
) -> dict[str, Any]:
    """Install a plugin from a locally-uploaded ZIP archive.

    ``force=True`` overwrites an already-installed plugin with the same id.
    """
    mgr = _plugin_manager(server)
    max_bytes = (
        int(server.services.config.max_upload_bytes)
        if server.services is not None
        else 100 * 1024 * 1024
    )
    raw = await read_upload_capped(
        file,
        max_bytes=max_bytes,
        code=ErrorCode.PLUGIN_INVALID_ARCHIVE,
    )
    if not raw:
        raise OctopError(ErrorCode.PLUGIN_INVALID_ARCHIVE, "empty plugin archive")
    try:
        with tempfile.NamedTemporaryFile(suffix=".zip", delete=False) as tmp:
            tmp.write(raw)
            tmp_path = Path(tmp.name)
        try:
            loaded = await mgr.install_async("install_archive", tmp_path, force=force)
        finally:
            tmp_path.unlink(missing_ok=True)
    except OctopError:
        raise
    except Exception as exc:
        raise OctopError(
            ErrorCode.PLUGIN_INSTALL_FAILED,
            f"plugin install failed: {exc}",
            details={"reason": str(exc)},
        ) from exc
    if server.app_runtime is not None:
        mgr.load_installed(install_deps=False)
        await server.refresh_plugin_channels()
        await server.app_runtime.agent_registry.reload_all()
    return {
        "id": loaded.manifest.id,
        "version": loaded.manifest.version,
        "name": loaded.manifest.name,
        "kind": loaded.manifest.kind,
    }


@router.get("/market", summary="List marketplace catalog plugins")
async def list_market_plugins(
    accept_language: str | None = Header(default=None),
    server: OctopServer = Depends(get_server),
    _user: Any = Depends(require_permission("plugin_market")),
) -> list[dict[str, Any]]:
    """Return the portal marketplace catalog in the caller's language."""
    language = accept_language or "zh"
    return await asyncio.to_thread(_plugin_manager(server).list_market, language)


@router.post(
    "/market/{plugin_id}/install",
    summary="Install a plugin from the marketplace (admin)",
)
async def install_market_plugin(
    plugin_id: str,
    version: str | None = Query(
        default=None,
        description=(
            "Catalog release to install. Use latest for the current catalog release. "
            "A different release already on disk is replaced."
        ),
        max_length=41,
        pattern=r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,40}$",
    ),
    force: bool = Query(
        default=False,
        description="Replace an install of the same release.",
    ),
    server: OctopServer = Depends(get_server),
    _user: Any = Depends(require_permission("plugin_market")),
) -> dict[str, Any]:
    """Download one catalog release into ``~/.octop/plugins``."""
    mgr = _plugin_manager(server)
    try:
        loaded = await mgr.install_async(
            "install_from_market", plugin_id, version=version, force=force
        )
    except OctopError:
        raise
    except Exception as exc:
        raise OctopError(
            ErrorCode.PLUGIN_INSTALL_FAILED,
            f"plugin install failed: {exc}",
            details={"reason": str(exc)},
        ) from exc
    # install_from_market already loads the plugin into the process registry.
    if server.app_runtime is not None:
        await server.refresh_plugin_channels()
        await server.app_runtime.agent_registry.reload_all()
    return {
        "id": loaded.manifest.id,
        "version": loaded.manifest.version,
        "name": loaded.manifest.name,
        "kind": loaded.manifest.kind,
    }


@router.get(
    "/market/{plugin_id}/ui/{file_path:path}",
    summary="Serve a marketplace catalog UI asset",
    response_model=None,
)
async def get_market_plugin_ui_asset(
    plugin_id: str,
    file_path: str,
    server: OctopServer = Depends(get_server),
    _user: Any = Depends(require_permission("plugin_market")),
) -> Response:
    target = _plugin_manager(server).resolve_market_ui_file(plugin_id, file_path)
    suffix = target.suffix.lower()
    media_type = _UI_CONTENT_TYPES.get(suffix) or mimetypes.guess_type(target.name)[0]
    return FileResponse(
        path=target,
        media_type=media_type or "application/octet-stream",
        filename=target.name,
        content_disposition_type="inline",
    )


class PluginPatchBody(BaseModel):
    enabled: bool | None = Field(default=None, description="Global enable switch")
    visibility: Literal["all", "groups"] | None = None
    group_ids: list[str] | None = None


def _plugin_group_access(server: OctopServer) -> Any:
    from octop.infra.users.groups import GroupAccess

    services = server.services
    if services is None:
        raise OctopError(ErrorCode.INTERNAL_ERROR, "services unavailable")
    return GroupAccess(services.repos)


def _with_plugin_visibility(server: OctopServer, item: dict[str, Any]) -> dict[str, Any]:
    from octop.infra.users.groups import RESOURCE_PLUGIN

    plugin_id = str(item.get("id") or "")
    if not plugin_id:
        return item
    access = _plugin_group_access(server)
    out = dict(item)
    out.update(access.visibility(RESOURCE_PLUGIN, plugin_id, shared=None))
    return out


@router.patch("/{plugin_id}", summary="Update plugin settings (admin)")
async def patch_plugin(
    plugin_id: str,
    body: PluginPatchBody,
    server: OctopServer = Depends(get_server),
    _user: Any = Depends(require_permission("plugins")),
) -> dict[str, Any]:
    """Enable/disable a plugin and/or set who may use it on agents.

    Disabled plugins are unloaded from the process registry so their tools /
    skills / hooks are unavailable to all agents until re-enabled.
    """
    if body.enabled is None and body.visibility is None:
        raise OctopError(ErrorCode.FORBIDDEN, "provide enabled and/or visibility", status=400)
    mgr = _plugin_manager(server)
    item: dict[str, Any] | None = None
    if body.enabled is not None:
        item = mgr.set_enabled(plugin_id, body.enabled)
        if plugin_id == "tailscale" and server.tailscale_manager is not None:
            await server.tailscale_manager.on_plugin_enabled_changed(body.enabled)
        if server.app_runtime is not None:
            await server.refresh_plugin_channels()
            await server.app_runtime.agent_registry.reload_all()
    if body.visibility is not None:
        from octop.infra.users.groups import RESOURCE_PLUGIN

        _plugin_group_access(server).set_visibility(
            RESOURCE_PLUGIN,
            plugin_id,
            body.visibility,
            body.group_ids,
        )
    if item is None:
        for row in mgr.list_installed():
            if str(row.get("id")) == plugin_id:
                item = row
                break
    if item is None:
        raise OctopError(ErrorCode.NOT_FOUND, "plugin not found")
    return _with_plugin_visibility(server, item)


@router.delete("/{plugin_id}", summary="Uninstall plugin (admin)")
async def uninstall_plugin(
    plugin_id: str,
    server: OctopServer = Depends(get_server),
    _user: Any = Depends(require_permission("plugins")),
) -> dict[str, str]:
    from octop.infra.users.groups import RESOURCE_PLUGIN

    if plugin_id == "tailscale" and server.tailscale_manager is not None:
        # Removing the plugin must not leave the node on the tailnet.
        await server.tailscale_manager.disconnect()
    _plugin_manager(server).uninstall(plugin_id)
    _plugin_group_access(server).clear(RESOURCE_PLUGIN, plugin_id)
    if server.app_runtime is not None:
        await server.refresh_plugin_channels()
        await server.app_runtime.agent_registry.reload_all()
    return {"status": "ok", "id": plugin_id}


def _authenticate_plugin_ui_request(
    request: Request,
    server: OctopServer,
    plugin_id: str,
) -> None:
    """Authenticate a plugin UI asset request via Bearer JWT or path-scoped app cookie."""
    raw = extract_raw_token(
        authorization=request.headers.get("authorization"),
        access_token=request.query_params.get("access_token"),
    )
    if raw is not None:
        authenticate_request(request, server)
        return
    cookie_token = request.cookies.get(PLUGIN_APP_SESSION_COOKIE)
    if not cookie_token:
        raise OctopError(ErrorCode.MISSING_CREDENTIALS, "authentication required")
    if server.services is None:
        raise OctopError(ErrorCode.INTERNAL_ERROR, "services not initialized")
    secret = server.services.secret_repo.get("jwt")
    if secret is None:
        raise OctopError(ErrorCode.INTERNAL_ERROR, "jwt secret not initialized")
    try:
        payload = decode_token(secret, cookie_token)
        if token_purpose(payload) != PURPOSE_PLUGIN_APP:
            raise InvalidToken("wrong token purpose")
    except InvalidToken as exc:
        raise OctopError(ErrorCode.AUTH_FAILED, "invalid plugin app session") from exc
    if payload.get("plugin_id") != plugin_id:
        raise OctopError(ErrorCode.FORBIDDEN, "plugin app session scope mismatch")


@router.get(
    "/{plugin_id}/ui/{file_path:path}",
    summary="Serve an installed plugin UI asset",
    response_model=None,
)
async def get_plugin_ui_asset(
    plugin_id: str,
    file_path: str,
    request: Request,
    server: OctopServer = Depends(get_server),
) -> Response:
    """Read-only static files from ``~/.octop/plugins/<id>/`` (typically ``ui/dist/``).

    Authenticated users (Bearer JWT) or iframe sessions with a valid
    ``octop_plugin_app_session`` cookie only. Paths are traversal-checked in
    ``PluginManager``.
    """
    _authenticate_plugin_ui_request(request, server, plugin_id)
    target = _plugin_manager(server).resolve_ui_file(plugin_id, file_path)
    suffix = target.suffix.lower()
    media_type = _UI_CONTENT_TYPES.get(suffix) or mimetypes.guess_type(target.name)[0]
    resp = FileResponse(
        path=target,
        media_type=media_type or "application/octet-stream",
        filename=target.name,
        content_disposition_type="inline",
    )
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Content-Security-Policy"] = "frame-ancestors 'self'"
    resp.headers["Cache-Control"] = "no-cache"
    return resp


def _agent_row_and_config(
    server: OctopServer,
    agent_id: str,
    user: Any,
) -> tuple[Any, dict[str, Any]]:
    runtime = server.app_runtime
    assert runtime is not None
    registry = runtime.agent_registry
    row = registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    _assert_agent_owner(row, user)
    return row, registry.get_config(agent_id)


def _agent_plugins_response(
    server: OctopServer,
    agent_cfg: dict[str, Any],
    *,
    user: Any,
) -> AgentPluginsResponse:
    from octop.infra.users.groups import RESOURCE_PLUGIN

    raw_plugins = agent_cfg.get("plugins")
    plugins_cfg = raw_plugins if isinstance(raw_plugins, dict) else {}
    access = _plugin_group_access(server)
    is_admin = bool(getattr(user, "is_admin", False) or getattr(user, "role", "") == "admin")
    items: list[AgentPluginItem] = []
    for plugin in _plugin_manager(server).list_installed():
        if plugin.get("error"):
            continue
        plugin_id = str(plugin["id"])
        if not access.allows(
            user_id=int(user.id),
            is_admin=is_admin,
            resource_type=RESOURCE_PLUGIN,
            resource_key=plugin_id,
            is_owner=False,
        ):
            continue
        global_enabled = plugin.get("enabled", True) is not False
        per_agent_enabled = agent_plugin_enabled(plugins_cfg, plugin_id)
        items.append(
            AgentPluginItem(
                id=plugin_id,
                version=plugin.get("version"),
                name=plugin.get("name"),
                kind=plugin.get("kind"),
                description=plugin.get("description"),
                author=plugin.get("author"),
                icon=plugin.get("icon"),
                group=plugin.get("group"),
                loaded=bool(plugin.get("loaded")),
                global_enabled=global_enabled,
                agent_enabled=per_agent_enabled,
                enabled=global_enabled and per_agent_enabled,
                tools=[PluginToolMeta.model_validate(tool) for tool in plugin.get("tools") or []],
            )
        )
    return AgentPluginsResponse(plugins=items)


@router.get(
    "/agents/{agent_id}",
    summary="List installed plugins for an agent",
    response_model=AgentPluginsResponse,
)
async def list_agent_plugins(
    agent_id: str,
    server: OctopServer = Depends(get_server),
    user: Any = Depends(current_user),
) -> AgentPluginsResponse:
    """List global and per-agent plugin state. Missing agent switches default on."""
    _, cfg = _agent_row_and_config(server, agent_id, user)
    return _agent_plugins_response(server, cfg, user=user)


@router.patch(
    "/agents/{agent_id}",
    summary="Update agent plugin enablement",
    response_model=AgentPluginsResponse,
)
async def patch_agent_plugins(
    agent_id: str,
    body: AgentPluginsPatch,
    server: OctopServer = Depends(get_server),
    user: Any = Depends(require_permission("agent_plugins")),
) -> AgentPluginsResponse:
    """Merge plugin switches, preserve tool settings, and reload only this agent."""
    _, cfg = _agent_row_and_config(server, agent_id, user)
    installed = {
        str(item["id"])
        for item in _plugin_manager(server).list_installed()
        if not item.get("error")
    }
    unknown = sorted(set(body.plugins) - installed)
    if unknown:
        raise OctopError(ErrorCode.NOT_FOUND, f"plugin {unknown[0]!r} not found")

    runtime = server.app_runtime
    assert runtime is not None
    registry = runtime.agent_registry
    merged = merge_plugins_enabled_settings(
        cfg.get("plugins"),
        {plugin_id: patch.enabled for plugin_id, patch in body.plugins.items()},
    )
    await registry.persist_plugin_tools_config(agent_id, merged)
    await registry.reload(agent_id)
    return _agent_plugins_response(server, registry.get_config(agent_id), user=user)


@router.get("/agents/{agent_id}/tools", summary="List plugin tools for an agent")
async def list_agent_plugin_tools(
    agent_id: str,
    server: OctopServer = Depends(get_server),
    user: Any = Depends(current_user),
) -> dict[str, Any]:
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    _assert_agent_owner(row, user)
    mgr = _plugin_manager(server)
    agent_cfg = server.app_runtime.agent_registry.get_config(agent_id)
    raw_plugins = agent_cfg.get("plugins")
    plugins_cfg: dict[str, Any] = raw_plugins if isinstance(raw_plugins, dict) else {}
    tools_out: list[dict[str, Any]] = []
    for plugin in mgr.list_installed():
        if plugin.get("error"):
            continue
        plugin_id = str(plugin["id"])
        for tool in plugin.get("tools") or []:
            name = str(tool["name"])
            tool_cfg: dict[str, Any] = {}
            plugin_entry = plugins_cfg.get(plugin_id)
            if isinstance(plugin_entry, dict):
                tools_map = plugin_entry.get("tools")
                if isinstance(tools_map, dict):
                    raw_tool = tools_map.get(name)
                    if isinstance(raw_tool, dict):
                        tool_cfg = raw_tool
            # Default on when the agent has no explicit override (matches
            # octop_harness.plugins.tools._tool_enabled).
            if tool_cfg and "enabled" in tool_cfg:
                tool_enabled = bool(tool_cfg.get("enabled"))
            else:
                tool_enabled = True
            tools_out.append(
                {
                    "plugin_id": plugin_id,
                    "name": name,
                    "description": tool.get("description"),
                    "config_fields": tool.get("config_fields") or [],
                    "enabled": tool_enabled,
                    "config": tool_cfg.get("config")
                    if isinstance(tool_cfg.get("config"), dict)
                    else {},
                },
            )
    return {"tools": tools_out}


@router.patch("/agents/{agent_id}/tools", summary="Update agent plugin tool settings")
async def patch_agent_plugin_tools(
    agent_id: str,
    body: AgentPluginToolsPatch,
    server: OctopServer = Depends(get_server),
    user: Any = Depends(require_permission("tools")),
) -> dict[str, str]:
    """Persist per-agent plugin tool enable flags and hot-sync the denylist.

    Same storage as Experts → Tools (``config.plugins``). Prefer this over a
    full agent reload so disable takes effect on the next model turn.
    """
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    _assert_agent_owner(row, user)
    registry = server.app_runtime.agent_registry
    cfg = registry.get_config(agent_id)
    merged = merge_plugins_tool_settings(cfg.get("plugins"), body.plugins)
    await registry.persist_plugin_tools_config(agent_id, merged)
    return {"status": "ok"}
