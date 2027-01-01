from __future__ import annotations

from pathlib import Path

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.thread_messages import ThreadMessageInput, ThreadMessageRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.users import UserRepo


def _repos(tmp_path: Path) -> tuple[SqlitePool, ThreadRepo, ThreadMessageRepo]:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    user_id = UserRepo(db).create(username="u", password_hash="hash", role="user")
    AgentRepo(db).create(agent_id="agt", user_id=user_id, name="Agent")
    return db, ThreadRepo(db), ThreadMessageRepo(db)


def _message(mid: str | None, text: str) -> ThreadMessageInput:
    return ThreadMessageInput(
        message_id=mid,
        role="human",
        message_json=f'{{"text":"{text}"}}',
        created_at=1,
    )


def test_new_thread_projection_appends_and_pages(tmp_path: Path) -> None:
    _db, threads, messages = _repos(tmp_path)
    threads.insert(
        thread_id="thr",
        agent_id="agt",
        user_id=1,
        channel_type="dashboard",
        session_key="sk",
        last_active=0,
    )

    assert messages.projection_status("thr") == "ready"
    assert (
        messages.append_if_ready(
            "thr",
            [_message("m1", "one"), _message("m2", "two"), _message("m3", "three")],
        )
        == 3
    )
    assert messages.append_if_ready("thr", [_message("m3", "replay")]) == 0

    recent, more = messages.page("thr", limit=2)
    older, older_more = messages.page("thr", limit=2, offset=2)
    assert [row.message_id for row in recent] == ["m2", "m3"]
    assert more is True
    assert [row.message_id for row in older] == ["m1"]
    assert older_more is False


def test_recent_json_returns_newest_assistant_messages(tmp_path: Path) -> None:
    _db, threads, messages = _repos(tmp_path)
    threads.insert(
        thread_id="thr",
        agent_id="agt",
        user_id=1,
        channel_type="dashboard",
        session_key="sk",
        last_active=0,
    )
    messages.append_if_ready(
        "thr",
        [
            ThreadMessageInput("h", "human", '{"text":"hi"}', 1),
            ThreadMessageInput("a1", "ai", '{"stamp":"old"}', 2),
            ThreadMessageInput("t", "tool", '{"text":"result"}', 3),
            ThreadMessageInput("a2", "assistant", '{"stamp":"new"}', 4),
        ],
    )
    assert messages.recent_json("thr", roles=("ai", "assistant"), limit=1) == ['{"stamp":"new"}']
    assert messages.recent_json("thr", roles=("ai", "assistant"), limit=2) == [
        '{"stamp":"new"}',
        '{"stamp":"old"}',
    ]


def test_pending_legacy_thread_only_publishes_after_replace(tmp_path: Path) -> None:
    _db, threads, messages = _repos(tmp_path)
    threads.insert(
        thread_id="legacy",
        agent_id="agt",
        user_id=1,
        channel_type="dashboard",
        session_key="legacy-sk",
        last_active=10,
    )
    messages.mark_projection("legacy", "pending")

    assert messages.append_if_ready("legacy", [_message("new", "new")]) == 0
    assert (
        messages.replace_all(
            "legacy",
            [_message("old", "old"), _message("new", "new")],
        )
        == 2
    )
    page, more = messages.page("legacy", limit=25)
    assert messages.projection_status("legacy") == "ready"
    assert [row.message_id for row in page] == ["old", "new"]
    assert more is False


def test_history_page_tracks_questions_outside_and_inside_the_page(tmp_path: Path) -> None:
    _db, threads, messages = _repos(tmp_path)
    threads.insert(
        thread_id="thr", agent_id="agt", user_id=1, channel_type="dashboard", session_key="sk"
    )
    messages.append_if_ready(
        "thr",
        [
            ThreadMessageInput("opening", "ai", "{}", 9),
            ThreadMessageInput("question", "human", "{}", 3),
            ThreadMessageInput("tool-call", "ai", "{}", 2),
            ThreadMessageInput("tool-result", "tool", "{}", 0),
            ThreadMessageInput("answer", "ai", "{}", 1),
            ThreadMessageInput("next", "user", "{}", 1),
            ThreadMessageInput("next-answer", "assistant", "{}", 1),
            ThreadMessageInput(None, "human", "{}", 1),
            ThreadMessageInput("unlinked", "assistant", "{}", 0),
        ],
    )

    def turns(limit: int, offset: int = 0) -> list[tuple[str | None, str | None]]:
        page, _ = messages.page("thr", limit=limit, offset=offset)
        return [(row.message_id, row.turn_user_message_id) for row in page]

    # The question can be the lookahead row, or further back than the lookahead.
    assert turns(3, offset=4) == [
        ("tool-call", "question"),
        ("tool-result", "question"),
        ("answer", "question"),
    ]
    assert turns(1, offset=4) == [("answer", "question")]
    assert turns(5) == [
        ("answer", "question"),
        ("next", "next"),
        ("next-answer", "next"),
        (None, None),
        ("unlinked", None),
    ]
    assert turns(2, offset=7) == [("opening", None), ("question", "question")]
    assert turns(1, offset=9) == []


def test_migration_summary_and_candidates_are_scoped(tmp_path: Path) -> None:
    _db, threads, messages = _repos(tmp_path)
    for thread_id, last_active in (("old-1", 10), ("old-2", 20), ("empty", 0)):
        threads.insert(
            thread_id=thread_id,
            agent_id="agt",
            user_id=1,
            channel_type="dashboard",
            session_key=thread_id,
            last_active=last_active,
        )
    messages.mark_projection("old-1", "pending")
    messages.mark_projection("old-2", "failed", error="boom")

    summary = messages.migration_summary(agent_id="agt", user_id=1)
    candidates = messages.migration_candidates(agent_id="agt", user_id=1, limit=10)

    assert summary.remaining == 2
    assert summary.pending == 1
    assert summary.failed == 1
    assert [(row.thread_id, row.status) for row in candidates] == [
        ("old-2", "failed"),
        ("old-1", "pending"),
    ]
