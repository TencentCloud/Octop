"""Ref-counted embedded OctopServer for reuse within one asyncio event loop."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from octop.infra.server import OctopServer

_lock = asyncio.Lock()
_server: OctopServer | None = None
_refs = 0


@asynccontextmanager
async def embedded_runtime() -> AsyncIterator[OctopServer]:
    """Boot OctopServer once per event loop; nested ``async with`` shares it."""
    global _server, _refs

    async with _lock:
        if _server is None:
            starting = OctopServer()
            # CLI commands must not take over channels or cron schedules owned
            # by a long-running ``octop run``. ``run_now`` still claims its one job.
            await starting.start(serve_background=False)
            _server = starting
        _refs += 1
        server = _server

    try:
        yield server
    finally:
        async with _lock:
            _refs -= 1
            if _refs == 0 and _server is not None:
                _server = None
                await server.stop()


@asynccontextmanager
async def embedded_chat_server() -> AsyncIterator[OctopServer]:
    """Alias for :func:`embedded_runtime` (one server per nested scope)."""
    async with embedded_runtime() as server:
        yield server
