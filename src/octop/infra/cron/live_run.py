"""Scheduled runs that pause for a person and then continue in the same conversation.

The channel lock is held only while the conversation is selected. Approval
waits outside that lock so the user's answer can enter. The conversation
registry is what blocks ordinary input for the duration.
"""

from __future__ import annotations

import logging
from dataclasses import replace
from typing import Any

from octop.i18n import tr
from octop.infra.cron.delivery import CronDeliveryCommand
from octop.infra.cron.session_target import pinned_thread_id
from octop.infra.cron.stream_text import withhold_pretool_stream_chunks
from octop.infra.db.repos.threads import ThreadRow
from octop.infra.gateway.session_execution import (
    APPROVAL_WAIT_SECONDS,
    ApprovalTimeout,
    CronRunCancelled,
    SessionBusyTimeout,
    SessionExecutionRegistry,
)
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.utils.llm_text import strip_thinking
from octop.infra.utils.locale import resolve_user_locale
from octop.infra.utils.stream_close import close_event_stream
from octop.infra.utils.ulid import new_ulid

logger = logging.getLogger(__name__)


def _prompt_from_request(request: dict[str, Any], pending_id: str, locale: str) -> Any:
    from octop.infra.gateway.hitl.approval_prompt import build_approval_prompt

    actions = request.get("action_requests")
    return build_approval_prompt(
        actions if isinstance(actions, list) else [],
        pending_id,
        locale,
    )


def _auto_approve_stream(
    service: Any, source: Any, session: Any, command: CronDeliveryCommand
) -> Any:
    """Let a session policy (allow-all / smart) skip pauses it already covers."""
    from octop.infra.agents.security.hitl_session import HitlSessionPolicyStore
    from octop.infra.gateway.hitl.coordinator import iter_with_session_auto_approve

    store = getattr(service._agent_manager, "_hitl_session_store", None)
    if not isinstance(store, HitlSessionPolicyStore):
        return source
    return iter_with_session_auto_approve(
        source,
        thread_id=session.thread_id,
        policies=store,
        resume=lambda decisions: service._agent_manager.resume_hitl(
            command.agent_id, session.thread_id, decisions
        ),
    )


async def deliver_tracked(
    service: Any,
    command: CronDeliveryCommand,
    registry: SessionExecutionRegistry,
) -> None:
    repo = service._run_repo()
    run_id = new_ulid()
    if repo is not None:
        repo.open(
            run_id=run_id,
            cron_id=command.cron_id,
            agent_id=command.agent_id,
            user_id=command.user_id,
            session_key=command.session_key,
        )
    thread_id = ""
    turn_started = False
    terminal_error: str | None = None
    try:
        session = await _prepare_session(service, command)
        thread_id = session.thread_id
        if repo is not None:
            repo.attach(run_id, thread_id=thread_id, status="queued")
        steer = getattr(service._gateway, "steer", None)
        try:
            await registry.acquire(
                thread_id,
                run_id=run_id,
                cron_id=command.cron_id,
                steer=steer,
            )
        except SessionBusyTimeout as exc:
            if repo is not None:
                repo.finish(run_id, status="timed_out", error="session busy")
            locale = resolve_user_locale(
                user_repo=service._repos.user_repo, user_id=command.user_id
            )
            raise RuntimeError(tr("cron.session.queue_timeout", locale)) from exc
        if repo is not None:
            repo.attach(run_id, status="running", started=True)
        registry.set_phase(thread_id, "running")
        await _set_turn_active(service, thread_id, True)
        turn_started = True
        if command.task_type == "text":
            await _in_session(
                service, command, lambda: service._publish_fixed(command, session, command.prompt)
            )
            summary = command.prompt[:500]
        elif command.task_type == "script":
            outbound = await _in_session(
                service, command, lambda: service._deliver_script(command, session)
            )
            summary = str(outbound or "")
        else:
            summary = await _run_agent(service, command, session, registry, run_id, repo)
        if repo is not None:
            repo.finish(run_id, status="succeeded", summary=summary)
    except CronRunCancelled:
        if repo is not None:
            repo.finish(run_id, status="cancelled", error="cancelled")
        raise
    except ApprovalTimeout as exc:
        if repo is not None:
            repo.finish(run_id, status="timed_out", error="approval timed out")
        locale = resolve_user_locale(user_repo=service._repos.user_repo, user_id=command.user_id)
        terminal_error = tr("cron.session.approval_timeout", locale)
        raise RuntimeError(terminal_error) from exc
    except Exception as exc:
        terminal_error = str(exc)
        if repo is not None:
            repo.finish(run_id, status="failed", error=terminal_error[:2000])
        raise
    finally:
        if thread_id:
            if turn_started:
                try:
                    await _end_dashboard_turn(service, thread_id, error=terminal_error)
                except Exception:
                    logger.exception("cron dashboard turn end failed for %s", thread_id)
            registry.release(thread_id, run_id)


