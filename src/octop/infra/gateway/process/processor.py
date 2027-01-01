"""GlobalProcessor — octop-gateway MessageProcessor; team room lives on TeamManager."""

from __future__ import annotations

import asyncio
import inspect
import logging
import time
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any, Literal, NamedTuple

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from octop_gateway.models import (
    InboundMessage,
    MessageEvent,
    MessageEventType,
    TextContent,
)
from octop_harness.slash import SlashCommand, SlashSink
from octop_harness.teams.inbox import InboxMessage
from octop_harness.teams.processor import ReplyEvent
from octop_harness.teams.util import PeerCall, PeerSession

from octop.i18n.domains.attachment import attachment_media_unavailable
from octop.i18n.domains.stream import format_stream_error
from octop.infra.agents.providers.reasoning import reasoning_request_parameters
from octop.infra.agents.settings.profile import parse_config_json
from octop.infra.agents.teams import is_team_agent
from octop.infra.agents.teams.team_manager import (
    TeamManager,
)
from octop.infra.agents.teams.team_manager import (
    stamp_team_host_chunk as _maybe_stamp_team_host,
)
from octop.infra.agents.turn_resources import attach_turn_knowledge, resolve_turn_mcp
from octop.infra.control.computer_use import ACTIVITY
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.cli.events import message_event_to_cli_chunks
from octop.infra.gateway.hitl.coordinator import (
    HitlAnswerOutcome,
    HitlChannelCoordinator,
    HitlSlashOutcome,
    HitlStreamContext,
    iter_with_session_auto_approve,
)
from octop.infra.gateway.hitl.format import normalize_hitl_request
from octop.infra.gateway.hitl.phrases import ApprovalUtterance, match_approval_utterance
from octop.infra.gateway.hitl.stream_compat import install_harness_hitl_compat
from octop.infra.gateway.media.attachment_hints import (
    content_blocks_need_vision,
    inbound_attachments_from_parts,
)
from octop.infra.gateway.media.staging import ChannelMedia
from octop.infra.gateway.media.tool_media import (
    enrich_tool_result_for_dashboard,
    enrich_tool_result_with_backend,
    iter_dashboard_attachment_frames,
    note_live_tool_call,
)
from octop.infra.gateway.process.agent_resolve import (
    harness_workspace_for_agent,
    media_backend_for_agent,
)
from octop.infra.gateway.process.harness_request import (
    build_content_from_message,
    build_harness_request,
)
from octop.infra.gateway.process.message_keys import (
    INBOUND_ATTACHMENTS_KEY,
    STEER_CONTINUATION_KEY,
    chat_type_from_message,
    conversation_api_user_id,
    resolve_user_id_for_message,
    session_key_from_message,
    session_metadata_from_message,
)
from octop.infra.gateway.process.stream_project import (
    StreamProjectionState,
    enrich_tool_stream_chunk,
    project_stream,
    slim_state_chunk_for_dashboard,
)
from octop.infra.gateway.process.turn import ChatTurn
from octop.infra.gateway.process.usage_record import UsageTracker, record_turn_usage
from octop.infra.gateway.slash.catalog import HITL_APPROVAL_COMMANDS, spec_for
from octop.infra.gateway.slash.ctx import SlashCtx, build_slash_ctx
from octop.infra.gateway.slash.parser import parse_slash
from octop.infra.gateway.slash.runner import try_handle_slash
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.history.projection import (
    TurnHistoryTracker,
    message_inputs,
)
from octop.infra.history.trajectory.settings import agent_trajectory_enabled
from octop.infra.users.preferences import (
    get_model_reasoning_from_json,
    get_preferred_model_from_json,
)
from octop.infra.utils.locale import resolve_user_locale
from octop.infra.utils.stream_close import close_event_stream
from octop.infra.utils.turn_failure import log_failed_tool_results, log_turn_failure
from octop.infra.utils.ulid import new_ulid

if TYPE_CHECKING:
    from octop.infra.agents.manager import AgentManager
    from octop.infra.db.repos.agents import AgentRepo
    from octop.infra.db.repos.audit import AuditRepo
    from octop.infra.db.repos.connectors import ConnectorRepo
    from octop.infra.db.repos.users import UserRepo
    from octop.infra.gateway.slash.dispatcher import SlashDispatcher

logger = logging.getLogger(__name__)
install_harness_hitl_compat()


def _elapsed_ms(started: float) -> int:
    return max(0, int((time.perf_counter() - started) * 1000))


def _inbound_thread_id(msg: InboundMessage) -> str | None:
    """Dashboard turns stamp ``metadata.thread_id``; IM often omits it."""
    raw = (msg.metadata or {}).get("thread_id")
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return None


def _stream_error(exc: Exception, locale: str) -> tuple[str, str | None]:
    if isinstance(exc, OctopError):
        return exc.localized_message(locale), exc.code.value
    return format_stream_error(exc, locale), None


def _overwrite_last_user_text(request: dict[str, Any], text: str) -> None:
    """Replace the latest user-turn body without rebuilding the harness request."""
    messages = request.get("messages")
    if not isinstance(messages, list) or not messages:
        return
    last = messages[-1]
    if isinstance(last, dict):
        last["content"] = text
        return
    extra = getattr(last, "additional_kwargs", None)
    kwargs = dict(extra) if isinstance(extra, dict) else {}
    kept_id = getattr(last, "id", None)
    messages[-1] = HumanMessage(
        content=text,
        additional_kwargs=kwargs,
        **({"id": kept_id} if isinstance(kept_id, str) and kept_id else {}),
    )


def call_capture_api(fn: Any, thread_id: str) -> Any:
    """Call a harness capture hook, honoring its arity.

    The hook lives in the external harness package; inspect its signature
    instead of catching TypeError around the call, which would also trap
    unrelated TypeErrors and double-drain the buffer.
    """
    params: Mapping[str, inspect.Parameter] | None
    try:
        params = inspect.signature(fn).parameters
    except (TypeError, ValueError):
        params = None
    call_mode = "scopeless"
    if params is not None:
        for param in params.values():
            if param.kind is inspect.Parameter.VAR_POSITIONAL:
                call_mode = "positional"
                break
            if param.name == "thread_id" and param.kind is not inspect.Parameter.VAR_KEYWORD:
                call_mode = (
                    "keyword" if param.kind is inspect.Parameter.KEYWORD_ONLY else "positional"
                )
                break
    if call_mode == "positional":
        return fn(thread_id)
    if call_mode == "keyword":
        return fn(thread_id=thread_id)
    logger.debug(
        "harness capture hook has no thread_id parameter; calling scopeless for thread=%s",
        thread_id,
    )
    return fn()


def discard_agent_file_changes(agent_manager: Any, agent_id: str, thread_id: str) -> None:
    """Drop undrained file-change captures for a failed or aborted turn."""
    if agent_manager is None or not agent_id or not thread_id:
        return
    try:
        agent = agent_manager.get_agent(agent_id)
        discard = getattr(agent, "discard_file_changes", None)
        if callable(discard):
            call_capture_api(discard, thread_id)
        else:
            logger.warning(
                "harness has no discard_file_changes; a failed turn's "
                "captures may merge into the next turn (agent=%s thread=%s)",
                agent_id,
                thread_id,
            )
    except Exception:  # noqa: BLE001 - best-effort, never mask the error
        logger.warning(
            "failed to discard file checkpoints for agent=%s thread=%s",
            agent_id,
            thread_id,
            exc_info=True,
        )


class _MessageEventSink(SlashSink):
    def __init__(self) -> None:
        self.events: list[MessageEvent] = []

    async def text(self, line: str) -> None:
        self.events.append(
            MessageEvent(type=MessageEventType.MESSAGE, content=[TextContent(text=line)])
        )

    async def complete(self) -> None:
        pass


@dataclass(frozen=True)
class _ResolvedModelRoute:
    model_ref: str | None
    automatic: bool


class _ResolvedTurnMcp(NamedTuple):
    """Harness names go to the model; shown names go on history chips."""

    harness: list[str]
    shown: list[str]


@dataclass
class _TrajectoryTurn:
    """Scoped trajectory recorder for one console, IM, or cron turn."""

    processor: GlobalProcessor
    agent_id: str
    thread_id: str | None
    enabled: bool
    observed: bool = False

    async def observe(self, chunk: dict[str, Any], *, thread_id: str | None = None) -> None:
        if not self.enabled:
            return
        tid = thread_id or self.thread_id
        if not tid:
            return
        self.thread_id = tid
        self.observed = True
        await self.processor._aobserve_trajectory(
            agent_id=self.agent_id,
            thread_id=tid,
            chunk=chunk,
            enabled=True,
        )

    @property
    def chunk_observer(self) -> Callable[[dict[str, Any]], Awaitable[None]] | None:
        return self.observe if self.enabled else None

    @property
    def thread_chunk_observer(
        self,
    ) -> Callable[[str, dict[str, Any]], Awaitable[None]] | None:
        if not self.enabled:
            return None

        async def _observe(tid: str, chunk: dict[str, Any]) -> None:
            await self.observe(chunk, thread_id=tid)

        return _observe


# Kinds that persist a trajectory row. Token and reasoning chunks only append
# in-memory text; hopping to a thread for each one would delay the stream.
_OFFLOOP_TRAJECTORY_TYPES = frozenset(
    {
        "tool_call_chunk",
        "tool_result",
        "user",
        "context",
        "system",
        "turn",
        "compacted",
        "error",
    }
)


