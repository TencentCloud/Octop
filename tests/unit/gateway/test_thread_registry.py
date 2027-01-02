"""tests/unit/test_thread_registry.py"""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.sessions import SessionRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.gateway.threads import ThreadRegistry


@pytest.fixture
def registry(tmp_path: Path) -> ThreadRegistry:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    UserRepo(db).create(username="testuser", password_hash="x", role="user")
    AgentRepo(db).create(agent_id="a1", user_id=1, name="Agent 1")
    AgentRepo(db).create(agent_id="a2", user_id=1, name="Agent 2")
    return ThreadRegistry(session_repo=SessionRepo(db), thread_repo=ThreadRepo(db))


@pytest.mark.asyncio
async def test_get_or_create_stable(registry: ThreadRegistry) -> None:
    tid1 = await registry.get_or_create(
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_subject_id="ou_x",
        channel_chat_type="dm",
    )
    tid2 = await registry.get_or_create(
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_subject_id="ou_x",
        channel_chat_type="dm",
    )
    assert tid1 == tid2
    assert tid1.startswith("thr_")


@pytest.mark.asyncio
async def test_reset_creates_new(registry: ThreadRegistry) -> None:
    tid1 = await registry.get_or_create(
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_subject_id="ou_x",
        channel_chat_type="dm",
    )
    tid2 = await registry.reset(
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_subject_id="ou_x",
        channel_chat_type="dm",
    )
    assert tid1 != tid2
    assert len(registry.list_threads(agent_id="a1", user_id=1)) == 2
    row = registry.get_thread(tid2)
    assert row is not None
    assert row.last_active == 0


@pytest.mark.asyncio
async def test_different_agents_isolated(registry: ThreadRegistry) -> None:
    tid1 = await registry.get_or_create(
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_subject_id="ou_x",
        channel_chat_type="dm",
    )
    tid2 = await registry.get_or_create(
        agent_id="a2",
        user_id=1,
        channel_type="feishu",
        channel_subject_id="ou_x",
        channel_chat_type="dm",
    )
    assert tid1 != tid2


def test_mcp_keys_are_virtual_and_isolated() -> None:
    first = ThreadRegistry.mcp_key(agent_id="a1", user_id=1, call_id="one")
    second = ThreadRegistry.mcp_key(agent_id="a1", user_id=1, call_id="two")
    assert first == "a1:mcp:1:call-one"
    assert first != second
    assert ThreadRegistry.is_virtual_channel(ThreadRegistry.CHANNEL_MCP)


@pytest.mark.asyncio
async def test_rebind(registry: ThreadRegistry) -> None:
    sk = "a1:feishu:ou_x:dm"
    tid1 = await registry.get_or_create(
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_subject_id="ou_x",
        channel_chat_type="dm",
    )
    await registry.reset(
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_subject_id="ou_x",
        channel_chat_type="dm",
    )
    await registry.rebind(session_key=sk, thread_id=tid1, agent_id="a1")
    tid2 = registry.get_bound_thread_id(sk)
    assert tid2 == tid1


@pytest.mark.asyncio
@pytest.mark.parametrize("channel", ["dashboard", "cli"])
async def test_first_local_rebind_stores_no_im_route(
    registry: ThreadRegistry, channel: str
) -> None:
    thread_id = await registry.get_or_create(
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_subject_id="oc_group",
        channel_chat_type="group",
        channel_id="bot",
        channel_metadata={"to_handle": "oc_group"},
    )
    key = f"a1:{channel}:1:dm"
    await registry.rebind(session_key=key, thread_id=thread_id, agent_id="a1")
    # Check the stored binding itself, independently of legacy repair on reads.
    with registry._sessions._db.connect() as conn:
        row = conn.execute(
            "SELECT channel_type, channel_subject_id, channel_id, channel_chat_type FROM sessions WHERE session_key = ?",
            (key,),
        ).fetchone()
    assert row["channel_type"] == channel
    assert row["channel_subject_id"] == "1"
    assert row["channel_id"] is None
    assert row["channel_chat_type"] == "dm"


@pytest.mark.asyncio
async def test_rebind_rejects_foreign_thread(registry: ThreadRegistry) -> None:
    sk = ThreadRegistry.dashboard_key(agent_id="a1", user_id=1)
    tid = await registry.get_or_create(
        agent_id="a2",
        user_id=1,
        channel_type="dashboard",
        channel_subject_id="1",
        channel_chat_type="dm",
    )
    with pytest.raises(ValueError, match="does not belong"):
        await registry.rebind(session_key=sk, thread_id=tid, agent_id="a1")