async def _prepare_session(service: Any, command: CronDeliveryCommand) -> Any:
    session_key, pinned = service._target_session(command)
    registry = service._gateway.thread_registry
    recovered_thread_id = None
    if registry.get_session(session_key) is None:
        if session_key != ThreadRegistry.dashboard_key(
            agent_id=command.agent_id, user_id=command.user_id
        ):
            raise service._missing_target_error(command.user_id)
        recovered_thread_id = await registry.get_or_create_by_key(
            session_key=session_key,
            agent_id=command.agent_id,
            user_id=command.user_id,
            channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
        )
    holder: dict[str, Any] = {}

    async def _bind() -> None:
        session = service._gateway.require_session(command.agent_id, session_key)
        if session.user_id != command.user_id:
            raise ValueError(
                f"session {command.session_key!r} does not belong to user {command.user_id!r}"
            )
        isolated_thread_id: str | None = None
        if command.fresh_thread:
            recovered = (
                registry.get_thread(session.thread_id)
                if session.thread_id == recovered_thread_id
                else None
            )
            if recovered is None or recovered.last_active > 0:
                await registry.reset_by_session_key(session_key)
        elif pinned:
            await service._bind_pinned_thread(session_key, pinned)
        else:
            isolated_thread_id = await service._bind_latest_thread(session_key)
        bound_session = service._gateway.require_session(command.agent_id, session_key)
        if isolated_thread_id is not None:
            bound_session = replace(bound_session, thread_id=isolated_thread_id)
        holder["session"] = bound_session

    await service._gateway.run_in_session(command.agent_id, session_key, _bind)
    return holder["session"]


async def _in_session(service: Any, command: CronDeliveryCommand, operation: Any) -> Any:
    pinned = pinned_thread_id(command.session_key)
    session_key = command.session_key
    if pinned:
        row = service._gateway.thread_registry.get_thread(pinned)
        if isinstance(row, ThreadRow):
            session_key = row.session_key
    holder: dict[str, Any] = {}

    async def _locked() -> None:
        holder["result"] = await operation()

    await service._gateway.run_in_session(command.agent_id, session_key, _locked)
    return holder.get("result")


async def _set_turn_active(service: Any, thread_id: str, active: bool) -> None:
    hub = getattr(service._gateway, "ws_hub", None)
    if hub is None:
        return
    method = getattr(hub, "mark_turn_active" if active else "mark_turn_idle", None)
    if callable(method):
        method(thread_id)
    await _publish_chunk(
        service,
        thread_id,
        {"type": "turn_status", "thread_id": thread_id, "active": active},
    )


async def _end_dashboard_turn(service: Any, thread_id: str, *, error: str | None) -> None:
    """Tell an open conversation the scheduled run finished.

    Channel delivery can fail after tokens were already streamed. The success
    path used to be the only place that published ``done``, so the chat stayed
    on the working badge.
    """
    message = (error or "").strip()
    if message:
        await _publish_chunk(service, thread_id, {"type": "error", "message": message[:500]})
    await _publish_chunk(service, thread_id, {"type": "done"})
    await _set_turn_active(service, thread_id, False)


