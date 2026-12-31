"""On-demand file search over currently visible ``threads.artifacts``."""

from __future__ import annotations

import contextlib
import os
import re
from pathlib import Path
from typing import Any, NamedTuple

from octop.infra.agents.security.shared_asset_guard import (
    is_protected_shared_agent_asset,
    is_protected_shared_workspace_path,
)
from octop.infra.agents.settings.profile import parse_config_json
from octop.infra.agents.workspace.dir import (
    agent_facing_workspace_dir_from_config,
    resolve_workspace_host_path,
)
from octop.infra.search.contracts import FileHitItem, SearchHighlightSpan, SearchScopeFilter
from octop.infra.search.query_plan import QueryPlan
from octop.infra.search.scope import thread_in_scope
from octop.infra.search.snapshot import ArtifactThread, list_artifact_thread_batch, read_snapshot
from octop.infra.search.text import mapped_span, normalize_text
from octop.infra.search.text_api import SearchTextApi
from octop.infra.utils.thread_artifact import parse_thread_artifacts

_FILE_TIER_RANK = {
    "filename": 0,
    "extension": 1,
    "filename_substr": 2,
    "path_substr": 3,
}
_UNICODE_ESCAPE_RE = re.compile(r"\\u[0-9a-fA-F]{4}")
_ARTIFACT_BATCH = 100


_INT64_MIN = -(2**63)
_INT64_MAX = 2**63 - 1


def safe_relative_path(path: str) -> str | None:
    raw = (path or "").strip().replace("\\", "/")
    if not raw or "\x00" in raw:
        return None
    if raw.startswith("/") or raw.startswith("~") or raw.startswith("\\\\"):
        return None
    if len(raw) >= 2 and raw[1] == ":":
        return None
    parts: list[str] = []
    for part in raw.split("/"):
        if part in {"", "."}:
            continue
        if part == "..":
            return None
        parts.append(part)
    if not parts:
        return None
    return "/".join(parts)


def _strip_strict_dir_prefix(raw_path: str, prefix_dir: str) -> str | None:
    """Strip *prefix_dir* when *raw_path* lies strictly inside it."""
    norm_prefix = (prefix_dir or "").strip().replace("\\", "/").rstrip("/")
    if not norm_prefix or norm_prefix == "/":
        return None
    if os.name == "nt":
        if raw_path.casefold().startswith((norm_prefix + "/").casefold()):
            return raw_path[len(norm_prefix) + 1 :]
        return None
    if raw_path.startswith(norm_prefix + "/"):
        return raw_path[len(norm_prefix) + 1 :]
    return None


def _artifact_relative_path(
    artifact_path: str,
    *,
    producer_id: str,
    cache: FileAccessCache,
) -> str | None:
    """Resolve stored artifact path (relative or workspace-absolute) to a safe relative path."""
    raw = (artifact_path or "").strip().replace("\\", "/")
    if not raw or "\x00" in raw:
        return None
    direct = safe_relative_path(raw)
    if direct is not None:
        return direct
    if not cache.producer_visible(producer_id):
        return None
    prefixes: list[str] = []
    ws_dir = cache.workspace(producer_id)
    if ws_dir is not None:
        prefixes.append(ws_dir.expanduser().as_posix())
        with contextlib.suppress(OSError):
            prefixes.append(Path(os.path.realpath(os.fspath(ws_dir))).as_posix())
    producer = cache.agent(producer_id)
    if producer is not None:
        cfg = parse_config_json(getattr(producer, "config_json", None))
        agent_facing = agent_facing_workspace_dir_from_config(cfg)
        if agent_facing:
            prefixes.append(agent_facing)
    for prefix in prefixes:
        stripped = _strip_strict_dir_prefix(raw, prefix)
        if stripped is not None:
            return safe_relative_path(stripped)
    return None


def _workspace_dir_for_agent(services: Any, agent_id: str, producer: Any) -> Path | None:
    cfg = parse_config_json(getattr(producer, "config_json", None))
    raw = cfg.get("workspace_dir")
    if isinstance(raw, str) and raw.strip():
        try:
            return resolve_workspace_host_path(raw, cfg)
        except (OSError, ValueError):
            return None
    paths = getattr(services, "paths", None)
    workspace = getattr(paths, "agent_workspace", None)
    if callable(workspace):
        return Path(workspace(agent_id))
    root = getattr(paths, "root", None)
    if isinstance(root, Path):
        return root / "agents" / agent_id
    return None


