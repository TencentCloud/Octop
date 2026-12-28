"""GlobalProcessor side-notifies TrajectoryService without changing stream payloads."""

from __future__ import annotations

import asyncio
import json
import time
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from octop_gateway.models import ChannelSubject, InboundMessage, TextContent

from octop.infra.gateway.process.processor import GlobalProcessor
from octop.infra.gateway.slash.dispatcher import SlashDispatcher
from octop.infra.gateway.ws import WS_CHANNEL_ID

_TOOL_CHUNK = {
    "type": "tool_call_chunk",
    "id": "call_1",
    "name": "read_file",
    "args": {"path": "a.py"},
}


class _RecordingService:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, dict[str, Any]]] = []
        self.finished: list[tuple[str, dict[str, Any] | None]] = []

    def observe_chunk(self, agent_id: str, thread_id: str, chunk: dict[str, Any]) -> None:
        self.calls.append((agent_id, thread_id, chunk))

    def finish_turn(self, thread_id: str, usage: dict[str, Any] | None = None) -> None:
        self.finished.append((thread_id, usage))


class _BoomService:
    def observe_chunk(self, *_args: object, **_kwargs: object) -> None:
        raise RuntimeError("observe down")

    def finish_turn(self, *_args: object, **_kwargs: object) -> None:
        raise RuntimeError("finish down")


def _processor(
    *,
    trajectory_service: object | None,
    enable_trajectory: bool = True,
) -> GlobalProcessor:
    async def _stream(*_args: object, **_kwargs: object):
        yield dict(_TOOL_CHUNK)

    agent_manager = MagicMock()
    agent_manager.ensure_expert_runtime = AsyncMock()
    agent_manager.stream = _stream
    agent_manager.merge_turn_mcp_servers = MagicMock(return_value=None)
    agent_manager.prepare_chat_mcp = AsyncMock(return_value=[])

    agent_row = MagicMock()
    agent_row.user_id = 1
    agent_row.config_json = json.dumps({} if enable_trajectory else {"enable_trajectory": False})
    agent_row.system_prompt = None
    agent_repo = MagicMock()
    agent_repo.get = MagicMock(return_value=agent_row)

    return GlobalProcessor(
        agent_manager=agent_manager,
        thread_registry=MagicMock(),
        audit_repo=MagicMock(),
        agent_repo=agent_repo,
        user_repo=MagicMock(),
        connector_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
        usage_repo=None,
        gateway=None,
        trajectory_service=trajectory_service,
    )


def _dashboard_msg() -> InboundMessage:
    return InboundMessage(
        channel_id=WS_CHANNEL_ID,
        channel_type="dashboard",
        tenant_id="agent-1",
        channel_subject=ChannelSubject(subject_id="1"),
        content=[TextContent(text="read a.py")],
        metadata={"session_key": "sk", "thread_id": "thread-1"},
    )


@pytest.mark.asyncio
async def test_iter_turn_chunks_observes_tool_chunk() -> None:
    service = _RecordingService()
    processor = _processor(trajectory_service=service)

    chunks = [c async for c in processor.iter_turn_chunks(_dashboard_msg())]

    assert any(c.get("type") == "tool_call_chunk" for c in chunks)
    assert chunks[-1]["type"] == "done"
    tool_calls = [call for call in service.calls if call[2].get("type") == "tool_call_chunk"]
    assert len(tool_calls) == 1
    agent_id, thread_id, chunk = tool_calls[0]
    assert agent_id == "agent-1"
    assert thread_id == "thread-1"
    assert chunk["name"] == "read_file"


@pytest.mark.asyncio
async def test_iter_turn_chunks_observes_user_before_stream() -> None:
    service = _RecordingService()
    processor = _processor(trajectory_service=service)

    chunks = [c async for c in processor.iter_turn_chunks(_dashboard_msg())]

    assert any(c.get("type") == "tool_call_chunk" for c in chunks)
    assert [call[2]["type"] for call in service.calls][0] == "user"
    user_chunk = service.calls[0][2]
    assert "read a.py" in str(user_chunk.get("content") or "")
    assert service.calls[0][0] == "agent-1"
    assert service.calls[0][1] == "thread-1"
    assert service.finished == [("thread-1", None)]