async def _publish_chunk(service: Any, thread_id: str, chunk: dict[str, Any]) -> None:
    hub = getattr(service._gateway, "ws_hub", None)
    push = getattr(hub, "push_to_thread", None)
    if callable(push):
        await push(thread_id, chunk)


async def _push_approval(
    service: Any,
    session: Any,
    request: dict[str, Any],
    pending_id: str,
) -> None:
    locale = resolve_user_locale(
        user_repo=service._repos.user_repo,
        user_id=getattr(session, "user_id", 0) or 0,
        channel_type=getattr(session, "channel_type", "") or "",
    )
    prompt = _prompt_from_request(request, pending_id, locale)
    await _publish_chunk(
        service,
        session.thread_id,
        {"type": "hitl_required", "request": {**request, "pending_id": pending_id}},
    )
    if session.channel_type == ThreadRegistry.CHANNEL_DASHBOARD:
        return
    if prompt is None:
        await service._gateway.push_session_text(session, f"/approve {pending_id}\n/reject")
        return
    manager = getattr(service._gateway, "channel_manager", None)
    channel_id = ""
    try:
        channel_id = service._gateway._channel_id_for_session(session)
    except Exception:
        channel_id = ""
    channel = manager.get_channel(channel_id) if manager is not None and channel_id else None
    request_approval = getattr(channel, "request_approval", None)
    subject = session.to_channel_subject() if hasattr(session, "to_channel_subject") else None
    if callable(request_approval) and subject is not None:
        try:
            await request_approval(subject, prompt)
            return
        except Exception:
            logger.warning(
                "native approval card failed thread=%s", session.thread_id, exc_info=True
            )
    try:
        from octop_gateway.approval import approval_fallback_text
    except ImportError:
        await service._gateway.push_session_text(session, f"/approve {pending_id}\n/reject")
        return

    await service._gateway.push_session_text(session, approval_fallback_text(prompt))


