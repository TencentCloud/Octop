"""FastAPI app factory."""

from __future__ import annotations

import asyncio
import logging
import mimetypes
from collections.abc import Sequence
from dataclasses import dataclass
from html import escape
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, Response
from scalar_fastapi import get_scalar_api_reference

from octop.api.middleware.jwt_auth import install as install_jwt_auth
from octop.api.middleware.setup_lockdown import install as install_setup_lockdown
from octop.api.openapi_meta import API_DESCRIPTION, OPENAPI_TAGS, configure_openapi
from octop.config import DEFAULT_THEME
from octop.infra.branding import ImageSlot, read_branding, read_image
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.server import OctopServer
from octop.infra.themes import (
    SERVICE_WORKER_RESET_JS,
    active_theme_env_override,
    read_persisted_theme,
    render_theme_error_html,
    resolve_active_theme,
)
from octop.infra.utils.locale import resolve_request_locale

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class _RouterMount:
    router: Any
    prefix: str
    tags: Sequence[str]


_NO_CACHE_DASHBOARD_NAMES = frozenset({"sw.js", "manifest.json", "index.html"})

# Build emits ``path.br`` / ``path.gz`` beside these. Negotiation never
# compresses on the request path.
_PRECOMPRESSED_BY_ENCODING = {"br": ".br", "gzip": ".gz"}
_COMPRESSIBLE_SUFFIXES = frozenset({".js", ".mjs", ".css", ".html", ".svg", ".json"})


def accepted_content_encodings(header: str) -> list[str]:
    """``br`` and ``gzip`` the client accepts, best first.

    Equal quality prefers brotli. ``q=0`` refuses that encoding.
    """
    ranked: list[tuple[float, int, int, str]] = []
    for index, part in enumerate(header.split(",")):
        piece = part.strip().lower()
        if not piece:
            continue
        name, _, params = piece.partition(";")
        name = name.strip()
        if name not in _PRECOMPRESSED_BY_ENCODING:
            continue
        quality = 1.0
        for param in params.split(";"):
            key, separator, value = param.strip().partition("=")
            if separator and key.strip() == "q":
                try:
                    quality = float(value.strip())
                except ValueError:
                    quality = 0.0
        if quality <= 0:
            continue
        brotli_bias = 1 if name == "br" else 0
        ranked.append((quality, brotli_bias, -index, name))
    ranked.sort(reverse=True)
    chosen: list[str] = []
    for _, _, _, name in ranked:
        if name not in chosen:
            chosen.append(name)
    return chosen


def is_precompressed_sidecar(full_path: str) -> bool:
    """True for a build-time ``.br`` / ``.gz`` sibling, which is not its own URL."""
    outer = Path(Path(full_path).name.lower())
    if outer.suffix not in _PRECOMPRESSED_BY_ENCODING.values():
        return False
    return Path(outer.stem).suffix in _COMPRESSIBLE_SUFFIXES


def negotiated_dashboard_file(path: Path, accept_encoding: str) -> tuple[Path, str | None]:
    """Return a precompressed sibling when the client accepts it and the file exists."""
    if path.suffix.lower() not in _COMPRESSIBLE_SUFFIXES:
        return path, None
    for encoding in accepted_content_encodings(accept_encoding):
        variant = Path(f"{path}{_PRECOMPRESSED_BY_ENCODING[encoding]}")
        if variant.is_file():
            return variant, encoding
    return path, None


def _has_precompressed_sibling(path: Path) -> bool:
    return any(Path(f"{path}{suffix}").is_file() for suffix in _PRECOMPRESSED_BY_ENCODING.values())


def dashboard_cache_control(full_path: str) -> str | None:
    """Cache-Control for a dashboard SPA path, or ``None`` to leave unset."""
    name = Path(full_path).name.lower() if full_path else "index.html"
    if not full_path or name in _NO_CACHE_DASHBOARD_NAMES:
        return "no-cache"
    # Vite emits content-hashed files under assets/ — safe to pin forever.
    if full_path.startswith("assets/"):
        return "public, max-age=31536000, immutable"
    # monaco-editor's min/vs tree is copied unhashed. Revalidate so an upgrade
    # does not keep an editor.main.js that points at removed worker names.
    if full_path.startswith("monaco/"):
        return "no-cache"
    if full_path.startswith(("experts/avatars/", "fonts/")):
        return "public, max-age=86400"
    return None


