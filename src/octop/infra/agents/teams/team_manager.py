"""Team room: dispatch members, relay live chunks, project history.

A team host is a wrapped expert. Members stay regular experts and are
reached with ``ask_agent``. This class owns the room side of that call:

- member tokens stay off the room wall while the host turn is still streaming
- a member tool approval pauses that job until the user answers; it is not
  a finished member turn
- history for the team page is a ``thread_messages`` row (not the host checkpoint)
- the member page uses the member's own thread / checkpoint
"""

from __future__ import annotations

import asyncio
import inspect
import json
import logging
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from dataclasses import fields, replace
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any

from langchain_core.messages import AIMessage, HumanMessage
from octop_harness.messages import extract_call_response
from octop_harness.teams.inbox import InboxMessage
from octop_harness.teams.processor import ReplyEvent
from octop_harness.teams.util import (
    PeerCall,
    PeerSession,
    build_one_shot_request,
    derive_peer_thread_id,
)

from octop.i18n import tr
from octop.i18n.domains.stream import format_stream_error
from octop.infra.a2a import is_remote
from octop.infra.agents.teams.service import _user_may_use_member, is_team_agent
from octop.infra.agents.threads.artifact import artifact_path_allowed, extract_artifact_paths
from octop.infra.db.repos.agents import AgentRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.media.tool_media import (
    OUTBOUND_ATTACHMENTS_KEY,
    history_attachments_from_chunk,
    history_attachments_from_messages,
    media_events_from_tool_result,
    merge_history_attachments,
    note_live_tool_call,
    select_turn_tool_results,
    tool_name_base,
)
from octop.infra.history.projection import (
    live_message_inputs,
    message_inputs,
)
from octop.infra.utils.locale import DEFAULT_LOCALE, resolve_user_locale
from octop.infra.utils.turn_failure import log_failed_tool_results
from octop.infra.utils.ulid import new_ulid

# Matches dashboard FILE_TOOL_NAMES — drives the "edited N files" history card.
_EDIT_CARD_TOOL_BASES = frozenset(
    {
        "write_file",
        "edit_file",
        "send_file",
        "send_file_to_user",
    }
)

# Cap tool-result bodies on room/member projections so fan-in history stays lean.
_HISTORY_TOOL_RESULT_MAX_CHARS = 4000
_HISTORY_TOOL_RESULT_SUFFIX = "…"
# Member answer excerpt injected into the host wrap-up wake-up prompt.
# Keep the ending: long answers put the conclusion last.
_FOLLOWUP_RESULT_MAX_CHARS = 6000
_PEER_RESOURCES_KEY = "octop_peer_resources"

if TYPE_CHECKING:
    from octop.infra.agents.manager import AgentManager
    from octop.infra.db.repos.sessions import SessionRow
    from octop.infra.db.repos.users import UserRepo
    from octop.infra.gateway.threads import ThreadRegistry

logger = logging.getLogger(__name__)


def _mounts_for_member(agent_manager: Any, cfg: dict[str, Any], speaker_id: str) -> list[str]:
    """Stamp the speaker's deepagents directories, or none when unavailable."""
    from octop.infra.agents.teams.file_target import stamp_member_mounts

    try:
        agent = agent_manager.get_agent(speaker_id)
    except Exception:
        logger.debug("team file mounts skipped; member %s is not running", speaker_id)
        return []
    return stamp_member_mounts(cfg, agent, speaker_id)


_ROOM_HISTORY_LIMIT = 40
_HOST_IDLE_POLL_SEC = 0.05
_HOST_IDLE_WAIT_SEC = 45.0
_MEMBER_HITL_WAIT_SEC = 30 * 60
_RELAY_CHUNK_TYPES = frozenset(
    {"token", "reasoning", "tool_call_chunk", "tool_result", "error", "attachment"}
)


def _is_decision_custom(chunk: dict[str, Any]) -> bool:
    data = chunk.get("data")
    return isinstance(data, dict) and data.get("kind") == "decision"


_STREAM_SPEAKER_TYPES = frozenset(
    {
        "token",
        "reasoning",
        "tool_call_chunk",
        "tool_result",
        "error",
        "attachment",
        "slash_action",
        "hitl_required",
        "done",
        "custom",
    }
)


def host_system_prompt(row: Any, user_repo: Any) -> str:
    """Runtime host briefing, appended to any custom ``system_prompt``."""
    uid = getattr(row, "user_id", None)
    locale = (
        resolve_user_locale(user_repo=user_repo, user_id=uid)
        if isinstance(uid, int) and uid > 0
        else DEFAULT_LOCALE
    )
    briefing = tr("teams.host_briefing", locale)
    custom = str(getattr(row, "system_prompt", None) or "").strip()
    return f"{custom}\n\n{briefing}".strip() if custom else briefing


async def subscribe_with_member_catchup(
    gateway: Any,
    room_thread_id: str,
    *,
    subscribe: Callable[[], None],
    send: Callable[[dict[str, Any]], Awaitable[None]],
) -> None:
    """Attach a room subscriber and replay an in-progress member answer."""
    processor = getattr(gateway, "_processor", None)
    teams = getattr(processor, "teams", None)
    deliver = getattr(teams, "deliver_live_member_catchup", None)
    if not callable(deliver):
        subscribe()
        return
    await deliver(room_thread_id, subscribe=subscribe, send=send)


class RoomDispatches:
    """Follow a single host thread across asynchronous inbox jobs and pauses."""

    def __init__(self, teams: TeamManager, host: str, room: str) -> None:
        self.teams = teams
        self.host = host
        self.room = room
        self.queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self.awaiting_approval = False
        self._steps: dict[str, dict[str, Any]] = {}

    def _jobs(self) -> list[InboxMessage]:
        harness = self.teams._agent_manager.harness_manager
        inbox = harness.team.inbox if harness is not None else None
        if inbox is None:
            return []
        return [
            job
            for job in inbox.list(source=self.host)
            if job.source_thread_id == self.room and job.status in {"queued", "running", "replying"}
        ]

    def record(self, job: str, target: str, status: str, name: str | None = None) -> None:
        step = self._steps.setdefault(job, {"name": target[-6:], "remote": is_remote(target)})
        step["state"] = status
        if name:
            step["name"] = name

    def progress(self) -> list[dict[str, Any]]:
        for job in self._jobs():
            self.record(job.id, job.target_agent_id, job.status)
        return [step.copy() for step in self._steps.values()]

    async def updates(self) -> AsyncIterator[dict[str, Any]]:
        # The inbox marks a job terminal immediately before on_reply queues
        # its outcome. A host follow-up may already have queued another job.
        while not self.queue.empty() or self._jobs():
            frame = await self.queue.get()
            yield frame
            if frame["type"] == "hitl_required":
                return

    def close(self, *, cancel: bool = False) -> None:
        key = (self.host, self.room)
        if self.teams._dispatches.get(key) is not self:
            return
        del self.teams._dispatches[key]
        if not cancel:
            return
        manager = self.teams._agent_manager
        harness = manager.harness_manager
        if harness is not None and (inbox := harness.team.inbox) is not None:
            for job in self._jobs():
                running = job.status == "running"
                if inbox.cancel(job.id) and running:
                    manager.cancel_stream(
                        job.target_agent_id, derive_peer_thread_id(self.room, job.target_agent_id)
                    )
        self.teams.cancel_member_hitl(self.room)