async def _run_agent(
    service: Any,
    command: CronDeliveryCommand,
    session: Any,
    registry: SessionExecutionRegistry,
    run_id: str,
    repo: Any,
) -> str:
    from octop.infra.connectors.gateway.adapters.agently_cli import write_scope
    from octop.infra.cron.delivery import cron_hitl_scope, stamp_managed_allow_all
    from octop.infra.gateway.process.usage_record import UsageTracker, record_turn_usage
    from octop.infra.history.projection import TurnHistoryTracker
    from octop.infra.utils.turn_failure import log_failed_tool_results

    request = await service._build_agent_request(command, session)
    if command.allow_all:
        stamp_managed_allow_all(service._agent_manager, command.agent_id, request)
    tracker = TurnHistoryTracker.from_request(request)
    usage = UsageTracker()
    parts: list[str] = []
    saw_tool_call = False
    emitted_tool_error_ids: set[str] = set()

    def check_cancelled() -> None:
        execution = registry.current(session.thread_id)
        if execution is not None and execution.cancel_event.is_set():
            raise CronRunCancelled()

    source: Any = _auto_approve_stream(
        service, service._agent_manager.stream(command.agent_id, request), session, command
    )
    async with service._trajectory_turn(
        command=command,
        session=session,
        request=request,
        usage=usage,
    ) as traj:
        try:
            while True:
                policy = cron_hitl_scope(service._agent_manager, session.thread_id, command)
                hitl_chunk: dict[str, Any] | None = None
                with write_scope(allowed=False), policy:
                    filtered = withhold_pretool_stream_chunks(
                        source, check_cancelled=check_cancelled
                    )
                    try:
                        async for chunk in filtered:
                            tracker.observe(chunk)
                            usage.observe(chunk)
                            if traj is not None:
                                await traj.observe(chunk)
                            kind = chunk.get("type")
                            if kind == "tool_call_chunk":
                                saw_tool_call = True
                            elif kind == "tool_result":
                                log_failed_tool_results(
                                    chunk,
                                    agent_id=command.agent_id,
                                    thread_id=session.thread_id,
                                    seen=emitted_tool_error_ids,
                                    live=saw_tool_call,
                                )
                            if kind in ("token", "delta"):
                                text = str(chunk.get("content") or chunk.get("text") or "")
                                if text:
                                    parts.append(text)
                                    registry.append_partial(session.thread_id, text)
                                    await _publish_chunk(
                                        service,
                                        session.thread_id,
                                        {"type": "token", "content": text},
                                    )
                            elif kind in ("tool_call_chunk", "tool_result"):
                                await _publish_chunk(service, session.thread_id, chunk)
                            elif kind == "hitl_required":
                                hitl_chunk = chunk
                                break
                            elif kind == "error":
                                raise RuntimeError(
                                    str(
                                        chunk.get("message")
                                        or chunk.get("content")
                                        or "cron agent run failed"
                                    )
                                )
                            check_cancelled()
                    finally:
                        await close_event_stream(filtered)
                if hitl_chunk is None:
                    break
                raw_request = hitl_chunk.get("request")
                if not isinstance(raw_request, dict):
                    raw_request = {}
                processor = service._gateway.processor
                record = processor.hitl_coordinator.register_from_request(
                    raw_request,
                    ctx=_hitl_context(session, command),
                )
                actions = record.action_requests if isinstance(record.action_requests, list) else []
                registry.set_pending(
                    session.thread_id, pending_id=record.pending_id, action_requests=actions
                )
                if repo is not None:
                    repo.attach(run_id, status="waiting_approval", pending_id=record.pending_id)
                await _push_approval(service, session, raw_request, record.pending_id)
                try:
                    decisions = await registry.wait(
                        record.pending_id,
                        thread_id=session.thread_id,
                        timeout=APPROVAL_WAIT_SECONDS,
                    )
                except (ApprovalTimeout, CronRunCancelled):
                    processor.hitl_coordinator.store.mark_resolved(record.pending_id, "expired")
                    raise
                processor.hitl_coordinator.store.mark_resolved(record.pending_id, "approved")
                registry.clear_pending(session.thread_id)
                if repo is not None:
                    repo.attach(run_id, status="running", pending_id="")
                source = _auto_approve_stream(
                    service,
                    service._agent_manager.resume_hitl(
                        command.agent_id, session.thread_id, decisions
                    ),
                    session,
                    command,
                )
            outbound = strip_thinking("".join(parts)).strip()
            if not outbound:
                raise RuntimeError("cron agent run produced no visible response")
        finally:
            service._project_best_effort(session.thread_id, tracker.inputs)
            service._remember_thread_title(session, command)
    if usage.usage is not None:
        agent_row = service._repos.agent_repo.get(command.agent_id)
        user_row = service._repos.user_repo.get(session.user_id)
        agent = service._agent_manager.get_agent(command.agent_id)
        cfg = getattr(agent, "config", None) if agent is not None else None
        resolved_ref = command.model or (
            getattr(cfg, "default_model", None) if cfg is not None else None
        )
        record_turn_usage(
            service._repos.usage_repo,
            agent_id=command.agent_id,
            user_id=session.user_id,
            thread_id=session.thread_id,
            usage=usage.usage,
            source="cron",
            model_ref=str(resolved_ref) if resolved_ref else None,
            agent_name=str(getattr(agent_row, "name", "") or ""),
            username=str(getattr(user_row, "username", "") or ""),
        )
    await service._gateway.push_session_text(session, outbound, title_source=command.prompt)
    await service._notify_best_effort(session, command.agent_id, outbound)
    return outbound[:500]


def _hitl_context(session: Any, command: CronDeliveryCommand) -> Any:
    from octop.infra.gateway.hitl.coordinator import HitlStreamContext

    return HitlStreamContext(
        thread_id=session.thread_id,
        agent_id=command.agent_id,
        user_id=session.user_id,
        session_key=session.session_key,
        channel_type=session.channel_type,
    )
