"""Execute or decode Bridge HTTP tunnel frames against the local ASGI app."""

from __future__ import annotations

import asyncio
import base64
import logging
from collections.abc import AsyncIterator
from contextlib import suppress
from typing import Any
from urllib.parse import unquote, urlencode

import httpx

from octop.infra.bridge.tunnel_policy import is_tunnel_path_allowed
from octop.infra.errors import ErrorCode, OctopError

logger = logging.getLogger(__name__)

# Hop-by-hop / sensitive headers we never forward into the local ASGI call
# from a remote tunnel initiator (auth is injected as the connection owner).
_DROP_REQUEST_HEADERS = frozenset(
    {
        "host",
        "content-length",
        "connection",
        "transfer-encoding",
        "authorization",
        "cookie",
    }
)
_DROP_RESPONSE_HEADERS = frozenset(
    {
        "content-length",
        "transfer-encoding",
        "connection",
        "content-encoding",
    }
)


def decode_body_b64(payload: dict[str, Any]) -> bytes:
    raw = payload.get("body_b64")
    if not raw:
        return b""
    return base64.b64decode(str(raw))


def encode_tunnel_response(
    *,
    status: int,
    headers: dict[str, str],
    body: bytes,
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "status": status,
        "headers": headers,
        "done": True,
    }
    if body:
        out["body_b64"] = base64.b64encode(body).decode("ascii")
    return out


async def execute_local_http(
    *,
    app: Any,
    method: str,
    path: str,
    query: str = "",
    headers: dict[str, str] | None = None,
    body: bytes = b"",
    access_token: str,
    stream: bool = False,
) -> dict[str, Any]:
    """Run ``method path`` against the local FastAPI app as ``access_token``.

    With ``stream``, an SSE response is returned as soon as it starts, with its
    body under ``chunks``. Other responses are returned whole either way.
    """
    if not is_tunnel_path_allowed(method, path):
        raise OctopError(
            ErrorCode.BRIDGE_REMOTE_UNSUPPORTED,
            "This action is not available through the remote bridge. Manage it on the peer Octop.",
        )
    clean_headers = {
        k: v
        for k, v in (headers or {}).items()
        if k.lower() not in _DROP_REQUEST_HEADERS and v is not None
    }
    clean_headers["authorization"] = f"Bearer {access_token}"
    url = path if path.startswith("/") else f"/{path}"
    if query:
        url = f"{url}?{query}" if "?" not in url else f"{url}&{query}"

    if stream:
        return await _stream_local_http(app, method.upper(), url, clean_headers, body)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://bridge.local",
        timeout=120.0,
    ) as client:
        resp = await client.request(
            method.upper(),
            url,
            headers=clean_headers,
            content=body or None,
        )
    out_headers = {k: v for k, v in resp.headers.items() if k.lower() not in _DROP_RESPONSE_HEADERS}
    return encode_tunnel_response(status=resp.status_code, headers=out_headers, body=resp.content)


async def _stream_local_http(
    app: Any, method: str, url: str, headers: dict[str, str], body: bytes
) -> dict[str, Any]:
    """Call the ASGI app directly: ``httpx.ASGITransport`` buffers whole responses."""
    path, _, query = url.partition("?")
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": unquote(path),
        "raw_path": path.encode("ascii", "ignore"),
        "query_string": query.encode("ascii", "ignore"),
        "root_path": "",
        "headers": [
            (b"host", b"bridge.local"),
            (b"content-length", str(len(body)).encode()),
            *((k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in headers.items()),
        ],
        "client": ("bridge.local", 0),
        "server": ("bridge.local", 80),
        "state": {},
    }
    # Bounded so a slow link slows the producer down instead of filling memory.
    messages: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue(maxsize=64)
    left = asyncio.Event()
    unread = True

    async def receive() -> dict[str, Any]:
        nonlocal unread
        if unread:
            unread = False
            return {"type": "http.request", "body": body, "more_body": False}
        await left.wait()
        return {"type": "http.disconnect"}

    async def send(message: dict[str, Any]) -> None:
        if left.is_set():
            # Yield so a producer looping on dropped pieces cannot starve the
            # disconnect listener that is about to cancel it.
            await asyncio.sleep(0)
            return
        # Race the put against `left`: a plain `await put` on a full queue
        # stays blocked after the consumer leaves, leaking this task.
        put = asyncio.ensure_future(messages.put(message))
        gone = asyncio.ensure_future(left.wait())
        try:
            done, _pending = await asyncio.wait({put, gone}, return_when=asyncio.FIRST_COMPLETED)
            if put not in done:
                put.cancel()
                with suppress(asyncio.CancelledError):
                    await put
        finally:
            if not put.done():
                put.cancel()
            gone.cancel()
            with suppress(asyncio.CancelledError):
                await gone

    async def run() -> None:
        try:
            await app(scope, receive, send)
        finally:
            if not left.is_set():
                await messages.put(None)

    task = asyncio.create_task(run(), name="bridge-tunnel-stream")

    async def leave() -> None:
        # Same as a browser closing the connection: the route decides what that
        # means, so it gets a disconnect rather than being cancelled outright.
        left.set()
        while not messages.empty():
            messages.get_nowait()
        with suppress(Exception, asyncio.CancelledError):
            await task

    async def chunks() -> AsyncIterator[bytes]:
        try:
            while (message := await messages.get()) is not None:
                if message["type"] == "http.response.body" and message.get("body"):
                    yield message["body"]
            await task
        finally:
            await leave()

    try:
        start = await messages.get()
    except asyncio.CancelledError:
        # The link went down before the route answered. Drain and reap the
        # app task instead of leaving it blocked on a full queue.
        left.set()
        while not messages.empty():
            messages.get_nowait()
        with suppress(Exception, asyncio.CancelledError):
            await task
        raise
    if start is None:
        await task
        raise RuntimeError("local app sent no response")
    out_headers = {
        k.decode("latin-1").lower(): v.decode("latin-1")
        for k, v in start.get("headers") or []
        if k.decode("latin-1").lower() not in _DROP_RESPONSE_HEADERS
    }
    status = int(start["status"])
    if "text/event-stream" in out_headers.get("content-type", ""):
        return {"status": status, "headers": out_headers, "chunks": chunks()}
    whole = b"".join([piece async for piece in chunks()])
    return encode_tunnel_response(status=status, headers=out_headers, body=whole)


def rewrite_agent_path(path: str, *, remote_agent_id: str, bridge_agent_id: str) -> str:
    """Replace a bridge agent id segment with the remote agent id (or reverse)."""
    return path.replace(bridge_agent_id, remote_agent_id)


def build_query_string(params: list[tuple[str, str]]) -> str:
    return urlencode(params)
