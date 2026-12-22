"""Global search query service: scope, batched recheck, files, and anchors."""

from __future__ import annotations

import hashlib
import json
import time
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Protocol

from octop.infra.db.services import SharedServices
from octop.infra.search.around import history_around as load_history_around
from octop.infra.search.contracts import (
    SEARCH_ALL_CONVERSATIONS_LIMIT,
    SEARCH_ALL_EXPERTS_LIMIT,
    SEARCH_ALL_FILES_LIMIT,
    SEARCH_CANDIDATE_BATCH_SIZE,
    SEARCH_DEFAULT_CONVERSATION_LIMIT,
    AroundDirection,
    ConversationGroupItem,
    ConversationHitItem,
    ConversationsPage,
    ExpertHitItem,
    FilesPage,
    HistoryAroundResponse,
    SearchHighlightSpan,
    SearchResponse,
    SearchScope,
    SearchScopeFilter,
    SearchStatusSnapshot,
)
from octop.infra.search.cursors import cursor_matches, decode_cursor, encode_cursor
from octop.infra.search.files import file_tier, page_visible_files, parse_file_after
from octop.infra.search.query_plan import (
    QueryPlan,
    is_contiguous_phrase,
    nfkc_fold,
    prepare_query,
    verify_segments,
)
from octop.infra.search.scope import agent_ids_for_store, resolve_search_scope, thread_in_scope
from octop.infra.search.snapshot import (
    list_visible_threads_for_titles,
    message_map_from_snapshot,
    projection_from_snapshot,
    projections_from_snapshot,
    read_snapshot,
    searchable_message_payload,
    thread_from_snapshot,
    thread_messages_from_snapshot,
    threads_from_snapshot,
)
from octop.infra.search.text_api import SearchTextApi, load_search_text_api

_DEFAULT_TIME_BUDGET_S = 0.75
_TIERS = ("title", "phrase", "multi")
_SNIPPET_RADIUS = 40
_FILE_TIER_RANK = {"filename": 0, "extension": 1, "filename_substr": 2, "path_substr": 3}
_ALL_POOL = ThreadPoolExecutor(max_workers=3, thread_name_prefix="octop-search-all")


class _CursorInvalid(Exception):
    """Raised when a continuation cursor cannot be trusted."""


class SearchIndexWorkerLike(Protocol):
    store: Any

    def warmup(
        self, *, scope: SearchScopeFilter, retry_failed: bool = False
    ) -> SearchStatusSnapshot: ...

    def status(self, *, scope: SearchScopeFilter) -> SearchStatusSnapshot: ...


