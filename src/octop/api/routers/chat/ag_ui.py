"""AG-UI text runs over SSE for authenticated Octop dashboard threads."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncGenerator, AsyncIterator
from contextlib import aclosing
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, model_validator

from octop.api.common.agent import assert_agent_access
from octop.api.deps import current_user, get_server
from octop.api.routers.chat.models import ChatTurnBody
from octop.api.routers.chat.sse import dumps_ws_frame
from octop.api.routers.chat.turn import build_dashboard_inbound, prepare_dashboard_turn
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.media.tool_media import note_live_tool_call, select_turn_tool_results
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.gateway.ws import WS_CHANNEL_ID

router = APIRouter()
logger = logging.getLogger(__name__)
_PING_SECONDS = 15.0


async def _sse_stream(source: AsyncIterator[dict[str, Any]]) -> AsyncGenerator[str]:
    """Keep slow turns connected without cancelling the pending event read."""
    while True:
        pending = asyncio.ensure_future(anext(source))
        try:
            while not pending.done():
                ready, _ = await asyncio.wait({pending}, timeout=_PING_SECONDS)
                if not ready:
                    yield ": keep-alive\n\n"
            event = pending.result()
        except StopAsyncIteration:
            return
        finally:
            if not pending.done():
                pending.cancel()
            await asyncio.gather(pending, return_exceptions=True)
        yield f"data: {await dumps_ws_frame(event)}\n\n"


class AgentMessage(BaseModel):
    role: str
    content: str | list[dict[str, Any]] | None = None


class RunAgentInput(BaseModel):
    threadId: str = Field(
        min_length=1, max_length=256, description="Existing Octop dashboard thread ID"
    )
    runId: str = Field(min_length=1, max_length=256)
    messages: list[AgentMessage] = Field(
        min_length=1, description="Only the final user text starts a turn. Octop owns history."
    )
    tools: list[Any] = Field(default_factory=list, max_length=0)
    resume: list[Any] | None = Field(default=None, max_length=0)

    @model_validator(mode="after")
    def user_turn(self) -> RunAgentInput:
        last = self.messages[-1]
        if (
            last.role != "user"
            or not isinstance(last.content, str)
            or not 0 < len(last.content.strip()) <= 100_000
        ):
            raise ValueError("Expected a final user text message of 1 to 100000 characters")
        return self


async def events(
    body: RunAgentInput, chunks: AsyncIterator[dict[str, Any]]
) -> AsyncIterator[dict[str, Any]]:
    run = {"threadId": body.threadId, "runId": body.runId}
    yield {"type": "RUN_STARTED", "protocolVersion": "1.0", **run}
    live: set[str] = set()
    emitted: set[str] = set()
    calls: dict[int, dict[str, str]] = {}
    mid = ""
    async for frame in chunks:
        kind = frame.get("type")
        if kind in ("token", "delta"):
            delta = frame.get("content") or frame.get("text")
            if not isinstance(delta, str) or not delta:
                continue
            if not mid:
                mid = uuid4().hex
                yield {"type": "TEXT_MESSAGE_START", "messageId": mid, "role": "assistant"}
            yield {"type": "TEXT_MESSAGE_CONTENT", "messageId": mid, "delta": delta}
            continue
        if kind == "tool_call_chunk":
            note_live_tool_call(frame, live)
            index = int(frame.get("index") or 0)
            call_id = frame.get("id") or frame.get("tool_call_id")
            if call_id and index in calls and calls[index]["id"] != call_id:
                calls.pop(index)
            entry = calls.setdefault(index, {"name": "", "id": "", "args": ""})
            if call_id:
                entry["id"] = str(call_id)
            for name in ("name", "args"):
                if isinstance(frame.get(name), str):
                    entry[name] += frame[name]
            continue
        if kind not in ("tool_result", "hitl_required", "error", "usage"):
            continue
        if mid:
            yield {"type": "TEXT_MESSAGE_END", "messageId": mid}
            mid = ""
        if kind == "error":
            yield {"type": "RUN_ERROR", "message": str(frame.get("message") or "RUN_ERROR")}
            return
        if kind == "tool_result":
            selected = select_turn_tool_results(frame, live, emitted)
            for msg in (selected or {}).get("messages", []):
                if hasattr(msg, "model_dump"):
                    msg = msg.model_dump()
                if not isinstance(msg, dict):
                    continue
                cid = msg["tool_call_id"]
                call = next((c for c in calls.values() if c["id"] == cid), {})
                yield {
                    "type": "TOOL_CALL_START",
                    "toolCallId": cid,
                    "toolCallName": call.get("name") or msg.get("name") or "tool",
                }
                yield {
                    "type": "TOOL_CALL_ARGS",
                    "toolCallId": cid,
                    "delta": call.get("args") or "{}",
                }
                yield {"type": "TOOL_CALL_END", "toolCallId": cid}
                content = msg.get("content", "")
                yield {
                    "type": "TOOL_CALL_RESULT",
                    "messageId": uuid4().hex,
                    "toolCallId": cid,
                    "role": "tool",
                    "content": content
                    if isinstance(content, str)
                    else await dumps_ws_frame({"content": content}),
                }
                if (
                    msg.get("artifact") is not None
                    and isinstance(content, str)
                    and '"octop_ui"' in content
                ):
                    yield {
                        "type": "CUSTOM",
                        "name": "octop.ui",
                        "value": {"callId": cid, "data": msg["artifact"]},
                    }
        else:
            yield {
                "type": "CUSTOM",
                "name": f"octop.{kind}",
                "value": frame.get("request" if kind == "hitl_required" else "usage"),
            }
    if mid:
        yield {"type": "TEXT_MESSAGE_END", "messageId": mid}
    yield {"type": "RUN_FINISHED", **run}


@router.post(
    "/agents/{agent_id}/ag-ui",
    summary="Stream an AG-UI expert run",
    description="Use a thread created by POST /agents/{agent_id}/threads. Sends AG-UI lifecycle, assistant text and Octop custom events. Use the dashboard for approvals. Client tools and resumes are unsupported.",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {"schema": {"type": "string"}}}}},
)
async def run_agent(
    agent_id: str,
    body: RunAgentInput,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> StreamingResponse:
    gateway = server.app_runtime.gateway

    def check_access() -> None:
        assert_agent_access(server, agent_id, user)
        row = gateway.thread_registry.get_thread(body.threadId)
        if (
            not row
            or row.user_id != user.id
            or row.agent_id != agent_id
            or row.channel_type != ThreadRegistry.CHANNEL_DASHBOARD
        ):
            raise OctopError(ErrorCode.NOT_FOUND, "Thread not found")

    await asyncio.to_thread(check_access)
    turn = ChatTurnBody(text=str(body.messages[-1].content), thread_id=body.threadId)
    prepared = await prepare_dashboard_turn(server, agent_id=agent_id, user=user, turn=turn)
    inbound = build_dashboard_inbound(
        agent_id=agent_id,
        user_id=user.id,
        prepared=prepared,
        turn=turn,
        ws_connection_id=uuid4().hex,
        user_is_admin=user.is_admin,
    )

    async def stream() -> AsyncIterator[str]:
        queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue(maxsize=32)

        async def produce() -> None:
            pending = await asyncio.to_thread(
                gateway.processor.hitl_coordinator.store.resolve_pending_for_thread,
                body.threadId,
                agent_id=agent_id,
                user_id=user.id,
            )
            if pending is not None:
                await queue.put({"type": "error", "message": "APPROVAL_PENDING"})
                return
            async with aclosing(gateway.processor.iter_turn_chunks(inbound)) as chunks:
                async for chunk in chunks:
                    await queue.put(chunk)

        async def run() -> None:
            try:
                await gateway.channel_manager.run_in_session(
                    WS_CHANNEL_ID, prepared.session_key, produce
                )
            except Exception:
                logger.exception("AG-UI turn failed")
                await queue.put({"type": "error", "message": "RUN_ERROR"})
            await queue.put(None)

        async def receive() -> AsyncIterator[dict[str, Any]]:
            while (chunk := await queue.get()) is not None:
                yield chunk

        task = asyncio.create_task(run())
        try:
            async with aclosing(_sse_stream(events(body, receive()))) as frames:
                async for frame in frames:
                    yield frame
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )
