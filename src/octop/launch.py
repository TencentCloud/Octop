"""Composition root — wire OctopServer, FastAPI, and uvicorn for ``octop run``."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import signal
import sys
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import suppress
from pathlib import Path
from typing import Any

from octop.infra.desktop import desktop_shell_enabled, shell_shutdown_stdin_enabled
from octop.infra.server import OctopServer
from octop.infra.utils.accept_errors import coalesce_accept_errors

logger = logging.getLogger(__name__)

# uvicorn's default ping_timeout is 20s. A busy peer — demo.octop.chat runs
# dozens of agents on one event loop — often reads the pong later than that
# and then closes the socket with 1011 "keepalive ping timeout". The dialer
# redials at once, so cloud collab looks like it is flapping. Keep sending
# pings; do not drop the connection on a late pong. BridgeSession's
# application heartbeat still detects a half-open link.
_WS_PING_INTERVAL = 20.0
_WS_PING_TIMEOUT: float | None = None

# Must be strictly below launchd's default 20s ExitTimeOut so in-process
# `launchctl kickstart -k` restarts still unwind `await srv.stop()` cleanly
# even while chat SSE streams remain connected (#3300).
_UVICORN_GRACEFUL_SHUTDOWN_TIMEOUT = 10


def _ensure_linux_bubblewrap() -> None:
    """Best-effort startup provisioning; never fail the ``octop run`` process."""
    try:
        from octop.infra.utils.bwrap import ensure_bubblewrap

        result = ensure_bubblewrap()
    except Exception:
        logger.warning("background bubblewrap provisioning failed", exc_info=True)
        return
    status = result.get("status")
    detail = result.get("detail")
    if status == "degraded":
        logger.warning("background bubblewrap provisioning degraded: %s", detail or "unknown")
    else:
        logger.info("background bubblewrap provisioning status=%s", status)


def _schedule_linux_bubblewrap_ensure() -> asyncio.Task[None] | None:
    """Run bubblewrap provisioning once in the background on Linux."""
    if not sys.platform.startswith("linux"):
        return None
    return asyncio.create_task(
        asyncio.to_thread(_ensure_linux_bubblewrap),
        name="ensure-linux-bubblewrap",
    )


async def _cancel_background_task(task: asyncio.Task[None] | None) -> None:
    """Drop a startup background task on shutdown; never raise."""
    if task is None or task.done():
        return
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task


async def _serve(server: Any) -> None:
    await server.serve()


def _build_uvicorn_server(
    uvicorn_mod: Any,
    config: Any,
    on_signal: Callable[[], None] | None = None,
) -> Any:
    """Return a ``uvicorn.Server`` that exits cleanly without re-raising SIGTERM."""
    base = uvicorn_mod.Server
    if not hasattr(base, "capture_signals"):
        return base(config)

    import uvicorn.server as uvicorn_server_mod

    handled_signals = getattr(
        uvicorn_server_mod, "HANDLED_SIGNALS", (signal.SIGINT, signal.SIGTERM)
    )

    class _CleanExitServer(base):  # type: ignore[misc, valid-type]
        @contextlib.contextmanager
        def capture_signals(self) -> Iterator[None]:
            # Signals can only be listened to from the main thread.
            if threading.current_thread() is not threading.main_thread():
                yield
                return
            original_handlers = {
                sig: signal.signal(sig, self.handle_exit) for sig in handled_signals
            }
            try:
                yield
            finally:
                for sig, handler in original_handlers.items():
                    signal.signal(sig, handler)
            # Do not re-raise captured signals: launch.py still needs to run
            # ``srv.stop()`` and return exit code 0 to the desktop shell.

        def handle_exit(self, sig: int, frame: Any) -> None:
            super().handle_exit(sig, frame)
            if on_signal is not None:
                on_signal()

    return _CleanExitServer(config)


def _sample_desktop_threads() -> None:
    """Capture Python locations only. Never include paths, source, arguments or locals."""
    allowed = sys.stdlib_module_names | {
        "octop",
        "octop_harness",
        "uvicorn",
        "fastapi",
        "anyio",
        "langchain_openai",
        "langchain_anthropic",
        "openai",
        "anthropic",
    }
    stacks = []
    for ident, frame in sys._current_frames().items():  # noqa: SLF001
        if ident == threading.get_ident():
            continue
        locations = []
        for _ in range(16):
            module = frame.f_globals.get("__name__", "")
            if isinstance(module, str) and module.partition(".")[0] in allowed:
                locations.append(f"{module}.{frame.f_code.co_name}:{frame.f_lineno}")
            else:
                locations.append("<external>")
            if frame.f_back is None:
                break
            frame = frame.f_back
        name = "main" if ident == threading.main_thread().ident else str(ident)
        stacks.append(f"{name}={' <- '.join(locations)}")
    logger.warning(
        "Desktop stall pid=%d monotonic=%.3f threads=%s",
        os.getpid(),
        time.monotonic(),
        " | ".join(stacks),
    )


def _start_stdin_shutdown_watcher(
    loop: asyncio.AbstractEventLoop,
    on_eof: Callable[[], None],
) -> threading.Event | None:
    """Request graceful shutdown when the parent shell closes stdin (EOF)."""
    if not shell_shutdown_stdin_enabled():
        return None
    stdin = sys.stdin
    if stdin is None or getattr(stdin, "closed", False):
        return None
    buf = getattr(stdin, "buffer", None)
    if buf is None:
        return None

    stop_event = threading.Event()
    diagnostics = sys.platform == "win32" and desktop_shell_enabled()

    def _dispatch_eof() -> None:
        on_eof()
        if diagnostics:
            logger.info("Desktop shutdown pid=%d dispatched=%.3f", os.getpid(), time.monotonic())

    def _watch() -> None:
        while not stop_event.is_set():
            try:
                chunk = buf.read(1)
            except (OSError, ValueError):
                break
            if chunk == b"":
                break
            # Electron writes one '?' per sample. Stay independent of asyncio
            # and keep watching for EOF even if collecting a sample fails.
            if diagnostics and chunk == b"?" and not stop_event.is_set():
                with suppress(Exception):
                    _sample_desktop_threads()
        if not stop_event.is_set():
            received = time.monotonic()
            with suppress(RuntimeError):
                loop.call_soon_threadsafe(_dispatch_eof)
            if diagnostics:
                logger.info("Desktop shutdown pid=%d stdin_closed=%.3f", os.getpid(), received)

    threading.Thread(target=_watch, name="octop-stdin-shutdown", daemon=True).start()
    return stop_event


async def run_foreground(
    *,
    host: str | None,
    port: int | None,
    reload: bool,
    workers: int,
    log_level: str | None,
    ssl_certfile: str | None,
    ssl_keyfile: str | None,
) -> None:
    """Boot the domain server, serve the HTTP API, then shut down cleanly."""
    import uvicorn

    from octop.api.app import build_app
    from octop.infra.bridge.transport import BRIDGE_WS_MAX_BYTES
    from octop.infra.setup.tls.http_companion import build_http_companion_app
    from octop.infra.setup.tls.listeners import build_listen_plan
    from octop.infra.setup.tls.store import resolve_tls_paths

    srv = OctopServer()
    await srv.start()
    bwrap_task = _schedule_linux_bubblewrap_ensure()
    # Greenfield deferral leaves services unset until /setup/database binds.
    cfg = srv.services.config if srv.services is not None else srv.config
    assert cfg is not None
    bind_host = host or cfg.bind_host
    bind_port = port or cfg.port
    if desktop_shell_enabled():
        # Desktop-hosted sidecar always serves one loopback HTTP listener; it
        # must ignore any persisted TLS / dual-port configuration.
        ssl_certfile = None
        ssl_keyfile = None
    elif ssl_certfile is None and ssl_keyfile is None:
        ssl_certfile, ssl_keyfile = resolve_tls_paths(srv.paths.root, cfg.tls)

    plan = build_listen_plan(
        cfg,
        bind_host=bind_host,
        bind_port=bind_port,
        ssl_certfile=ssl_certfile,
        ssl_keyfile=ssl_keyfile,
    )
    level = (log_level or cfg.log_level).lower()
    worker_count = 1 if plan.dual_listeners or reload else workers
    if plan.dual_listeners and (reload or workers > 1):
        logger.warning(
            "TLS dual-port mode forces workers=1 and disables reload",
        )
        reload = False

    app = build_app(srv)
    servers: list[Any] = []

    def _request_exit() -> None:
        # Uvicorn drains connections before returning control to srv.stop().
        srv.draining = True
        for server in servers:
            server.should_exit = True

    if plan.dual_listeners:
        assert plan.https_port is not None
        assert plan.http_port is not None
        https_config = uvicorn.Config(
            app,
            host=plan.bind_host,
            port=plan.https_port,
            log_level=level,
            workers=worker_count,
            reload=False,
            ssl_certfile=plan.ssl_certfile,
            ssl_keyfile=plan.ssl_keyfile,
            ws_max_size=BRIDGE_WS_MAX_BYTES,
            ws_ping_interval=_WS_PING_INTERVAL,
            ws_ping_timeout=_WS_PING_TIMEOUT,
            timeout_graceful_shutdown=_UVICORN_GRACEFUL_SHUTDOWN_TIMEOUT,
        )
        companion = build_http_companion_app(https_port=plan.https_port)
        http_config = uvicorn.Config(
            companion,
            host=plan.bind_host,
            port=plan.http_port,
            log_level=level,
            workers=1,
            reload=False,
            timeout_graceful_shutdown=_UVICORN_GRACEFUL_SHUTDOWN_TIMEOUT,
        )
        servers.append(_build_uvicorn_server(uvicorn, https_config, on_signal=_request_exit))
        servers.append(_build_uvicorn_server(uvicorn, http_config, on_signal=_request_exit))
        logger.info(
            "Listening on https://%s:%s and http://%s:%s (ACME + redirect)",
            plan.bind_host,
            plan.https_port,
            plan.bind_host,
            plan.http_port,
        )
    else:
        single_config = uvicorn.Config(
            app,
            host=plan.bind_host,
            port=plan.http_port or bind_port,
            log_level=level,
            workers=worker_count,
            reload=reload,
            ssl_certfile=plan.ssl_certfile,
            ssl_keyfile=plan.ssl_keyfile,
            ws_max_size=BRIDGE_WS_MAX_BYTES,
            ws_ping_interval=_WS_PING_INTERVAL,
            ws_ping_timeout=_WS_PING_TIMEOUT,
            timeout_graceful_shutdown=_UVICORN_GRACEFUL_SHUTDOWN_TIMEOUT,
        )
        servers.append(_build_uvicorn_server(uvicorn, single_config, on_signal=_request_exit))

    from octop.infra.agents.memory.slim_control import MemorySlimControl

    memory_control = MemorySlimControl(srv)
    with coalesce_accept_errors(asyncio.get_running_loop()):
        stdin_stop = _start_stdin_shutdown_watcher(asyncio.get_running_loop(), _request_exit)
        try:
            await memory_control.start()
            await asyncio.gather(*(_serve(s) for s in servers))
        finally:
            if stdin_stop is not None:
                stdin_stop.set()
            await memory_control.close()
            await _cancel_background_task(bwrap_task)
            await srv.stop()


def run_foreground_blocking(**kwargs: Any) -> None:
    """Sync entry for Click commands and tests."""
    asyncio.run(run_foreground(**kwargs))


async def serve_a2a(
    server: OctopServer,
    *,
    expert_id: str,
    owner_id: int,
    port: int,
    base_url: str,
    token: str,
    grpc_port: int | None = None,
    dashboard_port: int | None = None,
    push_urls: tuple[str, ...] = (),
    publish_skills: tuple[str, ...] = (),
    signing_key: bytes | None = None,
    tls_cert: Path | None = None,
    tls_key: Path | None = None,
) -> None:
    """Serve one owned expert in a separate loopback-only ASGI application."""
    import uvicorn

    from octop.api.a2a import build_a2a_app
    from octop.infra.a2a.executor import PUBLISHABLE_KINDS, ExpertExecutor

    if dashboard_port is not None and dashboard_port in {port, grpc_port}:
        raise ValueError("Dashboard requires a separate port")
    assert server.services is not None
    row = await asyncio.to_thread(server.services.agent_repo.get, expert_id)
    owner = await asyncio.to_thread(server.services.user_repo.get, owner_id)
    if (
        not row
        or row.kind not in PUBLISHABLE_KINDS
        or not row.enabled
        or row.user_id != owner_id
        or not owner
        or owner.disabled
    ):
        raise ValueError("expert")
    grpc_tls = None
    if grpc_port and tls_cert and tls_key:
        grpc_tls = (
            await asyncio.to_thread(tls_key.read_bytes),
            await asyncio.to_thread(tls_cert.read_bytes),
        )
    executor = ExpertExecutor(server, expert_id, owner_id, kind=row.kind)
    await executor.publish_skills(publish_skills)
    app = build_a2a_app(
        executor,
        name=row.name,
        description=row.description or "",
        base_url=base_url,
        token=token,
        grpc_port=grpc_port,
        push_urls=push_urls,
        signing_key=signing_key,
        grpc_tls=grpc_tls,
    )
    config = uvicorn.Config(
        app,
        host="127.0.0.1",
        port=port,
        access_log=False,
        ssl_certfile=tls_cert,
        ssl_keyfile=tls_key,
        timeout_graceful_shutdown=_UVICORN_GRACEFUL_SHUTDOWN_TIMEOUT,
    )
    if dashboard_port is None:
        await _serve(_build_uvicorn_server(uvicorn, config))
        return

    # Only this runtime owns the waiting ACP session and team member futures.
    # Keep the regular JWT-protected dashboard off the A2A origin.
    from octop.api.app import build_app

    dashboard = uvicorn.Config(
        build_app(server),
        host="127.0.0.1",
        port=dashboard_port,
        access_log=False,
        timeout_graceful_shutdown=_UVICORN_GRACEFUL_SHUTDOWN_TIMEOUT,
    )

    def stop_both() -> None:
        for listener in listeners:
            listener.should_exit = True

    listeners = [
        _build_uvicorn_server(uvicorn, cfg, on_signal=stop_both) for cfg in (config, dashboard)
    ]

    async def run(listener: Any) -> None:
        try:
            await _serve(listener)
        finally:
            stop_both()

    await asyncio.gather(*(run(listener) for listener in listeners))


async def receive_a2a_notifications(
    *,
    port: int,
    token: str,
    notification_token: str | None,
    task_ids: frozenset[str],
    emit: Callable[[str], None],
) -> None:
    """Expose a dedicated client webhook on loopback behind an HTTPS proxy."""
    import uvicorn

    from octop.api.a2a import build_webhook_app

    app = build_webhook_app(token, task_ids, emit, notification_token)
    config = uvicorn.Config(app, host="127.0.0.1", port=port, access_log=False)
    await _serve(_build_uvicorn_server(uvicorn, config))
