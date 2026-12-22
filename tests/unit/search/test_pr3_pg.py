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

from octop.infra.db.pool import PostgresPool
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
    assert [item.thread_id for item in titles.items] == ["p1"]
    body = pg_env["search"].search(
        actor_user_id=pg_env["owner"], query="回滚", scope="conversations"
    )
    assert body.items
    files = pg_env["search"].search(actor_user_id=pg_env["owner"], query="pg-title", scope="files")
    assert files.items[0].filename == "pg-title.txt"
    around = pg_env["search"].history_around(
        actor_user_id=pg_env["owner"],
        agent_id="agt",
        thread_id="p1",
        anchor="msg:pm1",
    )
    assert around.target_anchor_key == "msg:pm1"
    assert around.anchor_stale is False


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
