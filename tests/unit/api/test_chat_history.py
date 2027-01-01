"""Unit tests for thread list/history HTTP helpers."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, call

import pytest
from langchain_core.messages import HumanMessage
from octop_gateway.models import ChannelSubject, InboundMessage, TextContent

from octop.api.routers.chat import history as history_mod
from octop.api.routers.chat.serialize import (
    HISTORY_DEFAULT_LIMIT,
    HISTORY_MAX_LIMIT,
    _clamp_history_limit,
    _isolated_sqlite_checkpoint_messages,
    _load_checkpoint_messages,
    _slice_message_page,
)
from octop.infra.db.repos.thread_messages import (
    ThreadProjectionCandidate,
    ThreadProjectionSummary,
)
from octop.infra.db.repos.threads import ThreadRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.threads import thread_row_has_messages
from octop.infra.gateway.ws import WS_CHANNEL_ID, WebSocketChannel, WebSocketHub


def test_clamp_history_limit() -> None:
    assert _clamp_history_limit(0) == 1
    assert _clamp_history_limit(25) == 25
    assert _clamp_history_limit(999) == HISTORY_MAX_LIMIT


def test_slice_message_page_recent() -> None:
    raw = [f"m{i}" for i in range(10)]
    page, has_more = _slice_message_page(raw, limit=3, offset=0)
    assert page == ["m7", "m8", "m9"]
    assert has_more is True


def test_slice_message_page_older() -> None:
    raw = [f"m{i}" for i in range(10)]
    page, has_more = _slice_message_page(raw, limit=3, offset=3)
    assert page == ["m4", "m5", "m6"]
    assert has_more is True


def test_slice_message_page_exhausted() -> None:
    raw = [f"m{i}" for i in range(5)]
    page, has_more = _slice_message_page(raw, limit=25, offset=0)
    assert page == raw
    assert has_more is False


def test_slice_message_page_long_thread_no_gaps_or_overlaps() -> None:
    """Pages from newest to oldest must cover each message exactly once."""
    raw = [f"m{i}" for i in range(100)]
    limit = 25
    offset = 0
    collected: list[str] = []
    while True:
        page, has_more = _slice_message_page(raw, limit=limit, offset=offset)
        assert page
        collected = page + collected
        if not has_more:
            break
        offset += limit
    assert collected == raw


def test_isolated_sqlite_history_supports_pypi_memory_0_9_7(tmp_path: Path) -> None:
    from langchain_core.messages import AIMessage
    from langgraph.checkpoint.base import empty_checkpoint
    from octop_memory import Memory

    db_path = tmp_path / "checkpoint.db"
    memory = Memory(
        "agent_test",
        backend="sqlite",
        backend_config={"db_path": str(db_path)},
    )
    checkpoint = empty_checkpoint()
    checkpoint["channel_values"] = {
        "messages": [HumanMessage(content="hi", id="u1"), AIMessage(content="ok", id="a1")]
    }
    checkpoint["channel_versions"] = {"messages": 1}
    memory.put(
        {"configurable": {"thread_id": "thr", "checkpoint_ns": ""}},
        checkpoint,
        {},
        {"messages": 1},
    )
    # Prove the migration opens its own read-only connection rather than using
    # octop-memory 0.9.7's live synchronous saver connection.
    memory._checkpointer.conn.close()
    try:
        harness = SimpleNamespace(_checkpointer_instance=memory)
        messages = _isolated_sqlite_checkpoint_messages(harness, "thr")
    finally:
        memory._backend.close()

    assert messages is not None
    assert [message.id for message in messages] == ["u1", "a1"]


def test_isolated_history_replays_delta_after_seed(tmp_path: Path) -> None:
    from langchain_core.messages import AIMessage
    from langgraph.checkpoint.base import empty_checkpoint
    from langgraph.checkpoint.sqlite import SqliteSaver

    path = tmp_path / "delta.sqlite"
    with SqliteSaver.from_conn_string(str(path)) as saver:
        seed = empty_checkpoint()
        seed["channel_values"]["messages"] = [HumanMessage(id="user", content="question")]
        seed["channel_versions"]["messages"] = 1
        parent = saver.put({"configurable": {"thread_id": "t", "checkpoint_ns": ""}}, seed, {}, {})
        saver.put_writes(parent, [("messages", [AIMessage(id="reply", content="answer")])], "task")
        child = empty_checkpoint()
        child["channel_versions"]["messages"] = 2
        saver.put(parent, child, {}, {})
        assert "messages" not in child["channel_values"]
    harness = SimpleNamespace(
        _checkpointer_instance=SimpleNamespace(_backend=SimpleNamespace(_db_path=path))
    )
    messages = _isolated_sqlite_checkpoint_messages(harness, "t")
    assert messages is not None
    assert [msg.id for msg in messages] == ["user", "reply"]
    assert _isolated_sqlite_checkpoint_messages(harness, "different-thread") == []


@pytest.mark.parametrize("warm_cache", [False, True])
def test_isolated_history_reads_compact_checkpoint_with_closed_live_connection(
    tmp_path: Path, warm_cache: bool
) -> None:
    compact = pytest.importorskip("octop_memory.storage.backends.sqlite_checkpoint")
    from langgraph.checkpoint.base import empty_checkpoint

    path = tmp_path / "compact.sqlite"
    conn = sqlite3.connect(path, check_same_thread=False)
    saver = compact.CompactSqliteSaver(conn)
    cp = empty_checkpoint()
    cp["channel_values"] = {
        "messages": [HumanMessage(content="saved", id="u1")],
        "memory_contents": {"AGENTS.md": "instructions" * 1000},
    }
    cp["channel_versions"] = {"messages": 1, "memory_contents": 1}
    cfg = saver.put({"configurable": {"thread_id": "thr", "checkpoint_ns": ""}}, cp, {}, {})
    assert conn.execute("SELECT type FROM checkpoints").fetchone()[0] == compact.FORMAT
    if warm_cache:
        saver.get_tuple(cfg)
    conn.close()
    harness = SimpleNamespace(
        _checkpointer_instance=SimpleNamespace(
            _backend=SimpleNamespace(_db_path=path), _checkpointer=saver
        )
    )
    messages = _isolated_sqlite_checkpoint_messages(harness, "thr")
    assert messages is not None
    assert [message.id for message in messages] == ["u1"]


def test_thread_row_has_messages_uses_title_or_last_active() -> None:
    empty = ThreadRow(
        id=1,
        thread_id="thr_empty",
        agent_id="agt",
        user_id=1,
        channel_type="dashboard",
        session_key="sk",
        title=None,
        last_active=0,
        created_at=100,
    )
    assert thread_row_has_messages(empty) is False

    titled = ThreadRow(
        id=2,
        thread_id="thr_titled",
        agent_id="agt",
        user_id=1,
        channel_type="dashboard",
        session_key="sk",
        title="hello",
        last_active=0,
        created_at=100,
    )
    assert thread_row_has_messages(titled) is True

    active = ThreadRow(
        id=3,
        thread_id="thr_active",
        agent_id="agt",
        user_id=1,
        channel_type="dashboard",
        session_key="sk",
        title=None,
        last_active=200,
        created_at=100,
    )
    assert thread_row_has_messages(active) is True


@pytest.mark.asyncio
async def test_list_threads_derives_has_messages_from_db() -> None:
    rows = [
        ThreadRow(
            id=1,
            thread_id="thr_empty",
            agent_id="agt_1",
            user_id=1,
            channel_type="dashboard",
            session_key="sk",
            title=None,
            last_active=0,
            created_at=1,
        ),
        ThreadRow(
            id=2,
            thread_id="thr_used",
            agent_id="agt_1",
            user_id=1,
            channel_type="dashboard",
            session_key="sk2",
            title="hello",
            last_active=5,
            created_at=1,
        ),
    ]
    thread_registry = MagicMock()
    thread_registry.list_visible_threads.return_value = rows
    thread_registry.get_bound_thread_id.return_value = None
    thread_registry.unread_counts_for_threads.return_value = {"thr_used": 3}

    server = MagicMock()
    agent_row = MagicMock(user_id=1)
    server.app_runtime.agent_registry.get_row.return_value = agent_row
    server.app_runtime.agent_registry.get_agent.side_effect = AssertionError(
        "list_threads must not touch harness"
    )
    server.app_runtime.gateway.thread_registry = thread_registry
    server.app_runtime.gateway.ws_hub.is_turn_active.side_effect = lambda tid: tid == "thr_used"
    server.app_runtime.gateway.processor.hitl_coordinator.store.pending_thread_ids.return_value = (
        frozenset({"thr_empty"})
    )

    user = MagicMock(id=1, is_admin=False)

    out = await history_mod.list_threads("agt_1", limit=10, user=user, server=server)

    assert len(out) == 2
    assert out[0]["has_messages"] is False
    assert out[0]["turn_active"] is False
    assert out[0]["awaiting_user"] is True
    assert out[1]["has_messages"] is True
    assert out[1]["turn_active"] is True
    assert out[1]["awaiting_user"] is False
    assert out[0]["unread_count"] == 0
    assert out[1]["unread_count"] == 3


@pytest.mark.asyncio
async def test_ready_empty_history_paginates_only_this_threads_transcript(tmp_path: Path) -> None:
    server = MagicMock()
    registry = server.app_runtime.agent_registry
    registry.workspace_for_agent.return_value = None
    registry.resolve_workspace_dir.return_value = tmp_path
    registry.get_config.return_value = {"system_files_path": ".octop"}
    server.app_runtime.gateway.thread_registry.get_thread.return_value = MagicMock(
        agent_id="agt",
        user_id=1,
        created_at=1,
        last_active=10,
        artifacts=(),
    )
    repo = server.services.thread_message_repo
    repo.projection_status.return_value = "ready"
    repo.page.return_value = ([], False)
    repo.head.return_value = 0
    sessions = tmp_path / ".octop" / "sessions"
    sessions.mkdir(parents=True)
    records = [
        {"thread_id": "wanted", "role": "user", "content": "first"},
        {"thread_id": "other", "role": "user", "content": "private"},
        {"role": "user", "content": "unattributed"},
        {"thread_id": "wanted", "role": "assistant", "content": "second"},
    ]
    for record in records:
        record["ts"] = "1970-01-01T00:00:08Z"
    (sessions / "one.jsonl").write_text("\n".join(map(json.dumps, records)), encoding="utf-8")
    kwargs = {"user": MagicMock(id=1), "server": server}
    first = await history_mod.get_thread_history("agt", "wanted", limit=1, **kwargs)
    older = await history_mod.get_thread_history("agt", "wanted", limit=1, offset=1, **kwargs)
    assert [msg["content"][0]["text"] for msg in first["messages"]] == ["second"]
    assert [msg["content"][0]["text"] for msg in older["messages"]] == ["first"]
    assert first["has_more"] and not older["has_more"]
    repo.head.return_value = 2
    assert not (await history_mod.get_thread_history("agt", "wanted", offset=2, **kwargs))[
        "messages"
    ]


@pytest.mark.asyncio
async def test_get_thread_history_returns_has_more(monkeypatch: pytest.MonkeyPatch) -> None:
    server = MagicMock()
    row = MagicMock(agent_id="agt_1", user_id=1, artifacts=())
    server.app_runtime.gateway.thread_registry.get_thread.return_value = row

    server.services.thread_message_repo.projection_status.return_value = "ready"
    monkeypatch.setattr(
        history_mod,
        "_load_projected_thread_messages",
        MagicMock(return_value=([{"role": "user", "content": "hi"}], True)),
    )
    out = await history_mod.get_thread_history(
        "agt_1",
        "thr_1",
        limit=HISTORY_DEFAULT_LIMIT,
        offset=0,
        user=MagicMock(id=1),
        server=server,
    )

    assert out["has_more"] is True
    assert out["limit"] == HISTORY_DEFAULT_LIMIT
    assert out["offset"] == 0
    assert out["messages"][0]["role"] == "user"
    assert out["history_loading"] is False


@pytest.mark.asyncio
async def test_get_legacy_history_enqueues_without_reading_checkpoint(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    server = MagicMock()
    row = MagicMock(agent_id="agt_1", user_id=1, artifacts=())
    server.app_runtime.gateway.thread_registry.get_thread.return_value = row
    server.services.thread_message_repo.projection_status.return_value = "pending"
    server.app_runtime.gateway.history_backfill.enqueue.return_value = True
    load_projection = MagicMock(side_effect=AssertionError("must not read projection yet"))
    monkeypatch.setattr(history_mod, "_load_projected_thread_messages", load_projection)

    out = await history_mod.get_thread_history(
        "agt_1",
        "thr_legacy",
        user=MagicMock(id=1),
        server=server,
    )

    assert out["messages"] == []
    assert out["history_loading"] is True
    assert out["history_status"] == "queued"
    server.app_runtime.gateway.history_backfill.enqueue.assert_called_once()
    load_projection.assert_not_called()


@pytest.mark.asyncio
async def test_history_migration_status_is_scoped_to_effective_user() -> None:
    server = MagicMock()
    server.services.thread_message_repo.migration_summary.return_value = ThreadProjectionSummary(
        pending=2, queued=1, running=1, failed=3
    )
    server.services.thread_message_repo.migration_active_thread_ids.return_value = ["thr_live"]
    queue = server.app_runtime.gateway.history_backfill
    queue.contains.return_value = True
    queue.available_slots = 10
    user = MagicMock(id=7, is_admin=False)

    out = await history_mod.get_history_migration_status(
        "agt_1",
        user=user,
        server=server,
    )

    assert out == {
        "remaining": 7,
        "pending": 2,
        "queued": 1,
        "running": 1,
        "failed": 3,
        "processing": True,
        "agent_busy": False,
        "can_start": True,
    }
    server.services.thread_message_repo.migration_summary.assert_called_once_with(
        agent_id="agt_1",
        user_id=7,
    )


@pytest.mark.asyncio
async def test_start_history_migration_queues_bounded_candidates() -> None:
    server = MagicMock()
    queue = server.app_runtime.gateway.history_backfill
    queue.available_slots = 2
    queue.active_jobs = 0
    queue.enqueue.return_value = True
    repo = server.services.thread_message_repo
    repo.migration_candidates.return_value = [
        ThreadProjectionCandidate(thread_id="thr_a", status="pending"),
        ThreadProjectionCandidate(thread_id="thr_b", status="failed"),
    ]
    repo.migration_summary.return_value = ThreadProjectionSummary(queued=2)
    repo.migration_active_thread_ids.return_value = ["thr_a", "thr_b"]
    queue.contains.side_effect = [False, False, True, True]
    user = MagicMock(id=7, is_admin=False)
    server.app_runtime.agent_registry.ensure_expert_runtime = AsyncMock()

    out = await history_mod.start_history_migration(
        "agt_1",
        user=user,
        server=server,
    )

    assert out["accepted"] == 2
    assert out["remaining"] == 2
    repo.migration_candidates.assert_called_once_with(agent_id="agt_1", user_id=7, limit=2)
    assert repo.mark_projection.call_args_list == [
        call("thr_a", "queued"),
        call("thr_b", "queued"),
    ]
    assert queue.enqueue.call_count == 2


@pytest.mark.asyncio
async def test_history_migration_waits_while_agent_is_active() -> None:
    server = MagicMock()
    server.app_runtime.agent_registry.is_agent_active.return_value = True
    server.services.thread_message_repo.migration_summary.return_value = ThreadProjectionSummary(
        pending=1
    )
    server.services.thread_message_repo.migration_active_thread_ids.return_value = []
    server.app_runtime.gateway.history_backfill.available_slots = 10
    server.app_runtime.gateway.history_backfill.contains.return_value = False
    row = MagicMock(agent_id="agt_1", user_id=7, artifacts=())
    server.app_runtime.gateway.thread_registry.get_thread.return_value = row
    server.services.thread_message_repo.projection_status.return_value = "pending"
    user = MagicMock(id=7, is_admin=False)

    status = await history_mod.get_history_migration_status(
        "agt_1",
        user=user,
        server=server,
    )
    history = await history_mod.get_thread_history(
        "agt_1",
        "thr_legacy",
        user=user,
        server=server,
    )

    assert status["agent_busy"] is True
    assert status["can_start"] is False
    assert history["history_status"] == "pending"
    server.app_runtime.gateway.history_backfill.enqueue.assert_not_called()


@pytest.mark.asyncio
async def test_backfill_requeues_thread_when_agent_became_busy() -> None:
    server = MagicMock()
    registry = server.app_runtime.agent_registry
    registry.try_begin_history_backfill.return_value = False

    await history_mod._backfill_thread_projection(
        server,
        "agt_1",
        "thr_legacy",
        user=MagicMock(id=7),
    )

    server.services.thread_message_repo.mark_projection.assert_called_once_with(
        "thr_legacy", "pending"
    )
    registry.get_agent.assert_not_called()


@pytest.mark.asyncio
async def test_load_checkpoint_messages_paginates_with_aget_history() -> None:
    full = [HumanMessage(content=f"m{i}", id=f"id-{i}") for i in range(60)]

    class Harness:
        async def aget_history(self, thread_id: str, *, limit: int = 50) -> list[Any]:
            return full[-limit:]

    harness = Harness()
    page0, more0 = await _load_checkpoint_messages(harness, "thr", limit=25, offset=0)
    page1, more1 = await _load_checkpoint_messages(harness, "thr", limit=25, offset=25)
    page2, more2 = await _load_checkpoint_messages(harness, "thr", limit=25, offset=50)

    assert [m.content for m in page0] == [f"m{i}" for i in range(35, 60)]
    assert more0 is True
    assert [m.content for m in page1] == [f"m{i}" for i in range(10, 35)]
    assert more1 is True
    assert [m.content for m in page2] == [f"m{i}" for i in range(0, 10)]
    assert more2 is False


def _delete_server(hub: WebSocketHub) -> tuple[MagicMock, MagicMock]:
    server = MagicMock()
    agent_row = MagicMock()
    agent_row.user_id = 1
    agent_row.is_shared = 0
    server.app_runtime.agent_registry.get_row.return_value = agent_row
    thread = MagicMock()
    thread.agent_id = "agt_1"
    thread.user_id = 1
    server.app_runtime.gateway.thread_registry.get_thread.return_value = thread
    server.app_runtime.gateway.ws_hub = hub
    server.app_runtime.agent_registry.delete_thread_checkpoint = AsyncMock()
    server.app_runtime.trajectory_service = None
    user = MagicMock()
    user.id = 1
    user.is_admin = False
    return server, user


@pytest.mark.asyncio
async def test_delete_thread_rejects_active_turn() -> None:
    hub = WebSocketHub()
    hub.mark_turn_active("thr_1")
    server, user = _delete_server(hub)

    with pytest.raises(OctopError) as raised:
        await history_mod.delete_thread("agt_1", "thr_1", compact=None, user=user, server=server)

    assert raised.value.code is ErrorCode.THREAD_TURN_ACTIVE
    assert raised.value.status == 409
    server.app_runtime.agent_registry.delete_thread_checkpoint.assert_not_awaited()
    server.app_runtime.gateway.thread_registry.delete_thread.assert_not_called()


@pytest.mark.asyncio
async def test_delete_thread_without_compact_returns_204_when_idle() -> None:
    hub = WebSocketHub()
    server, user = _delete_server(hub)

    response = await history_mod.delete_thread(
        "agt_1", "thr_1", compact=None, user=user, server=server
    )

    assert response.status_code == 204
    server.app_runtime.agent_registry.delete_thread_checkpoint.assert_awaited_once_with(
        "agt_1", "thr_1"
    )
    server.app_runtime.gateway.thread_registry.delete_thread.assert_called_once_with("thr_1")


@pytest.mark.asyncio
async def test_delete_thread_compact_false_does_not_vacuum() -> None:
    hub = WebSocketHub()
    server, user = _delete_server(hub)

    response = await history_mod.delete_thread(
        "agt_1", "thr_1", compact=False, user=user, server=server
    )

    assert response.status_code == 200
    assert json.loads(response.body) == {"compacted": False, "scheduled": False}
    server.app_runtime.agent_registry.delete_thread_checkpoint.assert_awaited_once_with(
        "agt_1", "thr_1", reclaim=False
    )
    server.app_runtime.gateway.thread_registry.delete_thread.assert_called_once_with("thr_1")
    server.app_runtime.agent_registry.schedule_store_reclaim.assert_not_called()
    server.app_runtime.agent_registry.compact_agent_database.assert_not_called()


@pytest.mark.asyncio
async def test_turn_exception_clears_flag_so_delete_is_not_stuck() -> None:
    hub = WebSocketHub()

    class _Boom:
        async def iter_turn_chunks(self, _msg: InboundMessage):
            yield {"type": "token", "content": "partial"}
            raise RuntimeError("boom")

    channel = WebSocketChannel(_Boom(), hub=hub)  # type: ignore[arg-type]

    async def _capture(_frame: dict[str, Any]) -> None:
        return None

    hub.register("conn-1", _capture)
    message = InboundMessage(
        channel_id=WS_CHANNEL_ID,
        channel_type="dashboard",
        tenant_id="agt_1",
        channel_subject=ChannelSubject(subject_id="1"),
        content=[TextContent(text="hi")],
        metadata={"ws_connection_id": "conn-1", "session_key": "sk", "thread_id": "thr_1"},
    )
    await channel.handle_inbound(message)
    assert hub.is_turn_active("thr_1") is False

    server, user = _delete_server(hub)
    response = await history_mod.delete_thread(
        "agt_1", "thr_1", compact=None, user=user, server=server
    )
    assert response.status_code == 204
    server.app_runtime.agent_registry.delete_thread_checkpoint.assert_awaited_once_with(
        "agt_1", "thr_1"
    )


@pytest.mark.asyncio
async def test_non_owner_cannot_change_shared_thread_settings(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers.chat.models import RenameThreadBody

    monkeypatch.setattr(history_mod, "require_agent_row", lambda *_a, **_k: MagicMock())
    server = MagicMock()
    server.app_runtime.gateway.thread_registry.get_thread.return_value = MagicMock(
        agent_id="agt_1",
        user_id=1,
        contributed=True,
    )
    body = RenameThreadBody(model_ref="prov/model")

    with pytest.raises(OctopError) as exc:
        await history_mod.patch_thread(
            "agt_1",
            "thr",
            body,
            user=MagicMock(id=2, is_admin=False),
            server=server,
        )

    assert exc.value.code == ErrorCode.FORBIDDEN


def test_history_authors_keep_the_sender() -> None:
    class _User:
        def __init__(self, username: str, display_name: str, avatar_icon: str | None) -> None:
            self.username = username
            self.display_name = display_name
            self.avatar_icon = avatar_icon

    users = {
        1: _User("ada", "Ada", None),
        2: _User("bob", "Bob", "doctor"),
    }
    server = MagicMock()
    server.services.user_repo.get.side_effect = users.get
    server.services.avatars.return_value.url.return_value = "/api/users/x/avatar?v=1"
    messages: list[dict[str, Any]] = [
        {"role": "user", "content": "old"},
        {"role": "user", "content": "new", "author_user_id": 2},
        {"role": "assistant", "content": "ok"},
    ]

    history_mod._attach_message_authors(server, messages, owner_user_id=1)

    assert messages[0]["author"]["username"] == "ada"
    assert messages[1]["author"]["username"] == "bob"
    assert messages[1]["author"]["avatar_icon"] == "doctor"
    assert "author" not in messages[2]


@pytest.mark.asyncio
async def test_shared_thread_hitl_resume_skips_user_filter(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers.chat import routes as routes_mod
    from octop.api.routers.chat.models import HitlResumeBody

    row = MagicMock(contributed=True, user_id=1)
    monkeypatch.setattr(history_mod, "_require_thread", lambda *_a, **_k: row)
    server = MagicMock()
    store = server.app_runtime.gateway.processor.hitl_coordinator.store
    store.resolve_pending_for_thread.return_value = None
    body = HitlResumeBody(
        thread_id="thr",
        decisions=[{"type": "approve"}],
        pending_id="pend",
    )

    await routes_mod.resume_hitl(
        "agt_1",
        body,
        MagicMock(),
        user=MagicMock(id=2),
        server=server,
    )

    assert store.resolve_pending_for_thread.call_args.kwargs["user_id"] is None

    row.contributed = False
    await routes_mod.resume_hitl(
        "agt_1",
        body,
        MagicMock(),
        user=MagicMock(id=2),
        server=server,
    )
    assert store.resolve_pending_for_thread.call_args.kwargs["user_id"] == 2
