"""Regression tests for PR #3648 review findings."""

from __future__ import annotations

import asyncio
import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace

import pytest
from langchain_core.messages import AIMessage, HumanMessage

from octop.api.routers.chat.history import _serialize_around_messages
from octop.config import OctopConfig
from octop.infra.agents.threads.artifact import normalize_artifact_path
from octop.infra.agents.workspace.dir import host_system_dir
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.thread_messages import ThreadMessageInput
from octop.infra.db.services import build_shared_services
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.search.contracts import SearchScopeFilter
from octop.infra.search.cursors import encode_cursor
from octop.infra.search.files import file_path_allowed, file_tier
from octop.infra.search.query_plan import prepare_query
from octop.infra.search.service import GlobalSearchService
from octop.infra.search.text import (
    extract_searchable_message_text,
    stream_token_shards,
)
from octop.infra.search.text_api import load_search_text_api
from octop.infra.search.worker import (
    _MAX_EVENT_FAILURES,
    SearchIndexWorker,
    project_legacy_thread,
)
from octop.infra.utils.paths import PathLayout


def _bundle(tmp_path: Path):
    paths = PathLayout(tmp_path / "home")
    paths.ensure_root()
    db = SqlitePool(paths.db)
    run_migrations(db)
    services = build_shared_services(db=db, paths=paths, config=OctopConfig())
    owner = services.user_repo.create(username="owner", password_hash="h", role="user")
    admin = services.user_repo.create(username="admin", password_hash="h", role="admin")
    services.agent_repo.create(agent_id="agt", user_id=owner, name="Agent")
    return db, services, owner, admin, paths


def _msg(text: str, msg_id: str | None = None) -> ThreadMessageInput:
    return ThreadMessageInput(
        msg_id or text,
        "human",
        json.dumps({"type": "human", "data": {"content": text, "id": msg_id or text}}),
        1,
    )


def test_file_search_matches_production_absolute_artifact_paths(tmp_path: Path) -> None:
    db, services, owner, _admin, paths = _bundle(tmp_path)
    try:
        ws = paths.agent_workspace("agt")
        (ws / "docs").mkdir(parents=True, exist_ok=True)
        (ws / "docs" / "quarterly-plan.pdf").write_text("ok", encoding="utf-8")
        abs_artifact = normalize_artifact_path("docs/quarterly-plan.pdf", ws)
        assert Path(abs_artifact).is_absolute()

        services.thread_repo.insert(
            thread_id="t1",
            agent_id="agt",
            user_id=owner,
            channel_type="dashboard",
            session_key="t1",
            title="Plan",
            last_active=100,
        )
        services.thread_repo.append_artifacts(
            "t1",
            [abs_artifact, "/etc/passwd", "docs/bad\x00name.txt"],
        )
        worker = SearchIndexWorker(services, serve_background=False)
        search = GlobalSearchService(services=services, worker=worker)
        res = search.search(actor_user_id=owner, query="quarterly-plan", scope="files")
        assert len(res.items) == 1
        assert res.items[0].relative_path == "docs/quarterly-plan.pdf"
        assert res.items[0].filename == "quarterly-plan.pdf"

        etc = search.search(actor_user_id=owner, query="passwd", scope="files")
        assert etc.items == ()
    finally:
        db.close()


def test_file_search_edge_guards(tmp_path: Path) -> None:
    db, services, owner, _admin, paths = _bundle(tmp_path)
    try:
        plan = prepare_query(".", text_api=load_search_text_api())
        assert file_tier("Makefile", plan) is None
        assert file_tier("notes.md", plan) is not None

        if os.name != "nt":
            ws = paths.agent_workspace("agt")
            ws.mkdir(parents=True, exist_ok=True)
            outside = tmp_path / "outside"
            outside.mkdir()
            (ws / "escape").symlink_to(outside)
            scope = SearchScopeFilter(owner, owner, None, False, frozenset(["agt"]))
            # Intermediate symlink with missing leaf must still be denied.
            assert (
                file_path_allowed(
                    services,
                    producer_agent_id="agt",
                    relative_path="escape/missing.txt",
                    scope=scope,
                )
                is False
            )
    finally:
        db.close()


