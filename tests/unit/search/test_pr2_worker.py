"""PR 2 worker activation, lease, outbox ack, backfill, and recovery."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from octop.config import OctopConfig
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.thread_messages import ThreadMessageInput
from octop.infra.db.services import build_shared_services
from octop.infra.search.contracts import SearchScopeFilter, sidecar_db_path
from octop.infra.search.sqlite_store import inspect_sidecar
from octop.infra.search.text import prepare_query_tokens
from octop.infra.search.worker import (
    BACKFILL_BATCH_SIZE,
    BACKFILL_YIELD_SECONDS,
    LeaseLostError,
    SearchIndexWorker,
)
from octop.infra.utils.paths import PathLayout


def _services(tmp_path: Path):
    paths = PathLayout(tmp_path / "home")
    paths.ensure_root()
    db = SqlitePool(paths.db)
    run_migrations(db)
    services = build_shared_services(db=db, paths=paths, config=OctopConfig())
    user_id = services.user_repo.create(username="owner", password_hash="h", role="user")
    services.agent_repo.create(agent_id="agt", user_id=user_id, name="Agent")
    return db, services, user_id, paths


def _scope(user_id: int) -> SearchScopeFilter:
    return SearchScopeFilter(
        actor_user_id=user_id,
        effective_user_id=user_id,
        as_user=None,
        is_admin_view=False,
        visible_agent_ids=None,
    )


def test_pr0_tuned_batch_constants() -> None:
    assert BACKFILL_BATCH_SIZE == 50
    assert BACKFILL_YIELD_SECONDS == 0.045


def test_unactivated_worker_creates_no_sidecar(tmp_path: Path) -> None:
    db, services, user_id, paths = _services(tmp_path)
    services.thread_repo.insert(
        thread_id="thr",
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key="thr",
        title="Hello",
    )
    worker = SearchIndexWorker(services, serve_background=False)
    snap = worker.status(scope=_scope(user_id))
    assert snap.activated is False
    assert snap.state == "idle"
    assert worker.store is None
    assert not sidecar_db_path(paths.db).exists()
    db.close()


def test_warmup_activates_and_backfills_ready_threads(tmp_path: Path) -> None:
    db, services, user_id, paths = _services(tmp_path)
    services.thread_repo.insert(
        thread_id="thr",
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key="thr",
        title="灰度标题",
    )
    services.thread_message_repo.append_if_ready(
        "thr",
        [
            ThreadMessageInput(
                "m1",
                "human",
                json.dumps({"type": "human", "data": {"content": "正文 灰度回滚"}}),
                1,
            )
        ],
    )
    worker = SearchIndexWorker(services, serve_background=False, instance_id="w1")
    snap = worker.warmup(scope=_scope(user_id))
    assert snap.activated is True
    assert sidecar_db_path(paths.db).exists()
    assert worker._hold_lease() is True
    worker._backfill_ready_batch()
    store = worker.store
    assert store is not None
    hits = store.search_candidates(
        tokens=prepare_query_tokens("灰度回滚"),
        agent_ids=None,
        thread_id=None,
        limit=20,
        cursor=None,
        kind="message",
    )
    assert hits
    ready = worker.status(scope=_scope(user_id))
    assert ready.ready_threads >= 1
    worker.close_store()
    db.close()


def test_outbox_ack_is_by_exact_ids(tmp_path: Path) -> None:
    db, services, user_id, _paths = _services(tmp_path)
    worker = SearchIndexWorker(services, serve_background=False, instance_id="w1")
    worker.warmup(scope=_scope(user_id))
    services.thread_repo.insert(
        thread_id="thr",
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key="thr",
        title="Hello",
    )
    assert worker._hold_lease() is True
    first = services.search_outbox_repo.fetch_outbox_batch()
    assert first
    with db.transaction() as conn:
        services.search_outbox_repo.enqueue_in_tx(conn, "sync_thread_meta", thread_id="thr")
    later = services.search_outbox_repo.fetch_outbox_batch()
    later_id = later[-1].id
    services.search_outbox_repo.ack_outbox_ids([later_id])
    remaining = services.search_outbox_repo.fetch_outbox_batch()
    assert later_id not in {row.id for row in remaining}
    worker._consume_outbox()
    assert services.search_outbox_repo.fetch_outbox_batch() == []
    worker.close_store()
    db.close()


def test_lost_lease_stops_ack(tmp_path: Path) -> None:
    db, services, user_id, _paths = _services(tmp_path)
    worker = SearchIndexWorker(services, serve_background=False, instance_id="w1")
    worker.warmup(scope=_scope(user_id))
    services.thread_repo.insert(
        thread_id="thr",
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key="thr",
        title="Hello",
    )
    assert worker._hold_lease() is True
    token = worker._lease_token
    assert token is not None
    with db.transaction() as conn:
        conn.execute(
            "UPDATE search_worker_lease SET lease_until = 1 WHERE lease_name = 'search_index_worker'"
        )
    other = SearchIndexWorker(services, serve_background=False, instance_id="w2")
    other.ensure_store()
    assert other._hold_lease() is True
    with pytest.raises(LeaseLostError):
        worker._consume_outbox()
    remaining = services.search_outbox_repo.fetch_outbox_batch()
    assert remaining
    worker.close_store()
    other.close_store()
    db.close()


def test_second_process_cannot_claim_held_lease(tmp_path: Path) -> None:
    db, services, user_id, paths = _services(tmp_path)
    first = SearchIndexWorker(services, serve_background=False, instance_id="a")
    first.warmup(scope=_scope(user_id))
    assert first._hold_lease() is True
    db2 = SqlitePool(paths.db)
    services_b = build_shared_services(db=db2, paths=paths, config=OctopConfig())
    second = SearchIndexWorker(services_b, serve_background=False, instance_id="b")
    assert services_b.search_outbox_repo.is_any_user_activated() is True
    second.ensure_store()
    assert second._hold_lease() is False
    first.close_store()
    second.close_store()
    db.close()
    db2.close()


def test_missing_sidecar_bumps_epoch_and_rebuilds(tmp_path: Path) -> None:
    db, services, user_id, paths = _services(tmp_path)
    services.thread_repo.insert(
        thread_id="thr",
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key="thr",
        title="Hello",
    )
    worker = SearchIndexWorker(services, serve_background=False)
    worker.warmup(scope=_scope(user_id))
    epoch = services.search_outbox_repo.get_build_epoch()
    worker.close_store()
    sidecar = sidecar_db_path(paths.db)
    sidecar.unlink()
    Path(str(sidecar) + "-wal").unlink(missing_ok=True)
    Path(str(sidecar) + "-shm").unlink(missing_ok=True)
    services.search_outbox_repo.upsert_thread_state("thr", status="ready")
    worker.ensure_store()
    assert sidecar.exists()
    assert services.search_outbox_repo.get_build_epoch() == epoch + 1
    state = inspect_sidecar(sidecar)
    assert state is not None
    assert int(state["build_epoch"]) == epoch + 1
    worker.close_store()
    db.close()


def test_retry_failed_resets_failed_threads(tmp_path: Path) -> None:
    db, services, user_id, _paths = _services(tmp_path)
    services.thread_repo.insert(
        thread_id="thr",
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key="thr",
        title="Hello",
    )
    worker = SearchIndexWorker(services, serve_background=False)
    worker.warmup(scope=_scope(user_id))
    services.search_outbox_repo.mark_thread_state_failed("thr", "boom")
    failed = worker.status(scope=_scope(user_id))
    assert failed.failed_threads == 1
    retried = worker.warmup(scope=_scope(user_id), retry_failed=True)
    assert retried.failed_threads == 0
    worker.close_store()
    db.close()


def test_legacy_backfill_skips_active_agent(tmp_path: Path) -> None:
    db, services, user_id, _paths = _services(tmp_path)
    services.thread_repo.insert(
        thread_id="old",
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key="old",
        title="Legacy",
    )
    services.thread_message_repo.mark_projection("old", "pending")
    called = {"n": 0}

    async def _project(agent_id: str, thread_id: str) -> None:
        called["n"] += 1

    worker = SearchIndexWorker(
        services,
        serve_background=False,
        is_agent_active=lambda _aid: True,
        project_legacy=_project,
    )
    worker.warmup(scope=_scope(user_id))
    worker._hold_lease()
    import asyncio

    asyncio.run(worker._backfill_legacy_one())
    assert called["n"] == 0
    worker.close_store()
    db.close()
