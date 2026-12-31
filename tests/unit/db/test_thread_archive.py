"""Unit tests for thread archive persistence, SQL filtering, and migration repair."""

from __future__ import annotations

from pathlib import Path

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.sessions import SessionRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.db.repos.workspaces import WorkspaceRepo
from octop.infra.gateway.threads import ThreadRegistry


def _setup(tmp_path: Path):
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    uid = UserRepo(db).create(username="alice", password_hash="h", role="user")
    AgentRepo(db).create(agent_id="bot1", user_id=uid, name="Bot 1")
    return db, uid, SessionRepo(db), ThreadRepo(db), WorkspaceRepo(db)


def test_v35_migration_adds_archived_at_column_and_index(tmp_path: Path) -> None:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    with db.connect() as conn:
        cols = {str(r["name"]) for r in conn.execute("PRAGMA table_info(threads)").fetchall()}
        idxs = {str(r["name"]) for r in conn.execute("PRAGMA index_list(threads)").fetchall()}
    assert "archived_at" in cols
    assert "idx_threads_user_archived" in idxs

    # Running migrations again stays idempotent.
    run_migrations(db)
    with db.connect() as conn:
        cols_after = {str(r["name"]) for r in conn.execute("PRAGMA table_info(threads)").fetchall()}
    assert "archived_at" in cols_after


def test_set_archived_clears_pin_and_preserves_gc_lists(tmp_path: Path) -> None:
    db, uid, sessions, threads, _ws = _setup(tmp_path)
    sk = ThreadRegistry.dashboard_key(agent_id="bot1", user_id=uid)
    threads.insert(
        thread_id="thr_1",
        agent_id="bot1",
        user_id=uid,
        channel_type="dashboard",
        session_key=sk,
        title="Important",
        last_active=100,
    )
    threads.set_pinned("thr_1", True)
    assert threads.get("thr_1").pinned is True  # type: ignore[union-attr]

    ts1 = threads.set_archived("thr_1", True)
    assert ts1 is not None and ts1 > 0
    row = threads.get("thr_1")
    assert row is not None
    assert row.archived is True
    assert row.archived_at == ts1
    assert row.pinned is False

    # Re-archiving is idempotent and keeps the original archived_at timestamp.
    ts2 = threads.set_archived("thr_1", True)
    assert ts2 == ts1

    # GC / ownership helpers MUST continue returning archived threads.
    assert "thr_1" in threads.list_ids_for_agent("bot1")
    assert ("bot1", "thr_1") in threads.list_for_user(uid)
    assert "thr_1" in threads.list_by_thread_ids(["thr_1"])
    assert threads.latest_user_activity("bot1") == 100

    # Sidebar / recency helpers exclude archived threads.
    assert threads.list_threads_for_user(uid, archived="active") == []
    assert [r.thread_id for r in threads.list_threads_for_user(uid, archived="archived")] == [
        "thr_1"
    ]
    assert threads.latest_activity_by_agent(uid, ["bot1"]) == {}
    assert threads.latest_active_for_session(session_key=sk) is None

    # touch_last_active wakes an archived thread automatically.
    threads.touch_last_active("thr_1")
    woken = threads.get("thr_1")
    assert woken is not None and woken.archived is False and woken.archived_at is None

    # Explicit unarchive also clears archived_at.
    threads.set_archived("thr_1", True)
    assert threads.unarchive_if_archived("thr_1") is True
    assert threads.unarchive_if_archived("thr_1") is False
    assert threads.get("thr_1").archived is False  # type: ignore[union-attr]


def test_sql_filter_prevents_limit_truncation(tmp_path: Path) -> None:
    _db, uid, _sessions, threads, _ws = _setup(tmp_path)
    sk = ThreadRegistry.dashboard_key(agent_id="bot1", user_id=uid)
    # Create one older active thread and 10 newer archived threads.
    threads.insert(
        thread_id="thr_active",
        agent_id="bot1",
        user_id=uid,
        channel_type="dashboard",
        session_key=sk,
        title="Active",
        last_active=10,
    )
    for i in range(10):
        tid = f"thr_arch_{i}"
        threads.insert(
            thread_id=tid,
            agent_id="bot1",
            user_id=uid,
            channel_type="dashboard",
            session_key=sk,
            title=f"Archived {i}",
            last_active=100 + i,
        )
        threads.set_archived(tid, True)

    active = threads.list_threads_for_user(uid, limit=3, archived="active")
    assert [r.thread_id for r in active] == ["thr_active"]
    by_agent = threads.list_by_agent_user(agent_id="bot1", user_id=uid, limit=3, archived="active")
    assert [r.thread_id for r in by_agent] == ["thr_active"]
    visible = threads.list_visible(agent_id="bot1", user_id=uid, limit=3, archived="active")
    assert [r.thread_id for r in visible] == ["thr_active"]


