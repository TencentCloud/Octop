"""CronManager — process-wide singleton that owns all user-defined scheduled CronJob instances."""

from __future__ import annotations

import asyncio
import datetime as dt
import logging
import random
import uuid
from contextlib import suppress
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Any
from zoneinfo import ZoneInfo

from apscheduler.events import EVENT_JOB_MISSED, JobEvent
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.date import DateTrigger

from octop.i18n import tr
from octop.infra.connectors.crypto import decrypt_credentials
from octop.infra.connectors.gateway.adapters.agently_cli import read_auth_status
from octop.infra.connectors.gateway.agently_watch import AgentlyWatchManager
from octop.infra.cron.delivery import CronDeliveryService
from octop.infra.cron.job import CronJob
from octop.infra.cron.session_target import LATEST_TARGET, pinned_thread_id
from octop.infra.cron.trigger import (
    ONE_SHOT_MISFIRE_GRACE_SECONDS,
    RECURRING_MISFIRE_GRACE_SECONDS,
    SUPERVISOR_TRIGGER,
    AgentlyMailTrigger,
    build_trigger,
    is_supervisor_trigger,
    one_shot_disposition,
)
from octop.infra.db.lease import LEASE_SECONDS, RECONCILE_SECONDS, RENEW_SECONDS
from octop.infra.db.repos.audit import ACTOR_SYSTEM
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.utils.locale import resolve_user_locale

if TYPE_CHECKING:
    from octop.infra.db.repos.connectors import ConnectorRow
    from octop.infra.db.repos.cron import CronJobRow
    from octop.infra.db.services import RepoBundle
    from octop.infra.gateway.gateway import Gateway

from octop.infra.agents.workspace.dir import workspace_dir_from_config_json
from octop.infra.cron.daemon import DaemonSupervisor, SupervisorSpec
from octop.infra.cron.script import ScriptSpec, ScriptSpecError, resolve_script_path
from octop.infra.cron.task_type import (
    normalize_cron_task,
    normalize_cron_task_type,
    require_cron_name,
)
from octop.infra.db.repos._base import UNSET
from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)


@dataclass
class CronCreateSpec:
    """Input spec for creating a new cron job."""

    cron_id: str
    agent_id: str
    user_id: int
    trigger: str
    prompt: str
    name: str | None = None
    session_key: str | None = None
    fresh_thread: bool = False
    model: str | None = None
    task_type: str = "agent"
    mcp_servers: list[str] = field(default_factory=list)
    allow_all: bool = False
    script_lang: str | None = None
    script_source: str | None = None
    script_path: str | None = None
    extra_session_keys: list[str] = field(default_factory=list)
    script_spec: ScriptSpec | None = None
    supervisor_spec: SupervisorSpec | None = None
    enabled: bool = True
    meta: dict[str, Any] = field(default_factory=dict)
    username: str | None = None