def _asset_media_type(path: Path) -> str | None:
    """MIME type of the original asset, not its compressed sibling.

    ``.js`` is ``text/javascript`` on every platform. Windows registers it as
    ``application/javascript``, and ``mimetypes.guess_type`` follows that map.
    """
    if path.suffix.lower() in {".js", ".mjs"}:
        return "text/javascript"
    return mimetypes.guess_type(str(path))[0]


def _dashboard_response(
    path: Path,
    full_path: str,
    accept_encoding: str = "",
) -> FileResponse:
    send_path, encoding = negotiated_dashboard_file(path, accept_encoding)
    headers: dict[str, str] = {}
    media_type: str | None = None
    if encoding is not None:
        headers["Content-Encoding"] = encoding
        # Range would slice the compressed body. Module scripts are fetched whole.
        headers["Accept-Ranges"] = "none"
        # The bytes are the sidecar, but the type is the original asset.
        media_type = _asset_media_type(path)
    if encoding is not None or _has_precompressed_sibling(path):
        headers["Vary"] = "Accept-Encoding"
    response = FileResponse(send_path, media_type=media_type, headers=headers)
    cache_control = dashboard_cache_control(full_path)
    if cache_control is not None:
        response.headers["Cache-Control"] = cache_control
    return response


def is_dashboard_asset_path(full_path: str) -> bool:
    """True for build artifacts that must 404 instead of falling back to the SPA.

    ``/assets/*`` are content-hashed scripts. ``/monaco/*`` is the vendored
    editor tree. Returning ``index.html`` for either makes the browser treat
    HTML as a script or worker.
    """
    return full_path.startswith(("assets/", "monaco/"))


def _dashboard_fallback(
    index_file: Path,
    full_path: str,
    accept_encoding: str = "",
) -> FileResponse:
    """Serve the SPA shell for routes; 404 for a missing hashed asset.

    Answering ``/assets/index.<old-hash>.js`` with ``index.html`` makes the
    browser reject HTML as a module script ("not a valid JavaScript MIME
    type"), which hides the real cause — a stale shell after an upgrade.
    """
    if is_dashboard_asset_path(full_path) or is_precompressed_sidecar(full_path):
        raise HTTPException(status_code=404, detail="Not Found")
    return _dashboard_response(index_file, "", accept_encoding)


# Older pages and pinned app icons can keep requesting these stable names
# after the dashboard switches to revisioned URLs.
_LOGO_FILES: dict[str, ImageSlot] = {
    "favico.svg": "mark",
    "logo_mark.svg": "mark",
    "logo_vertical_dark.svg": "mark",
    "logo_vertical_white.svg": "mark",
    "logo_horizontal_dark.png": "light",
    "logo_horizontal_white.png": "dark",
    "apple-touch-icon.png": "apple",
    "pwa-192.png": "mark",
    "pwa-512.png": "pwa",
}


def _branded_asset(slot: ImageSlot, server: OctopServer) -> Response | None:
    if not server.services:
        return None
    repo = server.services.settings_repo
    resolved = read_branding(repo).resolve(slot)
    if resolved is None:
        return None
    return Response(
        read_image(repo, resolved), media_type="image/png", headers={"Cache-Control": "no-cache"}
    )


def _branded_dashboard(index: Path, server: OctopServer) -> HTMLResponse | None:
    """Render the title and icon URLs before React starts."""
    if not server.services:
        return None
    view = read_branding(server.services.settings_repo)
    if not view.revision and not view.page_title:
        return None
    html = index.read_text(encoding="utf-8")
    for filename in (
        "favico.svg",
        "apple-touch-icon.png",
        "logo_horizontal_dark.png",
        "logo_horizontal_white.png",
    ):
        slot = view.resolve(_LOGO_FILES[filename])
        if slot:
            html = html.replace(
                filename + '"', f'api/branding/image?slot={slot}&amp;v={view.revision}"'
            )
    if view.mark:
        html = html.replace('type="image/svg+xml"', 'type="image/png"', 1)
        html = html.replace(
            'manifest.json"', f'api/branding/manifest.webmanifest?v={view.revision}"'
        )
    if view.page_title:
        html = html.replace("<title>Octop</title>", f"<title>{escape(view.page_title)}</title>", 1)
    return HTMLResponse(html, headers={"Cache-Control": "no-cache"})


