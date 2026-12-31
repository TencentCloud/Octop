"""PR 2 round-4: history backfill still advances while chat keeps writing."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path

import pytest
from tests.support.postgresql import requires_postgresql

from octop.config import OctopConfig
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import PostgresPool, SqlitePool
from octop.infra.db.repos.thread_messages import ThreadMessageInput
from octop.infra.db.services import SharedServices, build_shared_services
from octop.infra.search.contracts import SearchScopeFilter
from octop.infra.search.worker import (
    _HISTORY_MAX_DEFER_TICKS,
    BACKFILL_BATCH_SIZE,
    BACKFILL_YIELD_SECONDS,
    SearchIndexWorker,
)
from octop.infra.utils.paths import PathLayout


def _msg(text: str) -> ThreadMessageInput:
    return ThreadMessageInput(
        text, "human", json.dumps({"type": "human", "data": {"content": text}}), 1
    )


def _scope(user_id: int) -> SearchScopeFilter:
    return SearchScopeFilter(user_id, user_id, None, False, frozenset(["agt"]))


def _sqlite_bundle(tmp_path: Path):
    paths = PathLayout(tmp_path / "home")
    paths.ensure_root()
    db = SqlitePool(paths.db)
    run_migrations(db)
    services = build_shared_services(db=db, paths=paths, config=OctopConfig())
    user_id = services.user_repo.create(username="owner", password_hash="h", role="user")
    services.agent_repo.create(agent_id="agt", user_id=user_id, name="Agent")
    return db, services, user_id


def _pg_bundle(tmp_path: Path):
    url = os.environ["OCTOP_TEST_DATABASE_URL"]
    db = PostgresPool(url, max_size=4)
    with db.transaction() as conn:
        conn.execute("DROP SCHEMA public CASCADE")
        conn.execute("CREATE SCHEMA public")
    run_migrations(db)
    paths = PathLayout(tmp_path / "pg-home")
    paths.ensure_root()
    services = build_shared_services(db=db, paths=paths, config=OctopConfig())
    user_id = services.user_repo.create(username="owner", password_hash="h", role="user")
    services.agent_repo.create(agent_id="agt", user_id=user_id, name="Agent")
    return db, services, user_id


def _insert_ready(
    services: SharedServices, user_id: int, thread_id: str, *, last_active: int
) -> None:
    services.thread_repo.insert(
        thread_id=thread_id,
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key=thread_id,
        title=thread_id,
        last_active=last_active,
    )
    assert services.thread_message_repo.append_if_ready(thread_id, [_msg(f"{thread_id} body")]) == 1


def _old_ready(services: SharedServices) -> int:
    with services.db.connect() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS n FROM search_thread_state "
            "WHERE thread_id LIKE 'old%' AND status = 'ready'"
        ).fetchone()
    return int(row["n"])


def _seed_history(services: SharedServices, user_id: int, count: int) -> None:
    _insert_ready(services, user_id, "chat", last_active=1)
    for index in range(count):
        _insert_ready(services, user_id, f"old{index}", last_active=100 + index)


async def _busy_ticks(worker: SearchIndexWorker, services: SharedServices, rounds: int) -> None:
    for index in range(rounds):
        assert services.thread_message_repo.append_if_ready("chat", [_msg(f"turn{index}")]) == 1
        await worker._tick()
        assert services.search_outbox_repo.fetch_outbox_batch() == []


def test_continuous_writes_still_backfill_ready_history(tmp_path: Path) -> None:
    db, services, user_id = _sqlite_bundle(tmp_path)
    _seed_history(services, user_id, 60)
    worker = SearchIndexWorker(services, serve_background=True, instance_id="busy")
    worker.warmup(scope=_scope(user_id))
    assert worker._hold_lease() is True
    try:
        asyncio.run(_busy_ticks(worker, services, 20))
        assert _old_ready(services) == 60
        assert worker.status(scope=_scope(user_id)).state == "complete"
    finally:
        worker._release_lease()
        worker.close_store()
        db.close()


@requires_postgresql
@pytest.mark.postgresql
def test_postgres_continuous_writes_still_backfill_ready_history(tmp_path: Path) -> None:
    db, services, user_id = _pg_bundle(tmp_path)
    _seed_history(services, user_id, 60)
    worker = SearchIndexWorker(services, serve_background=True, instance_id="busy-pg")
    worker.warmup(scope=_scope(user_id))
    assert worker._hold_lease() is True
    try:
        asyncio.run(_busy_ticks(worker, services, 20))
        assert _old_ready(services) == 60
        assert worker.status(scope=_scope(user_id)).state == "complete"
    finally:
        worker._release_lease()
        worker.close_store()
        db.close()


def test_outbox_backlog_still_advances_history_within_bound(tmp_path: Path) -> None:
    db, services, user_id = _sqlite_bundle(tmp_path)
    _seed_history(services, user_id, 8)
    worker = SearchIndexWorker(services, serve_background=True, instance_id="backlog")
    worker.warmup(scope=_scope(user_id))
    assert worker._hold_lease() is True
    try:
        burst = 0

        def _fill_backlog() -> None:
            nonlocal burst
            while len(
                services.search_outbox_repo.fetch_outbox_batch(limit=BACKFILL_BATCH_SIZE + 1)
            ) <= (BACKFILL_BATCH_SIZE):
                assert (
                    services.thread_message_repo.append_if_ready("chat", [_msg(f"burst{burst}")])
                    == 1
                )
                burst += 1

        _fill_backlog()

        async def _run() -> None:
            for _index in range(_HISTORY_MAX_DEFER_TICKS + 1):
                _fill_backlog()
                await worker._tick()
                assert services.search_outbox_repo.fetch_outbox_batch(limit=1)

        asyncio.run(_run())
        assert _old_ready(services) > 0
    finally:
        worker._release_lease()
        worker.close_store()
        db.close()


def test_idle_tick_exits_without_backfill_yield(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db, services, user_id = _sqlite_bundle(tmp_path)
    _insert_ready(services, user_id, "chat", last_active=1)
    worker = SearchIndexWorker(services, serve_background=True, instance_id="idle")
    worker.warmup(scope=_scope(user_id))
    assert worker._hold_lease() is True
    slept: list[float] = []
    real_sleep = asyncio.sleep

    async def _track_sleep(delay: float, *args: object, **kwargs: object) -> None:
        slept.append(delay)
        await real_sleep(0)

    monkeypatch.setattr(asyncio, "sleep", _track_sleep)
    try:

        async def _drain() -> None:
            for _ in range(4):
                await worker._tick()

        asyncio.run(_drain())
        assert services.search_outbox_repo.fetch_outbox_batch() == []
        assert worker.status(scope=_scope(user_id)).ready_threads >= 1
        slept.clear()
        asyncio.run(worker._tick())
        assert BACKFILL_YIELD_SECONDS not in slept
        assert worker._history_skips == 0
    finally:
        worker._release_lease()
        worker.close_store()
        db.close()


def test_legacy_history_advances_during_continuous_writes(tmp_path: Path) -> None:
    db, services, user_id = _sqlite_bundle(tmp_path)
    _insert_ready(services, user_id, "chat", last_active=1)
    services.thread_repo.insert(
        thread_id="legacy",
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key="legacy",
        title="legacy",
        last_active=50,
    )
    services.thread_message_repo.mark_projection("legacy", "pending")
    seen: list[str] = []

    async def _project(agent_id: str, thread_id: str) -> None:
        seen.append(thread_id)
        services.thread_message_repo.replace_all(thread_id, [_msg("decoded legacy")])

    worker = SearchIndexWorker(
        services,
        serve_background=True,
        instance_id="legacy-busy",
        project_legacy=_project,
    )
    worker.warmup(scope=_scope(user_id))
    assert worker._hold_lease() is True
    try:

        async def _run() -> None:
            for index in range(8):
                assert (
                    services.thread_message_repo.append_if_ready("chat", [_msg(f"turn{index}")])
                    == 1
                )
                await worker._tick()

        asyncio.run(_run())
        assert "legacy" in seen
        state = services.search_outbox_repo.get_thread_state("legacy")
        assert state is not None
        assert state.status == "ready"
    finally:
        worker._release_lease()
        worker.close_store()
        db.close()


def test_tick_consumes_outbox_before_history_backfill(tmp_path: Path) -> None:
    db, services, user_id = _sqlite_bundle(tmp_path)
    _seed_history(services, user_id, 4)
    worker = SearchIndexWorker(services, serve_background=True, instance_id="order")
    worker.warmup(scope=_scope(user_id))
    assert worker._hold_lease() is True
    order: list[str] = []
    original_consume = worker._consume_outbox
    original_backfill = worker._backfill_ready_batch

    def _consume() -> bool:
        order.append("consume")
        return original_consume()

    def _backfill() -> bool:
        order.append("backfill")
        return original_backfill()

    worker._consume_outbox = _consume  # type: ignore[method-assign]
    worker._backfill_ready_batch = _backfill  # type: ignore[method-assign]
    try:
        assert services.thread_message_repo.append_if_ready("chat", [_msg("live")]) == 1
        asyncio.run(worker._tick())
        assert order[:2] == ["consume", "backfill"]
        assert services.search_outbox_repo.fetch_outbox_batch() == []
    finally:
        worker._release_lease()
        worker.close_store()
        db.close()
