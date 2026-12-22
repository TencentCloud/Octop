"""PR 2 round-3 regressions: ephemeral lease, shutdown wait, runtime mount."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from threading import Event
from types import SimpleNamespace

import pytest

from octop.config import OctopConfig
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.thread_messages import ThreadMessageInput
from octop.infra.db.services import build_shared_services
from octop.infra.search.contracts import SearchScopeFilter
from octop.infra.search.worker import SearchIndexWorker
from octop.infra.server import _project_search_legacy
from octop.infra.utils.paths import PathLayout


def _msg(text: str) -> ThreadMessageInput:
    return ThreadMessageInput(
        text, "human", json.dumps({"type": "human", "data": {"content": text}}), 1
    )


def _bundle(tmp_path: Path):
    paths = PathLayout(tmp_path / "home")
    paths.ensure_root()
    db = SqlitePool(paths.db)
    run_migrations(db)
    services = build_shared_services(db=db, paths=paths, config=OctopConfig())
    user_id = services.user_repo.create(username="owner", password_hash="h", role="user")
    services.agent_repo.create(agent_id="agt", user_id=user_id, name="Agent")
    services.thread_repo.insert(
        thread_id="t",
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key="t",
        title="sample",
        last_active=5,
    )
    services.thread_message_repo.append_if_ready("t", [_msg("firstword")])
    scope = SearchScopeFilter(user_id, user_id, None, False, frozenset(["agt"]))
    return db, services, scope, paths


def _lease_owner(services) -> str | None:
    with services.db.connect() as conn:
        row = conn.execute(
            "SELECT owner, token FROM search_worker_lease WHERE lease_name = 'search_index_worker'"
        ).fetchone()
    if row is None or row["token"] is None:
        return None
    return str(row["owner"]) if row["owner"] is not None else None


def test_foreground_warmup_releases_ephemeral_lease(tmp_path: Path) -> None:
    db, services, scope, _paths = _bundle(tmp_path)
    reader = SearchIndexWorker(services, serve_background=False, instance_id="reader")
    reader.warmup(scope=scope)
    assert reader.store is not None
    assert _lease_owner(services) is None
    reader.close_store()
    db.close()


@pytest.mark.asyncio
async def test_background_backfills_while_foreground_reader_is_live(tmp_path: Path) -> None:
    db, services, scope, paths = _bundle(tmp_path)
    reader_db = SqlitePool(paths.db)
    reader_services = build_shared_services(db=reader_db, paths=paths, config=OctopConfig())
    reader = SearchIndexWorker(reader_services, serve_background=False, instance_id="reader")
    await reader.start()
    reader.warmup(scope=scope)
    writer = SearchIndexWorker(services, serve_background=True, instance_id="writer")
    await writer.start()
    try:
        state = "backfilling"
        for _ in range(30):
            await asyncio.sleep(0.1)
            state = writer.status(scope=scope).state
            if state == "complete":
                break
        assert state == "complete"
        assert _lease_owner(services) == "writer"
    finally:
        await writer.shutdown()
        await reader.shutdown()
        reader_db.close()
        db.close()


@pytest.mark.asyncio
async def test_shutdown_waits_for_legacy_projection_write(tmp_path: Path) -> None:
    db, services, scope, _paths = _bundle(tmp_path)
    services.thread_message_repo.mark_projection("t", "pending")
    entered = Event()
    release = Event()
    exited = Event()
    real = services.thread_message_repo.replace_all

    def _slow(*args: object, **kwargs: object) -> object:
        entered.set()
        try:
            if release.wait(timeout=4):
                return real(*args, **kwargs)
            return 0
        finally:
            exited.set()

    services.thread_message_repo.replace_all = _slow  # type: ignore[method-assign]

    class Harness:
        async def aget_history(self, thread_id: str, limit: int) -> list[dict[str, str]]:
            return [{"role": "user", "content": "oldcheckpoint"}]

    registry = SimpleNamespace(get_agent=lambda _aid: Harness())
    worker = SearchIndexWorker(
        services,
        serve_background=True,
        instance_id="writer",
        project_legacy=lambda agent_id, thread_id: _project_search_legacy(
            registry, worker, agent_id, thread_id
        ),
    )
    worker.warmup(scope=scope)
    await worker.start()
    try:
        assert await asyncio.to_thread(entered.wait, 4)
        stop = asyncio.create_task(worker.shutdown())
        await asyncio.sleep(0.25)
        assert stop.done() is False
        assert exited.is_set() is False
        release.set()
        await asyncio.wait_for(stop, 5)
        assert exited.is_set() is True
    finally:
        release.set()
        if not worker._stop.is_set():
            await worker.shutdown()
        db.close()