class GlobalSearchService:
    """HTTP-facing search. Store/worker live in PR 2; this module only queries."""

    def __init__(
        self,
        *,
        services: SharedServices,
        worker: SearchIndexWorkerLike,
        text_api: SearchTextApi | None = None,
        time_budget_s: float = _DEFAULT_TIME_BUDGET_S,
    ) -> None:
        self._services = services
        self._worker = worker
        self._text_api = text_api
        self._time_budget_s = time_budget_s

    def _text(self) -> SearchTextApi:
        if self._text_api is not None:
            return self._text_api
        return load_search_text_api()

    def _scope(
        self,
        *,
        actor_user_id: int,
        as_user: int | None,
        agent_id: str | None,
        thread_id: str | None = None,
    ) -> SearchScopeFilter:
        return resolve_search_scope(
            self._services,
            actor_user_id=actor_user_id,
            as_user=as_user,
            agent_id=agent_id,
            thread_id=thread_id,
        )

    def warmup(
        self,
        *,
        actor_user_id: int,
        retry_failed: bool = False,
        agent_id: str | None = None,
        as_user: int | None = None,
    ) -> SearchStatusSnapshot:
        scope = self._scope(actor_user_id=actor_user_id, as_user=as_user, agent_id=agent_id)
        return self._worker.warmup(scope=scope, retry_failed=retry_failed)

    def status(
        self,
        *,
        actor_user_id: int,
        agent_id: str | None = None,
        as_user: int | None = None,
    ) -> SearchStatusSnapshot:
        scope = self._scope(actor_user_id=actor_user_id, as_user=as_user, agent_id=agent_id)
        return self._worker.status(scope=scope)

    def search(
        self,
        *,
        actor_user_id: int,
        query: str,
        scope: SearchScope = "all",
        agent_id: str | None = None,
        thread_id: str | None = None,
        as_user: int | None = None,
        cursor: str | None = None,
        limit: int = SEARCH_DEFAULT_CONVERSATION_LIMIT,
    ) -> SearchResponse:
        resolved = self._scope(
            actor_user_id=actor_user_id,
            as_user=as_user,
            agent_id=agent_id,
            thread_id=thread_id,
        )
        snapshot = self._safe_status(resolved)
        plan = prepare_query(query, self._text())
        page_limit = max(1, min(int(limit), 100))
        if not plan.normalized:
            return self._empty_response(snapshot, plan)

        if scope == "experts":
            experts = self._search_experts(resolved, plan, limit=page_limit)
            return SearchResponse(
                items=tuple(experts),
                next_cursor=None,
                scan_pending=False,
                index_state=snapshot.state,
                build_epoch=snapshot.build_epoch,
                truncated=False,
                single_char_title_only=plan.single_char_title_only,
                cursor_stale=False,
                experts=tuple(experts),
            )
        if scope == "files":
            files_page = self._search_files(
                resolved, plan, snapshot, cursor=cursor, limit=page_limit
            )
            return SearchResponse(
                items=files_page.items,
                next_cursor=files_page.next_cursor,
                scan_pending=files_page.scan_pending,
                index_state=snapshot.state,
                build_epoch=snapshot.build_epoch,
                truncated=files_page.truncated,
                single_char_title_only=plan.single_char_title_only,
                cursor_stale=files_page.cursor_stale,
                files=files_page,
            )
        if scope == "conversations":
            conv = self._search_conversations(
                resolved, plan, snapshot, cursor=cursor, limit=page_limit
            )
            expand_hits, page = conv
            if resolved.thread_id:
                return SearchResponse(
                    items=tuple(expand_hits),
                    next_cursor=page.next_cursor,
                    scan_pending=page.scan_pending,
                    index_state=snapshot.state,
                    build_epoch=snapshot.build_epoch,
                    truncated=page.truncated,
                    single_char_title_only=page.single_char_title_only,
                    cursor_stale=page.cursor_stale,
                )
            return SearchResponse(
                items=page.items,
                next_cursor=page.next_cursor,
                scan_pending=page.scan_pending,
                index_state=snapshot.state,
                build_epoch=snapshot.build_epoch,
                truncated=page.truncated,
                single_char_title_only=page.single_char_title_only,
                cursor_stale=page.cursor_stale,
                conversations=page,
            )

        files_cursor = None
        conv_cursor = None
        if cursor:
            payload = decode_cursor(cursor)
            kind = payload.get("k") if isinstance(payload, dict) else None
            if kind == "files":
                files_cursor = cursor
            elif kind == "conversations":
                conv_cursor = cursor
            else:
                return SearchResponse(
                    items=(),
                    next_cursor=None,
                    scan_pending=False,
                    index_state=snapshot.state,
                    build_epoch=snapshot.build_epoch,
                    truncated=False,
                    single_char_title_only=plan.single_char_title_only,
                    cursor_stale=True,
                    conversations=ConversationsPage(
                        items=(),
                        next_cursor=None,
                        scan_pending=False,
                        single_char_title_only=plan.single_char_title_only,
                        cursor_stale=True,
                    ),
                    files=FilesPage(items=(), next_cursor=None, cursor_stale=True),
                    experts=(),
                )
        experts_fut = _ALL_POOL.submit(
            self._search_experts, resolved, plan, limit=SEARCH_ALL_EXPERTS_LIMIT
        )
        files_fut = _ALL_POOL.submit(
            self._search_files,
            resolved,
            plan,
            snapshot,
            cursor=files_cursor,
            limit=SEARCH_ALL_FILES_LIMIT,
        )
        conv_fut = _ALL_POOL.submit(
            self._search_conversations,
            resolved,
            plan,
            snapshot,
            cursor=conv_cursor,
            limit=SEARCH_ALL_CONVERSATIONS_LIMIT,
        )
        experts = experts_fut.result()
        files_page = files_fut.result()
        conv_page = conv_fut.result()[1]
        return SearchResponse(
            items=(),
            next_cursor=conv_page.next_cursor,
            scan_pending=conv_page.scan_pending or files_page.scan_pending,
            index_state=snapshot.state,
            build_epoch=snapshot.build_epoch,
            truncated=False,
            single_char_title_only=plan.single_char_title_only,
            cursor_stale=conv_page.cursor_stale or files_page.cursor_stale,
            conversations=conv_page,
            files=files_page,
            experts=tuple(experts),
        )

    def history_around(
        self,
        *,
        actor_user_id: int,
        agent_id: str,
        thread_id: str,
        anchor: str | None = None,
        direction: AroundDirection = "around",
        cursor: str | None = None,
        before: int = 10,
        after: int = 10,
        as_user: int | None = None,
    ) -> HistoryAroundResponse:
        scope = self._scope(
            actor_user_id=actor_user_id,
            as_user=as_user,
            agent_id=agent_id,
            thread_id=thread_id,
        )
        return load_history_around(
            self._services,
            scope=scope,
            agent_id=agent_id,
            thread_id=thread_id,
            anchor=anchor,
            direction=direction,
            cursor=cursor,
            before=before,
            after=after,
        )

    def _safe_status(self, scope: SearchScopeFilter) -> SearchStatusSnapshot:
        return self._worker.status(scope=scope)

    def _empty_response(self, snapshot: SearchStatusSnapshot, plan: QueryPlan) -> SearchResponse:
        empty_conv = ConversationsPage(
            items=(),
            next_cursor=None,
            scan_pending=False,
            single_char_title_only=plan.single_char_title_only,
        )
        empty_files = FilesPage(items=(), next_cursor=None)
        return SearchResponse(
            items=(),
            next_cursor=None,
            scan_pending=False,
            index_state=snapshot.state,
            build_epoch=snapshot.build_epoch,
            truncated=False,
            single_char_title_only=plan.single_char_title_only,
            cursor_stale=False,
            conversations=empty_conv,
            files=empty_files,
            experts=(),
        )

    def _search_experts(
        self, scope: SearchScopeFilter, plan: QueryPlan, *, limit: int
    ) -> list[ExpertHitItem]:
        visible = scope.visible_agent_ids or frozenset()
        hits: list[ExpertHitItem] = []
        for agent_id in sorted(visible):
            row = self._services.repos.agent_repo.get(agent_id)
            if row is None:
                continue
            name = row.name or ""
            desc = row.description or ""
            name_norm = nfkc_fold(name)
            desc_norm = nfkc_fold(desc)
            target = name_norm if all(seg in name_norm for seg in plan.segments) else desc_norm
            display = name if target is name_norm else desc
            if not all(seg in name_norm or seg in desc_norm for seg in plan.segments):
                continue
            if not any(seg in target for seg in plan.segments):
                target = name_norm if any(seg in name_norm for seg in plan.segments) else desc_norm
                display = name if target is name_norm else desc
            highlights = _highlights_on_display(display, plan, self._text())
            hits.append(
                ExpertHitItem(
                    agent_id=row.agent_id,
                    name=name,
                    description=row.description,
                    highlights=highlights,
                )
            )
            if len(hits) >= limit:
                break
        return hits

    def _search_files(
        self,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        snapshot: SearchStatusSnapshot,
        *,
        cursor: str | None,
        limit: int,
    ) -> FilesPage:
        stale = False
        after = None
        if cursor:
            payload = decode_cursor(cursor)
            expected = _cursor_bind(scope, plan, snapshot, kind="files")
            if payload is None or not cursor_matches(payload, expected):
                stale = True
            else:
                raw_pos = payload.get("pos")
                if raw_pos is None:
                    after = None
                elif isinstance(raw_pos, dict):
                    if parse_file_after(raw_pos) is None:
                        stale = True
                    else:
                        after = raw_pos
                else:
                    stale = True
        if stale:
            return FilesPage(items=(), next_cursor=None, cursor_stale=True)
        page, nxt, more = page_visible_files(
            self._services,
            scope=scope,
            plan=plan,
            limit=limit,
            after=after,
            text_api=self._text(),
        )
        next_cursor = None
        if more and nxt is not None:
            tier = file_tier(nxt.relative_path, plan) or "path_substr"
            rank = _FILE_TIER_RANK[tier]
            next_cursor = encode_cursor(
                {
                    **_cursor_bind(scope, plan, snapshot, kind="files"),
                    "pos": {
                        "tier": rank,
                        "last_active": nxt.last_active,
                        "thread_id": nxt.thread_id,
                        "producer": nxt.producer_agent_id,
                        "path": nxt.relative_path,
                    },
                }
            )
        return FilesPage(items=tuple(page), next_cursor=next_cursor)

    def _title_index_ready(self, snapshot: SearchStatusSnapshot, plan: QueryPlan) -> bool:
        store = getattr(self._worker, "store", None)
        return (
            store is not None
            and snapshot.activated
            and snapshot.state == "complete"
            and not plan.single_char_title_only
        )

    def _body_index_ready(self, snapshot: SearchStatusSnapshot) -> bool:
        store = getattr(self._worker, "store", None)
        return store is not None and snapshot.activated and snapshot.state != "degraded"

    def _search_conversations(
        self,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        snapshot: SearchStatusSnapshot,
        *,
        cursor: str | None,
        limit: int,
    ) -> tuple[list[ConversationHitItem], ConversationsPage]:
        expand = scope.thread_id is not None
        bind = _cursor_bind(scope, plan, snapshot, kind="conversations")
        title_src = "index" if self._title_index_ready(snapshot, plan) else "fallback"
        bind = {**bind, "title_src": title_src}
        tier = "title"
        store_cursor: str | None = None
        skip_thread: str | None = None
        open_locator: dict[str, Any] | None = None
        counting = False
        count_cursor: str | None = None
        count_progress = 0
        if cursor:
            payload = decode_cursor(cursor)
            if (
                payload is None
                or not cursor_matches(payload, bind)
                or not _valid_conv_cursor(payload)
            ):
                empty = ConversationsPage(
                    items=(),
                    next_cursor=None,
                    scan_pending=False,
                    single_char_title_only=plan.single_char_title_only,
                    cursor_stale=True,
                )
                return [], empty
            tier = str(payload.get("tier") or "title")
            raw_store = payload.get("store_cursor")
            store_cursor = raw_store if isinstance(raw_store, str) else None
            raw_skip = payload.get("skip_thread")
            skip_thread = raw_skip if isinstance(raw_skip, str) else None
            raw_open = payload.get("open")
            open_locator = raw_open if isinstance(raw_open, dict) else None
            counting = bool(payload.get("counting"))
            raw_count_cursor = payload.get("count_cursor")
            count_cursor = raw_count_cursor if isinstance(raw_count_cursor, str) else None
            raw_progress = payload.get("count_progress")
            parsed_progress = _as_int(raw_progress) if raw_progress is not None else 0
            count_progress = parsed_progress if parsed_progress is not None else 0

        deadline = time.monotonic() + self._time_budget_s
        groups: list[ConversationGroupItem] = []
        expand_hits: list[ConversationHitItem] = []
        scan_pending = False
        start_index = _TIERS.index(tier) if tier in _TIERS else 0
        current_tier = _TIERS[start_index]
        page_full = False
        open_best: ConversationHitItem | None = None
        open_thread: str | None = None
        phrase_cache: dict[str, bool] = {}
        title_cache: dict[str, bool] = {}

        if open_locator is not None:
            restored = self._recheck_locator(
                open_locator, scope=scope, plan=plan, expand=expand, title_cache=title_cache
            )
            if restored is not None:
                open_best = restored
                open_thread = restored.thread_id

        scan_cursor = store_cursor
        page_cursor = store_cursor
        made_progress = False

        def emit_open() -> None:
            nonlocal open_thread, open_best, page_full, skip_thread, page_cursor
            nonlocal counting, count_cursor, count_progress, scan_pending
            if expand or open_best is None or open_thread is None:
                open_thread = None
                open_best = None
                counting = False
                count_cursor = None
                count_progress = 0
                return
            counted, done, next_count_cursor, next_progress = self._thread_hit_count(
                scope,
                plan,
                open_thread,
                snapshot,
                deadline=deadline,
                resume_cursor=count_cursor,
                resume_count=count_progress,
            )
            count_cursor = next_count_cursor
            count_progress = next_progress
            if not done:
                counting = True
                scan_pending = True
                return
            groups.append(
                ConversationGroupItem(
                    thread_id=open_best.thread_id,
                    agent_id=open_best.agent_id,
                    title=open_best.title,
                    last_active=open_best.last_active,
                    hit_count=counted,
                    best_hit=open_best,
                )
            )
            skip_thread = open_thread
            page_cursor = scan_cursor
            open_thread = None
            open_best = None
            counting = False
            count_cursor = None
            count_progress = 0
            if len(groups) >= limit:
                page_full = True

        try:
            if counting and open_best is not None and not expand:
                emit_open()
            for current_tier in _TIERS[start_index:]:
                if scan_pending:
                    break
                if plan.single_char_title_only and current_tier != "title":
                    break
                if current_tier != tier:
                    scan_cursor = None
                    page_cursor = None
                    skip_thread = None
                    if open_best is not None and not expand:
                        emit_open()
                        if page_full or scan_pending:
                            break
                    open_thread = None
                    open_best = None
                exhausted_tier = False
                while not exhausted_tier and not page_full and not scan_pending:
                    if time.monotonic() >= deadline and made_progress:
                        scan_pending = True
                        break
                    if expand and len(expand_hits) >= limit:
                        page_full = True
                        break
                    batch, exhausted = self._next_candidate_batch(
                        scope=scope,
                        plan=plan,
                        snapshot=snapshot,
                        tier=current_tier,
                        store_cursor=scan_cursor,
                    )
                    if not batch:
                        exhausted_tier = True
                        break
                    hits = self._recheck_batch(
                        batch,
                        scope=scope,
                        plan=plan,
                        tier=current_tier,
                        expand=expand,
                        title_cache=title_cache,
                        phrase_cache=phrase_cache,
                        snapshot=snapshot,
                    )
                    for cand, hit in zip(batch, hits, strict=True):
                        held_cursor = scan_cursor
                        cand_cursor = str(cand.get("cursor") or "")
                        if cand_cursor:
                            scan_cursor = cand_cursor
                            made_progress = True
                        thread_id = str(cand.get("thread_id") or "")
                        if skip_thread and thread_id == skip_thread:
                            page_cursor = scan_cursor
                            continue
                        if skip_thread and thread_id != skip_thread:
                            skip_thread = None
                        if hit is None:
                            if open_thread is None:
                                page_cursor = scan_cursor
                            elif thread_id != open_thread:
                                emit_open()
                                if scan_pending:
                                    scan_cursor = held_cursor
                                    break
                                if page_full:
                                    break
                                page_cursor = scan_cursor
                            continue
                        if expand:
                            page_cursor = scan_cursor
                            expand_hits.append(hit)
                            if len(expand_hits) >= limit:
                                page_full = True
                                break
                            continue
                        if current_tier == "multi" and self._thread_has_phrase(
                            hit.thread_id,
                            scope=scope,
                            plan=plan,
                            cache=phrase_cache,
                            snapshot=snapshot,
                        ):
                            if open_thread is None:
                                page_cursor = scan_cursor
                            elif hit.thread_id != open_thread:
                                emit_open()
                                if scan_pending:
                                    scan_cursor = held_cursor
                                    break
                                if page_full:
                                    break
                                page_cursor = scan_cursor
                            continue
                        if open_thread is None:
                            open_thread = hit.thread_id
                            open_best = hit
                        elif hit.thread_id == open_thread:
                            if open_best is None or _hit_better(hit, open_best):
                                open_best = hit
                        else:
                            emit_open()
                            if scan_pending:
                                scan_cursor = held_cursor
                                break
                            if page_full:
                                open_thread = hit.thread_id
                                open_best = hit
                                break
                            open_thread = hit.thread_id
                            open_best = hit
                    if page_full or scan_pending:
                        break
                    if exhausted:
                        exhausted_tier = True
                        break
                    if not scan_cursor:
                        exhausted_tier = True
                        break
                if scan_pending:
                    break
                if not expand and not page_full:
                    emit_open()
                if page_full or scan_pending:
                    break
                scan_cursor = None
                page_cursor = None
                skip_thread = None
        except _CursorInvalid:
            empty = ConversationsPage(
                items=(),
                next_cursor=None,
                scan_pending=False,
                single_char_title_only=plan.single_char_title_only,
                cursor_stale=True,
            )
            return [], empty

        if scan_pending:
            page_cursor = scan_cursor
        if not expand and open_best is not None and not page_full and not scan_pending:
            emit_open()

        next_cursor = None
        unfinished = scan_pending or page_full or open_best is not None
        if unfinished:
            open_payload = None
            if open_best is not None:
                open_payload = _locator_from_hit(open_best, current_tier)
            next_cursor = encode_cursor(
                {
                    **bind,
                    "tier": current_tier,
                    "store_cursor": page_cursor if not scan_pending else scan_cursor,
                    "skip_thread": skip_thread,
                    "open": open_payload,
                    "counting": counting,
                    "count_cursor": count_cursor,
                    "count_progress": count_progress if counting else 0,
                }
            )

        page = ConversationsPage(
            items=tuple(groups),
            next_cursor=next_cursor,
            scan_pending=scan_pending,
            single_char_title_only=plan.single_char_title_only,
        )
        return expand_hits, page

    def _next_candidate_batch(
        self,
        *,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        snapshot: SearchStatusSnapshot,
        tier: str,
        store_cursor: str | None,
    ) -> tuple[list[Mapping[str, Any]], bool]:
        if tier == "title" and not self._title_index_ready(snapshot, plan):
            return self._title_fallback_batch(scope, store_cursor)
        store = getattr(self._worker, "store", None)
        if store is None:
            return [], True
        if tier != "title" and not self._body_index_ready(snapshot):
            return [], True
        kind = "title" if tier == "title" else "message"
        try:
            rows = list(
                store.search_candidates(
                    tokens=list(plan.tokens),
                    agent_ids=agent_ids_for_store(scope),
                    thread_id=scope.thread_id,
                    limit=SEARCH_CANDIDATE_BATCH_SIZE,
                    cursor=store_cursor,
                    effective_user_id=scope.effective_user_id,
                    kind=kind,
                )
            )
        except (TypeError, ValueError, KeyError, json.JSONDecodeError) as exc:
            raise _CursorInvalid from exc
        exhausted = len(rows) < SEARCH_CANDIDATE_BATCH_SIZE
        return rows, exhausted

    def _title_fallback_batch(
        self,
        scope: SearchScopeFilter,
        store_cursor: str | None,
    ) -> tuple[list[Mapping[str, Any]], bool]:
        after = None
        if store_cursor:
            payload = decode_cursor(store_cursor)
            if payload is None or "last_active" not in payload or "thread_id" not in payload:
                raise _CursorInvalid
            try:
                after = (int(payload["last_active"]), str(payload["thread_id"]))
            except (TypeError, ValueError) as exc:
                raise _CursorInvalid from exc
        agent_ids = None if scope.visible_agent_ids is None else sorted(scope.visible_agent_ids)
        with read_snapshot(self._services.repos.db) as conn:
            threads = list_visible_threads_for_titles(
                conn,
                effective_user_id=scope.effective_user_id,
                agent_ids=agent_ids,
                thread_id=scope.thread_id,
                after=after,
                limit=SEARCH_CANDIDATE_BATCH_SIZE,
            )
        rows: list[Mapping[str, Any]] = []
        for index, thread in enumerate(threads, start=1):
            cursor = encode_cursor(
                {"last_active": thread.last_active, "thread_id": thread.thread_id}
            )
            rows.append(
                {
                    "thread_id": thread.thread_id,
                    "agent_id": thread.agent_id,
                    "kind": "title",
                    "source_key": "title",
                    "msg_seq": None,
                    "generation": 1,
                    "last_active": thread.last_active,
                    "doc_id": index,
                    "cursor": cursor,
                }
            )
        exhausted = len(threads) < SEARCH_CANDIDATE_BATCH_SIZE
        return rows, exhausted

    def _recheck_batch(
        self,
        batch: Sequence[Mapping[str, Any]],
        *,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        tier: str,
        expand: bool,
        title_cache: dict[str, bool],
        phrase_cache: dict[str, bool],
        snapshot: SearchStatusSnapshot | None = None,
    ) -> list[ConversationHitItem | None]:
        del snapshot
        thread_ids = [str(cand.get("thread_id") or "") for cand in batch]
        wanted_msgs: list[tuple[str, int, int]] = []
        for cand in batch:
            kind = str(cand.get("kind") or "")
            seq = cand.get("msg_seq")
            if kind == "title" or tier == "title" or seq is None:
                continue
            parsed = _as_int(seq)
            generation = _as_int(cand.get("generation") or 1)
            if parsed is None or generation is None:
                continue
            wanted_msgs.append((str(cand.get("thread_id") or ""), parsed, generation))
        with read_snapshot(self._services.repos.db) as conn:
            threads = threads_from_snapshot(conn, thread_ids)
            projections = projections_from_snapshot(conn, thread_ids)
            messages = message_map_from_snapshot(conn, wanted_msgs)
        hits: list[ConversationHitItem | None] = []
        for cand in batch:
            hits.append(
                self._recheck_loaded(
                    cand,
                    scope=scope,
                    plan=plan,
                    tier=tier,
                    expand=expand,
                    threads=threads,
                    projections=projections,
                    messages=messages,
                    title_cache=title_cache,
                    phrase_cache=phrase_cache,
                )
            )
        return hits

    def _title_matches(
        self, thread_id: str, title: str, plan: QueryPlan, cache: dict[str, bool]
    ) -> bool:
        cached = cache.get(thread_id)
        if cached is not None:
            return cached
        norm, _mapping = self._text().normalize_with_map(title or "")
        matched = verify_segments(norm, plan, title_only=True)
        cache[thread_id] = matched
        return matched

    def _thread_has_phrase(
        self,
        thread_id: str,
        *,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        cache: dict[str, bool],
        snapshot: SearchStatusSnapshot,
    ) -> bool:
        del snapshot
        cached = cache.get(thread_id)
        if cached is not None:
            return cached
        found = False
        with read_snapshot(self._services.repos.db) as conn:
            thread = thread_from_snapshot(conn, thread_id)
            status, _generation = projection_from_snapshot(conn, thread_id)
            rows = thread_messages_from_snapshot(conn, thread_id) if status == "ready" else []
        if thread is not None and thread_in_scope(thread, scope) and status == "ready":
            for row in rows:
                decoded = searchable_message_payload(row.message_json)
                if decoded is None:
                    continue
                display = self._text().extract_searchable_message_text(decoded)
                norm, _mapping = self._text().normalize_with_map(display)
                if verify_segments(norm, plan) and is_contiguous_phrase(norm, plan):
                    found = True
                    break
        cache[thread_id] = found
        return found

    def _recheck_loaded(
        self,
        cand: Mapping[str, Any],
        *,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        tier: str,
        expand: bool,
        threads: Mapping[str, Any],
        projections: Mapping[str, tuple[str, int]],
        messages: Mapping[tuple[str, int], Any],
        title_cache: dict[str, bool],
        phrase_cache: dict[str, bool],
    ) -> ConversationHitItem | None:
        thread_id = str(cand.get("thread_id") or "")
        thread = threads.get(thread_id)
        if thread is None or not thread_in_scope(thread, scope):
            return None
        kind = str(cand.get("kind") or "")
        if kind == "title" or tier == "title":
            title = thread.title or ""
            if not self._title_matches(thread_id, title, plan, title_cache):
                return None
            snippet, highlights = _snippet_and_highlights(title, plan, self._text())
            status, generation = projections.get(thread_id, ("pending", 1))
            del status
            return ConversationHitItem(
                thread_id=thread.thread_id,
                agent_id=thread.agent_id,
                title=thread.title,
                snippet=snippet,
                highlights=highlights,
                msg_seq=None,
                anchor_key=None,
                last_active=thread.last_active,
                generation=_as_int(cand.get("generation")) or generation,
            )
        if not expand and self._title_matches(thread_id, thread.title or "", plan, title_cache):
            return None
        parsed_generation = _as_int(cand.get("generation") or 1)
        seq = _as_int(cand.get("msg_seq"))
        if parsed_generation is None or seq is None:
            return None
        generation = parsed_generation
        status, current_gen = projections.get(thread_id, ("pending", 1))
        if status != "ready" or current_gen != generation:
            return None
        row = messages.get((thread_id, seq))
        if row is None:
            return None
        decoded = searchable_message_payload(row.message_json)
        if decoded is None:
            return None
        display = self._text().extract_searchable_message_text(decoded)
        norm, _mapping = self._text().normalize_with_map(display)
        if not verify_segments(norm, plan):
            return None
        phrase = is_contiguous_phrase(norm, plan)
        if tier == "phrase" and not phrase:
            return None
        if tier == "multi" and phrase:
            return None
        if tier not in {"phrase", "multi", "body"}:
            return None
        snippet, highlights = _snippet_and_highlights(display, plan, self._text())
        message_id = row.message_id
        anchor = f"msg:{message_id}" if message_id else f"seq:{generation}:{int(seq)}"
        return ConversationHitItem(
            thread_id=thread.thread_id,
            agent_id=thread.agent_id,
            title=thread.title,
            snippet=snippet,
            highlights=highlights,
            msg_seq=int(seq),
            anchor_key=anchor,
            last_active=thread.last_active,
            generation=generation,
        )

    def _recheck_locator(
        self,
        locator: Mapping[str, Any],
        *,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        expand: bool,
        title_cache: dict[str, bool],
    ) -> ConversationHitItem | None:
        thread_id = locator.get("thread_id")
        if not isinstance(thread_id, str) or not thread_id:
            return None
        kind = locator.get("kind") or "message"
        if kind not in {"title", "message"}:
            return None
        msg_seq = locator.get("msg_seq")
        generation = locator.get("generation") or 1
        if kind != "title" and _as_int(msg_seq) is None:
            return None
        if _as_int(generation) is None:
            return None
        cand = {
            "thread_id": thread_id,
            "kind": kind,
            "msg_seq": msg_seq,
            "generation": generation,
            "source_key": locator.get("source_key"),
        }
        phrase_cache: dict[str, bool] = {}
        hits = self._recheck_batch(
            [cand],
            scope=scope,
            plan=plan,
            tier="title" if kind == "title" else "phrase",
            expand=True if kind != "title" else expand,
            title_cache=title_cache,
            phrase_cache=phrase_cache,
        )
        hit = hits[0] if hits else None
        if hit is None and kind != "title":
            hits = self._recheck_batch(
                [cand],
                scope=scope,
                plan=plan,
                tier="multi",
                expand=True,
                title_cache=title_cache,
                phrase_cache=phrase_cache,
            )
            hit = hits[0] if hits else None
        return hit

    def _thread_hit_count(
        self,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        thread_id: str,
        snapshot: SearchStatusSnapshot,
        *,
        deadline: float,
        resume_cursor: str | None = None,
        resume_count: int = 0,
    ) -> tuple[int, bool, str | None, int]:
        scoped = SearchScopeFilter(
            actor_user_id=scope.actor_user_id,
            effective_user_id=scope.effective_user_id,
            as_user=scope.as_user,
            is_admin_view=scope.is_admin_view,
            visible_agent_ids=scope.visible_agent_ids,
            agent_id=scope.agent_id,
            thread_id=thread_id,
        )
        count = max(0, int(resume_count))
        title_cache: dict[str, bool] = {}
        phrase_cache: dict[str, bool] = {}
        started = resume_cursor is not None or count > 0
        if not started:
            with read_snapshot(self._services.repos.db) as conn:
                thread = thread_from_snapshot(conn, thread_id)
            if (
                thread is not None
                and thread_in_scope(thread, scoped)
                and self._title_matches(thread_id, thread.title or "", plan, title_cache)
            ):
                count += 1
        if plan.single_char_title_only or not self._body_index_ready(snapshot):
            return max(count, 1), True, None, max(count, 1)
        cursor = resume_cursor
        made = False
        while True:
            if time.monotonic() >= deadline and made:
                return max(count, 1), False, cursor, count
            batch, exhausted = self._next_candidate_batch(
                scope=scoped,
                plan=plan,
                snapshot=snapshot,
                tier="phrase",
                store_cursor=cursor,
            )
            hits = self._recheck_batch(
                batch,
                scope=scoped,
                plan=plan,
                tier="body",
                expand=True,
                title_cache=title_cache,
                phrase_cache=phrase_cache,
            )
            for hit in hits:
                if hit is None or hit.msg_seq is None:
                    continue
                count += 1
            made = True
            if exhausted or not batch:
                break
            cursor = str(batch[-1].get("cursor") or "") or None
            if not cursor:
                break
        return max(count, 1), True, None, count