class TeamManager:
    """Octop-side team room. Harness still owns ``ask_agent`` / inbox."""

    def __init__(
        self,
        *,
        agent_manager: AgentManager,
        thread_registry: ThreadRegistry,
        user_repo: UserRepo,
        thread_message_repo: Any | None = None,
        usage_repo: Any | None = None,
        gateway: Any | None = None,
        hitl_coordinator: Any | None = None,
    ) -> None:
        self._agent_manager = agent_manager
        self._thread_registry = thread_registry
        self._user_repo = user_repo
        self._thread_message_repo = thread_message_repo
        self._usage_repo = usage_repo
        self._gateway = gateway
        self._hitl = hitl_coordinator
        self._hitl_waiters: dict[str, asyncio.Future[list[dict[str, Any]]]] = {}
        self._peer_prompts: dict[tuple[str, str], tuple[str, str]] = {}
        self._live_host_replies: set[str] = set()
        # Room text a member has already pushed and not yet persisted.
        # A refresh mid-answer has no history row; the new subscriber gets this.
        self._live_member_text: dict[str, dict[str, str]] = {}
        self._live_member_turn: dict[str, str] = {}
        self._member_wall_lock = asyncio.Lock()
        self._dispatches: dict[tuple[str, str], RoomDispatches] = {}

    def watch_dispatches(self, host: str, room: str) -> RoomDispatches:
        """Subscribe before the first host token so fast replies cannot be lost."""
        key = (host, room)
        if key in self._dispatches:
            raise RuntimeError("Room already has a dispatch observer")
        observer = RoomDispatches(self, host, room)
        self._dispatches[key] = observer
        return observer

    def replace_thread_message_repo(self, repo: Any) -> None:
        self._thread_message_repo = repo

    # -- ask_agent session (member page) -------------------------------------

    def _saved_peer_source_key(self, call: PeerCall) -> str | None:
        """Recover routing only from the caller's own thread, never a newer session binding."""
        uid = _octop_user_id(call.user_id)
        if not call.source_thread_id or uid is None:
            return None
        room = self._thread_registry.get_thread(call.source_thread_id)
        if room is None or room.agent_id != call.from_agent_id or room.user_id != uid:
            return None
        return room.session_key

    async def prepare_peer_session(self, call: PeerCall) -> PeerSession | None:
        """Open the member thread and stash the host's rewritten assignment."""
        thread_id = (
            derive_peer_thread_id(call.source_thread_id, call.to_agent_id)
            if call.source_thread_id
            else None
        )
        session_key = None
        uid = _octop_user_id(call.user_id)
        group = self._is_group_dispatch(call)
        extra = self._member_runtime(call)
        question = ""
        dispatch_message = None
        if group:
            question = await self._assignment_text(call)
            dispatch_message = await self._dispatch_message(call, uid)
            if thread_id and (question or dispatch_message):
                self.stash_peer_prompt(
                    call.to_agent_id,
                    thread_id,
                    question=question or str(dispatch_message or ""),
                    dispatch=dispatch_message or question,
                )
        # Expert-to-expert sync ask_agent also uses peer:{room} so it does not
        # reuse the callee's 1:1 DM. Existing DM peer history will not follow.
        source_key = (call.source_session_key or "").strip() or self._saved_peer_source_key(call)
        if source_key:
            if call.source_thread_id:
                session_key = self._thread_registry.peer_room_session_key(
                    source_key,
                    call.to_agent_id,
                    room_thread_id=call.source_thread_id,
                    group=group,
                )
            else:
                session_key = self._thread_registry.peer_session_key(source_key, call.to_agent_id)
        self._track_job(call, begin=True)
        if group and call.source_thread_id:
            await self._notify_channel_dispatched(
                str(call.source_thread_id),
                call.to_agent_id,
                uid,
            )
        if thread_id and session_key and uid is not None:
            parts = session_key.split(":", 3)
            channel_type = parts[1] if len(parts) >= 2 else "dashboard"
            self._thread_registry.ensure_thread(
                thread_id=thread_id,
                agent_id=call.to_agent_id,
                user_id=uid,
                channel_type=channel_type,
                session_key=session_key,
            )
            self._title_member_thread(call, thread_id, uid)
            if group:
                self._seed_member_user_question(
                    thread_id,
                    question or str(call.message or ""),
                    turn_id=getattr(call, "job_id", None),
                )
        return _make_peer_session(
            thread_id=thread_id,
            session_key=session_key,
            configurable=extra,
            message=question or dispatch_message,
        )

    async def record_peer_turn(
        self,
        call: PeerCall,
        thread_id: str,
        result: dict[str, Any],
    ) -> None:
        """Write the callee page, then copy the final answer onto the room if async."""
        try:
            if not thread_id:
                return
            self._touch_thread(thread_id, call.message)
            if self._thread_message_repo is None:
                return
            messages = result.get("messages")
            msg_list = messages if isinstance(messages, list) else []
            edited = _edited_files_from_messages(msg_list)
            visible = _peer_turn_messages(msg_list)
            visible = [msg for msg in visible if _message_role(msg) not in {"human", "user"}]
            visible, _ = _apply_edited_files_stamp(visible, edited)
            prompt = await self._assignment_text(call)
            if prompt:
                visible = [
                    HumanMessage(
                        content=prompt,
                        id=_peer_user_message_id(thread_id, getattr(call, "job_id", None)),
                    ),
                    *visible,
                ]
            if not visible:
                return
            # The member page can fail independently of the room history.
            try:
                self._ensure_projection(thread_id)
                self._thread_message_repo.append_if_ready(
                    thread_id,
                    message_inputs(
                        _history_projection_messages(visible),
                        dedupe_missing_ids=True,
                    ),
                )
            except Exception:
                logger.warning(
                    "failed to append peer history projection for thread=%s",
                    thread_id,
                    exc_info=True,
                )
                # A missing peer may also mean the job supplied an invalid room.
                if not self._saved_peer_source_key(call):
                    return
            host_changes = result.get("team_host_file_changes")
            await self.fan_in_peer_turn(
                call,
                messages if isinstance(messages, list) else [],
                live_streamed=bool(result.get("team_live_streamed")),
                host_file_changes=host_changes if isinstance(host_changes, list) else None,
            )
        finally:
            self._track_job(call, begin=False)

    def compose_followup(
        self,
        msg: InboxMessage,
        *,
        result_text: str | None,
        error_text: str | None,
    ) -> str:
        child_name = self._display_name(msg.target_agent_id)
        if observer := self._dispatches.get((msg.source_agent_id, msg.source_thread_id or "")):
            observer.record(msg.id, msg.target_agent_id, msg.status, child_name)
        locale = self._locale_for(_octop_user_id(msg.user_id))
        if error_text:
            return tr(
                "teams.followup_failed",
                locale,
                name=child_name,
                task=msg.message,
                error=error_text,
            )
        # Member answers live on the room wall, not the host graph. The
        # excerpt prefers the live answer and keeps its ending.
        result = _truncate_followup_result((result_text or "").strip())
        if not result:
            result = "(empty)"
        return tr(
            "teams.followup_done",
            locale,
            name=child_name,
            task=msg.message,
            result=result,
        )

    async def on_reply(self, event: ReplyEvent) -> None:
        room = str(event.source_thread_id or "").strip()
        observer = self._dispatches.get((event.source_agent_id, room))
        if observer is not None:
            # The harness prunes completed jobs immediately after this callback.
            observer.record(event.inbox_id, event.target_agent_id, event.status)
            observer.queue.put_nowait(
                {"type": "team_reply", "content": event.reply_text}
                if event.status == "done"
                else {"type": "error"}
            )
        self._end_job_from_reply(event)
        try:
            await self._publish_reply(event, room)
        finally:
            self._finish_room_turn(room)

    async def _publish_reply(self, event: ReplyEvent, room: str) -> None:
        speaker = event.source_agent_id
        text = (
            event.error_text or "Background task did not complete."
            if event.status != "done"
            else (event.reply_text or "(empty)")
        )
        failed = event.status == "failed"
        if failed:
            text = format_stream_error(text, self._locale_for(_octop_user_id(event.user_id)))
        if room:
            await self._push_room_to_channels(room, speaker, text, wrapup=True)
        live_ws = self._take_live_host_reply(room) and event.status == "done"
        if live_ws:
            if room:
                self._thread_registry.touch_last_active(room)
            return
        session_key = event.metadata.get("session_key")
        session = (
            self._thread_registry.get_session(session_key.strip())
            if isinstance(session_key, str) and session_key.strip()
            else None
        )
        if session is not None and not self._thread_registry.is_im_session(session):
            await self._deliver_text(
                session,
                str(session.session_key),
                text,
                speaker_id=speaker,
                **({"error": True} if failed else {}),
            )
            return
        if session is not None:
            return
        if room:
            await self._publish_room_text(
                room, speaker, text, **({"error": True} if failed else {})
            )
            self._thread_registry.touch_last_active(room)
            return
        logger.warning("team reply %s: no room to publish", event.inbox_id)

    # -- live room + member page ---------------------------------------------

    async def stream_peer_to_room(
        self,
        request: Any,
        *,
        room_thread_id: str,
        speaker_id: str,
        extra_stamp: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Run one peer turn and fan tokens to the member page and, once the host is idle, the room.

        The host draft is a single token accumulator. Starting the member model
        while that turn is still streaming splices the two speakers together, so
        a member waits until the host turn is idle. If the wait expires, member
        frames still reach the member thread immediately and stay off the room
        wall until the host goes idle.

        A ``hitl_required`` pause does not finish the job. The room shows the
        approval card and this call blocks until the user answers, then resumes
        the member graph. Inbox fan-in and the host wrap-up run only after the
        member turn actually ends.
        """
        payload = _chat_request_payload(request, speaker_id)
        member_tid = str(payload.get("thread_id") or "").strip()
        from octop.infra.gateway.process.usage_record import UsageTracker, record_turn_usage

        usage_tracker = UsageTracker()
        text_parts: list[str] = []
        reasoning_parts: list[str] = []
        relayed_visible = False
        saw_tool_call = False
        decision_payload: dict[str, Any] | None = None
        emitted_tool_error_ids: set[str] = set()
        live_tool_call_ids: set[str] = set()
        emitted_media_ids: set[str] = set()
        deliveries: list[dict[str, Any]] = []
        hold_room = self._defer_member_wall(speaker_id, member_tid, room_thread_id)
        host_id = self._room_agent_id(room_thread_id) if hold_room else ""
        room_open = True
        room_turn_id = ""
        completed = False
        host_file_changes: list[dict[str, Any]] = []
        buffered: list[dict[str, Any]] = []
        resume_pending: str | None = None

        def note_visible(chunk: dict[str, Any]) -> None:
            nonlocal relayed_visible
            kind = str(chunk.get("type") or "")
            if kind in {"token", "reasoning", "attachment"} and self._thread_is_watched(
                room_thread_id
            ):
                relayed_visible = True

        async def release_held_room() -> None:
            nonlocal room_open
            if hold_room and not room_open and self._host_turn_busy(host_id, room_thread_id):
                opened = await self._wait_host_dispatch_idle(host_id, room_thread_id)
                if not opened and self._host_turn_busy(host_id, room_thread_id):
                    logger.warning(
                        "member wall released while host still streaming host=%s room=%s",
                        host_id,
                        room_thread_id,
                    )
            if buffered:
                frames = list(buffered)
                buffered.clear()
                for frame in frames:
                    await self._push_room_frame(
                        frame,
                        room_thread_id,
                        speaker_id,
                        turn_id=room_turn_id,
                    )
                    note_visible(frame)
                    if str(frame.get("type") or "") == "hitl_required":
                        await self._announce_member_hitl(frame, room_thread_id, speaker_id)
            room_open = True

        async def emit(chunk: dict[str, Any]) -> None:
            if hold_room and not room_open and self._host_turn_busy(host_id, room_thread_id):
                await self._relay_chunk(
                    chunk,
                    room_thread_id=room_thread_id,
                    member_thread_id=member_tid,
                    speaker_id=speaker_id,
                    include_room=False,
                    turn_id=room_turn_id,
                )
                buffered.append(chunk)
                return
            await release_held_room()
            await self._relay_chunk(
                chunk,
                room_thread_id=room_thread_id,
                member_thread_id=member_tid,
                speaker_id=speaker_id,
                turn_id=room_turn_id,
            )
            note_visible(chunk)
            if str(chunk.get("type") or "") == "hitl_required":
                await self._announce_member_hitl(chunk, room_thread_id, speaker_id)

        try:
            # Capture the host turn before waiting it out. ``end_turn`` drops
            # steer state as soon as the host goes idle, which is when members
            # usually start.
            room_turn_id = self._pin_room_turn(room_thread_id)
            if hold_room and self._host_turn_busy(host_id, room_thread_id):
                room_open = await self._wait_host_dispatch_idle(host_id, room_thread_id)
            await self._prepare_member_request(speaker_id, payload)
            agen = self._member_hitl_stream(
                self._agent_manager.stream(speaker_id, payload),
                speaker_id=speaker_id,
                member_thread_id=member_tid,
            )
            while True:
                pause: dict[str, Any] | None = None
                async for chunk in agen:
                    if not isinstance(chunk, dict):
                        continue
                    usage_tracker.observe(chunk)
                    kind = str(chunk.get("type") or "")
                    if kind == "tool_call_chunk":
                        saw_tool_call = True
                        note_live_tool_call(chunk, live_tool_call_ids)
                    elif kind == "tool_result":
                        log_failed_tool_results(
                            chunk,
                            agent_id=speaker_id,
                            thread_id=member_tid or room_thread_id,
                            seen=emitted_tool_error_ids,
                            live=saw_tool_call,
                        )
                        preview_ids: set[str] = set()
                        selected = select_turn_tool_results(chunk, live_tool_call_ids, preview_ids)
                        if selected is not None:
                            deliveries.extend(history_attachments_from_chunk(selected))
                        await self._push_turn_tool_media(
                            chunk,
                            speaker_id=speaker_id,
                            room_thread_id=room_thread_id,
                            live_tool_call_ids=live_tool_call_ids,
                            emitted_media_ids=emitted_media_ids,
                        )
                    if kind == "token":
                        piece = str(chunk.get("content") or "")
                        if piece:
                            text_parts.append(piece)
                    elif kind == "reasoning":
                        piece = str(chunk.get("content") or "")
                        if piece:
                            reasoning_parts.append(piece)
                    if kind == "hitl_required":
                        pause = chunk
                        resume_pending = None
                        break
                    # Host wrap-up runs the decision model. Member streams stay
                    # off the room wall, including their custom events.
                    decision_custom = (
                        kind == "custom" and _is_decision_custom(chunk) and not hold_room
                    )
                    if decision_custom:
                        data = chunk.get("data")
                        if isinstance(data, dict):
                            decision_payload = dict(data)
                    if kind in _RELAY_CHUNK_TYPES or decision_custom:
                        relay = chunk
                        if extra_stamp and (kind in {"token", "reasoning"} or decision_custom):
                            relay = {**chunk, **extra_stamp}
                        await emit(relay)
                if pause is None:
                    resume_pending = None
                    break
                relay, pending_id = await self._open_member_hitl(
                    pause,
                    speaker_id=speaker_id,
                    member_thread_id=member_tid,
                    room_thread_id=room_thread_id,
                    payload=payload,
                )
                decisions: list[dict[str, Any]] = []
                answered = False
                try:
                    await emit(relay)
                    await release_held_room()
                    decisions = await self._wait_member_hitl(pending_id)
                    answered = True
                finally:
                    if not answered:
                        fut = self._hitl_waiters.pop(pending_id, None)
                        if fut is not None and not fut.done():
                            fut.cancel()
                        self._expire_hitl(pending_id)
                resume_pending = pending_id
                agen = self._member_hitl_stream(
                    self._agent_manager.resume_hitl(speaker_id, member_tid, decisions),
                    speaker_id=speaker_id,
                    member_thread_id=member_tid,
                )
            completed = True
        except Exception:
            if resume_pending:
                self._expire_hitl(resume_pending)
            logger.warning(
                "team peer stream failed speaker=%s room=%s",
                speaker_id,
                room_thread_id,
                exc_info=True,
            )
            raise
        finally:
            from octop.infra.agents.teams.host_checkpoints import (
                drop_team_host_writes,
                take_team_host_writes,
            )

            if completed:
                host_file_changes = take_team_host_writes(room_thread_id, speaker_id)
            else:
                drop_team_host_writes(room_thread_id, speaker_id)
            try:
                await release_held_room()
                done: dict[str, Any] = {"type": "done"}
                if extra_stamp:
                    done = {**done, **extra_stamp}
                await self._relay_chunk(
                    done,
                    room_thread_id=room_thread_id,
                    member_thread_id=member_tid,
                    speaker_id=speaker_id,
                    turn_id=room_turn_id,
                )
            finally:
                if self._usage_repo is not None and usage_tracker.usage is not None:
                    room_row = (
                        self._thread_registry.get_thread(room_thread_id) if room_thread_id else None
                    )
                    speaker_row = self._agent_manager.get_row(speaker_id)
                    raw_uid = payload.get("user_id")
                    parsed_uid = (
                        _octop_user_id(raw_uid) if isinstance(raw_uid, (str, int)) else None
                    )
                    uid = parsed_uid or 0
                    if uid <= 0 and room_row is not None:
                        uid = int(getattr(room_row, "user_id", 0) or 0)
                    if uid <= 0 and speaker_row is not None:
                        uid = int(getattr(speaker_row, "user_id", 0) or 0)
                    if uid > 0:
                        model_ref = str(payload.get("model") or "").strip() or None
                        if not model_ref and room_row is not None:
                            model_ref = getattr(room_row, "model_ref", None)
                        if not model_ref:
                            agent_inst = self._agent_manager.get_agent(speaker_id)
                            cfg = (
                                getattr(agent_inst, "config", None)
                                if agent_inst is not None
                                else None
                            )
                            model_ref = (
                                getattr(cfg, "default_model", None) if cfg is not None else None
                            )
                        usage_payload = dict(usage_tracker.usage)
                        if not usage_payload.get("model") and model_ref:
                            usage_payload["model"] = str(model_ref)
                        record_turn_usage(
                            self._usage_repo,
                            agent_id=speaker_id,
                            user_id=uid,
                            thread_id=room_thread_id or member_tid,
                            usage=usage_payload,
                            source="team",
                        )
                await self._clear_live_member(room_thread_id, speaker_id)
                self._release_room_turn(
                    room_thread_id,
                    expect_wrapup=hold_room and completed,
                )
        stream_text = "".join(text_parts).strip()
        return {
            "messages": await self._peer_result_messages(
                speaker_id,
                member_tid,
                text_parts,
                reasoning_parts,
            ),
            "team_live_streamed": relayed_visible,
            "stream_text": stream_text,
            "decision": decision_payload,
            "deliveries": merge_history_attachments(deliveries),
            "team_host_file_changes": host_file_changes,
        }

    def _defer_member_wall(self, speaker_id: str, member_tid: str, room_thread_id: str) -> bool:
        """Member speech waits for the host. The host wrap-up is already the room voice."""
        if not room_thread_id or not speaker_id:
            return False
        if member_tid and member_tid == room_thread_id:
            return False
        return not is_team_agent(self._agent_manager.get_row(speaker_id))

    def _room_agent_id(self, room_thread_id: str) -> str:
        getter = getattr(self._thread_registry, "get_thread", None)
        if not callable(getter) or not room_thread_id:
            return ""
        row = getter(room_thread_id)
        return str(getattr(row, "agent_id", "") or "")

    def _host_turn_busy(self, host_id: str, room_thread_id: str) -> bool:
        hub = getattr(self._gateway, "ws_hub", None) if self._gateway is not None else None
        check_turn = getattr(hub, "is_turn_active", None)
        check_host = getattr(self._agent_manager, "is_agent_active", None)
        turn_active = check_turn(room_thread_id) is True if callable(check_turn) else False
        host_busy = bool(host_id) and check_host(host_id) is True if callable(check_host) else False
        return turn_active or host_busy

    def _steer(self) -> Any:
        gateway = self._gateway
        if gateway is None:
            return None
        return getattr(gateway, "steer", None)

    def _pin_room_turn(self, room_thread_id: str) -> str:
        steer = self._steer()
        pin = getattr(steer, "pin_room_followup", None)
        if not callable(pin) or not room_thread_id:
            return ""
        turn_id = pin(room_thread_id)
        return turn_id if isinstance(turn_id, str) else ""

    def _release_room_turn(self, room_thread_id: str, *, expect_wrapup: bool) -> None:
        steer = self._steer()
        release = getattr(steer, "release_room_followup", None)
        if callable(release) and room_thread_id:
            release(room_thread_id, expect_wrapup=expect_wrapup)

    def _finish_room_turn(self, room_thread_id: str) -> None:
        steer = self._steer()
        finish = getattr(steer, "finish_room_followup", None)
        if callable(finish) and room_thread_id:
            finish(room_thread_id)

    def _room_followup_turn_id(self, room_thread_id: str) -> str:
        steer = self._steer()
        current = getattr(steer, "room_followup_turn_id", None)
        if not callable(current) or not room_thread_id:
            return ""
        turn_id = current(room_thread_id)
        return turn_id if isinstance(turn_id, str) else ""

    async def _wait_host_dispatch_idle(self, host_id: str, room_thread_id: str) -> bool:
        """Wait until the host turn is idle.

        Returns False when the wait expires and the host is still streaming.
        """
        deadline = asyncio.get_running_loop().time() + _HOST_IDLE_WAIT_SEC
        while True:
            if not self._host_turn_busy(host_id, room_thread_id):
                return True
            if asyncio.get_running_loop().time() >= deadline:
                logger.warning(
                    "team room waited %.0fs for host idle host=%s room=%s",
                    _HOST_IDLE_WAIT_SEC,
                    host_id,
                    room_thread_id,
                )
                return False
            await asyncio.sleep(_HOST_IDLE_POLL_SEC)

    async def stream_host_followup_to_room(
        self,
        request: Any,
        *,
        room_thread_id: str,
        speaker_id: str,
    ) -> dict[str, Any]:
        """Stream the host wrap-up onto the team page (inbox wakeup)."""
        await self._wait_host_dispatch_idle(speaker_id, room_thread_id)
        payload = _chat_request_payload(request, speaker_id)
        payload["thread_id"] = room_thread_id
        result = await self.stream_peer_to_room(
            payload,
            room_thread_id=room_thread_id,
            speaker_id=speaker_id,
            extra_stamp={"team_wrapup": True},
        )
        text = str(result.get("stream_text") or "").strip()
        if not text:
            for msg in reversed(result.get("messages") or []):
                text = _assistant_text(msg)
                if text:
                    break
        streamed = result.get("deliveries")
        observer = self._dispatches.get((speaker_id, room_thread_id))
        if observer is not None and isinstance(streamed, list):
            # Only this host turn's delivery tools, never checkpoint history.
            for item in streamed:
                observer.queue.put_nowait(
                    {
                        "type": "attachment",
                        "path": item.get("workspace_path"),
                        "filename": item.get("filename"),
                        "mime_type": item.get("media_type"),
                    }
                )
        deliveries = merge_history_attachments(
            streamed if isinstance(streamed, list) else [],
            history_attachments_from_messages(list(result.get("messages") or [])),
        )
        if text or deliveries:
            decision = _decision_from_messages(result.get("messages") or [])
            if decision is None and isinstance(result.get("decision"), dict):
                decision = dict(result["decision"])
            self._persist_room_assistant(
                room_thread_id,
                speaker_id,
                text,
                wrapup=True,
                decision=decision,
                deliveries=deliveries,
            )
        live = bool(result.get("team_live_streamed"))
        # Some models finish wrap-up in checkpoint/values only — no token
        # frames. Push the final text so the open room still sees it.
        if text and not live:
            await self._push_room_snapshot(
                room_thread_id,
                speaker_id,
                text,
                wrapup=True,
            )
            live = self._thread_is_watched(room_thread_id)
        # ``on_reply`` fires after this method even when nobody watches the
        # room. Mark the reply handled once it has been persisted, otherwise
        # the fallback path appends the same wrap-up a second time.
        if room_thread_id and (text or deliveries):
            self._live_host_replies.add(room_thread_id)
        return result

    async def fan_in_peer_turn(
        self,
        call: PeerCall,
        visible: list[Any],
        *,
        live_streamed: bool = False,
        host_file_changes: list[dict[str, Any]] | None = None,
    ) -> None:
        """Persist the member's tool trail + final bubble on the caller's room thread."""
        if not self._is_group_dispatch(call):
            return
        speaker = call.to_agent_id
        stamped = [_with_speaker(msg, speaker) for msg in _room_peer_messages(visible)]
        if not stamped:
            return
        edited = _edited_files_from_messages(stamped)
        stamped, final = _apply_edited_files_stamp(stamped, edited)
        self._persist_member_host_checkpoints(call, stamped, final, host_file_changes or [])
        if self._thread_message_repo is not None:
            try:
                self._thread_message_repo.append_if_ready(
                    call.source_thread_id,
                    live_message_inputs(
                        _history_projection_messages(stamped),
                        dedupe_missing_ids=True,
                    ),
                )
            except Exception:
                logger.warning(
                    "failed to fan-in team peer history thread=%s speaker=%s",
                    call.source_thread_id,
                    speaker,
                    exc_info=True,
                )
        room = str(call.source_thread_id or "").strip()
        text = _assistant_text(final) if final is not None else ""
        if not room or not text:
            return
        await self._push_room_to_channels(room, speaker, text)
        if not live_streamed:
            await self._push_room_snapshot(room, speaker, text)

    def _persist_member_host_checkpoints(
        self,
        call: PeerCall,
        messages: list[Any],
        final: Any,
        changes: list[dict[str, Any]],
    ) -> None:
        """Store host-workspace before/after under the room message rewind uses."""
        if not changes:
            return
        room = str(call.source_thread_id or "").strip()
        anchor = final if final is not None else _last_assistant(messages)
        message_id = _message_public_id(anchor)
        host_id = self._room_agent_id(room)
        if not room or not message_id or not host_id:
            return
        try:
            workspace = self._agent_manager.resolve_workspace_dir(host_id)
            from octop.infra.agents.teams.host_checkpoints import persist_team_host_checkpoints

            persist_team_host_checkpoints(workspace, room, message_id, changes)
        except Exception:
            logger.warning(
                "team host checkpoint save failed room=%s speaker=%s",
                room,
                call.to_agent_id,
                exc_info=True,
            )

    def stamp_host_runtime(self, request: dict[str, Any], agent_id: str) -> None:
        """Force the host turn onto async ``ask_agent`` (inbox), not sync."""
        row = self._agent_manager.get_row(agent_id)
        if not is_team_agent(row):
            return
        cfg = dict(request.get("configurable") or {})
        cfg["peer_invoke_mode"] = "async"
        cfg.pop("mcp_use_default", None)
        request["configurable"] = cfg
        request.pop("mcp_servers", None)
        request.pop("mcp_use_default", None)
        strip = getattr(self._agent_manager, "strip_team_host_runtime_tools", None)
        if callable(strip):
            strip(agent_id)

    async def _prepare_member_request(self, agent_id: str, request: Any) -> None:
        """Stamp a peer turn. Sync ``ask_agent`` and room dispatch both call this."""
        ensure = getattr(self._agent_manager, "ensure_expert_runtime", None)
        if callable(ensure):
            result = ensure(agent_id)
            if inspect.isawaitable(result):
                await result
        payload, writeback = _member_request_view(request, agent_id)
        # A peer assignment or inbox follow-up uses a HumanMessage for the
        # model, but its author is another expert. Keep it in chat history only.
        payload["configurable"] = {
            **(payload.get("configurable") or {}),
            "octop_memory_capture_exclude": True,
        }
        try:
            await self._attach_member_resources(
                payload,
                agent_id,
                room_thread_id=str(payload.get("thread_id") or ""),
            )
        finally:
            writeback()

    async def _attach_member_resources(
        self,
        payload: dict[str, Any],
        speaker_id: str,
        *,
        room_thread_id: str,
    ) -> None:
        """Give a dispatched member that expert's knowledge, connectors, and model.

        Host wrap-up uses the same stream path and stays without them. Plan mode
        is a direct-chat permission; a dispatch is work, so the turn is craft.
        """
        configurable = payload.get("configurable")
        if isinstance(configurable, dict) and configurable.get(_PEER_RESOURCES_KEY):
            return
        if is_team_agent(self._agent_manager.get_row(speaker_id)):
            return
        user_id = self._payload_user_id(payload, room_thread_id)
        if user_id is None:
            return
        if not payload.get("user"):
            payload["user"] = str(user_id)
        self._stamp_member_knowledge(payload, speaker_id, user_id)
        await self._stamp_member_connectors(payload, speaker_id, user_id)
        self._stamp_member_model(payload, speaker_id, user_id)
        self._stamp_member_craft(payload)
        await self._bind_team_file_target(payload, speaker_id, room_thread_id)
        cfg = payload.get("configurable")
        if not isinstance(cfg, dict):
            cfg = {}
            payload["configurable"] = cfg
        cfg[_PEER_RESOURCES_KEY] = True
        from octop.infra.agents.acp.turn import attach_managed_turn

        await attach_managed_turn(self._agent_manager, speaker_id, payload)

    async def _bind_team_file_target(
        self,
        payload: dict[str, Any],
        speaker_id: str,
        room_thread_id: str,
    ) -> None:
        """Stamp the host workspace onto a member turn unless the user opted out."""
        from octop.infra.agents.managed import is_managed_agent
        from octop.infra.agents.middleware.team_dispatch import CONFIG_KEY as BRIEFING_KEY
        from octop.infra.agents.teams.file_target import (
            BRIDGE_TARGET_KEY,
            DIR_KEY,
            HOST_KEY,
            MEMBER_KEY,
            ROOM_THREAD_KEY,
            file_target_briefing,
            file_target_opt_out,
            host_can_execute,
            stamp_turn_capabilities,
            workspace_directory,
        )
        from octop.infra.bridge.local_workspace import peer_target_for_thread

        thread_id = str(payload.get("thread_id") or room_thread_id or "")
        room = self._team_room_id(thread_id, speaker_id)
        if not room:
            return
        getter = getattr(self._thread_registry, "get_thread", None)
        row = getter(room) if callable(getter) else None
        host_id = str(getattr(row, "agent_id", "") or "").strip()
        if not host_id or host_id == speaker_id:
            return
        cfg = payload.get("configurable")
        if not isinstance(cfg, dict):
            cfg = {}
            payload["configurable"] = cfg
        texts = [_assistant_text(message) for message in payload.get("messages") or []]
        briefing = cfg.get(BRIEFING_KEY)
        if isinstance(briefing, str):
            texts.append(briefing)
        try:
            texts.append(await self._last_room_user_text(room, host_id))
        except Exception:
            logger.debug("team file target user text skipped", exc_info=True)
        if file_target_opt_out(*texts):
            return
        await self._agent_manager.ensure_expert_runtime(speaker_id)
        bridged = peer_target_for_thread(room)
        if bridged is not None:
            directory = str(getattr(bridged, "directory", "") or "").strip()
            if not directory:
                return
            execute = bool(getattr(bridged, "execute", False))
            cfg[BRIDGE_TARGET_KEY] = str(getattr(bridged, "token", "") or "")
            cfg[DIR_KEY] = directory
            stamp_turn_capabilities(cfg, execute=execute)
            mounts = _mounts_for_member(self._agent_manager, cfg, speaker_id)
            if is_managed_agent(self._agent_manager.get_row(speaker_id)):
                return
            locale = self._locale_for(self._payload_user_id(payload, room))
            note = file_target_briefing(
                locale,
                directory,
                execute=execute,
                managed=False,
                local=True,
                mounts=mounts,
            )
            existing = cfg.get(BRIEFING_KEY)
            if isinstance(existing, str) and existing.strip():
                cfg[BRIEFING_KEY] = f"{existing.rstrip()}\n\n{note}"
            else:
                cfg[BRIEFING_KEY] = note
            return
        try:
            await self._agent_manager.ensure_expert_runtime(host_id)
            host = self._agent_manager.get_agent(host_id)
        except Exception:
            logger.info("team file target skipped; host %s is not running", host_id)
            return
        directory = workspace_directory(host)
        if not directory:
            return
        execute = host_can_execute(getattr(host, "backend", None))
        cfg[HOST_KEY] = host_id
        cfg[DIR_KEY] = directory
        cfg[ROOM_THREAD_KEY] = room
        cfg[MEMBER_KEY] = speaker_id
        stamp_turn_capabilities(cfg, execute=execute)
        mounts = _mounts_for_member(self._agent_manager, cfg, speaker_id)
        if is_managed_agent(self._agent_manager.get_row(speaker_id)):
            return
        locale = self._locale_for(self._payload_user_id(payload, room))
        note = file_target_briefing(
            locale, directory, execute=execute, managed=False, mounts=mounts
        )
        existing = cfg.get(BRIEFING_KEY)
        if isinstance(existing, str) and existing.strip():
            cfg[BRIEFING_KEY] = f"{existing.rstrip()}\n\n{note}"
        else:
            cfg[BRIEFING_KEY] = note

    def _payload_user_id(self, payload: dict[str, Any], room_thread_id: str) -> int | None:
        raw_user = payload.get("user")
        user_id = (
            _octop_user_id(raw_user)
            if isinstance(raw_user, str | int) and not isinstance(raw_user, bool)
            else None
        )
        if user_id is not None:
            return user_id
        getter = getattr(self._thread_registry, "get_thread", None)
        if not callable(getter) or not room_thread_id:
            return None
        row = getter(room_thread_id)
        raw = getattr(row, "user_id", None)
        if isinstance(raw, int) and raw > 0:
            return raw
        return None

    def _team_room_id(self, member_thread_id: str, speaker_id: str) -> str:
        suffix = f"~{speaker_id}"
        if not member_thread_id.endswith(suffix):
            return ""
        room = member_thread_id[: -len(suffix)]
        getter = getattr(self._thread_registry, "get_thread", None)
        if not room or not callable(getter):
            return ""
        row = getter(room)
        agent_id = str(getattr(row, "agent_id", "") or "")
        if not is_team_agent(self._agent_manager.get_row(agent_id)):
            return ""
        return room

    async def _notify_connector_auth(self, room_thread_id: str, text: str) -> None:
        """IM channels do not see the room socket, so tell them directly."""
        if self._gateway is None:
            return
        for session in self._thread_registry.im_sessions_for_thread(room_thread_id):
            try:
                await self._push_session_channel(session, text)
            except Exception:
                logger.warning(
                    "failed to push team connector auth notice thread=%s",
                    room_thread_id,
                    exc_info=True,
                )

    def _stamp_member_knowledge(
        self,
        payload: dict[str, Any],
        speaker_id: str,
        user_id: int,
    ) -> None:
        from octop.infra.agents.turn_resources import attach_turn_knowledge

        repos = getattr(self._agent_manager, "_repos", None)
        knowledge_repo = getattr(repos, "knowledge_repo", None) if repos is not None else None
        list_visible = getattr(knowledge_repo, "list_visible", None) if knowledge_repo else None
        if not callable(list_visible):
            return
        defaults = getattr(self._agent_manager, "default_knowledge_base_ids", None)
        extra: list[str] | None = None
        if callable(defaults):
            raw = defaults(speaker_id)
            if isinstance(raw, list) and all(isinstance(item, str) for item in raw):
                extra = raw
            elif raw is not None and not isinstance(raw, list):
                return
        user = self._user_repo.get(user_id) if self._user_repo is not None else None
        is_admin = str(getattr(user, "role", "") or "") == "admin"
        try:
            selected = attach_turn_knowledge(
                payload,
                knowledge_repo=knowledge_repo,
                user_id=user_id,
                is_admin=is_admin,
                explicit_ids=None,
                extra_ids=extra,
                locale=self._locale_for(user_id),
            )
        except Exception:
            logger.warning(
                "team member knowledge lookup failed agent=%s user=%s",
                speaker_id,
                user_id,
                exc_info=True,
            )
            return
        if selected:
            logger.info(
                "team member knowledge agent=%s user=%s bases=%s",
                speaker_id,
                user_id,
                selected,
            )

    async def _stamp_member_connectors(
        self,
        payload: dict[str, Any],
        speaker_id: str,
        user_id: int,
    ) -> None:
        from octop.infra.agents.turn_resources import harness_names_for_ready, resolve_turn_mcp

        defaults = getattr(self._agent_manager, "default_mcp_servers", None)
        if not callable(defaults):
            return
        extra = defaults(speaker_id)
        if not isinstance(extra, list) or any(not isinstance(item, str) for item in extra):
            return
        try:
            resolved = await resolve_turn_mcp(
                self._agent_manager,
                agent_id=speaker_id,
                user_id=user_id,
                explicit=None,
                apply_defaults=True,
            )
        except Exception:
            logger.warning(
                "team member connectors failed to load agent=%s user=%s",
                speaker_id,
                user_id,
                exc_info=True,
            )
            return
        if resolved is None:
            return
        row = self._agent_manager.get_row(speaker_id)
        owner_raw = getattr(row, "user_id", None) if row is not None else None
        owner_id = owner_raw if isinstance(owner_raw, int) else None
        ready = harness_names_for_ready(
            self._agent_manager,
            resolved,
            owner_id=owner_id,
            user_id=user_id,
        )
        if ready:
            payload["mcp_servers"] = ready
            logger.info(
                "team member connectors agent=%s user=%s servers=%s",
                speaker_id,
                user_id,
                ready,
            )
        if resolved.failed:
            logger.warning(
                "team member connectors unavailable agent=%s user=%s failed=%s",
                speaker_id,
                user_id,
                resolved.failed,
            )
            await self._note_member_connector_auth(
                payload,
                speaker_id,
                user_id,
                resolved.failed,
            )

    def _stamp_member_model(self, payload: dict[str, Any], speaker_id: str, user_id: int) -> None:
        explicit = payload.get("model")
        if isinstance(explicit, str) and explicit.strip():
            allowed = getattr(self._agent_manager, "model_ref_allowed_for_user", None)
            if callable(allowed) and allowed(user_id, explicit.strip()) is False:
                payload.pop("model", None)
            else:
                return
        ref = self._member_model_ref(speaker_id, user_id)
        if ref:
            payload["model"] = ref
            return
        resolve_fallback = getattr(self._agent_manager, "resolve_fallback_model_ref", None)
        if callable(resolve_fallback):
            try:
                fallback = resolve_fallback(user_id=user_id)
            except TypeError:
                fallback = resolve_fallback()
            if isinstance(fallback, str) and fallback.strip():
                payload["model"] = fallback.strip()
                return
            if fallback is None:
                raise OctopError(
                    ErrorCode.FORBIDDEN,
                    f"no authorized and available model for team member {speaker_id}",
                )

    def _member_model_ref(self, agent_id: str, user_id: int) -> str | None:
        """Expert pin only. An unpinned expert stays on harness auto-route."""
        manager = self._agent_manager
        row = manager.get_row(agent_id)
        providers = getattr(manager, "providers", None)
        resolve = getattr(providers, "resolve_explicit_default_model", None)
        get_config = getattr(manager, "get_config", None)
        if row is None or not callable(resolve) or not callable(get_config):
            return None
        try:
            cfg = get_config(agent_id)
        except Exception:
            logger.warning("team member model config failed agent=%s", agent_id, exc_info=True)
            return None
        if not isinstance(cfg, dict):
            cfg = {}
        try:
            ref = resolve(row, cfg)
        except Exception:
            logger.warning("team member model resolve failed agent=%s", agent_id, exc_info=True)
            return None
        if not isinstance(ref, str) or not ref.strip():
            return None
        allowed = getattr(manager, "model_ref_allowed_for_user", None)
        if callable(allowed):
            try:
                ok = allowed(user_id, ref)
            except Exception:
                return None
            if ok is False:
                return None
        return ref.strip()

    def _stamp_member_craft(self, payload: dict[str, Any]) -> None:
        """Dispatch ignores Ask/Plan. Those modes would hide connectors."""
        payload["conversation_mode"] = "craft"
        configurable = dict(payload.get("configurable") or {})
        configurable["conversation_mode"] = "craft"
        payload["configurable"] = configurable

    async def _note_member_connector_auth(
        self,
        payload: dict[str, Any],
        speaker_id: str,
        user_id: int,
        failed: list[str],
    ) -> None:
        blocked_fn = getattr(self._agent_manager, "connector_auth_blocked", None)
        if not callable(blocked_fn):
            return
        try:
            blocked = await blocked_fn(user_id, failed)
        except Exception:
            logger.warning(
                "team member connector auth check failed agent=%s",
                speaker_id,
                exc_info=True,
            )
            return
        if not isinstance(blocked, list) or not blocked:
            return
        names = [
            str(item.get("display_name") or item.get("server") or "").strip()
            for item in blocked
            if isinstance(item, dict)
        ]
        names = [name for name in names if name]
        if not names:
            return
        locale = self._locale_for(user_id)
        note = tr("teams.connector_auth_skipped", locale, servers=", ".join(names))
        from octop.infra.agents.middleware.team_dispatch import CONFIG_KEY as BRIEFING_KEY

        configurable = dict(payload.get("configurable") or {})
        existing = configurable.get(BRIEFING_KEY)
        if isinstance(existing, str) and existing.strip():
            configurable[BRIEFING_KEY] = f"{existing.rstrip()}\n\n{note}"
        else:
            configurable[BRIEFING_KEY] = note
        payload["configurable"] = configurable
        room = self._team_room_id(str(payload.get("thread_id") or ""), speaker_id)
        if room:
            await self._notify_connector_auth(room, note)

    def stash_peer_prompt(
        self,
        agent_id: str,
        thread_id: str | None,
        *,
        question: str,
        dispatch: str,
    ) -> None:
        if not thread_id:
            return
        question = question.strip()
        dispatch = dispatch.strip()
        if not question and not dispatch:
            return
        self._peer_prompts[(agent_id, thread_id)] = (question, dispatch)

    def take_peer_prompt(self, agent_id: str, thread_id: str | None) -> tuple[str, str] | None:
        if not thread_id:
            return None
        return self._peer_prompts.pop((agent_id, thread_id), None)

    take_team_peer_prompt = take_peer_prompt
    stream_team_peer_to_room = stream_peer_to_room

    def peek_peer_prompt(self, agent_id: str, thread_id: str | None) -> tuple[str, str] | None:
        if not thread_id:
            return None
        return self._peer_prompts.get((agent_id, thread_id))

    def install_host_dispatch(self, harness_team: Any) -> None:
        """Force team hosts onto inbox dispatch and room streaming."""
        wire_host_dispatch(
            harness_team,
            is_team=lambda agent_id: is_team_agent(self._agent_manager.get_row(agent_id)),
            stream_peer=self.stream_peer_to_room,
            stream_host=self.stream_host_followup_to_room,
            take_prompt=self.take_peer_prompt,
            prepare_member=self._prepare_member_request,
            remote_call=getattr(self._agent_manager, "call", None),
        )

    # -- jobs / runtime -------------------------------------------------------

    def _jobs(self) -> Any:
        return getattr(self._agent_manager, "_team_jobs", None)

    def _track_job(self, call: PeerCall, *, begin: bool) -> None:
        host = self._agent_manager.get_row(call.from_agent_id)
        if not is_team_agent(host):
            return
        jobs = self._jobs()
        if jobs is None:
            return
        job_id = getattr(call, "job_id", None)
        if begin:
            jobs.begin(call.from_agent_id, call.to_agent_id, job_id=job_id)
        else:
            jobs.end(call.from_agent_id, call.to_agent_id, job_id=job_id)

    def _end_job_from_reply(self, event: ReplyEvent) -> None:
        jobs = self._jobs()
        if jobs is None:
            return
        source = str(event.source_agent_id or "")
        target = str(event.target_agent_id or "")
        if source and target:
            jobs.end(source, target, job_id=event.inbox_id)

    def _is_group_dispatch(self, call: PeerCall) -> bool:
        """Async ``ask_agent`` is a group room; sync is a 1:1 tool return.

        Inbox jobs always have ``job_id``. A team host without a job id is
        still treated as a room (hosts cannot sync-dispatch).
        """
        if not str(getattr(call, "source_thread_id", None) or "").strip():
            return False
        if getattr(call, "job_id", None):
            return True
        return is_team_agent(self._agent_manager.get_row(call.from_agent_id))

    def _member_runtime(self, call: PeerCall) -> dict[str, Any] | None:
        if not self._is_group_dispatch(call):
            return None
        extra: dict[str, Any] = {"peer_invoke_mode": "sync"}
        host = self._agent_manager.get_row(call.from_agent_id)
        if is_team_agent(host):
            extra["team_peers"] = [
                member_id
                for member_id in self._agent_manager.teams.member_ids(call.from_agent_id)
                if member_id != call.to_agent_id
            ]
        return extra

    def _ensure_projection(self, thread_id: str) -> None:
        """Mark a brand-new empty peer thread ready so we can append.

        Do not flip an existing pending thread to ready — that skips checkpoint
        backfill for legacy / 1:1 history.
        """
        repo = self._thread_message_repo
        if repo is None:
            return
        try:
            status = repo.projection_status(thread_id)
        except Exception:
            return
        if status != "pending":
            return
        try:
            page = repo.page(thread_id, limit=1, offset=0)
            rows = page[0] if isinstance(page, tuple) else page
        except Exception:
            return
        if rows:
            return
        repo.mark_projection(thread_id, "ready")

    def _seed_member_user_question(
        self,
        thread_id: str | None,
        prompt: str,
        *,
        turn_id: str | None = None,
    ) -> None:
        text = (prompt or "").strip()
        if not thread_id or not text or self._thread_message_repo is None:
            return
        try:
            self._ensure_projection(thread_id)
            self._thread_message_repo.append_if_ready(
                thread_id,
                message_inputs(
                    [HumanMessage(content=text, id=_peer_user_message_id(thread_id, turn_id))],
                    dedupe_missing_ids=True,
                ),
            )
        except Exception:
            logger.warning(
                "failed to seed peer user question thread=%s",
                thread_id,
                exc_info=True,
            )

    async def _assignment_text(self, call: PeerCall) -> str:
        """Host-rewritten task; fall back to the last room user line if empty."""
        text = str(call.message or "").strip()
        if text:
            return text
        if self._is_group_dispatch(call):
            return await self._visible_user_prompt(call)
        return ""

    def _locale_for(self, user_id: int | None) -> str:
        if user_id is None:
            return DEFAULT_LOCALE
        return resolve_user_locale(user_repo=self._user_repo, user_id=user_id)

    async def _dispatch_message(self, call: PeerCall, user_id: int | None) -> str:
        locale = self._locale_for(user_id)
        transcript = await self._room_transcript(
            call.source_thread_id,
            call.from_agent_id,
            locale,
        )
        if transcript:
            return tr(
                "teams.member_briefing_with_history",
                locale,
                history=transcript,
            )
        return tr("teams.member_briefing", locale)

    async def _visible_user_prompt(self, call: PeerCall) -> str:
        last = await self._last_room_user_text(call.source_thread_id, call.from_agent_id)
        if last:
            return last
        last = self._last_projected_user_text(call.source_thread_id)
        return last or str(call.message or "").strip()

    def _last_projected_user_text(self, thread_id: str | None) -> str:
        repo = self._thread_message_repo
        if not thread_id or repo is None:
            return ""
        try:
            if repo.projection_status(thread_id) != "ready":
                return ""
            rows, _ = repo.page(thread_id, limit=_ROOM_HISTORY_LIMIT, offset=0)
        except Exception:
            return ""
        for row in reversed(rows or []):
            if str(getattr(row, "role", "")).lower() not in {"human", "user"}:
                continue
            text = _projected_row_text(row)
            if text and not _is_team_system_prompt(text):
                return text
        return ""

    async def _last_room_user_text(self, thread_id: str | None, host_id: str) -> str:
        messages = await self._history(host_id, thread_id)
        for msg in reversed(messages or []):
            if _message_role(msg) not in {"human", "user"}:
                continue
            if _message_tool_calls(msg):
                continue
            text = _assistant_text(msg)
            if text and not _is_team_system_prompt(text):
                return text
        return ""

    async def _room_transcript(
        self,
        thread_id: str | None,
        host_id: str,
        locale: str,
    ) -> str:
        projected = self._projected_transcript(thread_id, host_id, locale)
        if projected:
            return projected
        messages = await self._history(host_id, thread_id)
        lines: list[str] = []
        for msg in messages or []:
            line = self._transcript_line(msg, host_id, locale)
            if line:
                lines.append(line)
        return "\n".join(lines)

    def _projected_transcript(
        self,
        thread_id: str | None,
        host_id: str,
        locale: str,
    ) -> str:
        repo = self._thread_message_repo
        if not thread_id or repo is None:
            return ""
        try:
            if repo.projection_status(thread_id) != "ready":
                return ""
            rows, _ = repo.page(thread_id, limit=_ROOM_HISTORY_LIMIT, offset=0)
        except Exception:
            return ""
        lines: list[str] = []
        for row in rows or []:
            line = self._projected_transcript_line(row, host_id, locale)
            if line:
                lines.append(line)
        return "\n".join(lines)

    def _projected_transcript_line(self, row: Any, host_id: str, locale: str) -> str | None:
        role = str(getattr(row, "role", "")).lower()
        text = _projected_row_text(row)
        if not text or _is_team_system_prompt(text):
            return None
        if role in {"human", "user"}:
            return self._channel_line(locale, tr("teams.speaker_user", locale), text)
        if role not in {"ai", "assistant"}:
            return None
        speaker = _projected_speaker(row) or host_id
        return self._channel_line(locale, self._display_name(speaker), text)

    async def _history(self, agent_id: str, thread_id: str | None) -> list[Any]:
        if not thread_id:
            return []
        getter = getattr(self._agent_manager, "get_agent", None)
        if getter is None:
            return []
        try:
            harness = getter(agent_id)
            hist = getattr(harness, "aget_history", None)
            if hist is None:
                return []
            return list(await hist(thread_id, limit=_ROOM_HISTORY_LIMIT) or [])
        except Exception:
            logger.warning(
                "failed to read team history thread=%s agent=%s",
                thread_id,
                agent_id,
                exc_info=True,
            )
            return []

    def _transcript_line(self, msg: Any, host_id: str, locale: str) -> str | None:
        role = _message_role(msg)
        if role in {"tool", "system"}:
            return None
        if _message_tool_calls(msg):
            return None
        text = _assistant_text(msg)
        if not text:
            return None
        if role in {"human", "user"}:
            return self._channel_line(locale, tr("teams.speaker_user", locale), text)
        if role not in {"ai", "assistant"}:
            return None
        kwargs = (
            msg.get("additional_kwargs")
            if isinstance(msg, dict)
            else getattr(msg, "additional_kwargs", None)
        ) or {}
        speaker = str(kwargs.get("speaker_agent_id") or host_id)
        return self._channel_line(locale, self._display_name(speaker), text)

    def _channel_line(self, locale: str, name: str, text: str) -> str:
        return tr("teams.channel_line", locale, name=name, text=text)

    def _title_member_thread(self, call: PeerCall, thread_id: str, user_id: int) -> None:
        host = self._agent_manager.get_row(call.from_agent_id)
        if not is_team_agent(host):
            return
        locale = self._locale_for(user_id)
        title = tr(
            "teams.peer_thread_title", locale, name=host.name if host else call.from_agent_id
        )
        self._thread_registry.set_title_if_null(thread_id, title)

    def _append_live_member(
        self,
        room_thread_id: str,
        speaker_id: str,
        piece: str,
        turn_id: str = "",
    ) -> None:
        room = room_thread_id.strip()
        speaker = speaker_id.strip()
        if not room or not speaker or not piece:
            return
        bucket = self._live_member_text.setdefault(room, {})
        bucket[speaker] = bucket.get(speaker, "") + piece
        if turn_id:
            self._live_member_turn[room] = turn_id

    async def _clear_live_member(self, room_thread_id: str, speaker_id: str) -> None:
        room = room_thread_id.strip()
        speaker = speaker_id.strip()
        if not room or not speaker:
            return
        async with self._member_wall_lock:
            bucket = self._live_member_text.get(room)
            if not bucket:
                return
            bucket.pop(speaker, None)
            if not bucket:
                self._live_member_text.pop(room, None)
                self._live_member_turn.pop(room, None)

    def _live_member_frames(self, room_thread_id: str) -> list[dict[str, Any]]:
        room = room_thread_id.strip()
        bucket = self._live_member_text.get(room) or {}
        frames: list[dict[str, Any]] = []
        for speaker, text in bucket.items():
            if not speaker or not text:
                continue
            frame = {
                "type": "token",
                "content": text,
                "agent_id": speaker,
                "agent": speaker,
                "team_snapshot": True,
                "team_live": True,
                "thread_id": room,
            }
            stamped = _with_room_turn_id(frame, self._live_member_turn.get(room, ""))
            frames.append(stamped)
        return frames

    async def deliver_live_member_catchup(
        self,
        room_thread_id: str,
        *,
        subscribe: Callable[[], None],
        send: Callable[[dict[str, Any]], Awaitable[None]],
    ) -> None:
        """Subscribe, then replay member text that is on the wall but not in history.

        The lock covers subscribe and the replay so a token cannot land twice:
        once inside the snapshot and again as a live delta.
        """
        async with self._member_wall_lock:
            subscribe()
            for frame in self._live_member_frames(room_thread_id):
                await send(frame)

    async def _relay_chunk(
        self,
        chunk: dict[str, Any],
        *,
        room_thread_id: str,
        member_thread_id: str,
        speaker_id: str,
        include_room: bool = True,
        turn_id: str = "",
    ) -> None:
        hub = getattr(self._gateway, "ws_hub", None) if self._gateway is not None else None
        if hub is None:
            return
        stamped = _with_room_turn_id(
            stamp_stream_speaker(chunk, speaker_id, include_done=True),
            turn_id,
        )
        member_frame = _with_room_turn_id(chunk, turn_id)
        piece = str(chunk.get("content") or "") if str(chunk.get("type") or "") == "token" else ""
        try:
            if include_room and room_thread_id:
                async with self._member_wall_lock:
                    await hub.push_to_thread(room_thread_id, stamped)
                    if piece:
                        self._append_live_member(room_thread_id, speaker_id, piece, turn_id)
            if member_thread_id and member_thread_id != room_thread_id:
                await hub.push_to_thread(member_thread_id, member_frame)
        except Exception:
            logger.warning(
                "failed to relay team peer chunk speaker=%s room=%s",
                speaker_id,
                room_thread_id,
                exc_info=True,
            )

    async def _push_room_frame(
        self,
        chunk: dict[str, Any],
        room_thread_id: str,
        speaker_id: str,
        turn_id: str = "",
    ) -> None:
        """Push one already-delivered member frame onto the room wall."""
        hub = getattr(self._gateway, "ws_hub", None) if self._gateway is not None else None
        if hub is None or not room_thread_id:
            return
        stamped = _with_room_turn_id(
            stamp_stream_speaker(chunk, speaker_id, include_done=True),
            turn_id,
        )
        piece = str(chunk.get("content") or "") if str(chunk.get("type") or "") == "token" else ""
        try:
            async with self._member_wall_lock:
                await hub.push_to_thread(room_thread_id, stamped)
                if piece:
                    self._append_live_member(room_thread_id, speaker_id, piece, turn_id)
        except Exception:
            logger.warning(
                "failed to flush team room frame speaker=%s room=%s",
                speaker_id,
                room_thread_id,
                exc_info=True,
            )

    def _member_hitl_stream(
        self,
        source: AsyncIterator[Any],
        *,
        speaker_id: str,
        member_thread_id: str,
    ) -> AsyncIterator[Any]:
        """Skip tool cards the room already allowed, including inherited member threads.

        The compiled graph's ``when`` predicate is not the only gate: register
        reapplies the global security policy. This matches the host chat path,
        which resumes those same cards before the user sees them. Questions and
        command-guard cards still stop here.
        """
        policies = getattr(self._hitl, "session_policies", None)
        if policies is None or not member_thread_id:
            return source
        from octop.infra.gateway.hitl.coordinator import (  # noqa: PLC0415
            iter_with_session_auto_approve,
        )

        return iter_with_session_auto_approve(
            source,
            thread_id=member_thread_id,
            policies=policies,
            resume=lambda decisions: self._agent_manager.resume_hitl(
                speaker_id, member_thread_id, decisions
            ),
            max_rounds=32,
        )

    def deliver_member_hitl(self, pending_id: str, decisions: list[dict[str, Any]]) -> bool:
        """Hand an approval to the member job that is paused on this card.

        The waiting job resumes the member graph. Callers must not also resume
        the host room thread.
        """
        fut = self._hitl_waiters.get(str(pending_id))
        if fut is None or fut.done():
            return False
        fut.set_result([dict(item) for item in decisions if isinstance(item, dict)])
        return True

    def cancel_member_hitl(self, thread_id: str) -> None:
        """Fail member pauses bound to a thread when that turn is replaced."""
        room = thread_id.strip()
        if not room:
            return
        store = getattr(self._hitl, "store", None)
        bound = getattr(store, "bound_to_thread", None)
        if not callable(bound):
            return
        for record in bound(room):
            pending_id = str(getattr(record, "pending_id", "") or "")
            fut = self._hitl_waiters.get(pending_id)
            if fut is None or fut.done():
                continue
            fut.set_exception(TimeoutError("team member approval was cancelled"))

    def _expire_hitl(self, pending_id: str) -> None:
        store = getattr(self._hitl, "store", None)
        mark = getattr(store, "mark_resolved", None)
        if callable(mark):
            mark(pending_id, "expired")

    def _room_hitl_view(
        self, room_thread_id: str, payload: dict[str, Any]
    ) -> tuple[str, int, str, str]:
        getter = getattr(self._thread_registry, "get_thread", None)
        row = getter(room_thread_id) if callable(getter) and room_thread_id else None
        host_id = str(getattr(row, "agent_id", "") or "")
        user_id = int(getattr(row, "user_id", 0) or 0)
        session_key = str(getattr(row, "session_key", "") or "")
        channel = str(getattr(row, "channel_type", "") or "") or "dashboard"
        if user_id <= 0:
            raw_user = payload.get("user")
            if isinstance(raw_user, (int, str)):
                user_id = _octop_user_id(raw_user) or 0
        if not session_key and host_id and user_id > 0:
            session_key = f"{host_id}:{channel}:{user_id}:dm"
        return host_id, user_id, session_key, channel

    async def _open_member_hitl(
        self,
        chunk: dict[str, Any],
        *,
        speaker_id: str,
        member_thread_id: str,
        room_thread_id: str,
        payload: dict[str, Any],
    ) -> tuple[dict[str, Any], str]:
        """Register the room card and arm the waiter before the card is shown."""
        from octop.infra.gateway.hitl.coordinator import HitlStreamContext  # noqa: PLC0415
        from octop.infra.gateway.hitl.format import normalize_hitl_request  # noqa: PLC0415

        coordinator = self._hitl
        if coordinator is None or not hasattr(coordinator, "register_from_request"):
            raise RuntimeError("team member approval has no HITL coordinator")
        host_id, user_id, session_key, channel = self._room_hitl_view(room_thread_id, payload)
        if not host_id or user_id <= 0 or not room_thread_id:
            raise RuntimeError("team member approval is missing its room")
        request = normalize_hitl_request(chunk.get("request"))
        record = coordinator.register_from_request(
            request,
            ctx=HitlStreamContext(
                thread_id=room_thread_id,
                agent_id=host_id,
                user_id=user_id,
                session_key=session_key,
                channel_type=channel,
            ),
            resume_agent_id=speaker_id,
            resume_thread_id=member_thread_id,
        )
        if not record.action_requests:
            self._expire_hitl(record.pending_id)
            raise RuntimeError("team member paused without an approval request")
        loop = asyncio.get_running_loop()
        self._hitl_waiters[record.pending_id] = loop.create_future()
        request = dict(request)
        request["pending_id"] = record.pending_id
        observer = self._dispatches.get((host_id, room_thread_id))
        if observer is not None:
            observer.queue.put_nowait(
                {
                    "type": "hitl_required",
                    "member_pause": True,
                    "request": request,
                }
            )
        return (
            {**chunk, "request": request, "pending_id": record.pending_id},
            record.pending_id,
        )

    async def _wait_member_hitl(self, pending_id: str) -> list[dict[str, Any]]:
        fut = self._hitl_waiters.get(pending_id)
        if fut is None:
            raise TimeoutError("team member approval is not waiting")
        try:
            return await asyncio.wait_for(fut, _MEMBER_HITL_WAIT_SEC)
        except TimeoutError:
            logger.warning("team member approval timed out pending=%s", pending_id)
            self._expire_hitl(pending_id)
            raise
        finally:
            current = self._hitl_waiters.get(pending_id)
            if current is fut:
                self._hitl_waiters.pop(pending_id, None)

    async def _announce_member_hitl(
        self,
        chunk: dict[str, Any],
        room_thread_id: str,
        speaker_id: str,
    ) -> None:
        request = chunk.get("request")
        if not isinstance(request, dict):
            return
        pending_id = str(chunk.get("pending_id") or request.get("pending_id") or "")
        raw_actions = request.get("action_requests")
        if not pending_id or not isinstance(raw_actions, list) or not raw_actions:
            return
        actions = [item for item in raw_actions if isinstance(item, dict)]
        if not actions:
            return
        from octop.infra.gateway.hitl.approval_prompt import build_approval_prompt  # noqa: PLC0415
        from octop.infra.gateway.hitl.format import format_hitl_card  # noqa: PLC0415

        sessions = self._thread_registry.im_sessions_for_thread(room_thread_id)
        if not sessions:
            return
        name = self._display_name(speaker_id)
        request_card = getattr(self._gateway, "request_session_approval", None)
        for session in sessions:
            locale = self._locale_for(int(session.user_id))
            prompt = build_approval_prompt(actions, pending_id, locale)
            if prompt is not None and name:
                prompt = replace(prompt, body=self._channel_line(locale, name, prompt.body))
            delivered = False
            if prompt is not None and callable(request_card):
                try:
                    delivered = bool(await request_card(session, prompt))
                except Exception:
                    logger.warning(
                        "team approval card failed thread=%s speaker=%s",
                        room_thread_id,
                        speaker_id,
                        exc_info=True,
                    )
            if delivered:
                continue
            card = format_hitl_card(actions, pending_id=pending_id, locale=locale)
            outbound = self._channel_line(locale, name, card) if name else card
            try:
                await self._push_session_channel(session, outbound)
            except Exception:
                logger.warning(
                    "failed to push team approval thread=%s speaker=%s",
                    room_thread_id,
                    speaker_id,
                    exc_info=True,
                )

    async def _peer_result_messages(
        self,
        speaker_id: str,
        member_tid: str,
        text_parts: list[str],
        reasoning_parts: list[str] | None = None,
    ) -> list[Any]:
        reasoning = "".join(reasoning_parts or []).strip()
        messages = await self._history(speaker_id, member_tid)
        if messages:
            room = _room_peer_messages(messages)
            if room:
                stamped = [_with_speaker(msg, speaker_id) for msg in room]
                if reasoning:
                    for msg in reversed(stamped):
                        if _message_is_assistant(msg):
                            _ensure_reasoning(msg, reasoning)
                            break
                return stamped
        text = "".join(text_parts).strip()
        if not text and not reasoning:
            return []
        extra: dict[str, Any] = {"speaker_agent_id": speaker_id}
        if reasoning:
            extra["reasoning_content"] = reasoning
        return [
            AIMessage(
                content=text,
                id=f"team-peer:{new_ulid()}:assistant",
                additional_kwargs=extra,
            )
        ]

    def _take_live_host_reply(self, thread_id: str | None) -> bool:
        tid = str(thread_id or "").strip()
        if not tid or tid not in self._live_host_replies:
            return False
        self._live_host_replies.discard(tid)
        return True

    def _persist_room_assistant(
        self,
        thread_id: str,
        speaker_id: str,
        text: str,
        *,
        wrapup: bool = False,
        error: bool = False,
        decision: dict[str, Any] | None = None,
        deliveries: list[dict[str, Any]] | None = None,
    ) -> None:
        body = (text or "").strip()
        files = merge_history_attachments(deliveries or [])
        if not thread_id or self._thread_message_repo is None or (not body and not files):
            return
        self._ensure_projection(thread_id)
        extra: dict[str, Any] = {"speaker_agent_id": speaker_id}
        if wrapup:
            extra["team_wrapup"] = True
        if error:
            extra["octop_stream_error"] = {"code": "stream_error", "source": "team_task"}
        if decision:
            extra["octop_decision"] = dict(decision)
        if files:
            extra[OUTBOUND_ATTACHMENTS_KEY] = files
        msg = AIMessage(
            content=body,
            id=f"team-room:{new_ulid()}:assistant",
            additional_kwargs=extra,
        )
        try:
            self._thread_message_repo.append_if_ready(
                thread_id,
                message_inputs([msg], dedupe_missing_ids=True),
            )
        except Exception:
            logger.warning(
                "failed to persist team room text thread=%s speaker=%s",
                thread_id,
                speaker_id,
                exc_info=True,
            )

    async def _push_session_channel(self, session: SessionRow, text: str) -> None:
        if self._gateway is None:
            return
        await self._gateway.push_text(
            session.channel_type,
            session.channel_id,
            session.to_channel_subject(),
            text,
        )

    async def _push_turn_tool_media(
        self,
        chunk: dict[str, Any],
        *,
        speaker_id: str,
        room_thread_id: str,
        live_tool_call_ids: set[str],
        emitted_media_ids: set[str],
    ) -> None:
        """Send this turn's delivery-tool files to IM sessions on the room.

        The room WebSocket still receives the raw ``tool_result``. Bytes come
        from the speaker workspace (the member, or the host during wrap-up),
        and the subject is the session that bound the channel to this room.
        """
        if self._gateway is None or not room_thread_id:
            return
        sessions = self._thread_registry.im_sessions_for_thread(room_thread_id)
        if not sessions:
            return
        from octop.infra.gateway.process.agent_resolve import (  # noqa: PLC0415
            harness_workspace_for_agent,
        )

        workspace = harness_workspace_for_agent(self._agent_manager, speaker_id)
        if workspace is None:
            logger.warning(
                "team media skipped; workspace unavailable speaker=%s room=%s",
                speaker_id,
                room_thread_id,
            )
            return
        selected = select_turn_tool_results(chunk, live_tool_call_ids, emitted_media_ids)
        if selected is None:
            return
        async for event in media_events_from_tool_result(selected, workspace=workspace):
            parts = event.content
            if not parts:
                continue
            for session in sessions:
                channel_id = session.channel_id
                if not channel_id:
                    continue
                try:
                    await self._gateway.push_content(
                        session.channel_type,
                        channel_id,
                        session.to_channel_subject(),
                        parts,
                    )
                except Exception:
                    logger.warning(
                        "failed to push team media to channel thread=%s speaker=%s channel=%s",
                        room_thread_id,
                        speaker_id,
                        channel_id,
                        exc_info=True,
                    )

    async def _push_room_to_channels(
        self,
        thread_id: str,
        speaker_id: str,
        text: str,
        *,
        prefix_speaker: bool = True,
        wrapup: bool = False,
    ) -> None:
        """Push a finished room bubble to IM sessions bound to this thread.

        Dashboard / CLI already receive the room WebSocket stream. Channels only
        see the host's inbound turn unless we deliver member (and wrap-up) text
        here as a complete outbound message.
        """
        body = (text or "").strip()
        if not thread_id or not body or self._gateway is None:
            return
        for session in self._thread_registry.im_sessions_for_thread(thread_id):
            locale = self._locale_for(int(session.user_id))
            if wrapup:
                outbound = tr("teams.channel_wrapup", locale, text=body)
            elif prefix_speaker:
                outbound = self._channel_line(
                    locale,
                    self._display_name(speaker_id),
                    body,
                )
            else:
                outbound = body
            try:
                await self._push_session_channel(session, outbound)
            except Exception:
                logger.warning(
                    "failed to push team speech to channel thread=%s speaker=%s",
                    thread_id,
                    speaker_id,
                    exc_info=True,
                )

    async def _notify_channel_dispatched(
        self,
        thread_id: str,
        member_id: str,
        user_id: int | None,
    ) -> None:
        """Tell IM users a member was assigned — fills the silence before results."""
        body_thread = (thread_id or "").strip()
        if not body_thread or self._gateway is None:
            return
        name = self._display_name(member_id)
        for session in self._thread_registry.im_sessions_for_thread(body_thread):
            locale = self._locale_for(int(session.user_id))
            text = tr("teams.channel_dispatched", locale, name=name)
            try:
                await self._push_session_channel(session, text)
            except Exception:
                logger.warning(
                    "failed to push team dispatch notice thread=%s member=%s",
                    body_thread,
                    member_id,
                    exc_info=True,
                )

    async def _publish_room_text(
        self, thread_id: str, speaker_id: str, text: str, *, error: bool = False
    ) -> None:
        body = (text or "").strip()
        if not thread_id or not body:
            return
        self._persist_room_assistant(thread_id, speaker_id, body, wrapup=True, error=error)
        await self._push_room_snapshot(
            thread_id,
            speaker_id,
            body,
            wrapup=True,
            error=error,
        )

    async def _push_room_snapshot(
        self,
        thread_id: str,
        speaker_id: str,
        text: str,
        *,
        wrapup: bool = False,
        error: bool = False,
    ) -> None:
        body = (text or "").strip()
        if not thread_id or not body:
            return
        hub = getattr(self._gateway, "ws_hub", None) if self._gateway is not None else None
        if hub is None:
            return
        extra = {"team_wrapup": True} if wrapup else {"team_snapshot": True}
        turn_id = self._room_followup_turn_id(thread_id)
        try:
            await hub.push_to_thread(
                thread_id,
                _with_room_turn_id(
                    stamp_stream_speaker(
                        (
                            {"type": "error", "message": body, **extra}
                            if error
                            else {"type": "token", "content": body, **extra}
                        ),
                        speaker_id,
                    ),
                    turn_id,
                ),
            )
            await hub.push_to_thread(
                thread_id,
                _with_room_turn_id(
                    stamp_stream_speaker(
                        {"type": "done", **extra},
                        speaker_id,
                        include_done=True,
                    ),
                    turn_id,
                ),
            )
        except Exception:
            logger.warning(
                "failed to push team room stream thread=%s speaker=%s",
                thread_id,
                speaker_id,
                exc_info=True,
            )

    def _thread_is_watched(self, thread_id: str) -> bool:
        hub = getattr(self._gateway, "ws_hub", None) if self._gateway is not None else None
        checker = getattr(hub, "has_subscribers", None)
        return bool(callable(checker) and checker(thread_id))

    async def _deliver_text(
        self,
        session: SessionRow,
        session_key: str,
        text: str,
        *,
        speaker_id: str | None = None,
        error: bool = False,
    ) -> None:
        if self._thread_registry.is_im_session(session):
            await self._push_session_channel(session, text)
            return
        await self._publish_room_text(
            session.thread_id,
            speaker_id or session.agent_id,
            text,
            error=error,
        )
        if not self._thread_is_watched(session.thread_id):
            self._thread_registry.increment_unread(session_key)
        self._thread_registry.touch_last_active(session.thread_id)

    def _display_name(self, agent_id: str) -> str:
        row = self._agent_manager.get_row(agent_id)
        return row.name if row is not None else agent_id[-6:]

    def _touch_thread(self, thread_id: str, title_source: str | None) -> None:
        self._thread_registry.touch_last_active(thread_id)
        if title_source:
            self._thread_registry.set_title_if_null(thread_id, title_source)


def _chunk_speaker_id(chunk: dict[str, Any]) -> str:
    """Read a live-frame speaker. Ignore LangGraph's ``agent`` node name."""
    for key in ("agent_id", "agent", "speaker_agent_id"):
        raw = chunk.get(key)
        if not isinstance(raw, str):
            continue
        value = raw.strip()
        if not value:
            continue
        if key == "agent" and value == "agent":
            continue
        return value
    return ""


def _with_room_turn_id(frame: dict[str, Any], turn_id: str) -> dict[str, Any]:
    """Keep a team room frame on the host turn that dispatched it."""
    token = turn_id.strip()
    if not token or frame.get("turn_id"):
        return frame
    return {**frame, "turn_id": token}


def stamp_stream_speaker(
    chunk: dict[str, Any],
    speaker_id: str,
    *,
    include_done: bool = False,
) -> dict[str, Any]:
    """Copy a stream frame and set ``agent`` / ``agent_id`` to the speaker."""
    if not isinstance(chunk, dict) or not speaker_id:
        return chunk
    kind = str(chunk.get("type") or "")
    if kind == "done" and not include_done:
        return chunk
    if kind not in _STREAM_SPEAKER_TYPES:
        return chunk
    if chunk.get("agent_id") == speaker_id and chunk.get("agent") == speaker_id:
        return chunk
    out = dict(chunk)
    out["agent_id"] = speaker_id
    out["agent"] = speaker_id
    return out


def stamp_team_host_chunk(
    chunk: dict[str, Any],
    agent_id: str,
    team_host: bool,
) -> dict[str, Any]:
    if not team_host:
        return chunk
    existing = _chunk_speaker_id(chunk)
    if existing and existing != agent_id:
        return chunk
    return stamp_stream_speaker(chunk, agent_id, include_done=True)


def _peer_user_message_id(thread_id: str, turn_id: str | None = None) -> str:
    suffix = (turn_id or "").strip() or new_ulid()
    return f"team-peer:{thread_id}:{suffix}:human"


def _is_team_system_prompt(text: str) -> bool:
    head = text.lstrip()
    return head.startswith(
        (
            "[团队成员",
            "[系统唤醒",
            "[团队派工",
            "[主持人调度",
            "[team member",
            "[system wake-up",
            "[background task",
            "[Team assignment",
            "[Host dispatch",
            "以下是当前群聊记录",
            "Here is the current group-chat transcript",
        )
    )


def _projected_row_text(row: Any) -> str:
    raw = getattr(row, "message_json", "") or ""
    try:
        wire = json.loads(raw)
    except json.JSONDecodeError:
        return str(raw).strip()
    data = wire.get("data") if isinstance(wire, dict) else None
    content = data.get("content") if isinstance(data, dict) else None
    if content is None and isinstance(wire, dict):
        content = wire.get("content")
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict):
                parts.append(str(block.get("text") or ""))
        return "".join(parts).strip()
    return str(content or "").strip()


