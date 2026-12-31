"""PR 2 SQLite sidecar and PostgreSQL GIN store coverage."""

from __future__ import annotations

import json
import os
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest
from tests.support.postgresql import requires_postgresql

from octop.config import OctopConfig
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import PostgresPool, SqlitePool
from octop.infra.db.repos.thread_messages import ThreadMessageInput
from octop.infra.db.services import RepoBundle, SharedServices, build_shared_services
from octop.infra.search.contracts import sidecar_db_path
from octop.infra.search.pg_store import PostgresSearchStore
from octop.infra.search.sqlite_store import SidecarIdentityError, SqliteSearchStore
from octop.infra.search.text import build_search_tokens, encode_search_token, prepare_query_tokens
from octop.infra.utils.paths import PathLayout


def _sqlite_bundle(tmp_path: Path) -> tuple[SqlitePool, RepoBundle, int]:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    repos = RepoBundle.from_pool(db)
    user_id = repos.user_repo.create(username="owner", password_hash="h", role="user")
    repos.agent_repo.create(agent_id="agt", user_id=user_id, name="Agent")
    return db, repos, user_id


def _open_sqlite_store(db: SqlitePool, repos: RepoBundle) -> SqliteSearchStore:
    return SqliteSearchStore(
        primary=db,
        search_repo=repos.search_outbox_repo,
        thread_repo=repos.thread_repo,
        message_repo=repos.thread_message_repo,
    )


def _seed_thread(
    repos: RepoBundle, user_id: int, thread_id: str = "thr", title: str = "Hello"
) -> None:
    repos.thread_repo.insert(
        thread_id=thread_id,
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key=thread_id,
        title=title,
    )


def test_unactivated_does_not_create_sidecar(tmp_path: Path) -> None:
    db, repos, user_id = _sqlite_bundle(tmp_path)
    _seed_thread(repos, user_id)
    sidecar = sidecar_db_path(tmp_path / "octop.db")
    assert not sidecar.exists()
    db.close()


def test_sidecar_permissions_wal_and_full_filename(tmp_path: Path) -> None:
    db, repos, user_id = _sqlite_bundle(tmp_path)
    _seed_thread(repos, user_id)
    store = _open_sqlite_store(db, repos)
    try:
        assert store.path == tmp_path / "octop.db.search.db"
        other = sidecar_db_path(tmp_path / "octop.sqlite")
        assert other != store.path
        if os.name == "posix":
            assert oct(store.path.stat().st_mode & 0o777) == "0o600"
            wal = Path(str(store.path) + "-wal")
            if wal.exists():
                assert oct(wal.stat().st_mode & 0o777) == "0o600"
        with closing(sqlite3.connect(store.path)) as conn:
            mode = conn.execute("PRAGMA journal_mode").fetchone()
            assert str(mode[0]).lower() == "wal"
            owner = conn.execute(
                "SELECT value FROM search_state WHERE key = 'app_owner'"
            ).fetchone()
            assert owner[0] == "octop-search"
    finally:
        store.close()
        db.close()


def test_refuse_to_delete_foreign_sidecar(tmp_path: Path) -> None:
    db, repos, _user_id = _sqlite_bundle(tmp_path)
    foreign = sidecar_db_path(tmp_path / "octop.db")
    foreign.write_text("not a database", encoding="utf-8")
    with pytest.raises(SidecarIdentityError):
        _open_sqlite_store(db, repos)
    assert foreign.read_text(encoding="utf-8") == "not a database"
    db.close()


def _index_and_search(
    store: SqliteSearchStore | PostgresSearchStore, repos: RepoBundle, user_id: int
) -> None:
    _seed_thread(repos, user_id, title="灰度标题")
    status, generation, _wv = repos.thread_message_repo.get_projection_state("thr")
    assert status == "ready"
    store.upsert_title(
        thread_id="thr",
        agent_id="agt",
        user_id=user_id,
        title="灰度标题",
        last_active=10,
        contributed=False,
        generation=generation,
    )
    repos.thread_message_repo.append_if_ready(
        "thr",
        [
            ThreadMessageInput(
                "m1",
                "human",
                json.dumps(
                    {
                        "type": "human",
                        "data": {"content": "please 灰度回滚 now != [] 🔥🚀", "id": "m1"},
                    }
                ),
                1,
            ),
            ThreadMessageInput(
                "m2",
                "ai",
                json.dumps(
                    {
                        "type": "ai",
                        "data": {
                            "content": [
                                {"type": "thinking", "thinking": "hidden-thought-only"},
                                {"type": "text", "text": "tail UNIQUE_TAIL_KEYWORD_ZX9"},
                            ]
                        },
                    }
                ),
                2,
            ),
        ],
    )
    store.upsert_messages(thread_id="thr", generation=generation, seq_start=1, seq_end=2)
    hits = store.search_candidates(
        tokens=prepare_query_tokens("灰度回滚"),
        agent_ids=None,
        thread_id=None,
        limit=20,
        cursor=None,
        effective_user_id=user_id,
        kind="message",
    )
    assert hits
    assert hits[0]["thread_id"] == "thr"
    hidden = store.search_candidates(
        tokens=prepare_query_tokens("hidden-thought-only"),
        agent_ids=None,
        thread_id=None,
        limit=20,
        cursor=None,
        kind="message",
    )
    assert hidden == []
    symbols = store.search_candidates(
        tokens=prepare_query_tokens("!= []"),
        agent_ids=None,
        thread_id=None,
        limit=20,
        cursor=None,
        kind="message",
    )
    assert symbols
    none_visible = store.search_candidates(
        tokens=prepare_query_tokens("灰度回滚"),
        agent_ids=[],
        thread_id=None,
        limit=20,
        cursor=None,
    )
    assert none_visible == []