def _locator_from_hit(hit: ConversationHitItem, tier: str) -> dict[str, Any]:
    kind = "title" if hit.msg_seq is None or tier == "title" else "message"
    return {
        "thread_id": hit.thread_id,
        "kind": kind,
        "msg_seq": hit.msg_seq,
        "generation": hit.generation,
        "source_key": "title" if kind == "title" else (hit.anchor_key or ""),
    }


def _valid_conv_cursor(payload: Mapping[str, Any]) -> bool:
    tier = payload.get("tier")
    if tier not in _TIERS:
        return False
    store_cursor = payload.get("store_cursor")
    if store_cursor is not None and not isinstance(store_cursor, str):
        return False
    skip_thread = payload.get("skip_thread")
    if skip_thread is not None and not isinstance(skip_thread, str):
        return False
    counting = payload.get("counting")
    if counting is not None and not isinstance(counting, bool):
        return False
    count_cursor = payload.get("count_cursor")
    if count_cursor is not None and not isinstance(count_cursor, str):
        return False
    count_progress = payload.get("count_progress")
    if count_progress is not None and _as_int(count_progress) is None:
        return False
    open_payload = payload.get("open")
    if open_payload is None:
        return True
    if not isinstance(open_payload, dict):
        return False
    thread_id = open_payload.get("thread_id")
    if not isinstance(thread_id, str) or not thread_id:
        return False
    kind = open_payload.get("kind")
    if kind is not None and kind not in {"title", "message"}:
        return False
    msg_seq = open_payload.get("msg_seq")
    if msg_seq is not None and _as_int(msg_seq) is None:
        return False
    generation = open_payload.get("generation")
    return generation is None or _as_int(generation) is not None


