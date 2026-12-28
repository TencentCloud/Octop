"""PR 2 round-2 regressions: scope, decode, scan, sidecar lease."""

from __future__ import annotations

import asyncio
import json
import sqlite3
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from octop.config import OctopConfig
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.thread_messages import ThreadMessageInput
from octop.infra.db.services import build_shared_services
from octop.infra.search.contracts import SearchScopeFilter, sidecar_db_path
from octop.infra.search.service import GlobalSearchService
from octop.infra.search.worker import LegacyHistoryError, SearchIndexWorker, project_legacy_thread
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
    uid = services.user_repo.create(username="owner", password_hash="h", role="user")
    other = services.user_repo.create(username="other", password_hash="h", role="user")
    admin = services.user_repo.create(username="admin", password_hash="h", role="admin")
    services.agent_repo.create(agent_id="shared", user_id=uid, name="Agent")
    services.agent_repo.set_shared("shared", True)
    return db, services, uid, other, admin, paths


def _scope(
    user_id: int, *, actor: int | None = None, as_user: int | None = None
) -> SearchScopeFilter:
    return SearchScopeFilter(
        actor_user_id=actor if actor is not None else user_id,
        effective_user_id=user_id,
        as_user=as_user,
        is_admin_view=as_user is not None,
        visible_agent_ids=frozenset(["shared"]),
    )


def _insert(services, thread_id: str, user_id: int, last_active: int = 100) -> None:
    services.thread_repo.insert(
        thread_id=thread_id,
        agent_id="shared",
        user_id=user_id,
        channel_type="dashboard",
        session_key=thread_id,
        title="Title",
        last_active=last_active,
    )


def test_status_seed_retry_are_per_effective_user(tmp_path: Path) -> None:
    db, services, uid, other, admin, _paths = _bundle(tmp_path)
    for thread_id, owner in (("private_a", uid), ("private_b", other)):
        _insert(services, thread_id, owner)
        services.thread_message_repo.append_if_ready(thread_id, [_msg(thread_id)])
    worker = SearchIndexWorker(services, serve_background=True, instance_id="leader")
    assert worker.warmup(scope=_scope(uid)).total_threads == 1
    worker.warmup(scope=_scope(other))
    assert worker._hold_lease() is True
    worker._backfill_ready_batch()
    services.search_outbox_repo.mark_thread_state_failed("private_b", "sample")
    snap = worker.status(scope=_scope(uid))
    assert snap.total_threads == 1
    assert snap.failed_threads == 0
    worker.warmup(scope=_scope(uid), retry_failed=True)
    assert services.search_outbox_repo.get_thread_state("private_b").status == "failed"
    admin_snap = worker.status(scope=_scope(other, actor=admin, as_user=other))
    assert admin_snap.total_threads == 1
    worker.warmup(scope=_scope(other), retry_failed=True)
    assert services.search_outbox_repo.get_thread_state("private_b").status == "pending"
    worker.close_store()
    db.close()


def test_first_message_before_backfill_preserves_existing_title(tmp_path: Path) -> None:
    db, services, uid, *_ = _bundle(tmp_path)
    _insert(services, "thr", uid)
    worker = SearchIndexWorker(services)
    search = GlobalSearchService(services=services, worker=worker)
    search.warmup(actor_user_id=uid)
    assert worker._hold_lease()
    services.thread_message_repo.append_if_ready("thr", [_msg("first")])
    worker._consume_outbox()
    assert search.search(actor_user_id=uid, query="Title").items
    store = worker.store
    assert store is not None
    with patch.object(store, "upsert_title", wraps=store.upsert_title) as write_title:
        assert worker._backfill_ready_batch()
        write_title.assert_called_once()
    assert search.status(actor_user_id=uid).state == "complete"
    assert search.search(actor_user_id=uid, query="Title").items
    assert search.search(actor_user_id=uid, query="first").items
    worker.close_store()
    db.close()


