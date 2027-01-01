"""Dashboard chat helpers: polish prompt and HITL resume (SSE)."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import aclosing
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from octop.api.common.agent import assert_agent_access
from octop.api.deps import current_user, get_server
from octop.api.routers.chat.models import HitlResumeBody, PolishBody
from octop.api.routers.chat.sse import format_sse
from octop.i18n.domains.slash import tr as slash_tr
from octop.i18n.domains.stream import format_stream_error
from octop.infra.agents.experts.catalog import (
    default_welcome_payload,
    display_task_examples_for_agent,
    parse_task_examples,
    read_workspace_manifest_data,
    welcome_payload_from_expert,
    welcome_payload_from_manifest_data,
    welcome_payload_has_content,
)
from octop.infra.agents.settings.profile import welcome_from_row
from octop.infra.agents.teams import is_team_agent
from octop.infra.agents.teams.welcome import team_host_welcome_payload
from octop.infra.agents.workspace.reads import run_workspace_read
from octop.infra.gateway.hitl.coordinator import (
    HitlChannelCoordinator,
    HitlStreamContext,
    decision_rejection_reason,
)
from octop.infra.gateway.hitl.format import normalize_hitl_request
from octop.infra.gateway.hitl.store import HitlPendingRecord
from octop.infra.gateway.steer.live_resume import iter_interruptible_resume
from octop.infra.text_assist import (
    require_host_models,
    resolve_assist_model_for_user,
    run_text_assist,
)
from octop.infra.utils.locale import normalize_locale, resolve_request_locale

router = APIRouter()
logger = logging.getLogger(__name__)


@router.get("/agents/{agent_id}/chat/welcome", summary="Chat welcome quick cards")
async def get_chat_welcome(
    agent_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Welcome copy for the empty chat screen.

    Resolution order:
    1. Agent row ``welcome_message`` (instance-owned; set at create/edit).
    2. Agent workspace ``.octop/manifest.json`` (seeded at create; quick cards + fallback copy).
    3. Catalog template for this expert, when the workspace has no manifest yet.
    4. Default quick cards (``general-assistant`` or a small built-in set).

    Team hosts keep the team intro and show members' own quick cards — the host
    is not turned into cards.
    """
    assert_agent_access(server, agent_id, user)
    assert server.app_runtime is not None
    registry = server.app_runtime.agent_registry
    catalog = server.expert_catalog
    row = registry.get_row(agent_id)
    if is_team_agent(row):
        team_payload = await team_host_welcome_payload(row, registry, catalog)
        return {**team_payload, "task_examples": None}

    workspace = await run_workspace_read(registry.workspace_for_agent, agent_id)
    payload: dict[str, Any] | None = None
    parsed_examples = None
    if workspace is not None:
        manifest = await read_workspace_manifest_data(workspace)
        if manifest is not None:
            welcome = welcome_payload_from_manifest_data(manifest)
            if welcome_payload_has_content(welcome):
                payload = welcome
            parsed_examples = parse_task_examples(manifest)

    if payload is None and row is not None and catalog is not None:
        template_name = str(getattr(row, "template_name", None) or "").strip()
        expert = catalog.get(template_name) if template_name else None
        if expert is not None:
            candidate = welcome_payload_from_expert(expert)
            if welcome_payload_has_content(candidate):
                payload = candidate

    if payload is None:
        payload = default_welcome_payload(catalog)

    db_welcome = welcome_from_row(row) if row is not None else None
    if db_welcome is not None:
        payload = {**payload, "welcome_message": {"zh": db_welcome, "en": db_welcome}}
    task_examples = display_task_examples_for_agent(
        parsed=parsed_examples,
        catalog=catalog,
        row=row,
    )
    return {**payload, "task_examples": task_examples}


async def _single_chunk(chunk: dict[str, Any]) -> AsyncIterator[str]:
    yield format_sse("chunk", chunk)


class _ResumeRelay:
    """Bound the SSE backlog without tying processor lifetime to the socket."""

    _PUT_TIMEOUT = 2.0

    def __init__(self) -> None:
        self._frames: asyncio.Queue[str | None] = asyncio.Queue(maxsize=32)
        self._detached = False
        self._finished = False
        self.followup: dict[str, Any] | None = None

    def detach(self) -> None:
        self._detached = True
        while not self._frames.empty():
            self._frames.get_nowait()
        self._frames.put_nowait(None)

    def finish(self) -> None:
        # Do not suspend the owner after publishing a follow-up in the store.
        # A blocked receiver only needs waking when the queue is empty.
        self._finished = True
        if self._frames.empty():
            self._frames.put_nowait(None)

    async def send(self, chunk: dict[str, Any]) -> None:
        if self._detached:
            return
        frame = format_sse("chunk", chunk)
        if not self._frames.full():
            self._frames.put_nowait(frame)
            return
        try:
            # A failed ASGI send may leave the iterator suspended at yield.
            # Never block history persistence indefinitely on a stalled reader.
            async with asyncio.timeout(self._PUT_TIMEOUT):
                await self._frames.put(frame)
        except TimeoutError:
            self.detach()

    async def stream(self, is_disconnected: Callable[[], Awaitable[bool]]) -> AsyncIterator[str]:
        try:
            while not self._finished or not self._frames.empty():
                frame = await self._frames.get()
                if frame is None:
                    break
                if await is_disconnected():
                    return
                yield frame
            if self.followup is not None and not self._detached and not await is_disconnected():
                yield format_sse("chunk", self.followup)
                yield format_sse("chunk", {"type": "done", "hitl_paused": True})
        finally:
            self.detach()


