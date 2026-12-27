"""Unit tests for ``/api/health/ready``, drain state, and DB pool pings."""

from __future__ import annotations

import threading
import time
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import psycopg
import pytest
from fastapi import FastAPI
from psycopg_pool import PoolTimeout

from octop.api.middleware import setup_lockdown
from octop.api.routers import health
from octop.infra.db.pool import PostgresPool, SqlitePool
from octop.infra.server import OctopServer


class _StubServer:
    def __init__(
        self,
        *,
        db: Any = None,
        database_bound: bool = True,
        draining: bool = False,
        started_at: int = 123,
        user_count: int = 1,
    ) -> None:
        self._started = True
        self._started_at = started_at
        self.database_bound = database_bound
        self.draining = draining
        self.services = SimpleNamespace(db=db, config=None) if db is not None else None
        self.user_manager = SimpleNamespace(count=lambda: user_count)
        self.config = None


def _make_app(server: Any) -> FastAPI:
    app = FastAPI()
    app.state.octop_server = server
    setup_lockdown.install(app, server)
    app.include_router(health.router, prefix="/api/health")
    return app


def _make_pg_pool(pool: Any) -> PostgresPool:
    pg = object.__new__(PostgresPool)
    pg._conninfo = "postgresql://user:secret@127.0.0.1:5432/octop"
    pg._ping_lock = threading.Lock()
    pg._pool = pool
    return pg


@pytest.mark.asyncio
async def test_ready_returns_200_when_bound_not_draining_and_db_answers() -> None:
    db = SimpleNamespace(ping=lambda timeout=2.0: True)
    app = _make_app(_StubServer(db=db, user_count=0))
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as client:
        r = await client.get("/api/health/ready")
    assert r.status_code == 200
    assert r.json() == {"ok": True, "status": "ready"}


@pytest.mark.asyncio
async def test_ready_returns_503_when_uninitialized_or_draining() -> None:
    db = SimpleNamespace(ping=lambda timeout=2.0: True)
    for stub in (
        _StubServer(db=None, database_bound=False),
        _StubServer(db=db, database_bound=False),
        _StubServer(db=db, database_bound=True, draining=True),
    ):
        app = _make_app(stub)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            r = await client.get("/api/health/ready")
            liveness = await client.get("/api/health")
        assert r.status_code == 503
        assert r.json() == {"ok": False, "status": "unready"}
        assert liveness.status_code == 200
        assert liveness.json()["ok"] is True


@pytest.mark.asyncio
async def test_ready_returns_generic_503_on_db_false_exception_or_timeout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(health, "_READY_TIMEOUT_S", 0.05)

    def _boom(timeout: float = 2.0) -> bool:
        raise RuntimeError("password=super-secret-dsn")

    def _slow(timeout: float = 2.0) -> bool:
        time.sleep(0.25)
        return True

    for db in (
        SimpleNamespace(ping=lambda timeout=2.0: False),
        SimpleNamespace(ping=_boom),
        SimpleNamespace(ping=_slow),
    ):
        app = _make_app(_StubServer(db=db))
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            r = await client.get("/api/health/ready")
        assert r.status_code == 503
        assert r.json() == {"ok": False, "status": "unready"}
        assert "super-secret-dsn" not in r.text


@pytest.mark.asyncio
async def test_server_stop_marks_draining(tmp_path: Path) -> None:
    server = OctopServer(home=tmp_path / "srv1")
    assert server.draining is False
    server.begin_drain()
    assert server.draining is True

    server2 = OctopServer(home=tmp_path / "srv2")
    await server2.stop()
    assert server2.draining is True


def test_sqlite_pool_ping_open_and_closed(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "test.db")
    assert pool.ping() is True
    pool.close()
    assert pool.ping() is False


def test_postgres_pool_ping_handles_pool_timeout_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    executed: list[str] = []

    class _Conn:
        @contextmanager
        def transaction(self) -> Any:
            yield self

        def execute(self, sql: str) -> None:
            executed.append(sql)

    class _WarmPool:
        @contextmanager
        def connection(self, timeout: float = 0.5) -> Any:
            del timeout
            yield _Conn()

    pg = _make_pg_pool(_WarmPool())
    assert pg.ping(timeout=1.0) is True
    assert "SELECT 1" in executed

    class _SaturatedPool:
        @contextmanager
        def connection(self, timeout: float = 0.5) -> Any:
            del timeout
            raise PoolTimeout("pool busy")
            yield  # pragma: no cover

    @contextmanager
    def _direct_ok(conninfo: str, connect_timeout: int = 2) -> Any:
        assert conninfo.startswith("postgresql://")
        assert connect_timeout == 1
        yield _Conn()

    monkeypatch.setattr(psycopg, "connect", _direct_ok)
    assert _make_pg_pool(_SaturatedPool()).ping(timeout=1.0) is True

    @contextmanager
    def _direct_fail(conninfo: str, connect_timeout: int = 2) -> Any:
        del conninfo, connect_timeout
        raise psycopg.OperationalError("connection refused")
        yield  # pragma: no cover

    monkeypatch.setattr(psycopg, "connect", _direct_fail)
    assert _make_pg_pool(_SaturatedPool()).ping(timeout=1.0) is False

    # Concurrent ping while a previous probe holds the guard returns False
    # without waiting on a stuck socket or spawning extra work.
    locked = _make_pg_pool(_WarmPool())
    assert locked._ping_lock.acquire(blocking=False)
    try:
        assert locked.ping(timeout=1.0) is False
    finally:
        locked._ping_lock.release()
