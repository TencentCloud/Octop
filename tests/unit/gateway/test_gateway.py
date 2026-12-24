"""tests/unit/test_gateway.py"""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from octop.config import OctopConfig
from octop.infra.agents.manager import AgentManager
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.db.services import build_shared_services
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.gateway import ChannelCreateSpec, Gateway
from octop.infra.utils.paths import PathLayout
from octop.infra.utils.ulid import new_ulid


def _make_services(tmp_path: Path):
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    return build_shared_services(db=db, paths=PathLayout(tmp_path), config=OctopConfig())


def _seed_agent(services, tmp_path: Path) -> tuple[str, int]:
    uid = UserRepo(services.db).create(username="alice", password_hash="h", role="admin")
    aid = new_ulid()
    AgentRepo(services.db).create(agent_id=aid, user_id=uid, name="bot")
    return aid, uid


@pytest.mark.asyncio
async def test_gateway_boot_and_shutdown(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    with patch("octop.infra.agents.manager.HarnessAgentManager") as mock_hm_cls:
        mock_hm_cls.return_value = MagicMock()

        registry = AgentManager(
            repos=services.repos,
            paths=services.paths,
            config=services.config,
        )
        await registry.boot()

        gw = Gateway(agent_manager=registry, repos=services.repos)
        await gw.boot()
        assert gw._channel_manager is not None
        assert gw._processor is not None

        await gw.shutdown()
        assert gw._channel_manager is None
        await registry.shutdown()


@pytest.mark.asyncio
async def test_gateway_boot_can_skip_im_channels(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    with patch("octop.infra.agents.manager.HarnessAgentManager") as mock_hm_cls:
        mock_hm_cls.return_value = MagicMock()

        registry = AgentManager(
            repos=services.repos,
            paths=services.paths,
            config=services.config,
        )
        await registry.boot()

        gw = Gateway(agent_manager=registry, repos=services.repos)
        gw.reconcile_channels = AsyncMock()  # type: ignore[method-assign]
        await gw.boot(serve_background=True, register_im_channels=False)
        gw.reconcile_channels.assert_not_awaited()
        assert gw._claim_channels is False
        assert gw._reconcile_task is None

        await gw.shutdown()
        await registry.shutdown()


@pytest.mark.asyncio
async def test_create_channel_updates_existing_same_kind(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    agent_id, user_id = _seed_agent(services, tmp_path)
    registry = AgentManager(
        repos=services.repos,
        paths=services.paths,
        config=services.config,
    )
    gw = Gateway(agent_manager=registry, repos=services.repos)
    gw._channel_manager = MagicMock()
    gw._channel_manager.add_channel = AsyncMock()
    gw._channel_manager.remove_channel = AsyncMock()
    gw._channel_manager.get_channel = MagicMock(return_value=MagicMock())
    gw._processor = MagicMock()

    first_id = new_ulid()
    first = await gw.create_channel(
        ChannelCreateSpec(
            channel_id=first_id,
            agent_id=agent_id,
            user_id=user_id,
            kind="weixin",
            name="weixin",
            config={"token": "old"},
        )
    )
    second_id = new_ulid()
    second = await gw.create_channel(
        ChannelCreateSpec(
            channel_id=second_id,
            agent_id=agent_id,
            user_id=user_id,
            kind="weixin",
            name="weixin",
            config={"token": "new"},
        )
    )
    assert second.channel_id == first.channel_id
    assert json.loads(second.config_json)["token"] == "new"
    assert gw._repos.channel_repo.get(second_id) is None


@pytest.mark.asyncio
async def test_create_channel_skips_reconnect_when_config_unchanged(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    agent_id, user_id = _seed_agent(services, tmp_path)
    gw = _gw(services)
    cfg = {"app_id": "cli_1", "app_secret": "sec", "open_id": "ou_1", "response_mode": "stream"}

    first = await gw.create_channel(
        ChannelCreateSpec(
            channel_id=new_ulid(),
            agent_id=agent_id,
            user_id=user_id,
            kind="feishu",
            name="feishu",
            config=cfg,
        )
    )
    assert gw._channel_manager.add_channel.await_count == 1
    assert gw._channel_manager.remove_channel.await_count == 0

    second = await gw.create_channel(
        ChannelCreateSpec(
            channel_id=new_ulid(),
            agent_id=agent_id,
            user_id=user_id,
            kind="feishu",
            name="feishu",
            config=dict(cfg),
        )
    )
    assert second.channel_id == first.channel_id
    assert gw._channel_manager.add_channel.await_count == 1
    assert gw._channel_manager.remove_channel.await_count == 0


@pytest.mark.asyncio
async def test_create_channel_rejects_name_taken_by_other_kind(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    agent_id, user_id = _seed_agent(services, tmp_path)
    registry = AgentManager(
        repos=services.repos,
        paths=services.paths,
        config=services.config,
    )
    gw = Gateway(agent_manager=registry, repos=services.repos)
    gw._channel_manager = MagicMock()
    gw._channel_manager.add_channel = AsyncMock()
    gw._channel_manager.remove_channel = AsyncMock()
    gw._channel_manager.get_channel = MagicMock(return_value=MagicMock())
    gw._processor = MagicMock()

    await gw.create_channel(
        ChannelCreateSpec(
            channel_id=new_ulid(),
            agent_id=agent_id,
            user_id=user_id,
            kind="feishu",
            name="shared",
            config={},
        )
    )
    with pytest.raises(OctopError) as exc:
        await gw.create_channel(
            ChannelCreateSpec(
                channel_id=new_ulid(),
                agent_id=agent_id,
                user_id=user_id,
                kind="weixin",
                name="shared",
                config={},
            )
        )
    assert exc.value.code is ErrorCode.CHANNEL_NAME_TAKEN


def _gw(services) -> Gateway:
    registry = AgentManager(
        repos=services.repos,
        paths=services.paths,
        config=services.config,
    )
    gw = Gateway(agent_manager=registry, repos=services.repos)
    gw._channel_manager = MagicMock()
    gw._channel_manager.add_channel = AsyncMock()
    gw._channel_manager.remove_channel = AsyncMock()
    gw._channel_manager.get_channel = MagicMock(return_value=MagicMock())
    gw._processor = MagicMock()
    return gw


def _put_session(
    services,
    *,
    agent_id: str,
    user_id: int,
    kind: str,
    chat: str,
    channel_id: str | None,
    metadata: dict,
) -> str:
    session_key = f"{agent_id}:{kind}:{chat}-peer:{chat}"
    services.repos.session_repo.upsert(
        session_key=session_key,
        agent_id=agent_id,
        user_id=user_id,
        channel_type=kind,
        chat_type=chat,
        thread_id=f"thr-{kind}-{chat}",
        channel_subject_id=f"{chat}-peer",
        channel_chat_type=chat,
        channel_metadata=metadata,
        channel_id=channel_id,
    )
    return session_key


@pytest.mark.asyncio
async def test_saving_any_channel_rebinds_dm_sessions_only(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    agent_id, user_id = _seed_agent(services, tmp_path)
    gw = _gw(services)
    meta = {"from_user_id": "wx-user", "context_token": "keep-me", "group_id": "platform-group"}

    feishu = await gw.create_channel(
        ChannelCreateSpec(
            channel_id=new_ulid(),
            agent_id=agent_id,
            user_id=user_id,
            kind="feishu",
            name="feishu",
            config={"app_id": "a"},
        )
    )
    qq = await gw.create_channel(
        ChannelCreateSpec(
            channel_id=new_ulid(),
            agent_id=agent_id,
            user_id=user_id,
            kind="qq",
            name="qq",
            config={},
        )
    )
    feishu_dm = _put_session(
        services,
        agent_id=agent_id,
        user_id=user_id,
        kind="feishu",
        chat="dm",
        channel_id="stale-feishu",
        metadata=meta,
    )
    feishu_group = _put_session(
        services,
        agent_id=agent_id,
        user_id=user_id,
        kind="feishu",
        chat="group",
        channel_id="platform-group-channel",
        metadata=meta,
    )
    qq_dm = _put_session(
        services,
        agent_id=agent_id,
        user_id=user_id,
        kind="qq",
        chat="dm",
        channel_id="stale-qq",
        metadata={"group_openid": "leave-qq"},
    )

    await gw.update_channel(feishu.channel_id, config_json=json.dumps({"app_id": "b"}))
    sessions = services.repos.session_repo
    assert sessions.get(feishu_dm).channel_id == feishu.channel_id
    assert sessions.get(feishu_dm).channel_metadata["context_token"] == "keep-me"
    assert sessions.get(feishu_dm).channel_metadata["group_id"] == "platform-group"
    assert sessions.get(feishu_group).channel_id == "platform-group-channel"
    assert sessions.get(qq_dm).channel_id == "stale-qq"

    await gw.delete_channel(feishu.channel_id)
    assert sessions.get(feishu_dm).channel_id is None
    assert sessions.get(feishu_dm).channel_metadata["context_token"] == "keep-me"
    assert sessions.get(feishu_group).channel_id == "platform-group-channel"
    assert sessions.get(qq_dm).channel_id == "stale-qq"
    with pytest.raises(ValueError, match="已解绑"):
        gw._channel_id_for_session(sessions.get(feishu_dm))

    rebound = await gw.create_channel(
        ChannelCreateSpec(
            channel_id=new_ulid(),
            agent_id=agent_id,
            user_id=user_id,
            kind="feishu",
            name="feishu",
            config={"app_id": "c"},
        )
    )
    assert rebound.channel_id != feishu.channel_id
    assert sessions.get(feishu_dm).channel_id == rebound.channel_id
    assert sessions.get(feishu_group).channel_id == "platform-group-channel"
    assert sessions.get(qq_dm).channel_id == "stale-qq"

    await gw.update_channel(qq.channel_id, config_json="{}")
    assert sessions.get(qq_dm).channel_id == qq.channel_id