class FileAccessCache:
    """Per-request producer and workspace lookups."""

    def __init__(self, services: Any, scope: SearchScopeFilter) -> None:
        self._services = services
        self._scope = scope
        self._agents: dict[str, Any | None] = {}
        self._workspaces: dict[str, Path | None] = {}
        self._live_visible: frozenset[str] | None = None

    def agent(self, agent_id: str) -> Any | None:
        if agent_id not in self._agents:
            self._agents[agent_id] = self._services.repos.agent_repo.get(agent_id)
        return self._agents[agent_id]

    def workspace(self, agent_id: str) -> Path | None:
        if agent_id not in self._workspaces:
            producer = self.agent(agent_id)
            if producer is None:
                self._workspaces[agent_id] = None
            else:
                self._workspaces[agent_id] = _workspace_dir_for_agent(
                    self._services, agent_id, producer
                )
        return self._workspaces[agent_id]

    def producer_visible(self, producer_agent_id: str) -> bool:
        visible = self._scope.visible_agent_ids
        if visible is None or producer_agent_id in visible:
            producer = self.agent(producer_agent_id)
            return producer is not None
        if self._live_visible is None:
            from octop.infra.search.scope import list_visible_agent_ids, load_actor_user

            viewer = load_actor_user(self._services, self._scope.actor_user_id)
            self._live_visible = list_visible_agent_ids(
                self._services, viewer=viewer, as_user=self._scope.as_user
            )
        if producer_agent_id not in self._live_visible:
            return False
        return self.agent(producer_agent_id) is not None


def file_path_allowed(
    services: Any,
    *,
    producer_agent_id: str,
    relative_path: str,
    scope: SearchScopeFilter,
    cache: FileAccessCache | None = None,
) -> bool:
    access = cache or FileAccessCache(services, scope)
    if not access.producer_visible(producer_agent_id):
        return False
    producer = access.agent(producer_agent_id)
    if producer is None:
        return False
    ws_dir = access.workspace(producer_agent_id)
    if ws_dir is None:
        return False
    owner_id = getattr(producer, "user_id", None)
    is_owner = owner_id is not None and int(owner_id) == int(scope.effective_user_id)
    admin_unimpersonated = scope.is_admin_view and (
        scope.as_user is None or scope.as_user == scope.actor_user_id
    )
    if not is_owner and not admin_unimpersonated:
        if is_protected_shared_agent_asset(relative_path, workspace_dir=ws_dir):
            return False
        if is_protected_shared_workspace_path(None, relative_path, workspace_dir=ws_dir):
            return False
    candidate = ws_dir / relative_path
    try:
        real = Path(os.path.realpath(os.fspath(candidate)))
        real_ws = Path(os.path.realpath(os.fspath(ws_dir)))
        if real != real_ws and not str(real).startswith(str(real_ws) + os.sep):
            return False
        if (
            not is_owner
            and not admin_unimpersonated
            and is_protected_shared_workspace_path(None, str(real), workspace_dir=real_ws)
        ):
            return False
    except (OSError, ValueError):
        return False
    return True


def _cheap_raw_may_match(raw: str, plan: QueryPlan) -> bool:
    """Skip JSON parse only when a miss is certain after unescape/normalize."""
    haystacks = [raw, raw.replace("\\/", "/")]
    if _UNICODE_ESCAPE_RE.search(raw) or "\\u" in raw:
        return True
    folded = [normalize_text(item) for item in haystacks]
    for seg in plan.segments:
        needle = normalize_text(seg)
        if not needle:
            continue
        if not any(needle in item or needle in item.replace("\\\\", "\\") for item in folded):
            return "\\" in raw
    return True


def file_tier(path: str, plan: QueryPlan) -> str | None:
    segs = plan.segments
    if not segs:
        return None
    norm_path = normalize_text(path.replace("\\", "/"))
    name = normalize_text(Path(path).name)
    suffix = Path(path).suffix
    norm_ext = normalize_text(suffix[1:] if suffix.startswith(".") else suffix)
    query = plan.normalized

    def term_hits(seg: str) -> bool:
        bare = seg[1:] if seg.startswith(".") else seg
        if not bare:
            return seg in name or seg in norm_path
        return (
            seg in name or seg in norm_path or (bool(norm_ext) and bare == norm_ext) or bare in name
        )

    if not all(term_hits(seg) for seg in segs):
        return None
    if query == name:
        return "filename"
    query_ext = query[1:] if query.startswith(".") else query
    if norm_ext and query_ext and (query_ext == norm_ext or query == f".{norm_ext}"):
        return "extension"
    if all(
        (seg in name) or (bool(norm_ext) and bool(seg.lstrip(".")) and seg.lstrip(".") == norm_ext)
        for seg in segs
    ):
        return "filename_substr"
    if all(
        (seg in norm_path)
        or (bool(norm_ext) and bool(seg.lstrip(".")) and seg.lstrip(".") == norm_ext)
        for seg in segs
    ):
        return "path_substr"
    return None


def _highlights_for_name(
    filename: str, plan: QueryPlan, text_api: SearchTextApi
) -> tuple[SearchHighlightSpan, ...]:
    norm, mapping = text_api.normalize_with_map(filename)
    spans: list[SearchHighlightSpan] = []
    for seg in plan.segments:
        needle = normalize_text(seg)
        idx = norm.find(needle)
        if idx < 0:
            continue
        start, end = mapped_span(mapping, idx, idx + len(needle), len(filename))
        spans.append(SearchHighlightSpan(start=start, end=end))
    return tuple(spans)