def _as_int(value: Any) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def _cursor_bind(
    scope: SearchScopeFilter,
    plan: QueryPlan,
    snapshot: SearchStatusSnapshot,
    *,
    kind: str,
) -> dict[str, Any]:
    visible = ",".join(sorted(scope.visible_agent_ids or []))
    perm = hashlib.sha256(
        f"{scope.effective_user_id}|{int(scope.is_admin_view)}|{scope.as_user}|{visible}".encode()
    ).hexdigest()[:16]
    return {
        "k": kind,
        "actor": scope.actor_user_id,
        "as_user": scope.as_user,
        "effective": scope.effective_user_id,
        "q": plan.normalized,
        "agent_id": scope.agent_id,
        "thread_id": scope.thread_id,
        "epoch": snapshot.build_epoch,
        "perm": perm,
    }


def _hit_better(candidate: ConversationHitItem, current: ConversationHitItem) -> bool:
    cand = (-(candidate.msg_seq or 0),)
    cur = (-(current.msg_seq or 0),)
    return cand < cur


def _highlights_on_display(
    display: str, plan: QueryPlan, text_api: SearchTextApi
) -> tuple[SearchHighlightSpan, ...]:
    _snippet, highlights = _snippet_and_highlights(display, plan, text_api)
    return highlights


