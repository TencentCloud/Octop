"""Gateway — global AI interaction entry point."""

from __future__ import annotations

import asyncio
import json
import logging
import random
import time
import uuid
from collections.abc import Awaitable, Callable
from contextlib import suppress
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from octop_gateway.channel import ChannelCredentialsError
from octop_gateway.channels import ChannelKind
from octop_gateway.manager import ChannelManager
from octop_gateway.models import ChannelSubject, ContentPart, InboundMessage

from octop.i18n import channel_probe_incomplete, channel_runtime_reason, tr
from octop.infra.db.lease import LEASE_SECONDS, RECONCILE_SECONDS
from octop.infra.db.repos.channels import ChannelRow
from octop.infra.db.repos.sessions import SessionRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.cli import CLI_CHANNEL_ID, CliChannel, CliHub
from octop.infra.gateway.history_backfill import HistoryBackfillQueue
from octop.infra.gateway.media.staging import ChannelMedia, MediaStaging, StagingChannelManager
from octop.infra.gateway.process.interactive_answers import ChannelAnswer
from octop.infra.gateway.process.processor import GlobalProcessor
from octop.infra.gateway.process.response_mode import (
    ChannelResponseMode,
    normalize_channel_response_mode,
    processor_for_response_mode,
    qq_channel_response_mode,
    wrap_weixin_stream_processor,
)
from octop.infra.gateway.slash.dispatcher import SlashDispatcher, build_default_dispatcher
from octop.infra.gateway.steer import SteerCoordinator
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.gateway.ws import (
    WS_CHANNEL_ID,
    WebSocketChannel,
    WebSocketHub,
)
from octop.infra.utils.locale import DEFAULT_LOCALE, Locale, resolve_locale, resolve_user_locale

if TYPE_CHECKING:
    from octop.infra.agents.manager import AgentManager
    from octop.infra.db.services import RepoBundle

logger = logging.getLogger(__name__)

# Re-export for api/cli importers
__all__ = [
    "ChannelCreateSpec",
    "ChannelKind",
    "ChannelRuntimeStatus",
    "Gateway",
    "SlashRuntimeMeta",
]


@dataclass(frozen=True)
class SlashRuntimeMeta:
    version: str
    started_at: int


@dataclass(frozen=True)
class ChannelRuntimeStatus:
    """Live connection state for a channel.

    ``reason`` is a locale-neutral code (``disabled`` / ``unregistered`` /
    ``error``) localized at serialization time; ``detail`` carries free-form
    diagnostics (e.g. an exception message) shown alongside the reason.
    """

    connected: bool
    reason: str | None = None
    detail: str | None = None
    updated_at: int = 0
    lease_owner: str | None = None
    lease_until: int | None = None


@dataclass
class ChannelCreateSpec:
    channel_id: str
    agent_id: str
    user_id: int
    kind: ChannelKind | str
    name: str
    config: dict[str, Any] = field(default_factory=dict)


async def _probe_processor(_msg: Any) -> Any:
    """Stub processor for ephemeral channel probe instances."""
    if False:  # pragma: no cover - makes this an async generator
        yield None


@dataclass
class _ChannelLease:
    token: str
    generation: int
    media: ChannelMedia


