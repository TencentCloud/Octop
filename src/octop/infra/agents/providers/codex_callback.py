"""Loopback callback listener and pending-session registry for Sign in with ChatGPT.

Each authorization attempt binds a temporary HTTP server on ``127.0.0.1``
(preferring port ``1455``, falling back to an OS-assigned port) serving
``/auth/callback``. When Octop runs on a remote host where the browser's
loopback cannot reach the server, the same pending flow can also be completed
by submitting the redirected callback URL to the admin API.
"""

from __future__ import annotations

import asyncio
import contextlib
import html
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import parse_qs, urlsplit

from octop.infra.agents.providers.codex_oauth import (
    CALLBACK_HOST,
    CALLBACK_PATH,
    DEFAULT_CALLBACK_PORT,
    AuthorizationRequest,
    callback_uri,
)

logger = logging.getLogger(__name__)

PENDING_FLOW_TTL_S = 15 * 60
_MAX_REQUEST_BYTES = 16 * 1024

CallbackHandler = Callable[[dict[str, str]], Awaitable[tuple[bool, str, str | None]]]


def _redirect_response(location: str) -> bytes:
    return (
        "HTTP/1.1 302 Found\r\n"
        f"Location: {location}\r\n"
        "Cache-Control: no-store\r\n"
        "Content-Length: 0\r\n"
        "Connection: close\r\n\r\n"
    ).encode("ascii")


def _callback_html(*, ok: bool, detail: str) -> bytes:
    title = "Signed in with ChatGPT" if ok else "Sign-in did not complete"
    body = (
        "You can close this tab and return to Octop."
        if ok
        else html.escape(detail or "Return to Octop to see details and try again.")
    )
    doc = (
        "<!doctype html><html><head><meta charset='utf-8'>"
        f"<title>{title}</title>"
        "<style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;"
        "max-width:460px;margin:14vh auto;padding:0 20px;color:#111;line-height:1.5}"
        "h1{font-size:20px;margin-bottom:8px}p{color:#555}</style></head>"
        f"<body><h1>{title}</h1><p>{body}</p></body></html>"
    ).encode()
    header = (
        "HTTP/1.1 200 OK\r\n"
        "Content-Type: text/html; charset=utf-8\r\n"
        f"Content-Length: {len(doc)}\r\n"
        "Cache-Control: no-store\r\n"
        "Connection: close\r\n\r\n"
    ).encode("ascii")
    return header + doc


def _simple_response(status: str, body: str = "") -> bytes:
    raw = body.encode("utf-8")
    return (
        f"HTTP/1.1 {status}\r\n"
        "Content-Type: text/plain; charset=utf-8\r\n"
        f"Content-Length: {len(raw)}\r\n"
        "Connection: close\r\n\r\n"
    ).encode("ascii") + raw


class LoopbackCallbackServer:
    """Single-use HTTP listener on ``127.0.0.1`` for ``/auth/callback``."""

    def __init__(self, server: asyncio.AbstractServer, port: int) -> None:
        self._server = server
        self.port = port
        self.redirect_uri = callback_uri(port)
        self._closed = False

    @classmethod
    async def start(cls, on_callback: CallbackHandler) -> LoopbackCallbackServer:
        holder: list[LoopbackCallbackServer] = []

        async def _handle(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
            try:
                raw = await asyncio.wait_for(reader.read(_MAX_REQUEST_BYTES), timeout=10.0)
                first_line = raw.split(b"\r\n", 1)[0].decode("latin-1", errors="replace")
                parts = first_line.split(" ")
                if len(parts) < 2 or parts[0] != "GET":
                    writer.write(_simple_response("405 Method Not Allowed"))
                    await writer.drain()
                    return
                parsed = urlsplit(parts[1])
                if parsed.path != CALLBACK_PATH:
                    writer.write(_simple_response("404 Not Found"))
                    await writer.drain()
                    return
                params = {
                    k: v[0]
                    for k, v in parse_qs(parsed.query, keep_blank_values=True).items()
                    if v
                }
                ok, detail, redirect_url = await on_callback(params)
                if redirect_url:
                    writer.write(_redirect_response(redirect_url))
                    await writer.drain()
                    return
                writer.write(_callback_html(ok=ok, detail=detail))
                await writer.drain()
                if holder:
                    await holder[0].close()
            except Exception:
                logger.debug("Loopback OAuth callback handler error", exc_info=True)
                with contextlib.suppress(Exception):
                    writer.write(_simple_response("500 Internal Server Error"))
                    await writer.drain()
            finally:
                writer.close()
                with contextlib.suppress(Exception):
                    await writer.wait_closed()

        try:
            server = await asyncio.start_server(_handle, CALLBACK_HOST, DEFAULT_CALLBACK_PORT)
        except OSError:
            server = await asyncio.start_server(_handle, CALLBACK_HOST, 0)
        sock = server.sockets[0] if server.sockets else None
        if sock is None:
            server.close()
            raise OSError("Loopback OAuth server did not bind a socket")
        port = int(sock.getsockname()[1])
        instance = cls(server, port)
        holder.append(instance)
        return instance

    async def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._server.close()
        with contextlib.suppress(Exception):
            await self._server.wait_closed()


@dataclass
class PendingOAuthFlow:
    """In-memory state for an in-flight Sign in with ChatGPT attempt."""

    state_id: str
    user_id: int
    request: AuthorizationRequest
    server: LoopbackCallbackServer | None = None
    result: dict[str, Any] = field(default_factory=lambda: {"status": "pending"})
    retry_used: bool = False
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    created_at: float = field(default_factory=time.monotonic)
    timeout_task: asyncio.Task[None] | None = None

    @property
    def is_done(self) -> bool:
        return self.result.get("status") != "pending"

    async def close(self) -> None:
        if self.timeout_task is not None and not self.timeout_task.done():
            current = asyncio.current_task()
            if self.timeout_task is not current:
                self.timeout_task.cancel()
        if self.server is not None:
            await self.server.close()


class PendingOAuthRegistry:
    """Tracks active sign-in flows by ``state_id`` (in memory, never logged)."""

    def __init__(self) -> None:
        self._flows: dict[str, PendingOAuthFlow] = {}

    def get(self, state_id: str) -> PendingOAuthFlow | None:
        self._prune_expired()
        return self._flows.get(state_id)

    async def register(self, flow: PendingOAuthFlow) -> None:
        self._prune_expired()
        # Cancel any older still-pending flow for the same user so port 1455 is freed.
        for sid, existing in list(self._flows.items()):
            if existing.user_id == flow.user_id and not existing.is_done:
                await existing.close()
                self._flows.pop(sid, None)
        self._flows[flow.state_id] = flow

        async def _expire() -> None:
            await asyncio.sleep(PENDING_FLOW_TTL_S)
            async with flow.lock:
                if not flow.is_done:
                    flow.result = {
                        "status": "error",
                        "code": "timeout",
                        "error": "Sign-in timed out. Please try again.",
                    }
            await flow.close()

        flow.timeout_task = asyncio.create_task(_expire())

    def _prune_expired(self) -> None:
        now = time.monotonic()
        # Keep completed results for a short grace window so the UI poll sees them.
        for sid, flow in list(self._flows.items()):
            if now - flow.created_at > PENDING_FLOW_TTL_S + 300:
                self._flows.pop(sid, None)


_REGISTRY = PendingOAuthRegistry()


def get_pending_oauth_registry() -> PendingOAuthRegistry:
    return _REGISTRY
