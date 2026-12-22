"""Lease-backed search index worker: outbox consume and on-demand backfill."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from octop.infra.db.lease import LEASE_SECONDS, RENEW_SECONDS
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos._base import now_ts, sql_in_placeholders
from octop.infra.db.services import SharedServices
from octop.infra.search.contracts import (
    SEARCH_TOKENIZER_VERSION,
    SearchIndexState,
    SearchScopeFilter,
    SearchStatusSnapshot,
    sidecar_db_path,
)
from octop.infra.search.pg_store import PostgresSearchStore
from octop.infra.search.sqlite_store import (
    SidecarIdentityError,
    SqliteSearchStore,
    inspect_sidecar,
)

logger = logging.getLogger(__name__)

BACKFILL_BATCH_SIZE = 50
BACKFILL_YIELD_SECONDS = 0.045
_IDLE_POLL_SECONDS = 0.2
_ACTIVATION_CACHE_TTL = 1.5

IsAgentActive = Callable[[str], bool]
HistoryJobs = Callable[[], int]
ProjectLegacy = Callable[[str, str], Awaitable[None]]


class LeaseLostError(RuntimeError):
    """The worker no longer holds search_worker_lease."""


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
        self.close_store()
        self._services = services
        self._activation_cache = None
        self._degraded = False
        if self._any_activated():
            self.ensure_store()

    async def start(self) -> None:
        if not self._serve_background:
            if self._any_activated():
                await asyncio.to_thread(self.ensure_store)
            return
        if self._task is not None and not self._task.done():
            return
        self._stop = asyncio.Event()
        if self._any_activated():
            await asyncio.to_thread(self.ensure_store)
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
        token = self._lease_token
        self._lease_token = None
        if token is not None:
            await asyncio.to_thread(self._services.search_outbox_repo.release_lease, token)
        await asyncio.to_thread(self.close_store)

    def close_store(self) -> None:
        store = self._store
        self._store = None
        if store is not None:
            store.close()

    def _any_activated(self) -> bool:
        now = time.monotonic()
        version = self._services.search_outbox_repo.get_activation_version()
        cached = self._activation_cache
        if cached is not None and cached[1] == version and now - cached[0] < _ACTIVATION_CACHE_TTL:
            return cached[2]
        activated = self._services.search_outbox_repo.is_any_user_activated()
        self._activation_cache = (now, version, activated)
        return activated

    def ensure_store(self) -> SqliteSearchStore | PostgresSearchStore | None:
        if not self._any_activated():
            return None
        if self._store is not None:
            return self._store
        db = self._services.db
        try:
            if db.dialect == "postgresql":
                self._store = PostgresSearchStore(
                    db=db,
                    thread_repo=self._services.thread_repo,
                    message_repo=self._services.thread_message_repo,
                )
                self._degraded = False
                return self._store
            if not isinstance(db, SqlitePool):
                raise TypeError("sqlite search store requires SqlitePool")
            sidecar = sidecar_db_path(db.path)
            repo = self._services.search_outbox_repo
            if sidecar.exists():
                try:
                    state = inspect_sidecar(sidecar)
                except SidecarIdentityError:
                    logger.exception(
                        "search sidecar is not owned by this app; leaving it untouched"
                    )
                    self._degraded = True
                    return None
                primary_id = repo.get_or_init_primary_db_id()
                epoch = repo.get_build_epoch()
                mismatch = (
                    state is None
                    or state.get("primary_db_id") != primary_id
                    or state.get("tokenizer_version") != SEARCH_TOKENIZER_VERSION
                    or int(state.get("build_epoch") or "0") != epoch
                )
                if mismatch:
                    sidecar.unlink(missing_ok=True)
                    wal = sidecar.with_name(sidecar.name + "-wal")
                    shm = sidecar.with_name(sidecar.name + "-shm")
                    wal.unlink(missing_ok=True)
                    shm.unlink(missing_ok=True)
                    repo.bump_build_epoch()
            elif self._has_thread_state():
                repo.bump_build_epoch()
            store = SqliteSearchStore(
                primary=db,
                search_repo=repo,
                thread_repo=self._services.thread_repo,
                message_repo=self._services.thread_message_repo,
            )
            self._store = store
            self._degraded = store.fts_mode == "disabled"
            return store
        except SidecarIdentityError:
            logger.exception("search sidecar identity check failed")
            self._degraded = True
            return None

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
            repo.reset_failed_threads()
        self.ensure_store()
        self._seed_scope_threads(scope)
        return self.status(scope=scope)

    def status(self, *, scope: SearchScopeFilter) -> SearchStatusSnapshot:
        activated = (
            scope.effective_user_id in self._services.search_outbox_repo.list_activated_user_ids()
        )
        if not activated:
            activated = self._services.search_outbox_repo.is_any_user_activated() and (
                scope.actor_user_id in self._services.search_outbox_repo.list_activated_user_ids()
            )
        epoch = self._services.search_outbox_repo.get_build_epoch()
        counts = self._scope_counts(scope, epoch)
        store = self._store
        degraded = self._degraded or (
            isinstance(store, SqliteSearchStore) and store.fts_mode == "disabled"
        )
        state: SearchIndexState
        if degraded:
            state = "degraded"
        elif not activated:
            state = "idle"
        elif counts["failed"]:
            state = "partial_failed"
        elif counts["pending_ready"] or counts["pending_legacy"] or counts["indexing"]:
            state = "backfilling"
        elif counts["total"] == 0 or counts["ready"] >= counts["total"]:
            state = "complete" if activated else "idle"
        else:
            state = "backfilling"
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
                running=self._running,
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
            running=self._running,
        )

    def _visible_sql(self, scope: SearchScopeFilter) -> tuple[str, list[Any]]:
        clauses = ["(t.user_id = ? OR t.contributed = 1)"]
        params: list[Any] = [scope.effective_user_id]
        if scope.visible_agent_ids is not None:
            if not scope.visible_agent_ids:
                return " AND 0", []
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
            "s.status AS index_status, s.build_epoch AS index_epoch "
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
            projection = str(row["projection_status"])
            if index_status == "failed" and index_epoch == epoch:
                failed += 1
            elif index_status == "ready" and index_epoch == epoch:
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
        sql = "SELECT t.thread_id FROM threads t WHERE 1=1" + extra
        with self._services.db.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        repo = self._services.search_outbox_repo
        for row in rows:
            thread_id = str(row["thread_id"])
            state = repo.get_thread_state(thread_id)
            if state is None or state.build_epoch != epoch:
                repo.upsert_thread_state(thread_id, build_epoch=epoch, status="pending")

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
        return True

    def _lease_alive(self) -> bool:
        token = self._lease_token
        if token is None:
            return False
        return self._services.search_outbox_repo.renew_lease(token, seconds=LEASE_SECONDS)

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
        if not self._any_activated():
            return
        store = await asyncio.to_thread(self.ensure_store)
        if store is None:
            return
        held = await asyncio.to_thread(self._hold_lease)
        if not held:
            return
        await self._ensure_renew()
        consumed = await asyncio.to_thread(self._consume_outbox)
        if consumed:
            return
        indexed = await asyncio.to_thread(self._backfill_ready_batch)
        if indexed:
            await asyncio.sleep(BACKFILL_YIELD_SECONDS)
            return
        await self._backfill_legacy_one()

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
        store = self._store
        if store is None:
            return False
        events = self._services.search_outbox_repo.fetch_outbox_batch(limit=BACKFILL_BATCH_SIZE)
        if not events:
            return False
        acked: list[int] = []
        for event in events:
            if not self._lease_alive():
                raise LeaseLostError("lost search worker lease during outbox consume")
            try:
                self._apply_event(store, event)
            except LeaseLostError:
                raise
            except Exception:
                logger.exception("search outbox event failed id=%s op=%s", event.id, event.op)
                if event.thread_id:
                    self._services.search_outbox_repo.mark_thread_state_failed(
                        event.thread_id, f"{event.op} failed"
                    )
                continue
            if not self._lease_alive():
                raise LeaseLostError("lost search worker lease before outbox ack")
            acked.append(event.id)
        if acked:
            if not self._lease_alive():
                raise LeaseLostError("lost search worker lease before outbox ack")
            self._services.search_outbox_repo.ack_outbox_ids(acked)
        return True

    def _apply_event(self, store: SqliteSearchStore | PostgresSearchStore, event: Any) -> None:
        op = event.op
        if op == "upsert_title":
            if not event.thread_id:
                return
            thread = self._services.thread_repo.get(event.thread_id)
            if thread is None:
                store.delete_thread(event.thread_id)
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
            _status, generation, _wv = self._services.thread_message_repo.get_projection_state(
                event.thread_id
            )
            if event.generation and event.generation != generation:
                return
            store.upsert_messages(
                thread_id=event.thread_id,
                generation=generation,
                seq_start=event.seq_start,
                seq_end=event.seq_end,
            )
            self._mark_messages_indexed(event.thread_id, generation, event.seq_end)
            return
        if op == "rebuild_thread":
            if not event.thread_id:
                return
            _status, generation, _wv = self._services.thread_message_repo.get_projection_state(
                event.thread_id
            )
            if event.generation and event.generation != generation:
                return
            store.rebuild_thread(thread_id=event.thread_id, generation=generation)
            self._mark_thread_ready(event.thread_id, generation)
            return
        if op == "sync_thread_meta":
            if event.thread_id:
                store.sync_thread_meta(thread_id=event.thread_id)
            return
        if op == "delete_thread":
            if event.thread_id:
                store.delete_thread(event.thread_id)
            return
        if op == "delete_agent":
            if event.agent_id:
                store.delete_agent(event.agent_id)
            return
        if op == "delete_user":
            if event.user_id is not None:
                store.delete_user(event.user_id)
            return

    def _mark_title_synced(self, thread_id: str, generation: int) -> None:
        repo = self._services.search_outbox_repo
        state = repo.get_thread_state(thread_id)
        status = "ready" if state is not None and state.status == "ready" else "pending"
        indexed_generation = state.indexed_generation if state is not None else 0
        indexed_max_seq = state.indexed_max_seq if state is not None else 0
        if indexed_generation == generation and indexed_max_seq > 0:
            status = "ready"
        repo.upsert_thread_state(
            thread_id,
            indexed_generation=indexed_generation,
            indexed_max_seq=indexed_max_seq,
            title_synced_at=now_ts(),
            status=status if status == "ready" else (state.status if state else "pending"),
        )

    def _mark_messages_indexed(self, thread_id: str, generation: int, seq_end: int) -> None:
        repo = self._services.search_outbox_repo
        state = repo.get_thread_state(thread_id)
        max_seq = max(seq_end, state.indexed_max_seq if state is not None else 0)
        repo.upsert_thread_state(
            thread_id,
            indexed_generation=generation,
            indexed_max_seq=max_seq,
            title_synced_at=state.title_synced_at if state is not None else now_ts(),
            status="ready",
        )

    def _mark_thread_ready(self, thread_id: str, generation: int) -> None:
        max_seq = 0
        with self._services.db.connect() as conn:
            row = conn.execute(
                "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM thread_messages WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
            max_seq = int(row["max_seq"]) if row is not None else 0
        self._services.search_outbox_repo.upsert_thread_state(
            thread_id,
            indexed_generation=generation,
            indexed_max_seq=max_seq,
            title_synced_at=now_ts(),
            status="ready",
        )

    def _eligible_backfill_sql(self) -> tuple[str, list[Any]]:
        activated = sorted(self._services.search_outbox_repo.list_activated_user_ids())
        if not activated:
            return " AND 0", []
        placeholders = sql_in_placeholders(len(activated))
        sql = (
            " AND (t.user_id IN (" + placeholders + ") OR t.contributed = 1 "
            "OR s.thread_id IS NOT NULL)"
        )
        return sql, list(activated)

    def _backfill_ready_batch(self) -> bool:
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
            "AND (s.thread_id IS NULL OR s.status != 'ready' OR s.build_epoch != ? "
            "OR s.indexed_generation != COALESCE(p.generation, 1))"
            + extra
            + " ORDER BY t.last_active DESC, t.thread_id DESC LIMIT ?"
        )
        with self._services.db.connect() as conn:
            rows = conn.execute(sql, [epoch, *params, BACKFILL_BATCH_SIZE]).fetchall()
        if not rows:
            return False
        for row in rows:
            if not self._lease_alive():
                raise LeaseLostError("lost search worker lease during ready backfill")
            thread_id = str(row["thread_id"])
            generation = int(row["generation"])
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
                store.rebuild_thread(thread_id=thread_id, generation=generation)
                if not self._lease_alive():
                    raise LeaseLostError("lost search worker lease after ready backfill write")
                self._mark_thread_ready(thread_id, generation)
            except LeaseLostError:
                raise
            except Exception as exc:
                logger.exception("ready backfill failed thread=%s", thread_id)
                self._services.search_outbox_repo.mark_thread_state_failed(
                    thread_id, str(exc)[:500]
                )
        return True

    async def _backfill_legacy_one(self) -> None:
        if self._history_backfill_jobs() > 0:
            return
        epoch = self._services.search_outbox_repo.get_build_epoch()
        extra, params = self._eligible_backfill_sql()
        sql = (
            "SELECT t.thread_id, t.agent_id FROM threads t "
            "LEFT JOIN thread_history_projection p ON p.thread_id = t.thread_id "
            "LEFT JOIN search_thread_state s ON s.thread_id = t.thread_id "
            "WHERE COALESCE(p.status, 'pending') != 'ready' "
            "AND (s.thread_id IS NULL OR s.status NOT IN ('ready', 'failed') OR s.build_epoch != ?)"
            + extra
            + " ORDER BY t.last_active DESC, t.thread_id DESC LIMIT 1"
        )
        with self._services.db.connect() as conn:
            row = conn.execute(sql, [epoch, *params]).fetchone()
        if row is None:
            return
        thread_id = str(row["thread_id"])
        agent_id = str(row["agent_id"])
        if self._is_agent_active(agent_id):
            return
        projector = self._project_legacy
        if projector is None:
            return
        if not self._lease_alive():
            return
        try:
            await projector(agent_id, thread_id)
        except Exception as exc:
            logger.exception("legacy search backfill failed thread=%s", thread_id)
            self._services.search_outbox_repo.mark_thread_state_failed(thread_id, str(exc)[:500])
            return
        store = self._store
        if store is None or not self._lease_alive():
            return
        status, generation, _wv = self._services.thread_message_repo.get_projection_state(thread_id)
        if status != "ready":
            return
        await asyncio.to_thread(store.rebuild_thread, thread_id=thread_id, generation=generation)
        if self._lease_alive():
            self._mark_thread_ready(thread_id, generation)


async def project_legacy_thread(
    registry: Any, services: SharedServices, agent_id: str, thread_id: str
) -> None:
    """Decode one idle legacy checkpoint through the live harness, if loaded."""
    from octop.infra.agents.threads.fork import load_checkpoint_messages
    from octop.infra.history.projection import message_inputs

    reserve = getattr(registry, "try_begin_history_backfill", None)
    release = getattr(registry, "end_history_backfill", None)
    reserved = reserve(agent_id) if callable(reserve) else True
    if reserved is False:
        return
    try:
        getter = getattr(registry, "get_agent", None)
        if not callable(getter):
            return
        try:
            harness = getter(agent_id)
        except Exception:
            return
        raw = await load_checkpoint_messages(harness, thread_id)
        projected = await asyncio.to_thread(message_inputs, list(raw))
        await asyncio.to_thread(services.thread_message_repo.replace_all, thread_id, projected)
    finally:
        if callable(release):
            release(agent_id)