class CronManager:
    """Process-wide singleton: owns APScheduler + all CronJob instances."""

    def __init__(
        self,
        *,
        gateway: Gateway,
        delivery_service: CronDeliveryService,
        repos: RepoBundle,
        timezone: str = "Asia/Shanghai",
        instance_id: str | None = None,
    ) -> None:
        self._gateway = gateway
        self._delivery_service = delivery_service
        self._repos = repos
        self._timezone = timezone
        self._instance_id = instance_id or uuid.uuid4().hex
        self._scheduler: AsyncIOScheduler = AsyncIOScheduler(timezone=timezone)
        self._scheduler.add_listener(self._on_job_missed, EVENT_JOB_MISSED)
        self._lock = asyncio.Lock()
        self._mail_watch = AgentlyWatchManager()
        self._daemons = DaemonSupervisor(
            delivery_service=delivery_service, cron_repo=repos.cron_repo
        )
        # Keep strong refs: a bare create_task can be garbage-collected mid-flight.
        self._daemon_start_tasks: set[asyncio.Task[Any]] = set()
        self._closed = False
        # Process-level jobs (e.g. TLS auto-renew) that must survive reload_from_db.
        self._system_job_ids: set[str] = set()
        self._scheduled_spec: dict[str, str] = {}
        self._reconcile_task: asyncio.Task[None] | None = None
        self._serve_background = True

    def replace_repos(self, repos: RepoBundle) -> None:
        """Point cron persistence at a rebound control-plane pool."""
        self._repos = repos
        self._delivery_service.replace_repos(repos)

    async def boot(self, *, serve_background: bool = True) -> None:
        self._serve_background = serve_background
        self._closed = False
        self._scheduler.start()
        if not serve_background:
            logger.info("CronManager booted without background schedules")
            return
        await self.reconcile_user_jobs()
        self._reconcile_task = asyncio.create_task(self._reconcile_loop(), name="cron-reconcile")
        logger.info("CronManager booted; instance %s", self._instance_id)

    async def reload_from_db(self) -> None:
        """Drop user cron schedules and re-register enabled jobs from the DB.

        Used after backup/migration restore so APScheduler matches the replaced
        ``cron_jobs`` table without a process restart. System jobs registered via
        :meth:`schedule_system_job` are left in place.
        """
        async with self._lock:
            await self._daemons.close()
            if self._daemon_start_tasks:
                await asyncio.gather(*list(self._daemon_start_tasks), return_exceptions=True)
            await self._mail_watch.close()
            self._scheduled_spec.clear()
        await self.reconcile_user_jobs()
        logger.info("CronManager reloaded from DB")

    async def shutdown(self) -> None:
        task = self._reconcile_task
        self._reconcile_task = None
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        self._closed = True
        await self._daemons.close()
        if self._daemon_start_tasks:
            await asyncio.gather(*list(self._daemon_start_tasks), return_exceptions=True)
        await self._mail_watch.close()
        if self._scheduler.running:
            self._scheduler.shutdown(wait=False)
            logger.info("CronManager shut down")

    async def reconcile_user_jobs(self) -> None:
        """Match local schedules to enabled rows. Execution itself still claims a lease."""
        async with self._lock:
            rows = self._repos.cron_repo.list_all(include_disabled=False)
            wanted = {row.cron_id: row for row in rows}
            for job in self._scheduler_jobs():
                job_id = getattr(job, "id", None)
                if not isinstance(job_id, str) or job_id in self._system_job_ids:
                    continue
                if job_id not in wanted:
                    self._scheduled_spec.pop(job_id, None)
                    await self._mail_watch.unsubscribe(job_id)
                    self._scheduler.remove_job(job_id)
            for cron_id in list(self._scheduled_spec):
                if cron_id not in wanted and cron_id not in self._system_job_ids:
                    await self._unschedule(cron_id)
            for row in rows:
                if self._scheduled_spec.get(
                    row.cron_id
                ) == row.trigger and self._schedule_is_attached(row):
                    continue
                await self._unschedule(row.cron_id)
                self._schedule(row)

    async def _reconcile_loop(self) -> None:
        while True:
            await asyncio.sleep(RECONCILE_SECONDS + random.uniform(0, 5))
            try:
                await self.reconcile_user_jobs()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("cron reconcile failed")

    def _scheduler_jobs(self) -> list[Any]:
        raw = self._scheduler.get_jobs()
        return raw if isinstance(raw, list) else []

    async def create(self, spec: CronCreateSpec | None = None, **kwargs: Any) -> CronJobRow:
        if spec is None:
            spec = CronCreateSpec(**kwargs)
        self._mail_source(spec.trigger, spec.user_id)
        self._validate_supervisor(
            spec.trigger, spec.supervisor_spec, spec.script_spec, spec.agent_id
        )
        if spec.supervisor_spec is None:
            self._validate_script(spec.script_spec, spec.agent_id)
        session_key = await self._prepare_session_key(
            spec.session_key,
            agent_id=spec.agent_id,
            user_id=spec.user_id,
        )
        if spec.supervisor_spec is not None:
            # A supervisor job is driven by its daemon; it has no prompt spec.
            prompt = spec.prompt
            task_type = normalize_cron_task_type(spec.task_type)
            allow_all = False
            script_lang = script_source = script_path = None
        else:
            task = normalize_cron_task(
                task_type=spec.task_type,
                prompt=spec.prompt,
                allow_all=spec.allow_all,
                script_lang=spec.script_lang,
                script_source=spec.script_source,
                script_path=spec.script_path,
            )
            prompt = task.prompt
            task_type = task.task_type
            allow_all = task.allow_all
            script_lang = task.script_lang
            script_source = task.script_source
            script_path = task.script_path
        extra_keys = self._validate_delivery_targets(
            agent_id=spec.agent_id,
            user_id=spec.user_id,
            keys=spec.extra_session_keys,
        )
        async with self._lock:
            self._repos.cron_repo.create(
                cron_id=spec.cron_id,
                agent_id=spec.agent_id,
                user_id=spec.user_id,
                name=require_cron_name(spec.name, prompt=prompt, cron_id=spec.cron_id),
                trigger=(
                    SUPERVISOR_TRIGGER
                    if is_supervisor_trigger(spec.trigger)
                    else spec.trigger
                ),
                prompt=prompt,
                session_key=session_key,
                fresh_thread=spec.fresh_thread,
                model=None if task_type == "script" else ((spec.model or "").strip() or None),
                task_type=task_type,
                mcp_servers=list(spec.mcp_servers or []) if task_type != "script" else [],
                allow_all=allow_all,
                script_lang=script_lang,
                script_source=script_source,
                script_path=script_path,
                extra_session_keys=extra_keys,
                supervisor_spec=(
                    spec.supervisor_spec.to_json()
                    if spec.supervisor_spec is not None
                    else None
                ),
                script_spec=(
                    spec.script_spec.to_json() if spec.script_spec is not None else None
                ),
                enabled=spec.enabled,
            )
            row = self._repos.cron_repo.get(spec.cron_id)
            assert row is not None
            if spec.enabled:
                self._schedule(row)
                row = self._repos.cron_repo.get(spec.cron_id)
                assert row is not None
            self._repos.audit_repo.write(
                actor=spec.username or str(spec.user_id),
                action="cron.create",
                target=spec.cron_id,
                payload=spec.prompt[:80],
            )
            logger.info("CronJob %s created for agent %s", spec.cron_id, spec.agent_id)
            return row

    def _validate_delivery_targets(
        self, *, agent_id: str, user_id: int, keys: list[str] | None
    ) -> list[str]:
        """Keep only well-formed keys this agent/user may deliver to."""
        cleaned: list[str] = []
        for raw in keys or []:
            key = str(raw).strip()
            if not key or key in cleaned:
                continue
            session = self._gateway.thread_registry.get_session(key)
            if session is None:
                raise OctopError(
                    ErrorCode.CRON_TRIGGER_INVALID,
                    f"delivery target {key!r} has no session on this agent",
                )
            if session.agent_id != agent_id or session.user_id != user_id:
                raise OctopError(
                    ErrorCode.CRON_TRIGGER_INVALID,
                    f"delivery target {key!r} belongs to another agent or user",
                )
            cleaned.append(key)
        return cleaned

    def _validate_supervisor(
        self,
        trigger: str,
        spec: SupervisorSpec | None,
        script: ScriptSpec | None,
        agent_id: str,
    ) -> None:
        is_daemon = is_supervisor_trigger(trigger)
        if not is_daemon:
            if spec is not None:
                raise OctopError(
                    ErrorCode.CRON_TRIGGER_INVALID,
                    "supervisor settings require trigger 'supervisor'",
                )
            return
        if script is None:
            raise OctopError(
                ErrorCode.CRON_TRIGGER_INVALID,
                "supervisor task requires a script (path/args/env)",
            )
        self._validate_script(script, agent_id)

    def _validate_script(self, spec: ScriptSpec | None, agent_id: str) -> None:
        """Fail at save time when the guard script is not runnable."""
        if spec is None:
            return
        workspace = self._workspace_dir(agent_id)
        if workspace is None:
            raise OctopError(
                ErrorCode.CRON_TRIGGER_INVALID, "agent workspace is not available"
            )
        try:
            resolve_script_path(spec, workspace)
        except ScriptSpecError as exc:
            raise OctopError(ErrorCode.CRON_TRIGGER_INVALID, str(exc)) from exc

    @staticmethod
    def _encode_script_spec(spec: object, existing: object) -> str | None:
        """Encode a patch spec, keeping the stored env when the patch omits it."""
        if not isinstance(spec, ScriptSpec):
            return None
        if spec.env is None:
            current = ScriptSpec.parse(getattr(existing, "script_spec", None))
            if current is not None and current.env:
                spec = replace(spec, env=current.env)
        return spec.to_json()

    def get(self, cron_id: str) -> CronJobRow | None:
        return self._repos.cron_repo.get(cron_id)

    def list_by_agent(
        self,
        agent_id: str,
        *,
        include_disabled: bool = True,
        user_id: int | None = None,
    ) -> list[CronJobRow]:
        return self._repos.cron_repo.list_by_agent(
            agent_id,
            include_disabled=include_disabled,
            user_id=user_id,
        )

    def list_all(self, *, include_disabled: bool = True) -> list[CronJobRow]:
        return self._repos.cron_repo.list_all(include_disabled=include_disabled)

    async def update(
        self,
        cron_id: str,
        *,
        trigger: str | None = None,
        name: str | None = None,
        prompt: str | None = None,
        session_key: str | None = None,
        fresh_thread: bool | None = None,
        enabled: int | None = None,
        task_type: str | None = None,
        model: str | None | object = UNSET,
        mcp_servers: list[str] | None | object = UNSET,
        allow_all: bool | object = UNSET,
        script_lang: str | None | object = UNSET,
        script_source: str | None | object = UNSET,
        script_path: str | None | object = UNSET,
        extra_session_keys: list[str] | None | object = UNSET,
        supervisor_spec: SupervisorSpec | None | object = UNSET,
        script_spec: ScriptSpec | None | object = UNSET,
    ) -> CronJobRow:
        enabled_bool: bool | None = bool(enabled) if enabled is not None else None
        async with self._lock:
            existing = self._repos.cron_repo.get(cron_id)
            if existing is None:
                raise OctopError(ErrorCode.NOT_FOUND, f"cron job {cron_id!r} not found")
            if session_key is not None:
                session_key = await self._prepare_session_key(
                    session_key,
                    agent_id=existing.agent_id,
                    user_id=existing.user_id,
                )
            trigger_changed = trigger is not None and trigger != existing.trigger
            enabled_changed = enabled_bool is not None and enabled_bool != bool(existing.enabled)
            # Supervisor invariants: a supervisor needs a script, and a custom
            # spec only makes sense on a supervisor job.
            next_trigger = trigger if trigger is not None else existing.trigger
            if is_supervisor_trigger(next_trigger):
                trigger = SUPERVISOR_TRIGGER
                trigger_changed = trigger != existing.trigger
            next_script = (
                script_spec
                if isinstance(script_spec, ScriptSpec)
                else ScriptSpec.parse(existing.script_spec)
            )
            next_supervisor = (
                supervisor_spec
                if isinstance(supervisor_spec, SupervisorSpec)
                else SupervisorSpec.parse(existing.supervisor_spec)
                if is_supervisor_trigger(next_trigger)
                else None
            )
            self._validate_supervisor(
                next_trigger, next_supervisor, next_script, existing.agent_id
            )
            # Validate a new trigger, or a mailbox, before persisting. Echoing the
            # current trigger on a rename must not re-check authorization.
            if trigger_changed or (enabled_bool is True and not existing.enabled):
                self._mail_source(
                    trigger if trigger is not None else existing.trigger,
                    existing.user_id,
                )
            repo_kwargs: dict[str, Any] = {
                "trigger": trigger,
                "name": name,
                "prompt": prompt,
                "session_key": session_key,
                "fresh_thread": fresh_thread,
                "enabled": enabled_bool,
            }
            task_touched = (
                task_type is not None
                or prompt is not None
                or allow_all is not UNSET
                or script_lang is not UNSET
                or script_source is not UNSET
                or script_path is not UNSET
            )
            # A supervisor job is driven by its daemon and may carry no prompt;
            # normalize_cron_task would reject that empty text.
            if task_touched and not is_supervisor_trigger(next_trigger):
                task = normalize_cron_task(
                    task_type=task_type or existing.task_type,
                    prompt=prompt if prompt is not None else existing.prompt,
                    allow_all=bool(allow_all)
                    if allow_all is not UNSET
                    else bool(existing.allow_all),
                    script_lang=(
                        script_lang
                        if script_lang is not UNSET and isinstance(script_lang, str)
                        else existing.script_lang
                    ),
                    script_source=(
                        script_source
                        if script_source is not UNSET and isinstance(script_source, str)
                        else existing.script_source
                    ),
                    script_path=(
                        script_path
                        if script_path is not UNSET and isinstance(script_path, str)
                        else existing.script_path
                    ),
                )
                repo_kwargs["prompt"] = task.prompt
                repo_kwargs["task_type"] = task.task_type
                repo_kwargs["allow_all"] = task.allow_all
                repo_kwargs["script_lang"] = task.script_lang
                repo_kwargs["script_source"] = task.script_source
                repo_kwargs["script_path"] = task.script_path
                if task.task_type == "script":
                    repo_kwargs["model"] = None
                    repo_kwargs["mcp_servers"] = []
            elif is_supervisor_trigger(next_trigger) and prompt is not None:
                repo_kwargs["prompt"] = prompt
            if (
                mcp_servers is not UNSET
                and repo_kwargs.get("task_type", existing.task_type) != "script"
            ):
                repo_kwargs["mcp_servers"] = (
                    list(mcp_servers) if isinstance(mcp_servers, list) else []
                )
            if model is not UNSET and repo_kwargs.get("task_type", existing.task_type) != "script":
                raw = model if isinstance(model, str) else None
                repo_kwargs["model"] = (raw or "").strip() or None
            if supervisor_spec is not UNSET or not is_supervisor_trigger(next_trigger):
                repo_kwargs["supervisor_spec"] = (
                    supervisor_spec.to_json()
                    if isinstance(supervisor_spec, SupervisorSpec)
                    else None
                )
            if extra_session_keys is not UNSET:
                repo_kwargs["extra_session_keys"] = self._validate_delivery_targets(
                    agent_id=existing.agent_id,
                    user_id=existing.user_id,
                    keys=extra_session_keys if isinstance(extra_session_keys, list) else [],
                )
            if script_spec is not UNSET:
                self._validate_script(
                    script_spec if isinstance(script_spec, ScriptSpec) else None,
                    existing.agent_id,
                )
                repo_kwargs["script_spec"] = self._encode_script_spec(script_spec, existing)
            self._repos.cron_repo.update(cron_id, **repo_kwargs)
            row = self._repos.cron_repo.get(cron_id)
            if row is None:
                raise OctopError(ErrorCode.NOT_FOUND, f"cron job {cron_id!r} not found")
            if self._schedule_needs_rebuild(
                existing,
                row,
                trigger_changed=trigger_changed,
                enabled_changed=enabled_changed,
            ):
                await self._unschedule(cron_id)
                if row.enabled:
                    self._schedule(row)
                    row = self._repos.cron_repo.get(cron_id)
                    if row is None:
                        raise OctopError(ErrorCode.NOT_FOUND, f"cron job {cron_id!r} not found")
            logger.info("CronJob %s updated", cron_id)
            return row

    def _schedule_needs_rebuild(
        self,
        existing: Any,
        row: Any,
        *,
        trigger_changed: bool,
        enabled_changed: bool,
    ) -> bool:
        """Whether this update must drop and recreate the pending run.

        Name, prompt, model, and session edits keep an interval's deadline.
        A trigger or enabled change rebuilds it. An enabled job that is missing
        from the scheduler (or its mail watch) is attached again.
        """
        if not row.enabled:
            return bool(existing.enabled)
        if trigger_changed or enabled_changed:
            return True
        return not self._schedule_is_attached(row)

    def _schedule_is_attached(self, row: Any) -> bool:
        if is_supervisor_trigger(row.trigger):
            return self._daemons.is_running(row.cron_id)
        if str(row.trigger).startswith("agently:"):
            return self._mail_watch.has_job(row.cron_id)
        return self._scheduler.get_job(row.cron_id) is not None

    async def delete(self, cron_id: str) -> None:
        async with self._lock:
            await self._unschedule(cron_id)
            self._repos.cron_repo.delete(cron_id)
            self._repos.audit_repo.write(actor=ACTOR_SYSTEM, action="cron.delete", target=cron_id)
            logger.info("CronJob %s deleted", cron_id)

    async def run_now(self, cron_id: str, *, wait: bool = False) -> None:
        """Trigger a run; embedded callers wait for bookkeeping and receive failures."""
        row = self._repos.cron_repo.get(cron_id)
        if row is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"cron job {cron_id!r} not found")
        logger.info("CronJob %s triggered manually", cron_id)
        if wait:
            await self._run_user_job(cron_id, raise_on_error=True, force=True)
        else:
            asyncio.ensure_future(self._run_user_job(cron_id, force=True))

    async def _run_user_job(
        self,
        cron_id: str,
        *,
        raise_on_error: bool = False,
        force: bool = False,
    ) -> None:
        claimed = self._repos.cron_repo.claim_run(
            cron_id,
            owner=self._instance_id,
            lease_seconds=LEASE_SECONDS,
            force=force,
        )
        if claimed is None:
            if raise_on_error and self._repos.cron_repo.get(cron_id) is not None:
                raise OctopError(
                    ErrorCode.CRON_ALREADY_RUNNING,
                    f"cron job {cron_id!r} is already running",
                )
            logger.info("CronJob %s skipped; another instance holds the run lease", cron_id)
            return
        if is_supervisor_trigger(row.trigger):
            raise OctopError(
                ErrorCode.CRON_TRIGGER_INVALID,
                "supervisor tasks run continuously; there is nothing to trigger on demand",
            )
        try:
            await self._execute_claimed(claimed, raise_on_error=raise_on_error)
        finally:
            await self._finish_one_shot(cron_id)

    async def _execute_claimed(self, row: Any, *, raise_on_error: bool) -> None:
        token = str(row.run_lease_token or "")
        if not token:
            return
        stop = asyncio.Event()

        async def _renew() -> None:
            while True:
                try:
                    await asyncio.wait_for(stop.wait(), timeout=RENEW_SECONDS)
                    return
                except TimeoutError:
                    if self._repos.cron_repo.renew_run_lease(
                        row.cron_id,
                        token=token,
                        lease_seconds=LEASE_SECONDS,
                    ):
                        continue
                    self._repos.cron_repo.release_run_lease(row.cron_id, token=token)
                    return

        renew_task = asyncio.create_task(_renew())
        run_task = asyncio.create_task(
            self._make_job(row).run(
                raise_on_error=raise_on_error,
                lease_token=token,
                disable_after=str(row.trigger).startswith("date:"),
            )
        )
        try:
            done, _pending = await asyncio.wait(
                {renew_task, run_task},
                return_when=asyncio.FIRST_COMPLETED,
            )
            if run_task not in done:
                run_task.cancel()
                with suppress(asyncio.CancelledError):
                    await run_task
                logger.warning("CronJob %s lost its run lease", row.cron_id)
                if raise_on_error:
                    raise OctopError(
                        ErrorCode.CRON_ALREADY_RUNNING,
                        f"cron job {row.cron_id!r} lost its run lease",
                    )
                return
            stop.set()
            await run_task
        finally:
            # The run lives on its own task so the lease can be renewed beside it.
            # Cancelling the caller (CLI ``run-now --wait``) must cancel that run
            # too, and drop the lease when the result was never recorded.
            stop.set()
            renew_task.cancel()
            if not run_task.done():
                run_task.cancel()
            for task in (run_task, renew_task):
                with suppress(asyncio.CancelledError, Exception):
                    await task
            if run_task.cancelled():
                self._repos.cron_repo.release_run_lease(row.cron_id, token=token)

    async def _finish_one_shot(self, cron_id: str) -> None:
        """Disable a ``date:`` job after it runs, success or failure."""
        row = self._repos.cron_repo.get(cron_id)
        if row is None or not row.trigger.startswith("date:"):
            return
        if row.last_status not in {"ok", "error"}:
            return
        if row.enabled:
            self._repos.cron_repo.update(cron_id, enabled=False)
        await self._unschedule(cron_id)

    def _make_job(self, row: Any) -> CronJob:
        return CronJob.from_row(
            row,
            delivery_service=self._delivery_service,
            cron_repo=self._repos.cron_repo,
            audit_repo=self._repos.audit_repo,
            workspace_dir=self._workspace_dir(row.agent_id),
        )

    def _workspace_dir(self, agent_id: str) -> Path | None:
        """On-disk workspace that owns this agent's guard scripts (never created)."""
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            return None
        return workspace_dir_from_config_json(
            getattr(row, "config_json", None),
            paths=PathLayout.from_env(),
            agent_id=agent_id,
            ensure=False,
        )

    def _on_job_missed(self, event: JobEvent) -> None:
        """A one-shot that the scheduler skipped after the grace window is finished."""
        job_id = event.job_id
        if not job_id or job_id in self._system_job_ids:
            return
        row = self._repos.cron_repo.get(job_id)
        if row is None or not row.trigger.startswith("date:"):
            return
        if row.last_status in {"ok", "error"} or row.last_run_at is not None:
            if row.enabled:
                self._repos.cron_repo.update(job_id, enabled=False)
            return
        if self._repos.cron_repo.mark_missed(job_id):
            logger.info("CronJob %s missed its one-shot window; disabling", job_id)

    def _schedule(self, row: Any) -> None:
        if not row.enabled:
            return
        if is_supervisor_trigger(row.trigger):
            self._start_daemon(row)
            return
        try:
            trigger = build_trigger(row.trigger, timezone=self._timezone)
            source = self._mail_source(row.trigger, row.user_id)
        except OctopError:
            logger.warning(
                "CronJob %s has invalid trigger %r; skipping schedule",
                row.cron_id,
                row.trigger,
            )
            return
        if isinstance(trigger, AgentlyMailTrigger):
            assert source is not None
            assert source.credential_blob is not None
            creds = decrypt_credentials(self._repos.secret_repo, source.credential_blob)

            async def on_mail(message_id: str) -> None:
                await self._run_mail_event(row.cron_id, message_id)

            self._mail_watch.subscribe(source.instance_id, row.cron_id, creds, on_mail)
            self._scheduled_spec[row.cron_id] = row.trigger
            return
        grace = RECURRING_MISFIRE_GRACE_SECONDS
        if isinstance(trigger, DateTrigger):
            run_at = trigger.run_date
            tzinfo = run_at.tzinfo or ZoneInfo(self._timezone)
            if run_at.tzinfo is None:
                run_at = run_at.replace(tzinfo=tzinfo)
            action = one_shot_disposition(
                run_at,
                now=dt.datetime.now(tzinfo),
                last_run_at=row.last_run_at,
            )
            if action == "miss":
                if self._repos.cron_repo.mark_missed(row.cron_id):
                    logger.info("CronJob %s missed its one-shot time; disabling", row.cron_id)
                return
            if action == "close":
                self._repos.cron_repo.update(row.cron_id, enabled=False)
                logger.info("CronJob %s one-shot already ran; disabling", row.cron_id)
                return
            grace = ONE_SHOT_MISFIRE_GRACE_SECONDS
        if self._scheduler.get_job(row.cron_id):
            self._scheduler.remove_job(row.cron_id)
        self._scheduler.add_job(
            self._run_user_job,
            trigger=trigger,
            args=[row.cron_id],
            id=row.cron_id,
            replace_existing=True,
            misfire_grace_time=grace,
        )
        self._scheduled_spec[row.cron_id] = row.trigger

    def _start_daemon(self, row: Any) -> None:
        if self._closed:
            return
        workspace = self._workspace_dir(row.agent_id)
        if workspace is None:
            logger.warning("CronJob %s supervisor has no workspace", row.cron_id)
            return
        task = asyncio.create_task(self._daemons.start(row, workspace))
        self._daemon_start_tasks.add(task)
        task.add_done_callback(self._daemon_start_tasks.discard)

    async def _unschedule(self, cron_id: str) -> None:
        self._scheduled_spec.pop(cron_id, None)
        await self._daemons.stop(cron_id)
        await self._mail_watch.unsubscribe(cron_id)
        if self._scheduler.get_job(cron_id):
            self._scheduler.remove_job(cron_id)

    def _mailbox_authorized(self, source: ConnectorRow) -> bool:
        if source.credential_blob is None:
            return False
        creds = decrypt_credentials(self._repos.secret_repo, source.credential_blob)
        try:
            data = read_auth_status({**creds, "instance_id": source.instance_id})
        except (OSError, ValueError):
            return False
        return data.get("logged_in") is True and data.get("token_status") != "expired"

    def _mail_source(self, spec: str, user_id: int) -> ConnectorRow | None:
        if is_supervisor_trigger(spec):
            return None
        trigger = build_trigger(spec)
        if not isinstance(trigger, AgentlyMailTrigger):
            return None
        source = self._repos.connector_repo.get(trigger.instance_id)
        if (
            source is None
            or source.kind != "agently-cli"
            or source.status != "active"
            or not source.has_credentials
        ):
            raise OctopError(ErrorCode.CRON_TRIGGER_INVALID, "Agent Mail source is unavailable")
        if source.user_id != user_id and not source.shared:
            raise OctopError(
                ErrorCode.FORBIDDEN, "Agent Mail source is not visible to the job owner"
            )
        if not self._mailbox_authorized(source):
            raise OctopError(ErrorCode.CRON_TRIGGER_INVALID, "Agent Mail mailbox is not authorized")
        return source

    async def _run_mail_event(self, cron_id: str, message_id: str) -> None:
        row = self._repos.cron_repo.get(cron_id)
        if row is None or not row.enabled:
            return
        # Recheck visibility after sharing, credentials, or the job has changed.
        source = self._mail_source(row.trigger, row.user_id)
        if source is None:
            return
        locale = resolve_user_locale(user_repo=self._repos.user_repo, user_id=row.user_id)
        prompt = (
            row.prompt
            + "\n\n"
            + tr(
                "connector.agently.new_mail_event",
                locale,
                tool=source.mcp_server_name + "_agently_read",
                message_id=message_id,
            )
        )
        # The mailbox stream is broadcast. Claiming here keeps a single delivery
        # even when every instance is watching the same mailbox.
        claimed = self._repos.cron_repo.claim_run(
            cron_id,
            owner=self._instance_id,
            lease_seconds=LEASE_SECONDS,
        )
        if claimed is None:
            logger.info("CronJob %s mail event skipped; run lease held elsewhere", cron_id)
            return
        event_row = replace(
            claimed,
            prompt=prompt,
            mcp_servers=list(dict.fromkeys([source.mcp_server_name, *claimed.mcp_servers])),
        )
        await self._execute_claimed(event_row, raise_on_error=False)

    async def reload_mail_watches(self) -> None:
        """Rebuild every mailbox watch after a full cron reload."""
        async with self._lock:
            await self._mail_watch.close()
            for row in self._repos.cron_repo.list_all(include_disabled=False):
                if row.trigger.startswith("agently:"):
                    self._schedule(row)

    async def sync_mail_watch(self, instance_id: str) -> None:
        """Start or stop watches for one mailbox without touching others."""
        async with self._lock:
            source = self._repos.connector_repo.get(instance_id)
            available = (
                source is not None
                and source.kind == "agently-cli"
                and source.status == "active"
                and source.has_credentials
                and self._mailbox_authorized(source)
            )
            if not available:
                await self._mail_watch.stop_instance(instance_id)
                return
            for row in self._repos.cron_repo.list_all(include_disabled=False):
                if row.trigger == f"agently:{instance_id}" and not self._mail_watch.has_job(
                    row.cron_id
                ):
                    self._schedule(row)

    async def stop_mail_watch(self, instance_id: str) -> None:
        await self._mail_watch.stop_instance(instance_id)

    async def resume_mail_watch(self, instance_id: str) -> None:
        await self.sync_mail_watch(instance_id)

    async def _prepare_session_key(
        self,
        raw: str | None,
        *,
        agent_id: str,
        user_id: int,
    ) -> str:
        """Store a channel key, or ``thread:{id}`` for one historical conversation.

        Empty and ``latest`` mean the owner's Dashboard channel. Each run then
        follows that channel's most recent conversation unless a thread is pinned.
        """
        text = (raw or "").strip()
        pinned = pinned_thread_id(text)
        if pinned:
            row = self._gateway.thread_registry.get_thread(pinned)
            if row is None or row.agent_id != agent_id:
                raise OctopError(ErrorCode.NOT_FOUND, f"thread {pinned!r} not found")
            if row.user_id != user_id:
                raise OctopError(ErrorCode.FORBIDDEN, "thread not owned by user")
            await self._ensure_session(row.session_key, agent_id=agent_id, user_id=user_id)
            return text
        if not text or text == LATEST_TARGET:
            text = ThreadRegistry.dashboard_key(agent_id=agent_id, user_id=user_id)
        await self._ensure_session(text, agent_id=agent_id, user_id=user_id)
        return text

    async def _ensure_session(self, session_key: str, *, agent_id: str, user_id: int) -> None:
        registry = self._gateway.thread_registry
        existing = registry.get_session(session_key)
        if existing is not None:
            if existing.agent_id != agent_id:
                msg = (
                    f"session {session_key!r} belongs to agent {existing.agent_id!r}, "
                    f"not {agent_id!r}"
                )
                raise ValueError(msg)
            if existing.user_id != user_id:
                msg = (
                    f"session {session_key!r} belongs to user {existing.user_id!r}, not {user_id!r}"
                )
                raise ValueError(msg)
            return
        parts = session_key.split(":", 3)
        channel_type = parts[1] if len(parts) >= 2 else "cron"
        chat_type = parts[3] if len(parts) >= 4 else ThreadRegistry.CHAT_TYPE_DM
        await registry.get_or_create_by_key(
            session_key=session_key,
            agent_id=agent_id,
            user_id=user_id,
            channel_type=channel_type,
            channel_chat_type=chat_type,
        )

    def schedule_system_job(self, job_id: str, *, trigger: str, func: Any) -> None:
        """Register a process-level job that is not stored in the cron DB."""
        built = build_trigger(trigger, timezone=self._timezone)
        if isinstance(built, AgentlyMailTrigger):
            raise OctopError(
                ErrorCode.CRON_TRIGGER_INVALID, "system jobs cannot use Agent Mail triggers"
            )
        self._system_job_ids.add(job_id)
        self._scheduler.add_job(
            func,
            trigger=built,
            id=job_id,
            replace_existing=True,
            misfire_grace_time=300,
        )

    def unschedule_system_job(self, job_id: str) -> None:
        """Remove a process-level job previously registered via :meth:`schedule_system_job`."""
        self._system_job_ids.discard(job_id)
        if self._scheduler.get_job(job_id):
            self._scheduler.remove_job(job_id)

    def has_system_job(self, job_id: str) -> bool:
        """True when a system job id is currently registered with the scheduler."""
        return self._scheduler.get_job(job_id) is not None