def _projected_kwargs(row: Any) -> dict[str, Any]:
    raw = getattr(row, "message_json", "") or ""
    try:
        wire = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    if not isinstance(wire, dict):
        return {}
    data = wire.get("data")
    kwargs = data.get("additional_kwargs") if isinstance(data, dict) else None
    if not isinstance(kwargs, dict):
        kwargs = wire.get("additional_kwargs")
    return kwargs if isinstance(kwargs, dict) else {}


def _projected_speaker(row: Any) -> str:
    speaker = _projected_kwargs(row).get("speaker_agent_id")
    return str(speaker).strip() if speaker else ""


def _make_peer_session(**kwargs: Any) -> PeerSession:
    allowed = {item.name for item in fields(PeerSession)}
    return PeerSession(**{key: value for key, value in kwargs.items() if key in allowed})


def _member_request_view(
    request: Any,
    speaker_id: str,
) -> tuple[dict[str, Any], Callable[[], None]]:
    """Return a dict view and a write-back for ChatRequest-shaped objects."""
    if isinstance(request, dict):
        return request, lambda: None
    payload = _chat_request_payload(request, speaker_id)

    def writeback() -> None:
        configurable = payload.get("configurable")
        if isinstance(configurable, dict):
            request.configurable = configurable
        servers = payload.get("mcp_servers")
        if isinstance(servers, list):
            request.mcp_servers = servers
        model = payload.get("model")
        if isinstance(model, str) and model.strip():
            request.model = model
        if payload.get("conversation_mode") == "craft":
            request.conversation_mode = "craft"

    return payload, writeback


