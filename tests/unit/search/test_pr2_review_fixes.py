"""PR 2 review regressions: CAS, watermarks, delete, scope, sidecar, keyset."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

from octop.config import OctopConfig
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.thread_messages import ThreadMessageInput
from octop.infra.db.services import build_shared_services
from octop.infra.search.contracts import SearchScopeFilter, sidecar_db_path
from octop.infra.search.sqlite_store import SidecarIdentityError, inspect_sidecar
from octop.infra.search.text import prepare_query_tokens
from octop.infra.search.worker import SearchIndexWorker, project_legacy_thread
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
    return db, services, user_id, paths


def _scope(user_id: int, agents: frozenset[str] | None = None) -> SearchScopeFilter:
    return SearchScopeFilter(
        actor_user_id=user_id,
        effective_user_id=user_id,
        as_user=None,
        is_admin_view=False,
        visible_agent_ids=agents,
    )


def _insert(services, user_id: int, thread_id: str, *, agent: str = "agt", last_active: int = 100):
    services.thread_repo.insert(
        thread_id=thread_id,
        agent_id=agent,
        user_id=user_id,
        channel_type="dashboard",
        session_key=thread_id,
        title="Title",
        last_active=last_active,
    )


def test_legacy_projection_keeps_concurrent_publish(tmp_path: Path) -> None:
    db, services, user_id, _paths = _bundle(tmp_path)
    _insert(services, user_id, "legacy")
    services.thread_message_repo.mark_projection("legacy", "pending")

    class Harness:
        async def aget_history(self, thread_id: str, limit: int) -> list[dict[str, str]]:
            services.thread_message_repo.replace_all(thread_id, [_msg("concurrentnew")])
            return [{"role": "user", "content": "oldcheckpoint"}]

    registry = SimpleNamespace(get_agent=lambda _aid: Harness())
    asyncio.run(project_legacy_thread(registry, services, "agt", "legacy"))
    items = services.thread_message_repo.range_rows("legacy", 0, 10)
    contents = [json.loads(row.message_json)["data"]["content"] for row in items]
    assert contents == ["concurrentnew"]
    status, _generation, _wv = services.thread_message_repo.get_projection_state("legacy")
    assert status == "ready"
    db.close()


def test_unavailable_history_does_not_publish_empty(tmp_path: Path) -> None:
    db, services, user_id, _paths = _bundle(tmp_path)
    _insert(services, user_id, "legacy")
    services.thread_message_repo.append_if_ready("legacy", [_msg("keepme")])
    services.thread_message_repo.mark_projection("legacy", "pending")
    registry = SimpleNamespace(get_agent=lambda _aid: SimpleNamespace())
    asyncio.run(project_legacy_thread(registry, services, "agt", "legacy"))
    items = services.thread_message_repo.range_rows("legacy", 0, 10)
    assert [json.loads(row.message_json)["data"]["content"] for row in items] == ["keepme"]
    db.close()


def test_outbox_gap_does_not_mark_ready_or_drop_oldword(tmp_path: Path) -> None:
    db, services, user_id, _paths = _bundle(tmp_path)
    _insert(services, user_id, "warm")
    services.thread_message_repo.append_if_ready("warm", [_msg("oldword")])
    worker = SearchIndexWorker(services, serve_background=False, instance_id="rw")
    snap = worker.warmup(scope=_scope(user_id))
    assert snap.running is True
    assert worker._hold_lease() is True
    services.thread_message_repo.append_if_ready("warm", [_msg("newword")])
    worker._consume_outbox()
    store = worker.store
    assert store is not None
    old_hits = store.search_candidates(
        tokens=prepare_query_tokens("oldword"),
        agent_ids=["agt"],
        thread_id=None,
        limit=20,
        cursor=None,
        kind="message",
        effective_user_id=user_id,
    )
    assert old_hits == []
    state = services.search_outbox_repo.get_thread_state("warm")
    assert state is None or state.status != "ready"
    for _ in range(3):
        worker._backfill_ready_batch()
    old_hits = store.search_candidates(
        tokens=prepare_query_tokens("oldword"),
        agent_ids=["agt"],
        thread_id=None,
        limit=20,
        cursor=None,
        kind="message",
        effective_user_id=user_id,
    )
    new_hits = store.search_candidates(
        tokens=prepare_query_tokens("newword"),
        agent_ids=["agt"],
        thread_id=None,
        limit=20,
        cursor=None,
        kind="message",
        effective_user_id=user_id,
    )
    assert [row["thread_id"] for row in old_hits] == ["warm"]
    assert [row["thread_id"] for row in new_hits] == ["warm"]
    assert worker.status(scope=_scope(user_id)).state == "complete"
    assert worker.status(scope=_scope(user_id)).running is False
    worker.close_store()
    db.close()


def test_delete_then_consume_acks_and_continues(tmp_path: Path) -> None:
    db, services, user_id, _paths = _bundle(tmp_path)
    worker = SearchIndexWorker(services, serve_background=False, instance_id="rw")
    worker.warmup(scope=_scope(user_id))
    assert worker._hold_lease() is True
    _insert(services, user_id, "del")
    services.thread_message_repo.append_if_ready("del", [_msg("gone")])
    _insert(services, user_id, "keep")
    services.thread_message_repo.append_if_ready("keep", [_msg("stay")])
    services.thread_repo.delete("del")
    worker._consume_outbox()
    worker._consume_outbox()
    assert services.search_outbox_repo.fetch_outbox_batch() == []
    worker._backfill_ready_batch()
    store = worker.store
    assert store is not None
    hits = store.search_candidates(
        tokens=prepare_query_tokens("stay"),
        agent_ids=["agt"],
        thread_id=None,
        limit=20,
        cursor=None,
        kind="message",
        effective_user_id=user_id,
    )
    assert [row["thread_id"] for row in hits] == ["keep"]
    worker.close_store()
    db.close()


def test_keyset_prefix_ids_match_sql_order(tmp_path: Path) -> None:
    db, services, user_id, _paths = _bundle(tmp_path)
    worker = SearchIndexWorker(services, serve_background=False, instance_id="rw")
    for thread_id in ("a", "aa", "b"):
        _insert(services, user_id, thread_id)
        services.thread_message_repo.append_if_ready(thread_id, [_msg("orderterm")])
    worker.warmup(scope=_scope(user_id))
    assert worker._hold_lease() is True
    worker._backfill_ready_batch()
    store = worker.store
    assert store is not None
    first = store.search_candidates(
        tokens=prepare_query_tokens("orderterm"),
        agent_ids=["agt"],
        thread_id=None,
        limit=3,
        cursor=None,
        kind="message",
        effective_user_id=user_id,
    )
    assert [row["thread_id"] for row in first] == ["b", "aa", "a"]
    second = store.search_candidates(
        tokens=prepare_query_tokens("orderterm"),
        agent_ids=["agt"],
        thread_id=None,
        limit=3,
        cursor=str(first[-1]["cursor"]),
        kind="message",
        effective_user_id=user_id,
    )
    assert second == []
    worker.close_store()
    db.close()


def test_empty_visible_agents_is_legal_and_zero(tmp_path: Path) -> None:
    db, services, user_id, _paths = _bundle(tmp_path)
    worker = SearchIndexWorker(services, serve_background=False)
    worker.warmup(scope=_scope(user_id))
    snap = worker.status(scope=_scope(user_id, frozenset()))
    assert snap.total_threads == 0
    worker.close_store()
    db.close()


def test_invisible_contributed_thread_is_not_backfilled(tmp_path: Path) -> None:
    db, services, user_id, _paths = _bundle(tmp_path)
    other = services.user_repo.create(username="other", password_hash="h", role="user")
    services.agent_repo.create(agent_id="oth", user_id=other, name="Other")
    _insert(services, other, "invisible", agent="oth", last_active=999)
    services.thread_repo.set_contributed("invisible", True)
    services.thread_message_repo.append_if_ready("invisible", [_msg("outsider")])
    worker = SearchIndexWorker(services, serve_background=True, instance_id="w")
    worker.warmup(scope=_scope(user_id, frozenset(["agt"])))
    assert worker._hold_lease() is True
    worker._backfill_ready_batch()
    assert services.search_outbox_repo.get_thread_state("invisible") is None
    store = worker.store
    assert store is not None
    hits = store.search_candidates(
        tokens=prepare_query_tokens("outsider"),
        agent_ids=None,
        thread_id=None,
        limit=20,
        cursor=None,
        kind="message",
    )
    assert hits == []
    worker.close_store()
    db.close()


def test_unowned_corrupt_sidecar_is_preserved(tmp_path: Path) -> None:
    foreign = tmp_path / "unowned.db"
    payload = b"SQLite format 3\x00" + b"garbage" * 200
    foreign.write_bytes(payload)
    wal = Path(str(foreign) + "-wal")
    wal.write_bytes(b"wal-bytes")
    with pytest.raises(SidecarIdentityError):
        inspect_sidecar(foreign)
    assert foreign.read_bytes() == payload
    assert wal.read_bytes() == b"wal-bytes"


def test_live_sidecar_delete_rebuilds_store(tmp_path: Path) -> None:
    db, services, user_id, paths = _bundle(tmp_path)
    _insert(services, user_id, "warm")
    services.thread_message_repo.append_if_ready("warm", [_msg("newword")])
    worker = SearchIndexWorker(services, serve_background=False, instance_id="rw")
    worker.warmup(scope=_scope(user_id))
    assert worker._hold_lease() is True
    worker._backfill_ready_batch()
    sidecar = sidecar_db_path(paths.db)
    if os.name == "nt":
        # Windows forbids unlinking a file with an open SQLite handle; verify
        # external removal + rebuild after closing the handle.
        worker.close_store()
    sidecar.unlink()
    Path(str(sidecar) + "-wal").unlink(missing_ok=True)
    Path(str(sidecar) + "-shm").unlink(missing_ok=True)
    store = worker.ensure_store()
    assert store is not None
    assert sidecar.exists()
    hits = store.search_candidates(
        tokens=prepare_query_tokens("newword"),
        agent_ids=["agt"],
        thread_id=None,
        limit=20,
        cursor=None,
        kind="message",
        effective_user_id=user_id,
    )
    assert hits == []
    worker._backfill_ready_batch()
    hits = store.search_candidates(
        tokens=prepare_query_tokens("newword"),
        agent_ids=["agt"],
        thread_id=None,
        limit=20,
        cursor=None,
        kind="message",
        effective_user_id=user_id,
    )
    assert [row["thread_id"] for row in hits] == ["warm"]
    worker.close_store()
    db.close()


def test_legacy_scan_skips_busy_first_thread(tmp_path: Path) -> None:
    db, services, user_id, _paths = _bundle(tmp_path)
    services.agent_repo.create(agent_id="idle", user_id=user_id, name="Idle")
    _insert(services, user_id, "busy", last_active=200)
    services.thread_message_repo.mark_projection("busy", "pending")
    _insert(services, user_id, "later", agent="idle", last_active=100)
    services.thread_message_repo.mark_projection("later", "pending")
    seen: list[str] = []

    async def _project(agent_id: str, thread_id: str) -> None:
        seen.append(thread_id)
        services.thread_message_repo.replace_all(thread_id, [_msg("decoded")])

    worker = SearchIndexWorker(
        services,
        serve_background=False,
        is_agent_active=lambda agent_id: agent_id == "agt",
        project_legacy=_project,
    )
    worker.warmup(scope=_scope(user_id))
    worker._hold_lease()
    asyncio.run(worker._backfill_legacy_one())
    assert seen == ["later"]
    worker.close_store()
    db.close()