class FilePosition(NamedTuple):
    tier: int
    last_active: int
    thread_id: str
    producer: str
    path: str


def parse_file_after(after: dict[str, Any]) -> FilePosition | None:
    try:
        tier = int(after["tier"])
        last_active = int(after["last_active"])
    except (KeyError, TypeError, ValueError, OverflowError):
        return None
    if not (_INT64_MIN <= last_active <= _INT64_MAX) or tier not in _FILE_TIER_RANK.values():
        return None
    thread_id = after.get("thread_id")
    producer = after.get("producer")
    path = after.get("path")
    if (
        not isinstance(thread_id, str)
        or not isinstance(producer, str)
        or not isinstance(path, str)
        or "\x00" in thread_id
        or "\x00" in producer
        or "\x00" in path
    ):
        return None
    return FilePosition(tier, last_active, thread_id, producer, path)


def _file_candidates(
    thread: ArtifactThread, plan: QueryPlan, cache: FileAccessCache
) -> list[tuple[str, str, int]]:
    """Within each thread, order by producer then path and dedupe aliases."""
    if not _cheap_raw_may_match(thread.artifacts, plan):
        return []
    candidates: set[tuple[str, str, int]] = set()
    for artifact in parse_thread_artifacts(thread.artifacts):
        producer = artifact.agent_id or thread.agent_id
        path = _artifact_relative_path(artifact.path, producer_id=producer, cache=cache)
        if path is not None and (tier := file_tier(path, plan)) is not None:
            candidates.add((producer, path, _FILE_TIER_RANK[tier]))
    return sorted(candidates)


def page_visible_files(
    services: Any,
    *,
    scope: SearchScopeFilter,
    plan: QueryPlan,
    limit: int,
    after: FilePosition | None,
    text_api: SearchTextApi,
) -> tuple[list[FileHitItem], FilePosition | None]:
    """Scan each visible thread at most once, keeping at most limit+1 hits per tier."""
    db = services.repos.db
    agent_ids = None if scope.visible_agent_ids is None else sorted(scope.visible_agent_ids)
    cache = FileAccessCache(services, scope)
    first = after.tier if after else 0
    pivot = (after.last_active, after.thread_id) if after else None

    def scan(
        min_rank: int,
        start: tuple[int, str] | None,
        stop: tuple[int, str] | None,
    ) -> list[list[FileHitItem]]:
        buckets: list[list[FileHitItem]] = [[] for _ in _FILE_TIER_RANK]
        boundary = start
        inclusive = start is not None
        while True:
            with read_snapshot(db) as conn:
                batch = list_artifact_thread_batch(
                    conn,
                    effective_user_id=scope.effective_user_id,
                    agent_ids=agent_ids,
                    thread_id=scope.thread_id,
                    after=boundary,
                    inclusive=inclusive,
                    before=stop,
                    limit=_ARTIFACT_BATCH,
                )
            for thread in batch:
                if not thread_in_scope(thread, scope):
                    continue
                for producer, path, rank in _file_candidates(thread, plan, cache):
                    if rank < min_rank or len(buckets[rank]) > limit:
                        continue
                    if (
                        after
                        and rank == first
                        and (thread.last_active, thread.thread_id) == pivot
                        and (producer, path) <= (after.producer, after.path)
                    ):
                        continue
                    if not file_path_allowed(
                        services,
                        producer_agent_id=producer,
                        relative_path=path,
                        scope=scope,
                        cache=cache,
                    ):
                        continue
                    filename = Path(path).name
                    buckets[rank].append(
                        FileHitItem(
                            thread_id=thread.thread_id,
                            agent_id=thread.agent_id,
                            producer_agent_id=producer,
                            producer_agent_name=getattr(cache.agent(producer), "name", None),
                            title=thread.title,
                            filename=filename,
                            relative_path=path,
                            last_active=thread.last_active,
                            highlights=_highlights_for_name(filename, plan, text_api),
                        )
                    )
                    if len(buckets[min_rank]) > limit:
                        return buckets
            if len(batch) < _ARTIFACT_BATCH:
                return buckets
            boundary = (batch[-1].last_active, batch[-1].thread_id)
            inclusive = False

    # Start at the cursor thread, which may have more files. Earlier threads
    # can only contribute to lower tiers. Visit that disjoint prefix only if
    # the current tier runs out, and place its newer hits before the suffix.
    buckets = scan(first, pivot, None)
    if pivot and len(buckets[first]) <= limit and first + 1 < len(buckets):
        prefix = scan(first + 1, None, pivot)
        for rank in range(first + 1, len(buckets)):
            buckets[rank] = prefix[rank] + buckets[rank]

    ordered = [(rank, hit) for rank, hits in enumerate(buckets) for hit in hits]
    page = [hit for _, hit in ordered[:limit]]
    if len(ordered) <= limit:
        return page, None
    rank, last = ordered[limit - 1]
    return page, FilePosition(
        rank, last.last_active, last.thread_id, last.producer_agent_id, last.relative_path
    )
