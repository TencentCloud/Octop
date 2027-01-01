"""Map A2A tasks to isolated Octop gateway turns."""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import AsyncIterator
from typing import TYPE_CHECKING, Any, NamedTuple

from a2a.server.agent_execution import AgentExecutor, RequestContext
from a2a.server.events import EventQueue
from a2a.server.tasks import TaskUpdater
from a2a.types import AgentSkill, Part, Role
from octop_gateway.models import ChannelSubject, InboundMessage

from octop.i18n import tr
from octop.infra.a2a.parts import attachment_part, inbound_parts
from octop.infra.a2a.reply import Reply
from octop.infra.agents.managed import MANAGED_KIND
from octop.infra.agents.teams import TEAM_KIND
from octop.infra.errors import OctopError
from octop.infra.gateway.hitl.format import (
    extract_questions,
    format_question_fallback_text,
    parse_action_requests,
)
from octop.infra.gateway.threads import ThreadRegistry

if TYPE_CHECKING:
    from octop.infra.agents.teams.team_manager import RoomDispatches
    from octop.infra.gateway.process.processor import GlobalProcessor
    from octop.infra.server import OctopServer

logger = logging.getLogger(__name__)


PUBLISHABLE_KINDS = frozenset({"expert", MANAGED_KIND, TEAM_KIND})


class _Pause(NamedTuple):
    task_id: str
    thread_id: str


