"""WeCom approval clicks through the real SDK dispatcher.

The unit tests call ``_on_template_card`` directly. This live test feeds an
official ``aibot_event_callback`` frame into ``wecom_aibot_sdk``'s
``MessageHandler``, which is the object the socket uses. That is what dropped
the 「放通所有」 click: the SDK emits ``event.template_card_event``, and the
sender lives under ``body.event``.

The socket itself is not opened. A second login with the same bot id would
disconnect the bot that is already running.

Run::

    uv run pytest tests/live/test_wecom_approval_card.py -m live -v
"""

from __future__ import annotations

import asyncio

import pytest
from octop_gateway.channels.wecom import WeComChannel, WeComConfig
from octop_gateway.models import InboundMessage, MessageEvent
from octop_harness.slash import parse_slash
from wecom_aibot_sdk.client import WSClient

from octop.infra.gateway.hitl.coordinator import split_approve_command

pytestmark = pytest.mark.live


async def _noop_processor(_msg: InboundMessage):
    yield MessageEvent.completed()


async def _skip_connect(self: WSClient) -> WSClient:
    self._started = True
    return self


@pytest.mark.asyncio
async def test_sdk_dispatches_allow_all_click_to_the_original_user(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(WSClient, "connect", _skip_connect)
    if not hasattr(WeComChannel, "send_approval_card"):
        pytest.skip("WeCom native approval cards need a newer octop-gateway")
    channel = WeComChannel(
        processor=_noop_processor,
        config=WeComConfig(bot_id="bot_live", secret="secret_live"),
    )
    queued: list[dict[str, object]] = []
    channel.set_enqueue_callback(queued.append)
    await channel.start()
    client = channel._ws_client
    assert isinstance(client, WSClient)

    frame = {
        "cmd": "aibot_event_callback",
        "headers": {"req_id": "req-live-1"},
        "body": {
            "msgid": "msg-live-1",
            "msgtype": "event",
            "event": {
                "eventtype": "template_card_event",
                "from": {"userid": "T48500024A"},
                "chattype": "single",
                "chatid": "T48500024A",
                "response_url": "https://example.invalid/reply",
                "template_card_event": {
                    "card_type": "button_interaction",
                    "event_key": "allow_all",
                    "task_id": "pend1",
                },
            },
        },
    }
    try:
        client._message_handler.handle_frame(frame, client)
        await asyncio.sleep(0)
        assert len(queued) == 1
        inbound = channel.parse_inbound(queued[0])
        command = parse_slash(inbound.text)
        assert command is not None
        assert command.name == "approve"
        assert split_approve_command(command.args) == ("pend1", "all")
        assert inbound.metadata["sender_id"] == "T48500024A"
        assert inbound.metadata["chat_id"] == "T48500024A"
        assert "_frame" not in inbound.metadata
        assert inbound.channel_subject is not None
        assert inbound.channel_subject.subject_id == "T48500024A"
    finally:
        for task in list(client._handler_tasks):
            task.cancel()
        if client._handler_tasks:
            await asyncio.gather(*client._handler_tasks, return_exceptions=True)
        await channel.stop()