class GlobalProcessor:
    """Routes InboundMessages by ``tenant_id`` to the correct HarnessAgent."""

    def __init__(
        self,
        *,
        agent_manager: AgentManager,
        thread_registry: ThreadRegistry,
        audit_repo: AuditRepo,
        agent_repo: AgentRepo,
        user_repo: UserRepo,
        connector_repo: ConnectorRepo,
        knowledge_repo: Any | None = None,
        settings_repo: Any | None = None,
        provider_repo: Any | None = None,
        dispatcher: SlashDispatcher,
        usage_repo: Any | None = None,
        thread_message_repo: Any | None = None,
        care_push_repo: Any | None = None,
        gateway: Any | None = None,
        resolve_channel_media: Callable[[InboundMessage], ChannelMedia | None] | None = None,
        hitl: HitlChannelCoordinator | None = None,
        trajectory_service: Any | None = None,
    ) -> None:
        self._agent_manager = agent_manager
        self._thread_registry = thread_registry
        self._audit_repo = audit_repo
        self._agent_repo = agent_repo
        self._user_repo = user_repo
        self._connector_repo = connector_repo
        self._knowledge_services = (
            SimpleNamespace(
                knowledge_repo=knowledge_repo,
                settings_repo=settings_repo,
                provider_repo=provider_repo,
            )
            if knowledge_repo is not None and settings_repo is not None
            else None
        )
        self._dispatcher = dispatcher
        self._usage_repo = usage_repo
        self._thread_message_repo = thread_message_repo
        self._care_push_repo = care_push_repo
        self._gateway = gateway
        self._resolve_channel_media = resolve_channel_media
        self._hitl = hitl or HitlChannelCoordinator()
        self._trajectory_service = trajectory_service
        self._chat_turns: dict[str, ChatTurn] = {}
        self._title_inflight: set[str] = set()
        self._pending_system_prompt: set[str] = set()
        self.teams = TeamManager(
            agent_manager=agent_manager,
            thread_registry=thread_registry,
            user_repo=user_repo,
            thread_message_repo=thread_message_repo,
            usage_repo=usage_repo,
            gateway=gateway,
            hitl_coordinator=self._hitl,
        )

    async def _complete_resumed_history(
        self, thread_id: str, tracker: TurnHistoryTracker, *, completed: bool
    ) -> None:
        if completed:
            await self._record_turn_history(thread_id, tracker)

    @property
    def hitl_coordinator(self) -> HitlChannelCoordinator:
        return self._hitl

    def replace_thread_message_repo(self, repo: Any) -> None:
        """Rebind projection writes after a control-plane restore."""
        self._thread_message_repo = repo
        self.teams.replace_thread_message_repo(repo)

    def replace_care_push_repo(self, repo: Any) -> None:
        """Rebind proactive care reply tracking after a control-plane restore."""
        self._care_push_repo = repo

    def _mark_care_replied(
        self,
        *,
        agent_id: str,
        thread_id: str,
        history_tracker: TurnHistoryTracker,
    ) -> None:
        if self._care_push_repo is None:
            return
        reply_msg_id: str | None = None
        for seed in history_tracker.seed_messages:
            mid = seed.get("id") if isinstance(seed, dict) else getattr(seed, "id", None)
            if isinstance(mid, str) and mid.strip():
                reply_msg_id = mid.strip()
                break
        try:
            updated = self._care_push_repo.mark_replied_for_thread(
                agent_id=agent_id,
                thread_id=thread_id,
                reply_message_id=reply_msg_id,
            )
            if updated:
                logger.info(
                    "ProactiveCare: marked %d record(s) replied agent=%s thread=%s reply_msg=%s",
                    updated,
                    agent_id,
                    thread_id,
                    reply_msg_id,
                )
        except Exception:
            logger.warning(
                "ProactiveCare: failed to mark reply agent=%s thread=%s",
                agent_id,
                thread_id,
                exc_info=True,
            )

    def _agent_trajectory_enabled(self, agent_id: str, row: Any | None = None) -> bool:
        if self._trajectory_service is None:
            return False
        agent_row = row if row is not None else self._agent_repo.get(agent_id)
        if agent_row is None:
            return False
        return agent_trajectory_enabled(parse_config_json(getattr(agent_row, "config_json", None)))

    def _observe_trajectory(
        self,
        *,
        agent_id: str,
        thread_id: str,
        chunk: dict[str, Any],
        enabled: bool | None = None,
    ) -> None:
        if enabled is False:
            return
        if enabled is None and not self._agent_trajectory_enabled(agent_id):
            return
        service = self._trajectory_service
        if service is None:
            return
        # Capture before this chunk is stored. A user chunk advances the turn,
        # and a context row finalizes any open assistant message — doing this
        # after the chunk would pin the previous prompt on the new turn and
        # split the reply that is still streaming.
        self._sync_memory_prompt_trajectory(agent_id, thread_id)
        try:
            service.observe_chunk(agent_id, thread_id, chunk)
        except Exception:
            logger.exception(
                "trajectory observe_chunk failed agent=%s thread=%s",
                agent_id,
                thread_id,
            )

    def _finish_trajectory(
        self,
        *,
        thread_id: str,
        usage: dict[str, Any] | None = None,
        enabled: bool | None = None,
    ) -> None:
        if enabled is False:
            return
        service = self._trajectory_service
        if service is None:
            return
        try:
            service.finish_turn(thread_id, usage)
        except Exception:
            record_failure = getattr(service, "record_failure", None)
            if callable(record_failure):
                record_failure(thread_id)
            logger.exception("trajectory finish_turn failed thread=%s", thread_id)

    async def _offloop(self, fn: Any, /, *args: Any, **kwargs: Any) -> Any:
        """Run a sync control-plane call without stalling this event loop.

        The dashboard document is served by the same loop. A SQLite write that
        waits on the busy timeout otherwise leaves page loads unserved.
        """
        service = getattr(self, "_trajectory_service", None)
        bind = getattr(getattr(service, "_bus", None), "bind_loop", None)
        if callable(bind):
            bind()
        return await asyncio.to_thread(fn, *args, **kwargs)

    async def _aobserve_trajectory(
        self,
        *,
        agent_id: str,
        thread_id: str,
        chunk: dict[str, Any],
        enabled: bool | None = None,
    ) -> None:
        kind = chunk.get("type")
        # The first chunk of a turn may also persist the captured system prompt.
        pending_prompt = thread_id in getattr(self, "_pending_system_prompt", ())
        offloop = pending_prompt or (isinstance(kind, str) and kind in _OFFLOOP_TRAJECTORY_TYPES)
        if not offloop:
            self._observe_trajectory(
                agent_id=agent_id,
                thread_id=thread_id,
                chunk=chunk,
                enabled=enabled,
            )
            return
        await self._offloop(
            self._observe_trajectory,
            agent_id=agent_id,
            thread_id=thread_id,
            chunk=chunk,
            enabled=enabled,
        )

    async def _afinish_trajectory(
        self,
        *,
        thread_id: str,
        usage: dict[str, Any] | None = None,
        enabled: bool | None = None,
    ) -> None:
        await self._offloop(
            self._finish_trajectory,
            thread_id=thread_id,
            usage=usage,
            enabled=enabled,
        )

    @asynccontextmanager
    async def trajectory_turn(
        self,
        *,
        agent_id: str,
        thread_id: str | None = None,
        agent_row: Any | None = None,
        usage_tracker: UsageTracker | None = None,
        user_content: str | None = None,
        source: str | None = None,
        request: dict[str, Any] | None = None,
        meta: dict[str, Any] | None = None,
        finish_only_if_observed: bool = False,
    ) -> AsyncIterator[_TrajectoryTurn]:
        enabled = self._agent_trajectory_enabled(agent_id, agent_row)
        turn = _TrajectoryTurn(
            processor=self,
            agent_id=agent_id,
            thread_id=thread_id,
            enabled=enabled,
        )
        if enabled and thread_id and user_content is not None and request is not None:
            await self._aobserve_trajectory(
                agent_id=agent_id,
                thread_id=thread_id,
                chunk={
                    "type": "user",
                    "turn_id": (request.get("metadata") or {}).get("octop_turn_id"),
                    "content": user_content,
                    "source": source or "",
                },
                enabled=True,
            )
            running = self._chat_turns.get(thread_id)
            if (
                running
                and running.id == (request.get("metadata") or {}).get("octop_turn_id")
                and not running.announced
            ):
                running.announced = True
                await self._aobserve_trajectory(
                    agent_id=agent_id, thread_id=thread_id, chunk=running.event(), enabled=True
                )
            await self._observe_turn_start_context(
                agent_id=agent_id,
                thread_id=thread_id,
                request=request,
                meta=meta or {},
                phase="context",
                trajectory_enabled=True,
            )
        try:
            yield turn
        finally:
            if enabled and turn.thread_id and (not finish_only_if_observed or turn.observed):
                await self._afinish_trajectory(
                    thread_id=turn.thread_id,
                    usage=usage_tracker.usage if usage_tracker is not None else None,
                    enabled=True,
                )

    async def _atouch_thread_after_turn(self, thread_id: str, title_source: str | None) -> None:
        await self._offloop(self._touch_thread_after_turn, thread_id, title_source)

    async def _arecord_turn_usage(self, **kwargs: Any) -> None:
        await self._offloop(self._record_turn_usage, **kwargs)

    async def _observe_turn_start_context(
        self,
        *,
        agent_id: str,
        thread_id: str,
        request: dict[str, Any],
        meta: dict[str, Any],
        phase: Literal["system", "context"] = "context",
        trajectory_enabled: bool | None = None,
    ) -> None:
        """Emit SYSTEM / CONTEXT from harness injection sources of truth."""
        if trajectory_enabled is False:
            return
        if trajectory_enabled is None and not self._agent_trajectory_enabled(agent_id):
            return
        service = self._trajectory_service
        if service is None:
            return
        try:
            from octop.infra.history.trajectory.turn_context import (  # noqa: PLC0415
                build_turn_start_chunks,
                filter_turn_skill_names,
            )

            include_system = phase == "system" and not bool(
                await self._offloop(service.has_kind, thread_id, "system")
            )
            system_prompt = self._trajectory_system_prompt(agent_id) if phase == "system" else None
            skills: list[str] | None = None
            skills_filter_present = False
            mcp_names: list[str] | None = None
            workspace_files: list[tuple[str, str]] = []
            captures_model_system = False
            if phase == "context":
                skills_filter_present = "skills" in request or "skills" in meta
                turn_skills: list[str] | None = None
                if "skills" in request and isinstance(request.get("skills"), list):
                    turn_skills = [str(x) for x in request["skills"]]
                elif "skills" in meta and isinstance(meta.get("skills"), list):
                    turn_skills = [str(x) for x in meta["skills"]]
                enabled = await self._trajectory_enabled_skill_names(agent_id)
                if enabled is not None:
                    skills = filter_turn_skill_names(
                        enabled,
                        turn_skills=turn_skills,
                        skills_filter_present=skills_filter_present,
                    )
                mcp_names = _mcp_server_names(request.get("mcp_servers"))
                captures_model_system = self._captures_model_system_prompt(agent_id)
                if not captures_model_system:
                    workspace_files = [
                        (name, "") for name in await self._trajectory_workspace_files(agent_id)
                    ]
            for chunk in build_turn_start_chunks(
                include_system=include_system,
                system_prompt=system_prompt,
                workspace_files=workspace_files,
                skills=skills,
                mcp_servers=mcp_names,
                skills_filter_present=skills_filter_present,
            ):
                await self._aobserve_trajectory(
                    agent_id=agent_id,
                    thread_id=thread_id,
                    chunk=chunk,
                    enabled=True,
                )
            if phase == "context" and captures_model_system:
                self._clear_captured_system_prompt(agent_id, thread_id)
                self._pending_system_prompt.add(thread_id)
        except Exception:
            logger.exception(
                "trajectory turn-start context failed agent=%s thread=%s",
                agent_id,
                thread_id,
            )

    def _trajectory_system_prompt(self, agent_id: str) -> str | None:
        """Live harness config prompt — same string the graph was compiled with."""
        try:
            agent = self._agent_manager.get_agent(agent_id)
            prompt = getattr(getattr(agent, "_config", None), "system_prompt", None)
            if isinstance(prompt, str) and prompt.strip():
                return prompt
        except Exception:
            logger.debug(
                "trajectory live system_prompt unavailable agent=%s",
                agent_id,
                exc_info=True,
            )
        row = self._agent_repo.get(agent_id)
        if row is not None and isinstance(row.system_prompt, str) and row.system_prompt.strip():
            return row.system_prompt
        return None

    async def _trajectory_enabled_skill_names(self, agent_id: str) -> list[dict[str, str]] | None:
        """Enabled skills from harness catalog (SoT for prompt skill section)."""
        try:
            agent = self._agent_manager.get_agent(agent_id)
            summaries = await agent.list_skill_summaries()
        except Exception:
            logger.debug(
                "trajectory skill catalog unavailable agent=%s",
                agent_id,
                exc_info=True,
            )
            return None
        rows: list[dict[str, str]] = []
        seen: set[str] = set()
        for row in summaries:
            if not isinstance(row, dict) or not row.get("enabled", True):
                continue
            name = str(row.get("name") or row.get("slug") or "").strip()
            slug = str(row.get("slug") or "").strip()
            if not name or name in seen:
                continue
            seen.add(name)
            item = {"name": name}
            if slug:
                item["slug"] = slug
            rows.append(item)
        return rows

    def _captures_model_system_prompt(self, agent_id: str) -> bool:
        """True when this harness build records the system message it sent."""
        try:
            agent = self._agent_manager.get_agent(agent_id)
        except Exception:
            return False
        return callable(getattr(agent, "model_system_prompt", None))

    async def _trajectory_workspace_files(self, agent_id: str) -> list[str]:
        """Existing memory paths, for harness builds that do not capture the prompt."""
        from octop.infra.history.trajectory.turn_context import memory_file_order  # noqa: PLC0415

        workspace = harness_workspace_for_agent(self._agent_manager, agent_id)
        if workspace is None:
            return []
        out: list[str] = []
        for name in memory_file_order():
            try:
                exists = await workspace.aexists(name)
            except Exception:
                logger.debug(
                    "trajectory workspace exists failed agent=%s path=%s",
                    agent_id,
                    name,
                    exc_info=True,
                )
                continue
            if not exists:
                continue
            out.append(name)
        return out

    def _clear_captured_system_prompt(self, agent_id: str, thread_id: str) -> None:
        """Drop the previous turn's captured system message before this turn runs."""
        try:
            agent = self._agent_manager.get_agent(agent_id)
        except Exception:
            logger.debug(
                "trajectory system prompt clear skipped agent=%s",
                agent_id,
                exc_info=True,
            )
            return
        clear = getattr(agent, "clear_model_system_prompt", None)
        if callable(clear):
            clear(thread_id)

    def _sync_memory_prompt_trajectory(self, agent_id: str, thread_id: str) -> None:
        """Store the system message from this turn's model request."""
        if thread_id not in self._pending_system_prompt:
            return
        service = self._trajectory_service
        if service is None:
            return
        try:
            agent = self._agent_manager.get_agent(agent_id)
        except Exception:
            logger.debug(
                "trajectory system prompt agent unavailable agent=%s",
                agent_id,
                exc_info=True,
            )
            return
        reader = getattr(agent, "model_system_prompt", None)
        if not callable(reader):
            return
        text = reader(thread_id)
        if not isinstance(text, str) or not text.strip():
            return
        try:
            recorded = service.record_model_system_prompt(agent_id, thread_id, text)
        except Exception:
            logger.exception(
                "trajectory system prompt sync failed agent=%s thread=%s",
                agent_id,
                thread_id,
            )
            return
        if recorded:
            self._pending_system_prompt.discard(thread_id)
            self._clear_captured_system_prompt(agent_id, thread_id)

    # -- TeamProcessor (delegates to TeamManager) ------------------------------

    async def prepare_peer_session(self, call: PeerCall) -> PeerSession | None:
        return await self.teams.prepare_peer_session(call)

    async def record_peer_turn(
        self,
        call: PeerCall,
        thread_id: str,
        result: dict[str, Any],
    ) -> None:
        await self.teams.record_peer_turn(call, thread_id, result)

    def compose_followup(
        self,
        msg: InboxMessage,
        *,
        result_text: str | None,
        error_text: str | None,
    ) -> str:
        return self.teams.compose_followup(msg, result_text=result_text, error_text=error_text)

    async def on_reply(self, event: ReplyEvent) -> None:
        await self.teams.on_reply(event)

    async def _ensure_runtime_unless_cancel(self, agent_id: str, cmd: SlashCommand | None) -> None:
        """Load a cold running agent before slash, approval, or a live turn.

        ``/stop`` and ``/cancel`` only need the in-process turn table.
        """
        if cmd is not None and cmd.name in ("stop", "cancel"):
            return
        await self._agent_manager.ensure_expert_runtime(agent_id)

    def _slash_ctx(
        self,
        *,
        agent_id: str,
        user_id: int,
        channel_type: str,
        session_key: str,
        metadata: dict[str, Any] | None = None,
    ) -> SlashCtx:
        return build_slash_ctx(
            gateway=self._gateway,
            thread_registry=self._thread_registry,
            agent_repo=self._agent_repo,
            connector_repo=self._connector_repo,
            user_repo=self._user_repo,
            agent_manager=self._agent_manager,
            usage_repo=self._usage_repo,
            message_repo=self._thread_message_repo,
            agent_id=agent_id,
            user_id=user_id,
            channel_type=channel_type,
            session_key=session_key,
            metadata=metadata,
            paths=self._agent_manager.paths,
            default_timezone=self._agent_manager.octop_config.default_timezone,
        )

    async def _relay_im_approval(
        self,
        msg: InboundMessage,
        *,
        agent_id: str,
        user_id: int,
        channel_type: str,
        session_key: str,
        locale: str,
        command: SlashCommand | None = None,
        utterance: ApprovalUtterance | None = None,
    ) -> AsyncIterator[MessageEvent]:
        """Run an IM approval and bookkeep the resumed turn."""
        parked = self._chat_turns.get(self._thread_registry.get_bound_thread_id(session_key) or "")
        usage_tracker = parked.usage if parked and parked.paused else UsageTracker()
        slash_outcome = HitlSlashOutcome()
        turn_started = time.perf_counter()

        async def _finalize(
            thread_id: str, tracker: TurnHistoryTracker, *, completed: bool
        ) -> None:
            if completed:
                tracker.note_turn_duration(_elapsed_ms(turn_started))
            await self._complete_resumed_history(thread_id, tracker, completed=completed)

        ctx = self._slash_ctx(
            agent_id=agent_id,
            user_id=user_id,
            channel_type=channel_type,
            session_key=session_key,
            metadata=msg.metadata,
        )
        async with self.trajectory_turn(
            agent_id=agent_id,
            usage_tracker=usage_tracker,
            finish_only_if_observed=True,
        ) as traj:
            if command is not None:
                stream = self._hitl.iter_slash_resolution(
                    command,
                    ctx,
                    agent_manager=self._agent_manager,
                    locale=locale,
                    usage_tracker=usage_tracker,
                    outcome=slash_outcome,
                    history_finalize=_finalize,
                    member_hitl=self.teams.deliver_member_hitl,
                    chunk_observer=traj.thread_chunk_observer,
                )
            else:
                assert utterance is not None
                stream = self._hitl.iter_utterance_resolution(
                    utterance,
                    ctx,
                    agent_manager=self._agent_manager,
                    locale=locale,
                    usage_tracker=usage_tracker,
                    outcome=slash_outcome,
                    history_finalize=_finalize,
                    member_hitl=self.teams.deliver_member_hitl,
                    chunk_observer=traj.thread_chunk_observer,
                )
            try:
                async for ev in stream:
                    yield ev
            finally:
                await close_event_stream(stream)
        if not slash_outcome.completed_turn:
            return
        thread_id = self._thread_registry.get_bound_thread_id(session_key)
        if thread_id is None:
            thread_id = await self._thread_registry.get_or_create_by_key(
                session_key=session_key,
                agent_id=agent_id,
                user_id=user_id,
                channel_type=channel_type,
                channel_channel_id=msg.channel_id or None,
                channel_metadata=session_metadata_from_message(msg),
            )
        if thread_id:
            await self._atouch_thread_after_turn(thread_id, msg.text)
            if parked and parked.paused and parked.thread_id == thread_id:
                await self.finish_chat(thread_id, parked.id)
            elif usage_tracker.usage:
                await self._arecord_turn_usage(
                    agent_id=agent_id,
                    user_id=user_id,
                    thread_id=thread_id,
                    usage=usage_tracker.usage,
                )

    def _phrase_to_apply(
        self,
        text: str | None,
        *,
        session_key: str,
        agent_id: str,
        user_id: int,
    ) -> ApprovalUtterance | None:
        """Whole-message approval reply, or a reset while a bypass is active."""
        utterance = match_approval_utterance(text)
        if utterance is None:
            return None
        pending = self._hitl.owned_tool_approval(
            session_key,
            agent_id=agent_id,
            user_id=user_id,
        )
        if utterance.kind == "reset":
            if pending is not None:
                return utterance
            bound = self._thread_registry.get_bound_thread_id(session_key)
            if not isinstance(bound, str) or not bound.strip():
                return None
            if self._hitl.session_policies.get(bound).mode == "ask":
                return None
            return utterance
        if pending is None:
            return None
        return utterance

    def _reset_thread_ids(
        self,
        *,
        session_key: str,
        agent_id: str,
        user_id: int,
    ) -> tuple[list[str], bool]:
        record = self._hitl.owned_tool_approval(
            session_key,
            agent_id=agent_id,
            user_id=user_id,
        )
        thread_ids: list[str] = []
        if record is not None:
            for thread_id in (record.thread_id, record.resume_thread_id):
                if isinstance(thread_id, str) and thread_id.strip() and thread_id not in thread_ids:
                    thread_ids.append(thread_id.strip())
        bound = self._thread_registry.get_bound_thread_id(session_key)
        if isinstance(bound, str) and bound.strip() and bound not in thread_ids:
            thread_ids.append(bound.strip())
        return thread_ids, record is not None

    async def _iter_applied_phrase(
        self,
        msg: InboundMessage,
        *,
        phrase: ApprovalUtterance,
        agent_id: str,
        user_id: int,
        channel_type: str,
        session_key: str,
        locale: str,
    ) -> AsyncIterator[MessageEvent]:
        if phrase.kind == "reset":
            thread_ids, pending = self._reset_thread_ids(
                session_key=session_key,
                agent_id=agent_id,
                user_id=user_id,
            )
            self._hitl.clear_bypass(thread_ids)
            async for ev in self._hitl.iter_reset_notice(locale=locale, pending=pending):
                yield ev
            return
        async for ev in self._relay_im_approval(
            msg,
            agent_id=agent_id,
            user_id=user_id,
            channel_type=channel_type,
            session_key=session_key,
            locale=locale,
            utterance=phrase,
        ):
            yield ev

    @staticmethod
    def _model_ref_from_meta(
        thread_model: str | None,
        meta: dict[str, Any] | None,
        sticky_model: str | None = None,
    ) -> str | None:
        meta_model = (meta or {}).get("model")
        # Explicit composer choice wins, followed by its persisted conversation
        # value. The legacy /model override remains supported at lower priority.
        model_ref = meta_model or sticky_model or thread_model
        if isinstance(model_ref, str):
            stripped = model_ref.strip()
            return stripped or None
        return None

    def _resolve_harness_model(
        self,
        agent_id: str,
        thread_id: str,
        meta: dict[str, Any] | None,
        *,
        needs_multimodal: bool,
        user_id: int = 0,
    ) -> str | None:
        return self._resolve_harness_model_route(
            agent_id,
            thread_id,
            meta,
            needs_multimodal=needs_multimodal,
            user_id=user_id,
        ).model_ref

    def _resolve_harness_model_route(
        self,
        agent_id: str,
        thread_id: str,
        meta: dict[str, Any] | None,
        *,
        needs_multimodal: bool,
        user_id: int = 0,
    ) -> _ResolvedModelRoute:
        """Per-turn ``model`` for harness requests.

        - Expert AUTO (no ``default_model`` on row): omit ``model`` → harness routes.
        - Expert default set: pass default (or slash/thread / dashboard override).
        - Stale overrides (deleted / disabled catalog refs) are dropped so routing
          falls through to a usable expert default or harness AUTO.
        - When a model is passed and the turn needs vision, upgrade to a vision ref.
        """
        providers = self._agent_manager.providers
        thread_model = self._agent_manager.get_thread_model(agent_id, thread_id)
        thread_row = self._thread_registry.get_thread(thread_id)
        model_ref = self._model_ref_from_meta(
            thread_model,
            meta,
            thread_row.model_ref if thread_row is not None else None,
        )
        automatic = False
        if model_ref and not providers.is_model_ref_usable(model_ref):
            if not (meta and isinstance(meta.get("model"), str) and meta.get("model", "").strip()):
                self._agent_manager.clear_thread_model(agent_id, thread_id)
            model_ref = None
        if model_ref and not self._agent_manager.model_ref_allowed_for_user(user_id, model_ref):
            if not (meta and isinstance(meta.get("model"), str) and meta.get("model", "").strip()):
                self._agent_manager.clear_thread_model(agent_id, thread_id)
            model_ref = None
        if not model_ref:
            row = self._agent_repo.get(agent_id)
            if row is not None:
                model_ref = providers.resolve_explicit_default_model(
                    row,
                    self._agent_manager.get_config(agent_id),
                )
                if model_ref and not self._agent_manager.model_ref_allowed_for_user(
                    user_id,
                    model_ref,
                ):
                    model_ref = None
        if not model_ref:
            user_row = self._user_repo.get(user_id)
            preferred = get_preferred_model_from_json(
                user_row.preferences_json if user_row is not None else None
            )
            if (
                preferred
                and self._agent_manager.is_auto_route_model_available(preferred)
                and self._agent_manager.model_ref_allowed_for_user(user_id, preferred)
            ):
                model_ref = preferred
                automatic = True
        if not model_ref:
            try:
                fallback = self._agent_manager.resolve_fallback_model_ref(user_id=user_id)
            except TypeError:
                fallback = self._agent_manager.resolve_fallback_model_ref()
            candidate = fallback.strip() if isinstance(fallback, str) and fallback.strip() else None
            if candidate and self._agent_manager.model_ref_allowed_for_user(user_id, candidate):
                model_ref = candidate
                automatic = True
        if not model_ref:
            list_candidates = getattr(providers, "list_auto_route_candidates", None)
            catalog = list_candidates(needs_multimodal=False) if callable(list_candidates) else None
            if isinstance(catalog, list) and catalog:
                has_allowed = any(
                    self._agent_manager.model_ref_allowed_for_user(
                        user_id, str(getattr(item, "ref", ""))
                    )
                    for item in catalog
                )
                if not has_allowed:
                    raise OctopError(
                        ErrorCode.FORBIDDEN,
                        "no models are accessible to this user",
                    )
                # Authorized models exist in catalog, but fallback/health yielded none
                # (e.g. all granted models are circuit-broken): fail closed instead of
                # passing model=None to unfiltered HarnessAgentConfig.default_model.
                raise OctopError(
                    ErrorCode.AGENT_FAILED,
                    "no healthy authorized model is currently available",
                )
            return _ResolvedModelRoute(None, automatic=True)
        if needs_multimodal:
            try:
                resolved = providers.resolve_model_for_multimodal_turn(
                    model_ref,
                    needs_multimodal=needs_multimodal,
                    allowed=lambda ref: self._agent_manager.model_ref_allowed_for_user(
                        user_id, ref
                    ),
                )
            except TypeError:
                resolved = providers.resolve_model_for_multimodal_turn(
                    model_ref,
                    needs_multimodal=needs_multimodal,
                )
                if resolved and not self._agent_manager.model_ref_allowed_for_user(
                    user_id, resolved
                ):
                    resolved = model_ref
        else:
            resolved = providers.resolve_model_for_multimodal_turn(
                model_ref,
                needs_multimodal=needs_multimodal,
            )
        if resolved != model_ref:
            automatic = True
        return _ResolvedModelRoute(resolved, automatic=automatic)

    def _resolve_reasoning_overrides(
        self,
        *,
        user_id: int,
        thread_id: str,
        model_ref: str | None,
        meta: dict[str, Any] | None,
    ) -> dict[str, Any]:
        if not model_ref:
            return {}
        capability = self._agent_manager.providers.get_model_reasoning_capability(model_ref)
        if capability is None:
            return {}
        thread = self._thread_registry.get_thread(thread_id)
        user_row = self._user_repo.get(user_id)
        user_prefs = get_model_reasoning_from_json(
            user_row.preferences_json if user_row is not None else None
        )
        user_pref = user_prefs.get(model_ref)
        raw_mode = (meta or {}).get("reasoning_mode")
        raw_effort = (meta or {}).get("reasoning_effort")
        mode = (
            str(raw_mode)
            if raw_mode in ("auto", "enabled", "disabled")
            else thread.reasoning_mode
            if thread is not None and thread.reasoning_mode
            else user_pref.mode
            if user_pref is not None
            else None
        )
        effort = (
            str(raw_effort).strip().lower()
            if isinstance(raw_effort, str) and raw_effort.strip()
            else thread.reasoning_effort
            if thread is not None and thread.reasoning_effort
            else user_pref.effort
            if user_pref is not None
            else None
        )
        return reasoning_request_parameters(capability, mode=mode, effort=effort)

    # -- IM channel entry (MessageEvent stream) --------------------------------

    async def __call__(self, msg: InboundMessage) -> AsyncIterator[MessageEvent]:
        from octop.infra.metrics import METRICS  # noqa: PLC0415

        METRICS.inc("messages_total")

        agent_id = msg.tenant_id or ""
        if not agent_id:
            yield MessageEvent.error_event("No agent (tenant_id) specified")
            yield MessageEvent.completed()
            return

        channel_media = None
        resolve = self._resolve_channel_media
        if resolve is not None and not ThreadRegistry.is_virtual_channel(msg.channel_type):
            channel_media = resolve(msg)
            if channel_media is None:
                logger.warning("Dropped IM message outside the current channel lease")
                yield MessageEvent.completed()
                return

        agent_row = self._agent_repo.get(agent_id)
        user_id = resolve_user_id_for_message(
            msg,
            agent_owner_id=agent_row.user_id if agent_row is not None else None,
        )
        session_key = session_key_from_message(msg, agent_id=agent_id)
        channel_type = msg.channel_type or "unknown"
        im_meta = session_metadata_from_message(msg)

        cmd = parse_slash(msg.text)
        locale = resolve_user_locale(
            user_repo=self._user_repo,
            user_id=user_id,
            channel_type=channel_type,
            metadata=msg.metadata,
        )
        if cmd is None:
            numbered = self._hitl.numeric_approval_command(
                msg.text,
                session_key,
                agent_id=agent_id,
                user_id=user_id,
            )
            if numbered is not None:
                cmd = parse_slash(numbered)
        if cmd is not None and cmd.name in HITL_APPROVAL_COMMANDS:
            try:
                await self._ensure_runtime_unless_cancel(agent_id, cmd)
            except OctopError as exc:
                if exc.code != ErrorCode.AGENT_NOT_FOUND:
                    raise
                from octop.i18n import tr  # noqa: PLC0415

                yield MessageEvent.error_event(tr("channel.agent_deleted", locale))
                yield MessageEvent.completed()
                return
            async for ev in self._relay_im_approval(
                msg,
                agent_id=agent_id,
                user_id=user_id,
                channel_type=channel_type,
                session_key=session_key,
                locale=locale,
                command=cmd,
            ):
                yield ev
            yield MessageEvent.completed()
            return

        # An open ``ask_user_question`` pause turns the user's next message into
        # the answer for that paused turn instead of starting a new one.
        if cmd is None and msg.text.strip():
            active_thread_id = _inbound_thread_id(msg) or self._thread_registry.get_bound_thread_id(
                session_key
            )
            msg_meta = msg.metadata if isinstance(msg.metadata, dict) else {}
            interaction = msg_meta.get("interaction")
            is_card_callback = isinstance(interaction, dict) or bool(
                msg_meta.get("octop_hitl_card_callback")
            )
            if is_card_callback:
                card_req_id = str(
                    (interaction.get("request_id") if isinstance(interaction, dict) else None)
                    or msg_meta.get("octop_hitl_request_id")
                    or ""
                ).strip()
                ask_record, stale_card = self._hitl.resolve_ask_card_callback(
                    session_key,
                    request_id=card_req_id,
                    agent_id=agent_id,
                    user_id=user_id,
                    thread_id=active_thread_id,
                )
                if stale_card:
                    from octop.i18n.domains.slash import tr as slash_tr  # noqa: PLC0415

                    yield MessageEvent.text(slash_tr("hitl.expired", locale))
                    yield MessageEvent.completed()
                    return
            else:
                ask_record = self._hitl.resolve_ask_pending(
                    session_key,
                    agent_id=agent_id,
                    user_id=user_id,
                    thread_id=active_thread_id,
                )
            if ask_record is not None:
                parked = self._chat_turns.get(ask_record.thread_id)
                usage_tracker = parked.usage if parked and parked.paused else UsageTracker()
                history_tracker = TurnHistoryTracker.from_request({})
                answer_outcome = HitlAnswerOutcome()
                async with self.trajectory_turn(
                    agent_id=agent_id,
                    thread_id=ask_record.thread_id,
                    agent_row=agent_row,
                    usage_tracker=usage_tracker,
                    finish_only_if_observed=True,
                ) as traj:
                    answer_stream = self._hitl.iter_answer_resolution(
                        ask_record,
                        msg.text,
                        agent_manager=self._agent_manager,
                        locale=locale,
                        usage_tracker=usage_tracker,
                        history_tracker=history_tracker,
                        outcome=answer_outcome,
                        member_hitl=self.teams.deliver_member_hitl,
                        chunk_observer=traj.chunk_observer,
                    )
                    try:
                        async for ev in answer_stream:
                            yield ev
                    finally:
                        await close_event_stream(answer_stream)
                if answer_outcome.completed_turn:
                    await self._atouch_thread_after_turn(ask_record.thread_id, msg.text)
                    if parked and parked.paused:
                        await self.finish_chat(ask_record.thread_id, parked.id)
                    elif usage_tracker.usage:
                        await self._arecord_turn_usage(
                            agent_id=agent_id,
                            user_id=user_id,
                            thread_id=ask_record.thread_id,
                            usage=usage_tracker.usage,
                        )
                    await self._record_turn_history(ask_record.thread_id, history_tracker, agent_id)
                yield MessageEvent.completed()
                return

            phrase = self._phrase_to_apply(
                msg.text,
                session_key=session_key,
                agent_id=agent_id,
                user_id=user_id,
            )
            if phrase is not None:
                async for ev in self._iter_applied_phrase(
                    msg,
                    phrase=phrase,
                    agent_id=agent_id,
                    user_id=user_id,
                    channel_type=channel_type,
                    session_key=session_key,
                    locale=locale,
                ):
                    yield ev
                yield MessageEvent.completed()
                return

        if cmd is not None and cmd.name in ("stop", "cancel"):
            bound = self._thread_registry.get_bound_thread_id(session_key)
            if isinstance(bound, str) and bound:
                self._cancel_scheduled_run(bound, agent_id)

        if cmd is not None:
            try:
                await self._ensure_runtime_unless_cancel(agent_id, cmd)
            except OctopError as exc:
                if exc.code != ErrorCode.AGENT_NOT_FOUND:
                    raise
                from octop.i18n import tr  # noqa: PLC0415

                yield MessageEvent.error_event(tr("channel.agent_deleted", locale))
                yield MessageEvent.completed()
                return
            previous_thread_id = self._thread_registry.get_bound_thread_id(session_key)
            sink = _MessageEventSink()
            handled = await self._dispatcher.handle(
                cmd,
                self._slash_ctx(
                    agent_id=agent_id,
                    user_id=user_id,
                    channel_type=channel_type,
                    session_key=session_key,
                    metadata=msg.metadata,
                ),
                sink,
            )
            if handled and cmd.name in ("new", "stop", "cancel"):
                self._hitl.expire_pending_for_session(
                    session_key,
                    agent_id=agent_id,
                    user_id=user_id,
                )
                if isinstance(previous_thread_id, str) and previous_thread_id:
                    self.teams.cancel_member_hitl(previous_thread_id)
            for ev in sink.events:
                yield ev
            if handled:
                yield MessageEvent.completed()
                return

        if cmd is None and msg.text.strip() and self._gateway is not None:
            from octop.infra.gateway.install_welcome import (  # noqa: PLC0415
                welcome_reply_for_inbound,
            )

            if (
                not ThreadRegistry.is_virtual_channel(channel_type)
                and chat_type_from_message(msg) != ThreadRegistry.CHAT_TYPE_GROUP
            ):
                welcome_text = await welcome_reply_for_inbound(self._gateway, msg)
                if welcome_text:
                    yield MessageEvent.text(welcome_text)

        thread_id = await self._thread_registry.get_or_create_by_key(
            session_key=session_key,
            agent_id=agent_id,
            user_id=user_id,
            channel_type=channel_type,
            channel_channel_id=msg.channel_id or None,
            channel_metadata=im_meta,
        )
        self._schedule_auto_thread_title(thread_id, msg.text, user_id=user_id)
        executions = self._session_executions()
        if executions is not None and executions.blocks_input(thread_id):
            from octop.i18n import tr  # noqa: PLC0415

            if cmd is not None and cmd.name in ("stop", "cancel"):
                self._cancel_scheduled_run(thread_id, agent_id)
                yield MessageEvent.text(tr("cron.session.cancelled", locale))
                yield MessageEvent.completed()
                return
            yield MessageEvent.text(tr("cron.session.busy", locale))
            yield MessageEvent.completed()
            return

        try:
            await self._agent_manager.ensure_expert_runtime(agent_id)
        except OctopError as exc:
            if exc.code != ErrorCode.AGENT_NOT_FOUND:
                raise
            from octop.i18n import tr  # noqa: PLC0415

            yield MessageEvent.error_event(tr("channel.agent_deleted", locale))
            yield MessageEvent.completed()
            return
        media_backend = media_backend_for_agent(self._agent_manager, agent_id)
        if channel_media is not None and resolve is not None:
            if resolve(msg) is not channel_media:
                yield MessageEvent.completed()
                return

            def current() -> bool:
                return (
                    resolve(msg) is channel_media
                    and media_backend is not None
                    and harness_workspace_for_agent(self._agent_manager, agent_id)
                    is media_backend._workspace
                )

            try:
                await channel_media.promote(msg, media_backend, current=current)
            except Exception:
                logger.warning("IM attachment transfer failed", exc_info=True)
                yield MessageEvent.error_event(attachment_media_unavailable(locale))
                yield MessageEvent.completed()
                return
        content = await build_content_from_message(
            msg,
            media_backend=media_backend,
            locale=locale,
        )
        yield MessageEvent.typing()
        turn_started = time.perf_counter()
        stream_ok = False
        hitl_paused = False
        failure_saved = False
        turn = await self._begin_chat(agent_id, thread_id, user_id)
        im_turn = bool(msg.channel_type) and not ThreadRegistry.is_virtual_channel(channel_type)
        usage_tracker = turn.usage
        history_tracker = TurnHistoryTracker.from_request({})
        projection_state = StreamProjectionState()
        try:
            model_route = self._resolve_harness_model_route(
                agent_id,
                thread_id,
                None,
                user_id=user_id,
                needs_multimodal=content_blocks_need_vision(content),
            )
            model_ref = model_route.model_ref
            reasoning_overrides = self._resolve_reasoning_overrides(
                user_id=user_id,
                thread_id=thread_id,
                model_ref=model_ref,
                meta=None,
            )
            resolved_mcp = await self._resolve_turn_mcp_servers(
                agent_id=agent_id,
                user_id=user_id,
                explicit=None,
                apply_defaults=True,
                raise_on_failure=False,
            )
            mcp_servers = resolved_mcp.harness if resolved_mcp is not None else None
            shown_mcp = resolved_mcp.shown if resolved_mcp is not None else None
            message_kwargs: dict[str, Any] = {}
            attachments = inbound_attachments_from_parts(msg.content)
            if attachments:
                message_kwargs[INBOUND_ATTACHMENTS_KEY] = attachments
            if mcp_servers:
                from octop.infra.gateway.process.message_keys import (  # noqa: PLC0415
                    COMPOSER_CTX_KEY,
                    build_composer_context,
                )

                row = self._agent_repo.get(agent_id)
                default_model = (row.default_model if row is not None else None) or None
                composer = build_composer_context(
                    mcp_servers=shown_mcp,
                    skills=None,
                    target_agent_ids=None,
                    model_ref=model_ref,
                    default_model=default_model,
                )
                if composer:
                    message_kwargs[COMPOSER_CTX_KEY] = composer
            request = build_harness_request(
                thread_id=thread_id,
                user_id=user_id,
                agent_id=agent_id,
                session_key=session_key,
                source=f"{msg.channel_type}/{msg.channel_id}",
                message_id=f"im:{turn.id}" if im_turn else None,
                allowed_tools=getattr(msg, "allowed_tools", None),
                content=content,
                model=model_ref,
                auto_route=model_route.automatic,
                message_kwargs=message_kwargs or None,
                reasoning_overrides=reasoning_overrides,
                api_user_id=conversation_api_user_id(msg),
            )
            self.teams.stamp_host_runtime(request, agent_id)
            knowledge_ids = self._attach_turn_knowledge_config(
                request,
                user_id=user_id,
                is_admin=False,
                explicit_ids=None,
                locale=locale,
                agent_id=agent_id,
            )
            from octop.infra.gateway.process.message_keys import (  # noqa: PLC0415
                stamp_composer_fields,
            )

            stamp_composer_fields(request, knowledge_base_ids=knowledge_ids)
            request = self._stamp_turn_conversation_mode(
                request,
                agent_id=agent_id,
                thread_id=thread_id,
                meta=None,
                user_text=msg.text,
                mcp_servers=mcp_servers,
                locale=locale,
            )
            turn.bind(request)
            history_tracker = TurnHistoryTracker.from_request(request)
            if im_turn:
                # The final projection carries this same user message ID and
                # append_if_ready skips it, even when the reply is interrupted.
                await self._append_history(thread_id, history_tracker)
                # Surface untitled threads and move old conversations into the
                # first page before clients refetch their thread lists.
                try:
                    await self._offloop(self._thread_registry.touch_last_active, thread_id)
                except Exception:
                    logger.warning("Failed to touch IM thread %s", thread_id, exc_info=True)
                await self._notify_im_thread(turn, active=True)
            self._mark_care_replied(
                agent_id=agent_id,
                thread_id=thread_id,
                history_tracker=history_tracker,
            )
            async with self.trajectory_turn(
                agent_id=agent_id,
                thread_id=thread_id,
                agent_row=agent_row,
                usage_tracker=usage_tracker,
                user_content=msg.text or "",
                source=channel_type,
                request=request,
            ) as traj:

                async def observe_im(chunk: dict[str, Any]) -> None:
                    if chunk.get("type") == "token":
                        turn.recovery["sent_partial"] = True
                    elif chunk.get("type") == "state_update" and chunk.get("node") == "model":
                        turn.recovery.pop("sent_partial", None)
                    elif chunk.get("type") == "turn.retrying":
                        turn.progress(chunk)
                        await self._turn_progress(turn)
                    await traj.observe(chunk)

                turn_stream = project_stream(
                    self._agent_manager,
                    agent_id,
                    request,
                    media_backend=media_backend,
                    usage_tracker=usage_tracker,
                    history_tracker=history_tracker,
                    locale=locale,
                    projection_state=projection_state,
                    hitl_coordinator=self._hitl,
                    hitl_ctx=HitlStreamContext(
                        thread_id=thread_id,
                        agent_id=agent_id,
                        user_id=user_id,
                        session_key=session_key,
                        channel_type=channel_type,
                    ),
                    chunk_observer=observe_im,
                )
                try:
                    async for ev in turn_stream:
                        yield ev
                finally:
                    await close_event_stream(turn_stream)
                stream_ok = True
                hitl_paused = projection_state.hitl_paused
                if hitl_paused:
                    await self.finish_chat(thread_id, turn.id, paused=True)
        except Exception as exc:
            await self.finish_chat(thread_id, turn.id, exc)
            await self._record_stream_error(
                user_id=user_id, agent_id=agent_id, thread_id=thread_id, exc=exc
            )
            message, error_code = _stream_error(exc, locale)
            if error_code:
                message = f"[{error_code}] {message}"
            history_tracker.observe(
                {
                    "type": "error",
                    "message": message,
                    **({"error_code": error_code} if error_code else {}),
                }
            )
            await self._persist_incomplete_turn(thread_id, history_tracker, title_source=msg.text)
            failure_saved = True
            yield MessageEvent.error_event(message)
        else:
            if stream_ok and not hitl_paused:
                history_tracker.note_turn_duration(_elapsed_ms(turn_started))
                await self._atouch_thread_after_turn(thread_id, msg.text)
                await self.finish_chat(thread_id, turn.id, paused=turn.paused)
                await self._record_turn_history(thread_id, history_tracker, agent_id)
                hint = self._plan_ready_hint(thread_id, locale)
                if hint:
                    yield MessageEvent(
                        type=MessageEventType.MESSAGE,
                        content=[TextContent(text=hint)],
                    )
        finally:
            try:
                if not failure_saved and (not stream_ok and not hitl_paused):
                    if not turn.finished:
                        turn.stopped = True
                        await self.finish_chat(thread_id, turn.id)
                    discard_agent_file_changes(self._agent_manager, agent_id, thread_id)
                    await self._persist_incomplete_turn(
                        thread_id, history_tracker, title_source=msg.text
                    )
            finally:
                if im_turn:
                    await self._notify_im_thread(turn, active=False)
        yield MessageEvent.completed()

    async def _notify_im_thread(self, turn: ChatTurn, *, active: bool) -> None:
        """Invalidate the owner's dashboard without forwarding private IM content."""
        hub = getattr(self._gateway, "ws_hub", None)
        if hub is None:
            return
        try:
            if active:
                hub.mark_im_turn_active(turn.thread_id, turn.id)
            else:
                hub.mark_im_turn_idle(turn.thread_id, turn.id)
            async with asyncio.timeout(1):
                await hub.push_to_user(
                    turn.user_id,
                    {
                        "type": "im.thread_changed",
                        "thread_id": turn.thread_id,
                        "agent_id": turn.agent_id,
                    },
                )
        except Exception:
            logger.debug("IM dashboard refresh failed thread=%s", turn.thread_id, exc_info=True)

    def _session_executions(self) -> Any:
        from octop.infra.gateway.session_execution import SessionExecutionRegistry  # noqa: PLC0415

        candidate = getattr(self._gateway, "session_executions", None)
        if isinstance(candidate, SessionExecutionRegistry):
            return candidate
        return None

    def _cancel_scheduled_run(self, thread_id: str, agent_id: str) -> None:
        executions = self._session_executions()
        if executions is not None:
            executions.cancel(thread_id)
        self._agent_manager.cancel_stream(agent_id, thread_id)

    def _scheduled_occupancy_notice(self, thread_id: str, locale: str) -> str | None:
        executions = self._session_executions()
        if executions is None or not executions.blocks_input(thread_id):
            return None
        from octop.i18n import tr  # noqa: PLC0415

        return tr("cron.session.busy", locale)

    def cancel_agent_stream(self, agent_id: str, thread_id: str) -> None:
        """Signal the harness to stop the active stream (mid-turn steer preemption).

        The stream iterator ends cleanly (no error chunk); state stays at the
        last completed superstep checkpoint.
        """
        if self._agent_manager is not None:
            self._agent_manager.cancel_stream(agent_id, thread_id)

    # -- Raw harness-chunk stream (Dashboard WS, etc.) -------------------------
    # IM channels (DingTalk, Feishu, …) stream via __call__ → MessageEvent instead.

    async def _begin_chat(
        self, agent_id: str, thread_id: str, user_id: int, *, turn_id: str = "", resume: str = ""
    ) -> ChatTurn:
        active = self._chat_turns.get(thread_id)
        if active is not None and active.id == turn_id:
            return active
        row = (
            await self._offloop(self._thread_registry.get_thread, thread_id)
            if hasattr(self._thread_registry, "get_thread")
            else None
        )
        expected = getattr(row, "last_turn_json", None)
        turn = ChatTurn(
            turn_id or new_ulid(),
            agent_id,
            thread_id,
            user_id,
            expected if isinstance(expected, str) else None,
        )
        if resume:
            import json

            previous = json.loads(turn.expected or "{}")
            if (
                active
                or previous.get("id") != resume
                or previous.get("_owner") != user_id
                or not previous.get("can_resume")
                or not previous.get("_checkpoint")
            ):
                raise ValueError("No matching resumable turn")
            turn.recovery.update(
                resume_checkpoint=previous["_checkpoint"], resume_scope=previous.get("_scope")
            )
            turn.usage.explicit_only = True
            turn.result["resume_of_turn_id"] = resume
        self._chat_turns[thread_id] = turn
        try:
            await self._turn_progress(turn, emit=bool(resume))
        except BaseException:
            self._chat_turns.pop(thread_id, None)
            raise
        return turn

    async def _turn_progress(self, turn: ChatTurn, *, emit: bool = True) -> None:
        save = getattr(self._thread_registry, "save_turn", None)
        if callable(save):
            data = turn.encode()
            if await self._offloop(save, turn.thread_id, turn.id, data, turn.expected) is False:
                raise ValueError("Thread changed while processing turn")
            turn.expected = data
        if not emit:
            return
        await self._aobserve_trajectory(
            agent_id=turn.agent_id, thread_id=turn.thread_id, chunk=turn.event()
        )

    def mark_turn_stopped(self, thread_id: str) -> None:
        turn = self._chat_turns.get(thread_id)
        if turn:
            turn.stopped = True
            turn.recovery["stopped"] = True

    async def finish_chat(
        self, thread_id: str, turn_id: str, error: Exception | None = None, *, paused: bool = False
    ) -> dict[str, Any] | None:
        turn = self._chat_turns.get(thread_id)
        if not turn or turn.id != turn_id or turn.finished:
            return None
        if paused and error is None and not turn.stopped:
            turn.paused = True
            turn.result["phase"] = "waiting_approval"
            await self._turn_progress(turn)
        else:
            turn.finish(error)
            self._chat_turns.pop(thread_id, None)
            if self._usage_repo is not None and turn.expected is not None:
                await self._arecord_turn_usage(
                    agent_id=turn.agent_id,
                    thread_id=thread_id,
                    user_id=turn.user_id,
                    usage=turn.usage.usage,
                    outcome=turn.result,
                    expected_turn=turn.expected,
                )
                await self._aobserve_trajectory(
                    agent_id=turn.agent_id, thread_id=thread_id, chunk=turn.event()
                )
            else:
                await self._turn_progress(turn)
                if turn.usage.usage:
                    await self._arecord_turn_usage(
                        agent_id=turn.agent_id,
                        thread_id=thread_id,
                        user_id=turn.user_id,
                        usage=turn.usage.usage,
                    )
        # A stopped, failed or paused turn never reaches the middleware's
        # after_agent, which would leave the desktop takeover banner up.
        await asyncio.to_thread(ACTIVITY.finish, thread_id)
        return dict(turn.event()["result"])

    async def iter_turn_chunks(self, msg: InboundMessage) -> AsyncIterator[dict[str, Any]]:
        """Run one agent turn and yield harness-native stream chunks.

        For transports that consume the dashboard chunk protocol (``token``,
        ``tool_result``, ``attachment``, ``done``, …) without going through
        octop-gateway :class:`MessageEvent` batching.

        IM channels use :meth:`__call__` → ``project_stream`` → ``MessageEvent``
        (e.g. DingTalk ``BaseChannel.handle_inbound``).
        """
        from octop.infra.metrics import METRICS  # noqa: PLC0415

        METRICS.inc("messages_total")

        agent_id = msg.tenant_id or ""
        if not agent_id:
            yield {"type": "error", "message": "No agent (tenant_id) specified"}
            yield {"type": "done"}
            return

        agent_row = self._agent_repo.get(agent_id)
        ws_row = (
            self._agent_manager.get_workspace_row(agent_id)
            if agent_row is None and hasattr(self._agent_manager, "get_workspace_row")
            else None
        )
        from octop.infra.agents.project_runtime import (  # noqa: PLC0415
            parse_ungrouped_runtime_user_id,
        )

        owner_id = (
            agent_row.user_id
            if agent_row is not None
            else (
                ws_row.user_id if ws_row is not None else parse_ungrouped_runtime_user_id(agent_id)
            )
        )
        team_host = is_team_agent(agent_row)
        user_id = resolve_user_id_for_message(
            msg,
            agent_owner_id=owner_id,
        )
        session_key = session_key_from_message(msg, agent_id=agent_id)
        channel_type = msg.channel_type or "unknown"
        im_meta = session_metadata_from_message(msg)
        meta = msg.metadata or {}
        locale = resolve_user_locale(
            user_repo=self._user_repo,
            user_id=user_id,
            channel_type=channel_type,
            metadata=meta,
        )
        cmd = parse_slash(msg.text)
        if cmd is not None and cmd.name in HITL_APPROVAL_COMMANDS:
            await self._ensure_runtime_unless_cancel(agent_id, cmd)
            parked = self._chat_turns.get(
                self._thread_registry.get_bound_thread_id(session_key) or ""
            )
            usage_tracker = parked.usage if parked and parked.paused else UsageTracker()
            slash_outcome = HitlSlashOutcome()
            slash_stream = self._hitl.iter_slash_resolution(
                cmd,
                self._slash_ctx(
                    agent_id=agent_id,
                    user_id=user_id,
                    channel_type=channel_type,
                    session_key=session_key,
                    metadata=meta,
                ),
                agent_manager=self._agent_manager,
                locale=locale,
                usage_tracker=usage_tracker,
                outcome=slash_outcome,
                history_finalize=self._complete_resumed_history,
                member_hitl=self.teams.deliver_member_hitl,
            )
            try:
                async for ev in slash_stream:
                    for frame in message_event_to_cli_chunks(ev):
                        yield _maybe_stamp_team_host(frame, agent_id, team_host)
            finally:
                await close_event_stream(slash_stream)
            thread_id = self._thread_registry.get_bound_thread_id(session_key)
            if thread_id is None:
                thread_id = await self._thread_registry.get_or_create_by_key(
                    session_key=session_key,
                    agent_id=agent_id,
                    user_id=user_id,
                    channel_type=channel_type,
                    channel_channel_id=msg.channel_id or None,
                    channel_metadata=im_meta,
                )
            if slash_outcome.completed_turn and thread_id:
                await self._atouch_thread_after_turn(thread_id, msg.text)
                if parked and parked.paused and parked.thread_id == thread_id:
                    await self.finish_chat(thread_id, parked.id)
                elif usage_tracker.usage:
                    await self._arecord_turn_usage(
                        agent_id=agent_id,
                        user_id=user_id,
                        thread_id=thread_id,
                        usage=usage_tracker.usage,
                    )
            yield _maybe_stamp_team_host(
                self._done_chunk(thread_id) if thread_id else {"type": "done"},
                agent_id,
                team_host,
            )
            return

        if cmd is None and bool(msg.text and msg.text.strip()):
            ask_record = self._hitl.resolve_ask_pending(
                session_key,
                agent_id=agent_id,
                user_id=user_id,
                thread_id=_inbound_thread_id(msg),
            )
            if ask_record is not None:
                parked = self._chat_turns.get(ask_record.thread_id)
                usage_tracker = parked.usage if parked and parked.paused else UsageTracker()
                history_tracker = TurnHistoryTracker.from_request({})
                answer_outcome = HitlAnswerOutcome()
                async for ev in self._hitl.iter_answer_resolution(
                    ask_record,
                    msg.text,
                    agent_manager=self._agent_manager,
                    locale=locale,
                    usage_tracker=usage_tracker,
                    history_tracker=history_tracker,
                    outcome=answer_outcome,
                    member_hitl=self.teams.deliver_member_hitl,
                ):
                    for frame in message_event_to_cli_chunks(ev):
                        yield _maybe_stamp_team_host(frame, agent_id, team_host)
                if answer_outcome.completed_turn:
                    await self._atouch_thread_after_turn(ask_record.thread_id, msg.text)
                    if parked and parked.paused:
                        await self.finish_chat(ask_record.thread_id, parked.id)
                    elif usage_tracker.usage:
                        await self._arecord_turn_usage(
                            agent_id=agent_id,
                            user_id=user_id,
                            thread_id=ask_record.thread_id,
                            usage=usage_tracker.usage,
                        )
                    await self._record_turn_history(ask_record.thread_id, history_tracker, agent_id)
                yield _maybe_stamp_team_host(
                    self._done_chunk(ask_record.thread_id),
                    agent_id,
                    team_host,
                )
                return

            phrase = self._phrase_to_apply(
                msg.text,
                session_key=session_key,
                agent_id=agent_id,
                user_id=user_id,
            )
            if phrase is not None:
                async for ev in self._iter_applied_phrase(
                    msg,
                    phrase=phrase,
                    agent_id=agent_id,
                    user_id=user_id,
                    channel_type=channel_type,
                    session_key=session_key,
                    locale=locale,
                ):
                    for frame in message_event_to_cli_chunks(ev):
                        yield _maybe_stamp_team_host(frame, agent_id, team_host)
                bound = self._thread_registry.get_bound_thread_id(session_key)
                done = (
                    self._done_chunk(bound)
                    if isinstance(bound, str) and bound.strip()
                    else {"type": "done"}
                )
                yield _maybe_stamp_team_host(done, agent_id, team_host)
                return

        if cmd is not None and cmd.name in ("stop", "cancel"):
            bound = self._thread_registry.get_bound_thread_id(session_key)
            if isinstance(bound, str) and bound:
                self._cancel_scheduled_run(bound, agent_id)

        if cmd is not None:
            await self._ensure_runtime_unless_cancel(agent_id, cmd)
        handled, slash_lines, slash_actions = await try_handle_slash(
            msg.text,
            dispatcher=self._dispatcher,
            ctx=self._slash_ctx(
                agent_id=agent_id,
                user_id=user_id,
                channel_type=channel_type,
                session_key=session_key,
                metadata=meta,
            ),
        )
        if handled:
            thread_id = meta.get("thread_id")
            if not isinstance(thread_id, str) or not thread_id.strip():
                thread_id = await self._thread_registry.get_or_create_by_key(
                    session_key=session_key,
                    agent_id=agent_id,
                    user_id=user_id,
                    channel_type=channel_type,
                    channel_channel_id=msg.channel_id or None,
                    channel_metadata=im_meta,
                )
            slash_errors: list[dict[str, object]] = []
            normal_actions: list[dict[str, object]] = []
            for action in slash_actions:
                if action.get("action") == "error":
                    slash_errors.append(action)
                else:
                    normal_actions.append(action)
            await self._append_slash_checkpoint(
                agent_id=agent_id,
                thread_id=thread_id,
                command=msg.text,
                response_lines=slash_lines,
                error_actions=slash_errors,
                user_id=user_id,
            )
            self._hitl.expire_pending_for_thread(thread_id, agent_id=agent_id, user_id=user_id)
            self.teams.cancel_member_hitl(thread_id)
            await self._atouch_thread_after_turn(thread_id, msg.text)
            for line in slash_lines:
                yield _maybe_stamp_team_host(
                    {"type": "token", "content": f"{line}\n"},
                    agent_id,
                    team_host,
                )
            for err_action in slash_errors:
                payload: dict[str, Any] = {
                    "type": "error",
                    "message": str(err_action.get("message") or ""),
                }
                err_code = err_action.get("error_code")
                if isinstance(err_code, str) and err_code:
                    payload["error_code"] = err_code
                yield _maybe_stamp_team_host(payload, agent_id, team_host)
            for action in normal_actions:
                yield _maybe_stamp_team_host(
                    {"type": "slash_action", **action},
                    agent_id,
                    team_host,
                )
            yield _maybe_stamp_team_host({"type": "done"}, agent_id, team_host)
            return

        thread_id = meta.get("thread_id")
        if not isinstance(thread_id, str) or not thread_id.strip():
            thread_id = await self._thread_registry.get_or_create_by_key(
                session_key=session_key,
                agent_id=agent_id,
                user_id=user_id,
                channel_type=channel_type,
                channel_channel_id=msg.channel_id or None,
                channel_metadata=im_meta,
            )

        self._schedule_auto_thread_title(thread_id, msg.text, user_id=user_id)
        occupancy = self._scheduled_occupancy_notice(thread_id, locale)
        if occupancy is not None:
            yield _maybe_stamp_team_host(
                {"type": "token", "content": occupancy}, agent_id, team_host
            )
            yield _maybe_stamp_team_host({"type": "done"}, agent_id, team_host)
            return
        await self._agent_manager.ensure_expert_runtime(agent_id)
        turn_started = time.perf_counter()
        self._hitl.expire_pending_for_thread(thread_id, agent_id=agent_id, user_id=user_id)
        self.teams.cancel_member_hitl(thread_id)
        stream_ok = False
        failure_saved = False
        harness_workspace = harness_workspace_for_agent(self._agent_manager, agent_id)
        turn = await self._begin_chat(
            agent_id,
            thread_id,
            user_id,
            turn_id=str(meta.get("_turn_id") or ""),
            resume=str(meta.get("_resume_of") or ""),
        )
        usage_tracker = turn.usage
        history_tracker = TurnHistoryTracker.from_request({})
        # Align with IM stream_project: only push tool_call ids opened this
        # turn, then dedupe intra-turn replays and identical path/URL frames.
        saw_tool_call = False
        saw_hitl_required = False
        live_tool_call_ids: set[str] = set()
        emitted_media_ids: set[str] = set()
        emitted_attachment_keys: set[str] = set()
        emitted_tool_error_ids: set[str] = set()

        try:
            request = await self._build_dashboard_request(
                msg,
                agent_id=agent_id,
                user_id=user_id,
                session_key=session_key,
                thread_id=thread_id,
                meta=meta,
            )
            turn.recovery["manual_allowed"] = not team_host and bool(meta.get("_turn_id"))
            turn.recovery["options"] = {
                k: meta[k]
                for k in (
                    "mcp_servers",
                    "skills",
                    "knowledge_base_ids",
                    "conversation_mode",
                    "session_mode",
                    "surface",
                )
                if k in meta
            }
            if meta.get("_resume_of"):
                request["messages"] = []
            turn.bind(request)
            history_tracker = TurnHistoryTracker.from_request(request)
            self._mark_care_replied(
                agent_id=agent_id,
                thread_id=thread_id,
                history_tracker=history_tracker,
            )
            import contextlib  # noqa: PLC0415

            use_turn_lease = (
                hasattr(self._agent_manager, "is_project_runtime")
                and self._agent_manager.is_project_runtime(agent_id)
                and hasattr(self._thread_registry, "claim_turn_lease")
            )
            async with contextlib.AsyncExitStack() as turn_stack:
                if use_turn_lease:
                    import os as _os  # noqa: PLC0415
                    import socket as _socket  # noqa: PLC0415

                    from octop.infra.gateway.process.turn_lease import (  # noqa: PLC0415
                        acquire_thread_turn_lease,
                    )

                    lease_owner = f"{_socket.gethostname()}:{_os.getpid()}"
                    await turn_stack.enter_async_context(
                        acquire_thread_turn_lease(
                            self._thread_registry,
                            thread_id,
                            owner=lease_owner,
                        )
                    )
                traj = await turn_stack.enter_async_context(
                    self.trajectory_turn(
                        agent_id=agent_id,
                        thread_id=thread_id,
                        agent_row=agent_row,
                        usage_tracker=usage_tracker,
                        user_content=None if meta.get("_resume_of") else msg.text or "",
                        source=channel_type,
                        request=request,
                        meta=meta,
                    )
                )
                async for chunk in iter_with_session_auto_approve(
                    self._agent_manager.stream(agent_id, request),
                    thread_id=thread_id,
                    policies=self._hitl.session_policies,
                    resume=lambda next_decisions: self._agent_manager.resume_hitl(
                        agent_id, thread_id, next_decisions
                    ),
                ):
                    if chunk.get("type") == "custom" and chunk.get("data") == {
                        "type": "model.retry"
                    }:
                        chunk = {"type": "model.retry"}
                    if chunk.get("type") == "turn.retrying":
                        turn.progress(chunk)
                        await self._turn_progress(turn)
                    usage_tracker.observe(chunk)
                    if chunk.get("type") == "tool_call_chunk":
                        saw_tool_call = True
                        note_live_tool_call(chunk, live_tool_call_ids)
                    attachment_frames: list[dict[str, Any]] = []
                    if chunk.get("type") == "tool_result":
                        log_failed_tool_results(
                            chunk,
                            agent_id=agent_id,
                            thread_id=thread_id,
                            seen=emitted_tool_error_ids,
                            live=saw_tool_call,
                        )
                        if harness_workspace is not None:
                            chunk = await enrich_tool_result_with_backend(
                                chunk,
                                agent_id=agent_id,
                                workspace=harness_workspace,
                            )
                            async for att in iter_dashboard_attachment_frames(
                                chunk,
                                agent_id=agent_id,
                                workspace=harness_workspace,
                                live_tool_call_ids=live_tool_call_ids,
                                emitted_media_ids=emitted_media_ids,
                                emitted_attachment_keys=emitted_attachment_keys,
                            ):
                                attachment_frames.append(att)
                        else:
                            chunk = enrich_tool_result_for_dashboard(
                                chunk,
                                agent_id=agent_id,
                            )
                    history_tracker.observe(chunk)
                    await traj.observe(chunk)
                    if chunk.get("type") == "hitl_required":
                        if saw_hitl_required:
                            # LangGraph astream v2 emits the same interrupt on
                            # both updates and values frames; register once.
                            continue
                        saw_hitl_required = True
                        turn.paused = True
                        request_payload = chunk.get("request")
                        if isinstance(request_payload, dict):
                            from octop.infra.gateway.hitl.coordinator import HitlStreamContext

                            request_payload = normalize_hitl_request(request_payload)
                            record = self._hitl.register_from_request(
                                request_payload,
                                ctx=HitlStreamContext(
                                    thread_id=thread_id,
                                    agent_id=agent_id,
                                    user_id=user_id,
                                    session_key=session_key,
                                    channel_type=channel_type,
                                ),
                            )
                            request_payload["pending_id"] = record.pending_id
                            chunk = {
                                **chunk,
                                "request": request_payload,
                                "pending_id": record.pending_id,
                            }
                    for att in attachment_frames:
                        yield _maybe_stamp_team_host(att, agent_id, team_host)
                    chunk = enrich_tool_stream_chunk(
                        chunk,
                        locale,
                        agent_manager=self._agent_manager,
                        agent_id=agent_id,
                        user_id=user_id,
                    )
                    chunk = slim_state_chunk_for_dashboard(chunk)
                    yield _maybe_stamp_team_host(chunk, agent_id, team_host)
                stream_ok = True
        except Exception as exc:
            result = await self.finish_chat(thread_id, turn.id, exc)
            await self._record_stream_error(
                user_id=user_id, agent_id=agent_id, thread_id=thread_id, exc=exc
            )
            message, error_code = _stream_error(exc, locale)
            payload = {"type": "error", "message": message}
            if result is not None:
                payload["last_turn"] = result
            if error_code:
                payload["error_code"] = error_code
            if error_code == "CONNECTOR_AUTH_REQUIRED" and isinstance(exc, OctopError):
                # Tells the chat which connectors to authorize before retrying.
                payload["error_details"] = exc.details
            history_tracker.observe(payload)
            await self._persist_incomplete_turn(thread_id, history_tracker, title_source=msg.text)
            failure_saved = True
            yield _maybe_stamp_team_host(payload, agent_id, team_host)
        finally:
            if stream_ok:
                history_tracker.note_turn_duration(_elapsed_ms(turn_started))
            if not failure_saved and not stream_ok:
                if not turn.finished:
                    turn.stopped = True
                    await self.finish_chat(thread_id, turn.id)
                discard_agent_file_changes(self._agent_manager, agent_id, thread_id)
                await self._persist_incomplete_turn(
                    thread_id, history_tracker, title_source=msg.text
                )
        if stream_ok:
            await self._atouch_thread_after_turn(thread_id, msg.text)
            if not meta.get("_turn_id"):
                await self.finish_chat(thread_id, turn.id, paused=turn.paused)
            await self._record_turn_history(thread_id, history_tracker, agent_id)
        yield _maybe_stamp_team_host(
            self._done_chunk(
                thread_id,
                duration_ms=_elapsed_ms(turn_started) if stream_ok else None,
            ),
            agent_id,
            team_host,
        )

    async def iter_hitl_resume_chunks(
        self,
        *,
        agent_id: str,
        thread_id: str,
        user_id: int,
        decisions: list[dict[str, Any]],
    ) -> AsyncIterator[dict[str, Any]]:
        """Resume a dashboard HITL turn with the normal history bookkeeping."""
        turn = self._chat_turns.get(thread_id) or await self._begin_chat(
            agent_id, thread_id, user_id
        )
        turn.paused = False
        usage_tracker = turn.usage
        history_tracker = TurnHistoryTracker.from_request({})
        turn_started = time.perf_counter()
        completed = False
        failure_saved = False
        traj_on = self._agent_trajectory_enabled(agent_id)
        team_host = is_team_agent(self._agent_manager.get_row(agent_id))
        saw_tool_call = False
        emitted_tool_error_ids: set[str] = set()
        harness_workspace = harness_workspace_for_agent(self._agent_manager, agent_id)
        from octop.infra.agents.octop_api import octop_api_turn_scope  # noqa: PLC0415

        try:
            with octop_api_turn_scope(user_id=user_id, agent_id=agent_id):
                async for chunk in iter_with_session_auto_approve(
                    self._agent_manager.resume_hitl(
                        agent_id,
                        thread_id,
                        decisions,
                    ),
                    thread_id=thread_id,
                    policies=self._hitl.session_policies,
                    resume=lambda next_decisions: self._agent_manager.resume_hitl(
                        agent_id, thread_id, next_decisions
                    ),
                ):
                    if chunk.get("type") == "hitl_required":
                        turn.paused = True
                    usage_tracker.observe(chunk)
                    if chunk.get("type") == "tool_call_chunk":
                        saw_tool_call = True
                    if chunk.get("type") == "tool_result":
                        log_failed_tool_results(
                            chunk,
                            agent_id=agent_id,
                            thread_id=thread_id,
                            seen=emitted_tool_error_ids,
                            live=saw_tool_call,
                        )
                        if harness_workspace is not None:
                            chunk = await enrich_tool_result_with_backend(
                                chunk,
                                agent_id=agent_id,
                                workspace=harness_workspace,
                            )
                        else:
                            chunk = enrich_tool_result_for_dashboard(
                                chunk,
                                agent_id=agent_id,
                            )
                    history_tracker.observe(chunk)
                    await self._aobserve_trajectory(
                        agent_id=agent_id,
                        thread_id=thread_id,
                        chunk=chunk,
                        enabled=traj_on,
                    )
                    chunk = slim_state_chunk_for_dashboard(chunk)
                    yield _maybe_stamp_team_host(chunk, agent_id, team_host)
                completed = True
        except Exception as exc:
            await self.finish_chat(thread_id, turn.id, exc)
            await self._record_stream_error(
                user_id=user_id, agent_id=agent_id, thread_id=thread_id, exc=exc
            )
            locale = resolve_user_locale(
                user_repo=self._user_repo,
                user_id=user_id,
                channel_type="dashboard",
            )
            message, error_code = _stream_error(exc, locale)
            payload: dict[str, Any] = {"type": "error", "message": message}
            if error_code:
                payload["error_code"] = error_code
            if error_code == "CONNECTOR_AUTH_REQUIRED" and isinstance(exc, OctopError):
                # Tells the chat which connectors to authorize before retrying.
                payload["error_details"] = exc.details
            history_tracker.observe(payload)
            await self._persist_incomplete_turn(thread_id, history_tracker, title_source=None)
            failure_saved = True
            yield _maybe_stamp_team_host(payload, agent_id, team_host)
        finally:
            await self._afinish_trajectory(
                thread_id=thread_id, usage=usage_tracker.usage, enabled=traj_on
            )
            if completed:
                history_tracker.note_turn_duration(_elapsed_ms(turn_started))
            if not failure_saved and not completed:
                if not turn.finished:
                    turn.stopped = True
                    await self.finish_chat(thread_id, turn.id)
                discard_agent_file_changes(self._agent_manager, agent_id, thread_id)
                await self._persist_incomplete_turn(thread_id, history_tracker, title_source=None)
            if completed:
                await self._atouch_thread_after_turn(thread_id, None)
                await self.finish_chat(thread_id, turn.id, paused=turn.paused)
                await self._record_turn_history(thread_id, history_tracker, agent_id)

    async def _build_dashboard_request(
        self,
        msg: InboundMessage,
        *,
        agent_id: str,
        user_id: int,
        session_key: str,
        thread_id: str,
        meta: dict[str, Any],
    ) -> dict[str, Any]:
        from octop.infra.gateway.process.message_keys import COMPOSER_CTX_KEY  # noqa: PLC0415

        media_backend = media_backend_for_agent(self._agent_manager, agent_id)
        source = f"{msg.channel_type}/{msg.channel_id}"
        locale = resolve_user_locale(
            user_repo=self._user_repo,
            user_id=user_id,
            channel_type=msg.channel_type or "unknown",
            metadata=meta,
        )
        content = await build_content_from_message(
            msg,
            media_backend=media_backend,
            locale=locale,
        )
        model_route = self._resolve_harness_model_route(
            agent_id,
            thread_id,
            meta,
            user_id=user_id,
            needs_multimodal=content_blocks_need_vision(content),
        )
        model_ref = model_route.model_ref
        reasoning_overrides = self._resolve_reasoning_overrides(
            user_id=user_id,
            thread_id=thread_id,
            model_ref=model_ref,
            meta=meta,
        )

        message_kwargs: dict[str, Any] = {}
        if meta.get(STEER_CONTINUATION_KEY) is True:
            message_kwargs[STEER_CONTINUATION_KEY] = True
        composer = meta.get(COMPOSER_CTX_KEY)
        if isinstance(composer, dict) and composer:
            message_kwargs[COMPOSER_CTX_KEY] = composer
        attachments = meta.get(INBOUND_ATTACHMENTS_KEY)
        if not isinstance(attachments, list) or not attachments:
            attachments = inbound_attachments_from_parts(msg.content)
        if attachments:
            message_kwargs[INBOUND_ATTACHMENTS_KEY] = attachments

        explicit_mcp = meta.get("mcp_servers")
        # Dashboard always sends mcp_servers (possibly []); trust that list so
        # users can opt out of default_open for a turn. Missing key → IM-style defaults.
        if isinstance(explicit_mcp, list):
            apply_defaults = False
        else:
            explicit_mcp = None
            apply_defaults = True
        resolved_mcp = await self._resolve_turn_mcp_servers(
            agent_id=agent_id,
            user_id=user_id,
            explicit=explicit_mcp,
            apply_defaults=apply_defaults,
        )
        mcp_servers = resolved_mcp.harness if resolved_mcp is not None else None
        shown_mcp = resolved_mcp.shown if resolved_mcp is not None else None
        if mcp_servers:
            # History chips use the viewer's catalog names. The harness request
            # below keeps the names registered on the shared expert.
            shown = shown_mcp if shown_mcp is not None else mcp_servers
            if isinstance(composer, dict) and composer:
                stamped = dict(composer)
                stamped["connectors"] = list(shown)
                message_kwargs[COMPOSER_CTX_KEY] = stamped
            else:
                from octop.infra.gateway.process.message_keys import (  # noqa: PLC0415
                    build_composer_context,
                )

                row = self._agent_repo.get(agent_id)
                default_model = (row.default_model if row is not None else None) or None
                built = build_composer_context(
                    mcp_servers=shown,
                    skills=meta.get("skills") if isinstance(meta.get("skills"), list) else None,
                    target_agent_ids=None,
                    model_ref=model_ref,
                    default_model=default_model,
                )
                if built:
                    message_kwargs[COMPOSER_CTX_KEY] = built

        client_message_id = meta.get("client_message_id")
        request = build_harness_request(
            thread_id=thread_id,
            user_id=user_id,
            agent_id=agent_id,
            session_key=session_key,
            source=source,
            content=content,
            allowed_tools=getattr(msg, "allowed_tools", None),
            model=model_ref,
            auto_route=model_route.automatic,
            message_kwargs=message_kwargs or None,
            reasoning_overrides=reasoning_overrides,
            message_id=client_message_id if isinstance(client_message_id, str) else None,
            api_user_id=conversation_api_user_id(msg),
        )
        self.teams.stamp_host_runtime(request, agent_id)
        knowledge_ids = self._attach_turn_knowledge_config(
            request,
            user_id=user_id,
            is_admin=bool(meta.get("user_is_admin")),
            explicit_ids=meta.get("knowledge_base_ids")
            if isinstance(meta.get("knowledge_base_ids"), list)
            else None,
            locale=locale,
            agent_id=agent_id,
        )
        from octop.infra.gateway.process.message_keys import stamp_composer_fields  # noqa: PLC0415

        stamp_composer_fields(
            request,
            connectors=shown_mcp,
            knowledge_base_ids=knowledge_ids,
        )

        if mcp_servers:
            request["mcp_servers"] = mcp_servers
        if "skills" in meta:
            request["skills"] = meta["skills"]
        self._apply_turn_hitl_policy(thread_id, meta)
        request = self._stamp_turn_conversation_mode(
            request,
            agent_id=agent_id,
            thread_id=thread_id,
            meta=meta,
            user_text=msg.text,
            mcp_servers=mcp_servers,
            locale=locale,
        )
        surface = meta.get("surface")
        if surface:
            from octop.infra.agents.middleware.live_control import CONFIG_KEY  # noqa: PLC0415

            request["configurable"] = {**(request.get("configurable") or {}), CONFIG_KEY: surface}
        from octop.infra.bridge.local_workspace import stamp_bridge_file_target

        agent = None
        raw_target = (meta or {}).get("bridge_file_target")
        if isinstance(raw_target, dict):
            try:
                agent = self._agent_manager.get_agent(agent_id)
            except Exception:
                agent = None
        stamp_bridge_file_target(
            request,
            meta,
            locale=locale,
            thread_id=thread_id,
            agent=agent,
            member_agent_id=agent_id,
        )
        self._stamp_turn_project_workspace(
            request,
            agent_id=agent_id,
            thread_id=thread_id,
            meta=meta,
        )
        await self._stamp_turn_expert_overlay(
            request,
            agent_id=agent_id,
            thread_id=thread_id,
            user_id=user_id,
            meta=meta,
        )
        return request

    def _stamp_turn_project_workspace(
        self,
        request: dict[str, Any],
        *,
        agent_id: str,
        thread_id: str,
        meta: dict[str, Any] | None,
    ) -> None:
        from octop.infra.agents.middleware.project_workspace import (  # noqa: PLC0415
            WORKSPACE_CWD_KEY,
            WORKSPACE_ID_KEY,
        )

        ws_id = (meta or {}).get(WORKSPACE_ID_KEY) if isinstance(meta, dict) else None
        ws_cwd = (meta or {}).get(WORKSPACE_CWD_KEY) if isinstance(meta, dict) else None
        if not ws_cwd:
            thread = self._thread_registry.get_thread(thread_id)
            if thread is not None:
                ws_id = ws_id or getattr(thread, "workspace_id", None)
                ws_cwd = getattr(thread, "cwd", None)
        if not isinstance(ws_cwd, str) or not ws_cwd.strip():
            return
        clean_cwd = ws_cwd.strip()
        configurable = request.get("configurable")
        if not isinstance(configurable, dict):
            configurable = {}
            request["configurable"] = configurable
        configurable[WORKSPACE_CWD_KEY] = clean_cwd
        if isinstance(ws_id, str) and ws_id.strip():
            configurable[WORKSPACE_ID_KEY] = ws_id.strip()
        # Wire octop-harness ChatRequest.working_dir so shell cwd & relative paths align.
        try:
            from octop_harness.working_dir import backend_working_dir_problem  # noqa: PLC0415

            agent = self._agent_manager.get_agent(agent_id)
            backend = getattr(agent, "_backend", None) or getattr(
                getattr(agent, "workspace", None), "backend", None
            )
            if backend is not None and backend_working_dir_problem(backend) is None:
                request["working_dir"] = clean_cwd
        except Exception:
            pass

    async def _stamp_turn_expert_overlay(
        self,
        request: dict[str, Any],
        *,
        agent_id: str,
        thread_id: str,
        user_id: int,
        meta: dict[str, Any] | None,
    ) -> None:
        from octop.infra.agents.middleware.expert_overlay import (  # noqa: PLC0415
            EXPERT_ID_KEY,
            EXPERT_OVERLAY_KEY,
        )

        raw_expert = (meta or {}).get(EXPERT_ID_KEY) if isinstance(meta, dict) else None
        if not (isinstance(raw_expert, str) and raw_expert.strip()):
            thread = self._thread_registry.get_thread(thread_id)
            raw_expert = getattr(thread, "expert_id", None) if thread is not None else None
        expert_id = raw_expert.strip() if isinstance(raw_expert, str) and raw_expert.strip() else ""
        if not expert_id:
            return
        if not (
            hasattr(self._agent_manager, "is_project_runtime")
            and self._agent_manager.is_project_runtime(agent_id)
        ):
            return
        user_row = self._user_repo.get(user_id) if self._user_repo is not None else None
        if user_row is None:
            return
        from octop.infra.agents.project_runtime import compose_expert_overlay  # noqa: PLC0415

        try:
            composed = await compose_expert_overlay(
                self._agent_manager,
                expert_id=expert_id,
                user=user_row,
            )
        except Exception:
            logger.warning(
                "failed to compose expert overlay expert=%s thread=%s",
                expert_id,
                thread_id,
                exc_info=True,
            )
            return
        configurable = request.get("configurable")
        if not isinstance(configurable, dict):
            configurable = {}
            request["configurable"] = configurable
        configurable[EXPERT_ID_KEY] = expert_id
        configurable[EXPERT_OVERLAY_KEY] = composed["overlay"]
        if not request.get("model") and composed.get("default_model"):
            request["model"] = composed["default_model"]

    def _apply_turn_hitl_policy(self, thread_id: str, meta: dict[str, Any] | None) -> None:
        raw = (meta or {}).get("hitl_policy")
        if raw is None:
            return
        self._hitl.session_policies.set(thread_id, raw)

    def _sync_and_resolve_conversation_mode(
        self,
        agent_id: str,
        thread_id: str,
        *,
        meta: dict[str, Any] | None,
        user_text: str,
    ) -> tuple[Any, str | None]:
        from octop.infra.agents.conversation_mode import (
            is_plan_execute_utterance,
            parse_conversation_mode,
            resolve_conversation_mode,
        )

        thread = self._thread_registry.get_thread(thread_id)
        thread_mode = thread.conversation_mode if thread is not None else None
        pending = (thread.pending_plan_path if thread is not None else None) or ""
        explicit = (meta or {}).get("conversation_mode")
        sticky = parse_conversation_mode(thread_mode)
        if pending and sticky == "plan" and is_plan_execute_utterance(user_text):
            self._thread_registry.update_composer(
                thread_id,
                conversation_mode="craft",
                pending_plan_path=None,
            )
            return "craft", pending
        mode = resolve_conversation_mode(
            explicit=explicit,
            thread_mode=thread_mode,
            default_mode=self._agent_manager.get_config(agent_id).get("conversation_mode"),
        )
        if isinstance(explicit, str) and explicit in ("ask", "plan", "craft"):
            self._thread_registry.update_composer(
                thread_id,
                conversation_mode=explicit,
            )
        return mode, None

    def _stamp_turn_conversation_mode(
        self,
        request: dict[str, Any],
        *,
        agent_id: str,
        thread_id: str,
        meta: dict[str, Any] | None,
        user_text: str,
        mcp_servers: list[str] | None,
        locale: str,
    ) -> dict[str, Any]:
        from octop.infra.agents.conversation_mode import execute_user_message

        if self._is_managed_agent(agent_id):
            return self._stamp_managed_session_mode(
                request, agent_id=agent_id, thread_id=thread_id, meta=meta
            )
        mode, execute_path = self._sync_and_resolve_conversation_mode(
            agent_id, thread_id, meta=meta, user_text=user_text
        )
        if execute_path:
            _overwrite_last_user_text(request, execute_user_message(execute_path, locale))
        self._attach_conversation_mode(request, mode)
        if mode in ("ask", "plan"):
            request.pop("mcp_servers", None)
            request["skills"] = []
        elif mcp_servers:
            request["mcp_servers"] = mcp_servers
        return request

    def _is_managed_agent(self, agent_id: str) -> bool:
        getter = getattr(self._agent_manager, "get_row", None)
        if not callable(getter):
            return False
        try:
            row = getter(agent_id)
        except Exception:
            return False
        from octop.infra.agents.managed import is_managed_agent

        return is_managed_agent(row)

    def _stamp_managed_session_mode(
        self,
        request: dict[str, Any],
        *,
        agent_id: str,
        thread_id: str,
        meta: dict[str, Any] | None,
    ) -> dict[str, Any]:
        """Keep the underlying agent's mode id. Do not apply Ask / Plan / Craft."""
        from octop.infra.agents.acp.session_modes import resolve_managed_session_mode

        explicit = (meta or {}).get("session_mode")
        thread = self._thread_registry.get_thread(thread_id)
        stored = thread.conversation_mode if thread is not None else None
        config: dict[str, Any] = {}
        getter = getattr(self._agent_manager, "get_config", None)
        if callable(getter):
            try:
                loaded = getter(agent_id)
            except Exception:
                loaded = None
            if isinstance(loaded, dict):
                config = loaded
        pinned = resolve_managed_session_mode(explicit=explicit, stored=None, config={})
        if pinned:
            self._thread_registry.update_composer(thread_id, conversation_mode=pinned)
            stored = pinned
        mode = resolve_managed_session_mode(explicit=explicit, stored=stored, config=config)
        if mode:
            configurable = request.get("configurable")
            if not isinstance(configurable, dict):
                configurable = {}
                request["configurable"] = configurable
            configurable["acp_session_mode"] = mode
        return request

    def _attach_conversation_mode(self, request: dict[str, Any], mode: Any) -> None:
        from octop.infra.agents.conversation_mode import stamp_conversation_mode

        stamp_conversation_mode(request, mode)

    def _done_chunk(self, thread_id: str, *, duration_ms: int | None = None) -> dict[str, Any]:
        payload: dict[str, Any] = {"type": "done"}
        if duration_ms is not None and duration_ms >= 0:
            payload["duration_ms"] = duration_ms
        thread = self._thread_registry.get_thread(thread_id)
        if thread is None:
            return payload
        if thread.conversation_mode:
            payload["conversation_mode"] = thread.conversation_mode
        if thread.pending_plan_path:
            payload["pending_plan_path"] = thread.pending_plan_path
        return payload

    def _plan_ready_hint(self, thread_id: str, locale: str) -> str:
        from octop.i18n import tr
        from octop.infra.agents.conversation_mode import parse_conversation_mode

        thread = self._thread_registry.get_thread(thread_id)
        if thread is None:
            return ""
        if parse_conversation_mode(thread.conversation_mode) != "plan":
            return ""
        path = (thread.pending_plan_path or "").strip()
        if not path:
            return ""
        return tr("conversation_mode.plan_ready", locale, path=path)

    def _attach_turn_knowledge_config(
        self,
        request: dict[str, Any],
        *,
        user_id: int,
        is_admin: bool,
        explicit_ids: list[str] | None,
        locale: str,
        agent_id: str | None = None,
    ) -> list[str]:
        """Expose selected knowledge-base ids for the search_knowledge tool."""
        if self._knowledge_services is None:
            return []
        extra_ids = self._agent_manager.default_knowledge_base_ids(agent_id) if agent_id else None
        return attach_turn_knowledge(
            request,
            knowledge_repo=self._knowledge_services.knowledge_repo,
            user_id=user_id,
            is_admin=is_admin,
            explicit_ids=explicit_ids,
            extra_ids=extra_ids,
            locale=locale,
        )

    async def _resolve_turn_mcp_servers(
        self,
        *,
        agent_id: str,
        user_id: int,
        explicit: list[str] | None,
        apply_defaults: bool | None = None,
        raise_on_failure: bool = True,
    ) -> _ResolvedTurnMcp | None:
        """Merge turn picks with default_open and ensure tools are loaded.

        Dashboard / HTTP paths should keep ``raise_on_failure=True`` so the
        client sees a clear MCP load error. IM ingress uses ``False`` so a
        flaky connector does not abort the whole message turn.
        """
        from octop.infra.errors import ErrorCode, OctopError  # noqa: PLC0415

        # Team hosts only dispatch — never attach MCP tools.
        resolved = await resolve_turn_mcp(
            self._agent_manager,
            agent_id=agent_id,
            user_id=user_id,
            explicit=explicit,
            apply_defaults=apply_defaults,
        )
        if resolved is None:
            return None
        failed = resolved.failed
        if failed:
            detail = f"mcp load failed: {', '.join(failed)}"
            if raise_on_failure:
                blocked = await self._agent_manager.connector_auth_blocked(user_id, failed)
                if blocked:
                    names = ", ".join(str(item["display_name"]) for item in blocked)
                    raise OctopError(
                        ErrorCode.CONNECTOR_AUTH_REQUIRED,
                        f"connector authorization required: {names}",
                        details={"connectors": blocked, "servers": names},
                    )
                raise OctopError(ErrorCode.CONNECTOR_MCP_LOAD_FAILED, detail)
            logger.warning(
                "skipping turn MCP for agent=%s user=%s (%s)",
                agent_id,
                user_id,
                detail,
            )
            return None
        return _ResolvedTurnMcp(harness=resolved.harness, shown=resolved.shown)

    async def _record_stream_error(
        self,
        *,
        user_id: int,
        agent_id: str,
        exc: Exception,
        thread_id: str = "",
    ) -> None:
        from octop.infra.metrics import METRICS as _M  # noqa: PLC0415

        _M.inc("stream_errors_total")
        # A failed turn has no assistant message to key checkpoints by; drop
        # its undrained captures so they never merge into the next turn's
        # window (the files stay changed on disk, visible in the git panel).
        discard_agent_file_changes(self._agent_manager, agent_id, thread_id)
        log_turn_failure(
            "stream",
            detail=str(exc),
            agent_id=agent_id,
            thread_id=thread_id,
            exc=exc,
            level=logging.ERROR,
        )
        user_row = self._user_repo.get(user_id)
        actor = user_row.username if user_row else str(user_id)
        self._audit_repo.write(
            actor=actor,
            action="agent.stream.error",
            target=agent_id,
            payload=str(exc),
        )

    def _touch_thread_after_turn(self, thread_id: str, title_source: str | None) -> None:
        self._thread_registry.touch_last_active(thread_id)
        # An in-flight AI title must not be overwritten by the raw question.
        if title_source and thread_id not in self._title_inflight:
            self._thread_registry.set_title_if_null(thread_id, title_source)

    def _plain_title(self, thread_id: str) -> str | None:
        """Stored title, or ``None`` when the thread is still untitled.

        Non-string titles (test doubles) count as already set so a mocked
        registry does not start a model call.
        """
        try:
            row = self._thread_registry.get_thread(thread_id)
        except Exception:
            return "set"
        if row is None:
            return ""
        title = getattr(row, "title", None)
        if title is None:
            return None
        if isinstance(title, str):
            return title
        return "set"

    def _schedule_auto_thread_title(
        self, thread_id: str, source: str | None, *, user_id: int
    ) -> None:
        from octop.infra.gateway.process.thread_title import should_autotitle  # noqa: PLC0415

        text = (source or "").strip()
        if thread_id in self._title_inflight or not should_autotitle(
            text, self._plain_title(thread_id)
        ):
            return
        from octop.infra.db.repos.threads import clip_thread_title  # noqa: PLC0415

        # The list is read as soon as the turn ends. Keep the question visible
        # while the model title is still running, and let that task replace it.
        fallback = clip_thread_title(text)
        if fallback:
            self._thread_registry.set_title_if_null(thread_id, fallback)
        self._title_inflight.add(thread_id)

        async def _run() -> None:
            try:
                await self._generate_thread_title(thread_id, text, user_id=user_id)
            finally:
                self._title_inflight.discard(thread_id)

        try:
            asyncio.get_running_loop().create_task(_run())
        except RuntimeError:
            self._title_inflight.discard(thread_id)

    async def _generate_thread_title(self, thread_id: str, source: str, *, user_id: int) -> None:
        from octop.infra.db.repos.threads import clip_thread_title  # noqa: PLC0415
        from octop.infra.gateway.process.thread_title import (  # noqa: PLC0415
            clean_generated_title,
            clip_title_source,
        )
        from octop.infra.text_assist import (  # noqa: PLC0415
            resolve_assist_model_for_user,
            run_text_assist,
        )
        from octop.infra.utils.locale import resolve_user_locale  # noqa: PLC0415

        fallback = clip_thread_title(source)
        current = self._plain_title(thread_id)
        if current and current != fallback:
            return
        title = source
        try:
            locale = resolve_user_locale(user_repo=self._user_repo, user_id=user_id)
            title_model = resolve_assist_model_for_user(
                self._agent_manager,
                user_id=user_id,
                requested_model=None,
            )
            generated = await run_text_assist(
                models=self._agent_manager.host_models,
                kind="chat.thread_title",
                text=clip_title_source(source),
                locale=locale,
                default_model=title_model,
            )
            cleaned = clean_generated_title(generated)
            if cleaned:
                title = cleaned
        except Exception:
            logger.warning("thread title generation failed thread=%s", thread_id, exc_info=True)
            title = source
        final = clip_thread_title(title) or fallback
        if not final:
            return
        latest = self._plain_title(thread_id)
        if latest and latest != fallback:
            return
        if latest != final:
            if latest:
                self._thread_registry.update_title(thread_id, final)
            else:
                self._thread_registry.set_title_if_null(thread_id, final)
        stored = self._plain_title(thread_id)
        if isinstance(stored, str) and stored.strip() and stored != "set":
            await self._push_thread_title(thread_id, stored)

    def _thread_agent_id(self, thread_id: str) -> str:
        try:
            row = self._thread_registry.get_thread(thread_id)
        except Exception:
            return ""
        agent_id = getattr(row, "agent_id", None)
        return agent_id.strip() if isinstance(agent_id, str) else ""

    async def _push_thread_title(self, thread_id: str, title: str) -> None:
        hub = getattr(self._gateway, "ws_hub", None) if self._gateway is not None else None
        push = getattr(hub, "push_to_thread", None)
        if not callable(push):
            return
        frame: dict[str, Any] = {"type": "thread_title", "thread_id": thread_id, "title": title}
        agent_id = self._thread_agent_id(thread_id)
        if agent_id:
            frame["agent_id"] = agent_id
        try:
            await push(thread_id, frame)
        except Exception:
            logger.debug("thread title push failed thread=%s", thread_id, exc_info=True)

    def _record_turn_usage(
        self,
        *,
        agent_id: str,
        user_id: int,
        thread_id: str,
        usage: dict[str, Any] | None,
        model_ref: str | None = None,
        outcome: dict[str, Any] | None = None,
        expected_turn: str | None = None,
    ) -> None:
        if self._usage_repo is None or (not usage and outcome is None):
            return
        resolved_ref = model_ref
        if not resolved_ref:
            try:
                resolved_ref = self._agent_manager.get_thread_model(agent_id, thread_id)
            except Exception:
                resolved_ref = None
        if not resolved_ref:
            agent = self._agent_manager.get_agent(agent_id)
            cfg = getattr(agent, "config", None) if agent is not None else None
            resolved_ref = getattr(cfg, "default_model", None) if cfg is not None else None
        agent_row = self._agent_repo.get(agent_id) if self._agent_repo is not None else None
        ws_row = (
            self._agent_manager.get_workspace_row(agent_id)
            if agent_row is None and hasattr(self._agent_manager, "get_workspace_row")
            else None
        )
        user_row = self._user_repo.get(user_id) if self._user_repo is not None else None
        record_turn_usage(
            self._usage_repo,
            agent_id=agent_id,
            user_id=user_id,
            thread_id=thread_id,
            usage=usage or {},
            outcome=outcome,
            expected_turn=expected_turn,
            model_ref=str(resolved_ref) if resolved_ref else None,
            agent_name=str(getattr(agent_row, "name", "") or getattr(ws_row, "title", "") or ""),
            username=str(getattr(user_row, "username", "") or ""),
        )

    async def _persist_incomplete_turn(
        self,
        thread_id: str,
        tracker: TurnHistoryTracker,
        *,
        title_source: str | None,
    ) -> None:
        """Keep partial tokens (and any error) when a turn is stopped or fails."""
        await self._atouch_thread_after_turn(thread_id, title_source)
        await self._record_turn_history(thread_id, tracker)

    async def _record_turn_history(
        self,
        thread_id: str,
        tracker: TurnHistoryTracker,
        agent_id: str | None = None,
    ) -> None:
        if agent_id is None:
            row = await self._offloop(self._thread_registry.get_thread, thread_id)
            agent_id = getattr(row, "agent_id", None)
        if agent_id:
            await self._record_file_checkpoints(agent_id, thread_id, tracker)
        await self._append_history(thread_id, tracker)

    async def _append_history(self, thread_id: str, tracker: TurnHistoryTracker) -> None:
        if self._thread_message_repo is None:
            return
        try:
            inputs = tracker.inputs
            await self._offloop(self._thread_message_repo.append_if_ready, thread_id, inputs)
        except Exception:
            # History projection is a read optimization and must never turn a
            # successful model response into a failed chat turn.
            logger.warning(
                "failed to append thread history projection for thread=%s",
                thread_id,
                exc_info=True,
            )

    def _call_capture_api(self, fn: Any, thread_id: str) -> Any:
        return call_capture_api(fn, thread_id)

    async def _record_file_checkpoints(
        self, agent_id: str, thread_id: str, tracker: TurnHistoryTracker
    ) -> None:
        """Drain harness write checkpoints and persist them for this turn.

        Best-effort: checkpoint capture must never fail a successful turn.
        """
        try:
            agent = self._agent_manager.get_agent(agent_id)
            pop = getattr(agent, "pop_file_changes", None)
            if pop is None:
                return
            changes = self._call_capture_api(pop, thread_id)
            if not changes:
                return
            # tracker.inputs yields ThreadMessageInput rows, not LangChain
            # messages; the key is the last assistant-role projection row id.
            message_id = None
            for m in reversed(tracker.inputs):
                role = getattr(m, "role", None)
                if role in ("human", "user"):
                    # Reversed scan: past the user row is the previous turn.
                    break
                if role in ("ai", "assistant") and getattr(m, "message_id", None):
                    message_id = m.message_id
                    break
            if not message_id:
                return
            from octop.infra.agents.file_checkpoints import save_checkpoints

            workspace = self._agent_manager.resolve_workspace_dir(agent_id)
            await self._offloop(
                save_checkpoints,
                workspace,
                thread_id,
                message_id,
                changes,
            )
        except Exception:
            logger.warning(
                "failed to persist file checkpoints for agent=%s thread=%s",
                agent_id,
                thread_id,
                exc_info=True,
            )

    async def _append_slash_checkpoint(
        self,
        *,
        agent_id: str,
        thread_id: str,
        command: str,
        response_lines: list[str],
        error_actions: list[dict[str, object]] | None = None,
        user_id: int = 0,
    ) -> None:
        """Save slash history, honoring the command's checkpoint persistence policy."""
        from octop.infra.gateway.process.message_keys import (  # noqa: PLC0415
            AUTHOR_USER_ID_KEY,
            STREAM_ERROR_CODE_KEY,
            STREAM_ERROR_FLAG,
        )

        turn_id = new_ulid()
        response = "\n".join(response_lines).strip()
        kwargs = {AUTHOR_USER_ID_KEY: user_id} if user_id > 0 else {}
        canonical: list[HumanMessage | AIMessage] = [
            HumanMessage(
                content=command,
                id=f"slash:{turn_id}:human",
                additional_kwargs=kwargs,
            ),
        ]
        if response:
            canonical.append(AIMessage(content=response, id=f"slash:{turn_id}:assistant"))
        for idx, err_action in enumerate(error_actions or ()):
            err_msg = str(err_action.get("message") or "").strip()
            if not err_msg:
                continue
            err_kwargs: dict[str, Any] = {STREAM_ERROR_FLAG: True}
            err_code = err_action.get("error_code")
            if isinstance(err_code, str) and err_code:
                err_kwargs[STREAM_ERROR_CODE_KEY] = err_code
            suffix = "" if idx == 0 else f":{idx}"
            canonical.append(
                AIMessage(
                    content=err_msg,
                    id=f"slash:{turn_id}:error{suffix}",
                    additional_kwargs=err_kwargs,
                )
            )
        parsed = parse_slash(command)
        spec = spec_for(parsed.name) if parsed is not None else None
        if spec is not None and not spec.persist_checkpoint:
            appended: list[BaseMessage] = list(canonical)
        else:
            try:
                harness = self._agent_manager.get_agent(agent_id)
                appended = await harness.aappend_messages(thread_id, canonical)
            except Exception:
                logger.warning(
                    "failed to append slash checkpoint for thread=%s",
                    thread_id,
                    exc_info=True,
                )
                return
        if self._thread_message_repo is None:
            return
        try:
            await self._offloop(
                self._thread_message_repo.append_if_ready,
                thread_id,
                message_inputs(appended, dedupe_missing_ids=True),
            )
        except Exception:
            logger.warning(
                "failed to append slash history projection for thread=%s",
                thread_id,
                exc_info=True,
            )


def _mcp_server_names(raw: Any) -> list[str] | None:
    if isinstance(raw, list):
        names = [str(item).strip() for item in raw if str(item).strip()]
        return names or None
    if isinstance(raw, dict):
        names = [str(key).strip() for key in raw if str(key).strip()]
        return names or None
    return None