def test_reactivation_after_last_viewer_deleted_refreshes_contributed_thread(
    tmp_path: Path,
) -> None:
    db, services, owner, viewer, *_ = _bundle(tmp_path)
    _insert(services, "thr", owner)
    services.thread_repo.set_contributed("thr", True)
    worker = SearchIndexWorker(services)
    search = GlobalSearchService(services=services, worker=worker)
    search.warmup(actor_user_id=viewer)
    assert worker._hold_lease()
    assert worker._backfill_ready_batch()
    services.user_repo.delete(viewer)
    queued = services.search_outbox_repo.fetch_outbox_batch()
    services.thread_repo.update_title("thr", "renamed")
    services.thread_message_repo.append_if_ready("thr", [_msg("newbody")])
    assert services.search_outbox_repo.fetch_outbox_batch() == queued
    search.warmup(actor_user_id=owner)
    worker._consume_outbox()
    worker._backfill_ready_batch()
    assert search.status(actor_user_id=owner).state == "complete"
    assert search.search(actor_user_id=owner, query="renamed").items
    assert search.search(actor_user_id=owner, query="newbody").items
    worker.close_store()
    db.close()


def test_contributed_revoke_leaves_other_user_scope(tmp_path: Path) -> None:
    db, services, uid, other, _admin, _paths = _bundle(tmp_path)
    _insert(services, "shared_thread", other)
    services.thread_repo.set_contributed("shared_thread", True)
    services.thread_message_repo.append_if_ready("shared_thread", [_msg("shared")])
    worker = SearchIndexWorker(services, serve_background=False, instance_id="w")
    worker.warmup(scope=_scope(uid))
    assert worker.status(scope=_scope(uid)).total_threads == 1
    services.thread_repo.set_contributed("shared_thread", False)
    assert worker.status(scope=_scope(uid)).total_threads == 0
    worker.close_store()
    db.close()


def test_ready_status_requires_ready_projection_and_generation(tmp_path: Path) -> None:
    db, services, uid, _other, _admin, _paths = _bundle(tmp_path)
    _insert(services, "thr", uid)
    services.thread_message_repo.append_if_ready("thr", [_msg("hello")])
    worker = SearchIndexWorker(services, serve_background=False, instance_id="w")
    worker.warmup(scope=_scope(uid))
    worker._hold_lease()
    worker._backfill_ready_batch()
    assert worker.status(scope=_scope(uid)).ready_threads == 1
    # A previous build could persist a complete body with no title checkpoint.
    services.search_outbox_repo.upsert_thread_state(
        "thr", indexed_generation=1, indexed_max_seq=1, status="ready", title_synced_at=0
    )
    assert worker.status(scope=_scope(uid)).pending_ready_threads == 1
    assert worker._backfill_ready_batch()
    services.thread_message_repo.mark_projection("thr", "pending")
    snap = worker.status(scope=_scope(uid))
    assert snap.ready_threads == 0
    assert snap.pending_legacy_threads == 1
    assert [row["thread_id"] for row in worker._legacy_page(snap.build_epoch)] == ["thr"]
    worker.close_store()
    db.close()


def test_graph_read_failure_preserves_projection(tmp_path: Path) -> None:
    db, services, uid, _other, _admin, _paths = _bundle(tmp_path)
    _insert(services, "graph_error", uid)
    services.thread_message_repo.append_if_ready("graph_error", [_msg("preserve")])
    services.thread_message_repo.mark_projection("graph_error", "pending")

    class Graph:
        async def aget_state(self, *args: object) -> None:
            raise OSError("simulated checkpoint read failed")

    registry = SimpleNamespace(get_agent=lambda _aid: SimpleNamespace(graph=Graph()))
    with pytest.raises(LegacyHistoryError):
        asyncio.run(project_legacy_thread(registry, services, "shared", "graph_error"))
    assert services.thread_message_repo.head("graph_error") == 1
    assert services.thread_message_repo.get_projection_state("graph_error")[0] != "ready"
    db.close()


def test_legacy_scan_reaches_idle_thread_after_busy_page(tmp_path: Path) -> None:
    db, services, uid, _other, _admin, _paths = _bundle(tmp_path)
    services.agent_repo.create(agent_id="busy", user_id=uid, name="Busy")
    for index in range(20):
        thread_id = f"busy_{index}"
        services.thread_repo.insert(
            thread_id=thread_id,
            agent_id="busy",
            user_id=uid,
            channel_type="dashboard",
            session_key=thread_id,
            title="Title",
            last_active=300 + index,
        )
        services.thread_message_repo.mark_projection(thread_id, "pending")
    _insert(services, "later", uid, last_active=200)
    services.thread_message_repo.mark_projection("later", "pending")
    seen: list[str] = []

    async def _project(agent_id: str, thread_id: str) -> None:
        seen.append(thread_id)
        services.thread_message_repo.replace_all(thread_id, [_msg("readable")])

    worker = SearchIndexWorker(
        services,
        serve_background=True,
        instance_id="leader",
        is_agent_active=lambda agent_id: agent_id == "busy",
        project_legacy=_project,
    )
    worker.warmup(scope=_scope(uid))
    worker._hold_lease()
    store = worker.store
    assert store is not None
    with patch.object(store, "rebuild_thread", wraps=store.rebuild_thread) as rebuild:
        for _ in range(3):
            asyncio.run(worker._backfill_legacy_one())
        worker._backfill_ready_batch()
        worker._consume_outbox()
        rebuild.assert_called_once()
    assert seen == ["later"]
    worker.close_store()
    db.close()