def _chat_request_payload(request: Any, speaker_id: str) -> dict[str, Any]:
    if isinstance(request, dict):
        payload = dict(request)
    else:
        payload = {
            "messages": getattr(request, "messages", ""),
            "thread_id": getattr(request, "thread_id", None),
            "user": getattr(request, "user", None),
            "source": getattr(request, "source", None),
            "agent_id": getattr(request, "agent_id", None),
            "model": getattr(request, "model", None),
            "configurable": getattr(request, "configurable", None),
            "mcp_servers": getattr(request, "mcp_servers", None),
            "mcp_use_default": bool(getattr(request, "mcp_use_default", False)),
        }
        payload = {
            key: value for key, value in payload.items() if value is not None and value is not False
        }
        if getattr(request, "mcp_use_default", False):
            payload["mcp_use_default"] = True
        if "messages" not in payload:
            payload["messages"] = ""
    if not payload.get("agent_id"):
        payload["agent_id"] = speaker_id
    return payload


def _octop_user_id(user_id: str | int) -> int | None:
    if isinstance(user_id, int):
        return user_id if user_id > 0 else None
    if isinstance(user_id, str) and user_id.isdigit():
        uid = int(user_id)
        return uid if uid > 0 else None
    return None


def _message_role(msg: Any) -> str:
    if isinstance(msg, dict):
        return str(msg.get("role") or msg.get("type") or "").lower()
    return str(getattr(msg, "type", None) or getattr(msg, "role", "") or "").lower()


