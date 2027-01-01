"""Friendly IM error responses when a bound expert has been deleted."""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest
from octop_gateway.models import ChannelSubject, InboundMessage, MessageEventType, TextContent

from octop.i18n import tr
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.process.processor import GlobalProcessor
from octop.infra.gateway.slash.dispatcher import SlashDispatcher


def _make_processor(ensure_error: OctopError) -> GlobalProcessor:
    agent_manager = MagicMock()
    agent_manager.ensure_expert_runtime = AsyncMock(side_effect=ensure_error)

    agent_repo = MagicMock()
    agent_repo.get = MagicMock(return_value=None)

    thread_registry = MagicMock()
    thread_registry.get_bound_thread_id = MagicMock(return_value=None)
    thread_registry.get_or_create_by_key = AsyncMock(return_value="thread-1")

    user_repo = MagicMock()
    user_repo.get = MagicMock(return_value=None)
    user_repo.get_by_id = MagicMock(return_value=None)

    return GlobalProcessor(
        agent_manager=agent_manager,
        thread_registry=thread_registry,
        audit_repo=MagicMock(),
        agent_repo=agent_repo,
        user_repo=user_repo,
        connector_repo=MagicMock(),
        dispatcher=SlashDispatcher(),
        usage_repo=None,
        gateway=None,
    )


def _im_msg(text: str, *, channel_type: str = "telegram") -> InboundMessage:
    return InboundMessage(
        channel_id="ch-1",
        channel_type=channel_type,
        tenant_id="deleted-agent",
        channel_subject=ChannelSubject(subject_id="u-1"),
        content=[TextContent(text=text)],
        metadata={"session_key": "sk-1"},
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("text", "channel_type", "locale"),
    [
        ("hello", "telegram", "en"),
        ("你好", "feishu", "zh"),
        ("/status", "telegram", "en"),
        ("/approve", "feishu", "zh"),
    ],
)
async def test_im_call_returns_friendly_error_when_agent_deleted(
    text: str,
    channel_type: str,
    locale: str,
) -> None:
    processor = _make_processor(OctopError(ErrorCode.AGENT_NOT_FOUND, "agent missing"))

    events = [ev async for ev in processor(_im_msg(text, channel_type=channel_type))]

    assert [ev.type for ev in events] == [MessageEventType.ERROR, MessageEventType.COMPLETED]
    assert events[0].error == tr("channel.agent_deleted", locale)


@pytest.mark.asyncio
async def test_im_call_reraises_non_not_found_octop_error() -> None:
    processor = _make_processor(OctopError(ErrorCode.AGENT_FAILED, "boom"))

    with pytest.raises(OctopError) as exc_info:
        _ = [ev async for ev in processor(_im_msg("hello"))]

    assert exc_info.value.code == ErrorCode.AGENT_FAILED