class Gateway:
    """Global AI interaction entry point.

    Owns the octop-gateway ChannelManager. Routes IM messages
    by ``InboundMessage.tenant_id`` (== agent ULID) via GlobalProcessor.
    """

    def __init__(
        self,
        *,
        agent_manager: AgentManager,
        repos: RepoBundle,
        trajectory_service: Any | None = None,
        instance_id: str | None = None,
    ) -> None:
        self._agent_manager = agent_manager
        self._repos = repos
        self._instance_id = instance_id or uuid.uuid4().hex
        self._trajectory_service = trajectory_service
        self._thread_registry = ThreadRegistry(
            session_repo=repos.session_repo,
            thread_repo=repos.thread_repo,
        )
        self._channel_manager: ChannelManager | None = None
        self._processor: GlobalProcessor | None = None
        self._dispatcher = build_default_dispatcher()
        self._slash_meta: SlashRuntimeMeta | None = None
        self._ws_hub = WebSocketHub()
        self._cli_hub = CliHub()
        self._steer = SteerCoordinator()
        from octop.infra.gateway.session_execution import SessionExecutionRegistry

        self._session_executions = SessionExecutionRegistry()
        self._cancel_broadcaster: Callable[[str, str], None] | None = None
        self._ws_channel: WebSocketChannel | None = None
        self._cli_channel: CliChannel | None = None
        self._runtime_status: dict[str, ChannelRuntimeStatus] = {}
        self._held_channels: dict[str, _ChannelLease] = {}
        self._media_staging = MediaStaging()
        self._claim_channels = True
        self._reconcile_task: asyncio.Task[None] | None = None
        self._welcome_tasks: set[asyncio.Task[None]] = set()
        self._history_backfill = HistoryBackfillQueue()

    def replace_repos(self, repos: RepoBundle) -> None:
        """Point channel/thread persistence at a rebound control-plane pool."""
        self._repos = repos
        self._thread_registry.replace_repos(
            session_repo=repos.session_repo,
            thread_repo=repos.thread_repo,
        )
        if self._processor is not None:
            self._processor.replace_thread_message_repo(repos.thread_message_repo)
            self._processor.replace_care_push_repo(repos.care_push_repo)
            self._processor.hitl_coordinator.session_policies.replace_repo(repos.thread_repo)

    @property
    def ws_hub(self) -> WebSocketHub:
        return self._ws_hub

    @property
    def steer(self) -> SteerCoordinator:
        return self._steer

    @property
    def session_executions(self) -> Any:
        """Live scheduled-run occupancy, keyed by conversation."""
        return self._session_executions

    @property
    def cli_hub(self) -> CliHub:
        return self._cli_hub

    @property
    def cli_channel_id(self) -> str:
        return CLI_CHANNEL_ID

    @property
    def channel_manager(self) -> ChannelManager | None:
        return self._channel_manager

    @property
    def dashboard_channel_id(self) -> str:
        return WS_CHANNEL_ID

    @property
    def slash_dispatcher(self) -> SlashDispatcher:
        return self._dispatcher

    @property
    def processor(self) -> GlobalProcessor:
        if self._processor is None:
            raise RuntimeError("gateway not booted")
        return self._processor

    @property
    def history_backfill(self) -> HistoryBackfillQueue:
        return self._history_backfill

    @property
    def slash_meta(self) -> SlashRuntimeMeta | None:
        return self._slash_meta

    def set_slash_meta(self, *, version: str, started_at: int) -> None:
        self._slash_meta = SlashRuntimeMeta(version=version, started_at=started_at)

    @property
    def thread_registry(self) -> ThreadRegistry:
        return self._thread_registry

    def get_runtime_status(self, channel_id: str) -> ChannelRuntimeStatus | None:
        status = self._runtime_status.get(channel_id)
        if status is None or status.reason in ("disabled", "unregistered", "other_instance"):
            return status
        channel = self._channel_manager.get_channel(channel_id) if self._channel_manager else None
        connected = getattr(channel, "is_connected", None)
        if isinstance(connected, bool):
            detail = getattr(channel, "runtime_error", None)
            detail = detail if isinstance(detail, str) else None
            if connected != status.connected or detail != status.detail:
                self._set_runtime_status(
                    channel_id,
                    connected=connected,
                    reason=None if connected else "error",
                    detail=detail,
                )
        return self._runtime_status.get(channel_id)

    def runtime_status_to_dict(
        self, channel_id: str, *, locale: Locale = DEFAULT_LOCALE
    ) -> dict[str, Any] | None:
        status = self.get_runtime_status(channel_id)
        if status is None:
            return None
        error: str | None = None
        if status.reason is not None:
            error = channel_runtime_reason(status.reason, locale)
            if status.detail:
                detail = self._format_probe_error(RuntimeError(status.detail), locale)
                error = f"{error}: {detail}"
        out: dict[str, Any] = {
            "connected": status.connected,
            "error": error,
            "updated_at": status.updated_at,
        }
        channel = self._channel_manager.get_channel(channel_id) if self._channel_manager else None
        metrics = getattr(channel, "health_metrics", None)
        if callable(metrics):
            out.update(metrics())
        if status.lease_owner:
            out["lease_owner"] = status.lease_owner
        if status.lease_until is not None:
            out["lease_until"] = status.lease_until
        return out

    def channel_health(self) -> list[dict[str, Any]]:
        """Per-channel liveness counters. Message bodies are not included."""
        if self._channel_manager is None:
            return []
        rows: list[dict[str, Any]] = []
        for channel_id in self._channel_manager.channel_ids:
            channel = self._channel_manager.get_channel(channel_id)
            status = self.get_runtime_status(channel_id)
            metrics = getattr(channel, "health_metrics", None)
            row: dict[str, Any] = {
                "id": channel_id,
                "type": getattr(channel, "channel_type", ""),
                "connected": bool(status.connected) if status is not None else False,
            }
            if callable(metrics):
                row.update(metrics())
            rows.append(row)
        return rows

    async def boot(
        self,
        *,
        serve_background: bool = True,
        register_im_channels: bool = True,
    ) -> None:
        """Start the processor and built-in channels.

        ``serve_background=False`` skips the channel reconcile loop.
        ``register_im_channels=False`` skips DB-backed IM channels. ``octop acp``
        uses that so an IDE handshake is not blocked on bot network setup.
        """
        from octop.infra.gateway.process.channel_thinking import (
            install_channel_thinking_clean,
        )

        install_channel_thinking_clean()
        from octop.infra.gateway.hitl.coordinator import HitlChannelCoordinator
        from octop.infra.gateway.hitl.store import HitlPendingStore

        self._processor = GlobalProcessor(
            agent_manager=self._agent_manager,
            thread_registry=self._thread_registry,
            audit_repo=self._repos.audit_repo,
            agent_repo=self._repos.agent_repo,
            user_repo=self._repos.user_repo,
            connector_repo=self._repos.connector_repo,
            knowledge_repo=self._repos.knowledge_repo,
            settings_repo=self._repos.settings_repo,
            provider_repo=self._repos.provider_repo,
            dispatcher=self._dispatcher,
            usage_repo=self._repos.usage_repo,
            thread_message_repo=self._repos.thread_message_repo,
            care_push_repo=self._repos.care_push_repo,
            gateway=self,
            resolve_channel_media=self._media_for_inbound,
            hitl=HitlChannelCoordinator(store=HitlPendingStore(repo=self._repos.hitl_pending_repo)),
            trajectory_service=self._trajectory_service,
        )
        self._processor.hitl_coordinator.set_resume_handoff(self._session_executions.submit)
        self._processor.hitl_coordinator.set_native_approval_sender(self._send_native_approval)

        from octop.infra.gateway.channels.telegram_bridge import is_telegram_button_reply

        self._channel_manager = StagingChannelManager(
            channels={},
            control_message_predicate=is_telegram_button_reply,
            media_backend=self._media_staging,
        )
        self._channel_manager.set_pre_lock_handler(self._preempt_cancel_on_stop)
        await self._channel_manager.start()

        self._ws_channel = WebSocketChannel(
            self._processor,
            hub=self._ws_hub,
            steer=self._steer,
            channel_id=WS_CHANNEL_ID,
        )
        await self._channel_manager.add_channel(self._ws_channel)

        self._cli_channel = CliChannel(
            self._processor,
            hub=self._cli_hub,
            channel_id=CLI_CHANNEL_ID,
        )
        await self._channel_manager.add_channel(self._cli_channel)

        self._claim_channels = serve_background and register_im_channels
        if serve_background and register_im_channels:
            await self.reconcile_channels()
            self._reconcile_task = asyncio.create_task(
                self._reconcile_loop(),
                name="channel-reconcile",
            )

        skip = "" if register_im_channels else " (IM channels skipped)"
        logger.info("Gateway booted; instance %s%s", self._instance_id, skip)

    def _media_for_inbound(self, msg: InboundMessage) -> ChannelMedia | None:
        """Validate the SDK route against the current lease before waking an agent."""
        held = self._held_channels.get(msg.channel_id)
        if held is None or self._media_staging.starting.get(held.media) is not held.media:
            return None
        row = self._repos.channel_repo.get(msg.channel_id)
        if (
            row is None
            or not row.enabled
            or row.kind != msg.channel_type
            or row.agent_id != msg.tenant_id
            or row.runtime_lease_owner != self._instance_id
            or row.runtime_lease_token != held.token
            or row.runtime_generation != held.generation
            or (row.runtime_lease_until or 0) <= time.time()
        ):
            return None
        return held.media

    async def refresh_media_backends(self) -> None:
        """Keep the lease binding across agent startup and workspace replacement."""
        if self._channel_manager:
            for channel_id, held in self._held_channels.items():
                channel = self._channel_manager.get_channel(channel_id)
                if channel is not None:
                    channel.set_media_backend(held.media)

    async def reload_plugin_channels(self, apply: Callable[[], None], *, kinds: set[str]) -> None:
        """Stop plugin channels before replacing factories; preserve DB rows."""
        rows = [
            row
            for row in self._repos.channel_repo.list_all(include_disabled=False)
            if row.kind in kinds
        ]
        if self._channel_manager is not None:
            for row in rows:
                await self._unregister(row.channel_id)
        apply()
        if self._channel_manager is not None:
            for row in rows:
                await self._safe_register_channel(row)

    async def reload_channels_from_db(self) -> None:
        """Drop and re-register enabled IM channels from the DB.

        Used after backup restore so Gateway matches the replaced ``channels``
        table without a process restart. Built-in dashboard/cli channels stay
        registered. Call after agents have been rehydrated so media backends
        can resolve.
        """
        if not self._channel_manager or not self._processor:
            return

        builtin = {WS_CHANNEL_ID, CLI_CHANNEL_ID}
        live_ids = [cid for cid in self._channel_manager.channel_ids if cid not in builtin]
        for channel_id in live_ids:
            await self._unregister(channel_id)

        for channel_id in list(self._runtime_status):
            if channel_id not in builtin:
                self._runtime_status.pop(channel_id, None)

        await self.reconcile_channels()
        await self.refresh_media_backends()
        enabled = self._repos.channel_repo.list_all(include_disabled=False)
        logger.info("Gateway channels reloaded from DB (%d enabled)", len(enabled))

    async def shutdown(self) -> None:
        if self._processor is not None:
            await self._processor.hitl_coordinator.stop_dashboard_resumes()
        welcome_tasks = list(self._welcome_tasks)
        for welcome in welcome_tasks:
            welcome.cancel()
        for welcome in welcome_tasks:
            with suppress(asyncio.CancelledError):
                await welcome
        self._welcome_tasks.clear()
        await self._history_backfill.close()
        task = self._reconcile_task
        self._reconcile_task = None
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        held = list(self._held_channels.items())
        if self._channel_manager:
            await self._channel_manager.stop()
        for channel_id, lease in held:
            lease.media.close()
            self._repos.channel_repo.release_runtime_lease(channel_id, token=lease.token)
        self._held_channels.clear()
        self._channel_manager = None
        self._processor = None
        self._ws_channel = None
        self._cli_channel = None
        self._runtime_status.clear()

    def list_channels(self, agent_id: str) -> list[ChannelRow]:
        return self._repos.channel_repo.list_by_agent(agent_id)

    def get_channel(self, channel_id: str) -> ChannelRow | None:
        return self._repos.channel_repo.get(channel_id)

    async def create_channel(self, spec: ChannelCreateSpec) -> ChannelRow:
        from octop.infra.gateway.channels.telegram_bridge import validate_telegram_config

        validate_telegram_config(str(spec.kind), spec.config)
        config_json = json.dumps(spec.config)
        existing = self._repos.channel_repo.get_by_agent_and_name(spec.agent_id, spec.name)
        if existing is not None:
            if existing.kind != str(spec.kind):
                raise OctopError(
                    ErrorCode.CHANNEL_NAME_TAKEN,
                    f"channel name {spec.name!r} already in use by kind {existing.kind!r}",
                )
            row = await self.update_channel(
                existing.channel_id,
                kind=str(spec.kind),
                name=spec.name,
                config_json=config_json,
                enabled=1,
            )
            assert row is not None
            return row

        self._repos.channel_repo.create(
            channel_id=spec.channel_id,
            agent_id=spec.agent_id,
            user_id=spec.user_id,
            kind=str(spec.kind),
            name=spec.name,
            config_json=config_json,
        )
        row = self._repos.channel_repo.get(spec.channel_id)
        assert row is not None
        self._sync_dm_channel_binding(row)
        if row.enabled:
            await self._safe_register_channel(row)
            if row.channel_id in self._held_channels:
                self._schedule_install_welcome(row)
        else:
            self._set_runtime_status(row.channel_id, connected=False, reason="disabled")
        self._sync_managed_connector(row)
        return row

    async def update_channel(
        self,
        channel_id: str,
        *,
        kind: str | None = None,
        name: str | None = None,
        config_json: str | None = None,
        enabled: int | None = None,
    ) -> ChannelRow | None:
        from octop.infra.gateway.channels.telegram_bridge import validate_telegram_config

        existing = self._repos.channel_repo.get(channel_id)
        if existing is None:
            return None
        was_enabled = bool(existing.enabled)
        previous_kind = existing.kind
        effective_kind = kind or existing.kind
        next_name = name if name is not None else existing.name
        next_enabled = bool(enabled) if enabled is not None else was_enabled
        existing_config = self._config_from_row(existing)
        next_config = json.loads(config_json) if config_json is not None else existing_config
        if (
            effective_kind == existing.kind
            and next_name == existing.name
            and next_enabled == was_enabled
            and next_config == existing_config
            and (not next_enabled or channel_id in self._held_channels)
        ):
            self._sync_dm_channel_binding(existing)
            return existing
        if effective_kind == "telegram":
            validate_telegram_config(effective_kind, next_config)
        self._repos.channel_repo.update(
            channel_id,
            kind=kind,
            name=name,
            config_json=config_json,
            enabled=bool(enabled) if enabled is not None else None,
        )
        row = self._repos.channel_repo.get(channel_id)
        if row is not None:
            self._sync_dm_channel_binding(row, previous_kind=previous_kind)
        await self._unregister(channel_id)
        if row and row.enabled:
            await self._safe_register_channel(row)
            if not was_enabled and row.channel_id in self._held_channels:
                self._schedule_install_welcome(row)
        elif row is not None:
            self._set_runtime_status(channel_id, connected=False, reason="disabled")
        if row is not None and (config_json is not None or name is not None):
            self._sync_managed_connector(row)
        return row

    async def delete_channel(self, channel_id: str) -> None:
        row = self._repos.channel_repo.get(channel_id)
        self._repos.channel_repo.delete(channel_id)
        if row is not None:
            self._repos.session_repo.clear_dm_channel(
                agent_id=row.agent_id,
                channel_type=row.kind,
                channel_id=row.channel_id,
            )
            self._cleanup_managed_connector(row)
        await self._unregister(channel_id)
        self._runtime_status.pop(channel_id, None)

    def _can_user_install_cli(self, user_id: int) -> bool:
        from octop.infra.users.identity import User
        from octop.infra.users.permissions import user_has_permission

        row = self._repos.user_repo.get(user_id)
        if row is None:
            return False
        user = User(
            id=row.id,
            username=row.username,
            role=row.role,
            display_name=row.display_name,
            permissions=list(row.permissions),
        )
        return user_has_permission(user, "connectors")

    def _invalidate_user_mcp_cache(self, user_id: int) -> None:
        invalidator = getattr(self._agent_manager, "invalidate_mcp_tool_cache", None)
        if callable(invalidator):
            invalidator(user_id)

    def _sync_managed_connector(self, row: ChannelRow) -> None:
        from octop.infra.connectors.channel_sync import sync_channel_connector

        try:
            sync_channel_connector(
                repos=self._repos,
                channel_row=row,
                can_install_cli=self._can_user_install_cli(row.user_id),
                on_changed=lambda: self._invalidate_user_mcp_cache(row.user_id),
            )
        except Exception:
            logger.warning(
                "gateway: managed connector sync failed for channel=%s",
                row.channel_id,
                exc_info=True,
            )

    def _cleanup_managed_connector(self, row: ChannelRow) -> None:
        from octop.infra.connectors.channel_sync import cleanup_channel_connector

        try:
            cleanup_channel_connector(
                repos=self._repos,
                channel_row=row,
                on_changed=lambda: self._invalidate_user_mcp_cache(row.user_id),
            )
        except Exception:
            logger.warning(
                "gateway: managed connector cleanup failed for channel=%s",
                row.channel_id,
                exc_info=True,
            )

    def managed_connector_summary(self, row: ChannelRow) -> dict[str, Any] | None:
        from octop.infra.connectors.channel_sync import get_managed_connector_summary

        try:
            return get_managed_connector_summary(
                connector_repo=self._repos.connector_repo,
                user_id=row.user_id,
                channel_id=row.channel_id,
            )
        except Exception:
            logger.warning(
                "gateway: managed connector summary failed for channel=%s",
                row.channel_id,
                exc_info=True,
            )
            return None

    def _sync_dm_channel_binding(
        self, row: ChannelRow, *, previous_kind: str | None = None
    ) -> None:
        """Keep direct-message sessions on the binding just saved."""
        if previous_kind and previous_kind != row.kind:
            self._repos.session_repo.clear_dm_channel(
                agent_id=row.agent_id,
                channel_type=previous_kind,
                channel_id=row.channel_id,
            )
        self._repos.session_repo.assign_dm_channel(
            agent_id=row.agent_id,
            channel_type=row.kind,
            channel_id=row.channel_id,
        )

    def require_session(self, agent_id: str, session_key: str) -> SessionRow:
        """Return a session after validating its owning agent."""
        session = self._thread_registry.get_session(session_key)
        if session is None:
            raise ValueError(f"session {session_key!r} not found")
        if session.agent_id != agent_id:
            raise ValueError(f"session {session_key!r} does not belong to agent {agent_id!r}")
        return session

    def _bump_virtual_session(self, session: SessionRow, text: str) -> None:
        self._thread_registry.touch_last_active(session.thread_id)
        if text:
            self._thread_registry.set_title_if_null(session.thread_id, text)
        self._thread_registry.increment_unread(session.session_key)

    async def run_in_session(
        self,
        agent_id: str,
        session_key: str,
        operation: Callable[[], Awaitable[None]],
    ) -> None:
        """Serialize a proactive operation with inbound turns for its session."""
        session = self.require_session(agent_id, session_key)
        manager = self._require_channel_manager()
        channel_id = self._channel_id_for_session(session)
        await manager.run_in_session(channel_id, session_key, operation)

    async def push_text_from_session(
        self,
        agent_id: str,
        session_key: str,
        text: str,
    ) -> None:
        """Push complete text without running the agent."""

        async def _locked() -> None:
            session = self.require_session(agent_id, session_key)
            await self.push_session_text(session, text, title_source=text)
            if session.channel_type == ThreadRegistry.CHANNEL_DASHBOARD:
                await self.notify_dashboard_push(session, agent_id, text)

        await self.run_in_session(agent_id, session_key, _locked)

    async def _send_native_approval(self, record: Any) -> bool:
        """Send a HITL pause as the channel's native approval card.

        False means the caller should emit the plain-text card instead. The
        dashboard and CLI keep their own approval UI.
        """
        if record.channel_type in (
            ThreadRegistry.CHANNEL_DASHBOARD,
            ThreadRegistry.CHANNEL_CLI,
        ):
            return False
        session = self._thread_registry.get_session(record.session_key)
        if session is None:
            return False
        from octop.infra.gateway.hitl.approval_prompt import build_approval_prompt
        from octop.infra.utils.locale import resolve_user_locale

        locale = resolve_user_locale(
            user_repo=self._repos.user_repo,
            user_id=record.user_id,
            channel_type=record.channel_type,
        )
        question_index = int(getattr(record, "ask_question_index", 0) or 0)
        prompt = build_approval_prompt(
            record.action_requests,
            record.pending_id,
            locale,
            question_index=question_index,
        )
        if prompt is None:
            return False
        return await self.request_session_approval(session, prompt)

    async def request_session_approval(self, session: SessionRow, prompt: Any) -> bool:
        """Show a native approval card on this session's channel.

        False means the caller should send the plain-text card instead.
        """
        if self._channel_manager is None:
            return False
        try:
            channel_id = self._channel_id_for_session(session)
        except Exception:
            return False
        channel = self._channel_manager.get_channel(channel_id)
        request_approval = getattr(channel, "request_approval", None)
        if not callable(request_approval):
            return False
        await request_approval(session.to_channel_subject(), prompt)
        return True

    async def push_session_text(
        self,
        session: SessionRow,
        text: str,
        *,
        title_source: str | None = None,
    ) -> None:
        """Deliver one complete proactive message to a resolved session."""
        channel_id = self._channel_id_for_session(session)
        try:
            await self.push_text(
                session.channel_type,
                channel_id,
                self._resolve_push_subject(session),
                text,
            )
        finally:
            # Title the conversation even when the channel push fails. Otherwise
            # the thread stays "New Chat" until the user sends a follow-up.
            if ThreadRegistry.is_virtual_channel(session.channel_type):
                self._bump_virtual_session(session, title_source or text)

    def _channel_id_for_session(self, session: SessionRow) -> str:
        if session.channel_type == ThreadRegistry.CHANNEL_DASHBOARD:
            return WS_CHANNEL_ID
        if session.channel_type == ThreadRegistry.CHANNEL_CLI:
            return CLI_CHANNEL_ID
        if ThreadRegistry.is_virtual_channel(session.channel_type):
            if not session.channel_id:
                raise ValueError(f"session is {session.channel_type!r} but has no channel_id bound")
            return session.channel_id
        channel_id = session.channel_id
        if channel_id and self.get_channel(channel_id) is not None:
            return channel_id
        locale = resolve_user_locale(
            user_repo=self._repos.user_repo,
            user_id=session.user_id,
            channel_type=session.channel_type,
        )
        raise ValueError(tr("channel.delivery_unbound", locale))

    def _resolve_push_subject(self, session: SessionRow) -> ChannelSubject:
        """Build ChannelSubject from session; IM routing enrichment is in octop-gateway."""
        subject = session.to_channel_subject()
        if not ThreadRegistry.is_virtual_channel(session.channel_type):
            return subject
        metadata = dict(subject.metadata or {})
        metadata["thread_id"] = session.thread_id
        return ChannelSubject(
            subject_id=subject.subject_id,
            first_seen=subject.first_seen,
            last_seen=subject.last_seen,
            display_name=subject.display_name,
            chat_type=subject.chat_type,
            metadata=metadata,
        )

    async def notify_dashboard_push(
        self,
        session: SessionRow,
        agent_id: str,
        text: str,
    ) -> None:
        """Fan out a toast payload to the owner's dashboard notification sockets."""
        if not text.strip():
            return
        row = self._agent_manager.get_row(agent_id)
        name = getattr(row, "name", None) if row is not None else None
        agent_name = str(name).strip() if isinstance(name, str) and name.strip() else agent_id
        await self._ws_hub.push_to_user(
            session.user_id,
            {
                "type": "dashboard_push",
                "agent_id": agent_id,
                "thread_id": session.thread_id,
                "text": text,
                "agent_name": agent_name,
            },
        )

    def _require_channel_manager(self) -> ChannelManager:
        if self._channel_manager is None:
            raise RuntimeError("gateway not booted")
        return self._channel_manager

    def set_cancel_broadcaster(self, broadcaster: Callable[[str, str], None] | None) -> None:
        """Register a cluster cancel publisher invoked on local stop requests.

        Multi-replica deployments (e.g. PG LISTEN/NOTIFY) plug a publisher here;
        peer replicas receiving a notification call
        ``cancel_thread_turn(agent_id, thread_id, propagate=False)``.
        """
        self._cancel_broadcaster = broadcaster

    def cancel_thread_turn(
        self,
        agent_id: str,
        thread_id: str,
        *,
        propagate: bool = True,
    ) -> Any:
        """Cancel any active turn for *(agent_id, thread_id)* on this replica.

        Returns any discarded steer bundle so WS callers can notify subscribers.
        When *propagate* is True and a cluster broadcaster is registered, emits
        a best-effort cross-replica cancel signal.
        """
        discarded = None
        steer = self._steer
        if steer is not None:
            with suppress(Exception):
                steer.mark_cancelling(thread_id)
            with suppress(Exception):
                discarded = steer.discard(thread_id, reason="turn_cancelled")
        mark = getattr(self._processor, "mark_turn_stopped", None)
        if callable(mark):
            mark(thread_id)
        self._agent_manager.cancel_stream(agent_id, thread_id)
        cancel_exec = getattr(self._session_executions, "cancel", None)
        if callable(cancel_exec):
            cancel_exec(thread_id)
        if propagate and self._cancel_broadcaster is not None:
            try:
                self._cancel_broadcaster(agent_id, thread_id)
            except Exception:
                logger.warning(
                    "cancel broadcast failed: agent=%s thread=%s",
                    agent_id,
                    thread_id,
                    exc_info=True,
                )
        return discarded

    async def _preempt_cancel_on_stop(self, _channel_id: str, message: Any) -> None:
        """Signal harness cancel for ``/stop`` / ``/cancel`` before the session lock.

        Same-session IM turns are serialized by ChannelManager. Without this hook,
        ``/stop`` waits behind the in-flight turn and never interrupts it.
        """
        from octop.infra.gateway.process.message_keys import session_key_from_message
        from octop.infra.gateway.slash.parser import parse_slash

        text = getattr(message, "text", None)
        cmd = parse_slash(text if isinstance(text, str) else None)
        if cmd is None or cmd.name not in ("stop", "cancel"):
            return

        agent_id = getattr(message, "tenant_id", None) or ""
        if not isinstance(agent_id, str) or not agent_id.strip():
            return

        session_key = session_key_from_message(message, agent_id=agent_id.strip())
        thread_id = self._thread_registry.get_bound_thread_id(session_key)
        if not thread_id:
            return

        self.cancel_thread_turn(agent_id.strip(), thread_id)
        logger.info(
            "preempt cancel: agent=%s thread=%s cmd=/%s",
            agent_id,
            thread_id,
            cmd.name,
        )

    async def push_text(
        self,
        channel_type: str,
        channel_id: str,
        subject: ChannelSubject,
        text: str,
    ) -> None:
        """Proactively push text to an IM user via ChannelManager.

        Applies the target channel's ``show_thinking`` flag so embedded
        ``<think>`` / ``<thinking>`` tags never leak past the display switch
        (team wrap-up and other push paths bypass the inbound event loop).
        """
        from octop.infra.utils.llm_text import prepare_channel_text

        manager = self._require_channel_manager()
        channel = manager.get_channel(channel_id)
        # Match ChannelConstraints defaults when the live channel is missing.
        show_thinking = False
        thinking_template = "💭 Thinking: {content}"
        if channel is not None:
            constraints = channel.constraints
            show_thinking = bool(constraints.show_thinking)
            thinking_template = str(
                getattr(constraints, "thinking_template", thinking_template) or thinking_template
            )
        cleaned = prepare_channel_text(
            text,
            show_thinking=show_thinking,
            thinking_template=thinking_template,
        )
        answer = None
        if channel_type != ThreadRegistry.CHANNEL_DASHBOARD:
            answer = ChannelAnswer(
                resolve_locale(channel_type=channel_type, metadata=subject.metadata)
            )
            cleaned = (answer.feed(cleaned) + answer.finish()).strip()
        if not cleaned:
            return
        await manager.push_text(channel_id, subject, cleaned)
        if answer and answer.chart and channel_type in {"feishu", "telegram", "qq", "weixin"}:
            from octop.infra.gateway.process.chart_preview import chart_preview

            try:
                image = await asyncio.to_thread(chart_preview, answer.chart)
                await manager.push_content(channel_id, subject, [image])
            except Exception as exc:
                # The text has already been delivered. A retry would duplicate it.
                logger.warning("Optional chart push failed (%s)", type(exc).__name__)

    async def push_content(
        self,
        channel_type: str,
        channel_id: str,
        subject: ChannelSubject,
        parts: list[ContentPart],
    ) -> None:
        """Proactively push files or images to an IM user via ChannelManager.

        Team member turns finish outside the inbound reply loop, so media cannot
        ride a ``MessageEvent``. ``channel_type`` matches :meth:`push_text`;
        routing uses ``channel_id``.
        """
        del channel_type
        if not parts:
            return
        manager = self._require_channel_manager()
        await manager.push_content(channel_id, subject, parts)

    async def probe_channel(
        self, channel_id: str, *, locale: Locale = DEFAULT_LOCALE
    ) -> dict[str, Any]:
        """Verify credentials with a short-lived connection.

        Probe does not take the runtime lease, so it can briefly overlap the
        instance that owns the saved channel.
        """
        row = self.get_channel(channel_id)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, "channel not found")
        return await self._probe_row(row, locale=locale)

    async def probe_config(
        self,
        *,
        agent_id: str,
        kind: str,
        config: dict[str, Any],
        locale: Locale = DEFAULT_LOCALE,
    ) -> dict[str, Any]:
        """Probe credentials without persisting a channel row."""
        ts = int(time.time())
        row = ChannelRow(
            id=0,
            channel_id="__probe__",
            agent_id=agent_id,
            user_id=0,
            kind=kind,
            name="probe",
            config_json=json.dumps(config),
            enabled=1,
            created_at=ts,
            updated_at=ts,
        )
        return await self._probe_row(row, locale=locale)

    async def _probe_row(
        self, row: ChannelRow, *, locale: Locale = DEFAULT_LOCALE
    ) -> dict[str, Any]:
        try:
            raw_cfg = json.loads(row.config_json or "{}")
        except json.JSONDecodeError:
            return {"ok": False, "error": tr("errors.CHANNEL_INVALID_CREDENTIALS", locale)}
        if not isinstance(raw_cfg, dict):
            return {"ok": False, "error": tr("errors.CHANNEL_INVALID_CREDENTIALS", locale)}

        manager = self._channel_manager
        if manager is None:
            raise RuntimeError("gateway not booted")

        try:
            from octop.infra.gateway.channels.telegram_bridge import validate_telegram_config

            validate_telegram_config(row.kind, raw_cfg)
            await manager.probe_channel(
                row.kind,
                raw_cfg,
                tenant_id=row.agent_id,
                channel_id=row.channel_id,
                processor=_probe_processor,
            )
            return {"ok": True}
        except ChannelCredentialsError as exc:
            return {"ok": False, "error": channel_probe_incomplete(exc.missing, locale)}
        except OctopError as exc:
            return {"ok": False, "error": exc.localized_message(locale)}
        except Exception as exc:
            logger.exception("Channel probe failed for %s", row.channel_id)
            return {"ok": False, "error": self._format_probe_error(exc, locale)}

    @staticmethod
    def _format_probe_error(exc: Exception, locale: Locale) -> str:
        msg = str(exc)
        if msg in {
            "discord_invalid_token",
            "discord_intents_required",
            "discord_connect_timeout",
            "discord_connection_failed",
            "discord_disconnected",
            "discord_proxy_auth_invalid",
        }:
            return tr(f"channel.probe.{msg}", locale)
        lower = msg.lower()
        if "invalid appid or secret" in lower or "100016" in msg:
            return tr("channel.probe.invalid_credentials", locale)
        if "feishu token refresh failed" in lower:
            return tr(
                "channel.probe.feishu_token_failed", locale, detail=msg.split(":", 1)[-1].strip()
            )
        return msg

    def _set_runtime_status(
        self,
        channel_id: str,
        *,
        connected: bool,
        reason: str | None = None,
        detail: str | None = None,
        lease_owner: str | None = None,
        lease_until: int | None = None,
    ) -> None:
        self._runtime_status[channel_id] = ChannelRuntimeStatus(
            connected=connected,
            reason=reason,
            detail=detail,
            updated_at=int(time.time()),
            lease_owner=lease_owner,
            lease_until=lease_until,
        )

    async def reconcile_channels(self) -> None:
        """Claim free channels and drop ones whose lease or generation no longer matches."""
        if not self._claim_channels or self._channel_manager is None:
            return
        rows = self._repos.channel_repo.list_all(include_disabled=False)
        live = {row.channel_id: row for row in rows}
        for channel_id, held in list(self._held_channels.items()):
            row = live.get(channel_id)
            if row is None or row.runtime_generation != held.generation:
                await self._unregister(channel_id)
                continue
            renewed = self._repos.channel_repo.renew_runtime_lease(
                channel_id,
                token=held.token,
                generation=held.generation,
                lease_seconds=LEASE_SECONDS,
            )
            if not renewed:
                await self._unregister(channel_id)
        for row in rows:
            if row.channel_id not in self._held_channels:
                await self._safe_register_channel(row)

    async def _reconcile_loop(self) -> None:
        while True:
            await asyncio.sleep(RECONCILE_SECONDS + random.uniform(0, 5))
            try:
                await self.reconcile_channels()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("channel reconcile failed")

    async def _safe_register_channel(self, row: ChannelRow) -> None:
        if not self._claim_channels:
            return
        if row.channel_id in self._held_channels:
            return
        claimed = self._repos.channel_repo.claim_runtime_lease(
            row.channel_id,
            owner=self._instance_id,
            lease_seconds=LEASE_SECONDS,
        )
        if claimed is None:
            current = self._repos.channel_repo.get(row.channel_id)
            owner = current.runtime_lease_owner if current is not None else None
            until = current.runtime_lease_until if current is not None else None
            reason = "other_instance" if current is not None and current.enabled else "unregistered"
            self._set_runtime_status(
                row.channel_id,
                connected=False,
                reason=reason,
                lease_owner=owner,
                lease_until=until,
            )
            return
        self._held_channels[row.channel_id] = _ChannelLease(
            token=str(claimed.runtime_lease_token or ""),
            generation=claimed.runtime_generation,
            media=ChannelMedia(
                self._media_staging,
                claimed.kind,
                claimed.channel_id,
                max_bytes=self._agent_manager.octop_config.max_upload_bytes,
            ),
        )
        try:
            with self._media_staging.during_start(self._held_channels[row.channel_id].media):
                await self._register_channel(claimed)
        except asyncio.CancelledError:
            await self._unregister(row.channel_id)
            raise
        except Exception as exc:
            logger.exception("Failed to register channel %s (%s)", row.channel_id, row.kind)
            await self._unregister(row.channel_id)
            self._set_runtime_status(
                row.channel_id, connected=False, reason="error", detail=str(exc)
            )

    async def _register_channel(self, row: ChannelRow) -> None:
        if not self._channel_manager or not self._processor:
            return
        config = self._config_from_row(row)
        if row.kind == "feishu":
            config = self._with_feishu_dedup_path(config)
        from octop.infra.agents.teams.service import is_team_agent  # noqa: PLC0415

        team_host = False
        if self._agent_manager is not None:
            try:
                team_host = is_team_agent(self._agent_manager.get_row(row.agent_id))
            except Exception:
                team_host = False
        if team_host:
            # Team IM UX needs the host dispatch narration before ask_agent;
            # invoke-mode collapse would drop it. Force stream for team hosts.
            response_mode: ChannelResponseMode = "stream"
        elif row.kind == "qq":
            response_mode = qq_channel_response_mode(config)
        else:
            response_mode = normalize_channel_response_mode(config.get("response_mode"))
        processor = processor_for_response_mode(self._processor, response_mode)
        if row.kind == "weixin" and response_mode == "stream":
            processor = wrap_weixin_stream_processor(processor)
        if row.kind == "telegram":
            from octop.infra.gateway.channels.telegram_bridge import (
                TelegramBridge,
                validate_telegram_config,
            )

            validate_telegram_config(row.kind, config)
            # Wrap once: the bridge sends choice menus on COMPLETED, so a second layer
            # would push every menu twice.
            if not isinstance(processor, TelegramBridge):
                processor = TelegramBridge(self, processor, row.channel_id)
        manager = self._require_channel_manager()
        await manager.add_channel(
            row.kind,
            config,
            tenant_id=row.agent_id,
            channel_id=row.channel_id,
            processor=processor,
        )
        registered = manager.get_channel(row.channel_id)
        held = self._held_channels.get(row.channel_id)
        if registered is not None and held is not None:
            registered.set_media_backend(held.media)
        self._set_runtime_status(row.channel_id, connected=True)
        if row.kind == "weixin" and registered is not None:
            self._listen_for_weixin_context_token(registered, row)

    def _schedule_install_welcome(self, row: ChannelRow) -> None:
        """Ask the expert to introduce itself once this channel is actually up.

        A restart may re-register a channel or retry a delayed runtime.
        Only schedule a welcome if no push has been attempted.
        """
        from octop.infra.gateway.install_welcome import (
            run_install_welcome,
            should_schedule_welcome,
            welcome_setting_key,
        )

        if not should_schedule_welcome(
            self._repos.settings_repo.get(welcome_setting_key(row.channel_id))
        ):
            return

        async def _welcome() -> None:
            try:
                await self._agent_manager.ensure_expert_runtime(row.agent_id)
                self._agent_manager.get_agent(row.agent_id)
            except Exception:
                logger.info("skip install welcome; agent %s is not running", row.agent_id)
                return
            await run_install_welcome(self, row)

        task = asyncio.create_task(
            _welcome(),
            name=f"install-welcome-{row.channel_id}",
        )
        self._welcome_tasks.add(task)
        task.add_done_callback(self._welcome_tasks.discard)

    async def retry_install_welcomes(self, agent_id: str) -> None:
        """Send introductions that waited because the expert was not running."""
        if not self._channel_manager:
            return
        try:
            rows = self._repos.channel_repo.list_by_agent(agent_id)
        except Exception:
            logger.exception("install welcome retry failed agent=%s", agent_id)
            return
        for row in rows:
            if row.enabled and row.channel_id in self._held_channels:
                self._schedule_install_welcome(row)

    def _listen_for_weixin_context_token(self, channel: Any, row: ChannelRow) -> None:
        """Persist a refreshed iLink send token onto the matching WeChat session."""
        listener = getattr(channel, "set_context_token_listener", None)
        if listener is None:
            return

        def _persist(_account_id: str, user_id: str, token: str, token_ms: int) -> None:
            self._repos.session_repo.remember_weixin_context_token(
                agent_id=str(channel.tenant_id or row.agent_id),
                subject_id=user_id,
                token=token,
                token_ms=token_ms,
            )

        listener(_persist)

    def _config_from_row(self, row: ChannelRow) -> dict[str, Any]:
        """Parse the stored JSON config; alias/normalize happens in ``Config.from_dict``."""
        try:
            raw = json.loads(row.config_json or "{}")
        except json.JSONDecodeError as exc:
            raise OctopError(
                ErrorCode.CHANNEL_INVALID_CREDENTIALS,
                f"channel {row.channel_id} config is not valid JSON",
            ) from exc
        if not isinstance(raw, dict):
            raise OctopError(
                ErrorCode.CHANNEL_INVALID_CREDENTIALS,
                f"channel {row.channel_id} config must be a JSON object",
            )
        return raw

    def _with_feishu_dedup_path(self, config: dict[str, Any]) -> dict[str, Any]:
        """Point Feishu dedup at this install's data directory.

        The channel library only opens a SQLite file when a path is set.
        Restart and re-register then still recognize message ids Feishu redelivers.
        An explicit ``dedup_db_path`` in the channel config is left as-is.
        """
        if str(config.get("dedup_db_path") or "").strip():
            return config
        paths = getattr(self._agent_manager, "_paths", None)
        root = getattr(paths, "root", None)
        if root is None:
            from octop.infra.utils.paths import PathLayout  # noqa: PLC0415

            root = PathLayout.from_env().root
        updated = dict(config)
        updated["dedup_db_path"] = str(root / "feishu-dedup.sqlite")
        return updated

    async def _unregister(self, channel_id: str) -> None:
        """Disconnect locally, then release only the lease this process holds."""
        held = self._held_channels.pop(channel_id, None)
        if held is not None:
            held.media.close()
        if self._channel_manager is not None:
            try:
                await self._channel_manager.remove_channel(channel_id)
            except Exception:
                logger.exception("Failed to unregister channel %s", channel_id)
        if held is not None and held.token:
            self._repos.channel_repo.release_runtime_lease(channel_id, token=held.token)
        self._set_runtime_status(channel_id, connected=False, reason="unregistered")