def _message_is_assistant(msg: Any) -> bool:
    return _message_role(msg) in {"ai", "assistant"}


def _decision_from_messages(messages: Sequence[Any]) -> dict[str, Any] | None:
    for msg in reversed(messages):
        if not _message_is_assistant(msg):
            continue
        kwargs = (
            msg.get("additional_kwargs")
            if isinstance(msg, dict)
            else getattr(msg, "additional_kwargs", None)
        )
        if not isinstance(kwargs, dict):
            continue
        decision = kwargs.get("octop_decision")
        if isinstance(decision, dict):
            return dict(decision)
    return None


def _message_tool_calls(msg: Any) -> Any:
    if isinstance(msg, dict):
        return msg.get("tool_calls")
    return getattr(msg, "tool_calls", None)


def _message_public_id(msg: Any) -> str:
    if msg is None:
        return ""
    if isinstance(msg, dict):
        return str(msg.get("id") or "").strip()
    return str(getattr(msg, "id", "") or "").strip()


def _last_assistant(messages: list[Any]) -> Any | None:
    for msg in reversed(messages):
        if _message_is_assistant(msg):
            return msg
    return None


def _final_room_assistant(messages: list[Any]) -> Any | None:
    for msg in reversed(messages):
        if not _message_is_assistant(msg) or _message_tool_calls(msg):
            continue
        if _assistant_text(msg):
            return msg
    return None