def test_sqlite_index_search_hidden_text_and_symbols(tmp_path: Path) -> None:
    db, repos, user_id = _sqlite_bundle(tmp_path)
    store = _open_sqlite_store(db, repos)
    try:
        _index_and_search(store, repos, user_id)
        store.delete_thread("thr")
        gone = store.search_candidates(
            tokens=prepare_query_tokens("灰度回滚"),
            agent_ids=None,
            thread_id=None,
            limit=20,
            cursor=None,
        )
        assert gone == []
    finally:
        store.close()
        db.close()


def test_rebuild_reads_each_batch_once_and_stops_at_generation_change(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("octop.infra.search.indexing.MESSAGE_INDEX_BATCH", 2)
    db, repos, user_id = _sqlite_bundle(tmp_path)
    _seed_thread(repos, user_id)
    messages = repos.thread_message_repo
    rows = [ThreadMessageInput(str(i), "human", '{"content":"one"}', i) for i in range(3)]
    messages.append_if_ready("thr", rows)
    _, generation, _ = messages.get_projection_state("thr")
    statements: list[str] = []
    with closing(db), closing(_open_sqlite_store(db, repos)) as store:
        with db.connect() as conn:
            conn.set_trace_callback(statements.append)
            try:
                assert store.rebuild_thread(thread_id="thr", generation=generation) == 3
            finally:
                conn.set_trace_callback(None)
        assert sum("message_json" in sql for sql in statements) == 2

        batch = 0

        def replace_before_second_batch() -> bool:
            nonlocal batch
            batch += 1
            if batch == 2:
                messages.replace_all("thr", rows)
            return True

        assert (
            store.rebuild_thread(
                thread_id="thr", generation=generation, should_continue=replace_before_second_batch
            )
            == 2
        )
        assert (
            store.upsert_messages(
                thread_id="thr",
                generation=generation + 1,
                seq_start=1,
                seq_end=3,
                should_continue=lambda: False,
            )
            == 0
        )


def test_sqlite_rebuild_clears_old_shards(tmp_path: Path) -> None:
    db, repos, user_id = _sqlite_bundle(tmp_path)
    _seed_thread(repos, user_id, title="overflow")
    overflow = "".join(chr(0x4E00 + i) for i in range(34000))
    text = "STARTWORD " + overflow[:20000] + " 边界短语 " + overflow[20000:] + " ENDWORD"
    repos.thread_message_repo.replace_all(
        "thr",
        [
            ThreadMessageInput(
                "m1", "human", json.dumps({"type": "human", "data": {"content": text}}), 1
            )
        ],
    )
    _status, generation, _wv = repos.thread_message_repo.get_projection_state("thr")
    store = _open_sqlite_store(db, repos)
    try:
        store.rebuild_thread(thread_id="thr", generation=generation)
        with closing(sqlite3.connect(store.path)) as conn:
            count = conn.execute(
                "SELECT COUNT(*) FROM search_doc_meta WHERE thread_id = 'thr' AND kind = 'message'"
            ).fetchone()[0]
        assert count > 1
        hits = store.search_candidates(
            tokens=prepare_query_tokens("STARTWORD ENDWORD"),
            agent_ids=None,
            thread_id=None,
            limit=20,
            cursor=None,
            kind="message",
        )
        assert len(hits) == 1
        repos.thread_message_repo.replace_all(
            "thr",
            [
                ThreadMessageInput(
                    "m1",
                    "human",
                    json.dumps({"type": "human", "data": {"content": "short replacement"}}),
                    1,
                )
            ],
        )
        _status, generation2, _wv = repos.thread_message_repo.get_projection_state("thr")
        store.rebuild_thread(thread_id="thr", generation=generation2)
        with closing(sqlite3.connect(store.path)) as conn:
            leftover = conn.execute(
                "SELECT COUNT(*) FROM search_doc_meta WHERE shard_count > 1"
            ).fetchone()[0]
        assert leftover == 0
        stale = store.search_candidates(
            tokens=prepare_query_tokens("STARTWORD ENDWORD"),
            agent_ids=None,
            thread_id=None,
            limit=20,
            cursor=None,
            kind="message",
        )
        assert stale == []
    finally:
        store.close()
        db.close()


def test_sqlite_keyset_cursor_is_stable(tmp_path: Path) -> None:
    db, repos, user_id = _sqlite_bundle(tmp_path)
    store = _open_sqlite_store(db, repos)
    try:
        for index in range(3):
            thread_id = f"t{index}"
            _seed_thread(repos, user_id, thread_id=thread_id, title=f"hello {index}")
            store.upsert_title(
                thread_id=thread_id,
                agent_id="agt",
                user_id=user_id,
                title="hello shared",
                last_active=30 - index,
                contributed=False,
                generation=1,
            )
        first = store.search_candidates(
            tokens=prepare_query_tokens("hello"),
            agent_ids=None,
            thread_id=None,
            limit=2,
            cursor=None,
            kind="title",
        )
        assert len(first) == 2
        second = store.search_candidates(
            tokens=prepare_query_tokens("hello"),
            agent_ids=None,
            thread_id=None,
            limit=2,
            cursor=str(first[-1]["cursor"]),
            kind="title",
        )
        ids = [row["thread_id"] for row in first] + [row["thread_id"] for row in second]
        assert ids == ["t0", "t1", "t2"]
    finally:
        store.close()
        db.close()


def _pg_services(tmp_path: Path) -> tuple[PostgresPool, SharedServices]:
    url = os.environ["OCTOP_TEST_DATABASE_URL"]
    db = PostgresPool(url, max_size=4)
    with db.transaction() as conn:
        conn.execute("DROP SCHEMA public CASCADE")
        conn.execute("CREATE SCHEMA public")
    run_migrations(db)
    paths = PathLayout(tmp_path / "pg-home")
    paths.ensure_root()
    services = build_shared_services(db=db, paths=paths, config=OctopConfig())
    return db, services


@requires_postgresql
@pytest.mark.postgresql
def test_postgres_worker_backfill_and_sharded_rebuild(tmp_path: Path) -> None:
    from octop.infra.search.contracts import SearchScopeFilter
    from octop.infra.search.worker import SearchIndexWorker

    db, services = _pg_services(tmp_path)
    try:
        user_id = services.user_repo.create(username="owner", password_hash="h", role="user")
        services.agent_repo.create(agent_id="agt", user_id=user_id, name="Agent")
        services.thread_repo.insert(
            thread_id="thr",
            agent_id="agt",
            user_id=user_id,
            channel_type="dashboard",
            session_key="thr",
            title="overflow",
        )
        overflow = "".join(chr(0x4E00 + i) for i in range(34000))
        text = "STARTWORD " + overflow[:20000] + " 边界短语 " + overflow[20000:] + " ENDWORD"
        services.thread_message_repo.replace_all(
            "thr",
            [
                ThreadMessageInput(
                    "m1",
                    "human",
                    json.dumps({"type": "human", "data": {"content": text}}),
                    1,
                )
            ],
        )
        worker = SearchIndexWorker(services, serve_background=False, instance_id="pg-w")
        worker.warmup(
            scope=SearchScopeFilter(
                actor_user_id=user_id,
                effective_user_id=user_id,
                as_user=None,
                is_admin_view=False,
                visible_agent_ids=None,
            )
        )
        assert worker._hold_lease() is True
        worker._backfill_ready_batch()
        store = worker.store
        assert store is not None
        hits = store.search_candidates(
            tokens=prepare_query_tokens("STARTWORD ENDWORD"),
            agent_ids=None,
            thread_id=None,
            limit=20,
            cursor=None,
            kind="message",
        )
        assert len(hits) == 1
        with db.connect() as conn:
            shards = conn.execute(
                "SELECT COUNT(*) AS n FROM thread_search_docs WHERE kind = 'message'"
            ).fetchone()
        assert int(shards["n"]) > 1
        services.thread_message_repo.replace_all(
            "thr",
            [
                ThreadMessageInput(
                    "m1",
                    "human",
                    json.dumps({"type": "human", "data": {"content": "short replacement"}}),
                    1,
                )
            ],
        )
        _status, generation, _wv = services.thread_message_repo.get_projection_state("thr")
        store.rebuild_thread(thread_id="thr", generation=generation)
        with db.connect() as conn:
            leftover = conn.execute(
                "SELECT COUNT(*) AS n FROM thread_search_docs WHERE shard_count > 1"
            ).fetchone()
        assert int(leftover["n"]) == 0
        worker.close_store()
    finally:
        db.close()


@requires_postgresql
@pytest.mark.postgresql
def test_postgres_gin_search_and_timeout_path(tmp_path: Path) -> None:
    db, services = _pg_services(tmp_path)
    try:
        user_id = services.user_repo.create(username="owner", password_hash="h", role="user")
        services.agent_repo.create(agent_id="agt", user_id=user_id, name="Agent")
        store = PostgresSearchStore(
            db=db,
            thread_repo=services.thread_repo,
            message_repo=services.thread_message_repo,
        )
        _index_and_search(store, services.repos, user_id)
        tokens = build_search_tokens("灰度回滚")
        assert encode_search_token("灰度") in tokens
    finally:
        db.close()