def test_failed_ready_threads_are_not_retried_until_retry_failed(tmp_path: Path) -> None:
    db, services, uid, _other, _admin, _paths = _bundle(tmp_path)
    _insert(services, "thr", uid)
    services.thread_message_repo.append_if_ready("thr", [_msg("hello")])
    worker = SearchIndexWorker(services, serve_background=False, instance_id="w")
    worker.warmup(scope=_scope(uid))
    worker._hold_lease()
    services.search_outbox_repo.mark_thread_state_failed("thr", "boom")
    assert worker._backfill_ready_batch() is False
    assert services.search_outbox_repo.get_thread_state("thr").status == "failed"
    worker.warmup(scope=_scope(uid), retry_failed=True)
    assert worker._backfill_ready_batch() is True
    assert services.search_outbox_repo.get_thread_state("thr").status == "ready"
    worker.close_store()
    db.close()


def test_readonly_worker_does_not_rebuild_on_fts_mode_change(tmp_path: Path) -> None:
    db, services, uid, _other, _admin, paths = _bundle(tmp_path)
    _insert(services, "thr", uid)
    leader = SearchIndexWorker(services, serve_background=True, instance_id="leader")
    leader.warmup(scope=_scope(uid))
    assert leader._hold_lease() is True
    sidecar = sidecar_db_path(paths.db)
    before = services.search_outbox_repo.get_build_epoch()
    with closing(sqlite3.connect(str(sidecar), isolation_level=None)) as conn:
        conn.execute("UPDATE search_state SET value='previous_mode' WHERE key='fts5_mode'")
    old_id = sidecar.stat().st_ino
    follower = SearchIndexWorker(services, serve_background=False, instance_id="reader")
    assert follower._lease_held_by_other() is True
    follower.ensure_store()
    assert services.search_outbox_repo.get_build_epoch() == before
    assert sidecar.stat().st_ino == old_id
    follower.close_store()
    leader.close_store()
    db.close()


def test_leader_rebuilds_fts_mode_and_follower_remounts(tmp_path: Path) -> None:
    db, services, uid, _other, _admin, paths = _bundle(tmp_path)
    _insert(services, "thr", uid)
    leader = SearchIndexWorker(services, serve_background=True, instance_id="leader")
    leader.warmup(scope=_scope(uid))
    assert leader._hold_lease() is True
    sidecar = sidecar_db_path(paths.db)
    with closing(sqlite3.connect(str(sidecar), isolation_level=None)) as conn:
        conn.execute("UPDATE search_state SET value='previous_mode' WHERE key='fts5_mode'")
    leader.close_store()
    rebuilt = leader.ensure_store()
    assert rebuilt is not None
    follower = SearchIndexWorker(services, serve_background=False, instance_id="reader")
    store = follower.ensure_store()
    assert store is not None
    follower.close_store()
    leader.close_store()
    db.close()


def test_concurrent_first_warmup_creates_one_sidecar(tmp_path: Path) -> None:
    import threading

    db, services, uid, _other, _admin, paths = _bundle(tmp_path)
    _insert(services, "thr", uid)
    db.close()

    errors: list[BaseException] = []
    stores: list[object] = []

    def _warmup(instance_id: str) -> None:
        pool = SqlitePool(paths.db)
        try:
            local = build_shared_services(db=pool, paths=paths, config=OctopConfig())
            worker = SearchIndexWorker(local, serve_background=False, instance_id=instance_id)
            worker.warmup(scope=_scope(uid))
            stores.append(worker.store)
            worker.close_store()
        except BaseException as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            pool.close()

    threads = [
        threading.Thread(target=_warmup, args=("a",)),
        threading.Thread(target=_warmup, args=("b",)),
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=10)
        assert thread.is_alive() is False
    assert errors == []
    sidecar = sidecar_db_path(paths.db)
    assert sidecar.exists()
    assert any(store is not None for store in stores)
