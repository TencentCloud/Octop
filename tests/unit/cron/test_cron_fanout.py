"""Extra delivery targets: one run, several chats."""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest

from octop.infra.cron.delivery import CronDeliveryCommand, CronDeliveryService


def _service(gateway: MagicMock) -> CronDeliveryService:
    return CronDeliveryService(
        gateway=gateway,
        agent_manager=MagicMock(),
        repos=MagicMock(),
    )


def _command(*extra: str) -> CronDeliveryCommand:
    return CronDeliveryCommand(
        cron_id="c1",
        cron_name="mail",
        agent_id="a1",
        user_id=1,
        session_key="agent:telegram:1:dm",
        prompt="p",
        fresh_thread=False,
        task_type="text",
        model=None,
        mcp_servers=(),
        extra_session_keys=tuple(extra),
    )


@pytest.mark.asyncio
async def test_fanout_pushes_every_target() -> None:
    gateway = MagicMock()
    gateway.push_text_from_session = AsyncMock()
    await _service(gateway)._fanout(_command("agent:feishu:2:dm", "agent:wechat:3:dm"), "hi")
    keys = [c.args[1] for c in gateway.push_text_from_session.await_args_list]
    assert keys == ["agent:feishu:2:dm", "agent:wechat:3:dm"]
    assert all(c.args[2] == "hi" for c in gateway.push_text_from_session.await_args_list)


@pytest.mark.asyncio
async def test_fanout_skips_primary_and_blank() -> None:
    gateway = MagicMock()
    gateway.push_text_from_session = AsyncMock()
    await _service(gateway)._fanout(_command("agent:telegram:1:dm"), "hi")
    gateway.push_text_from_session.assert_not_awaited()
    await _service(gateway)._fanout(_command("agent:feishu:2:dm"), "   ")
    gateway.push_text_from_session.assert_not_awaited()


@pytest.mark.asyncio
async def test_fanout_isolates_failures() -> None:
    gateway = MagicMock()
    gateway.push_text_from_session = AsyncMock(
        side_effect=[RuntimeError("boom"), None]
    )
    await _service(gateway)._fanout(_command("a", "b"), "hi")
    assert gateway.push_text_from_session.await_count == 2