def _mount_routers(app: FastAPI, mounts: Sequence[_RouterMount]) -> None:
    for spec in mounts:
        app.include_router(spec.router, prefix=spec.prefix, tags=list(spec.tags))


def _install_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(OctopError)
    async def _octop(request: Request, exc: OctopError) -> JSONResponse:
        # Client responses are locale-localized; log the original English message
        # so INTERNAL_ERROR (and other 5xx) remain diagnosable in ~/.octop/logs.
        if exc.status >= 500:
            logger.error(
                "OctopError %s in %s: %s",
                exc.code.value,
                request.url.path,
                exc.message,
                exc_info=exc,
            )
        locale = resolve_request_locale(request)
        return JSONResponse(status_code=exc.status, content=exc.to_envelope(locale=locale))

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("unhandled exception in %s", request.url.path)
        locale = resolve_request_locale(request)
        err = OctopError.localized(ErrorCode.INTERNAL_ERROR, locale)
        return JSONResponse(status_code=err.status, content=err.to_envelope())


def build_app(server: OctopServer) -> FastAPI:
    from octop.api.a2a_publications import Publications
    from octop.api.routers import a2a

    publications = Publications(server)
    cfg = server.services.config if server.services else getattr(server, "config", None)
    enable_dashboard = cfg.enable_dashboard if cfg else True
    enable_api_docs = cfg.enable_api_docs if cfg else False
    enable_mobile = (
        cfg.capabilities.mobile.enabled if cfg and cfg.capabilities.mobile.enabled else False
    )

    app = FastAPI(
        title="Octop API",
        lifespan=publications.lifespan,
        version="0.1.0",
        description=API_DESCRIPTION,
        openapi_url="/api/openapi.json" if enable_api_docs else None,
        openapi_tags=OPENAPI_TAGS,
    )
    configure_openapi(app)
    app.state.octop_server = server
    app.state.publications = publications
    app.include_router(a2a.public)
    app.mount("/a2a/{agent_id}/{key_id}", publications)
    app.state.active_theme = cfg.theme if cfg else DEFAULT_THEME
    # The octop_api agent tool calls this app in-process as the conversation's user.
    from octop.infra.agents.octop_api import bind_loopback_app

    bind_loopback_app(app)
    _install_exception_handlers(app)

    if cfg and cfg.cors_origins:
        from octop.api.deps import ACCESS_TOKEN_RESPONSE_HEADER

        app.add_middleware(
            CORSMiddleware,
            allow_origins=cfg.cors_origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
            expose_headers=[ACCESS_TOKEN_RESPONSE_HEADER],
        )

    from octop.api.middleware.bridge_proxy import install as install_bridge_proxy

    # Bridge proxy must sit inside JWT auth so ``request.state.octop_user`` is set
    # (Starlette runs the last-added middleware first).
    install_bridge_proxy(app, server)
    install_jwt_auth(app, server)
    install_setup_lockdown(app, server)

    from octop.api.bridge_peer import prepare_peer_dashboard_turn
    from octop.api.routers.browser.stream import run_browser_stream_session

    # First-run setup and a database swap start the runtime after this app exists.
    server.on_bridge_manager(
        lambda manager: manager.bind_asgi_app(
            app,
            peer_turn_runner=prepare_peer_dashboard_turn,
            peer_browser_runner=run_browser_stream_session,
        )
    )

    from octop.infra.setup.tls.challenge import challenge_store

    @app.get("/.well-known/acme-challenge/{token}", include_in_schema=False)
    async def acme_http01_challenge(token: str) -> PlainTextResponse:
        body = challenge_store.get(token)
        if body is None:
            raise HTTPException(status_code=404, detail="challenge not found")
        return PlainTextResponse(body)

    from octop.api.routers import (
        acp,
        admin,
        agent_files,
        agent_mcp,
        agent_tools,
        agents,
        app_config,
        auth,
        auth_device,
        auth_ldap,
        auth_mfa,
        auth_oauth,
        auth_oidc,
        auth_tencent,
        backup,
        branding,
        bridge,
        browser,
        channels,
        chat,
        cloud,
        codex_memory_review,
        computer_use,
        connectors,
        cron,
        desktop,
        envs,
        experts,
        file_checkpoints,
        health,
        i18n,
        internal_mcp,
        invites,
        knowledge_bases,
        managed,
        mbti,
        media_generation,
        memory,
        memory_mcp,
        memory_portable,
        memory_sharing,
        memory_storage,
        mobile,
        ollama_models,
        onnx_models,
        plugins,
        preferences,
        proactive_care,
        providers,
        search,
        settings,
        setup,
        skill_packages,
        skills,
        slash,
        subagents,
        tailscale,
        teams,
        terminal,
        text_assist,
        themes,
        update,
        uploads,
        usage,
        user_groups,
        user_roles,
        users,
        voice,
        workspace,
        workspace_files,
        workspace_git,
        workspaces,
    )
    from octop.api.routers.decision import router as decision_router
    from octop.api.routers.filesystem import router as filesystem_router
    from octop.api.routers.memory_defaults import router as memory_defaults_router
    from octop.api.routers.observability import router as observability_router
    from octop.api.routers.providers import admin_router as admin_providers_router
    from octop.api.routers.security import router as security_router
    from octop.api.routers.storage_backends import admin_router as admin_storage_router
    from octop.api.routers.storage_backends import user_router as storage_backends_user_router
    from octop.api.routers.tls import router as tls_router
    from octop.api.routers.voice import admin_router as admin_voice_router

    _mount_routers(
        app,
        [
            _RouterMount(setup.router, "/api", ["setup"]),
            _RouterMount(auth.router, "/api/auth", ["auth"]),
            _RouterMount(auth_mfa.router, "/api/auth", ["auth"]),
            _RouterMount(auth_device.router, "/api/auth", ["auth"]),
            _RouterMount(auth_oidc.router, "/api/auth", ["auth"]),
            _RouterMount(auth_oauth.router, "/api/auth", ["auth"]),
            _RouterMount(auth_ldap.router, "/api/auth", ["auth"]),
            _RouterMount(auth_tencent.router, "/api/auth", ["auth"]),
            _RouterMount(invites.public_router, "/api/auth/invite", ["auth"]),
            _RouterMount(preferences.router, "/api", ["auth"]),
            _RouterMount(i18n.router, "/api", ["i18n"]),
            _RouterMount(health.router, "/api/health", ["health"]),
            _RouterMount(invites.admin_router, "/api/users/invites", ["users"]),
            _RouterMount(user_roles.router, "/api/users/roles", ["users"]),
            _RouterMount(user_groups.router, "/api/user-groups", ["users"]),
            _RouterMount(users.router, "/api/users", ["users"]),
            _RouterMount(agents.router, "/api/agents", ["agents"]),
            _RouterMount(a2a.router, "/api/a2a", ["experts"]),
            _RouterMount(agent_tools.router, "/api", ["agents"]),
            _RouterMount(acp.router, "/api", ["agents"]),
            _RouterMount(agent_mcp.router, "/api", ["agent-mcp"]),
            _RouterMount(chat.router, "/api", ["chat"]),
            _RouterMount(slash.router, "/api", ["slash"]),
            _RouterMount(connectors.router, "/api", ["connectors"]),
            _RouterMount(bridge.router, "/api", ["bridge"]),
            _RouterMount(knowledge_bases.router, "/api", ["knowledge"]),
            _RouterMount(internal_mcp.router, "/api", ["internal-mcp"]),
            _RouterMount(channels.router, "/api", ["channels"]),
            _RouterMount(cloud.router, "/api/cloud", ["cloud"]),
            _RouterMount(cron.router, "/api", ["cron"]),
            _RouterMount(settings.router, "/api", ["settings"]),
            _RouterMount(decision_router, "/api", ["settings"]),
            _RouterMount(memory_defaults_router, "/api", ["settings"]),
            _RouterMount(envs.router, "/api", ["envs"]),
            _RouterMount(search.router, "/api", ["search"]),
            _RouterMount(providers.router, "/api/providers", ["providers"]),
            _RouterMount(voice.router, "/api/voice", ["voice"]),
            _RouterMount(admin.router, "/api/admin", ["admin"]),
            _RouterMount(app_config.router, "/api", ["admin"]),
            _RouterMount(branding.router, "/api", ["admin"]),
            _RouterMount(themes.router, "/api", ["admin"]),
            _RouterMount(backup.router, "/api/admin", ["admin"]),
            _RouterMount(admin_providers_router, "/api/admin/providers", ["admin"]),
            _RouterMount(admin_voice_router, "/api/admin/voice/providers", ["admin"]),
            _RouterMount(observability_router, "/api/admin/observability", ["observability"]),
            _RouterMount(
                media_generation.router,
                "/api/admin/media-generation",
                ["providers"],
            ),
            _RouterMount(tls_router, "/api/admin/tls", ["tls"]),
            _RouterMount(security_router, "/api/admin/security", ["security"]),
            _RouterMount(admin_storage_router, "/api/admin/storage-backends", ["admin"]),
            _RouterMount(
                storage_backends_user_router, "/api/storage-backends", ["storage-backends"]
            ),
            _RouterMount(filesystem_router, "/api/filesystem", ["filesystem"]),
            _RouterMount(mbti.router, "/api", ["mbti"]),
            _RouterMount(experts.router, "/api", ["experts"]),
            _RouterMount(teams.router, "/api", ["teams"]),
            _RouterMount(managed.router, "/api", ["agents"]),
            _RouterMount(text_assist.router, "/api", ["text-assist"]),
            _RouterMount(workspace.router, "/api", ["workspace"]),
            _RouterMount(workspaces.router, "/api", ["workspaces"]),
            _RouterMount(workspace_files.router, "/api", ["workspaces"]),
            _RouterMount(workspace_git.router, "/api", ["git"]),
            _RouterMount(file_checkpoints.router, "/api", ["git"]),
            _RouterMount(agent_files.router, "/api", ["agent_files"]),
            _RouterMount(memory.router, "/api", ["memory"]),
            _RouterMount(memory_sharing.router, "/api", ["memory"]),
            _RouterMount(codex_memory_review.router, "/api", ["memory"]),
            _RouterMount(memory_mcp.router, "/api", ["memory"]),
            _RouterMount(memory_portable.router, "/api", ["memory"]),
            _RouterMount(memory_storage.router, "/api", ["memory"]),
            _RouterMount(proactive_care.router, "/api", ["proactive-care"]),
            _RouterMount(usage.router, "/api", ["usage"]),
            _RouterMount(usage.admin_router, "/api/admin", ["admin"]),
            _RouterMount(skill_packages.router, "/api", ["skill-packages"]),
            _RouterMount(skills.router, "/api", ["skills"]),
            _RouterMount(subagents.router, "/api", ["subagents"]),
            _RouterMount(terminal.router, "/api", ["terminal"]),
            _RouterMount(uploads.router, "/api", ["chat"]),
            _RouterMount(update.router, "/api", ["update"]),
            _RouterMount(browser.router, "/api", ["browser"]),
            _RouterMount(desktop.router, "/api", ["desktop"]),
            _RouterMount(computer_use.router, "/api", ["computer-use"]),
            _RouterMount(ollama_models.router, "/api", ["ollama"]),
            _RouterMount(onnx_models.router, "/api", ["onnx"]),
            _RouterMount(plugins.router, "/api", ["plugins"]),
            _RouterMount(tailscale.router, "/api", ["tailscale"]),
        ],
    )

    if enable_mobile:
        _mount_routers(
            app,
            [
                _RouterMount(mobile.router, "/api", ["mobile"]),
            ],
        )

    # Before the dashboard catch-all so extension routes and static mounts win.
    from octop.infra.extensions import extension_hooks

    for _name, configure in extension_hooks("configure_app"):
        configure(app, server)

    # 记忆 MCP 服务在独立的 octop-memory 服务里；Octop 只提供管理代理与专家绑定。

    if enable_api_docs:

        @app.get("/api/docs", include_in_schema=False)
        async def api_docs() -> HTMLResponse:
            return get_scalar_api_reference(
                openapi_url=app.openapi_url,
                title="Octop API",
            )

    if enable_dashboard:
        builtin_dashboard_dir = Path(__file__).parent.parent / "dashboard"
        config_mtime_cache: list[int | None] = [None]

        @app.get("/{full_path:path}", include_in_schema=False)
        async def spa_fallback(request: Request, full_path: str) -> Response:
            if full_path.startswith(("api/", "ws/")):
                raise HTTPException(status_code=404, detail="Not Found")

            env_theme = active_theme_env_override()
            if env_theme is not None:
                active_theme = env_theme
            else:
                cluster_theme = getattr(server, "cluster_active_theme", None)
                if isinstance(cluster_theme, str) and cluster_theme:
                    active_theme = cluster_theme
                else:
                    try:
                        mtime = server.paths.config.stat().st_mtime_ns
                    except OSError:
                        mtime = None
                    if mtime != config_mtime_cache[0]:
                        config_mtime_cache[0] = mtime
                        request.app.state.active_theme = read_persisted_theme(
                            server.paths.config,
                            fallback=getattr(request.app.state, "active_theme", DEFAULT_THEME)
                            or DEFAULT_THEME,
                        )
                    active_theme = (
                        getattr(request.app.state, "active_theme", DEFAULT_THEME) or DEFAULT_THEME
                    )
            resolution = resolve_active_theme(
                active_theme,
                server.paths.themes_dir,
                builtin_dashboard_dir,
            )
            if not resolution.valid or resolution.dashboard_dir is None:
                if full_path == "sw.js" and active_theme != DEFAULT_THEME:
                    return Response(
                        SERVICE_WORKER_RESET_JS,
                        media_type="application/javascript",
                        headers={"Cache-Control": "no-store", "Service-Worker-Allowed": "/"},
                    )
                if (
                    active_theme == DEFAULT_THEME
                    and not (builtin_dashboard_dir / "index.html").is_file()
                ):
                    raise HTTPException(status_code=404, detail="Not Found")
                return HTMLResponse(
                    render_theme_error_html(
                        active_theme,
                        resolution.error or "Configured theme could not be loaded",
                        server.paths.config,
                    ),
                    status_code=503,
                    headers={"Cache-Control": "no-store"},
                )

            dashboard_dir = resolution.dashboard_dir
            if (
                full_path == "sw.js"
                and active_theme != DEFAULT_THEME
                and not (dashboard_dir / "sw.js").is_file()
            ):
                return Response(
                    SERVICE_WORKER_RESET_JS,
                    media_type="application/javascript",
                    headers={"Cache-Control": "no-store", "Service-Worker-Allowed": "/"},
                )
            index_file = dashboard_dir / "index.html"
            accept_encoding = request.headers.get("accept-encoding", "")
            # Sidecars are selected by negotiation. A direct ``.js.br`` URL
            # would execute compressed bytes as a script.
            if is_precompressed_sidecar(full_path):
                raise HTTPException(status_code=404, detail="Not Found")

            if full_path:
                raw_path = Path(full_path)
                # Reject absolute paths and parent-dir references before
                # joining, so user input never drives a path expression.
                if raw_path.is_absolute() or ".." in raw_path.parts:
                    return _dashboard_fallback(index_file, full_path, accept_encoding)
                candidate = (dashboard_dir / Path(*raw_path.parts)).resolve()
                try:
                    candidate.relative_to(dashboard_dir.resolve())
                except ValueError:
                    return _dashboard_fallback(index_file, full_path, accept_encoding)
                if candidate.is_file() and full_path != "index.html":
                    if (
                        active_theme == DEFAULT_THEME
                        and full_path in _LOGO_FILES
                        and request.query_params.get("builtin") != "1"
                    ):
                        asset = await asyncio.to_thread(
                            _branded_asset, _LOGO_FILES[full_path], server
                        )
                        if asset is not None:
                            return asset
                    return _dashboard_response(candidate, full_path, accept_encoding)
            if active_theme == DEFAULT_THEME and not is_dashboard_asset_path(full_path):
                branded = await asyncio.to_thread(_branded_dashboard, index_file, server)
                if branded is not None:
                    return branded
            return _dashboard_fallback(index_file, full_path, accept_encoding)

    return app
