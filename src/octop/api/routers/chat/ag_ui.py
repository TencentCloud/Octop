"""AG-UI text runs over SSE for authenticated Octop dashboard threads."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncGenerator, AsyncIterator
from contextlib import aclosing
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, model_validator

from octop.api.common.agent import assert_agent_access
from octop.api.deps import current_user, get_server
from octop.api.routers.chat.models import ChatTurnBody
from octop.api.routers.chat.sse import dumps_ws_frame
from octop.api.routers.chat.surface_events import (
    Activities,
    SurfaceAction,
    Surfaces,
    replay,
)
from octop.api.routers.chat.turn import build_dashboard_inbound, prepare_dashboard_turn
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.media.tool_media import note_live_tool_call, select_turn_tool_results
from octop.infra.gateway.process.interactive_answers import ChannelAnswer, restore_surfaces
from octop.infra.gateway.process.interactive_views import View
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.gateway.ws import WS_CHANNEL_ID
from octop.infra.utils.locale import DEFAULT_LOCALE, Locale, resolve_request_locale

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
        description="Only the final user text starts a turn. Use [] for a2uiAction. Octop owns history."
    )
    forwardedProps: Any = Field(
        default=None,
        description="Set a2ui to true for activity events, or octopViews for separate octop.view events.",
    )
    tools: list[Any] = Field(default_factory=list, max_length=0)
    resume: list[Any] | None = Field(default=None, max_length=0)

    @property
    def activities(self) -> bool:
        return isinstance(self.forwardedProps, dict) and self.forwardedProps.get("a2ui") is True

    @property
    def action(self) -> SurfaceAction | None:
        if self.activities and "a2uiAction" in self.forwardedProps:
            props = self.forwardedProps["a2uiAction"]
            return SurfaceAction.model_validate(
                props.get("userAction") if isinstance(props, dict) else None
            )
        return None

    @model_validator(mode="after")
    def user_turn(self) -> RunAgentInput:
        if self.action:
            if self.messages:
                raise ValueError("Use an empty message list for an action")
            return self
        if not self.messages:
            raise ValueError("A user message is required")
        last = self.messages[-1]
        if (
            last.role != "user"
            or not isinstance(last.content, str)
            or not 0 < len(last.content.strip()) <= 100_000
        ):
            raise ValueError("Expected a final user text message of 1 to 100000 characters")
        return self


async def events(
    body: RunAgentInput,
    chunks: AsyncIterator[dict[str, Any]],
    *,
    locale: Locale = DEFAULT_LOCALE,
    surfaces: Surfaces | None = None,
) -> AsyncIterator[dict[str, Any]]:
    """Opt-in clients receive completed views separately from assistant prose."""
    structured = (
        isinstance(body.forwardedProps, dict) and body.forwardedProps.get("octopViews") is True
    )
    views: list[View] = []
    activities = Activities(surfaces if surfaces is not None else {}) if body.activities else None

    def receive(view: View) -> None:
        if activities and view.kind == "a2ui":
            activities.complete(view)
        else:
            views.append(view)

    answer = (
        ChannelAnswer(
            locale,
            on_view=receive,
            surfaces=activities.surfaces if activities else None,
            on_operation=activities.line if activities else None,
            on_invalid=activities.invalid if activities else None,
        )
        if structured or activities
        else None
    )
    async with aclosing(_run_events(body, chunks)) as stream:
        async for event in stream:
            if answer and event["type"] == "TEXT_MESSAGE_CONTENT":
                if delta := answer.feed(event["delta"]):
                    yield {**event, "delta": delta}
                if activities:
                    for item in activities.pending:
                        yield item
                    activities.pending.clear()
                continue
            if answer and event["type"] == "TEXT_MESSAGE_END":
                mid = event["messageId"]
                if tail := answer.finish():
                    yield {"type": "TEXT_MESSAGE_CONTENT", "messageId": mid, "delta": tail}
                if activities:
                    for item in activities.pending:
                        yield item
                    activities.pending.clear()
                yield event
                for index, view in enumerate(views):
                    yield {
                        "type": "CUSTOM",
                        "name": "octop.view",
                        "value": {
                            "messageId": mid,
                            "index": index,
                            "kind": view.kind,
                            "title": view.title,
                            "summary": view.summary,
                            "data": view.data,
                        },
                    }
                views.clear()
                continue
            yield event
            if activities and event["type"] == "RUN_STARTED":
                for item in replay(activities.surfaces):
                    yield item


async def _run_events(
    body: RunAgentInput, chunks: AsyncIterator[dict[str, Any]]
) -> AsyncGenerator[dict[str, Any]]:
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


def _thread_surfaces(
    server: Any, agent_id: str, thread_id: str, user: Any, locale: Locale, include_views: bool
) -> Surfaces:
    assert_agent_access(server, agent_id, user)
    row = server.app_runtime.gateway.thread_registry.get_thread(thread_id)
    if (
        not row
        or row.user_id != user.id
        or row.agent_id != agent_id
        or row.channel_type != ThreadRegistry.CHANNEL_DASHBOARD
    ):
        raise OctopError(ErrorCode.NOT_FOUND, "Thread not found")
    return (
        restore_surfaces(server.services.thread_message_repo, thread_id, locale)
        if include_views
        else {}
    )


@router.get(
    "/agents/{agent_id}/ag-ui/threads/{thread_id}",
    summary="Recover recent A2UI activities without starting a run",
)
async def recover_activities(
    agent_id: str,
    thread_id: str,
    request: Request,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    surfaces = await asyncio.to_thread(
        _thread_surfaces, server, agent_id, thread_id, user, resolve_request_locale(request), True
    )
    return replay(surfaces)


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
    request: Request,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> StreamingResponse:
    gateway = server.app_runtime.gateway

    locale = resolve_request_locale(request)

    surfaces = await asyncio.to_thread(
        _thread_surfaces, server, agent_id, body.threadId, user, locale, body.activities
    )
    action = body.action
    prompt = action.as_text(surfaces) if action else str(body.messages[-1].content)
    turn = ChatTurnBody(text=prompt, thread_id=body.threadId)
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
            output = events(body, receive(), locale=locale, surfaces=surfaces)
            async with aclosing(_sse_stream(output)) as frames:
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