def iter_dashboard_hitl_resume_sse(
    *,
    server: Any,
    processor: Any,
    hitl_coordinator: HitlChannelCoordinator,
    agent_id: str,
    thread_id: str,
    user_id: int,
    decisions: list[dict[str, Any]],
    pending: HitlPendingRecord | None,
    session_key: str,
    channel_type: str,
    locale: str,
    is_disconnected: Callable[[], Awaitable[bool]],
) -> AsyncIterator[str]:
    """Stream dashboard HITL resume chunks and persist any nested ``hitl_required``.

    Follow-up interrupts during resume must land in the pending store so history
    reload / refresh can reinject the approval card (same as the initial turn).
    """
    if pending is not None and hitl_coordinator.try_handoff(pending.pending_id, decisions):
        return _single_chunk({"type": "done", "cron_continuing": True})
    expired = {"type": "error", "message": slash_tr("hitl.expired", normalize_locale(locale))}
    rejected = any(isinstance(d, dict) and d.get("type") == "reject" for d in decisions)
    if pending is not None and pending.resume_agent_id:
        teams = getattr(processor, "teams", None)
        deliver = getattr(teams, "deliver_member_hitl", None) if teams is not None else None
        handed = hitl_coordinator.hand_member_pause(
            pending,
            decisions,
            deliver=deliver if callable(deliver) else None,
            rejected=rejected,
        )
        if handed:
            return _single_chunk({"type": "done", "team_member_continuing": True})
        return _single_chunk(expired)
    hitl_ctx = HitlStreamContext(
        thread_id=thread_id,
        agent_id=agent_id,
        user_id=user_id,
        session_key=session_key,
        channel_type=channel_type,
    )
    relay = _ResumeRelay()

    async def run() -> None:
        try:
            if pending is not None and not hitl_coordinator.store.claim(
                pending.pending_id, "rejected" if rejected else "approved"
            ):
                await relay.send(expired)
                return
            await _run_dashboard_resume(
                server, processor, hitl_coordinator, hitl_ctx, pending, decisions, relay
            )
        except asyncio.CancelledError:
            relay.detach()
            raise
        except Exception as exc:
            logger.exception("Dashboard HITL resume failed thread=%s", thread_id)
            await relay.send({"type": "error", "message": format_stream_error(exc, locale)})
        finally:
            relay.finish()

    task = hitl_coordinator.start_dashboard_resume(thread_id, run)
    if task is None:
        return _single_chunk(expired)
    # Cancellation before the first event-loop tick bypasses run's finally.
    task.add_done_callback(lambda done: relay.detach() if done.cancelled() else None)
    return relay.stream(is_disconnected)


async def _run_dashboard_resume(
    server: Any,
    processor: Any,
    coordinator: HitlChannelCoordinator,
    ctx: HitlStreamContext,
    pending: HitlPendingRecord | None,
    decisions: list[dict[str, Any]],
    relay: _ResumeRelay,
) -> None:
    from octop.infra.gateway.ws.ws_channel import fail_parked_steers, resume_parked_steers

    gateway = getattr(getattr(server, "app_runtime", None), "gateway", None)
    steer = getattr(gateway, "steer", None)
    parked = steer.get_state(ctx.thread_id) if steer else None
    followup: dict[str, Any] | None = None
    failed = False
    completed = False
    try:
        stream = iter_interruptible_resume(
            steer,
            processor,
            agent_id=ctx.agent_id,
            thread_id=ctx.thread_id,
            user_id=ctx.user_id,
            decisions=decisions,
        )
        async with aclosing(stream):
            async for chunk in stream:
                if chunk.get("type") == "error":
                    # The processor can project a failed turn as a normal chunk.
                    failed = True
                if chunk.get("type") == "hitl_required":
                    # LangGraph emits the same interrupt on updates and values.
                    # The processor still has to save history and finish the turn.
                    if followup is None and isinstance(chunk.get("request"), dict):
                        followup = dict(chunk)
                    continue
                await relay.send(chunk)
        if followup is not None and not failed:
            # Publish only after successful finalization. No await between
            # registration and task exit: the new card is immediately usable.
            payload = normalize_hitl_request(followup["request"])
            record = coordinator.register_from_request(payload, ctx=ctx)
            payload["pending_id"] = record.pending_id
            relay.followup = {**followup, "request": payload}
            completed = True
            return
        completed = not failed
        # Live Control continues over the WebSocket after the SSE response ends.
        continues = completed and steer is not None and steer.live_control_continues(ctx.thread_id)
        await relay.send({"type": "done", **({"steer_continuing": True} if continues else {})})
        if completed:
            try:
                await resume_parked_steers(
                    server,
                    agent_id=ctx.agent_id,
                    thread_id=ctx.thread_id,
                    session_key=ctx.session_key,
                    channel_type=ctx.channel_type,
                    user_id=ctx.user_id,
                )
            except Exception:
                logger.exception("steer resume drain failed thread=%s", ctx.thread_id)
    finally:
        try:
            if not completed and pending is not None:
                coordinator.store.mark_resolved(pending.pending_id, "expired")
        finally:
            # A second approval still owns its queue. Otherwise release any
            # park left after failure, cancellation or a failed continuation.
            if relay.followup is None and parked is not None:
                await fail_parked_steers(server, ctx.thread_id, parked.turn_id)


