"""Project harness stream chunks into octop-gateway MessageEvent objects."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from octop_gateway.media import MediaBackend
from octop_gateway.models import MessageEvent, MessageEventType
from octop_harness.backends.workspace import BackendWorkspace

from octop.i18n import channel_tool_hint_end, channel_tool_hint_start, tool_display_name, tr
from octop.infra.gateway.hitl.format import normalize_hitl_request
from octop.infra.gateway.hitl.stream_compat import install_harness_hitl_compat
from octop.infra.gateway.media.tool_media import (
    media_events_from_tool_result,
    note_live_tool_call,
    select_turn_tool_results,
)
from octop.infra.gateway.process.agent_resolve import harness_workspace_for_agent
from octop.infra.gateway.process.interactive_answers import ChannelAnswer, restore_surfaces
from octop.infra.gateway.process.interactive_views import conversation_link
from octop.infra.gateway.process.usage_record import UsageTracker
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.history.projection import TurnHistoryTracker
from octop.infra.utils.locale import DEFAULT_LOCALE, Locale, normalize_locale
from octop.infra.utils.stream_close import close_event_stream
from octop.infra.utils.turn_failure import log_failed_tool_results

if TYPE_CHECKING:
    from octop.infra.agents.manager import AgentManager
    from octop.infra.gateway.hitl.coordinator import HitlChannelCoordinator, HitlStreamContext

install_harness_hitl_compat()

logger = logging.getLogger(__name__)


@dataclass
class StreamProjectionState:
    hitl_paused: bool = False
    hitl_pending_id: str | None = None
    message_repo: Any | None = None


@dataclass
class _ToolProjectionState:
    current_node: str | None = None
    tool_name_buf: dict[str, str] = field(default_factory=dict)
    tool_started: set[str] = field(default_factory=set)
    active_tool_idx: str | None = None
    # True once we've seen at least one tool_call_chunk in this stream.
    # Failed-tool logging uses this; media delivery uses live_tool_call_ids.
    saw_tool_call: bool = False
    # Ids opened by this turn's tool_call_chunk. Full-history updates that
    # arrive after the call still contain every prior ToolMessage.
    live_tool_call_ids: set[str] = field(default_factory=set)
    # Ids whose media was already pushed this turn (intra-turn replay).
    emitted_media_ids: set[str] = field(default_factory=set)
    emitted_tool_error_ids: set[str] = field(default_factory=set)


def _slim_state_message(message: Any) -> dict[str, Any]:
    """Keep only the usage/context metadata dashboard state chunks consume."""
    if isinstance(message, dict):
        msg_id = message.get("id")
        usage_meta = message.get("usage_metadata")
        additional_kwargs = message.get("additional_kwargs")
    else:
        msg_id = getattr(message, "id", None)
        usage_meta = getattr(message, "usage_metadata", None)
        additional_kwargs = getattr(message, "additional_kwargs", None)

    out: dict[str, Any] = {}
    if isinstance(msg_id, str) and msg_id:
        out["id"] = msg_id
    if isinstance(usage_meta, dict):
        out["usage_metadata"] = usage_meta
    if isinstance(additional_kwargs, dict):
        ctx = additional_kwargs.get("context_usage")
        if isinstance(ctx, dict):
            out["additional_kwargs"] = {"context_usage": ctx}
    return out


def slim_state_chunk_for_dashboard(chunk: dict[str, Any]) -> dict[str, Any]:
    """Strip message bodies from ``state_update`` / ``state_snapshot`` frames.

    LangGraph ``updates`` / ``values`` frames carry full message history,
    including multi-megabyte base64 screenshots on ``ToolMessage.content``.
    Sending those raw over WebSocket exceeds the 1 MiB frame cap (1009) and
    drops subsequent frames (including ``hitl_required``). Dashboard clients
    only read ``usage_metadata`` and ``additional_kwargs.context_usage``.
    """
    if chunk.get("type") not in ("state_update", "state_snapshot"):
        return chunk
    data = chunk.get("data")
    if not isinstance(data, dict):
        return chunk
    messages = data.get("messages")
    if not isinstance(messages, list):
        return chunk
    slim_data = {k: v for k, v in data.items() if k != "messages"}
    slim_data["messages"] = [_slim_state_message(m) for m in messages]
    out = dict(chunk)
    out["data"] = slim_data
    return out


def enrich_tool_stream_chunk(
    chunk: dict[str, Any],
    locale: str | Locale,
    *,
    agent_manager: AgentManager | None = None,
    agent_id: str | None = None,
    user_id: int | None = None,
) -> dict[str, Any]:
    """Add ``display_name`` to harness tool stream chunks for dashboard clients."""
    if chunk.get("type") not in ("tool_call_chunk", "tool_result"):
        return chunk
    name = chunk.get("name")
    if not isinstance(name, str) or not name:
        return chunk
    out = dict(chunk)
    if agent_manager is not None and agent_id:
        out["display_name"] = agent_manager.resolve_tool_display_name_for_chat(
            agent_id=agent_id,
            user_id=user_id,
            tool_name=name,
            locale=str(locale),
        )
    else:
        out["display_name"] = tool_display_name(name, locale)
    return out


async def _project_chunks(
    chunks: AsyncIterator[dict[str, Any]],
    *,
    agent_manager: AgentManager,
    agent_id: str,
    locale: str | Locale,
    usage_tracker: UsageTracker | None,
    history_tracker: TurnHistoryTracker | None,
    projection_state: StreamProjectionState | None,
    hitl_coordinator: HitlChannelCoordinator | None,
    hitl_ctx: HitlStreamContext | None,
    chunk_observer: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
) -> AsyncIterator[MessageEvent]:
    loc = normalize_locale(str(locale))
    preview = hitl_ctx is not None and hitl_ctx.channel_type in {
        "feishu",
        "weixin",
        "qq",
        "telegram",
    }
    link = ""
    history_repo = None
    surfaces: dict[str, dict[str, Any]] = {}
    prefix = ""
    if (
        preview
        and hitl_ctx
        and hitl_ctx.user_id > 0
        and hitl_ctx.chat_type == ThreadRegistry.CHAT_TYPE_DM
        and hitl_ctx.session_key.startswith(f"{agent_id}:{hitl_ctx.channel_type}:")
        and hitl_ctx.session_key.endswith(":dm")
    ):
        origin = getattr(getattr(agent_manager, "octop_config", None), "public_base_url", "")
        link = conversation_link(origin, hitl_ctx.thread_id)
        history_repo = projection_state.message_repo if projection_state else None
    # Older gateway releases keep the plain HTTPS link in the text response.
    private_link = getattr(MessageEvent, "private_link", None)
    answer = (
        None
        if hitl_ctx and hitl_ctx.channel_type == ThreadRegistry.CHANNEL_DASHBOARD
        else ChannelAnswer(
            loc,
            link=link,
            surfaces=surfaces,
            native_link=bool(
                private_link and hitl_ctx and hitl_ctx.channel_type in {"feishu", "telegram"}
            ),
        )
    )
    tool_state = _ToolProjectionState()
    # stream() / resume_hitl() load a cold expert before the first chunk, so
    # the workspace is resolved on the first tool result rather than up front.
    harness_workspace: BackendWorkspace | None = None
    workspace_resolved = False

    def _tool_label(raw: str) -> str:
        return tool_display_name(raw, loc)

    def _tool_start(raw: str) -> MessageEvent:
        label = _tool_label(raw)
        return MessageEvent.tool_start(
            label,
            tool_hint_text=channel_tool_hint_start(label, loc),
            # Raw tool id for invoke-collapse / team channel UX (label is localized).
            tool_key=raw,
        )

    def _tool_end(raw: str) -> MessageEvent:
        label = _tool_label(raw)
        return MessageEvent.tool_end(
            label,
            tool_hint_text=channel_tool_hint_end(label, loc),
        )

    async for chunk in chunks:
        if usage_tracker is not None:
            usage_tracker.observe(chunk)
        if history_tracker is not None:
            history_tracker.observe(chunk)
        if chunk_observer is not None:
            await chunk_observer(chunk)
        ctype: str = chunk.get("type", "")
        node: str | None = chunk.get("node")

        # A new model message can start with a view even if the pre-tool
        # message ended mid-line. Drain buffered text before any flush.
        node_changed = tool_state.current_node is not None and node != tool_state.current_node
        message_ended = ctype in ("tool_call_chunk", "hitl_required") or (
            node_changed and ctype in ("token", "state_update")
        )
        if message_ended and answer is not None and (tail := answer.finish()):
            yield MessageEvent.delta(tail)
        if message_ended and answer and answer.pending_link and private_link:
            yield private_link(tr("channel.open_view", loc), answer.pending_link)
            answer.pending_link = ""

        if ctype == "token":
            if node_changed:
                yield MessageEvent.flush()
            tool_state.current_node = node
            content = chunk.get("content") or ""
            if answer is not None:
                # Delay the bounded history lookup until a private response
                # mentions A2UI, including a fence split over several tokens.
                if history_repo is not None and hitl_ctx:
                    sample = prefix + content.lower()
                    prefix = sample[-3:]
                    if "a2ui" in sample:
                        try:
                            surfaces.update(
                                await asyncio.to_thread(
                                    restore_surfaces, history_repo, hitl_ctx.thread_id, loc
                                )
                            )
                        except Exception:
                            logger.warning("Unable to recover prior channel views", exc_info=True)
                        history_repo = None
                content = answer.feed(content)
            if content:
                yield MessageEvent.delta(content)

        elif ctype == "reasoning":
            content = chunk.get("content") or ""
            if content:
                yield MessageEvent.thinking_delta(content)

        elif ctype == "tool_call_chunk":
            tool_state.saw_tool_call = True
            note_live_tool_call(chunk, tool_state.live_tool_call_ids)
            idx_key = f"_idx_{chunk.get('index', 0)}"
            tool_state.active_tool_idx = idx_key

            name_frag: str = chunk.get("name") or ""
            args_frag: str = chunk.get("args") or ""

            if name_frag:
                tool_state.tool_name_buf[idx_key] = (
                    tool_state.tool_name_buf.get(idx_key, "") + name_frag
                )

            if (
                args_frag
                and idx_key not in tool_state.tool_started
                and tool_state.tool_name_buf.get(idx_key)
            ):
                tool_state.tool_started.add(idx_key)
                yield _tool_start(tool_state.tool_name_buf[idx_key])

        elif ctype == "tool_result":
            log_failed_tool_results(
                chunk,
                agent_id=agent_id,
                thread_id=(hitl_ctx.thread_id if hitl_ctx is not None else ""),
                seen=tool_state.emitted_tool_error_ids,
                live=tool_state.saw_tool_call,
            )
            final_name = (
                tool_state.tool_name_buf.get(tool_state.active_tool_idx or "", "") or "tool"
            )
            if tool_state.active_tool_idx is not None:
                idx = tool_state.active_tool_idx
                if idx not in tool_state.tool_started:
                    tool_state.tool_started.add(idx)
                    yield _tool_start(final_name)
                yield _tool_end(final_name)
                tool_state.tool_name_buf.pop(idx, None)
                tool_state.tool_started.discard(idx)
                tool_state.active_tool_idx = None
            if not workspace_resolved:
                harness_workspace = harness_workspace_for_agent(agent_manager, agent_id)
                workspace_resolved = True
            if harness_workspace is not None:
                chunk_for_media = select_turn_tool_results(
                    chunk,
                    tool_state.live_tool_call_ids,
                    tool_state.emitted_media_ids,
                )
                if chunk_for_media is not None:
                    async for media_event in media_events_from_tool_result(
                        chunk_for_media,
                        workspace=harness_workspace,
                    ):
                        yield media_event
            tool_state.current_node = node

        elif ctype == "hitl_required":
            request = chunk.get("request")
            if not isinstance(request, dict):
                request = {}
            request = normalize_hitl_request(request)
            if hitl_coordinator is not None and hitl_ctx is not None:
                record = hitl_coordinator.register_from_request(request, ctx=hitl_ctx)
                request["pending_id"] = record.pending_id
                if projection_state is not None:
                    projection_state.hitl_paused = True
                    projection_state.hitl_pending_id = record.pending_id
                fallback_event = await hitl_coordinator.present_pending(record, locale=loc)
                if fallback_event is not None:
                    yield fallback_event
            return

        elif ctype == "state_update":
            if node_changed:
                yield MessageEvent.flush()
            tool_state.current_node = node

    if answer is not None and (tail := answer.finish()):
        yield MessageEvent.delta(tail)
    if answer and answer.pending_link and private_link:
        yield private_link(tr("channel.open_view", loc), answer.pending_link)
    if preview and answer and answer.chart:
        from octop.infra.gateway.process.chart_preview import chart_preview

        try:
            image = await asyncio.to_thread(chart_preview, answer.chart)
        except Exception as exc:
            logger.warning("Chart preview unavailable (%s)", type(exc).__name__)
        else:
            yield MessageEvent(type=MessageEventType.MESSAGE, content=[image])


def _with_session_auto_approve(
    source: AsyncIterator[dict[str, Any]],
    *,
    agent_manager: AgentManager,
    agent_id: str,
    thread_id: str,
    hitl_coordinator: HitlChannelCoordinator | None,
) -> AsyncIterator[dict[str, Any]]:
    """Skip a follow-up card when this chat already allows the tool."""
    if hitl_coordinator is None or not thread_id:
        return source
    from octop.infra.gateway.hitl.coordinator import iter_with_session_auto_approve

    return iter_with_session_auto_approve(
        source,
        thread_id=thread_id,
        policies=hitl_coordinator.session_policies,
        resume=lambda decisions: agent_manager.resume_hitl(agent_id, thread_id, decisions),
    )


async def project_stream(
    agent_manager: AgentManager,
    agent_id: str,
    request: dict[str, Any],
    *,
    media_backend: MediaBackend | None = None,
    usage_tracker: UsageTracker | None = None,
    history_tracker: TurnHistoryTracker | None = None,
    locale: str | Locale = DEFAULT_LOCALE,
    projection_state: StreamProjectionState | None = None,
    hitl_coordinator: HitlChannelCoordinator | None = None,
    hitl_ctx: HitlStreamContext | None = None,
    chunk_observer: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
) -> AsyncIterator[MessageEvent]:
    del media_backend  # IM tool media uses agent.backend directly
    thread_id = hitl_ctx.thread_id if hitl_ctx is not None else ""
    source = agent_manager.stream(agent_id, request)
    chunks = _with_session_auto_approve(
        source,
        agent_manager=agent_manager,
        agent_id=agent_id,
        thread_id=thread_id,
        hitl_coordinator=hitl_coordinator,
    )
    chunk_stream = _project_chunks(
        chunks,
        agent_manager=agent_manager,
        agent_id=agent_id,
        locale=locale,
        usage_tracker=usage_tracker,
        history_tracker=history_tracker,
        projection_state=projection_state,
        hitl_coordinator=hitl_coordinator,
        hitl_ctx=hitl_ctx,
        chunk_observer=chunk_observer,
    )
    try:
        async for ev in chunk_stream:
            yield ev
    finally:
        await close_event_stream(chunk_stream)
        if chunks is not source:
            await close_event_stream(chunks)
        await close_event_stream(source)


async def project_resume_stream(
    agent_manager: AgentManager,
    agent_id: str,
    thread_id: str,
    decisions: list[dict[str, Any]],
    *,
    usage_tracker: UsageTracker | None = None,
    history_tracker: TurnHistoryTracker | None = None,
    locale: str | Locale = DEFAULT_LOCALE,
    projection_state: StreamProjectionState | None = None,
    hitl_coordinator: HitlChannelCoordinator | None = None,
    hitl_ctx: HitlStreamContext | None = None,
    chunk_observer: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
) -> AsyncIterator[MessageEvent]:
    source = agent_manager.resume_hitl(agent_id, thread_id, decisions)
    chunks = _with_session_auto_approve(
        source,
        agent_manager=agent_manager,
        agent_id=agent_id,
        thread_id=thread_id,
        hitl_coordinator=hitl_coordinator,
    )
    chunk_stream = _project_chunks(
        chunks,
        agent_manager=agent_manager,
        agent_id=agent_id,
        locale=locale,
        usage_tracker=usage_tracker,
        history_tracker=history_tracker,
        projection_state=projection_state,
        hitl_coordinator=hitl_coordinator,
        hitl_ctx=hitl_ctx,
        chunk_observer=chunk_observer,
    )
    try:
        async for ev in chunk_stream:
            yield ev
    finally:
        await close_event_stream(chunk_stream)
        if chunks is not source:
            await close_event_stream(chunks)
        await close_event_stream(source)