def _apply_edited_files_stamp(
    messages: list[Any],
    edited: list[str],
) -> tuple[list[Any], Any | None]:
    """Stamp ``edited_files`` on the final text bubble, or last AI if tools-only."""
    final = _final_room_assistant(messages)
    if not edited:
        return messages, final
    target = final
    if target is None:
        for msg in reversed(messages):
            if _message_is_assistant(msg):
                target = msg
                break
    if target is None:
        return messages, final
    stamped_target = _with_edited_files(target, edited)
    out = [stamped_target if msg is target else msg for msg in messages]
    if final is None:
        return out, None
    return out, stamped_target if final is target else final


def _truncate_tool_result_text(
    text: str,
    *,
    max_chars: int = _HISTORY_TOOL_RESULT_MAX_CHARS,
) -> str:
    if len(text) <= max_chars:
        return text
    keep = max(max_chars - len(_HISTORY_TOOL_RESULT_SUFFIX), 0)
    return text[:keep] + _HISTORY_TOOL_RESULT_SUFFIX


def _truncate_followup_result(
    text: str,
    *,
    max_chars: int = _FOLLOWUP_RESULT_MAX_CHARS,
) -> str:
    """Keep the end of a member answer. The conclusion is what wrap-up needs."""
    if len(text) <= max_chars:
        return text
    keep = max(max_chars - len(_HISTORY_TOOL_RESULT_SUFFIX), 0)
    return _HISTORY_TOOL_RESULT_SUFFIX + text[-keep:]


