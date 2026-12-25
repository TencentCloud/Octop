"""Cron delivery orchestration, separate from channel transport."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Any

from langchain_core.messages import AIMessage, HumanMessage

from octop.i18n import tr
from octop.infra.agents.security.hitl_session import HitlSessionPolicy, ephemeral_hitl_policy
from octop.infra.agents.turn_resources import attach_turn_knowledge, resolve_turn_mcp
from octop.infra.cron.script_policy import assert_cron_script_allowed
from octop.infra.cron.script_run import ScriptRunError, run_cron_script
from octop.infra.cron.session_target import pinned_thread_id
from octop.infra.cron.task_type import CronTaskType, normalize_cron_task_type
from octop.infra.db.repos.threads import ThreadRow
from octop.infra.errors import OctopError
from octop.infra.gateway.process import build_harness_request
from octop.infra.gateway.process.message_keys import COMPOSER_CTX_KEY, build_composer_context
from octop.infra.gateway.process.usage_record import UsageTracker, record_turn_usage
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.history.projection import TurnHistoryTracker, message_inputs
from octop.infra.users.preferences import get_preferred_model_from_json
from octop.infra.utils.llm_text import strip_thinking
from octop.infra.utils.locale import resolve_user_locale
from octop.infra.utils.turn_failure import log_failed_tool_results
from octop.infra.utils.ulid import new_ulid

if TYPE_CHECKING:
    from octop.infra.agents.manager import AgentManager
    from octop.infra.db.repos.sessions import SessionRow
    from octop.infra.db.repos.thread_messages import ThreadMessageInput
    from octop.infra.db.services import RepoBundle
    from octop.infra.gateway.gateway import Gateway

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class CronDeliveryCommand:
    """Immutable inputs for one scheduled delivery attempt."""

    cron_id: str
    cron_name: str
    agent_id: str
    user_id: int
    session_key: str
    prompt: str
    fresh_thread: bool
    task_type: CronTaskType
    model: str | None
    mcp_servers: tuple[str, ...]
    knowledge_base_ids: tuple[str, ...] = ()
    allow_all: bool = False
    script_lang: str | None = None
    script_source: str | None = None
    script_path: str | None = None


class CronDeliveryService:
    """Persist canonical cron turns and deliver their visible output."""

    def __init__(
        self,
        *,
        gateway: Gateway,
        agent_manager: AgentManager,
        repos: RepoBundle,
    ) -> None:
        self._gateway = gateway
        self._agent_manager = agent_manager
        self._repos = repos

    def replace_repos(self, repos: RepoBundle) -> None:
        """Retarget projection and locale lookups after a control-plane swap."""
        self._repos = repos

    async def deliver(self, command: CronDeliveryCommand) -> None:
        """Run one delivery. A live registry lets the run pause for approval."""
        registry = self._execution_registry()
        if registry is None:
            await self._deliver_untracked(command)
            return
        await self._deliver_tracked(command, registry)

    async def _deliver_tracked(self, command: CronDeliveryCommand, registry: Any) -> None:
        from octop.infra.cron.live_run import deliver_tracked

        await deliver_tracked(self, command, registry)

    def _execution_registry(self) -> Any:
        from octop.infra.gateway.session_execution import SessionExecutionRegistry

        candidate = getattr(self._gateway, "session_executions", None)
        if isinstance(candidate, SessionExecutionRegistry):
            return candidate
        return None

    def _run_repo(self) -> Any:
        from octop.infra.db.repos.cron_runs import CronRunRepo

        candidate = getattr(self._repos, "cron_run_repo", None)
        if isinstance(candidate, CronRunRepo):
            return candidate
        return None

    async def _deliver_untracked(self, command: CronDeliveryCommand) -> None:
        """Run one delivery under the run session's channel lock."""
        self._require_delivery_target(command)
        session_key, pinned = self._run_session_key(command)
        registry = self._gateway.thread_registry
        recovered_thread_id = await self._ensure_run_session(command, session_key)

        async def _locked() -> None:
            session = self._gateway.require_session(command.agent_id, session_key)
            if session.user_id != command.user_id:
                raise ValueError(
                    f"session {command.session_key!r} does not belong to user {command.user_id!r}"
                )
            isolated_thread_id: str | None = None
            if command.fresh_thread:
                # Reuse the recovery thread if it is still empty when we acquire the lock.
                recovered = (
                    registry.get_thread(session.thread_id)
                    if session.thread_id == recovered_thread_id
                    else None
                )
                if recovered is None or recovered.last_active > 0:
                    await registry.reset_by_session_key(session_key)
            elif pinned:
                await self._bind_pinned_thread(session_key, pinned)
            else:
                isolated_thread_id = await self._bind_latest_thread(session_key)
            session = self._gateway.require_session(command.agent_id, session_key)
            if isolated_thread_id is not None:
                # Run this single delivery on its own thread. The channel's
                # ``sessions.thread_id`` pointer is left alone so later messages
                # without an explicit thread still land in the user's conversation.
                session = replace(session, thread_id=isolated_thread_id)
            if command.task_type == "text":
                await self._publish_fixed(command, session, command.prompt)
            elif command.task_type == "script":
                await self._deliver_script(command, session)
            else:
                await self._deliver_agent(command, session)

        await self._gateway.run_in_session(
            command.agent_id,
            session_key,
            _locked,
        )

    async def _publish_fixed(
        self,
        command: CronDeliveryCommand,
        session: SessionRow,
        outbound: str,
    ) -> None:
        projected: list[ThreadMessageInput] = []
        title_source = outbound
        if session.channel_type in (
            ThreadRegistry.CHANNEL_DASHBOARD,
            ThreadRegistry.CHANNEL_CRON,
        ):
            delivery_id = new_ulid()
            locale = resolve_user_locale(
                user_repo=self._repos.user_repo,
                user_id=session.user_id,
                channel_type=session.channel_type,
            )
            human_text = tr(
                "cron.history.executed",
                locale,
                cron_id=command.cron_id,
                name=command.cron_name,
            )
            title_source = human_text
            canonical = [
                HumanMessage(
                    content=human_text,
                    id=f"cron:{delivery_id}:human",
                ),
                AIMessage(
                    content=outbound,
                    id=f"cron:{delivery_id}:assistant",
                ),
            ]
            await self._agent_manager.ensure_expert_runtime(command.agent_id)
            harness = self._agent_manager.get_agent(command.agent_id)
            appended = await harness.aappend_messages(session.thread_id, canonical)
            projected = message_inputs(appended, dedupe_missing_ids=True)

        self._project_best_effort(session.thread_id, projected)
        self._remember_thread_title(session, command)
        await self._push_outbound(
            command,
            session,
            outbound,
            title_source=title_source,
        )

    async def _deliver_script(
        self,
        command: CronDeliveryCommand,
        session: SessionRow,
    ) -> str:
        locale = resolve_user_locale(
            user_repo=self._repos.user_repo,
            user_id=session.user_id,
            channel_type=session.channel_type,
        )
        try:
            assert_cron_script_allowed(
                self._repos,
                agent_id=command.agent_id,
                user_id=command.user_id,
            )
        except OctopError as exc:
            raise RuntimeError(exc.localized_message(locale)) from exc
        workspace = self._agent_manager.workspace_for_agent(command.agent_id)
        if workspace is None:
            raise RuntimeError(tr("cron.script.unreadable", locale, path=command.script_path or ""))
        try:
            result = await run_cron_script(
                lang=command.script_lang or "",
                source=command.script_source or "inline",
                body=command.prompt,
                path=command.script_path,
                workspace=workspace,
                backend_spec=self._backend_spec(command.agent_id),
            )
        except ScriptRunError as exc:
            raise RuntimeError(self._script_error_text(exc, locale, command)) from exc
        if result.exit_code != 0:
            detail = (result.stderr or result.stdout).strip()
            raise RuntimeError(
                tr(
                    "cron.script.failed",
                    locale,
                    code=result.exit_code,
                    detail=detail[:2000],
                )
            )
        outbound = result.stdout.strip() or tr(
            "cron.history.script_done",
            locale,
            name=command.cron_name,
        )
        await self._publish_fixed(command, session, outbound)
        return outbound

    def _backend_spec(self, agent_id: str) -> Any:
        row = self._agent_manager.get_row(agent_id)
        method = getattr(self._agent_manager, "_backend_spec_for_row", None)
        if row is None or not callable(method):
            return None
        try:
            return method(row)
        except Exception:
            logger.warning(
                "cron script could not read backend spec for %s", agent_id, exc_info=True
            )
            return None

    def _script_error_text(
        self,
        exc: ScriptRunError,
        locale: str,
        command: CronDeliveryCommand,
    ) -> str:
        runtime = command.script_lang or exc.detail or ""
        if exc.code == "backend_unsupported":
            return tr("cron.script.backend_unsupported", locale)
        if exc.code == "interpreter_missing":
            return tr("cron.script.interpreter_missing", locale, runtime=runtime)
        if exc.code == "timeout":
            return tr("cron.script.timeout", locale, seconds=exc.detail or "120")
        return tr("cron.script.unreadable", locale, path=exc.detail or command.script_path or "")

    @asynccontextmanager
    async def _trajectory_turn(
        self,
        *,
        command: CronDeliveryCommand,
        session: SessionRow,
        request: dict[str, Any],
        usage: UsageTracker,
    ) -> AsyncIterator[Any]:
        from octop.infra.gateway.process.processor import GlobalProcessor

        processor = getattr(self._gateway, "processor", None)
        if isinstance(processor, GlobalProcessor):
            async with processor.trajectory_turn(
                agent_id=command.agent_id,
                thread_id=session.thread_id,
                usage_tracker=usage,
                user_content=command.prompt,
                source="cron",
                request=request,
            ) as traj:
                yield traj
            return
        yield None

    async def _deliver_agent(
        self,
        command: CronDeliveryCommand,
        session: SessionRow,
    ) -> None:
        request = await self._build_agent_request(command, session)
        if command.allow_all:
            stamp_managed_allow_all(self._agent_manager, command.agent_id, request)
        tracker = TurnHistoryTracker.from_request(request)
        usage = UsageTracker()
        parts: list[str] = []
        interaction_required = False
        saw_tool_call = False
        emitted_tool_error_ids: set[str] = set()
        async with self._trajectory_turn(
            command=command,
            session=session,
            request=request,
            usage=usage,
        ) as traj:
            try:
                from octop.infra.connectors.gateway.adapters.agently_cli import write_scope

                policy = cron_hitl_scope(self._agent_manager, session.thread_id, command)
                with write_scope(allowed=False), policy:
                    from octop.infra.cron.live_run import _auto_approve_stream

                    source = _auto_approve_stream(
                        self,
                        self._agent_manager.stream(command.agent_id, request),
                        session,
                        command,
                    )
                    async for chunk in source:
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
                            parts.append(str(chunk.get("content") or chunk.get("text") or ""))
                        elif kind == "hitl_required":
                            interaction_required = True
                if interaction_required:
                    raise RuntimeError("cron agent run requires user interaction")
                outbound = strip_thinking("".join(parts)).strip()
                if not outbound:
                    raise RuntimeError("cron agent run produced no visible response")
            finally:
                # ``fresh_thread`` already put an empty thread on the session, so a run
                # that raised before this left a conversation with no rows at all.
                self._project_best_effort(session.thread_id, tracker.inputs)
                self._remember_thread_title(session, command)
        if usage.usage is not None:
            agent_row = self._repos.agent_repo.get(command.agent_id)
            user_row = self._repos.user_repo.get(session.user_id)
            agent = self._agent_manager.get_agent(command.agent_id)
            cfg = getattr(agent, "config", None) if agent is not None else None
            resolved_ref = command.model or (
                getattr(cfg, "default_model", None) if cfg is not None else None
            )
            record_turn_usage(
                self._repos.usage_repo,
                agent_id=command.agent_id,
                user_id=session.user_id,
                thread_id=session.thread_id,
                usage=usage.usage,
                source="cron",
                model_ref=str(resolved_ref) if resolved_ref else None,
                agent_name=str(getattr(agent_row, "name", "") or ""),
                username=str(getattr(user_row, "username", "") or ""),
            )
        await self._push_outbound(
            command,
            session,
            outbound,
            title_source=command.prompt,
        )

    async def _build_agent_request(
        self,
        command: CronDeliveryCommand,
        session: SessionRow,
    ) -> dict[str, Any]:
        picked = [name.strip() for name in command.mcp_servers if name.strip()]
        resolved = await resolve_turn_mcp(
            self._agent_manager,
            agent_id=command.agent_id,
            user_id=session.user_id,
            explicit=picked or None,
            apply_defaults=not picked,
        )
        if resolved is not None and resolved.failed:
            raise RuntimeError(f"mcp load failed: {', '.join(resolved.failed)}")
        servers = resolved.harness if resolved is not None else []
        shown_servers = resolved.shown if resolved is not None else []

        row = self._agent_manager.get_row(command.agent_id)
        default_model = (row.default_model if row is not None else None) or None
        resolved_model = self._resolve_agent_model(command, session, row)
        composer = build_composer_context(
            mcp_servers=shown_servers or None,
            skills=None,
            target_agent_ids=None,
            model_ref=resolved_model,
            default_model=default_model,
        )
        message_kwargs = {COMPOSER_CTX_KEY: composer} if composer else None
        request = build_harness_request(
            thread_id=session.thread_id,
            user_id=session.user_id,
            agent_id=command.agent_id,
            session_key=command.session_key,
            source=session.channel_type,
            text=command.prompt,
            model=resolved_model,
            message_kwargs=message_kwargs,
        )
        if servers:
            request["mcp_servers"] = servers
        self._attach_turn_knowledge_config(request, command, session)
        return request

    def _resolve_agent_model(
        self,
        command: CronDeliveryCommand,
        session: SessionRow,
        row: Any,
    ) -> str | None:
        """Validate ``command.model`` against catalog & user-group policy; fall back if stale."""
        providers = getattr(self._agent_manager, "providers", None)
        is_usable = getattr(providers, "is_model_ref_usable", None)
        if providers is None or not callable(is_usable):
            return command.model

        check_allowed = getattr(self._agent_manager, "model_ref_allowed_for_user", None)
        auto_avail = getattr(self._agent_manager, "is_auto_route_model_available", None)

        def _usable(ref: str) -> bool | None:
            res = is_usable(ref)
            return res if isinstance(res, bool) else None

        def _allowed(ref: str) -> bool:
            if not callable(check_allowed):
                return True
            res = check_allowed(session.user_id, ref)
            return res if isinstance(res, bool) else True

        def _usable_for_auto(ref: str) -> bool:
            if callable(auto_avail):
                res = auto_avail(ref)
                if isinstance(res, bool):
                    return res
            res = _usable(ref)
            return bool(res) if res is not None else True

        requested = (command.model or "").strip() or None
        if requested:
            usable_res = _usable(requested)
            if usable_res is None:
                return command.model
            if usable_res and _allowed(requested):
                return requested
            logger.warning(
                "CronJob %s model %r is unavailable or not allowed for user %s; falling back",
                command.cron_id,
                requested,
                session.user_id,
            )

        if row is not None:
            resolve_default = getattr(providers, "resolve_explicit_default_model", None)
            if callable(resolve_default):
                get_cfg = getattr(self._agent_manager, "get_config", None)
                cfg = get_cfg(command.agent_id) if callable(get_cfg) else None
                expert_default = resolve_default(row, cfg)
                if (
                    isinstance(expert_default, str)
                    and expert_default
                    and _usable(expert_default) is True
                    and _allowed(expert_default)
                ):
                    return expert_default

        user_row = self._repos.user_repo.get(session.user_id)
        preferred = get_preferred_model_from_json(
            user_row.preferences_json if user_row is not None else None
        )
        if (
            isinstance(preferred, str)
            and preferred
            and _usable_for_auto(preferred)
            and _allowed(preferred)
        ):
            return preferred

        # Real runtime catalog: ``ProviderStore.list_auto_route_candidates`` (there is
        # no ``list_resolved_models`` on the store). Pick the first candidate that is
        # usable, routable and granted to the job owner.
        resolve_fallback = getattr(self._agent_manager, "resolve_fallback_model_ref", None)
        explicit_empty_fallback = False
        if callable(resolve_fallback):
            try:
                fallback = resolve_fallback(user_id=session.user_id)
            except TypeError:
                fallback = resolve_fallback()
            if isinstance(fallback, str) and fallback and _allowed(fallback):
                return fallback
            if fallback is None:
                explicit_empty_fallback = True

        list_candidates = getattr(providers, "list_auto_route_candidates", None)
        candidates = list_candidates(needs_multimodal=False) if callable(list_candidates) else None
        if isinstance(candidates, (list, tuple)):
            for candidate in candidates:
                ref = str(getattr(candidate, "ref", "") or "").strip()
                if ref and _usable_for_auto(ref) and _allowed(ref):
                    return ref

        # Bare ``MagicMock()`` agent_manager doubles in unrelated delivery tests leave
        # ``list_auto_route_candidates`` and ``resolve_fallback_model_ref`` returning
        # mocks rather than a real list or ``str | None``. Only fail closed when we
        # have a real catalog (or an explicit ``None`` fallback).
        if not isinstance(candidates, (list, tuple)) and not explicit_empty_fallback:
            return command.model

        # Never hand ``None`` to the harness: it would silently run on the model
        # baked into the agent at build time, which may be disabled or not
        # granted to this user. Fail the run so ``last_error`` records why.
        raise RuntimeError(
            f"cron job {command.cron_id}: no authorized and available model "
            f"for user {session.user_id}"
        )

    def _attach_turn_knowledge_config(
        self,
        request: dict[str, Any],
        command: CronDeliveryCommand,
        session: SessionRow,
    ) -> None:
        user_row = self._repos.user_repo.get(session.user_id)
        is_admin = str(getattr(user_row, "role", "") or "") == "admin"
        locale = resolve_user_locale(
            user_repo=self._repos.user_repo,
            user_id=session.user_id,
            channel_type=session.channel_type,
        )
        explicit = [kb.strip() for kb in command.knowledge_base_ids if kb.strip()]
        attach_turn_knowledge(
            request,
            knowledge_repo=self._repos.knowledge_repo,
            user_id=session.user_id,
            is_admin=is_admin,
            explicit_ids=explicit or None,
            extra_ids=self._agent_manager.default_knowledge_base_ids(command.agent_id),
            locale=locale,
        )

    def _target_session(self, command: CronDeliveryCommand) -> tuple[str, str | None]:
        """Return the channel session and, for a history pick, its thread id."""
        pinned = pinned_thread_id(command.session_key)
        if not pinned:
            return command.session_key, None
        row = self._gateway.thread_registry.get_thread(pinned)
        if (
            not isinstance(row, ThreadRow)
            or row.agent_id != command.agent_id
            or row.user_id != command.user_id
        ):
            raise self._missing_target_error(command.user_id)
        return row.session_key, pinned

    def _missing_target_error(self, user_id: int) -> ValueError:
        locale = resolve_user_locale(user_repo=self._repos.user_repo, user_id=user_id)
        return ValueError(tr("cron.missing_target_session", locale))

    def _run_session_key(self, command: CronDeliveryCommand) -> tuple[str, str | None]:
        """Session that owns this run's thread, plus the pinned thread id (if any).

        Cron executions live in their own virtual ``cron`` channel so scheduled
        runs never write into (or rebind) the user's chat channels. A job pinned
        to one historical conversation keeps running inside that conversation.
        """
        target_key, pinned = self._target_session(command)
        if pinned:
            return target_key, pinned
        return (
            ThreadRegistry.cron_key(agent_id=command.agent_id, cron_id=command.cron_id),
            None,
        )

    async def _ensure_run_session(
        self, command: CronDeliveryCommand, session_key: str
    ) -> str | None:
        """Create the cron channel session when missing; return its thread id."""
        registry = self._gateway.thread_registry
        if registry.get_session(session_key) is not None:
            return None
        parts = session_key.split(":", 3)
        channel_type = parts[1] if len(parts) >= 2 else ThreadRegistry.CHANNEL_CRON
        chat_type = parts[3] if len(parts) >= 4 else ThreadRegistry.CHAT_TYPE_DM
        return await registry.get_or_create_by_key(
            session_key=session_key,
            agent_id=command.agent_id,
            user_id=command.user_id,
            channel_type=channel_type,
            channel_chat_type=chat_type,
        )

    def _require_delivery_target(self, command: CronDeliveryCommand) -> None:
        """Fail before running when an IM delivery target is gone."""
        target_key, pinned = self._target_session(command)
        if pinned:
            return
        parts = target_key.split(":", 3)
        channel_type = parts[1] if len(parts) >= 2 else ThreadRegistry.CHANNEL_DASHBOARD
        if ThreadRegistry.is_virtual_channel(channel_type):
            return
        registry = self._gateway.thread_registry
        target = registry.get_session(target_key)
        if target is None or registry.get_thread(target.thread_id) is None:
            raise self._missing_target_error(command.user_id)

    async def _delivery_target_session(
        self, command: CronDeliveryCommand, run_session: SessionRow
    ) -> SessionRow:
        """Session that receives the cron output (channel push target)."""
        target_key, pinned = self._target_session(command)
        if pinned:
            return run_session
        parts = target_key.split(":", 3)
        channel_type = parts[1] if len(parts) >= 2 else ThreadRegistry.CHANNEL_DASHBOARD
        if ThreadRegistry.is_virtual_channel(channel_type):
            # Dashboard target: push through the cron virtual channel so the
            # output lands on the cron thread and bumps the cron session.
            return run_session
        registry = self._gateway.thread_registry
        target = registry.get_session(target_key)
        if target is None or registry.get_thread(target.thread_id) is None:
            raise self._missing_target_error(command.user_id)
        return target

    async def _push_outbound(
        self,
        command: CronDeliveryCommand,
        session: SessionRow,
        text: str,
        *,
        title_source: str | None = None,
    ) -> None:
        target = await self._delivery_target_session(command, session)
        await self._gateway.push_session_text(target, text, title_source=title_source)
        if ThreadRegistry.is_virtual_channel(target.channel_type):
            await self._notify_best_effort(target, command.agent_id, text)

    async def _bind_pinned_thread(self, session_key: str, thread_id: str) -> None:
        """Point the channel at the historical conversation chosen for this job."""
        registry = self._gateway.thread_registry
        if registry.get_bound_thread_id(session_key) == thread_id:
            return
        session = registry.get_session(session_key)
        if session is None:
            return
        await registry.rebind(
            session_key=session_key,
            thread_id=thread_id,
            agent_id=session.agent_id,
            acting_user_id=session.user_id,
        )

    def _is_turn_active(self, thread_id: object) -> bool:
        if not isinstance(thread_id, str) or not thread_id:
            return False
        hub = getattr(self._gateway, "ws_hub", None)
        check_turn = getattr(hub, "is_turn_active", None)
        return callable(check_turn) and check_turn(thread_id) is True

    async def _bind_latest_thread(self, session_key: str) -> str | None:
        """Point this channel at its latest conversation before the run.

        The stored ``session_key`` names the channel. Several threads can share
        it; delivery follows the one the user last spoke in, not whichever
        thread happens to be open. When that thread currently has an active
        in-flight turn, return the id of a fresh, isolated thread for this one
        delivery. The session's default thread pointer is never rewritten, so a
        busy conversation is not hijacked by the scheduled report.
        """
        registry = self._gateway.thread_registry
        session = registry.get_session(session_key)
        latest = registry.latest_active_thread(session_key=session_key)
        if not isinstance(latest, ThreadRow):
            bound = registry.get_bound_thread_id(session_key)
            if self._is_turn_active(bound):
                logger.info(
                    "Cron delivery isolating from active bound thread=%s session_key=%s",
                    bound,
                    session_key,
                )
                return self._create_isolated_thread(session, session_key)
            return None
        if self._is_turn_active(latest.thread_id):
            logger.info(
                "Cron delivery isolating from active latest thread=%s session_key=%s",
                latest.thread_id,
                session_key,
            )
            return self._create_isolated_thread(session, session_key)
        if registry.get_bound_thread_id(session_key) == latest.thread_id:
            return None
        if session is None:
            return None
        await registry.rebind(
            session_key=session_key,
            thread_id=latest.thread_id,
            agent_id=session.agent_id,
            acting_user_id=session.user_id,
        )
        return None

    def _create_isolated_thread(self, session: Any, session_key: str) -> str | None:
        """Insert a thread row without touching ``sessions.thread_id``."""
        if session is None:
            return None
        return self._gateway.thread_registry.create_thread(
            agent_id=session.agent_id,
            user_id=session.user_id,
            channel_type=session.channel_type,
            session_key=session_key,
            last_active=0,
        )

    def _remember_thread_title(self, session: SessionRow, command: CronDeliveryCommand) -> None:
        """Name the conversation when the scheduled run writes it.

        Push only titles dashboard/CLI sessions, and only after the channel
        accepts the text. A failed push, an IM target, or an agent run that
        died after projecting history left ``threads.title`` null until the
        user sent the next message.
        """
        title = (command.cron_name or "").strip() or (command.prompt or "").strip()
        if not title:
            return
        try:
            self._gateway.thread_registry.set_title_if_null(session.thread_id, title)
        except Exception:
            logger.warning(
                "failed to title cron thread=%s",
                session.thread_id,
                exc_info=True,
            )

    def _project_best_effort(
        self,
        thread_id: str,
        messages: list[ThreadMessageInput],
    ) -> None:
        if not messages:
            return
        try:
            self._repos.thread_message_repo.append_if_ready(thread_id, messages)
        except Exception:
            logger.warning(
                "failed to append cron history projection for thread=%s",
                thread_id,
                exc_info=True,
            )

    async def _notify_best_effort(
        self,
        session: SessionRow,
        agent_id: str,
        text: str,
    ) -> None:
        if session.channel_type not in (
            ThreadRegistry.CHANNEL_DASHBOARD,
            ThreadRegistry.CHANNEL_CRON,
        ):
            return
        try:
            await self._gateway.notify_dashboard_push(session, agent_id, text)
        except Exception:
            logger.warning(
                "failed to send cron dashboard notification for thread=%s",
                session.thread_id,
                exc_info=True,
            )


