"""Lease-backed search index worker: outbox consume and on-demand backfill."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import sqlite3
import threading
import time
import uuid
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from octop.infra.db.lease import LEASE_SECONDS, RENEW_SECONDS, unix_now_sql
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos._base import now_ts, sql_in_placeholders
from octop.infra.db.services import SharedServices
from octop.infra.search.contracts import (
    SearchIndexState,
    SearchScopeFilter,
    SearchStatusSnapshot,
    sidecar_db_path,
)
from octop.infra.search.pg_store import PostgresSearchStore
from octop.infra.search.sqlite_store import (
    EMPTY_SCOPE_SQL,
    SidecarIdentityError,
    SidecarNeedsRebuild,
    SqliteSearchStore,
    inspect_sidecar,
    sidecar_needs_rebuild,
)

logger = logging.getLogger(__name__)

BACKFILL_BATCH_SIZE = 50
BACKFILL_YIELD_SECONDS = 0.045
_IDLE_POLL_SECONDS = 0.2
_ACTIVATION_CACHE_TTL = 1.5
_LEGACY_SCAN_LIMIT = 20
_EVENT_BACKOFF_BASE = 0.4
_EVENT_BACKOFF_CAP = 8.0
_MAX_EVENT_FAILURES = 5
_HISTORY_MAX_DEFER_TICKS = 3
_EXPERT_VISIBILITY_SQL = (
    "NOT EXISTS ("
    " SELECT 1 FROM resource_group_grant g"
    " WHERE g.resource_type = 'expert' AND g.resource_key = ag.agent_id"
    ") OR EXISTS ("
    " SELECT 1 FROM resource_group_grant g"
    " JOIN user_group_member m ON m.user_group_id = g.user_group_id"
    " JOIN user_group ug ON ug.user_group_id = g.user_group_id AND ug.enabled = 1"
    " WHERE g.resource_type = 'expert' AND g.resource_key = ag.agent_id"
    " AND m.user_id = a.user_id"
    ")"
)

IsAgentActive = Callable[[str], bool]
HistoryJobs = Callable[[], int]
ProjectLegacy = Callable[[str, str], Awaitable[None]]


class LeaseLostError(RuntimeError):
    """The worker no longer holds search_worker_lease."""


async def _await_write_thread(fn: Callable[..., Any], /, *args: Any, **kwargs: Any) -> Any:
    """Run a write in a worker thread and wait for it even if this task is cancelled."""
    task = asyncio.create_task(asyncio.to_thread(fn, *args, **kwargs))
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        with contextlib.suppress(Exception):
            await task
        raise


class LegacyHistoryError(RuntimeError):
    """Legacy checkpoint history could not be confirmed."""


class SearchIndexWorker:
    """Single-writer indexer for SQLite sidecar or PostgreSQL GIN docs."""

    def __init__(
        self,
        services: SharedServices,
        *,
        serve_background: bool = False,
        instance_id: str | None = None,
        is_agent_active: IsAgentActive | None = None,
        history_backfill_jobs: HistoryJobs | None = None,
        project_legacy: ProjectLegacy | None = None,
    ) -> None:
        self._services = services
        self._serve_background = serve_background
        self._instance_id = instance_id or uuid.uuid4().hex
        self._is_agent_active = is_agent_active or (lambda _agent_id: False)
        self._history_backfill_jobs = history_backfill_jobs or (lambda: 0)
        self._project_legacy = project_legacy
        self._store: SqliteSearchStore | PostgresSearchStore | None = None
        self._task: asyncio.Task[None] | None = None
        self._renew_task: asyncio.Task[None] | None = None
        self._stop = asyncio.Event()
        self._lease_token: str | None = None
        self._running = False
        self._activation_cache: tuple[float, int, bool] | None = None
        self._degraded = False
        self._bind_id = 0
        self._store_lock = threading.RLock()
        self._io_lock = threading.RLock()
        self._sidecar_identity: tuple[int, int] | None = None
        self._event_retry_at: dict[int, float] = {}
        self._event_failures: dict[int, int] = {}
        self._legacy_scan_after: tuple[int, str] | None = None
        self._legacy_stalled = False
        self._legacy_idle = threading.Event()
        self._legacy_idle.set()
        self._legacy_retry_at: dict[str, float] = {}
        self._write_count = 0
        self._write_count_lock = threading.Lock()
        self._writes_idle = threading.Event()
        self._writes_idle.set()
        self._ephemeral_lease = False
        self._history_skips = 0

    @property
    def services(self) -> SharedServices:
        return self._services

    @property
    def store(self) -> SqliteSearchStore | PostgresSearchStore | None:
        return self._store

    @property
    def running(self) -> bool:
        return self._running

    def bind_runtime_hooks(
        self,
        *,
        is_agent_active: IsAgentActive | None = None,
        history_backfill_jobs: HistoryJobs | None = None,
        project_legacy: ProjectLegacy | None = None,
    ) -> None:
        if is_agent_active is not None:
            self._is_agent_active = is_agent_active
        if history_backfill_jobs is not None:
            self._history_backfill_jobs = history_backfill_jobs
        if project_legacy is not None:
            self._project_legacy = project_legacy

    def rebind(self, services: SharedServices) -> None:
        self._wait_for_writes()
        with self._io_lock:
            self._release_lease()
            self.close_store()
            self._bind_id += 1
            self._services = services
            self._activation_cache = None
            self._degraded = False
            self._event_retry_at.clear()
            self._event_failures.clear()
            self._legacy_retry_at.clear()
            self._legacy_scan_after = None
            self._legacy_stalled = False
            self._history_skips = 0
            self._sidecar_identity = None
            if self._any_activated():
                self.ensure_store()

    async def start(self) -> None:
        if not self._serve_background:
            if await asyncio.to_thread(self._any_activated):
                await _await_write_thread(self.ensure_store)
            return
        if self._task is not None and not self._task.done():
            return
        self._stop = asyncio.Event()
        if await asyncio.to_thread(self._any_activated):
            await _await_write_thread(self.ensure_store)
        self._running = True
        self._task = asyncio.create_task(self._loop(), name="search-index-worker")

    async def shutdown(self) -> None:
        self._stop.set()
        self._running = False
        task = self._task
        self._task = None
        if task is not None:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        await self._stop_renew()
        await asyncio.to_thread(self._wait_for_writes)
        self._release_lease()
        await asyncio.to_thread(self.close_store)

    def close_store(self) -> None:
        store = self._store
        self._store = None
        self._sidecar_identity = None
        if store is not None:
            store.close()

    def _begin_write(self) -> None:
        with self._write_count_lock:
            self._write_count += 1
            self._writes_idle.clear()

    def _end_write(self) -> None:
        with self._write_count_lock:
            self._write_count = max(0, self._write_count - 1)
            if self._write_count == 0:
                self._writes_idle.set()

    def _wait_for_writes(self) -> None:
        self._writes_idle.wait()
        with self._store_lock:
            pass
        with self._io_lock:
            pass

    def _release_lease(self) -> None:
        token = self._lease_token
        self._lease_token = None
        self._ephemeral_lease = False
        if token is None:
            return
        with contextlib.suppress(Exception):
            self._services.search_outbox_repo.release_lease(token)

    def _release_ephemeral_lease(self) -> None:
        if self._serve_background or not self._ephemeral_lease:
            return
        self._release_lease()

    def _any_activated(self) -> bool:
        now = time.monotonic()
        version = self._services.search_outbox_repo.get_activation_version()
        cached = self._activation_cache
        if cached is not None and cached[1] == version and now - cached[0] < _ACTIVATION_CACHE_TTL:
            return cached[2]
        activated = self._services.search_outbox_repo.is_any_user_activated()
        self._activation_cache = (now, version, activated)
        return activated

    def _store_is_current(self) -> bool:
        store = self._store
        if store is None:
            return False
        db = self._services.db
        if db.dialect == "postgresql":
            return isinstance(store, PostgresSearchStore) and store._db is db
        if not isinstance(store, SqliteSearchStore) or not store.is_live():
            return False
        identity = store.file_identity()
        return identity is not None and identity == self._sidecar_identity

    def ensure_store(self) -> SqliteSearchStore | PostgresSearchStore | None:
        if not self._any_activated():
            return None
        self._begin_write()
        try:
            return self._ensure_store_locked()
        finally:
            self._end_write()

    def _ensure_store_locked(self) -> SqliteSearchStore | PostgresSearchStore | None:
        with self._store_lock:
            if self._store_is_current():
                return self._store
            if self._store is not None:
                self.close_store()
            db = self._services.db
            bind_id = self._bind_id
            try:
                if db.dialect == "postgresql":
                    self._store = PostgresSearchStore(
                        db=db,
                        thread_repo=self._services.thread_repo,
                        message_repo=self._services.thread_message_repo,
                    )
                    self._degraded = False
                    self._release_ephemeral_lease()
                    return self._store
                if not isinstance(db, SqlitePool):
                    raise TypeError("sqlite search store requires SqlitePool")
                sidecar = sidecar_db_path(db.path)
                repo = self._services.search_outbox_repo
                allow_rebuild = False
                opened = False
                for _attempt in range(40):
                    if sidecar.exists():
                        try:
                            state = inspect_sidecar(sidecar)
                        except SidecarIdentityError:
                            if self._lease_held_by_other() or _attempt < 39:
                                time.sleep(0.05)
                                continue
                            logger.exception(
                                "search sidecar is not owned by this app; leaving it untouched"
                            )
                            self._degraded = True
                            return None
                        needs_rebuild = sidecar_needs_rebuild(
                            state,
                            primary_db_id=repo.get_or_init_primary_db_id(),
                            epoch=repo.get_build_epoch(),
                        )
                        if needs_rebuild:
                            if self._can_rebuild_sidecar():
                                allow_rebuild = True
                                opened = True
                                break
                            time.sleep(0.05)
                            continue
                        allow_rebuild = False
                        opened = True
                        break
                    if self._can_rebuild_sidecar():
                        allow_rebuild = True
                        if self._has_thread_state():
                            repo.bump_build_epoch()
                        opened = True
                        break
                    time.sleep(0.05)
                if not opened:
                    return None
                store = SqliteSearchStore(
                    primary=db,
                    search_repo=repo,
                    thread_repo=self._services.thread_repo,
                    message_repo=self._services.thread_message_repo,
                    allow_rebuild=allow_rebuild,
                )
                if bind_id != self._bind_id:
                    store.close()
                    return None
                self._store = store
                self._sidecar_identity = store.file_identity()
                self._degraded = store.fts_mode == "disabled"
                self._release_ephemeral_lease()
                return store
            except SidecarNeedsRebuild:
                logger.info("search sidecar needs a lease-holder rebuild; waiting")
                self._release_ephemeral_lease()
                return None
            except SidecarIdentityError:
                logger.exception("search sidecar identity check failed")
                self._degraded = True
                self._release_ephemeral_lease()
                return None
            except Exception:
                self._release_ephemeral_lease()
                raise

    def _can_rebuild_sidecar(self) -> bool:
        if self._lease_token is not None and self._lease_alive():
            return True
        held = self._hold_lease()
        if held and not self._serve_background:
            self._ephemeral_lease = True
        return held

    def _lease_held_by_other(self) -> bool:
        now_sql = unix_now_sql(self._services.db.dialect)
        with self._services.db.connect() as conn:
            row = conn.execute(
                "SELECT token, lease_until FROM search_worker_lease "
                f"WHERE lease_name = 'search_index_worker' AND lease_until >= {now_sql}"
            ).fetchone()
        if row is None or row["token"] is None:
            return False
        token = str(row["token"])
        return token != self._lease_token

    def _has_thread_state(self) -> bool:
        with self._services.db.connect() as conn:
            row = conn.execute("SELECT 1 FROM search_thread_state LIMIT 1").fetchone()
        return row is not None

    def warmup(
        self,
        *,
        scope: SearchScopeFilter,
        retry_failed: bool = False,
    ) -> SearchStatusSnapshot:
        repo = self._services.search_outbox_repo
        repo.activate_user(scope.actor_user_id)
        if scope.effective_user_id != scope.actor_user_id:
            repo.activate_user(scope.effective_user_id)
        self._activation_cache = None
        if retry_failed:
            self._reset_failed_in_scope(scope)
        self.ensure_store()
        self._seed_scope_threads(scope)
        return self.status(scope=scope)

    def status(self, *, scope: SearchScopeFilter) -> SearchStatusSnapshot:
        activated = (
            scope.effective_user_id in self._services.search_outbox_repo.list_activated_user_ids()
        )
        epoch = self._services.search_outbox_repo.get_build_epoch()
        counts = self._scope_counts(scope, epoch)
        store = self._store
        degraded = self._degraded or (
            isinstance(store, SqliteSearchStore) and store.fts_mode == "disabled"
        )
        pending = bool(counts["pending_ready"] or counts["pending_legacy"] or counts["indexing"])
        state: SearchIndexState
        if degraded:
            state = "degraded"
        elif not activated:
            state = "idle"
        elif counts["failed"]:
            state = "partial_failed"
        elif pending:
            state = "backfilling"
        elif counts["total"] == 0 or counts["ready"] >= counts["total"]:
            state = "complete" if activated else "idle"
        else:
            state = "backfilling"
            pending = True
        poll = bool(activated and not degraded and pending)
        if poll and self._legacy_stalled and not counts["pending_ready"] and not counts["indexing"]:
            poll = False
        if not activated:
            return SearchStatusSnapshot(
                activated=False,
                state="idle",
                build_epoch=epoch,
                total_threads=0,
                ready_threads=0,
                pending_ready_threads=0,
                pending_legacy_threads=0,
                failed_threads=0,
                running=False,
            )
        return SearchStatusSnapshot(
            activated=True,
            state=state,
            build_epoch=epoch,
            total_threads=counts["total"],
            ready_threads=counts["ready"],
            pending_ready_threads=counts["pending_ready"],
            pending_legacy_threads=counts["pending_legacy"],
            failed_threads=counts["failed"],
            running=poll,
        )

    def _activated_access_sql(self, agent_expr: str = "t.agent_id") -> str:
        return (
            "EXISTS ("
            " SELECT 1 FROM search_user_activation a"
            " JOIN users u ON u.id = a.user_id"
            " JOIN agents ag ON ag.agent_id = " + agent_expr + " "
            " WHERE u.role = 'admin'"
            " OR ag.user_id = a.user_id"
            " OR (ag.is_shared = 1 AND (" + _EXPERT_VISIBILITY_SQL + "))"
            ")"
        )

    def _eligible_sql(self) -> tuple[str, list[Any]]:
        activated = sorted(self._services.search_outbox_repo.list_activated_user_ids())
        if not activated:
            return EMPTY_SCOPE_SQL, []
        placeholders = sql_in_placeholders(len(activated))
        sql = (
            " AND (t.user_id IN ("
            + placeholders
            + ") OR (t.contributed = 1 AND "
            + self._activated_access_sql()
            + "))"
        )
        return sql, list(activated)

    def _visible_sql(self, scope: SearchScopeFilter) -> tuple[str, list[Any]]:
        clauses = ["(t.user_id = ? OR t.contributed = 1)"]
        params: list[Any] = [scope.effective_user_id]
        if scope.visible_agent_ids is not None:
            if not scope.visible_agent_ids:
                return EMPTY_SCOPE_SQL, []
            ids = sorted(scope.visible_agent_ids)
            clauses.append(f"t.agent_id IN ({sql_in_placeholders(len(ids))})")
            params.extend(ids)
        if scope.agent_id:
            clauses.append("t.agent_id = ?")
            params.append(scope.agent_id)
        if scope.thread_id:
            clauses.append("t.thread_id = ?")
            params.append(scope.thread_id)
        return " AND " + " AND ".join(clauses), params

    def _scope_counts(self, scope: SearchScopeFilter, epoch: int) -> dict[str, int]:
        extra, params = self._visible_sql(scope)
        sql = (
            "SELECT t.thread_id, COALESCE(p.status, 'pending') AS projection_status, "
            "COALESCE(p.generation, 1) AS projection_generation, "
            "s.status AS index_status, s.build_epoch AS index_epoch, "
            "s.indexed_generation AS indexed_generation "
            "FROM threads t "
            "LEFT JOIN thread_history_projection p ON p.thread_id = t.thread_id "
            "LEFT JOIN search_thread_state s ON s.thread_id = t.thread_id "
            "WHERE 1=1" + extra
        )
        total = ready = pending_ready = pending_legacy = failed = indexing = 0
        with self._services.db.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        for row in rows:
            total += 1
            index_status = (
                str(row["index_status"]) if row["index_status"] is not None else "pending"
            )
            index_epoch = int(row["index_epoch"]) if row["index_epoch"] is not None else 0
            indexed_generation = (
                int(row["indexed_generation"]) if row["indexed_generation"] is not None else 0
            )
            projection = str(row["projection_status"])
            projection_generation = int(row["projection_generation"])
            generation_ok = indexed_generation == projection_generation
            if index_status == "failed" and index_epoch == epoch:
                failed += 1
            elif (
                index_status == "ready"
                and index_epoch == epoch
                and projection == "ready"
                and generation_ok
            ):
                ready += 1
            elif index_status == "indexing":
                indexing += 1
                if projection == "ready":
                    pending_ready += 1
                else:
                    pending_legacy += 1
            elif projection == "ready":
                pending_ready += 1
            else:
                pending_legacy += 1
        return {
            "total": total,
            "ready": ready,
            "pending_ready": pending_ready,
            "pending_legacy": pending_legacy,
            "failed": failed,
            "indexing": indexing,
        }

    def _seed_scope_threads(self, scope: SearchScopeFilter) -> None:
        extra, params = self._visible_sql(scope)
        epoch = self._services.search_outbox_repo.get_build_epoch()
        ts = now_ts()
        sql = (
            "INSERT INTO search_thread_state("
            "thread_id, build_epoch, indexed_generation, indexed_max_seq, "
            "title_synced_at, status, error, updated_at) "
            "SELECT t.thread_id, ?, 0, 0, 0, 'pending', NULL, ? "
            "FROM threads t "
            "LEFT JOIN search_thread_state s ON s.thread_id = t.thread_id "
            "WHERE 1=1" + extra + " AND (s.thread_id IS NULL OR s.build_epoch != ?) "
            "ON CONFLICT(thread_id) DO UPDATE SET "
            "build_epoch = excluded.build_epoch, "
            "indexed_generation = 0, indexed_max_seq = 0, "
            "title_synced_at = 0, status = 'pending', error = NULL, "
            "updated_at = excluded.updated_at"
        )
        with self._services.db.transaction() as conn:
            conn.execute(sql, [epoch, ts, *params, epoch])

    def _reset_failed_in_scope(self, scope: SearchScopeFilter) -> None:
        extra, params = self._visible_sql(scope)
        sql = (
            "UPDATE search_thread_state SET status = 'pending', error = NULL, updated_at = ? "
            "WHERE status = 'failed' AND thread_id IN ("
            "SELECT t.thread_id FROM threads t WHERE 1=1" + extra + ")"
        )
        with self._services.db.transaction() as conn:
            conn.execute(sql, [now_ts(), *params])

    def _hold_lease(self) -> bool:
        repo = self._services.search_outbox_repo
        token = self._lease_token
        if token is not None and repo.renew_lease(token, seconds=LEASE_SECONDS):
            return True
        token = uuid.uuid4().hex
        claimed = repo.claim_lease(self._instance_id, token, seconds=LEASE_SECONDS)
        if claimed is None:
            self._lease_token = None
            return False
        self._lease_token = token
        if self._serve_background:
            self._ephemeral_lease = False
        return True

    def _lease_alive(self) -> bool:
        token = self._lease_token
        if token is None:
            return False
        return self._services.search_outbox_repo.renew_lease(token, seconds=LEASE_SECONDS)

    def _require_lease(self) -> None:
        if not self._lease_alive():
            raise LeaseLostError("lost search worker lease")

    async def _loop(self) -> None:
        try:
            while not self._stop.is_set():
                try:
                    await self._tick()
                except asyncio.CancelledError:
                    raise
                except Exception:
                    logger.exception("search index worker tick failed")
                try:
                    await asyncio.wait_for(self._stop.wait(), timeout=_IDLE_POLL_SECONDS)
                except TimeoutError:
                    continue
        finally:
            self._running = False

    async def _tick(self) -> None:
        if not await asyncio.to_thread(self._any_activated):
            return
        store = await _await_write_thread(self.ensure_store)
        if store is None:
            return
        held = await asyncio.to_thread(self._hold_lease)
        if not held:
            return
        await self._ensure_renew()
        await _await_write_thread(self._consume_outbox)
        remaining = await asyncio.to_thread(self._outbox_remaining)
        if remaining and self._history_skips < _HISTORY_MAX_DEFER_TICKS:
            self._history_skips += 1
            return
        self._history_skips = 0
        indexed = await _await_write_thread(self._backfill_ready_batch)
        if indexed:
            await asyncio.sleep(BACKFILL_YIELD_SECONDS)
            return
        await self._backfill_legacy_one()

    def _outbox_remaining(self) -> bool:
        return bool(self._services.search_outbox_repo.fetch_outbox_batch(limit=1))

    async def _ensure_renew(self) -> None:
        if self._renew_task is not None and not self._renew_task.done():
            return

        async def _renew() -> None:
            while not self._stop.is_set() and self._lease_token is not None:
                await asyncio.sleep(RENEW_SECONDS)
                token = self._lease_token
                if token is None:
                    return
                ok = await asyncio.to_thread(
                    self._services.search_outbox_repo.renew_lease, token, LEASE_SECONDS
                )
                if not ok:
                    self._lease_token = None
                    return

        self._renew_task = asyncio.create_task(_renew(), name="search-index-lease-renew")

    async def _stop_renew(self) -> None:
        task = self._renew_task
        self._renew_task = None
        if task is not None:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task

    def _consume_outbox(self) -> bool:
        self._begin_write()
        try:
            with self._io_lock:
                return self._consume_outbox_locked()
        finally:
            self._end_write()

    def _consume_outbox_locked(self) -> bool:
        store = self._store
        if store is None:
            return False
        events = self._services.search_outbox_repo.fetch_outbox_batch(limit=BACKFILL_BATCH_SIZE)
        if not events:
            return False
        now = time.monotonic()
        acked: list[int] = []
        progressed = False
        for event in events:
            retry_at = self._event_retry_at.get(event.id)
            if retry_at is not None and now < retry_at:
                break
            self._require_lease()
            try:
                self._apply_event(store, event)
            except LeaseLostError:
                raise
            except Exception:
                logger.exception("search outbox event failed id=%s op=%s", event.id, event.op)
                failures = self._note_event_failure(event)
                if event.thread_id and self._thread_exists(event.thread_id):
                    with contextlib.suppress(Exception):
                        self._services.search_outbox_repo.mark_thread_state_failed(
                            event.thread_id, f"{event.op} failed"
                        )
                if failures >= _MAX_EVENT_FAILURES:
                    logger.error(
                        "dropping poisoned search outbox event id=%s op=%s after %s failures",
                        event.id,
                        event.op,
                        failures,
                    )
                    self._require_lease()
                    acked.append(event.id)
                    self._event_retry_at.pop(event.id, None)
                    self._event_failures.pop(event.id, None)
                    progressed = True
                    continue
                break
            self._require_lease()
            acked.append(event.id)
            self._event_retry_at.pop(event.id, None)
            self._event_failures.pop(event.id, None)
            progressed = True
        if acked:
            self._require_lease()
            self._services.search_outbox_repo.ack_outbox_ids(acked)
        return progressed

    def _note_event_failure(self, event: Any) -> int:
        count = self._event_failures.get(event.id, 0) + 1
        self._event_failures[event.id] = count
        delay = min(_EVENT_BACKOFF_CAP, _EVENT_BACKOFF_BASE * (2 ** (count - 1)))
        self._event_retry_at[event.id] = time.monotonic() + delay
        return count

    def _thread_exists(self, thread_id: str) -> bool:
        return self._services.thread_repo.get(thread_id) is not None

    def _forget_thread(
        self, store: SqliteSearchStore | PostgresSearchStore, thread_id: str
    ) -> None:
        store.delete_thread(thread_id)
        with self._services.db.transaction() as conn:
            conn.execute("DELETE FROM search_thread_state WHERE thread_id = ?", (thread_id,))

    def _apply_event(self, store: SqliteSearchStore | PostgresSearchStore, event: Any) -> None:
        op = event.op
        thread_ops = {
            "upsert_title",
            "upsert_msg_range",
            "rebuild_thread",
            "sync_thread_meta",
            "delete_thread",
        }
        if op in thread_ops and event.thread_id and not self._thread_exists(event.thread_id):
            self._forget_thread(store, event.thread_id)
            return
        if op == "upsert_title":
            if not event.thread_id:
                return
            thread = self._services.thread_repo.get(event.thread_id)
            if thread is None:
                self._forget_thread(store, event.thread_id)
                return
            _status, generation, _wv = self._services.thread_message_repo.get_projection_state(
                event.thread_id
            )
            store.upsert_title(
                thread_id=thread.thread_id,
                agent_id=thread.agent_id,
                user_id=thread.user_id,
                title=thread.title or "",
                last_active=thread.last_active,
                contributed=thread.contributed,
                generation=generation,
            )
            self._mark_title_synced(thread.thread_id, generation)
            return
        if op == "upsert_msg_range":
            if not event.thread_id:
                return
            status, generation, _wv = self._services.thread_message_repo.get_projection_state(
                event.thread_id
            )
            if event.generation and event.generation != generation:
                return
            if status != "ready":
                self._keep_pending(event.thread_id, generation)
                return
            indexed_max = store.upsert_messages(
                thread_id=event.thread_id,
                generation=generation,
                seq_start=event.seq_start,
                seq_end=event.seq_end,
                should_continue=self._lease_alive,
            )
            self._require_lease()
            self._advance_after_range(
                event.thread_id, generation, int(event.seq_start), int(indexed_max)
            )
            return
        if op == "rebuild_thread":
            if not event.thread_id:
                return
            _status, generation, _wv = self._services.thread_message_repo.get_projection_state(
                event.thread_id
            )
            if event.generation and event.generation != generation:
                return
            indexed_max = store.rebuild_thread(
                thread_id=event.thread_id,
                generation=generation,
                should_continue=self._lease_alive,
            )
            self._require_lease()
            self._advance_after_rebuild(event.thread_id, generation, int(indexed_max))
            return
        if op == "sync_thread_meta":
            if event.thread_id:
                store.sync_thread_meta(thread_id=event.thread_id)
            return
        if op == "delete_thread":
            if event.thread_id:
                self._forget_thread(store, event.thread_id)
            return
        if op == "delete_agent":
            if event.agent_id:
                store.delete_agent(event.agent_id)
            return
        if op == "delete_user":
            if event.user_id is not None:
                store.delete_user(event.user_id)
            return

    def _same_progress(self, thread_id: str, generation: int) -> tuple[int, int, str]:
        repo = self._services.search_outbox_repo
        epoch = repo.get_build_epoch()
        state = repo.get_thread_state(thread_id)
        if state is None or state.build_epoch != epoch or state.indexed_generation != generation:
            return epoch, 0, "pending"
        return epoch, int(state.indexed_max_seq), str(state.status)

    def _contiguous_seq(self, thread_id: str) -> int | None:
        with self._services.db.connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS n, COALESCE(MIN(seq), 0) AS mn, "
                "COALESCE(MAX(seq), 0) AS mx FROM thread_messages WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
        count = int(row["n"]) if row is not None else 0
        if count == 0:
            return 0
        min_seq = int(row["mn"])
        max_seq = int(row["mx"])
        if min_seq != 1 or max_seq != count:
            return None
        return max_seq

    def _write_progress(
        self,
        thread_id: str,
        *,
        generation: int,
        indexed_max_seq: int,
        status: str,
        title_synced: bool = False,
    ) -> None:
        if not self._thread_exists(thread_id):
            return
        repo = self._services.search_outbox_repo
        state = repo.get_thread_state(thread_id)
        repo.upsert_thread_state(
            thread_id,
            indexed_generation=generation,
            indexed_max_seq=indexed_max_seq,
            title_synced_at=now_ts()
            if title_synced
            else (state.title_synced_at if state is not None else 0),
            status=status,
        )

    def _keep_pending(self, thread_id: str, generation: int) -> None:
        _epoch, prev, _status = self._same_progress(thread_id, generation)
        self._write_progress(
            thread_id, generation=generation, indexed_max_seq=prev, status="pending"
        )

    def _mark_title_synced(self, thread_id: str, generation: int) -> None:
        self._require_lease()
        status, current_gen, _wv = self._services.thread_message_repo.get_projection_state(
            thread_id
        )
        _epoch, prev, prev_status = self._same_progress(thread_id, generation)
        contig = self._contiguous_seq(thread_id)
        ready = (
            status == "ready"
            and current_gen == generation
            and contig is not None
            and prev >= contig
            and prev_status == "ready"
        )
        self._write_progress(
            thread_id,
            generation=generation,
            indexed_max_seq=prev,
            status="ready" if ready else "pending",
            title_synced=True,
        )

    def _advance_after_range(
        self, thread_id: str, generation: int, seq_start: int, indexed_max: int
    ) -> None:
        status, current_gen, _wv = self._services.thread_message_repo.get_projection_state(
            thread_id
        )
        _epoch, prev, _prev_status = self._same_progress(thread_id, generation)
        if status != "ready" or current_gen != generation:
            self._keep_pending(thread_id, generation)
            return
        if seq_start > prev + 1:
            self._keep_pending(thread_id, generation)
            return
        new_seq = prev
        if indexed_max >= seq_start:
            new_seq = max(prev, indexed_max)
        contig = self._contiguous_seq(thread_id)
        ready = contig is not None and new_seq >= contig
        self._write_progress(
            thread_id,
            generation=generation,
            indexed_max_seq=new_seq if contig is not None else prev,
            status="ready" if ready else "pending",
        )

    def _advance_after_rebuild(self, thread_id: str, generation: int, indexed_max: int) -> None:
        status, current_gen, _wv = self._services.thread_message_repo.get_projection_state(
            thread_id
        )
        if status != "ready" or current_gen != generation:
            self._keep_pending(thread_id, generation)
            return
        contig = self._contiguous_seq(thread_id)
        if contig is None:
            self._keep_pending(thread_id, generation)
            return
        ready = indexed_max >= contig
        self._write_progress(
            thread_id,
            generation=generation,
            indexed_max_seq=contig if ready else min(indexed_max, contig),
            status="ready" if ready else "pending",
            title_synced=True,
        )

    def _eligible_backfill_sql(self) -> tuple[str, list[Any]]:
        return self._eligible_sql()

    def _backfill_ready_batch(self) -> bool:
        self._begin_write()
        try:
            with self._io_lock:
                return self._backfill_ready_batch_locked()
        finally:
            self._end_write()

    def _backfill_ready_batch_locked(self) -> bool:
        store = self._store
        if store is None:
            return False
        epoch = self._services.search_outbox_repo.get_build_epoch()
        extra, params = self._eligible_backfill_sql()
        sql = (
            "SELECT t.thread_id, t.agent_id, t.user_id, t.title, t.last_active, t.contributed, "
            "COALESCE(p.generation, 1) AS generation, COALESCE(p.status, 'pending') AS projection "
            "FROM threads t "
            "LEFT JOIN thread_history_projection p ON p.thread_id = t.thread_id "
            "LEFT JOIN search_thread_state s ON s.thread_id = t.thread_id "
            "WHERE COALESCE(p.status, 'pending') = 'ready' "
            "AND (s.thread_id IS NULL OR s.build_epoch != ? "
            "OR (s.status != 'failed' AND (s.status != 'ready' "
            "OR s.indexed_generation != COALESCE(p.generation, 1))))"
            + extra
            + " ORDER BY t.last_active DESC, t.thread_id DESC LIMIT ?"
        )
        with self._services.db.connect() as conn:
            rows = conn.execute(sql, [epoch, *params, BACKFILL_BATCH_SIZE]).fetchall()
        if not rows:
            return False
        for row in rows:
            self._require_lease()
            thread_id = str(row["thread_id"])
            generation = int(row["generation"])
            if not self._thread_exists(thread_id):
                self._forget_thread(store, thread_id)
                continue
            try:
                self._services.search_outbox_repo.upsert_thread_state(
                    thread_id, build_epoch=epoch, status="indexing"
                )
                title = str(row["title"]) if row["title"] is not None else ""
                store.upsert_title(
                    thread_id=thread_id,
                    agent_id=str(row["agent_id"]),
                    user_id=int(row["user_id"]),
                    title=title,
                    last_active=int(row["last_active"]),
                    contributed=bool(row["contributed"]),
                    generation=generation,
                )
                indexed_max = store.rebuild_thread(
                    thread_id=thread_id,
                    generation=generation,
                    should_continue=self._lease_alive,
                )
                self._require_lease()
                self._advance_after_rebuild(thread_id, generation, int(indexed_max))
            except LeaseLostError:
                raise
            except Exception as exc:
                logger.exception("ready backfill failed thread=%s", thread_id)
                if self._thread_exists(thread_id):
                    self._services.search_outbox_repo.mark_thread_state_failed(
                        thread_id, str(exc)[:500]
                    )
        return True

    async def _backfill_legacy_one(self) -> None:
        if self._history_backfill_jobs() > 0:
            return
        self._legacy_idle.clear()
        try:
            await self._backfill_legacy_one_locked()
        finally:
            self._legacy_idle.set()

    def _legacy_page(self, epoch: int, extra: str, params: list[Any]) -> list[Any]:
        sql = (
            "SELECT t.thread_id, t.agent_id, t.last_active FROM threads t "
            "LEFT JOIN thread_history_projection p ON p.thread_id = t.thread_id "
            "LEFT JOIN search_thread_state s ON s.thread_id = t.thread_id "
            "WHERE COALESCE(p.status, 'pending') NOT IN ('ready', 'queued', 'running') "
            "AND (s.thread_id IS NULL OR s.status NOT IN ('ready', 'failed') OR s.build_epoch != ?)"
            + extra
        )
        query_params: list[Any] = [epoch, *params]
        cursor = self._legacy_scan_after
        if cursor is not None:
            sql += " AND (t.last_active < ? OR (t.last_active = ? AND t.thread_id < ?))"
            query_params.extend([cursor[0], cursor[0], cursor[1]])
        sql += " ORDER BY t.last_active DESC, t.thread_id DESC LIMIT ?"
        query_params.append(_LEGACY_SCAN_LIMIT)
        with self._services.db.connect() as conn:
            return list(conn.execute(sql, query_params).fetchall())

    async def _backfill_legacy_one_locked(self) -> None:
        epoch = self._services.search_outbox_repo.get_build_epoch()
        extra, params = self._eligible_backfill_sql()
        rows = self._legacy_page(epoch, extra, params)
        wrapped = False
        if not rows and self._legacy_scan_after is not None:
            self._legacy_scan_after = None
            wrapped = True
            rows = self._legacy_page(epoch, extra, params)
        if not rows:
            self._legacy_stalled = True
            return
        projector = self._project_legacy
        if projector is None:
            return
        bind_id = self._bind_id
        db = self._services.db
        token = self._lease_token
        progressed = False
        now = time.monotonic()
        last_row = rows[-1]
        for row in rows:
            thread_id = str(row["thread_id"])
            agent_id = str(row["agent_id"])
            retry_at = self._legacy_retry_at.get(thread_id)
            if retry_at is not None and now < retry_at:
                continue
            if self._is_agent_active(agent_id):
                continue
            if not self._lease_alive() or bind_id != self._bind_id or self._services.db is not db:
                return
            try:
                await projector(agent_id, thread_id)
            except LegacyHistoryError as exc:
                logger.info("legacy history unavailable thread=%s: %s", thread_id, exc)
                self._legacy_retry_at[thread_id] = time.monotonic() + _EVENT_BACKOFF_CAP
                continue
            except Exception as exc:
                logger.exception("legacy search backfill failed thread=%s", thread_id)
                if (
                    bind_id == self._bind_id
                    and self._services.db is db
                    and self._thread_exists(thread_id)
                ):
                    self._services.search_outbox_repo.mark_thread_state_failed(
                        thread_id, str(exc)[:500]
                    )
                continue
            if (
                bind_id != self._bind_id
                or self._services.db is not db
                or self._lease_token != token
                or not self._lease_alive()
            ):
                return
            store = self._store
            if store is None:
                return
            status, generation, _wv = self._services.thread_message_repo.get_projection_state(
                thread_id
            )
            if status != "ready":
                self._legacy_retry_at[thread_id] = time.monotonic() + _EVENT_BACKOFF_BASE
                continue
            indexed_max = await _await_write_thread(
                self._rebuild_legacy_thread, store, thread_id, generation, bind_id, db
            )
            if self._lease_alive() and bind_id == self._bind_id and self._services.db is db:
                self._advance_after_rebuild(thread_id, generation, int(indexed_max))
                self._legacy_retry_at.pop(thread_id, None)
                progressed = True
            break
        self._legacy_scan_after = (int(last_row["last_active"]), str(last_row["thread_id"]))
        if len(rows) < _LEGACY_SCAN_LIMIT:
            self._legacy_scan_after = None
        if progressed:
            self._legacy_stalled = False
        elif wrapped or self._legacy_scan_after is None:
            self._legacy_stalled = True

    def _rebuild_legacy_thread(
        self,
        store: SqliteSearchStore | PostgresSearchStore,
        thread_id: str,
        generation: int,
        bind_id: int,
        db: Any,
    ) -> int:
        self._begin_write()
        try:
            return self._rebuild_legacy_thread_locked(store, thread_id, generation, bind_id, db)
        finally:
            self._end_write()

    def _rebuild_legacy_thread_locked(
        self,
        store: SqliteSearchStore | PostgresSearchStore,
        thread_id: str,
        generation: int,
        bind_id: int,
        db: Any,
    ) -> int:
        with self._io_lock:
            if bind_id != self._bind_id or self._services.db is not db or self._store is not store:
                return 0
            if not self._lease_alive():
                raise LeaseLostError("lost search worker lease during legacy rebuild")
            return int(
                store.rebuild_thread(
                    thread_id=thread_id,
                    generation=generation,
                    should_continue=self._lease_alive,
                )
            )


def _harness_can_read_history(harness: Any) -> bool:
    graph = getattr(harness, "graph", None)
    if graph is not None and hasattr(graph, "aget_state"):
        return True
    return callable(getattr(harness, "aget_history", None))


async def _load_legacy_history(harness: Any, thread_id: str) -> list[Any]:
    """Read checkpoint history without treating failures as an empty transcript."""
    graph = getattr(harness, "graph", None)
    graph_error: Exception | None = None
    graph_empty = False
    if graph is not None and hasattr(graph, "aget_state"):
        try:
            state = await graph.aget_state({"configurable": {"thread_id": thread_id}})
            raw = list((state.values or {}).get("messages") or []) if state is not None else []
            if raw:
                return raw
            graph_empty = True
        except Exception as exc:
            graph_error = exc
    aget_history = getattr(harness, "aget_history", None)
    if callable(aget_history):
        try:
            return list(await aget_history(thread_id, limit=100_000))
        except Exception as exc:
            raise LegacyHistoryError(f"aget_history failed for {thread_id}") from exc
    if graph_error is not None:
        raise LegacyHistoryError(f"checkpoint read failed for {thread_id}") from graph_error
    if graph_empty:
        return []
    raise LegacyHistoryError(f"no readable history source for {thread_id}")


def _load_offline_checkpoint_history(
    registry: Any,
    services: SharedServices,
    agent_id: str,
    thread_id: str,
) -> list[Any] | None:
    """Read the latest local/PG checkpoint without booting an idle expert harness."""
    get_row = getattr(registry, "get_row", None)
    get_config = getattr(registry, "get_config", None)
    paths = getattr(services, "paths", None)
    octop_config = getattr(registry, "octop_config", None) or getattr(services, "config", None)
    if not callable(get_row) or not callable(get_config) or paths is None or octop_config is None:
        return None
    row = get_row(agent_id)
    if row is None:
        return None
    cfg = get_config(agent_id)
    if not isinstance(cfg, dict):
        cfg = {}
    if cfg.get("acp") or cfg.get("bridge"):
        return None

    from octop.infra.agents.memory.backend import open_memory_kwargs  # noqa: PLC0415
    from octop.infra.agents.memory.thread_cleanup import workspace_for_agent_row  # noqa: PLC0415
    from octop.infra.agents.workspace.dir import host_system_dir  # noqa: PLC0415
    from octop.infra.history.retire_v2 import _checkpoint_messages  # noqa: PLC0415

    workspace = workspace_for_agent_row(row, paths=paths)
    _, backend, options = open_memory_kwargs(
        agent_id=agent_id,
        cfg=cfg,
        octop_config=octop_config,
        workspace_dir=workspace,
    )
    config: dict[str, Any] = {"configurable": {"thread_id": thread_id, "checkpoint_ns": ""}}
    memory = cfg.get("memory")
    memory_enabled = not isinstance(memory, dict) or memory.get("memory_enabled") is not False

    if backend == "postgres" and memory_enabled and options:
        from langgraph.checkpoint.postgres import PostgresSaver  # noqa: PLC0415
        from psycopg import connect  # noqa: PLC0415
        from psycopg.rows import dict_row  # noqa: PLC0415

        try:
            with connect(
                options["dsn"], autocommit=True, row_factory=dict_row, prepare_threshold=0
            ) as conn:
                conn.execute("SET default_transaction_read_only=on")
                conn.execute("SET search_path TO octop_memory, public")
                messages = _checkpoint_messages(PostgresSaver(conn), config)
                if messages is not None:
                    return messages
        except Exception as exc:
            raise LegacyHistoryError(f"offline pg checkpoint read failed for {thread_id}") from exc

    from octop_memory.storage.backends.sqlite_checkpoint import CompactSqliteSaver  # noqa: PLC0415

    candidates = [host_system_dir(workspace, cfg) / "checkpoints.sqlite"]
    if backend == "sqlite" and memory_enabled and options and options.get("db_path"):
        candidates.insert(0, Path(options["db_path"]).expanduser())
    seen_paths: set[Path] = set()
    for path in candidates:
        resolved = path.resolve()
        if resolved in seen_paths or not path.is_file():
            continue
        seen_paths.add(resolved)
        try:
            with contextlib.closing(
                sqlite3.connect(resolved.as_uri() + "?mode=ro", uri=True)
            ) as conn:
                conn.execute("PRAGMA query_only=ON")
                if not conn.execute(
                    "SELECT 1 FROM sqlite_schema WHERE name='checkpoints'"
                ).fetchone():
                    continue
                saver = CompactSqliteSaver(conn)
                saver.is_setup = True
                messages = _checkpoint_messages(saver, config)
                if messages is not None:
                    return messages
        except Exception as exc:
            raise LegacyHistoryError(
                f"offline sqlite checkpoint read failed for {thread_id}"
            ) from exc
    return None


async def project_legacy_thread(
    registry: Any,
    services: SharedServices,
    agent_id: str,
    thread_id: str,
    *,
    guard: Callable[[], bool] | None = None,
    publish: Callable[..., Any] | None = None,
) -> None:
    """Decode one idle legacy checkpoint through the live harness or read-only store."""
    from octop.infra.history.projection import message_inputs

    status, _generation, write_version = await asyncio.to_thread(
        services.thread_message_repo.get_projection_state,
        thread_id,
    )
    if status in {"ready", "queued", "running"}:
        return
    db = services.db
    existing = await asyncio.to_thread(services.thread_message_repo.head, thread_id)
    reserve = getattr(registry, "try_begin_history_backfill", None)
    release = getattr(registry, "end_history_backfill", None)
    reserved = reserve(agent_id) if callable(reserve) else True
    if reserved is False:
        return
    try:
        raw: list[Any] | None = None
        getter = getattr(registry, "get_agent", None)
        harness: Any | None = None
        live_loaded = False
        if callable(getter):
            try:
                harness = getter(agent_id)
                live_loaded = True
            except Exception:
                harness = None
        if live_loaded:
            if harness is None or not _harness_can_read_history(harness):
                return
            raw = await _load_legacy_history(harness, thread_id)
        else:
            raw = await asyncio.to_thread(
                _load_offline_checkpoint_history, registry, services, agent_id, thread_id
            )
            if raw is None:
                return
        try:
            projected = await asyncio.to_thread(message_inputs, list(raw))
        except Exception as exc:
            raise LegacyHistoryError(f"legacy decode failed for {thread_id}") from exc
        if raw and not projected:
            raise LegacyHistoryError(f"legacy decode produced no messages for {thread_id}")
        if not projected and existing > 0:
            raise LegacyHistoryError(
                f"refusing to replace existing projection with unconfirmed empty history: {thread_id}"
            )
        if services.db is not db:
            return
        if guard is not None and not guard():
            return
        status_now, _gen_now, version_now = await asyncio.to_thread(
            services.thread_message_repo.get_projection_state,
            thread_id,
        )
        if version_now != write_version or status_now in {"ready", "queued", "running"}:
            return
        writer = publish or services.thread_message_repo.replace_all
        await _await_write_thread(
            writer,
            thread_id,
            projected,
            expected_write_version=write_version,
        )
    finally:
        if callable(release):
            release(agent_id)
