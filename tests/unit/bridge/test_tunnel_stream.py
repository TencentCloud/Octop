"""SSE responses cross the Bridge while they are being produced."""

from __future__ import annotations

import asyncio
import base64
import json
from collections.abc import AsyncIterator
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.responses import JSONResponse, StreamingResponse

from octop.infra.bridge.http_tunnel import execute_local_http
from octop.infra.bridge.transport import (
    BODY_CHUNK_RAW_BYTES,
    FEATURE_TUNNEL_STREAM,
    BridgeSession,
)

PATH = "/api/agents/a1/chat/hitl/resume"


class _Peer:
    """A peer app whose stream waits for ``go`` between its two chunks."""

    def __init__(self) -> None:
        self.go = asyncio.Event()
        self.left = asyncio.Event()
        self.app = FastAPI()

        async def body() -> AsyncIterator[str]:
            try:
                yield "data: one\n\n"
                await self.go.wait()
                yield "data: two\n\n"
            finally:
                self.left.set()

        @self.app.post(PATH)
        async def resume() -> StreamingResponse:
            return StreamingResponse(body(), media_type="text/event-stream")

        @self.app.get(PATH)
        async def plain() -> JSONResponse:
            return JSONResponse({"ok": True}, status_code=202)

    async def handle(self, payload: dict[str, Any]) -> dict[str, Any]:
        return await execute_local_http(
            app=self.app,
            method=payload["method"],
            path=payload["path"],
            headers=payload["headers"],
            access_token="t",
            stream=payload.get("stream") is True,
        )


def _link(peer: _Peer, features: set[str]) -> tuple[BridgeSession, BridgeSession]:
    async def to_hub(text: str) -> None:
        await hub.handle_message(text)

    async def to_peer(text: str) -> None:
        await served.handle_message(text)

    served = BridgeSession(connection_id="c", send_text=to_hub, on_tunnel_request=peer.handle)
    hub = BridgeSession(connection_id="c", send_text=to_peer, peer_features=features)
    return hub, served


@pytest.mark.asyncio
async def test_chunks_arrive_before_the_response_ends() -> None:
    peer = _Peer()
    hub, served = _link(peer, {FEATURE_TUNNEL_STREAM})
    result = await hub.tunnel_request(method="POST", path=PATH, stream=True, timeout=5)
    assert result["status"] == 200
    chunks = result["chunks"]
    assert await asyncio.wait_for(anext(chunks), 5) == b"data: one\n\n"
    assert not peer.left.is_set()
    peer.go.set()
    assert [piece async for piece in chunks] == [b"data: two\n\n"]
    await asyncio.gather(hub.close(), served.close())


@pytest.mark.asyncio
async def test_leaving_the_stream_disconnects_the_peer_route() -> None:
    peer = _Peer()
    hub, served = _link(peer, {FEATURE_TUNNEL_STREAM})
    result = await hub.tunnel_request(method="POST", path=PATH, stream=True, timeout=5)
    await asyncio.wait_for(anext(result["chunks"]), 5)
    await result["chunks"].aclose()
    await asyncio.wait_for(peer.left.wait(), 5)
    await asyncio.gather(hub.close(), served.close())


@pytest.mark.asyncio
async def test_lost_link_ends_the_stream_with_an_error() -> None:
    peer = _Peer()
    hub, served = _link(peer, {FEATURE_TUNNEL_STREAM})
    result = await hub.tunnel_request(method="POST", path=PATH, stream=True, timeout=5)
    await asyncio.wait_for(anext(result["chunks"]), 5)
    await hub.close()
    with pytest.raises(ConnectionError):
        await asyncio.wait_for(anext(result["chunks"]), 5)
    await served.close()
    await asyncio.wait_for(peer.left.wait(), 5)


@pytest.mark.asyncio
async def test_other_responses_and_older_peers_answer_whole() -> None:
    peer = _Peer()
    peer.go.set()
    hub, served = _link(peer, {FEATURE_TUNNEL_STREAM})
    result = await hub.tunnel_request(method="GET", path=PATH, stream=True, timeout=5)
    assert result["status"] == 202
    assert base64.b64decode(result["body_b64"]) == b'{"ok":true}'

    hub, served = _link(peer, set())
    result = await hub.tunnel_request(method="POST", path=PATH, stream=True, timeout=5)
    assert "chunks" not in result
    assert base64.b64decode(result["body_b64"]) == b"data: one\n\ndata: two\n\n"
    await asyncio.gather(hub.close(), served.close())


@pytest.mark.asyncio
async def test_stream_pieces_are_sliced_to_the_frame_cap() -> None:
    frames: list[str] = []

    async def send_text(text: str) -> None:
        frames.append(text)

    session = BridgeSession(connection_id="c", send_text=send_text)
    big = b"x" * (BODY_CHUNK_RAW_BYTES * 2 + 5)
    tail = b"data: end\n\n"

    async def body() -> AsyncIterator[bytes]:
        yield big
        yield tail

    await session._serve_stream("r1", {"status": 200, "headers": {}}, body())
    payloads = [json.loads(frame) for frame in frames]
    chunks = [p for p in payloads if p["type"] == "tunnel.chunk"]
    assert chunks
    assert all(len(base64.b64decode(c["body_b64"])) <= BODY_CHUNK_RAW_BYTES for c in chunks)
    assert b"".join(base64.b64decode(c["body_b64"]) for c in chunks) == big + tail
    assert payloads[-1] == {"type": "tunnel.end", "id": "r1", "error": ""}


@pytest.mark.asyncio
async def test_leaving_a_flooded_stream_unblocks_the_peer_route() -> None:
    peer = _Peer()
    app = FastAPI()

    @app.post(PATH)
    async def flood() -> StreamingResponse:
        async def gen() -> AsyncIterator[str]:
            # Far beyond the tunnel queue (64): the producer is blocked on a
            # full queue when the consumer leaves.
            for count in range(300):
                yield f"data: {count}\n\n"

        return StreamingResponse(gen(), media_type="text/event-stream")

    peer.app = app
    hub, served = _link(peer, {FEATURE_TUNNEL_STREAM})
    result = await hub.tunnel_request(method="POST", path=PATH, stream=True, timeout=5)
    chunks = result["chunks"]
    assert await asyncio.wait_for(anext(chunks), 5)
    await chunks.aclose()

    async def producer_drained() -> None:
        while any(
            task.get_name() == "bridge-tunnel-stream" and not task.done()
            for task in asyncio.all_tasks()
        ):
            await asyncio.sleep(0.05)

    await asyncio.wait_for(producer_drained(), 5)
    await asyncio.gather(hub.close(), served.close())


@pytest.mark.asyncio
async def test_lost_link_before_the_response_disconnects_the_peer_route() -> None:
    entered, disconnected = asyncio.Event(), asyncio.Event()

    async def app(_scope: Any, receive: Any, _send: Any) -> None:
        await receive()
        entered.set()
        assert (await receive())["type"] == "http.disconnect"
        disconnected.set()

    call = asyncio.create_task(
        execute_local_http(app=app, method="POST", path=PATH, access_token="t", stream=True)
    )
    await asyncio.wait_for(entered.wait(), 5)
    call.cancel()
    await asyncio.wait_for(disconnected.wait(), 5)