class ExpertExecutor(AgentExecutor):
    """One server instance, one expert owner and one trusted caller."""

    def __init__(
        self, server: OctopServer, expert_id: str, owner_id: int, *, kind: str = "expert"
    ) -> None:
        if kind not in PUBLISHABLE_KINDS:
            raise ValueError("expert kind")
        self.kind = kind
        self.skills: dict[str, AgentSkill] = {}
        self._rooms: dict[str, RoomDispatches] = {}
        self.server = server
        self.expert_id = expert_id
        self.owner_id = owner_id
        # A new listener (possibly a different caller) must never resume old sessions.
        self._sessions: dict[str, str] = {}
        self._busy: set[str] = set()
        self._waiting: dict[str, _Pause] = {}

        self._progress: dict[str, list[dict[str, Any]]] = {}
        self._gates: dict[str, asyncio.Event] = {}
        self.allowed_tools: list[str] | None = None
        self.chat_only = False

    def session(self, context_id: str) -> str | None:
        return self._sessions.get(context_id)

    def restore_context(
        self, context_id: str, session: str, task_id: str, thread: str | None
    ) -> None:
        self._sessions[context_id] = session
        if thread:
            self._waiting[context_id] = _Pause(task_id, thread)

    def progress(self, task_id: str) -> list[dict[str, Any]]:
        room = self._rooms.get(task_id)
        if room:
            self._progress[task_id] = room.progress()
        return self._progress.get(task_id, [])

    def pause(self, task_id: str, paused: bool) -> None:
        if paused:
            self._gates.setdefault(task_id, asyncio.Event())
        elif gate := self._gates.pop(task_id, None):
            gate.set()

    def is_paused(self, task_id: str) -> bool:
        return task_id in self._gates

    def approval_thread(self, task_id: str) -> str | None:
        return next((p.thread_id for p in self._waiting.values() if p.task_id == task_id), None)

    async def enabled_skills(self) -> dict[str, dict[str, Any]]:
        runtime = self.server.app_runtime
        if self.kind != "expert" or runtime is None:
            raise ValueError("Native expert required for skill selection")
        summaries = await runtime.agent_registry.list_skill_summaries(self.expert_id)
        return {
            row["slug"]: row
            for row in summaries
            if row.get("slug") and row.get("enabled") and not row.get("corrupt")
        }

    async def publish_skills(self, slugs: tuple[str, ...]) -> None:
        """Resolve the operator's selection before the extended card is signed."""
        if not slugs:
            return
        catalog = await self.enabled_skills()
        if not set(slugs).issubset(catalog):
            raise ValueError("Unknown or disabled skill")
        for slug in slugs:
            row = catalog[slug]
            name = row.get("display_name") or row.get("name") or slug
            self.skills[slug] = AgentSkill(
                id=f"octop/skill/{slug}",
                name=name,
                description=row.get("description") or name,
                tags=["octop/skill", slug],
            )

    async def _skill_filter(self, metadata: dict[str, Any]) -> list[str] | None:
        if "octop.skill" in metadata:
            slug = metadata["octop.skill"]
            if not isinstance(slug, str) or slug not in self.skills:
                raise ValueError("Unpublished skill")
            selected = [slug]
        elif self.skills:
            selected = list(self.skills)
        else:
            return None
        # A skill may have been disabled or uninstalled since publication.
        if not set(selected).issubset(await self.enabled_skills()):
            raise ValueError("Unavailable skill")
        return selected

    def _owner_locale(self) -> str | None:
        services = self.server.services
        if services is None:
            return None
        row = services.agent_repo.get(self.expert_id)
        owner = services.user_repo.get(self.owner_id)
        if not row or row.kind != self.kind or not row.enabled or row.user_id != self.owner_id:
            return None
        return owner.locale if owner and not owner.disabled else None

    async def authorized(self) -> bool:
        """Revoke all access, including past tasks, when the expert changes owners."""
        return await asyncio.to_thread(self._owner_locale) is not None

    async def execute(self, context: RequestContext, event_queue: EventQueue) -> None:
        message = context.message
        assert message is not None and context.task_id and context.context_id
        reply = Reply(context, event_queue)
        updater = reply.updater
        pause = self._waiting.get(context.context_id)
        if (
            message.role != Role.ROLE_USER
            or context.context_id in self._busy
            or (pause is not None and pause.task_id != context.task_id)
        ):
            await reply.start()
            await self._detach_pause(updater)
            await updater.reject()
            return

        self._busy.add(context.context_id)
        try:
            if not reply.direct:
                await reply.start()
                await updater.start_work()
            await self._turn(context.context_id, reply)
        except Exception:
            self._close_room(updater.task_id, cancel=True)
            logger.exception("A2A turn failed for task %s", context.task_id)
            await reply.start()
            await self._detach_pause(updater)
            await updater.failed()
        finally:
            self._busy.discard(context.context_id)
            pause = self._waiting.get(context.context_id)
            if not pause or pause.task_id != updater.task_id:
                self._close_room(updater.task_id)

    def _close_room(self, task_id: str, *, cancel: bool = False) -> None:
        self.pause(task_id, False)
        self.progress(task_id)
        room = self._rooms.pop(task_id, None)
        if room is not None:
            room.close(cancel=cancel)

    async def close(self) -> None:
        for task_id in list(self._rooms):
            self._close_room(task_id, cancel=True)
        for pause in list(self._waiting.values()):
            await self._expire_pause(pause)
        self._waiting.clear()

    async def _chunks(
        self, processor: GlobalProcessor, inbound: InboundMessage, thread_id: str, task_id: str
    ) -> AsyncIterator[dict[str, Any]]:
        room = None
        if self.kind == TEAM_KIND:
            room = self._rooms.get(task_id)
            if room is None:
                room = processor.teams.watch_dispatches(self.expert_id, thread_id)
                self._rooms[task_id] = room
        # A member awaiting tool approval resumes through the owner's channel.
        # A follow-up only collects its result, never starts a second host turn.
        if room is None or not room.awaiting_approval:
            paused = False
            async for chunk in processor.iter_turn_chunks(inbound):
                if chunk.get("type") in {"hitl_required", "error"}:
                    paused = True
                yield chunk
            if paused:
                return
        if room is not None:
            room.awaiting_approval = False
            async for chunk in room.updates():
                if not await self.authorized():
                    room.close(cancel=True)
                    yield {"type": "error"}
                    return
                yield chunk

    async def _turn(self, context_id: str, reply: Reply) -> None:
        updater = reply.updater
        runtime = self.server.app_runtime
        locale = await asyncio.to_thread(self._owner_locale)
        if not runtime or locale is None:
            await reply.start()
            await self._detach_pause(updater)
            await updater.reject()
            return
        gateway = runtime.gateway
        manager = runtime.agent_registry
        key = ThreadRegistry.make_key(
            agent_id=self.expert_id,
            channel_type=ThreadRegistry.CHANNEL_A2A,
            channel_subject_id=str(self.owner_id),
            channel_chat_type=f"call-{self._sessions.setdefault(context_id, uuid.uuid4().hex)}",
        )
        thread_id = await gateway.thread_registry.get_or_create_by_key(
            session_key=key,
            agent_id=self.expert_id,
            user_id=self.owner_id,
            channel_type=ThreadRegistry.CHANNEL_A2A,
        )
        # The regular gateway also accepts natural-language approval phrases.
        # Do not let this transport feed them to a parked tool approval.
        if (
            gateway.processor.hitl_coordinator.owned_tool_approval(
                key, agent_id=self.expert_id, user_id=self.owner_id
            )
            is not None
        ):
            if self._waiting.get(context_id) == _Pause(updater.task_id, thread_id):
                await self._requires_auth(reply, locale, thread_id)
            else:
                await reply.start()
                await updater.reject()
            return
        assert reply.context.message
        try:
            if self.chat_only and any(
                p.WhichOneof("content") != "text" for p in reply.context.message.parts
            ):
                raise ValueError("Text required")
            skills = [] if self.chat_only else await self._skill_filter(reply.context.metadata)
            content = await inbound_parts(reply.context.message, manager, self.expert_id)
        except (ValueError, OctopError):
            await reply.start()
            await self._detach_pause(updater)
            await updater.reject()
            return
        # Never forward caller-supplied metadata into gateway configuration.
        meta: dict[str, Any] = {"session_key": key, "thread_id": thread_id}
        if skills is not None:
            meta["skills"] = skills
        inbound = InboundMessage(
            channel_id="octop-a2a",
            channel_type=ThreadRegistry.CHANNEL_A2A,
            tenant_id=self.expert_id,
            channel_subject=ChannelSubject(subject_id=str(self.owner_id)),
            channel_session_id=key,
            content=content,
            metadata=meta,
            allowed_tools=self.allowed_tools,
        )
        question = ""
        failed = False
        approval = False
        try:
            async for chunk in self._chunks(gateway.processor, inbound, thread_id, updater.task_id):
                if gate := self._gates.get(updater.task_id):
                    await gate.wait()
                kind = chunk.get("type")
                if kind in ("token", "delta"):
                    delta = chunk.get("content", chunk.get("text"))
                    if not isinstance(delta, str) or not delta:
                        continue
                    await reply.delta(delta)
                elif kind == "team_reply":
                    text = chunk.get("content")
                    if isinstance(text, str) and text:
                        # For JSON the final host answer supersedes dispatch notices.
                        if reply.structured:
                            reply.fragments.clear()
                        elif reply.fragments:
                            await reply.delta("\n\n")
                        await reply.delta(text)
                elif kind == "attachment":
                    part = await attachment_part(chunk, manager, self.expert_id)
                    if not reply.modes or part.media_type in reply.modes:
                        reply.files.append(part)
                elif kind == "error":
                    failed = True
                elif kind == "hitl_required":
                    actions = parse_action_requests(chunk.get("request") or {})
                    questions = extract_questions(actions)
                    if questions:
                        question = format_question_fallback_text(questions, locale=locale)
                    else:
                        approval = True
                        room = self._rooms.get(updater.task_id)
                        if room and chunk.get("member_pause"):
                            room.awaiting_approval = True
        except asyncio.CancelledError:
            gateway.processor.cancel_agent_stream(self.expert_id, thread_id)
            self._close_room(updater.task_id, cancel=True)
            if self.kind == TEAM_KIND:
                self._sessions.pop(context_id, None)
            raise

        if (
            approval
            and not failed
            and gateway.processor.hitl_coordinator.owned_tool_approval(
                key, agent_id=self.expert_id, user_id=self.owner_id
            )
            is not None
        ):
            await self._requires_auth(reply, locale, thread_id)
            return
        if failed or approval:
            self._close_room(updater.task_id, cancel=True)
            await reply.start()
            await self._detach_pause(updater)
            await updater.failed()
            return
        if question:
            self._waiting[context_id] = _Pause(updater.task_id, thread_id)
        elif reply.fragments or reply.files:
            self._waiting.pop(context_id, None)
        else:
            await self._detach_pause(updater)
        await reply.finish(question)

    async def _requires_auth(self, reply: Reply, locale: str, thread_id: str) -> None:
        # The owner must decide via Octop. A2A never consumes an approval or a credential.
        await reply.start()
        updater = reply.updater
        self._waiting[updater.context_id] = _Pause(updater.task_id, thread_id)
        message = updater.new_agent_message([Part(text=tr("a2a_cli.authorization", locale))])
        await updater.requires_auth(message)

    async def _expire_pause(self, pause: _Pause) -> None:
        runtime = self.server.app_runtime
        if runtime is None:
            return
        processor = runtime.gateway.processor
        processor.cancel_agent_stream(self.expert_id, pause.thread_id)
        await asyncio.to_thread(
            processor.hitl_coordinator.expire_pending_for_thread,
            pause.thread_id,
            agent_id=self.expert_id,
            user_id=self.owner_id,
        )

    async def _detach_pause(self, updater: TaskUpdater) -> None:
        # The owner must not be able to approve a canceled task later.
        pause = self._waiting.get(updater.context_id)
        if pause and pause.task_id == updater.task_id:
            self._waiting.pop(updater.context_id)
            self._close_room(updater.task_id, cancel=True)
            self._sessions.pop(updater.context_id, None)
            await self._expire_pause(pause)

    async def cancel(self, context: RequestContext, event_queue: EventQueue) -> None:
        assert context.task_id and context.context_id
        updater = TaskUpdater(event_queue, context.task_id, context.context_id)
        await self._detach_pause(updater)
        self._close_room(updater.task_id, cancel=True)
        if self.kind == TEAM_KIND:
            self._sessions.pop(context.context_id, None)
        await updater.cancel()