@pytest.mark.asyncio
async def test_iter_turn_chunks_continues_when_observe_raises() -> None:
    processor = _processor(trajectory_service=_BoomService())

    chunks = [c async for c in processor.iter_turn_chunks(_dashboard_msg())]

    tool = next(c for c in chunks if c.get("type") == "tool_call_chunk")
    assert tool["name"] == "read_file"
    assert chunks[-1]["type"] == "done"


@pytest.mark.asyncio
async def test_iter_turn_chunks_noop_when_service_absent() -> None:
    processor = _processor(trajectory_service=None)

    chunks = [c async for c in processor.iter_turn_chunks(_dashboard_msg())]

    assert any(c.get("type") == "tool_call_chunk" for c in chunks)
    assert chunks[-1]["type"] == "done"


@pytest.mark.asyncio
async def test_iter_turn_chunks_finishes_trajectory_when_cancelled() -> None:
    service = _RecordingService()
    processor = _processor(trajectory_service=service)

    async def cancelled_stream(*_args: object, **_kwargs: object):
        yield {"type": "token", "content": "partial"}
        raise asyncio.CancelledError

    processor._agent_manager.stream = cancelled_stream  # noqa: SLF001

    with pytest.raises(asyncio.CancelledError):
        _ = [chunk async for chunk in processor.iter_turn_chunks(_dashboard_msg())]

    assert service.finished == [("thread-1", None)]


@pytest.mark.asyncio
async def test_iter_turn_chunks_skips_observe_when_trajectory_disabled() -> None:
    service = _RecordingService()
    processor = _processor(trajectory_service=service, enable_trajectory=False)

    chunks = [c async for c in processor.iter_turn_chunks(_dashboard_msg())]

    assert any(c.get("type") == "tool_call_chunk" for c in chunks)
    assert chunks[-1]["type"] == "done"
    assert service.calls == []
    assert service.finished == []


@pytest.mark.asyncio
async def test_persisted_observe_waits_off_the_event_loop() -> None:
    """A slow trajectory write must not freeze other tasks on the loop."""
    loop = asyncio.get_running_loop()
    entered = asyncio.Event()
    release = asyncio.Event()
    progressed = asyncio.Event()

    class _BlockingService:
        def observe_chunk(self, *_args: object, **_kwargs: object) -> None:
            loop.call_soon_threadsafe(entered.set)
            deadline = time.monotonic() + 2
            while not release.is_set():
                if time.monotonic() > deadline:
                    raise TimeoutError("event loop did not progress during trajectory write")
                time.sleep(0.01)

        def finish_turn(self, *_args: object, **_kwargs: object) -> None:
            return None

    processor = _processor(trajectory_service=_BlockingService())

    async def _other_work() -> None:
        await entered.wait()
        progressed.set()
        release.set()

    other = asyncio.create_task(_other_work())
    chunks = [c async for c in processor.iter_turn_chunks(_dashboard_msg())]
    await other

    assert progressed.is_set()
    assert chunks[-1]["type"] == "done"


def _im_msg() -> InboundMessage:
    return InboundMessage(
        channel_id="feishu-1",
        channel_type="feishu",
        tenant_id="agent-1",
        channel_subject=ChannelSubject(subject_id="ou_123"),
        content=[TextContent(text="hello from im")],
        metadata={"chat_id": "oc_1"},
    )


@pytest.mark.asyncio
async def test_im_call_observes_user_tool_and_finishes_trajectory() -> None:
    service = _RecordingService()
    processor = _processor(trajectory_service=service)
    processor._thread_registry.get_or_create_by_key = AsyncMock(return_value="thread-im-1")

    events = [ev async for ev in processor(_im_msg())]

    assert events
    assert service.calls[0][0] == "agent-1"
    assert service.calls[0][1] == "thread-im-1"
    assert service.calls[0][2]["type"] == "user"
    assert service.calls[0][2]["source"] == "feishu"
    assert "hello from im" in str(service.calls[0][2].get("content") or "")
    tool_calls = [call for call in service.calls if call[2].get("type") == "tool_call_chunk"]
    assert len(tool_calls) == 1
    assert tool_calls[0][2]["name"] == "read_file"
    assert len(service.finished) == 1
    assert service.finished[0][0] == "thread-im-1"


