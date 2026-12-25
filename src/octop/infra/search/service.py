"""Global search query service: scope, batched recheck, files, and anchors."""

from __future__ import annotations

import hashlib
import json
import time
from collections.abc import Iterator, Mapping, Sequence
from typing import Any, Protocol

from octop.infra.db.services import SharedServices
from octop.infra.search.around import history_around as load_history_around
from octop.infra.search.contracts import (
    SEARCH_CANDIDATE_BATCH_SIZE,
    SEARCH_DEFAULT_CONVERSATION_LIMIT,
    AroundDirection,
    ConversationHitItem,
    ConversationHitRole,
    ConversationsPage,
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
    prepare_query,
    verify_segments,
)
from octop.infra.search.scope import agent_ids_for_store, resolve_search_scope, thread_in_scope
from octop.infra.search.snapshot import (
    agent_names_from_snapshot,
    list_visible_threads_for_titles,
    message_map_from_snapshot,
    projections_from_snapshot,
    read_snapshot,
    searchable_message_payload,
    threads_from_snapshot,
)
from octop.infra.search.text_api import SearchTextApi, load_search_text_api

_DEFAULT_TIME_BUDGET_S = 0.75
_TIERS = ("title", "phrase", "multi")
_SNIPPET_RADIUS = 40
_FILE_TIER_RANK = {"filename": 0, "extension": 1, "filename_substr": 2, "path_substr": 3}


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

    def recent(
        self,
        *,
        actor_user_id: int,
        agent_id: str | None = None,
        as_user: int | None = None,
        limit: int = 8,
    ) -> tuple[ConversationHitItem, ...]:
        resolved = self._scope(actor_user_id=actor_user_id, as_user=as_user, agent_id=agent_id)
        page_limit = max(1, min(int(limit), 20))
        agent_ids = (
            None if resolved.visible_agent_ids is None else sorted(resolved.visible_agent_ids)
        )
        with read_snapshot(self._services.repos.db) as conn:
            threads = list_visible_threads_for_titles(
                conn,
                effective_user_id=resolved.effective_user_id,
                agent_ids=agent_ids,
                thread_id=None,
                after=None,
                limit=page_limit,
            )
            agent_names = agent_names_from_snapshot(conn, [t.agent_id for t in threads])
            projections = projections_from_snapshot(conn, [t.thread_id for t in threads])
        return tuple(
            ConversationHitItem(
                thread_id=t.thread_id,
                agent_id=t.agent_id,
                title=t.title,
                snippet="",
                highlights=(),
                msg_seq=None,
                anchor_key=None,
                last_active=t.last_active,
                generation=projections.get(t.thread_id, ("pending", 1))[1],
                role="title",
                agent_name=agent_names.get(t.agent_id),
            )
            for t in threads
        )

    def search(
        self,
        *,
        actor_user_id: int,
        query: str,
        scope: SearchScope = "conversations",
        agent_id: str | None = None,
        thread_id: str | None = None,
        as_user: int | None = None,
        cursor: str | None = None,
        limit: int = SEARCH_DEFAULT_CONVERSATION_LIMIT,
    ) -> SearchResponse:
        if scope not in {"conversations", "files"}:
            raise ValueError(f"unsupported search scope: {scope!r}")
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
                single_char_title_only=False,
                cursor_stale=files_page.cursor_stale,
            )
        page = self._search_conversations(resolved, plan, snapshot, cursor=cursor, limit=page_limit)
        return SearchResponse(
            items=page.items,
            next_cursor=page.next_cursor,
            scan_pending=page.scan_pending,
            index_state=snapshot.state,
            build_epoch=snapshot.build_epoch,
            truncated=page.truncated,
            single_char_title_only=page.single_char_title_only,
            cursor_stale=page.cursor_stale,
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
        return SearchResponse(
            items=(),
            next_cursor=None,
            scan_pending=False,
            index_state=snapshot.state,
            build_epoch=snapshot.build_epoch,
            truncated=False,
            single_char_title_only=plan.single_char_title_only,
            cursor_stale=False,
        )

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

    def _ensure_worker_store(self, snapshot: SearchStatusSnapshot) -> Any:
        store = getattr(self._worker, "store", None)
        if not snapshot.activated:
            return store
        is_live = getattr(store, "is_live", None)
        if store is None or (callable(is_live) and not is_live()):
            ensure = getattr(self._worker, "ensure_store", None)
            if callable(ensure):
                store = ensure()
        return store

    def _title_index_ready(self, snapshot: SearchStatusSnapshot, plan: QueryPlan) -> bool:
        store = self._ensure_worker_store(snapshot)
        return (
            store is not None
            and snapshot.activated
            and snapshot.state == "complete"
            and not plan.single_char_title_only
        )

    def _body_index_ready(self, snapshot: SearchStatusSnapshot) -> bool:
        store = self._ensure_worker_store(snapshot)
        return store is not None and snapshot.activated and snapshot.state != "degraded"

    def _search_conversations(
        self,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        snapshot: SearchStatusSnapshot,
        *,
        cursor: str | None,
        limit: int,
    ) -> ConversationsPage:
        bind = _cursor_bind(scope, plan, snapshot, kind="conversations")
        bind["title_src"] = "index" if self._title_index_ready(snapshot, plan) else "fallback"
        tiers: tuple[str, ...] = _TIERS
        if plan.single_char_title_only or not self._body_index_ready(snapshot):
            tiers = _TIERS[:1]
        elif len(plan.segments) == 1:
            # Every matching message already contains the full phrase.
            tiers = _TIERS[:2]

        hits: list[ConversationHitItem] = []
        deadline = time.monotonic() + self._time_budget_s
        made_progress = False
        scan_pending = False
        page_full = False
        page_cursor: str | None = None
        tier = "title"
        scan_cursor: str | None = None
        try:
            if cursor:
                payload = decode_cursor(cursor)
                if (
                    payload is None
                    or not cursor_matches(payload, bind)
                    or not _valid_conv_cursor(payload)
                    or payload["tier"] not in tiers
                ):
                    raise _CursorInvalid
                tier = payload["tier"]
                scan_cursor = payload.get("store_cursor")

            for current_tier in tiers[tiers.index(tier) :]:
                while True:
                    if made_progress and time.monotonic() >= deadline:
                        scan_pending = True
                        page_cursor = scan_cursor
                        break
                    batch, exhausted = self._next_candidate_batch(
                        scope=scope,
                        plan=plan,
                        snapshot=snapshot,
                        tier=current_tier,
                        store_cursor=scan_cursor,
                    )
                    if not batch:
                        break
                    made_progress = True
                    checked = self._recheck_batch(batch, scope=scope, plan=plan, tier=current_tier)
                    for index, hit in enumerate(checked):
                        scan_cursor = str(batch[index]["cursor"])
                        if hit is None:
                            continue
                        hits.append(hit)
                        if len(hits) >= limit:
                            page_full = True
                            page_cursor = scan_cursor
                            break
                    if page_full or exhausted:
                        break
                if page_full or scan_pending:
                    break
                scan_cursor = None

            if page_full and current_tier == tiers[-1] and index + 1 == len(batch):
                # A full candidate batch has no exhaustion marker. Probe one
                # key without rechecking or consuming it on this page.
                if not exhausted:
                    extra, _ = self._next_candidate_batch(
                        scope=scope,
                        plan=plan,
                        snapshot=snapshot,
                        tier=current_tier,
                        store_cursor=page_cursor,
                        limit=1,
                    )
                    exhausted = not extra
                if exhausted:
                    page_cursor = None
        except _CursorInvalid:
            return ConversationsPage(
                items=(),
                next_cursor=None,
                scan_pending=False,
                single_char_title_only=plan.single_char_title_only,
                cursor_stale=True,
            )

        next_cursor = None
        if scan_pending or page_cursor is not None:
            next_cursor = encode_cursor({**bind, "tier": current_tier, "store_cursor": page_cursor})
        return ConversationsPage(
            items=tuple(hits),
            next_cursor=next_cursor,
            scan_pending=scan_pending,
            single_char_title_only=plan.single_char_title_only,
        )

    def _next_candidate_batch(
        self,
        *,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        snapshot: SearchStatusSnapshot,
        tier: str,
        store_cursor: str | None,
        limit: int = SEARCH_CANDIDATE_BATCH_SIZE,
    ) -> tuple[list[Mapping[str, Any]], bool]:
        if tier == "title" and not self._title_index_ready(snapshot, plan):
            return self._title_fallback_batch(scope, store_cursor, limit)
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
                    limit=limit,
                    cursor=store_cursor,
                    effective_user_id=scope.effective_user_id,
                    kind=kind,
                )
            )
        except (TypeError, ValueError, KeyError, json.JSONDecodeError) as exc:
            raise _CursorInvalid from exc
        exhausted = len(rows) < limit
        return rows, exhausted

    def _title_fallback_batch(
        self,
        scope: SearchScopeFilter,
        store_cursor: str | None,
        limit: int,
    ) -> tuple[list[Mapping[str, Any]], bool]:
        after = None
        if store_cursor:
            payload = decode_cursor(store_cursor)
            if payload is None or "last_active" not in payload or "thread_id" not in payload:
                raise _CursorInvalid
            try:
                last_active = int(payload["last_active"])
                tid = str(payload["thread_id"])
            except (TypeError, ValueError) as exc:
                raise _CursorInvalid from exc
            if "\x00" in tid or not (-(2**63) <= last_active <= 2**63 - 1):
                raise _CursorInvalid
            after = (last_active, tid)
        agent_ids = None if scope.visible_agent_ids is None else sorted(scope.visible_agent_ids)
        with read_snapshot(self._services.repos.db) as conn:
            threads = list_visible_threads_for_titles(
                conn,
                effective_user_id=scope.effective_user_id,
                agent_ids=agent_ids,
                thread_id=scope.thread_id,
                after=after,
                limit=limit,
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
        exhausted = len(threads) < limit
        return rows, exhausted

    def _recheck_batch(
        self,
        batch: Sequence[Mapping[str, Any]],
        *,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        tier: str,
    ) -> Iterator[ConversationHitItem | None]:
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
            agent_names = agent_names_from_snapshot(conn, [t.agent_id for t in threads.values()])
            projections = projections_from_snapshot(conn, thread_ids)
            messages = message_map_from_snapshot(conn, wanted_msgs)
        for cand in batch:
            yield self._recheck_loaded(
                cand,
                scope=scope,
                plan=plan,
                tier=tier,
                threads=threads,
                agent_names=agent_names,
                projections=projections,
                messages=messages,
            )

    def _recheck_loaded(
        self,
        cand: Mapping[str, Any],
        *,
        scope: SearchScopeFilter,
        plan: QueryPlan,
        tier: str,
        threads: Mapping[str, Any],
        agent_names: Mapping[str, str],
        projections: Mapping[str, tuple[str, int]],
        messages: Mapping[tuple[str, int], Any],
    ) -> ConversationHitItem | None:
        thread_id = str(cand.get("thread_id") or "")
        thread = threads.get(thread_id)
        if thread is None or not thread_in_scope(thread, scope):
            return None
        kind = str(cand.get("kind") or "")
        if kind == "title" or tier == "title":
            title = thread.title or ""
            norm, _ = self._text().normalize_with_map(title)
            if not verify_segments(norm, plan, title_only=True):
                return None
            snippet, highlights = _snippet_and_highlights(title, plan, self._text())
            _, generation = projections.get(thread_id, ("pending", 1))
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
                role="title",
                agent_name=agent_names.get(thread.agent_id),
            )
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
        if is_contiguous_phrase(norm, plan) != (tier == "phrase"):
            return None
        snippet, highlights = _snippet_and_highlights(display, plan, self._text())
        message_id = row.message_id
        anchor = f"msg:{message_id}" if message_id else f"seq:{generation}:{int(seq)}"
        role: ConversationHitRole = (
            "user" if (row.role or "").strip().lower() in {"user", "human"} else "assistant"
        )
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
            role=role,
            agent_name=agent_names.get(thread.agent_id),
        )


def _valid_conv_cursor(payload: Mapping[str, Any]) -> bool:
    store_cursor = payload.get("store_cursor")
    return payload.get("tier") in _TIERS and (store_cursor is None or isinstance(store_cursor, str))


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
