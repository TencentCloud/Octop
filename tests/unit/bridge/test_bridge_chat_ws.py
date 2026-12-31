"""The dashboard's chat socket for an expert behind a bridge."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import FastAPI, WebSocket
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from octop.api.routers.chat.ws import _bridge_chat_ws
from octop.infra.errors import ErrorCode, OctopError


class _Manager:
    """A bridge whose link drops during the turn, or while listening after it."""

    def __init__(self, *, ended: bool) -> None:
        self.ended = ended

    def get_usable(self, *_args: Any) -> None: ...

    def require_session(self, *_args: Any) -> None: ...

    async def relay_user_turn(
        self, *, on_frame: Callable[[dict[str, Any]], Awaitable[None]], **_kwargs: Any
    ) -> None:
        await on_frame({"type": "turn.started"})
        if self.ended:
            await on_frame({"type": "turn.ended"})
        raise OctopError(ErrorCode.BRIDGE_NOT_CONNECTED, "bridge not connected")

    async def relay_user_listen(self, **_kwargs: Any) -> None:
        await asyncio.sleep(0)
        raise OctopError(ErrorCode.BRIDGE_NOT_CONNECTED, "bridge not connected")


def _frames(manager: _Manager, message: dict[str, Any]) -> list[dict[str, Any]]:
    app = FastAPI()

    @app.websocket("/ws")
    async def endpoint(websocket: WebSocket) -> None:
        await _bridge_chat_ws(
            websocket,
            server=SimpleNamespace(app_runtime=SimpleNamespace(bridge_manager=manager)),
            user=SimpleNamespace(id=1),
            ref=SimpleNamespace(connection_id="c1", remote_agent_id="a1"),
        )

    frames: list[dict[str, Any]] = []
    with (
        TestClient(app) as client,
        client.websocket_connect("/ws", headers={"accept-language": "zh"}) as ws,
        pytest.raises(WebSocketDisconnect),
    ):
        ws.send_json(message)
        while True:
            frames.append(ws.receive_json())
    return frames


def test_link_lost_during_a_turn_is_reported_and_closes_the_socket() -> None:
    frames = _frames(_Manager(ended=False), {"type": "user_turn", "text": "hi"})
    assert [frame["type"] for frame in frames] == ["turn.started", "error", "done"]
    assert "云端协同" in frames[1]["message"]


def test_link_lost_after_the_turn_is_not_an_error() -> None:
    frames = _frames(_Manager(ended=True), {"type": "user_turn", "text": "hi"})
    assert [frame["type"] for frame in frames] == ["turn.started", "turn.ended"]


def test_link_lost_while_listening_closes_the_socket() -> None:
    assert _frames(_Manager(ended=False), {"type": "subscribe", "thread_id": "t1"}) == []