def test_lone_surrogate_does_not_crash_tokenization_or_around_serialization() -> None:
    wire = {"type": "human", "data": {"content": "hello \ud83dtest world", "id": "m1"}}
    text = extract_searchable_message_text(wire)
    shards = stream_token_shards(text)
    assert shards and shards[0]

    bad_row = {"anchor_key": "seq:1:1", "seq": 1, "message": {"type": "unknown_bad", "data": {}}}
    surrogate_row = {
        "anchor_key": "msg:m1",
        "seq": 2,
        "message_id": "m1",
        "message": wire,
        "created_at": 100,
    }
    user = SimpleNamespace(id=1, locale="zh")
    serialized = _serialize_around_messages([bad_row, surrogate_row], user=user, agent_id="agt")
    assert len(serialized) == 1
    assert serialized[0]["anchor_key"] == "msg:m1"
    json.dumps(serialized, ensure_ascii=False).encode("utf-8")


def test_poison_outbox_event_does_not_head_of_line_block(tmp_path: Path) -> None:
    db, services, owner, _admin, _paths = _bundle(tmp_path)
    try:
        services.thread_repo.insert(
            thread_id="t_bad",
            agent_id="agt",
            user_id=owner,
            channel_type="dashboard",
            session_key="t_bad",
            title="bad",
            last_active=10,
        )
        services.thread_repo.insert(
            thread_id="t_good",
            agent_id="agt",
            user_id=owner,
            channel_type="dashboard",
            session_key="t_good",
            title="good",
            last_active=20,
        )
        worker = SearchIndexWorker(services, serve_background=False)
        scope = SearchScopeFilter(owner, owner, None, False, frozenset(["agt"]))
        worker.warmup(scope=scope)
        assert worker._hold_lease() is True

        with services.db.transaction() as conn:
            services.search_outbox_repo.enqueue_in_tx(conn, "upsert_title", thread_id="t_bad")
            services.search_outbox_repo.enqueue_in_tx(conn, "upsert_title", thread_id="t_good")

        orig_apply = worker._apply_event

        def _flaky(store, event):
            if event.thread_id == "t_bad":
                raise RuntimeError("corrupt payload")
            return orig_apply(store, event)

        worker._apply_event = _flaky  # type: ignore[method-assign]
        for _ in range(_MAX_EVENT_FAILURES + 1):
            worker._event_retry_at.clear()
            worker._consume_outbox()

        assert services.search_outbox_repo.fetch_outbox_batch() == []
        assert services.search_outbox_repo.get_thread_state("t_bad").status == "failed"
        worker.close_store()
    finally:
        db.close()


def test_offline_checkpoint_backfill_when_lazy_expert_unloaded(tmp_path: Path) -> None:
    from octop_memory.storage.backends.sqlite_checkpoint import CompactSqliteSaver

    db, services, owner, _admin, paths = _bundle(tmp_path)
    try:
        services.thread_repo.insert(
            thread_id="legacy_lazy",
            agent_id="agt",
            user_id=owner,
            channel_type="dashboard",
            session_key="legacy_lazy",
            title="Legacy",
            last_active=50,
        )
        services.thread_message_repo.mark_projection("legacy_lazy", "pending")
        ws = paths.agent_workspace("agt")
        cfg = {"memory": {"memory_enabled": False}}
        ckpt_path = host_system_dir(ws, cfg) / "checkpoints.sqlite"
        ckpt_path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(str(ckpt_path))) as conn:
            saver = CompactSqliteSaver(conn)
            saver.setup()
            saver.put(
                {"configurable": {"thread_id": "legacy_lazy", "checkpoint_ns": ""}},
                {
                    "v": 4,
                    "id": "ckpt-1",
                    "ts": "2026-12-25T00:00:00+00:00",
                    "channel_values": {
                        "messages": [
                            HumanMessage(content="lazy expert offline needle", id="h1"),
                            AIMessage(content="decoded without booting runtime", id="a1"),
                        ]
                    },
                    "channel_versions": {"messages": 1},
                    "versions_seen": {},
                },
                {"source": "loop", "step": 1, "writes": {}},
                {"messages": 1},
            )

        agent_row = services.agent_repo.get("agt")

        class _LazyRegistry:
            octop_config = OctopConfig()

            def get_agent(self, agent_id: str):
                raise OctopError(ErrorCode.AGENT_NOT_RUNNING, f"{agent_id} not loaded")

            def get_row(self, agent_id: str):
                return agent_row if agent_id == "agt" else None

            def get_config(self, agent_id: str):
                return {"memory": {"memory_enabled": False}}

        asyncio.run(project_legacy_thread(_LazyRegistry(), services, "agt", "legacy_lazy"))
        status, _gen, _wv = services.thread_message_repo.get_projection_state("legacy_lazy")
        assert status == "ready"
        rows = services.thread_message_repo.range_rows("legacy_lazy", 0, 10)
        assert len(rows) == 2
        assert "lazy expert offline needle" in rows[0].message_json
    finally:
        db.close()


