"""Frozen search contracts shared by PR 2, PR 3, and PR 4.

Keep this module free of store, worker, and HTTP imports so later waves can
compile against the same types.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Literal, Protocol

from octop.infra.db.repos.search_outbox import (
    OutboxEventRow,
    SearchLeaseRow,
    SearchThreadStateRow,
)

SEARCH_TOKENIZER_VERSION = "2gram-cjk1-hex-v1"
SEARCH_APP_OWNER = "octop-search"
SEARCH_LEASE_NAME = "search_index_worker"
SEARCH_CANDIDATE_BATCH_SIZE = 500
SEARCH_DEFAULT_CONVERSATION_LIMIT = 20
SEARCH_MAX_QUERY_CHARS = 256
SEARCH_MAX_QUERY_TOKENS = 128
SEARCH_SHARD_MAX_TOKENS = 32768
SEARCH_SHARD_MAX_BYTES = 512 * 1024
SEARCH_STREAM_WINDOW_CHARS = 16384

OutboxOp = Literal[
    "upsert_title",
    "upsert_msg_range",
    "rebuild_thread",
    "sync_thread_meta",
    "delete_thread",
    "delete_agent",
    "delete_user",
]
SearchScope = Literal["conversations", "files", "experts"]
SearchIndexState = Literal["idle", "backfilling", "complete", "partial_failed", "degraded"]
SearchThreadStatus = Literal["pending", "indexing", "ready", "failed"]
AroundDirection = Literal["around", "older", "newer"]


def sidecar_db_path(primary_sqlite_path: Path) -> Path:
    """Return ``<primary filename>.search.db`` beside the primary SQLite file.

    ``octop.db`` becomes ``octop.db.search.db``. Using the full filename keeps
    ``a.db`` and ``a.sqlite`` from sharing one sidecar.
    """
    path = Path(primary_sqlite_path)
    return path.with_name(f"{path.name}.search.db")


def _as_dict(value: Any) -> Any:
    if hasattr(value, "to_dict"):
        return value.to_dict()
    if isinstance(value, tuple):
        return [_as_dict(item) for item in value]
    if isinstance(value, list):
        return [_as_dict(item) for item in value]
    if isinstance(value, Mapping):
        return {str(key): _as_dict(item) for key, item in value.items()}
    return value


@dataclass(frozen=True)
class SearchScopeFilter:
    actor_user_id: int
    effective_user_id: int
    as_user: int | None
    is_admin_view: bool
    visible_agent_ids: frozenset[str] | None
    agent_id: str | None = None
    thread_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        visible = None if self.visible_agent_ids is None else sorted(self.visible_agent_ids)
        return {
            "actor_user_id": self.actor_user_id,
            "effective_user_id": self.effective_user_id,
            "as_user": self.as_user,
            "is_admin_view": self.is_admin_view,
            "visible_agent_ids": visible,
            "agent_id": self.agent_id,
            "thread_id": self.thread_id,
        }


@dataclass(frozen=True)
class SearchStatusSnapshot:
    activated: bool
    state: SearchIndexState
    build_epoch: int
    total_threads: int
    ready_threads: int
    pending_ready_threads: int
    pending_legacy_threads: int
    failed_threads: int
    running: bool

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class SearchHighlightSpan:
    start: int
    end: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ConversationHitItem:
    thread_id: str
    agent_id: str
    title: str | None
    snippet: str
    highlights: tuple[SearchHighlightSpan, ...]
    msg_seq: int | None
    anchor_key: str | None
    last_active: int
    generation: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "thread_id": self.thread_id,
            "agent_id": self.agent_id,
            "title": self.title,
            "snippet": self.snippet,
            "highlights": [span.to_dict() for span in self.highlights],
            "msg_seq": self.msg_seq,
            "anchor_key": self.anchor_key,
            "last_active": self.last_active,
            "generation": self.generation,
        }


@dataclass(frozen=True)
class ConversationGroupItem:
    thread_id: str
    agent_id: str
    title: str | None
    last_active: int
    hit_count: int
    best_hit: ConversationHitItem

    def to_dict(self) -> dict[str, Any]:
        return {
            "thread_id": self.thread_id,
            "agent_id": self.agent_id,
            "title": self.title,
            "last_active": self.last_active,
            "hit_count": self.hit_count,
            "best_hit": self.best_hit.to_dict(),
        }


@dataclass(frozen=True)
class FileHitItem:
    thread_id: str
    agent_id: str
    producer_agent_id: str
    title: str | None
    filename: str
    relative_path: str
    last_active: int
    highlights: tuple[SearchHighlightSpan, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "thread_id": self.thread_id,
            "agent_id": self.agent_id,
            "producer_agent_id": self.producer_agent_id,
            "title": self.title,
            "filename": self.filename,
            "relative_path": self.relative_path,
            "last_active": self.last_active,
            "highlights": [span.to_dict() for span in self.highlights],
        }


@dataclass(frozen=True)
class ExpertHitItem:
    agent_id: str
    name: str
    description: str | None
    name_highlights: tuple[SearchHighlightSpan, ...] = ()
    description_highlights: tuple[SearchHighlightSpan, ...] = ()
    kind: str = "expert"

    def to_dict(self) -> dict[str, Any]:
        return {
            "agent_id": self.agent_id,
            "name": self.name,
            "description": self.description,
            "name_highlights": [span.to_dict() for span in self.name_highlights],
            "description_highlights": [span.to_dict() for span in self.description_highlights],
            "kind": self.kind,
        }


@dataclass(frozen=True)
class ConversationsPage:
    items: tuple[ConversationGroupItem, ...]
    next_cursor: str | None
    scan_pending: bool
    truncated: bool = False
    single_char_title_only: bool = False
    cursor_stale: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "items": [item.to_dict() for item in self.items],
            "next_cursor": self.next_cursor,
            "scan_pending": self.scan_pending,
            "truncated": self.truncated,
            "single_char_title_only": self.single_char_title_only,
            "cursor_stale": self.cursor_stale,
        }


@dataclass(frozen=True)
class FilesPage:
    items: tuple[FileHitItem, ...]
    next_cursor: str | None
    scan_pending: bool = False
    truncated: bool = False
    cursor_stale: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "items": [item.to_dict() for item in self.items],
            "next_cursor": self.next_cursor,
            "scan_pending": self.scan_pending,
            "truncated": self.truncated,
            "cursor_stale": self.cursor_stale,
        }


@dataclass(frozen=True)
class ExpertsPage:
    items: tuple[ExpertHitItem, ...]
    next_cursor: str | None
    scan_pending: bool = False
    truncated: bool = False
    cursor_stale: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "items": [item.to_dict() for item in self.items],
            "next_cursor": self.next_cursor,
            "scan_pending": self.scan_pending,
            "truncated": self.truncated,
            "cursor_stale": self.cursor_stale,
        }


@dataclass(frozen=True)
class SearchResponse:
    items: tuple[Any, ...]
    next_cursor: str | None
    scan_pending: bool
    index_state: SearchIndexState
    build_epoch: int
    truncated: bool
    single_char_title_only: bool
    cursor_stale: bool

    def to_dict(self) -> dict[str, Any]:
        return {
            "items": [_as_dict(item) for item in self.items],
            "next_cursor": self.next_cursor,
            "scan_pending": self.scan_pending,
            "index_state": self.index_state,
            "build_epoch": self.build_epoch,
            "truncated": self.truncated,
            "single_char_title_only": self.single_char_title_only,
            "cursor_stale": self.cursor_stale,
        }


@dataclass(frozen=True)
class AroundMessageItem:
    anchor_key: str
    seq: int
    message_id: str | None
    role: str
    message: Mapping[str, Any]
    created_at: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "anchor_key": self.anchor_key,
            "seq": self.seq,
            "message_id": self.message_id,
            "role": self.role,
            "message": dict(self.message),
            "created_at": self.created_at,
        }


@dataclass(frozen=True)
class HistoryAroundResponse:
    messages: tuple[AroundMessageItem, ...]
    target_anchor_key: str | None
    anchor_stale: bool
    has_older: bool
    has_newer: bool
    older_cursor: str | None
    newer_cursor: str | None
    generation: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "messages": [item.to_dict() for item in self.messages],
            "target_anchor_key": self.target_anchor_key,
            "anchor_stale": self.anchor_stale,
            "has_older": self.has_older,
            "has_newer": self.has_newer,
            "older_cursor": self.older_cursor,
            "newer_cursor": self.newer_cursor,
            "generation": self.generation,
        }


class SearchIndexStoreProtocol(Protocol):
    """Primary-index store used by the worker and query service."""

    def upsert_title(
        self,
        *,
        thread_id: str,
        agent_id: str,
        user_id: int,
        title: str,
        last_active: int,
        contributed: bool,
        generation: int,
    ) -> None: ...

    def upsert_messages(
        self,
        *,
        thread_id: str,
        generation: int,
        seq_start: int,
        seq_end: int,
    ) -> None: ...

    def rebuild_thread(self, *, thread_id: str, generation: int) -> None: ...

    def sync_thread_meta(self, *, thread_id: str) -> None: ...

    def delete_thread(self, thread_id: str) -> None: ...

    def delete_agent(self, agent_id: str) -> None: ...

    def delete_user(self, user_id: int) -> None: ...

    def search_candidates(
        self,
        *,
        tokens: Sequence[str],
        agent_ids: Sequence[str] | None,
        thread_id: str | None,
        limit: int,
        cursor: str | None,
    ) -> Sequence[Mapping[str, Any]]: ...


class GlobalSearchServiceProtocol(Protocol):
    """HTTP-facing search service implemented in later waves."""

    def warmup(
        self,
        *,
        actor_user_id: int,
        retry_failed: bool = False,
        agent_id: str | None = None,
        as_user: int | None = None,
    ) -> SearchStatusSnapshot: ...

    def status(
        self,
        *,
        actor_user_id: int,
        agent_id: str | None = None,
        as_user: int | None = None,
    ) -> SearchStatusSnapshot: ...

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
    ) -> SearchResponse: ...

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
    ) -> HistoryAroundResponse: ...


__all__ = [
    "SEARCH_APP_OWNER",
    "SEARCH_CANDIDATE_BATCH_SIZE",
    "SEARCH_DEFAULT_CONVERSATION_LIMIT",
    "SEARCH_LEASE_NAME",
    "SEARCH_MAX_QUERY_CHARS",
    "SEARCH_MAX_QUERY_TOKENS",
    "SEARCH_SHARD_MAX_BYTES",
    "SEARCH_SHARD_MAX_TOKENS",
    "SEARCH_STREAM_WINDOW_CHARS",
    "SEARCH_TOKENIZER_VERSION",
    "AroundDirection",
    "AroundMessageItem",
    "ConversationGroupItem",
    "ConversationHitItem",
    "ConversationsPage",
    "ExpertHitItem",
    "ExpertsPage",
    "FileHitItem",
    "FilesPage",
    "GlobalSearchServiceProtocol",
    "HistoryAroundResponse",
    "OutboxEventRow",
    "OutboxOp",
    "SearchHighlightSpan",
    "SearchIndexState",
    "SearchIndexStoreProtocol",
    "SearchLeaseRow",
    "SearchResponse",
    "SearchScope",
    "SearchScopeFilter",
    "SearchStatusSnapshot",
    "SearchThreadStateRow",
    "SearchThreadStatus",
    "sidecar_db_path",
]
