"""Readiness must not stall the event loop or exhaust the DB worker pool."""

from __future__ import annotations

import asyncio
import threading
from types import SimpleNamespace

from octop.infra import server as server_module
from octop.infra.server import OctopServer


async def test_readiness_timeout_coalesces_checks_and_recovers(tmp_path, monkeypatch):
    srv = OctopServer(home=tmp_path)
    started = asyncio.Event()
    release = threading.Event()
    loop = asyncio.get_running_loop()
    calls = 0

    def blocked_check() -> bool:
        nonlocal calls
        calls += 1
        loop.call_soon_threadsafe(started.set)
        return release.wait(timeout=5)

    srv.services = SimpleNamespace(db=SimpleNamespace(check_ready=blocked_check))
    srv.app_runtime = SimpleNamespace()
    assert not await srv.is_ready()
    srv._started = True
    monkeypatch.setattr(server_module, "_READINESS_TIMEOUT_SECONDS", 0.05)
    first = asyncio.create_task(srv.is_ready())
    try:
        await asyncio.wait_for(started.wait(), timeout=2)
        assert not await first
        assert not any(await asyncio.gather(*(srv.is_ready() for _ in range(5))))
        assert calls == 1
    finally:
        release.set()
        await srv._readiness_check
    assert await srv.is_ready()
    assert calls == 2


async def test_stop_marks_draining_before_teardown(tmp_path, monkeypatch):
    srv = OctopServer(home=tmp_path)
    srv._started = True

    async def teardown():
        assert srv.draining
        assert not await srv.is_ready()

    monkeypatch.setattr(srv, "_teardown_runtime", teardown)
    await srv.stop()


async def test_readiness_discards_success_if_shutdown_begins_during_probe(tmp_path):
    srv = OctopServer(home=tmp_path)
    loop = asyncio.get_running_loop()
    started = asyncio.Event()
    release = threading.Event()

    def check() -> bool:
        loop.call_soon_threadsafe(started.set)
        return release.wait(timeout=5)

    srv.services = SimpleNamespace(db=SimpleNamespace(check_ready=check))
    srv.app_runtime = SimpleNamespace()
    srv._started = True
    probe = asyncio.create_task(srv.is_ready())
    try:
        await asyncio.wait_for(started.wait(), timeout=2)
        srv.draining = True
    finally:
        release.set()
    assert not await probe
