"""Global search query service: scope, batched recheck, files, and anchors."""

from __future__ import annotations

import time
from collections.abc import Mapping, Sequence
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
from octop.infra.search.files import collect_file_hits, file_tier, page_file_hits
from octop.infra.search.query_plan import (
    QueryPlan,
    is_contiguous_phrase,
    nfkc_fold,
    prepare_query,
    verify_segments,
)
from octop.infra.search.scope import agent_ids_for_store, resolve_search_scope, thread_in_scope
from octop.infra.search.snapshot import (
    decode_message_json,
    list_visible_threads_for_titles,
    messages_from_snapshot,
    projection_from_snapshot,
    read_snapshot,
    thread_from_snapshot,
)
from octop.infra.search.text_api import SearchTextApi, load_search_text_api

_DEFAULT_TIME_BUDGET_S = 0.75
_TIERS = ("title", "phrase", "multi")
_SNIPPET_RADIUS = 40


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

        experts = self._search_experts(resolved, plan, limit=SEARCH_ALL_EXPERTS_LIMIT)
        files_page = self._search_files(
            resolved, plan, snapshot, cursor=None, limit=SEARCH_ALL_FILES_LIMIT
        )
        conv_page = self._search_conversations(
            resolved,
            plan,
            snapshot,
            cursor=None,
            limit=SEARCH_ALL_CONVERSATIONS_LIMIT,
        )[1]
        return SearchResponse(
            items=(),
            next_cursor=conv_page.next_cursor,
            scan_pending=conv_page.scan_pending,
            index_state=snapshot.state,
            build_epoch=snapshot.build_epoch,
            truncated=False,
            single_char_title_only=plan.single_char_title_only,
            cursor_stale=False,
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
                after = payload.get("pos") if isinstance(payload.get("pos"), dict) else None
        if stale:
            return FilesPage(items=(), next_cursor=None, cursor_stale=True)
        hits = collect_file_hits(self._services, scope=scope, plan=plan)
        page, nxt = page_file_hits(hits, limit=limit, after=after, plan=plan)
        next_cursor = None
        if nxt is not None:
            tier = file_tier(nxt.relative_path, plan) or "path_substr"
            rank = {"filename": 0, "extension": 1, "filename_substr": 2, "path_substr": 3}[tier]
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
        tier = "title"
        store_cursor: str | None = None
        emitted: set[str] = set()
        title_threads: set[str] = set()
        phrase_threads: set[str] = set()
        open_thread: str | None = None
        open_best: ConversationHitItem | None = None
        open_last_cursor: str | None = None
        if cursor:
            payload = decode_cursor(cursor)
            if payload is None or not cursor_matches(payload, bind):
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
            emitted = set(payload.get("emitted") or [])
            title_threads = set(payload.get("title_threads") or [])
            phrase_threads = set(payload.get("phrase_threads") or [])
            raw_open = payload.get("open_thread")
            open_thread = raw_open if isinstance(raw_open, str) else None

        deadline = time.monotonic() + self._time_budget_s
        groups: list[ConversationGroupItem] = []
        expand_hits: list[ConversationHitItem] = []
        scan_pending = False
        store = getattr(self._worker, "store", None)
        use_index = store is not None and snapshot.activated and snapshot.state != "degraded"
        start_index = _TIERS.index(tier) if tier in _TIERS else 0
        consumed_cursor = store_cursor
        current_tier = _TIERS[start_index]
        page_full = False

        def emit_open() -> None:
            nonlocal open_thread, open_best, open_last_cursor, page_full
            if expand or open_best is None or open_thread is None:
                open_thread = None
                open_best = None
                return
            if open_thread not in emitted:
                groups.append(
                    ConversationGroupItem(
                        thread_id=open_best.thread_id,
                        agent_id=open_best.agent_id,
                        title=open_best.title,
                        last_active=open_best.last_active,
                        hit_count=1,
                        best_hit=open_best,
                    )
                )
                emitted.add(open_thread)
            page_cursor_holder[0] = open_last_cursor
            open_thread = None
            open_best = None
            if len(groups) >= limit:
                page_full = True

        scan_cursor_holder = [consumed_cursor]
        page_cursor_holder = [consumed_cursor]

        for current_tier in _TIERS[start_index:]:
            if plan.single_char_title_only and current_tier != "title":
                break
            if current_tier != tier:
                scan_cursor_holder[0] = None
                page_cursor_holder[0] = None
                open_thread = None
                open_best = None
            exhausted_tier = False
            while not exhausted_tier and not page_full and not scan_pending:
                if time.monotonic() >= deadline and (
                    groups or expand_hits or scan_cursor_holder[0]
                ):
                    scan_pending = True
                    break
                if expand and len(expand_hits) >= limit:
                    page_full = True
                    break
                batch, _next_store_cursor, exhausted = self._next_candidate_batch(
                    scope=scope,
                    plan=plan,
                    tier=current_tier,
                    store=store if use_index else None,
                    store_cursor=scan_cursor_holder[0],
                    title_threads=title_threads,
                    phrase_threads=phrase_threads,
                )
                if not batch:
                    exhausted_tier = True
                    break
                for cand in batch:
                    cand_cursor = str(cand.get("cursor") or "")
                    scan_cursor_holder[0] = cand_cursor or scan_cursor_holder[0]
                    hit = self._recheck_candidate(
                        cand,
                        scope=scope,
                        plan=plan,
                        tier=current_tier,
                        title_threads=title_threads,
                        phrase_threads=phrase_threads,
                    )
                    if hit is None:
                        if open_thread is None:
                            page_cursor_holder[0] = cand_cursor or page_cursor_holder[0]
                        elif str(cand.get("thread_id") or "") != open_thread:
                            emit_open()
                            if page_full:
                                break
                            page_cursor_holder[0] = cand_cursor or page_cursor_holder[0]
                        else:
                            open_last_cursor = cand_cursor or open_last_cursor
                        continue
                    if current_tier == "title":
                        title_threads.add(hit.thread_id)
                    if current_tier == "phrase":
                        phrase_threads.add(hit.thread_id)
                    if expand:
                        page_cursor_holder[0] = cand_cursor
                        expand_hits.append(hit)
                        if len(expand_hits) >= limit:
                            page_full = True
                            break
                        continue
                    if hit.thread_id in emitted:
                        page_cursor_holder[0] = cand_cursor
                        continue
                    if open_thread is None:
                        open_thread = hit.thread_id
                        open_best = hit
                        open_last_cursor = cand_cursor
                    elif hit.thread_id == open_thread:
                        if open_best is None or _hit_better(hit, open_best):
                            open_best = hit
                        open_last_cursor = cand_cursor
                    else:
                        emit_open()
                        if page_full:
                            break
                        open_thread = hit.thread_id
                        open_best = hit
                        open_last_cursor = cand_cursor
                if page_full or scan_pending:
                    break
                if exhausted:
                    exhausted_tier = True
                    break
            if scan_pending:
                break
            if not expand and not page_full:
                emit_open()
            if page_full:
                break
            scan_cursor_holder[0] = None
            page_cursor_holder[0] = None

        consumed_cursor = page_cursor_holder[0]
        if scan_pending:
            consumed_cursor = scan_cursor_holder[0]
        if not expand and open_best is not None and not page_full and not scan_pending:
            emit_open()

        next_cursor = None
        unfinished = scan_pending or page_full or open_best is not None
        if unfinished:
            next_cursor = encode_cursor(
                {
                    **bind,
                    "tier": current_tier,
                    "store_cursor": consumed_cursor,
                    "emitted": sorted(emitted),
                    "title_threads": sorted(title_threads),
                    "phrase_threads": sorted(phrase_threads),
                    "open_thread": open_thread,
                }
            )

        recounted: list[ConversationGroupItem] = []
        for group in groups:
            recounted.append(
                ConversationGroupItem(
                    thread_id=group.thread_id,
                    agent_id=group.agent_id,
                    title=group.title,
                    last_active=group.last_active,
                    hit_count=self._thread_hit_count(scope, plan, group.thread_id, snapshot),
                    best_hit=group.best_hit,
                )
            )
        page = ConversationsPage(
            items=tuple(recounted),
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
        tier: str,
        store: Any,
        store_cursor: str | None,
        title_threads: set[str],
        phrase_threads: set[str],
    ) -> tuple[list[Mapping[str, Any]], str | None, bool]:
        del title_threads, phrase_threads
        if tier == "title":
            return self._title_fallback_batch(scope, plan, store_cursor)
        if store is None:
            return [], None, True
        kind = "title" if tier == "title" else "message"
        agent_ids = agent_ids_for_store(scope)
        rows = list(
            store.search_candidates(
                tokens=list(plan.tokens),
                agent_ids=agent_ids,
                thread_id=scope.thread_id,
                limit=SEARCH_CANDIDATE_BATCH_SIZE,
                cursor=store_cursor,
                effective_user_id=scope.effective_user_id,
                kind=kind,
            )
        )
        exhausted = len(rows) < SEARCH_CANDIDATE_BATCH_SIZE
        next_cursor = str(rows[-1]["cursor"]) if rows else None
        return rows, next_cursor, exhausted

    def _title_fallback_batch(
        self,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        store_cursor: str | None,
    ) -> tuple[list[Mapping[str, Any]], str | None, bool]:
        after = None
        if store_cursor:
            payload = decode_cursor(store_cursor)
            if payload is not None:
                after = (int(payload["last_active"]), str(payload["thread_id"]))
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
            title = thread.title or ""
            norm, _ = self._text().normalize_with_map(title)
            if not verify_segments(norm, plan, title_only=True):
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
                        "skip": True,
                    }
                )
                continue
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
        next_cursor = str(rows[-1]["cursor"]) if rows else None
        return rows, next_cursor, exhausted

    def _recheck_candidate(
        self,
        cand: Mapping[str, Any],
        *,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        tier: str,
        title_threads: set[str],
        phrase_threads: set[str],
    ) -> ConversationHitItem | None:
        if cand.get("skip"):
            return None
        thread_id = str(cand.get("thread_id") or "")
        kind = str(cand.get("kind") or "")
        with read_snapshot(self._services.repos.db) as conn:
            thread = thread_from_snapshot(conn, thread_id)
            if thread is None or not thread_in_scope(thread, scope):
                return None
            if kind == "title" or tier == "title":
                title = thread.title or ""
                norm, mapping = self._text().normalize_with_map(title)
                if not verify_segments(norm, plan, title_only=True):
                    return None
                snippet, highlights = _snippet_and_highlights(title, plan, self._text())
                return ConversationHitItem(
                    thread_id=thread.thread_id,
                    agent_id=thread.agent_id,
                    title=thread.title,
                    snippet=snippet,
                    highlights=highlights,
                    msg_seq=None,
                    anchor_key=None,
                    last_active=thread.last_active,
                    generation=int(cand.get("generation") or 1),
                )
            if thread_id in title_threads:
                return None
            generation = int(cand.get("generation") or 1)
            status, current_gen = projection_from_snapshot(conn, thread_id)
            if status != "ready" or current_gen != generation:
                return None
            seq = cand.get("msg_seq")
            if seq is None:
                return None
            rows = messages_from_snapshot(
                conn, thread_id, [int(seq)], expected_generation=generation
            )
            if not rows:
                return None
            decoded = decode_message_json(rows[0].message_json)
            if decoded is None:
                return None
            display = self._text().extract_searchable_message_text(decoded)
            norm, _mapping = self._text().normalize_with_map(display)
            if not verify_segments(norm, plan):
                return None
            phrase = is_contiguous_phrase(norm, plan)
            if tier == "phrase" and not phrase:
                return None
            if tier == "multi" and (phrase or thread_id in phrase_threads):
                return None
            snippet, highlights = _snippet_and_highlights(display, plan, self._text())
            message_id = rows[0].message_id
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

    def _thread_hit_count(
        self,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        thread_id: str,
        snapshot: SearchStatusSnapshot,
    ) -> int:
        store = getattr(self._worker, "store", None)
        use_index = store is not None and snapshot.activated and snapshot.state != "degraded"
        count = 0
        scoped = SearchScopeFilter(
            actor_user_id=scope.actor_user_id,
            effective_user_id=scope.effective_user_id,
            as_user=scope.as_user,
            is_admin_view=scope.is_admin_view,
            visible_agent_ids=scope.visible_agent_ids,
            agent_id=scope.agent_id,
            thread_id=thread_id,
        )
        title_threads: set[str] = set()
        phrase_threads: set[str] = set()
        for tier in _TIERS:
            if plan.single_char_title_only and tier != "title":
                break
            cursor = None
            while True:
                batch, next_cursor, exhausted = self._next_candidate_batch(
                    scope=scoped,
                    plan=plan,
                    tier=tier,
                    store=store if use_index else None,
                    store_cursor=cursor,
                    title_threads=title_threads,
                    phrase_threads=phrase_threads,
                )
                for cand in batch:
                    hit = self._recheck_candidate(
                        cand,
                        scope=scoped,
                        plan=plan,
                        tier=tier,
                        title_threads=title_threads,
                        phrase_threads=phrase_threads,
                    )
                    if hit is None:
                        continue
                    count += 1
                    if hit.msg_seq is None:
                        title_threads.add(thread_id)
                if exhausted:
                    break
                cursor = next_cursor
                if not cursor:
                    break
        return max(count, 1)


def _cursor_bind(
    scope: SearchScopeFilter,
    plan: QueryPlan,
    snapshot: SearchStatusSnapshot,
    *,
    kind: str,
) -> dict[str, Any]:
    return {
        "k": kind,
        "actor": scope.actor_user_id,
        "as_user": scope.as_user,
        "effective": scope.effective_user_id,
        "q": plan.normalized,
        "agent_id": scope.agent_id,
        "thread_id": scope.thread_id,
        "epoch": snapshot.build_epoch,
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