@pytest.mark.asyncio
async def test_im_call_skips_trajectory_when_disabled() -> None:
    service = _RecordingService()
    processor = _processor(trajectory_service=service, enable_trajectory=False)
    processor._thread_registry.get_or_create_by_key = AsyncMock(return_value="thread-im-2")

    events = [ev async for ev in processor(_im_msg())]

    assert events
    assert service.calls == []
    assert service.finished == []


@pytest.mark.asyncio
async def test_cron_deliver_agent_observes_trajectory() -> None:
    from octop.infra.cron.delivery import CronDeliveryCommand, CronDeliveryService

    service = _RecordingService()
    processor = _processor(trajectory_service=service)

    async def _cron_stream(*_args: object, **_kwargs: object):
        yield dict(_TOOL_CHUNK)
        yield {"type": "token", "content": "cron done"}

    agent_manager = MagicMock()
    agent_manager.stream = _cron_stream
    agent_manager.get_agent = MagicMock(return_value=None)
    agent_manager.get_row = MagicMock(return_value=None)
    agent_manager.prepare_chat_mcp = AsyncMock(return_value=[])
    agent_manager.merge_turn_mcp_servers = MagicMock(return_value=None)

    gateway = MagicMock()
    gateway.processor = processor
    gateway.push_session_text = AsyncMock()
    gateway.notify_dashboard_push = AsyncMock()
    gateway.thread_registry = MagicMock()

    repos = MagicMock()
    repos.agent_repo.get = MagicMock(return_value=None)
    repos.user_repo.get = MagicMock(return_value=None)

    delivery = CronDeliveryService(
        gateway=gateway,
        agent_manager=agent_manager,
        repos=repos,
    )
    delivery._project_best_effort = MagicMock()
    delivery._remember_thread_title = MagicMock()

    session = MagicMock()
    session.thread_id = "thread-cron-1"
    session.user_id = 1
    session.session_key = "cron:sk"
    session.channel_type = "cron"
    session.channel_id = "cron"

    command = CronDeliveryCommand(
        cron_id="cron-1",
        cron_name="daily-report",
        agent_id="agent-1",
        user_id=1,
        session_key="cron:sk",
        prompt="run daily report",
        fresh_thread=False,
        model=None,
        mcp_servers=[],
        task_type="agent",
    )

    await delivery._deliver_agent(command, session)

    assert service.calls[0][0] == "agent-1"
    assert service.calls[0][1] == "thread-cron-1"
    assert service.calls[0][2]["type"] == "user"
    assert service.calls[0][2]["source"] == "cron"
    assert service.calls[0][2]["content"] == "run daily report"
    tool_calls = [call for call in service.calls if call[2].get("type") == "tool_call_chunk"]
    assert len(tool_calls) == 1
    assert tool_calls[0][2]["name"] == "read_file"
    assert len(service.finished) == 1
    assert service.finished[0][0] == "thread-cron-1"


