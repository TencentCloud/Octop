"""Channel registration asks the expert to introduce itself and stores the turn."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from octop_gateway.models import ChannelSubject, InboundMessage, TextContent

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.channels import ChannelRow
from octop.infra.db.repos.sessions import SessionRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.db.repos.thread_messages import ThreadMessageRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.gateway.gateway import Gateway
from octop.infra.gateway.install_welcome import (
    run_install_welcome,
    welcome_reply_for_inbound,
    welcome_setting_key,
    welcome_target_from_config,
)
from octop.infra.gateway.threads import ThreadRegistry


def test_welcome_target_is_private_only() -> None:
    one = welcome_target_from_config("telegram", {"allowed_user_ids": ["42"]})
    assert one is not None
    assert one.subject_id == "42"

    assert welcome_target_from_config("telegram", {"allowed_user_ids": ["1", "2"]}) is None
    assert welcome_target_from_config("telegram", {"allowed_chat_ids": ["-100"]}) is None
    assert welcome_target_from_config("qq", {"app_id": "1"}) is None

    named = welcome_target_from_config("feishu", {"open_id": "ou_owner"})
    assert named is not None
    assert named.subject_id == "ou_owner"


def _row(user_id: int, *, kind: str, config: dict[str, object]) -> ChannelRow:
    return ChannelRow(
        id=1,
        channel_id="ch-welcome",
        agent_id="a1",
        user_id=user_id,
        kind=kind,
        name="bot",
        config_json=json.dumps(config),
        enabled=1,
        created_at=0,
        updated_at=0,
    )


@pytest.fixture
def gateway(tmp_path: Path) -> tuple[Gateway, dict[str, int], int]:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    user_id = UserRepo(db).create(username="u", password_hash="h", role="user", locale="zh")
    AgentRepo(db).create(agent_id="a1", user_id=user_id, name="专家")
    repos = MagicMock()
    repos.session_repo = SessionRepo(db)
    repos.thread_repo = ThreadRepo(db)
    repos.user_repo = UserRepo(db)
    repos.settings_repo = SettingsRepo(db)
    repos.thread_message_repo = ThreadMessageRepo(db)
    repos.channel_repo = MagicMock()
    calls = {"n": 0}

    async def stream(_agent_id: str, request: dict[str, object]):
        calls["n"] += 1
        calls["request"] = request
        yield {"type": "token", "content": "我是测试专家。例如：帮我写一段周报。"}

    agent_manager = MagicMock()
    agent_manager.stream = stream
    agent_manager.get_row.return_value = SimpleNamespace(name="专家")
    gw = Gateway(agent_manager=agent_manager, repos=repos)
    gw._channel_manager = MagicMock()
    gw._channel_manager.get_channel = MagicMock(return_value=None)
    gw._channel_manager.push_text = AsyncMock()

    async def run_in_session(_channel_id: str, _session_key: str, operation):
        await operation()

    gw._channel_manager.run_in_session = run_in_session
    gw._processor = MagicMock()
    return gw, calls, user_id


@pytest.mark.asyncio
async def test_telegram_welcome_is_stored_and_pushed(
    gateway: tuple[Gateway, dict[str, int], int],
) -> None:
    gw, calls, user_id = gateway
    row = _row(user_id, kind="telegram", config={"allowed_user_ids": ["42"]})
    gw._repos.channel_repo.get.return_value = row

    answer = await run_install_welcome(gw, row)

    assert answer == "我是测试专家。例如：帮我写一段周报。"
    assert calls["n"] == 1
    prompt = calls["request"]["messages"][0]
    content = prompt.content if hasattr(prompt, "content") else prompt["content"]
    assert "介绍一下你自己" in str(content)
    session_key = ThreadRegistry.make_key(
        agent_id="a1",
        channel_type="telegram",
        channel_subject_id="42",
        channel_chat_type="dm",
    )
    session = gw.thread_registry.get_session(session_key)
    assert session is not None
    thread = gw.thread_registry.get_thread(session.thread_id)
    assert thread is not None
    assert not (thread.title or "").strip()
    gw._processor._schedule_auto_thread_title.assert_called_once_with(
        session.thread_id,
        "我是测试专家。例如：帮我写一段周报。",
        user_id=session.user_id,
    )
    rows, _has_more = gw._repos.thread_message_repo.page(session.thread_id, limit=10)
    blob = "\n".join(item.message_json for item in rows)
    assert "介绍一下你自己" in blob
    assert "我是测试专家" in blob
    gw._channel_manager.push_text.assert_awaited_once()
    pushed = gw._channel_manager.push_text.await_args
    assert pushed.args[0] == "ch-welcome"
    assert pushed.args[1].subject_id == "42"
    assert "我是测试专家" in pushed.args[2]
    assert gw._repos.settings_repo.get(welcome_setting_key(row.channel_id)) == "sent"

    again = await run_install_welcome(gw, row)
    assert again is None
    assert calls["n"] == 1


@pytest.mark.asyncio
async def test_registration_without_a_private_chat_does_not_invent_one(
    gateway: tuple[Gateway, dict[str, int], int],
) -> None:
    gw, calls, user_id = gateway
    row = _row(user_id, kind="qq", config={"app_id": "1"})
    gw._repos.channel_repo.get.return_value = row

    answer = await run_install_welcome(gw, row)

    assert answer is None
    assert calls["n"] == 0
    gw._channel_manager.push_text.assert_not_awaited()
    assert (
        gw.thread_registry.get_session(
            ThreadRegistry.make_key(
                agent_id="a1",
                channel_type="qq",
                channel_subject_id=f"welcome-{row.channel_id}",
                channel_chat_type="dm",
            )
        )
        is None
    )


@pytest.mark.asyncio
async def test_existing_private_chat_receives_the_introduction(
    gateway: tuple[Gateway, dict[str, int], int],
) -> None:
    gw, calls, user_id = gateway
    row = _row(user_id, kind="qq", config={"app_id": "1"})
    gw._repos.channel_repo.get.return_value = row
    session_key = ThreadRegistry.make_key(
        agent_id="a1",
        channel_type="qq",
        channel_subject_id="openid-1",
        channel_chat_type="dm",
    )
    await gw.thread_registry.get_or_create(
        agent_id="a1",
        user_id=user_id,
        channel_type="qq",
        channel_subject_id="openid-1",
        channel_chat_type="dm",
        channel_metadata={"user_openid": "openid-1", "msg_type": "c2c", "is_group": False},
        channel_id=row.channel_id,
    )

    answer = await run_install_welcome(gw, row)

    assert answer is not None
    assert calls["n"] == 1
    gw._channel_manager.push_text.assert_awaited_once()
    assert gw._channel_manager.push_text.await_args.args[1].subject_id == "openid-1"
    assert gw._repos.settings_repo.get(welcome_setting_key(row.channel_id)) == "sent"
    assert gw.thread_registry.get_session(session_key) is not None


@pytest.mark.asyncio
async def test_failed_push_is_resent_without_asking_again(
    gateway: tuple[Gateway, dict[str, int], int],
) -> None:
    gw, calls, user_id = gateway
    row = _row(user_id, kind="telegram", config={"allowed_user_ids": ["42"]})
    gw._repos.channel_repo.get.return_value = row
    attempts = {"n": 0}

    async def push_text(*_args: object, **_kwargs: object) -> None:
        attempts["n"] += 1
        if attempts["n"] == 1:
            raise RuntimeError("telegram rejected")

    gw._channel_manager.push_text = push_text

    first = await run_install_welcome(gw, row)
    assert first is None
    assert calls["n"] == 1
    stored = gw._repos.settings_repo.get(welcome_setting_key(row.channel_id))
    assert isinstance(stored, str) and stored.startswith("ready:")

    second = await run_install_welcome(gw, row)
    assert second is not None
    assert "我是测试专家" in second
    assert calls["n"] == 1
    assert attempts["n"] == 2
    assert gw._repos.settings_repo.get(welcome_setting_key(row.channel_id)) == "sent"


@pytest.mark.asyncio
async def test_first_private_message_carries_the_introduction(
    gateway: tuple[Gateway, dict[str, int], int],
) -> None:
    gw, calls, user_id = gateway
    row = _row(user_id, kind="qq", config={"app_id": "1"})
    gw._repos.channel_repo.get.return_value = row
    gw.get_channel = lambda channel_id: row if channel_id == row.channel_id else None  # type: ignore[method-assign]
    message = InboundMessage(
        channel_id=row.channel_id,
        channel_type="qq",
        tenant_id="a1",
        content=[TextContent(text="你好")],
        channel_subject=ChannelSubject(
            subject_id="openid-1",
            chat_type="direct",
            metadata={"user_openid": "openid-1"},
        ),
        metadata={"user_openid": "openid-1", "msg_type": "c2c", "is_group": False},
    )

    answer = await welcome_reply_for_inbound(gw, message)

    assert answer is not None
    assert "我是测试专家" in answer
    assert calls["n"] == 1
    gw._channel_manager.push_text.assert_not_awaited()
    assert gw._repos.settings_repo.get(welcome_setting_key(row.channel_id)) == "sent"
    again = await welcome_reply_for_inbound(gw, message)
    assert again is None
    assert calls["n"] == 1


@pytest.mark.asyncio
async def test_crash_after_push_does_not_repeat_welcome(
    gateway: tuple[Gateway, dict[str, int], int],
) -> None:
    gw, calls, user_id = gateway
    row = _row(user_id, kind="telegram", config={"allowed_user_ids": ["42"]})
    gw._repos.channel_repo.get.return_value = row
    key = welcome_setting_key(row.channel_id)
    settings = gw._repos.settings_repo

    async def accepted_then_cancelled(*_args: object, **_kwargs: object) -> None:
        raise asyncio.CancelledError

    gw._channel_manager.push_text.side_effect = accepted_then_cancelled
    with pytest.raises(asyncio.CancelledError):
        await run_install_welcome(gw, row)

    # A restart clears in-process locks but cannot determine whether the recipient got it.
    gw._channel_manager.push_text.side_effect = None
    assert await run_install_welcome(gw, row) is None
    assert settings.get(key).startswith("sending:")
    assert calls["n"] == 1
    gw._channel_manager.push_text.assert_awaited_once()


@pytest.mark.asyncio
@pytest.mark.parametrize("state", ["sent", "sending:thr_1", "ready:thr_1"])
async def test_registration_does_not_schedule_another_push_after_attempt(
    gateway: tuple[Gateway, dict[str, int], int], state: str
) -> None:
    gw, _calls, user_id = gateway
    row = _row(user_id, kind="feishu", config={"open_id": "ou_owner"})
    gw._repos.settings_repo.set(welcome_setting_key(row.channel_id), state)
    gw._schedule_install_welcome(row)
    assert not gw._welcome_tasks


@pytest.mark.asyncio
async def test_another_replica_claims_welcome_while_answer_is_generated(
    gateway: tuple[Gateway, dict[str, int], int],
) -> None:
    gw, _calls, user_id = gateway
    row = _row(user_id, kind="telegram", config={"allowed_user_ids": ["42"]})
    gw._repos.channel_repo.get.return_value = row
    key = welcome_setting_key(row.channel_id)

    async def stream(*_args: object):
        gw._repos.settings_repo.set(key, "sending:other")
        yield {"type": "token", "content": "second answer"}

    gw._agent_manager.stream = stream
    assert await run_install_welcome(gw, row) is None
    assert gw._repos.settings_repo.get(key) == "sending:other"
    gw._channel_manager.push_text.assert_not_awaited()


@pytest.mark.asyncio
async def test_failed_welcome_cannot_be_replayed_to_another_chat(
    gateway: tuple[Gateway, dict[str, int], int],
) -> None:
    gw, calls, user_id = gateway
    row = _row(user_id, kind="telegram", config={"allowed_user_ids": ["42"]})
    gw._repos.channel_repo.get.return_value = row
    gw._channel_manager.push_text.side_effect = RuntimeError("push failed")
    assert await run_install_welcome(gw, row) is None
    gw._channel_manager.push_text.side_effect = None
    changed = _row(user_id, kind="telegram", config={"allowed_user_ids": ["43"]})
    gw._repos.channel_repo.get.return_value = changed
    assert await run_install_welcome(gw, changed) is None
    assert calls["n"] == 1
    gw._channel_manager.push_text.assert_awaited_once()
