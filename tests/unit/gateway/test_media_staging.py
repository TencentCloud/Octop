"""Cold IM ingress with the real SDK and no external networks or model."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from deepagents.backends.local_shell import LocalShellBackend
from octop_gateway.channels.feishu import FeishuChannel
from octop_gateway.channels.weixin.channel import WeixinChannel
from octop_gateway.group_context import GroupContextConfig, GroupContextManager
from octop_gateway.media import FileSystemMediaBackend
from octop_gateway.models import (
    ChannelSubject,
    ImageContent,
    InboundMessage,
    MessageEventType,
    TextContent,
)
from octop_harness.backends.workspace import BackendWorkspace

from octop.config import OctopConfig
from octop.i18n.domains.attachment import attachment_media_unavailable
from octop.infra.agents.manager import AgentManager
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.services import build_shared_services
from octop.infra.errors import OctopError
from octop.infra.gateway.gateway import Gateway
from octop.infra.gateway.install_welcome import welcome_setting_key
from octop.infra.gateway.media.staging import ChannelMedia, MediaStaging, StagingChannelManager
from octop.infra.gateway.process.harness_request import build_content_from_message
from octop.infra.utils.paths import PathLayout
from octop.infra.utils.stream_close import close_event_stream

pytestmark = pytest.mark.asyncio
_PNG = b"\x89PNG\r\n\x1a\n" + bytes(64)


def _workspace(path: Path) -> BackendWorkspace:
    path.mkdir()
    return BackendWorkspace(LocalShellBackend(root_dir=str(path), virtual_mode=False), str(path))


@pytest.mark.parametrize("kind", ["weixin", "feishu"])
async def test_first_image_during_start_and_after_reload(
    kind: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db = SqlitePool(tmp_path / "test.db")
    run_migrations(db)
    services = build_shared_services(db=db, paths=PathLayout(tmp_path), config=OctopConfig())
    user_id = services.repos.user_repo.create(username="im", password_hash="h", role="admin")
    agent_id = "bot"
    services.repos.agent_repo.create(agent_id=agent_id, user_id=user_id, name="bot")
    config = {"token": "fake"} if kind == "weixin" else {"app_id": "fake", "app_secret": "fake"}
    services.repos.channel_repo.create(
        channel_id="ch",
        agent_id=agent_id,
        user_id=user_id,
        kind=kind,
        name="test",
        config_json=json.dumps(config),
    )
    services.repos.settings_repo.set(welcome_setting_key("ch"), "sent")
    registry = AgentManager(repos=services.repos, paths=services.paths, config=services.config)
    gateway = Gateway(agent_manager=registry, repos=services.repos)
    ensure = AsyncMock()
    workspace = _workspace(tmp_path / "first")

    def get_agent(_agent_id: str) -> SimpleNamespace:
        if not ensure.await_count:
            raise KeyError(_agent_id)
        return SimpleNamespace(workspace=workspace)

    monkeypatch.setattr(registry, "get_agent", get_agent)
    monkeypatch.setattr(registry, "ensure_expert_runtime", ensure)
    filesystem_save = AsyncMock(side_effect=AssertionError("unexpected filesystem fallback"))
    monkeypatch.setattr(FileSystemMediaBackend, "save", filesystem_save)
    monkeypatch.setattr(WeixinChannel, "_ensure_http", AsyncMock(return_value=object()))
    monkeypatch.setattr(
        "octop_gateway.channels.weixin.media.download_and_decrypt", AsyncMock(return_value=_PNG)
    )
    monkeypatch.setattr(
        FeishuChannel, "fetch_remote_media", AsyncMock(return_value=(_PNG, "image/png"))
    )
    messages: list[InboundMessage] = []

    async def receive(channel: Any) -> None:
        payload: dict[str, Any]
        if kind == "feishu":
            payload = {
                "chat_id": "demo",
                "sender_id": "demo",
                "sender": {"sender_id": "demo"},
                "message_type": "image",
                "content": json.dumps({"image_key": "test-img"}),
                "message_id": str(len(messages)),
            }
        else:
            payload = {
                "from_user_id": "demo",
                "item_list": [
                    {"type": 2, "image_item": {"media": {"encrypt_query_param": "demo"}}}
                ],
            }
        prepared = await channel._prepare_inbound(payload)
        assert prepared is not None
        messages.append(prepared[0])

    cls = WeixinChannel if kind == "weixin" else FeishuChannel
    monkeypatch.setattr(cls, "start", receive)
    monkeypatch.setattr(cls, "stop", AsyncMock())
    contents: list[Any] = []

    async def capture(*args: Any, **kwargs: Any) -> Any:
        content = await build_content_from_message(*args, **kwargs)
        contents.append(content)
        return content

    monkeypatch.setattr("octop.infra.gateway.process.processor.build_content_from_message", capture)
    await gateway.boot()
    try:
        assert gateway.channel_manager is not None
        channel = gateway.channel_manager.get_channel("ch")
        assert channel is not None
        backend = channel.media_backend
        assert isinstance(backend, ChannelMedia)
        monkeypatch.setattr(gateway.processor, "_schedule_auto_thread_title", MagicMock())
        ensure.assert_not_awaited()
        for index in range(2):
            if index:
                workspace = _workspace(tmp_path / "reloaded")
                await receive(channel)
            await gateway.refresh_media_backends()
            assert channel.media_backend is backend
            msg = messages[index]
            image = msg.content[0]
            assert isinstance(image, ImageContent) and image.local_path
            key = image.local_path
            assert await backend.read(key) == _PNG
            assert not await workspace.aexists(f"inbound/{key}")
            events = gateway.processor(msg)
            try:
                assert (await anext(events)).type == MessageEventType.TYPING
            finally:
                await close_event_stream(events)
            destination = image.local_path
            assert destination and destination.startswith(f"{kind}/ch/")
            assert await workspace.adownload_bytes(f"inbound/{destination}") == _PNG
            assert not await backend.exists(key)
            assert any(
                block["type"] == "image_url"
                and block["image_url"]["url"] == f"workspace://inbound/{destination}"
                for block in contents[index]
            )
        filesystem_save.assert_not_awaited()
        assert ensure.await_count == 2

        # An expired upload cannot silently turn into an empty model request.
        expired = msg.model_copy(update={"content": [ImageContent(local_path=key)]})
        errors = [e async for e in gateway.processor(expired)]
        assert [e.type for e in errors] == [MessageEventType.ERROR, MessageEventType.COMPLETED]
        assert errors[0].error in {
            attachment_media_unavailable("en"),
            attachment_media_unavailable("zh"),
        }
        assert len(contents) == 2

        # A forged tenant or a lease revoked by another process cannot wake an agent.
        ensure.reset_mock()
        stale = messages[0].model_copy(update={"content": [TextContent(text="/help")]})
        for invalid in (stale.model_copy(update={"tenant_id": "wrong"}), stale):
            if invalid is stale:
                services.repos.channel_repo.update("ch", enabled=False)
            assert [e.type async for e in gateway.processor(invalid)] == [
                MessageEventType.COMPLETED
            ]
        ensure.assert_not_awaited()
    finally:
        await gateway.shutdown()
        services.db.close()


async def test_lease_isolation_quota_expiry_and_outbound_cache(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    staging = MediaStaging()
    media = ChannelMedia(staging, "im", "one", max_bytes=4)
    other = ChannelMedia(staging, "im", "two", max_bytes=4)
    for bad in ("im/two/a", "../one/a", "/im/one/a", "im/one/..", "im/one/a/b", "im/one/a\\b"):
        with pytest.raises(ValueError):
            await media.save(b"a", bad)
    key = "im/one/a"
    with pytest.raises(OctopError):
        await media.save(b"12345", key)
    await media.save(b"1234", key)
    await media.save(b"1234", key)
    with pytest.raises(FileExistsError):
        await media.save(b"5678", key)
    with pytest.raises(ValueError):
        await other.read(key)
    cache = "im/_outbound/a"
    await other.save(b"5678", cache)
    await media.save(b"1234", cache)
    assert await media.read(cache) != await other.read(cache)
    await other.save(b"abcd", "im/two/b")
    with pytest.raises(OSError, match="full"):
        await media.save(b"z", "im/one/z")
    media.close()
    with pytest.raises(ValueError):
        await media.save(b"a", key)
    assert await other.read(cache) == b"5678"
    other.close()
    assert staging.size == staging.count == 0

    monkeypatch.setattr(ChannelMedia, "TTL_SECONDS", 0)
    renewed = ChannelMedia(staging, "im", "one", max_bytes=4)
    assert not await renewed.exists(key)
    await renewed.save(b"x", key)
    await asyncio.sleep(0.01)
    assert not await renewed.exists(key)
    assert staging.size == staging.count == 0


async def test_passive_group_media_reused_only_by_activated_turn() -> None:
    media = ChannelMedia(MediaStaging(), "im", "ch", max_bytes=1024)
    group = GroupContextManager(GroupContextConfig(enabled=True, visibility="all"))
    key = "im/ch/background.png"
    passive = InboundMessage(
        channel_type="im",
        channel_id="ch",
        tenant_id="agent",
        channel_subject=ChannelSubject(subject_id="group", chat_type="group"),
        metadata={"chat_type": "group", "sender_id": "member"},
        content=[ImageContent(local_path=key)],
    )
    assert group.should_persist_media(passive)
    await media.save(_PNG, key)
    assert group.prepare(passive) is None
    mention = passive.model_copy(
        update={
            "content": [TextContent(text="describe")],
            "metadata": {**passive.metadata, "bot_mentioned": True},
        }
    )
    prepared = group.prepare(mention)
    assert prepared is not None
    target = AsyncMock()
    with pytest.raises(ValueError, match="changed"):
        await media.promote(prepared, target, current=lambda: False)
    target.save.assert_not_awaited()
    target.save.side_effect = OSError("offline")
    with pytest.raises(OSError):
        await media.promote(prepared, target, current=lambda: True)
    assert await media.exists(key)
    target.save.side_effect = None
    await media.promote(prepared, target, current=lambda: True)
    assert target.save.await_count == 2
    assert target.save.await_args_list[0] == target.save.await_args_list[1]
    assert target.save.await_args_list[0].args[0] == _PNG
    assert await media.exists(key)
    media.close()

    # Stale passive history must neither block the current message nor expose
    # a missing path to the model. The SDK's own buffer must remain unchanged.
    next_turn = group.prepare(mention.model_copy(update={"group_context": None}))
    assert next_turn is not None and next_turn.group_context
    assert next_turn.group_context.messages[0].content[0] == ImageContent(local_path=key)
    renewed = ChannelMedia(MediaStaging(), "im", "ch", max_bytes=1024)
    await renewed.promote(next_turn, target, current=lambda: True)
    assert not next_turn.group_context.messages[0].content
    assert target.save.await_count == 2


@pytest.mark.parametrize("kind", ["weixin", "feishu"])
@pytest.mark.parametrize("identical", [False, True], ids=["different-bytes", "same-bytes"])
async def test_concurrent_same_second_uploads_are_isolated_until_promoted(
    kind: str, identical: bool, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Weixin names the first image in each message in_image_0.png. Feishu
    # file uploads keep the sender's filename. Both SDK keys use whole seconds.
    monkeypatch.setattr("time.time", lambda: 1_700_000_000)
    data = {"alice": _PNG, "bob": _PNG if identical else _PNG + b"other"}
    cls = WeixinChannel if kind == "weixin" else FeishuChannel
    monkeypatch.setattr(cls, "start", AsyncMock())
    monkeypatch.setattr(cls, "stop", AsyncMock())
    monkeypatch.setattr(WeixinChannel, "_ensure_http", AsyncMock(return_value=object()))
    monkeypatch.setattr(
        "octop_gateway.channels.weixin.media.download_and_decrypt",
        AsyncMock(side_effect=lambda _, media, _key: data[media["encrypt_query_param"]]),
    )
    monkeypatch.setattr(
        FeishuChannel,
        "fetch_remote_media",
        AsyncMock(
            side_effect=lambda url: (data["alice" if "alice" in url else "bob"], "image/png")
        ),
    )
    staging = MediaStaging()
    media = ChannelMedia(staging, kind, "ch", max_bytes=1024)
    manager = StagingChannelManager(channels={}, media_backend=staging)
    config = {"token": "fake"} if kind == "weixin" else {"app_id": "fake", "app_secret": "fake"}
    await manager.start()
    try:
        with staging.during_start(media):
            await manager.add_channel(
                kind, config, channel_id="ch", tenant_id="bot", processor=MagicMock()
            )
        channel = manager.get_channel("ch")
        assert channel is not None
        channel.set_media_backend(media)

        async def prepare(sender: str) -> InboundMessage:
            if kind == "weixin":
                payload = {
                    "from_user_id": sender,
                    "item_list": [
                        {"type": 2, "image_item": {"media": {"encrypt_query_param": sender}}}
                    ],
                }
            else:
                payload = {
                    "chat_id": sender,
                    "sender": {"sender_id": sender},
                    "message_id": sender,
                    "message_type": "file",
                    "content": json.dumps({"file_key": sender, "file_name": "photo.png"}),
                }
            prepared = await channel._prepare_inbound(payload)
            assert prepared is not None
            return prepared[0]

        first, second = await asyncio.gather(prepare("alice"), prepare("bob"))
        assert channel.get_debounce_key(first) != channel.get_debounce_key(second)
        key1, key2 = first.content[0].local_path, second.content[0].local_path
        assert key1 and key2 and key1 != key2 and staging.count == 2
        target = AsyncMock()
        await media.promote(second, target, current=lambda: True)
        target.save.assert_awaited_once_with(data["bob"], second.content[0].local_path)
        assert not await media.exists(key2)
        assert await media.read(key1) == data["alice"]
        await media.promote(first, target, current=lambda: True)
        target.save.assert_awaited_with(data["alice"], first.content[0].local_path)
        assert first.content[0].local_path != second.content[0].local_path
        expected_name = (
            "1700000000_in_image_0.png" if kind == "weixin" else "1700000000_0_photo.png"
        )
        assert Path(first.content[0].local_path).name == expected_name
        assert Path(second.content[0].local_path).name == expected_name
        assert staging.count == staging.size == 0
    finally:
        await manager.stop()
        media.close()


async def test_same_name_after_transfer_never_overwrites_first_image() -> None:
    media = ChannelMedia(MediaStaging(), "im", "ch", max_bytes=1024)
    target = AsyncMock()
    key = "im/ch/image.png"
    for data in (b"first", b"second"):
        await media.save(data, key)
        msg = InboundMessage(channel_id="ch", content=[ImageContent(local_path=key)])
        await media.promote(msg, target, current=lambda: True)
        assert not await media.exists(key)
    first, second = target.save.await_args_list
    assert first.args[1] != second.args[1]


async def test_url_only_and_inline_parts_pass_through_but_private_failed_upload_does_not() -> None:
    media = ChannelMedia(MediaStaging(), "feishu", "ch", max_bytes=1024)
    target = AsyncMock()
    msg = InboundMessage(
        channel_id="ch",
        content=[ImageContent(url="https://example.org/image.png"), ImageContent(data="YWJj")],
    )
    await media.promote(msg, target, current=lambda: True)
    target.save.assert_not_awaited()
    msg.content = [
        ImageContent(url="https://open.feishu.cn/open-apis/im/v1/messages/a/resources/b")
    ]
    with pytest.raises(FileNotFoundError):
        await media.promote(msg, target, current=lambda: True)