def test_replica_search_lazily_mounts_store_and_admin_as_user_status(tmp_path: Path) -> None:
    db, services, owner, admin, _paths = _bundle(tmp_path)
    try:
        services.thread_repo.insert(
            thread_id="t_rep",
            agent_id="agt",
            user_id=owner,
            channel_type="dashboard",
            session_key="t_rep",
            title="Topic",
            last_active=100,
        )
        services.thread_message_repo.append_if_ready("t_rep", [_msg("replica body keyword", "m1")])
        writer = SearchIndexWorker(services, serve_background=True, instance_id="writer")
        scope_owner = SearchScopeFilter(owner, owner, None, False, frozenset(["agt"]))
        writer.warmup(scope=scope_owner)
        assert writer._hold_lease() is True
        writer._backfill_ready_batch()

        # Second replica never called warmup locally -> store starts as None.
        reader = SearchIndexWorker(services, serve_background=False, instance_id="reader")
        assert reader.store is None
        service = GlobalSearchService(services=services, worker=reader)
        res = service.search(actor_user_id=owner, query="replica body keyword")
        assert len(res.items) == 1
        assert res.items[0].thread_id == "t_rep"

        # Admin activated, unactivated user 3 is NOT reported as backfilling.
        user3 = services.user_repo.create(username="u3", password_hash="h", role="user")
        services.agent_repo.create(agent_id="agt3", user_id=user3, name="A3")
        services.thread_repo.insert(
            thread_id="t_u3",
            agent_id="agt3",
            user_id=user3,
            channel_type="dashboard",
            session_key="t_u3",
            title="Private",
            last_active=100,
        )
        services.search_outbox_repo.activate_user(admin)
        snap = service.status(actor_user_id=admin, as_user=user3)
        assert snap.activated is False
        assert snap.state == "idle"
        assert snap.running is False

        reader.close_store()
        writer.close_store()
    finally:
        db.close()


def test_user_delete_enqueues_owned_agent_cleanup_and_bad_cursors_are_safe(tmp_path: Path) -> None:
    db, services, owner, _admin, _paths = _bundle(tmp_path)
    try:
        services.search_outbox_repo.activate_user(owner)
        worker = SearchIndexWorker(services, serve_background=False)
        service = GlobalSearchService(services=services, worker=worker)

        overflow_cursor = encode_cursor(
            {
                "k": "conversations",
                "actor": owner,
                "as_user": None,
                "effective": owner,
                "q": "hello",
                "agent_id": None,
                "thread_id": None,
                "epoch": 1,
                "tier": "title",
                "title_src": "fallback",
                "store_cursor": encode_cursor({"last_active": 10**30, "thread_id": "t\x001"}),
            }
        )
        res = service.search(actor_user_id=owner, query="hello", cursor=overflow_cursor)
        assert res.cursor_stale is True

        services.thread_repo.insert(
            thread_id="t_cur",
            agent_id="agt",
            user_id=owner,
            channel_type="dashboard",
            session_key="t_cur",
            title="Cur",
            last_active=10,
        )
        with pytest.raises(OctopError) as exc_info:
            service.history_around(
                actor_user_id=owner,
                agent_id="agt",
                thread_id="t_cur",
                anchor=f"seq:{10**30}:1",
            )
        assert exc_info.value.status == 400

        services.user_repo.delete(owner)
        ops = [
            (e.op, e.agent_id, e.user_id) for e in services.search_outbox_repo.fetch_outbox_batch()
        ]
        assert ("delete_agent", "agt", None) in ops
        assert ("delete_user", None, owner) in ops
    finally:
        db.close()