@pytest.mark.asyncio
async def test_rebind_repairs_stale_session_agent_id(registry: ThreadRegistry) -> None:
    sk = ThreadRegistry.dashboard_key(agent_id="a1", user_id=1)
    tid = await registry.get_or_create(
        agent_id="a1",
        user_id=1,
        channel_type="dashboard",
        channel_subject_id="1",
        channel_chat_type="dm",
    )
    registry._sessions.set_agent_id(sk, "a2")
    await registry.rebind(session_key=sk, thread_id=tid, agent_id="a1")
    row = registry.get_session(sk)
    assert row is not None
    assert row.agent_id == "a1"
    assert row.thread_id == tid


@pytest.mark.asyncio
async def test_get_or_create_by_key_rejects_agent_mismatch(registry: ThreadRegistry) -> None:
    sk = ThreadRegistry.dashboard_key(agent_id="a1", user_id=1)
    await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type="dashboard",
    )
    with pytest.raises(ValueError, match="belongs to agent"):
        await registry.get_or_create_by_key(
            session_key=sk,
            agent_id="a2",
            user_id=1,
            channel_type="dashboard",
        )


@pytest.mark.asyncio
async def test_get_or_create_by_key_backfills_channel_id(registry: ThreadRegistry) -> None:
    sk = ThreadRegistry.make_key(agent_id="a1", channel_type="feishu", channel_subject_id="ou_x")
    await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
    )
    await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_channel_id="ch-feishu-1",
    )
    row = registry.get_session(sk)
    assert row is not None
    assert row.channel_id == "ch-feishu-1"
    assert row.channel_metadata is not None
    assert row.channel_metadata["channel_id"] == "ch-feishu-1"


@pytest.mark.asyncio
async def test_get_or_create_by_key_preserves_custom_session_key(
    registry: ThreadRegistry,
) -> None:
    session_key = "cron:myjob"
    thread_id = await registry.get_or_create_by_key(
        session_key=session_key,
        agent_id="a1",
        user_id=1,
        channel_type="dashboard",
    )

    session = registry.get_session(session_key)
    thread = registry.get_thread(thread_id)
    assert session is not None
    assert session.session_key == session_key
    assert thread is not None
    assert thread.session_key == session_key

    reopened = ThreadRegistry(
        session_repo=registry._sessions,
        thread_repo=registry._threads,
    )
    assert reopened.get_bound_thread_id(session_key) == thread_id
    assert reopened.get_bound_thread_id("a1:dashboard:1:dm") is None


@pytest.mark.asyncio
async def test_inbound_rebinds_session_to_replacement_channel(registry: ThreadRegistry) -> None:
    """A deleted channel's id must not stay bound, or proactive push breaks."""
    sk = ThreadRegistry.make_key(agent_id="a1", channel_type="feishu", channel_subject_id="ou_x")
    await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_channel_id="ch-old",
    )
    await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_channel_id="ch-new",
    )
    row = registry.get_session(sk)
    assert row is not None
    assert row.channel_id == "ch-new"
    assert row.channel_metadata is not None
    assert row.channel_metadata["channel_id"] == "ch-new"


@pytest.mark.asyncio
async def test_get_or_create_rebinds_replacement_channel(registry: ThreadRegistry) -> None:
    await registry.get_or_create(
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_subject_id="ou_x",
        channel_id="ch-old",
    )
    await registry.get_or_create(
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_subject_id="ou_x",
        channel_id="ch-new",
    )
    sk = ThreadRegistry.make_key(agent_id="a1", channel_type="feishu", channel_subject_id="ou_x")
    row = registry.get_session(sk)
    assert row is not None
    assert row.channel_id == "ch-new"
    assert row.channel_metadata is not None
    assert row.channel_metadata["channel_id"] == "ch-new"


@pytest.mark.asyncio
async def test_same_channel_id_does_not_rewrite_session(registry: ThreadRegistry) -> None:
    sk = ThreadRegistry.make_key(agent_id="a1", channel_type="feishu", channel_subject_id="ou_x")
    await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_channel_id="ch-same",
    )
    before = registry.get_session(sk)
    assert before is not None
    await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_channel_id="ch-same",
    )
    after = registry.get_session(sk)
    assert after is not None
    assert after.updated_at == before.updated_at
    assert after.channel_id == "ch-same"