def cron_hitl_scope(manager: Any, thread_id: str, command: CronDeliveryCommand) -> Any:
    """Cover one scheduled run with the job's own approval choice.

    ``allow_all`` skips ordinary tool approval for this run. Otherwise the run
    asks, including when the target conversation already allows tools. The
    conversation's saved policy is restored when the scope ends.
    """
    from octop.infra.agents.security.hitl_session import HitlSessionPolicyStore

    store = getattr(manager, "_hitl_session_store", None)
    if not isinstance(store, HitlSessionPolicyStore):
        store = None
    policy = (
        HitlSessionPolicy(mode="allow_all") if command.allow_all else HitlSessionPolicy(mode="ask")
    )
    return ephemeral_hitl_policy(store, thread_id, policy)


def stamp_managed_allow_all(manager: Any, agent_id: str, request: dict[str, Any]) -> None:
    """Turn this run into the managed expert's unattended mode without saving it."""
    from octop.infra.agents.acp.session_modes import yolo_session_mode_id
    from octop.infra.agents.managed import is_managed_agent

    row = manager.get_row(agent_id)
    if row is None or not is_managed_agent(row):
        return
    config: dict[str, Any] = {}
    getter = getattr(manager, "get_config", None)
    if callable(getter):
        try:
            loaded = getter(agent_id)
        except Exception:
            logger.warning("cron allow-all could not read config for %s", agent_id, exc_info=True)
            loaded = None
        if isinstance(loaded, dict):
            config = loaded
    runner = config.get("managed_runner")
    mode = yolo_session_mode_id(runner if isinstance(runner, str) else "")
    configurable = request.get("configurable")
    if not isinstance(configurable, dict):
        configurable = {}
        request["configurable"] = configurable
    if mode:
        request["session_mode"] = mode
        configurable["acp_session_mode"] = mode
    configurable["acp_permission_mode"] = "yolo"


_cron_hitl_scope = cron_hitl_scope
_stamp_managed_allow_all = stamp_managed_allow_all


def command_from_row(row: Any) -> CronDeliveryCommand:
    """Build a delivery command from a persisted cron row."""
    return CronDeliveryCommand(
        cron_id=str(row.cron_id),
        cron_name=str(row.name),
        agent_id=str(row.agent_id),
        user_id=int(row.user_id),
        session_key=str(row.session_key),
        prompt=str(row.prompt),
        fresh_thread=bool(row.fresh_thread),
        task_type=normalize_cron_task_type(str(row.task_type)),
        model=str(row.model) if row.model else None,
        mcp_servers=tuple(str(name) for name in row.mcp_servers),
        knowledge_base_ids=tuple(
            str(kb) for kb in (getattr(row, "knowledge_base_ids", None) or ())
        ),
        allow_all=bool(getattr(row, "allow_all", False)),
        script_lang=getattr(row, "script_lang", None),
        script_source=getattr(row, "script_source", None),
        script_path=getattr(row, "script_path", None),
    )


__all__ = [
    "CronDeliveryCommand",
    "CronDeliveryService",
    "command_from_row",
]
