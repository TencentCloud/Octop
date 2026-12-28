"""PostgreSQL coverage for PR 3 search rechecks. Skips without a dedicated URL."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from tests.support.postgresql import requires_postgresql
from tests.unit.search.fakes import FakeSearchStore, FakeSearchWorker
from tests.unit.search.harness import (
    add_message,
    insert_thread,
    make_search,
    make_services,
    migrate,
    seed_user_agent,
    set_artifacts,
)

from octop.infra.db.pool import PostgresPool, SqlitePool
from octop.infra.search.scope import resolve_search_scope
from octop.infra.search.snapshot import read_snapshot

pytestmark = [requires_postgresql, pytest.mark.postgresql]


def _reset(pool: PostgresPool) -> None:
    with pool.connect() as conn:
        conn.execute("DROP SCHEMA public CASCADE")
        conn.execute("CREATE SCHEMA public")
        conn.execute("GRANT ALL ON SCHEMA public TO CURRENT_USER")
        conn.execute("COMMIT")


@pytest.fixture
def pg_env(tmp_path: Path):
    pool = PostgresPool(os.environ["OCTOP_TEST_DATABASE_URL"])
    try:
        _reset(pool)
        repos = migrate(pool)
        services = make_services(pool, tmp_path)
        owner = seed_user_agent(repos, username="owner", role="user", agent_id="agt")
        store = FakeSearchStore()
        worker = FakeSearchWorker(store)
        search = make_search(services, worker)
        yield {
            "repos": repos,
            "services": services,
            "owner": owner,
            "store": store,
            "worker": worker,
            "search": search,
        }
    finally:
        pool.close()


def test_pg_title_body_files_and_around(pg_env: dict) -> None:
    repos = pg_env["repos"]
    insert_thread(
        repos,
        thread_id="p1",
        agent_id="agt",
        user_id=pg_env["owner"],
        title="pg-title",
        last_active=12,
        store=pg_env["store"],
    )
    add_message(
        repos,
        pg_env["store"],
        thread_id="p1",
        agent_id="agt",
        user_id=pg_env["owner"],
        seq_text="postgres body 回滚",
        last_active=12,
        message_id="pm1",
    )
    set_artifacts(repos.thread_repo, "p1", ["docs/pg-title.txt"])
    pg_env["worker"].warmup(
        scope=resolve_search_scope(pg_env["services"], actor_user_id=pg_env["owner"])
    )
    titles = pg_env["search"].search(
        actor_user_id=pg_env["owner"], query="pg-title", scope="conversations"
    )
    (title,) = titles.items
    assert title.thread_id == "p1" and title.snippet == "pg-title"
    assert (title.role, title.agent_name) == ("title", "Agent agt")
    assert title.msg_seq is None and title.anchor_key is None
    body = pg_env["search"].search(
        actor_user_id=pg_env["owner"], query="回滚", scope="conversations"
    )
    (message,) = body.items
    assert (message.role, message.agent_name) == ("user", "Agent agt")
    assert message.msg_seq == 1 and message.anchor_key == "msg:pm1"
    assert message.snippet == "postgres body 回滚"
    assert [(span.start, span.end) for span in message.highlights] == [(14, 16)]
    files = pg_env["search"].search(actor_user_id=pg_env["owner"], query="pg-title", scope="files")
    assert files.items[0].filename == "pg-title.txt"
    assert files.items[0].producer_agent_name == "Agent agt"
    around = pg_env["search"].history_around(
        actor_user_id=pg_env["owner"],
        agent_id="agt",
        thread_id="p1",
        anchor="msg:pm1",
    )
    assert around.target_anchor_key == "msg:pm1"
    assert around.anchor_stale is False


def test_pg_and_sqlite_flat_pages_and_recent_match(pg_env: dict, tmp_path: Path) -> None:
    def results(env: dict) -> tuple[list, tuple, tuple]:
        repos = env["repos"]
        repos.agent_repo.create(agent_id="team", user_id=env["owner"], name="Team", kind="team")
        for tid, active in (("a", 2), ("b", 2), ("c", 1)):
            agent_id = "team" if tid == "b" else "agt"
            insert_thread(
                repos,
                thread_id=tid,
                agent_id=agent_id,
                user_id=env["owner"],
                title="red sky" if tid == "c" else "other",
                last_active=active,
                store=env["store"],
            )
            for i, text in enumerate(("red and sky", "red sky", "red sky again")):
                add_message(
                    repos,
                    env["store"],
                    thread_id=tid,
                    agent_id=agent_id,
                    user_id=env["owner"],
                    seq_text=text,
                    last_active=active,
                    message_id=f"{tid}{i}",
                )
        with repos.db.transaction() as conn:
            conn.execute("UPDATE thread_messages SET role = 'assistant' WHERE seq = 3")
        set_artifacts(repos.thread_repo, "b", [{"path": "sky.txt", "agent_id": "agt"}])
        env["search"].warmup(actor_user_id=env["owner"])
        result = []
        cursor = None
        for _ in range(4):
            page = env["search"].search(
                actor_user_id=env["owner"], query="red sky", limit=3, cursor=cursor
            )
            assert not page.cursor_stale and not page.scan_pending
            result.append(page.items)
            cursor = page.next_cursor
            if not cursor:
                break
        assert cursor is None
        recent = env["search"].recent(actor_user_id=env["owner"])
        files = env["search"].search(actor_user_id=env["owner"], query="sky", scope="files")
        return result, recent, files.items

    pool = SqlitePool(tmp_path / "compare.db")
    try:
        repos = migrate(pool)
        owner = seed_user_agent(repos, username="owner", role="user", agent_id="agt")
        store = FakeSearchStore()
        search = make_search(make_services(pool, tmp_path), FakeSearchWorker(store))
        sqlite = results({"repos": repos, "owner": owner, "store": store, "search": search})
    finally:
        pool.close()
    assert results(pg_env) == sqlite
    pages, recent, (file,) = sqlite
    assert [(item.thread_id, item.agent_name) for item in recent] == [
        ("b", "Team"),
        ("a", "Agent agt"),
        ("c", "Agent agt"),
    ]
    assert (file.agent_id, file.producer_agent_id, file.producer_agent_name) == (
        "team",
        "agt",
        "Agent agt",
    )
    assert [(item.role, item.agent_name) for item in pages[0]] == [
        ("title", "Agent agt"),
        ("assistant", "Team"),
        ("user", "Team"),
    ]
    assert [[(hit.thread_id, hit.msg_seq) for hit in page] for page in pages] == [
        [("c", None), ("b", 3), ("b", 2)],
        [("a", 3), ("a", 2), ("c", 3)],
        [("c", 2), ("b", 1), ("a", 1)],
        [("c", 1)],
    ]


def test_pg_file_paging_returns_to_newer_threads_in_the_next_tier(pg_env: dict) -> None:
    repos = pg_env["repos"]
    for tid, path in (("a", "log"), ("aa", "recent.log")):
        insert_thread(
            repos, thread_id=tid, agent_id="agt", user_id=pg_env["owner"], title=tid, last_active=2
        )
        set_artifacts(repos.thread_repo, tid, [path])
    search = pg_env["search"].search
    args = {"actor_user_id": pg_env["owner"], "query": "log", "scope": "files", "limit": 1}
    first = search(**args)
    assert [hit.filename for hit in first.items] == ["log"]
    assert first.next_cursor
    last = search(**args, cursor=first.next_cursor)
    assert [hit.filename for hit in last.items] == ["recent.log"]
    assert last.next_cursor is None


def test_pg_repeatable_read_snapshot(pg_env: dict) -> None:
    repos = pg_env["repos"]
    insert_thread(
        repos,
        thread_id="iso",
        agent_id="agt",
        user_id=pg_env["owner"],
        title="untitled",
        last_active=3,
        store=pg_env["store"],
    )
    db = repos.db
    with read_snapshot(db) as snap:
        isolation = snap.execute("SHOW transaction_isolation").fetchone()[0]
        assert str(isolation).lower() == "repeatable read"
        first = snap.execute("SELECT title FROM threads WHERE thread_id = ?", ("iso",)).fetchone()[
            0
        ]
        with db.transaction() as tx:
            tx.execute("UPDATE threads SET title = ? WHERE thread_id = ?", ("changed", "iso"))
        second = snap.execute("SELECT title FROM threads WHERE thread_id = ?", ("iso",)).fetchone()[
            0
        ]
        assert first == "untitled"
        assert second == "untitled"