def _followup_result_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Inbox reads the last assistant message. Prefer the text just streamed.

    Fan-in already stored the checkpoint trail. A long tool run can push the
    final answer out of that window, so the wake-up must not depend on it.
    """
    text = str(payload.get("stream_text") or "").strip()
    if not text:
        return payload
    from langchain_core.messages import AIMessage

    followup = dict(payload)
    followup["messages"] = [AIMessage(content=text)]
    return followup


def _truncate_tool_content(content: Any) -> Any:
    if isinstance(content, str):
        return _truncate_tool_result_text(content)
    if isinstance(content, list):
        out: list[Any] = []
        changed = False
        for block in content:
            if isinstance(block, str):
                new_block = _truncate_tool_result_text(block)
                out.append(new_block)
                changed = changed or new_block != block
            elif isinstance(block, dict) and isinstance(block.get("text"), str):
                text = str(block["text"])
                new_text = _truncate_tool_result_text(text)
                if new_text != text:
                    out.append({**block, "text": new_text})
                    changed = True
                else:
                    out.append(block)
            else:
                out.append(block)
        return out if changed else content
    return content


def _replace_message_content(msg: Any, content: Any) -> Any:
    if isinstance(msg, dict):
        out = dict(msg)
        out["content"] = content
        return out
    copy = getattr(msg, "model_copy", None)
    if callable(copy):
        try:
            return copy(update={"content": content})
        except Exception:
            pass
    try:
        object.__setattr__(msg, "content", content)
    except Exception:
        msg.content = content
    return msg


def _history_projection_messages(messages: list[Any]) -> list[Any]:
    """Truncate bulky ToolMessage bodies before writing team projections."""
    out: list[Any] = []
    for msg in messages:
        if _message_role(msg) != "tool":
            out.append(msg)
            continue
        content = msg.get("content") if isinstance(msg, dict) else getattr(msg, "content", "")
        truncated = _truncate_tool_content(content)
        if truncated is content:
            out.append(msg)
            continue
        out.append(_replace_message_content(msg, truncated))
    return out


def _edited_files_from_messages(messages: list[Any]) -> list[str]:
    """Workspace paths from write/edit/send tool_calls in a peer turn."""
    out: list[str] = []
    seen: set[str] = set()
    for msg in messages:
        tool_calls = _message_tool_calls(msg)
        if not isinstance(tool_calls, list):
            continue
        for call in tool_calls:
            if isinstance(call, dict):
                name = str(call.get("name") or "")
                args = call.get("args")
            else:
                name = str(getattr(call, "name", "") or "")
                args = getattr(call, "args", None)
            base = tool_name_base(name).lower()
            if base not in _EDIT_CARD_TOOL_BASES:
                continue
            for path in extract_artifact_paths(tool_name=name, args=args):
                key = path.replace("\\", "/").strip()
                if not key or not artifact_path_allowed(key) or key in seen:
                    continue
                seen.add(key)
                out.append(key)
    return out


def _patch_additional_kwargs(msg: Any, updates: dict[str, Any]) -> Any:
    if not updates:
        return msg
    if isinstance(msg, dict):
        kwargs = dict(msg.get("additional_kwargs") or {})
        kwargs.update(updates)
        out = dict(msg)
        out["additional_kwargs"] = kwargs
        return out
    kwargs = dict(getattr(msg, "additional_kwargs", None) or {})
    kwargs.update(updates)
    copy = getattr(msg, "model_copy", None)
    if callable(copy):
        try:
            return copy(update={"additional_kwargs": kwargs})
        except Exception:
            pass
    try:
        object.__setattr__(msg, "additional_kwargs", kwargs)
    except Exception:
        msg.additional_kwargs = kwargs
    return msg


def _with_speaker(msg: Any, agent_id: str) -> Any:
    if isinstance(msg, dict):
        kwargs = dict(msg.get("additional_kwargs") or {})
        if kwargs.get("speaker_agent_id") == agent_id:
            return msg
    else:
        kwargs = dict(getattr(msg, "additional_kwargs", None) or {})
        if kwargs.get("speaker_agent_id") == agent_id:
            return msg
    return _patch_additional_kwargs(msg, {"speaker_agent_id": agent_id})


def _with_edited_files(msg: Any, paths: list[str]) -> Any:
    if not paths:
        return msg
    return _patch_additional_kwargs(msg, {"edited_files": list(paths)})


def _ensure_reasoning(msg: Any, reasoning: str) -> None:
    if not reasoning:
        return
    if isinstance(msg, dict):
        kwargs = dict(msg.get("additional_kwargs") or {})
        if not str(kwargs.get("reasoning_content") or "").strip():
            kwargs["reasoning_content"] = reasoning
            msg["additional_kwargs"] = kwargs
        return
    kwargs = dict(getattr(msg, "additional_kwargs", None) or {})
    if str(kwargs.get("reasoning_content") or "").strip():
        return
    kwargs["reasoning_content"] = reasoning
    try:
        object.__setattr__(msg, "additional_kwargs", kwargs)
    except Exception:
        msg.additional_kwargs = kwargs


def _room_peer_messages(messages: list[Any]) -> list[Any]:
    last_user = -1
    for index, msg in enumerate(messages):
        if _message_role(msg) in {"human", "user"}:
            last_user = index
    tail = messages[last_user + 1 :] if last_user >= 0 else list(messages)
    skip = {"system", "human", "user"}
    return [msg for msg in tail if _message_role(msg) not in skip]


def _assistant_text(msg: Any) -> str:
    content = msg.get("content") if isinstance(msg, dict) else getattr(msg, "content", "")
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict) and block.get("type") == "text":
                parts.append(str(block.get("text") or ""))
        return "\n".join(p for p in parts if p).strip()
    return str(content or "").strip()


def _peer_turn_messages(messages: list[Any]) -> list[Any]:
    """Last user turn for the member page: trigger + full assistant/tool trail.

    Historically this kept only the final AI text, which dropped tool_calls
    from both the member projection and (via fan-in) the room wall.
    """
    last_user = -1
    for index, msg in enumerate(messages):
        if _message_role(msg) in {"human", "user"}:
            last_user = index
    if last_user >= 0:
        trigger = messages[last_user]
        tail = messages[last_user + 1 :]
    else:
        trigger = None
        tail = list(messages)
    skip = {"system", "human", "user"}
    trail = [msg for msg in tail if _message_role(msg) not in skip]
    out: list[Any] = []
    if trigger is not None:
        out.append(trigger)
    out.extend(trail)
    return out


def _is_async_room_invoke(
    *,
    source: str | None,
    job_id: str | None,
    source_thread_id: str | None,
) -> bool:
    """Live-stream a peer when this is an inbox/async room dispatch."""
    if not str(source_thread_id or "").strip():
        return False
    return str(source or "") == "inbox" or bool(job_id)


def _supported_kwargs(fn: Any, kwargs: dict[str, Any]) -> dict[str, Any]:
    try:
        params = inspect.signature(fn).parameters
    except (TypeError, ValueError):
        return dict(kwargs)
    if any(item.kind is inspect.Parameter.VAR_KEYWORD for item in params.values()):
        return dict(kwargs)
    return {key: value for key, value in kwargs.items() if key in params}


def _patch_inbox_wrapup(
    inbox: Any,
    *,
    stream_followup: Callable[..., Any] | None,
    is_team: Callable[[str], bool] | None = None,
) -> None:
    """Run async host wrap-up through the room stream, not a blocking ``call()``."""
    if inbox is None or stream_followup is None:
        return
    original = getattr(inbox, "_synthesize_reply", None)
    if original is None:
        return

    async def _fallback(msg: Any, result_text: str | None, error_text: str | None) -> str | None:
        reply = await original(msg, result_text, error_text)
        if reply is None or isinstance(reply, str):
            return reply
        return str(reply)

    async def synthesize(
        msg: Any,
        result_text: str | None,
        error_text: str | None,
    ) -> str | None:
        cancelled = getattr(inbox, "_is_cancelled", None)
        if callable(cancelled) and cancelled(msg):
            return None
        room = str(getattr(msg, "source_thread_id", None) or "").strip()
        host_id = str(getattr(msg, "source_agent_id", None) or "")
        if not host_id or not room:
            return await _fallback(msg, result_text, error_text)
        if callable(is_team) and not is_team(host_id):
            return await _fallback(msg, result_text, error_text)
        processor = getattr(inbox, "_processor", None)
        compose = getattr(processor, "compose_followup", None)
        if compose is None:
            return await _fallback(msg, result_text, error_text)
        prompt = compose(msg, result_text=result_text, error_text=error_text)
        # The host can dispatch another member during this follow-up.
        session_key = (getattr(msg, "metadata", None) or {}).get("session_key")
        req = build_one_shot_request(
            user_id=msg.user_id,
            agent_id=host_id,
            text=prompt,
            source="inbox",
            session_key=session_key.strip() if isinstance(session_key, str) else None,
            configurable={
                "octop_memory_capture_exclude": True,
                "octop_decision_followup": True,
                "peer_invoke_mode": "async",
                "octop_decision_finished_member": str(getattr(msg, "target_agent_id", "") or ""),
                "octop_decision_task": str(getattr(msg, "message", "") or ""),
            },
        )
        try:
            reply = await stream_followup(
                req,
                room_thread_id=room,
                speaker_id=host_id,
            )
        except Exception:
            logger.exception("team host wrap-up stream failed host=%s room=%s", host_id, room)
            return await _fallback(msg, result_text, error_text)
        if isinstance(reply, dict):
            return extract_call_response(reply)
        return ""

    inbox._synthesize_reply = synthesize


def _clean_peer_names(raw: Sequence[str] | None) -> tuple[str, ...] | None:
    if raw is None:
        return None
    return tuple(str(item).strip().lstrip("@") for item in raw if str(item).strip())


def _request_peer_allowlist() -> tuple[str, ...] | None:
    from octop_harness.teams.team_manager import _request_team_peers  # noqa: PLC0415

    return _clean_peer_names(_request_team_peers())


def _shared_member_allowlist(
    harness_team: Any,
    *,
    exclude_agent_id: str | None,
    team_peers: Sequence[str] | None,
) -> tuple[str, ...] | None:
    """Ids a caller may pull in from outside their own account.

    ``None`` means there is no allowlist (ordinary expert). An empty tuple
    means the allowlist is present and names nobody.
    """
    config_allow = _clean_peer_names(harness_team._peer_allowlist(exclude_agent_id))
    override = _clean_peer_names(team_peers)
    if override is None:
        override = _request_peer_allowlist()
    if config_allow is None and override is None:
        return None
    if config_allow is None:
        return override
    if override is None:
        return config_allow
    allowed = set(config_allow)
    return tuple(name for name in override if name in allowed)


def _peer_viewer(user_id: str | int, load_user: Callable[[int], Any]) -> Any:
    if isinstance(user_id, int):
        uid: int | None = user_id
    elif str(user_id).isdigit():
        uid = int(user_id)
    else:
        uid = None
    row = load_user(uid) if uid is not None else None
    is_admin = (
        bool(getattr(row, "is_admin", False)) or str(getattr(row, "role", "") or "") == "admin"
    )
    viewer_id = getattr(row, "id", None) if row is not None else uid
    return SimpleNamespace(id=viewer_id, is_admin=is_admin)


def _row_can_lazy_load(
    row: Any,
    is_runtime_pending: Callable[[Any], bool] | None = None,
) -> bool:
    """Match ``AgentManager.ensure_expert_runtime`` eligibility for unloaded peers."""
    if not getattr(row, "enabled", True):
        return False
    raw_state = getattr(row, "last_state", None)
    if raw_state is None:
        return True
    state = str(raw_state).strip().lower()
    if state == "stopped":
        return False
    if state == "running":
        return True
    return bool(is_runtime_pending is not None and is_runtime_pending(row))


def _cold_peer_entry(agent_id: str, row: Any) -> Any:
    """Lightweight read-only peer entry for a DB-running expert not yet in memory."""
    name = str(getattr(row, "name", "") or "").strip()
    meta: dict[str, Any] = {}
    uid = getattr(row, "user_id", None)
    if uid is not None:
        meta["user_id"] = uid
    if name:
        meta["display_name"] = name
    desc = getattr(row, "description", None)
    if isinstance(desc, str) and desc.strip():
        meta["description"] = desc
    return SimpleNamespace(
        agent_id=agent_id,
        metadata=meta,
        config=SimpleNamespace(name=name),
    )


def _usable_shared_entry(
    harness_team: Any,
    agent_id: str,
    *,
    exclude_agent_id: str | None,
    viewer: Any,
    load_agent: Callable[[str], AgentRow | None],
    roster_visible: Callable[[Any, AgentRow, str], bool] | None = None,
    is_runtime_pending: Callable[[Any], bool] | None = None,
) -> Any | None:
    if not agent_id or agent_id == exclude_agent_id:
        return None
    entry: Any | None
    try:
        entry = harness_team._registry.get(agent_id)
    except KeyError:
        entry = None
    target_id = str(getattr(entry, "agent_id", "") or agent_id)
    if target_id == exclude_agent_id:
        return None
    row = load_agent(target_id)
    if row is None or is_team_agent(row):
        return None
    if entry is None:
        if not _row_can_lazy_load(row, is_runtime_pending):
            return None
        entry = _cold_peer_entry(target_id, row)
    if _user_may_use_member(row, viewer):
        return entry
    if roster_visible is not None and roster_visible(viewer, row, str(exclude_agent_id or "")):
        return entry
    return None


def wire_shared_member_peers(
    harness_team: Any,
    *,
    load_agent: Callable[[str], AgentRow | None],
    load_user: Callable[[int], Any],
    roster_visible: Callable[[Any, AgentRow, str], bool] | None = None,
    list_user_agents: Callable[[int], Sequence[AgentRow]] | None = None,
    is_runtime_pending: Callable[[Any], bool] | None = None,
) -> None:
    """Expose shared team members and unloaded lazy experts in peer discovery.

    Harness ``list_peers`` and ``_resolve_peer_entry`` only read the in-memory
    registry and keep same-user peers only. After a restart, lazily-loaded
    experts are absent from memory until their first call, and shared roster
    members belong to another account. Fall back to control-plane rows so
    ``agent_list`` and ``ask_agent`` see the full runnable roster without
    loading harnesses up front; the target expert loads on demand when a peer
    turn actually executes.
    """
    if harness_team is None or getattr(harness_team, "_octop_shared_member_peers", False):
        return
    original_list = getattr(harness_team, "list_peers", None)
    original_resolve = getattr(harness_team, "_resolve_peer_entry", None)
    if original_list is None or original_resolve is None:
        return

    def _enrich_entries(entries: list[Any]) -> None:
        if not entries:
            return
        enrich = getattr(harness_team, "_apply_peer_enrich", None)
        if callable(enrich):
            enrich(entries)

    def list_peers(
        user_id: str | int,
        *,
        exclude_agent_id: str | None = None,
        team_peers: Sequence[str] | None = None,
        **kwargs: Any,
    ) -> list[Any]:
        peers = list(
            original_list(
                user_id,
                exclude_agent_id=exclude_agent_id,
                team_peers=team_peers,
                **kwargs,
            )
        )
        allow = _shared_member_allowlist(
            harness_team,
            exclude_agent_id=exclude_agent_id,
            team_peers=team_peers,
        )
        seen = {str(getattr(entry, "agent_id", "")) for entry in peers}
        viewer = _peer_viewer(user_id, load_user)
        added: list[Any] = []
        if allow is not None:
            for member_id in allow:
                if member_id in seen:
                    continue
                entry = _usable_shared_entry(
                    harness_team,
                    member_id,
                    exclude_agent_id=exclude_agent_id,
                    viewer=viewer,
                    load_agent=load_agent,
                    roster_visible=roster_visible,
                    is_runtime_pending=is_runtime_pending,
                )
                if entry is None or entry.agent_id in seen:
                    continue
                added.append(entry)
                seen.add(entry.agent_id)
        elif list_user_agents is not None and viewer.id is not None:
            for row in list_user_agents(int(viewer.id)):
                aid = str(getattr(row, "agent_id", "") or "").strip()
                if not aid or aid in seen or aid == exclude_agent_id or is_team_agent(row):
                    continue
                if not _row_can_lazy_load(row, is_runtime_pending):
                    continue
                added.append(_cold_peer_entry(aid, row))
                seen.add(aid)
        _enrich_entries(added)
        peers.extend(added)
        return peers

    def resolve_peer_entry(from_agent_id: str, to_agent_id: str, user_id: str | int) -> Any:
        missing = False
        try:
            return original_resolve(from_agent_id, to_agent_id, user_id)
        except KeyError:
            missing = True
        except ValueError as exc:
            if "not owned by user" not in str(exc):
                raise
        if to_agent_id == from_agent_id:
            raise ValueError("cannot collaborate with self")
        viewer = _peer_viewer(user_id, load_user)
        allow = _shared_member_allowlist(
            harness_team,
            exclude_agent_id=from_agent_id,
            team_peers=None,
        )
        if allow is not None:
            if to_agent_id not in allow:
                if missing:
                    raise KeyError(to_agent_id)
                raise ValueError(f"agent {to_agent_id!r} not owned by user")
            entry = _usable_shared_entry(
                harness_team,
                to_agent_id,
                exclude_agent_id=from_agent_id,
                viewer=viewer,
                load_agent=load_agent,
                roster_visible=roster_visible,
                is_runtime_pending=is_runtime_pending,
            )
            if entry is None:
                if missing:
                    raise KeyError(to_agent_id)
                raise ValueError(f"agent {to_agent_id!r} not owned by user")
            if missing:
                _enrich_entries([entry])
            return entry
        if not missing:
            raise ValueError(f"agent {to_agent_id!r} not owned by user")
        row = load_agent(to_agent_id)
        if row is None or is_team_agent(row) or not _row_can_lazy_load(row, is_runtime_pending):
            raise KeyError(to_agent_id)
        row_uid = getattr(row, "user_id", None)
        if row_uid is not None and str(row_uid) != str(user_id):
            raise ValueError(f"agent {to_agent_id!r} not owned by user")
        entry = _cold_peer_entry(to_agent_id, row)
        _enrich_entries([entry])
        return entry

    harness_team.list_peers = list_peers
    harness_team._resolve_peer_entry = resolve_peer_entry
    harness_team._octop_shared_member_peers = True


def wire_host_dispatch(
    harness_team: Any,
    *,
    is_team: Callable[[str], bool],
    stream_peer: Callable[..., Any] | None = None,
    stream_host: Callable[..., Any] | None = None,
    take_prompt: Callable[[str, str | None], tuple[str, str] | None] | None = None,
    prepare_member: Callable[[str, Any], Awaitable[None]] | None = None,
    remote_call: Callable[..., Any] | None = None,
) -> None:
    """Patch harness TeamManager so async ``ask_agent`` uses inbox + room stream."""
    if harness_team is None:
        return
    original_call = getattr(harness_team, "call_peer", None)

    async def call_peer(
        *,
        from_agent_id: str,
        to_agent_id: str,
        message: str,
        user_id: str | int,
        source: str = "ask_agent",
        source_thread_id: str | None = None,
        session_key: str | None = None,
        **kwargs: Any,
    ) -> Any:
        if getattr(harness_team, "enabled", False) and is_team(from_agent_id):
            return harness_team.submit_peer(
                from_agent_id=from_agent_id,
                to_agent_id=to_agent_id,
                message=message,
                user_id=user_id,
                source_thread_id=source_thread_id,
                metadata={"session_key": session_key} if session_key else None,
            )
        if original_call is None:
            raise TypeError("harness team has no call_peer")
        return await original_call(
            from_agent_id=from_agent_id,
            to_agent_id=to_agent_id,
            message=message,
            user_id=user_id,
            source=source,
            source_thread_id=source_thread_id,
            session_key=session_key,
            **kwargs,
        )

    harness_team.call_peer = call_peer

    stream_followup = stream_host or stream_peer
    original_call_agent = getattr(harness_team, "_call_agent", None)
    if original_call_agent is not None and (
        stream_followup is not None or prepare_member is not None
    ):

        async def call_agent(agent_id: str, request: Any) -> Any:
            source = getattr(request, "source", None)
            if isinstance(request, dict):
                source = request.get("source")
            thread_id = getattr(request, "thread_id", None)
            if isinstance(request, dict):
                thread_id = request.get("thread_id")
            room = str(thread_id or "").strip()
            if remote_call is not None and is_remote(agent_id):
                return await remote_call(agent_id, _chat_request_payload(request, agent_id))
            if stream_followup is not None and source == "inbox" and room and is_team(agent_id):
                return await stream_followup(
                    request,
                    room_thread_id=room,
                    speaker_id=agent_id,
                )
            # Prepare member resources (including on-demand MCP reload) BEFORE
            # harness _call_agent fetches entry = self._registry.get(agent_id)
            # so a reloaded agent entry is used immediately on sync ask_agent.
            if (
                prepare_member is not None
                and not isinstance(request, str)
                and not is_team(agent_id)
            ):
                await prepare_member(agent_id, request)
            return await original_call_agent(agent_id, request)

        harness_team._call_agent = call_agent
        inbox = getattr(harness_team, "inbox", None)
        if inbox is not None:
            inbox._call_agent = call_agent

    _patch_inbox_wrapup(
        getattr(harness_team, "inbox", None),
        stream_followup=stream_followup,
        is_team=is_team,
    )

    original_invoke = getattr(harness_team, "_invoke_peer", None)
    if original_invoke is not None and stream_peer is not None:

        async def invoke_peer(
            *,
            from_agent_id: str,
            to_agent_id: str,
            message: str,
            user_id: str | int,
            source: str,
            source_thread_id: str | None,
            source_session_key: str | None,
            job_id: str | None = None,
        ) -> Any:
            peer_kwargs = {
                "from_agent_id": from_agent_id,
                "to_agent_id": to_agent_id,
                "message": message,
                "user_id": user_id,
                "source": source,
                "source_thread_id": source_thread_id,
                "source_session_key": source_session_key,
                "job_id": job_id,
            }
            if not _is_async_room_invoke(
                source=source,
                job_id=job_id,
                source_thread_id=source_thread_id,
            ):
                return await original_invoke(**_supported_kwargs(original_invoke, peer_kwargs))
            request = await harness_team._build_peer_request(
                **_supported_kwargs(harness_team._build_peer_request, peer_kwargs)
            )
            enrich = getattr(harness_team, "_enrich_request", None)
            if enrich is not None:
                request = await enrich(to_agent_id, request)
            result = await stream_peer(
                request,
                room_thread_id=source_thread_id,
                speaker_id=to_agent_id,
            )
            payload = result if isinstance(result, dict) else {}
            after = getattr(harness_team, "_after_peer", None)
            if after is not None:
                call = PeerCall(**_supported_kwargs(PeerCall, peer_kwargs))
                try:
                    await after(call, str(getattr(request, "thread_id", None) or ""), payload)
                except Exception:
                    logger.warning(
                        "peer after-call hook failed for %s -> %s",
                        from_agent_id,
                        to_agent_id,
                        exc_info=True,
                    )
            return request, _followup_result_payload(payload)

        harness_team._invoke_peer = invoke_peer

    if take_prompt is None and prepare_member is None:
        return
    original_enrich = getattr(harness_team, "_enrich_request", None)

    async def enrich(agent_id: str, req: Any) -> Any:
        if original_enrich is not None:
            req = await original_enrich(agent_id, req)
        pair = (
            take_prompt(agent_id, getattr(req, "thread_id", None))
            if take_prompt is not None
            else None
        )
        if pair:
            from langchain_core.messages import HumanMessage

            from octop.infra.agents.middleware.team_dispatch import (
                CONFIG_KEY as BRIEFING_KEY,
            )

            question, dispatch = pair
            if dispatch and dispatch != question:
                # Briefing belongs on the leading system prompt. A SystemMessage in
                # the turn input lands mid-thread on the next dispatch, and strict
                # providers reject it. TeamDispatchBriefingMiddleware appends it.
                configurable = dict(getattr(req, "configurable", None) or {})
                configurable[BRIEFING_KEY] = dispatch
                req.configurable = configurable
            if question:
                req.messages = [
                    HumanMessage(
                        content=question,
                        id=f"team-peer:{getattr(req, 'thread_id', None)}:{new_ulid()}:human",
                    )
                ]
        if prepare_member is not None and not is_team(agent_id):
            await prepare_member(agent_id, req)
        return req

    harness_team._enrich_request = enrich


__all__ = [
    "TeamManager",
    "host_system_prompt",
    "stamp_stream_speaker",
    "stamp_team_host_chunk",
    "wire_host_dispatch",
    "wire_shared_member_peers",
]