@pytest.mark.asyncio
async def test_cron_live_run_observes_trajectory() -> None:
    from octop.infra.cron.delivery import CronDeliveryCommand, CronDeliveryService
    from octop.infra.cron.live_run import _run_agent
    from octop.infra.gateway.session_execution import SessionExecutionRegistry

    service = _RecordingService()
    processor = _processor(trajectory_service=service)

    async def _cron_stream(*_args: object, **_kwargs: object):
        yield dict(_TOOL_CHUNK)
        yield {"type": "token", "content": "live cron done"}

    agent_manager = MagicMock()
    agent_manager.stream = _cron_stream
    agent_manager.get_agent = MagicMock(return_value=None)
    agent_manager.get_row = MagicMock(return_value=None)
    agent_manager.prepare_chat_mcp = AsyncMock(return_value=[])
    agent_manager.merge_turn_mcp_servers = MagicMock(return_value=None)

    gateway = MagicMock()
    gateway.processor = processor
    gateway.ws_hub = None
    gateway.push_session_text = AsyncMock()
    gateway.notify_dashboard_push = AsyncMock()
    gateway.thread_registry = MagicMock()

    repos = MagicMock()
    repos.agent_repo.get = MagicMock(return_value=None)
    repos.user_repo.get = MagicMock(return_value=None)

    delivery = CronDeliveryService(
        gateway=gateway,
        agent_manager=agent_manager,
        repos=repos,
    )
    delivery._project_best_effort = MagicMock()
    delivery._remember_thread_title = MagicMock()

    session = MagicMock()
    session.thread_id = "thread-live-cron-1"
    session.user_id = 1
    session.session_key = "cron:live"
    session.channel_type = "cron"
    session.channel_id = "cron"

    command = CronDeliveryCommand(
        cron_id="cron-2",
        cron_name="live-report",
        agent_id="agent-1",
        user_id=1,
        session_key="cron:live",
        prompt="run live report",
        fresh_thread=False,
        model=None,
        mcp_servers=[],
        task_type="agent",
    )

    out = await _run_agent(
        delivery,
        command,
        session,
        SessionExecutionRegistry(),
        "run-1",
        None,
    )

    assert out == "live cron done"
    assert service.calls[0][0] == "agent-1"
    assert service.calls[0][1] == "thread-live-cron-1"
    assert service.calls[0][2]["type"] == "user"
    assert service.calls[0][2]["source"] == "cron"
    assert service.calls[0][2]["content"] == "run live report"
    tool_calls = [call for call in service.calls if call[2].get("type") == "tool_call_chunk"]
    assert len(tool_calls) == 1
    assert len(service.finished) == 1
    assert service.finished[0][0] == "thread-live-cron-1"


@pytest.mark.asyncio
async def test_im_ask_awaiting_more_does_not_finish_trajectory_early() -> None:
    from octop_gateway.models import MessageEvent

    service = _RecordingService()
    processor = _processor(trajectory_service=service)

    ask_record = MagicMock()
    ask_record.thread_id = "thread-ask-1"
    processor._hitl.resolve_ask_pending = MagicMock(return_value=ask_record)

    async def _awaiting_more(*_args: object, outcome: Any = None, **_kwargs: object):
        if outcome is not None:
            outcome.awaiting_more = True
        yield MessageEvent.text("next question")

    processor._hitl.iter_answer_resolution = _awaiting_more

    events = [ev async for ev in processor(_im_msg())]

    assert any(ev.type.value == "message" for ev in events)
    assert service.calls == []
    assert service.finished == []


@pytest.mark.asyncio
async def test_aobserve_trajectory_offloads_first_token_then_uses_in_memory_fast_path() -> None:
    class _FastPathService:
        def __init__(self) -> None:
            self.assistant_open = False
            self.fast_calls = 0
            self.observe_calls = 0

        def try_observe_in_memory(
            self, _agent_id: str, _thread_id: str, chunk: dict[str, Any]
        ) -> bool:
            self.fast_calls += 1
            return self.assistant_open and chunk.get("type") in ("token", "reasoning")

        def observe_chunk(self, _agent_id: str, _thread_id: str, chunk: dict[str, Any]) -> None:
            self.observe_calls += 1
            if chunk.get("type") == "token":
                self.assistant_open = True

    service = _FastPathService()
    processor = _processor(trajectory_service=service)
    offloop_calls: list[dict[str, Any]] = []
    real_offloop = processor._offloop  # noqa: SLF001

    async def _tracking_offloop(fn: Any, /, *args: Any, **kwargs: Any) -> Any:
        offloop_calls.append(dict(kwargs))
        return await real_offloop(fn, *args, **kwargs)

    processor._offloop = _tracking_offloop  # type: ignore[method-assign]  # noqa: SLF001

    await processor._aobserve_trajectory(  # noqa: SLF001
        agent_id="agent-1",
        thread_id="thread-1",
        chunk={"type": "token", "content": "first"},
        enabled=True,
    )
    await processor._aobserve_trajectory(  # noqa: SLF001
        agent_id="agent-1",
        thread_id="thread-1",
        chunk={"type": "token", "content": "second"},
        enabled=True,
    )

    assert len(offloop_calls) == 1
    assert service.observe_calls == 1
    assert service.fast_calls == 2
