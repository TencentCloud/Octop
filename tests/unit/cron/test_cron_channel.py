"""Cron executions live in their own virtual channel and never touch chat threads."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest
from langchain_core.messages import AIMessage, HumanMessage

from octop.infra.cron.delivery import CronDeliveryCommand, CronDeliveryService
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.sessions import SessionRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.gateway.threads import ThreadRegistry


def _command(**overrides: object) -> CronDeliveryCommand:
    values: dict[str, object] = {
        "cron_id": "j1",
        "cron_name": "喝水提醒",
        "agent_id": "a1",
        "user_id": 1,
        "session_key": "sk",
        "prompt": "记得喝水",
        "fresh_thread": False,
        "task_type": "text",
        "model": None,
        "mcp_servers": (),
    }
    values.update(overrides)
    return CronDeliveryCommand(**values)  # type: ignore[arg-type]


def _seed(tmp_path: Path) -> tuple[SqlitePool, ThreadRegistry, SessionRepo]:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    UserRepo(db).create(username="u", password_hash="h", role="user")
    AgentRepo(db).create(agent_id="a1", user_id=1, name="bot")
    registry = ThreadRegistry(session_repo=SessionRepo(db), thread_repo=ThreadRepo(db))
    return db, registry, SessionRepo(db)


@pytest.mark.asyncio
async def test_cron_channel_key_and_virtual_channel() -> None:
    key = ThreadRegistry.cron_key(agent_id="a1", cron_id="j1")
    assert key == "a1:cron:j1:dm"
    assert ThreadRegistry.is_virtual_channel(ThreadRegistry.CHANNEL_CRON)
    assert not ThreadRegistry.is_virtual_channel("qq")


@pytest.mark.asyncio
async def test_dashboard_target_pushes_through_cron_channel(tmp_path: Path) -> None:
    db, registry, sessions = _seed(tmp_path)
    dashboard_key = ThreadRegistry.dashboard_key(agent_id="a1", user_id=1)
    await registry.get_or_create_by_key(
        session_key=dashboard_key,
        agent_id="a1",
        user_id=1,
        channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
    )

    harness = MagicMock()
    harness.aappend_messages = AsyncMock(
        return_value=[
            HumanMessage(content="h", id="cron:x:human"),
            AIMessage(content="记得喝水", id="cron:x:assistant"),
        ]
    )
    agent_manager = MagicMock()
    agent_manager.get_agent.return_value = harness

    async def run_locked(_agent_id: str, _session_key: str, operation):
        await operation()

    gateway = MagicMock()
    gateway.thread_registry = registry
    gateway.run_in_session = run_locked
    gateway.require_session = lambda _agent_id, key: registry.get_session(key)
    gateway.push_session_text = AsyncMock()
    gateway.notify_dashboard_push = AsyncMock()

    repos = MagicMock()
    repos.user_repo.get.return_value = MagicMock(locale="zh")
    repos.thread_message_repo.append_if_ready.return_value = 2

    service = CronDeliveryService(gateway=gateway, agent_manager=agent_manager, repos=repos)
    await service.deliver(_command(session_key=dashboard_key))

    cron_key = ThreadRegistry.cron_key(agent_id="a1", cron_id="j1")
    cron_session = registry.get_session(cron_key)
    assert cron_session is not None
    assert cron_session.channel_type == ThreadRegistry.CHANNEL_CRON
    pushed = gateway.push_session_text.await_args.args[0]
    assert pushed.session_key == cron_key
    gateway.notify_dashboard_push.assert_awaited_once()
    # The user's dashboard channel still points at its own thread.
    dashboard = registry.get_session(dashboard_key)
    assert dashboard is not None
    assert dashboard.thread_id != cron_session.thread_id
    assert sessions.get(dashboard_key) is not None
    db.close()


@pytest.mark.asyncio
async def test_im_target_still_pushes_to_original_channel(tmp_path: Path) -> None:
    db, registry, _sessions = _seed(tmp_path)
    im_key = "a1:qq:u123:dm"
    await registry.get_or_create_by_key(
        session_key=im_key,
        agent_id="a1",
        user_id=1,
        channel_type="qq",
        channel_channel_id="qq-bot",
    )

    agent_manager = MagicMock()
    agent_manager.get_agent.return_value.aappend_messages = AsyncMock(return_value=[])
    gateway = MagicMock()
    gateway.thread_registry = registry

    async def run_locked(_agent_id: str, _session_key: str, operation):
        await operation()

    gateway.run_in_session = run_locked
    gateway.require_session = lambda _agent_id, key: registry.get_session(key)
    gateway.push_session_text = AsyncMock()
    gateway.notify_dashboard_push = AsyncMock()

    repos = MagicMock()
    repos.user_repo.get.return_value = MagicMock(locale="zh")
    repos.thread_message_repo.append_if_ready.return_value = 2

    service = CronDeliveryService(gateway=gateway, agent_manager=agent_manager, repos=repos)
    await service.deliver(_command(session_key=im_key))

    # Run thread belongs to the cron channel, but output goes to the IM target.
    cron_key = ThreadRegistry.cron_key(agent_id="a1", cron_id="j1")
    assert registry.get_session(cron_key) is not None
    pushed = gateway.push_session_text.await_args.args[0]
    assert pushed.session_key == im_key
    gateway.notify_dashboard_push.assert_not_awaited()
    db.close()


@pytest.mark.asyncio
async def test_thread_listing_hides_cron_unless_requested(tmp_path: Path) -> None:
    db, registry, _sessions = _seed(tmp_path)
    dashboard_key = ThreadRegistry.dashboard_key(agent_id="a1", user_id=1)
    cron_key = ThreadRegistry.cron_key(agent_id="a1", cron_id="j1")
    repo = ThreadRepo(db)
    repo.insert(
        thread_id="thr_chat",
        agent_id="a1",
        user_id=1,
        channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
        session_key=dashboard_key,
        title="聊天",
        last_active=10,
    )
    repo.insert(
        thread_id="thr_cron",
        agent_id="a1",
        user_id=1,
        channel_type=ThreadRegistry.CHANNEL_CRON,
        session_key=cron_key,
        title="喝水提醒",
        last_active=20,
    )

    default_rows = registry.list_visible_threads(agent_id="a1", user_id=1)
    assert [r.thread_id for r in default_rows] == ["thr_chat"]
    all_rows = registry.list_visible_threads(agent_id="a1", user_id=1, include_cron=True)
    assert {r.thread_id for r in all_rows} == {"thr_chat", "thr_cron"}

    cron_rows = registry.list_cron_threads(user_id=1)
    assert [r.thread_id for r in cron_rows] == ["thr_cron"]
    assert registry.list_cron_threads(user_id=1, cron_id="j1")[0].thread_id == "thr_cron"
    assert registry.list_cron_threads(user_id=1, cron_id="other") == []
    db.close()
