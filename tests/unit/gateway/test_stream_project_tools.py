"""tests/unit/gateway/test_stream_project_tools.py"""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from langchain_core.messages import ToolMessage
from octop_gateway.channels.weixin.channel import WeixinAccountConfig, WeixinChannel, WeixinConfig
from octop_gateway.models import ChannelSubject, ImageContent, MessageEventType
from tests.support.fakes import FakeHarnessAgent

from octop.i18n import tr
from octop.infra.gateway.process.stream_project import (
    enrich_tool_stream_chunk,
    project_resume_stream,
    project_stream,
)


@pytest.mark.parametrize("resume", [False, True])
@pytest.mark.parametrize("available,locale", [(True, "zh"), (False, "zh"), (False, "en")])
@pytest.mark.asyncio
async def test_generated_media_projection_uses_workspace_and_user_locale(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, available: bool, locale: str, resume: bool
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    agent = FakeHarnessAgent()
    agent.use_workspace_dir(tmp_path / "workspace")
    path = "generated/images/result.png"
    if available:
        await agent.workspace.aupload_bytes(path, b"PNG")
    result = {
        "type": "tool_result",
        "messages": [
            ToolMessage(
                name="generate_image",
                tool_call_id="generate-1",
                content=json.dumps(
                    {
                        "type": "image_gen_tool_result",
                        "images": [{"path": path, "mediaType": "image/png"}],
                    }
                ),
            )
        ],
    }

    async def stream(*_args, **_kwargs):
        yield {
            "type": "tool_call_chunk",
            "name": "generate_image",
            "args": "{}",
            "id": "generate-1",
        }
        yield result
        yield result  # Harness history replay must not resend media or errors.

    manager = MagicMock()
    manager.get_agent.return_value = agent
    manager.stream = stream
    manager.resume_hitl = stream
    events = [
        event
        async for event in (
            project_resume_stream(manager, "agent-1", "thread-1", [], locale=locale)
            if resume
            else project_stream(manager, "agent-1", {}, locale=locale)
        )
    ]
    deliveries = [
        event
        for event in events
        if event.type in {MessageEventType.MESSAGE, MessageEventType.ERROR}
    ]

    assert len(deliveries) == 1
    if available:
        assert deliveries[0].type == MessageEventType.MESSAGE
        part = deliveries[0].content[0]
        assert isinstance(part, ImageContent)
        assert part.data == "UE5H"
        assert not part.url
    else:
        assert deliveries[0].type == MessageEventType.ERROR
        assert deliveries[0].error == tr("channel.media_delivery_failed", locale)
        assert path not in deliveries[0].model_dump_json()


@pytest.mark.parametrize("same_content", [False, True])
@pytest.mark.parametrize("resume", [False, True])
@pytest.mark.parametrize("upload_failed", [False, True])
@pytest.mark.asyncio
async def test_explicit_send_is_not_suppressed_without_delivery_receipt(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    same_content: bool,
    resume: bool,
    upload_failed: bool,
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    agent = FakeHarnessAgent()
    agent.use_workspace_dir(tmp_path / "workspace")
    path = "generated/images/result.png"
    await agent.workspace.aupload_bytes(path, b"PNG")

    generated = {
        "type": "tool_result",
        "messages": [
            ToolMessage(
                name="generate_image",
                tool_call_id="generate-1",
                content=json.dumps(
                    {
                        "type": "image_gen_tool_result",
                        "images": [{"path": path, "mediaType": "image/png"}],
                    }
                ),
            )
        ],
    }
    sent = {
        "type": "tool_result",
        "messages": [
            ToolMessage(
                name="send_file_to_user",
                tool_call_id="send-2",
                content=json.dumps(
                    {
                        "type": "image",
                        "path": path,
                        "filename": "result.png",
                        "source": {
                            "type": "url",
                            "url": path,
                            "media_type": "image/png",
                        },
                    }
                ),
            )
        ],
    }

    async def stream(*_args, **_kwargs):
        await agent.workspace.aupload_bytes(path, b"PNG")
        yield {
            "type": "tool_call_chunk",
            "name": "generate_image",
            "args": "{}",
            "index": 0,
            "id": "generate-1",
        }
        yield generated
        if not same_content:
            await agent.workspace.aupload_bytes(path, b"NEW")
        yield {
            "type": "tool_call_chunk",
            "name": "send_file_to_user",
            "args": "{}",
            "index": 1,
            "id": "send-2",
        }
        yield sent
        yield generated  # History replay is still suppressed by tool-call id.
        yield sent

    manager = MagicMock()
    manager.get_agent.return_value = agent
    manager.stream = stream
    manager.resume_hitl = stream
    for _turn in range(2):
        account = WeixinAccountConfig(account_id="test-account", token="test-token")
        channel = WeixinChannel(MagicMock(), config=WeixinConfig(accounts=[account]))
        channel._mark_content = AsyncMock()
        channel._send_media_fallback_unlocked = AsyncMock()
        item = {"type": 2, "image_item": {"media": {}}}
        channel._upload_media_part = AsyncMock(side_effect=[None if upload_failed else item, item])
        api = SimpleNamespace(
            send_items=AsyncMock(return_value=SimpleNamespace(context_token="", data={}))
        )
        channel._api = AsyncMock(return_value=api)
        subject = ChannelSubject(
            subject_id="test-user", metadata={"account_id": account.account_id}
        )
        media = []
        events = (
            project_resume_stream(manager, "agent-1", "thread-1", [], locale="zh")
            if resume
            else project_stream(manager, "agent-1", {}, locale="zh")
        )
        async for event in events:
            if event.type == MessageEventType.MESSAGE:
                media.extend(part for part in event.content if isinstance(part, ImageContent))
                # Keep projection and real channel delivery interleaved, including
                # the upload-failure fallback that returns without raising.
                await channel._deliver_event(subject, event)

        assert [part.data for part in media] == ["UE5H", "UE5H" if same_content else "TkVX"]
        assert channel._upload_media_part.await_count == 2
        assert channel._send_media_fallback_unlocked.await_count == int(upload_failed)
        assert api.send_items.await_count == (1 if upload_failed else 2)


def test_enrich_tool_stream_chunk_adds_display_name():
    chunk = {"type": "tool_call_chunk", "name": "read_file", "args": "{"}
    out = enrich_tool_stream_chunk(chunk, "zh")
    assert out["display_name"] == "读取文件"
    assert out["name"] == "read_file"


def test_enrich_tool_stream_chunk_ignores_non_tool():
    chunk = {"type": "token", "content": "hi"}
    assert enrich_tool_stream_chunk(chunk, "zh") is chunk


def test_tool_start_event_carries_localized_hint():
    from octop_gateway.models import MessageEvent

    from octop.i18n import channel_tool_hint_start

    label = "读取文件"
    event = MessageEvent.tool_start(
        label,
        tool_hint_text=channel_tool_hint_start(label, "zh"),
    )
    assert event.metadata["tool_hint_text"] == channel_tool_hint_start(label, "zh")
    assert "正在调用工具" in event.metadata["tool_hint_text"]


async def test_project_stream_does_not_pop_file_changes_and_processor_drains_on_success(
    tmp_path, monkeypatch
) -> None:
    from unittest.mock import AsyncMock, MagicMock

    from octop_gateway.models import ChannelSubject, InboundMessage, TextContent

    from octop.infra.agents.file_checkpoints import load_checkpoints
    from octop.infra.gateway.process.processor import GlobalProcessor
    from octop.infra.gateway.process.stream_project import project_stream
    from octop.infra.gateway.slash.dispatcher import SlashDispatcher
    from octop.infra.history.projection import TurnHistoryTracker

    popped: list[str] = []
    discarded: list[str] = []

    class _FakeAgent:
        def pop_file_changes(self, thread_id: str) -> list[dict[str, object]]:
            popped.append(thread_id)
            return [{"path": "note.md", "before": None, "after": "hello"}]

        def discard_file_changes(self, thread_id: str) -> None:
            discarded.append(thread_id)

    async def _ok_stream(_agent_id: str, _request: dict[str, object]):
        yield {"type": "token", "content": "done"}
        yield {
            "type": "state_update",
            "data": {"messages": [{"role": "assistant", "content": "done", "id": "ai-msg-1"}]},
        }

    agent_manager = MagicMock()
    agent_manager.ensure_expert_runtime = AsyncMock()
    agent_manager.get_agent.return_value = _FakeAgent()
    agent_manager.get_config.return_value = {}
    agent_manager.get_row.return_value = None
    agent_manager.stream.side_effect = _ok_stream
    agent_manager.merge_turn_mcp_servers.return_value = []
    agent_manager.default_mcp_servers.return_value = []
    agent_manager.default_knowledge_base_ids.return_value = []
    agent_manager.prepare_chat_mcp = AsyncMock(return_value=[])
    agent_manager.providers = MagicMock()
    agent_manager.providers.is_model_ref_usable.return_value = False
    agent_manager.providers.resolve_explicit_default_model.return_value = None
    agent_manager.providers.resolve_model_for_multimodal_turn.side_effect = lambda ref, **_k: ref
    agent_manager.get_thread_model.return_value = None
    agent_manager.resolve_fallback_model_ref.return_value = None

    # 1. project_stream itself must never touch pop_file_changes() directly.
    tracker = TurnHistoryTracker.from_request({"messages": [{"role": "user", "content": "hi"}]})
    events = [
        ev
        async for ev in project_stream(
            agent_manager,
            "agent-1",
            {},
            history_tracker=tracker,
        )
    ]
    assert events
    assert popped == []
    assert discarded == []

    # 2. Full GlobalProcessor IM turn persists checkpoints cleanly via pop_file_changes(thread_id).
    workspace = tmp_path / "ws"
    workspace.mkdir()
    agent_manager.resolve_workspace_dir.return_value = workspace
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    thread_registry = MagicMock()
    thread_registry.get_or_create_by_key = AsyncMock(return_value="thr-ok")
    thread_registry.get_thread.return_value = None
    thread_registry.touch_last_active = MagicMock()
    thread_registry.set_title_if_null = MagicMock()
    agent_repo = MagicMock()
    agent_repo.get.return_value = MagicMock(user_id=1, default_model=None, config_json=None)

    processor = GlobalProcessor(
        agent_manager=agent_manager,
        thread_registry=thread_registry,
        audit_repo=MagicMock(),
        agent_repo=agent_repo,
        user_repo=MagicMock(),
        connector_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
        thread_message_repo=MagicMock(),
    )
    processor.teams.stamp_host_runtime = MagicMock()
    msg = InboundMessage(
        channel_id="qq",
        channel_type="qq",
        tenant_id="agent-1",
        channel_subject=ChannelSubject(subject_id="u1"),
        content=[TextContent(text="write note")],
    )
    out = [ev async for ev in processor(msg)]
    assert out
    assert popped == ["thr-ok"]
    assert discarded == []
    assert load_checkpoints(workspace, "thr-ok", "ai-msg-1") == [
        {"path": "note.md", "before": None, "after": "hello"}
    ]


async def test_processor_discards_file_changes_when_project_stream_fails() -> None:
    from unittest.mock import AsyncMock, MagicMock

    from octop_gateway.models import ChannelSubject, InboundMessage, MessageEventType, TextContent

    from octop.infra.gateway.process.processor import GlobalProcessor
    from octop.infra.gateway.slash.dispatcher import SlashDispatcher

    popped: list[str] = []
    discarded: list[str] = []

    class _FakeAgent:
        def pop_file_changes(self, thread_id: str) -> list[dict[str, object]]:
            popped.append(thread_id)
            return []

        def discard_file_changes(self, thread_id: str) -> None:
            discarded.append(thread_id)

    async def _failing_stream(_agent_id: str, _request: dict[str, object]):
        raise RuntimeError("Error code: 400 - image_invalid")
        yield {}

    agent_manager = MagicMock()
    agent_manager.ensure_expert_runtime = AsyncMock()
    agent_manager.get_agent.return_value = _FakeAgent()
    agent_manager.get_config.return_value = {}
    agent_manager.get_row.return_value = None
    agent_manager.stream.side_effect = _failing_stream
    agent_manager.merge_turn_mcp_servers.return_value = []
    agent_manager.default_mcp_servers.return_value = []
    agent_manager.default_knowledge_base_ids.return_value = []
    agent_manager.prepare_chat_mcp = AsyncMock(return_value=[])
    agent_manager.providers = MagicMock()
    agent_manager.providers.is_model_ref_usable.return_value = False
    agent_manager.providers.resolve_explicit_default_model.return_value = None
    agent_manager.providers.resolve_model_for_multimodal_turn.side_effect = lambda ref, **_k: ref
    agent_manager.get_thread_model.return_value = None
    agent_manager.resolve_fallback_model_ref.return_value = None

    thread_registry = MagicMock()
    thread_registry.get_or_create_by_key = AsyncMock(return_value="thr-fail")
    thread_registry.get_thread.return_value = None
    thread_registry.touch_last_active = MagicMock()
    thread_registry.set_title_if_null = MagicMock()
    agent_repo = MagicMock()
    agent_repo.get.return_value = MagicMock(user_id=1, default_model=None, config_json=None)

    processor = GlobalProcessor(
        agent_manager=agent_manager,
        thread_registry=thread_registry,
        audit_repo=MagicMock(),
        agent_repo=agent_repo,
        user_repo=MagicMock(),
        connector_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
    )
    processor.teams.stamp_host_runtime = MagicMock()
    msg = InboundMessage(
        channel_id="qq",
        channel_type="qq",
        tenant_id="agent-1",
        channel_subject=ChannelSubject(subject_id="u1"),
        content=[TextContent(text="boom")],
    )
    events = [ev async for ev in processor(msg)]
    assert any(ev.type == MessageEventType.ERROR for ev in events)
    assert popped == []
    assert discarded == ["thr-fail"]