def _dashboard_hitl_stream_context(
    server: Any,
    *,
    agent_id: str,
    thread_id: str,
    user_id: int,
    pending: HitlPendingRecord | None,
) -> tuple[str, str]:
    if pending is not None:
        return pending.session_key, pending.channel_type
    row = server.app_runtime.gateway.thread_registry.get_thread(thread_id)
    if row is not None:
        return row.session_key, row.channel_type or "dashboard"
    return f"{agent_id}:dashboard:{user_id}:dm", "dashboard"


@router.post(
    "/workspaces/{workspace_id}/chat/hitl/resume",
    summary="Resume HITL approval for a project thread (SSE)",
)
async def resume_workspace_hitl(
    workspace_id: str,
    body: HitlResumeBody,
    request: Request,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> StreamingResponse:
    """Resume a paused human-in-the-loop approval on a decoupled project thread."""
    return await resume_hitl(
        agent_id=workspace_id,
        body=body,
        request=request,
        user=user,
        server=server,
    )


@router.post("/agents/{agent_id}/chat/hitl/resume", summary="Resume HITL approval (SSE)")
async def resume_hitl(
    agent_id: str,
    body: HitlResumeBody,
    request: Request,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> StreamingResponse:
    """Resume a paused human-in-the-loop tool approval and stream subsequent chunks."""
    from octop.api.routers.chat.history import _require_thread  # noqa: PLC0415

    thread_row = _require_thread(server, agent_id, body.thread_id, user, None)
    if getattr(thread_row, "archived", False):
        server.app_runtime.gateway.thread_registry.unarchive_thread(body.thread_id)
    processor = server.app_runtime.gateway.processor
    hitl_coordinator = processor.hitl_coordinator
    requested_id = (body.pending_id or "").strip()
    pending = hitl_coordinator.store.resolve_pending_for_thread(
        body.thread_id,
        agent_id=agent_id,
        user_id=None if thread_row.contributed else user.id,
        pending_id=requested_id or None,
    )
    if requested_id and pending is None:
        locale = normalize_locale(resolve_request_locale(request))

        async def missing() -> AsyncIterator[str]:
            yield format_sse(
                "chunk",
                {"type": "error", "message": slash_tr("hitl.expired", locale)},
            )

        return StreamingResponse(missing(), media_type="text/event-stream")
    session_key, channel_type = _dashboard_hitl_stream_context(
        server,
        agent_id=agent_id,
        thread_id=body.thread_id,
        user_id=user.id,
        pending=pending,
    )
    if pending is not None:
        reason = decision_rejection_reason(pending, body.decisions)
        if reason is not None:
            raise HTTPException(status_code=400, detail=reason)

    if body.hitl_policy is not None and thread_row.user_id == user.id:
        hitl_coordinator.session_policies.set(body.thread_id, body.hitl_policy.model_dump())

    # Start before returning the response. A reload can abort even the first
    # ASGI send, before StreamingResponse asks the iterator for a frame.
    stream = iter_dashboard_hitl_resume_sse(
        server=server,
        processor=processor,
        hitl_coordinator=hitl_coordinator,
        agent_id=agent_id,
        thread_id=body.thread_id,
        user_id=user.id,
        decisions=body.decisions,
        pending=pending,
        session_key=session_key,
        channel_type=channel_type,
        locale=resolve_request_locale(request),
        is_disconnected=request.is_disconnected,
    )
    return StreamingResponse(stream, media_type="text/event-stream")


@router.post(
    "/agents/{agent_id}/chat/polish",
    summary="Polish prompt (compat)",
    deprecated=True,
)
async def polish_prompt(
    agent_id: str,
    body: PolishBody,
    request: Request,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, str]:
    """Compat alias for ``POST /api/text/assist`` with ``kind=chat.prompt``."""
    assert_agent_access(server, agent_id, user)
    runtime = getattr(server, "app_runtime", None)
    registry = getattr(runtime, "agent_registry", None)
    default_model = resolve_assist_model_for_user(
        registry,
        user_id=user.id,
        requested_model=body.default_model,
    )
    polished = await run_text_assist(
        models=require_host_models(server),
        kind="chat.prompt",
        text=body.text,
        locale=resolve_request_locale(request),
        default_model=default_model,
    )
    return {"text": polished}