@pytest.mark.asyncio
async def test_metadata_refresh_keeps_bound_channel_id(registry: ThreadRegistry) -> None:
    sk = ThreadRegistry.make_key(agent_id="a1", channel_type="feishu", channel_subject_id="ou_x")
    await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_channel_id="ch-keep",
    )
    await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type="feishu",
        channel_metadata={"chat_id": "oc_1"},
    )
    row = registry.get_session(sk)
    assert row is not None
    assert row.channel_id == "ch-keep"
    assert row.channel_metadata is not None
    assert row.channel_metadata["channel_id"] == "ch-keep"
    assert row.channel_metadata["chat_id"] == "oc_1"


def test_peer_session_key_rewrites_agent_segment() -> None:
    src = ThreadRegistry.make_key(
        agent_id="a1",
        channel_type="dashboard",
        channel_subject_id="7",
    )
    out = ThreadRegistry.peer_session_key(src, "a2")
    assert out == "a2:dashboard:7:dm"
    assert ThreadRegistry.peer_session_key("not-a-key", "a2") is None
    room = ThreadRegistry.peer_room_session_key(src, "a2", room_thread_id="thr_room", group=True)
    assert room == "a2:dashboard:7:team:thr_room"
    peer = ThreadRegistry.peer_room_session_key(src, "a2", room_thread_id="thr_room", group=False)
    assert peer == "a2:dashboard:7:peer:thr_room"
    assert (
        ThreadRegistry.peer_room_session_key("not-a-key", "a2", room_thread_id="t", group=True)
        is None
    )


@pytest.mark.asyncio
async def test_ensure_thread_is_stable_and_does_not_rebind(registry: ThreadRegistry) -> None:
    bound = await registry.get_or_create(
        agent_id="a2",
        user_id=1,
        channel_type="dashboard",
        channel_subject_id="1",
    )
    sk = ThreadRegistry.make_key(agent_id="a2", channel_type="dashboard", channel_subject_id="1")
    derived = "thr_src~a2"
    assert (
        registry.ensure_thread(
            thread_id=derived,
            agent_id="a2",
            user_id=1,
            channel_type="dashboard",
            session_key=sk,
        )
        == derived
    )
    assert (
        registry.ensure_thread(
            thread_id=derived,
            agent_id="a2",
            user_id=1,
            channel_type="dashboard",
            session_key=sk,
        )
        == derived
    )
    assert registry.get_bound_thread_id(sk) == bound
    row = registry.get_thread(derived)
    assert row is not None
    assert row.agent_id == "a2"
    ids = {t.thread_id for t in registry.list_threads(agent_id="a2", user_id=1)}
    assert derived in ids
    assert bound in ids


@pytest.mark.asyncio
async def test_delete_thread_unbinds_session(registry: ThreadRegistry) -> None:
    sk = ThreadRegistry.dashboard_key(agent_id="a1", user_id=1)
    tid = await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
    )
    registry.delete_thread(tid)
    assert registry.get_session(sk) is None
    assert registry.get_bound_thread_id(sk) is None


@pytest.mark.asyncio
async def test_get_or_create_revives_dangling_session(registry: ThreadRegistry) -> None:
    sk = ThreadRegistry.dashboard_key(agent_id="a1", user_id=1)
    dead = await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
    )
    # Simulate a session left pointing at a thread deleted without the cascade.
    registry._threads.delete(dead)
    assert registry.get_session(sk) is not None

    tid = await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
    )
    assert tid != dead
    assert registry.get_thread(tid) is not None
    assert registry.get_bound_thread_id(sk) == tid


@pytest.mark.asyncio
async def test_get_bound_thread_id_ignores_deleted_thread(registry: ThreadRegistry) -> None:
    sk = ThreadRegistry.dashboard_key(agent_id="a1", user_id=1)
    tid = await registry.get_or_create_by_key(
        session_key=sk,
        agent_id="a1",
        user_id=1,
        channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
    )
    assert registry.get_bound_thread_id(sk) == tid
    registry._threads.delete(tid)
    assert registry.get_bound_thread_id(sk) is None