def _snippet_and_highlights(
    display: str, plan: QueryPlan, text_api: SearchTextApi
) -> tuple[str, tuple[SearchHighlightSpan, ...]]:
    if not display:
        return "", ()
    norm, mapping = text_api.normalize_with_map(display)
    spans: list[SearchHighlightSpan] = []
    first_start = 0
    found = False
    for seg in plan.segments:
        idx = norm.find(seg)
        if idx < 0:
            continue
        start = _map_index(mapping, idx, len(display))
        end = _map_end(mapping, idx + len(seg), len(display))
        if end < start:
            end = start
        spans.append(SearchHighlightSpan(start=start, end=end))
        if not found:
            first_start = start
            found = True
    if plan.normalized and plan.normalized in norm:
        idx = norm.find(plan.normalized)
        start = _map_index(mapping, idx, len(display))
        end = _map_end(mapping, idx + len(plan.normalized), len(display))
        spans = [SearchHighlightSpan(start=start, end=end)]
        first_start = start
        found = True
    snippet_start = max(0, first_start - _SNIPPET_RADIUS) if found else 0
    snippet_end = min(len(display), snippet_start + 80)
    snippet = display[snippet_start:snippet_end]
    shifted = tuple(
        SearchHighlightSpan(
            start=max(0, span.start - snippet_start),
            end=max(0, min(len(snippet), span.end - snippet_start)),
        )
        for span in spans
        if span.end > snippet_start and span.start < snippet_end
    )
    return snippet, shifted


def _map_index(mapping: Sequence[int], norm_index: int, display_len: int) -> int:
    if not mapping:
        return min(max(norm_index, 0), display_len)
    if norm_index <= 0:
        return mapping[0]
    if norm_index >= len(mapping):
        return display_len
    return mapping[norm_index]


def _map_end(mapping: Sequence[int], norm_end: int, display_len: int) -> int:
    if not mapping:
        return min(max(norm_end, 0), display_len)
    if norm_end <= 0:
        return 0
    if norm_end >= len(mapping):
        return display_len
    return mapping[norm_end]
