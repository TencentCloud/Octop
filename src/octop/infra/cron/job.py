"""CronJob — APScheduler callable with status and audit bookkeeping."""

from __future__ import annotations

import logging
import time
from typing import TYPE_CHECKING

from octop.infra.cron.access import assert_task_access
from octop.infra.cron.delivery import CronDeliveryCommand
from octop.infra.cron.task_type import normalize_cron_task_type
from octop.infra.db.repos.audit import ACTOR_SYSTEM
from octop.infra.errors import ErrorCode, OctopError

if TYPE_CHECKING:
    from octop.infra.cron.delivery import CronDeliveryService
    from octop.infra.db.repos.cron import CronJobRow
    from octop.infra.db.services import RepoBundle

logger = logging.getLogger(__name__)


class CronJob:
    def __init__(
        self,
        *,
        cron_id: str,
        name: str,
        agent_id: str,
        prompt: str,
        fresh_thread: bool,
        session_key: str,
        model: str | None,
        task_type: str,
        mcp_servers: list[str] | None,
        knowledge_base_ids: list[str] | None = None,
        user_id: int,
        allow_all: bool = False,
        script_lang: str | None = None,
        script_source: str | None = None,
        script_path: str | None = None,
        delivery_service: CronDeliveryService,
        repos: RepoBundle,
    ) -> None:
        self._cron_id = cron_id
        self._name = name
        self._agent_id = agent_id
        self._prompt = prompt
        self._fresh_thread = fresh_thread
        self._session_key = session_key
        self._model = model
        self._task_type = normalize_cron_task_type(task_type)
        self._mcp_servers = list(mcp_servers or [])
        self._knowledge_base_ids = list(knowledge_base_ids or [])
        self._user_id = user_id
        self._allow_all = bool(allow_all)
        self._script_lang = script_lang
        self._script_source = script_source
        self._script_path = script_path
        self._delivery_service = delivery_service
        self._repos = repos

    @classmethod
    def from_row(
        cls,
        row: CronJobRow,
        *,
        delivery_service: CronDeliveryService,
        repos: RepoBundle,
    ) -> CronJob:
        return cls(
            cron_id=row.cron_id,
            name=row.name,
            agent_id=row.agent_id,
            prompt=row.prompt,
            fresh_thread=bool(row.fresh_thread),
            session_key=row.session_key,
            model=row.model,
            task_type=row.task_type,
            mcp_servers=list(row.mcp_servers),
            knowledge_base_ids=list(row.knowledge_base_ids),
            user_id=row.user_id,
            allow_all=bool(row.allow_all),
            script_lang=row.script_lang,
            script_source=row.script_source,
            script_path=row.script_path,
            delivery_service=delivery_service,
            repos=repos,
        )

    async def run(
        self,
        *,
        raise_on_error: bool = False,
        lease_token: str | None = None,
        disable_after: bool = False,
    ) -> bool:
        """Run the delivery. Return False when ``lease_token`` was lost before recording."""
        from octop.infra.metrics import METRICS  # noqa: PLC0415

        METRICS.inc("cron_runs_total")
        ts = int(time.time())

        try:
            agent = self._repos.agent_repo.get(self._agent_id)
            user = self._repos.user_repo.get(self._user_id)
            if agent is None or user is None or user.disabled:
                raise OctopError(ErrorCode.FORBIDDEN, "cron job owner or expert is unavailable")
            assert_task_access(
                self._repos,
                agent,
                user_id=self._user_id,
                task_type=self._task_type,
                allow_all=self._allow_all,
            )
            await self._delivery_service.deliver(
                CronDeliveryCommand(
                    cron_id=self._cron_id,
                    cron_name=self._name,
                    agent_id=self._agent_id,
                    user_id=self._user_id,
                    session_key=self._session_key,
                    prompt=self._prompt,
                    fresh_thread=self._fresh_thread,
                    task_type=self._task_type,
                    model=self._model,
                    mcp_servers=tuple(self._mcp_servers),
                    knowledge_base_ids=tuple(self._knowledge_base_ids),
                    allow_all=self._allow_all,
                    script_lang=self._script_lang,
                    script_source=self._script_source,
                    script_path=self._script_path,
                )
            )
        except Exception as exc:
            from octop.infra.gateway.session_execution import CronRunCancelled

            if isinstance(exc, CronRunCancelled):
                recorded = self._record(
                    ts,
                    "cancelled",
                    str(exc) or "cancelled",
                    lease_token=lease_token,
                    disable_after=disable_after,
                )
                if not recorded:
                    self._lost(raise_on_error=raise_on_error)
                    return False
                self._repos.audit_repo.write(
                    actor=ACTOR_SYSTEM,
                    action="cron.run_cancelled",
                    target=self._cron_id,
                    payload=str(exc),
                )
                return True
            METRICS.inc("cron_errors_total")
            logger.exception("cron job %s failed", self._cron_id)
            err = str(exc)
            recorded = self._record(
                ts,
                "error",
                err,
                lease_token=lease_token,
                disable_after=disable_after,
            )
            if not recorded:
                self._lost(raise_on_error=raise_on_error)
                return False
            self._repos.audit_repo.write(
                actor=ACTOR_SYSTEM,
                action="cron.run_failed",
                target=self._cron_id,
                payload=err,
            )
            if raise_on_error:
                raise
            return True
        recorded_ok = self._record(
            ts,
            "ok",
            None,
            lease_token=lease_token,
            disable_after=disable_after,
        )
        if not recorded_ok:
            self._lost(raise_on_error=raise_on_error)
            return False
        self._repos.audit_repo.write(
            actor=ACTOR_SYSTEM,
            action="cron.run_ok",
            target=self._cron_id,
        )
        return True

    def _record(
        self,
        ts: int,
        status: str,
        error: str | None,
        *,
        lease_token: str | None,
        disable_after: bool,
    ) -> bool:
        if lease_token is None:
            self._repos.cron_repo.set_run_status(self._cron_id, ts=ts, status=status, error=error)
            if disable_after:
                self._repos.cron_repo.update(self._cron_id, enabled=False)
            return True
        return self._repos.cron_repo.finish_run(
            self._cron_id,
            token=lease_token,
            ts=ts,
            status=status,
            error=error,
            disable=disable_after,
        )

    def _lost(self, *, raise_on_error: bool) -> None:
        logger.warning("cron job %s lost its run lease before recording the result", self._cron_id)
        if raise_on_error:
            raise OctopError(
                ErrorCode.CRON_ALREADY_RUNNING,
                f"cron job {self._cron_id!r} lost its run lease",
            )