def test_archived_counts_and_scoped_pagination(tmp_path: Path) -> None:
    _db, uid, _sessions, threads, ws_repo = _setup(tmp_path)
    ws1, _ = ws_repo.create(user_id=uid, path=str(tmp_path / "p1"), title="P1")
    ws2, _ = ws_repo.create(user_id=uid, path=str(tmp_path / "p2"), title="P2")

    # Project thread (decoupled ws_* agent_id)
    threads.insert(
        thread_id="thr_ws1",
        agent_id=ws1.workspace_id,
        user_id=uid,
        channel_type="dashboard",
        session_key=f"{ws1.workspace_id}:dashboard:{uid}:dm",
        title="Alpha fix",
        last_active=10,
    )
    threads.set_workspace("thr_ws1", workspace_id=ws1.workspace_id)
    threads.set_archived("thr_ws1", True)

    # Bot thread bound to active ws2 (counts under ws2, not bot1)
    threads.insert(
        thread_id="thr_ws2_bot",
        agent_id="bot1",
        user_id=uid,
        channel_type="dashboard",
        session_key=f"bot1:dashboard:{uid}:dm",
        title="Beta plan",
        last_active=20,
    )
    threads.set_workspace("thr_ws2_bot", workspace_id=ws2.workspace_id)
    threads.set_archived("thr_ws2_bot", True)

    # Standalone bot thread
    threads.insert(
        thread_id="thr_bot",
        agent_id="bot1",
        user_id=uid,
        channel_type="dashboard",
        session_key=f"bot1:dashboard:{uid}:dm",
        title="Bot alpha chat",
        last_active=30,
    )
    threads.set_archived("thr_bot", True)

    # Empty archived thread should be excluded from counts and list.
    threads.insert(
        thread_id="thr_empty",
        agent_id="bot1",
        user_id=uid,
        channel_type="dashboard",
        session_key=f"bot1:dashboard:{uid}:dm",
        title=None,
        last_active=0,
    )
    threads.set_archived("thr_empty", True)

    active_ids = {ws1.workspace_id, ws2.workspace_id}
    all_rows, all_total = threads.list_archived_for_user(uid, active_workspace_ids=active_ids)
    assert all_total == 3
    assert {r.thread_id for r in all_rows} == {"thr_ws1", "thr_ws2_bot", "thr_bot"}

    ws_rows, ws_total = threads.list_archived_for_user(
        uid, active_workspace_ids=active_ids, scope="workspace"
    )
    assert ws_total == 2
    assert {r.thread_id for r in ws_rows} == {"thr_ws1", "thr_ws2_bot"}

    bot_rows, bot_total = threads.list_archived_for_user(
        uid, active_workspace_ids=active_ids, scope="bot", agent_id="bot1"
    )
    assert bot_total == 1
    assert [r.thread_id for r in bot_rows] == ["thr_bot"]

    q_rows, q_total = threads.list_archived_for_user(
        uid, active_workspace_ids=active_ids, q="alpha"
    )
    assert q_total == 2
    assert {r.thread_id for r in q_rows} == {"thr_ws1", "thr_bot"}

    # Pagination
    page1, total_p = threads.list_archived_for_user(
        uid, active_workspace_ids=active_ids, limit=2, offset=0
    )
    page2, _ = threads.list_archived_for_user(
        uid, active_workspace_ids=active_ids, limit=2, offset=2
    )
    assert total_p == 3
    assert len(page1) == 2 and len(page2) == 1
    assert {r.thread_id for r in page1 + page2} == {"thr_ws1", "thr_ws2_bot", "thr_bot"}

    # Raw group counts
    groups = threads.archived_counts_by_group(uid)
    assert (ws1.workspace_id, ws1.workspace_id, 1) in groups
    assert (ws2.workspace_id, "bot1", 1) in groups
    assert (None, "bot1", 1) in groups


def test_registry_archive_unbinds_virtual_session_only(tmp_path: Path) -> None:
    _db, uid, sessions, threads, _ws = _setup(tmp_path)
    registry = ThreadRegistry(session_repo=sessions, thread_repo=threads)
    dash_sk = ThreadRegistry.dashboard_key(agent_id="bot1", user_id=uid)
    im_sk = ThreadRegistry.make_key(agent_id="bot1", channel_type="feishu", channel_subject_id="u1")

    threads.insert(
        thread_id="thr_shared",
        agent_id="bot1",
        user_id=uid,
        channel_type="feishu",
        session_key=im_sk,
        title="Room",
        last_active=50,
    )
    sessions.upsert(
        session_key=dash_sk,
        agent_id="bot1",
        user_id=uid,
        channel_type="dashboard",
        chat_type="dm",
        thread_id="thr_shared",
    )
    sessions.upsert(
        session_key=im_sk,
        agent_id="bot1",
        user_id=uid,
        channel_type="feishu",
        chat_type="dm",
        thread_id="thr_shared",
        channel_id="ch-1",
    )
    sessions.increment_unread(dash_sk, delta=3)
    sessions.increment_unread(im_sk, delta=2)

    registry.set_archived("thr_shared", True, user_id=uid)
    assert sessions.get(dash_sk) is None
    assert registry.get_bound_thread_id(dash_sk) is None
    im_row = sessions.get(im_sk)
    assert im_row is not None
    assert im_row.unread_count == 0
