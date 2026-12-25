"""On-demand file search over currently visible ``threads.artifacts``."""

from __future__ import annotations

import contextlib
import os
import re
from pathlib import Path
from typing import Any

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
from octop.infra.search.query_plan import QueryPlan, nfkc_fold
from octop.infra.search.snapshot import list_artifact_thread_batch, read_snapshot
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


class _DescText:
    """Sort text in SQL ``DESC`` order, including prefix ids such as ``a``/``aa``."""

    __slots__ = ("value",)

    def __init__(self, value: str) -> None:
        self.value = value

    def __lt__(self, other: object) -> bool:
        if not isinstance(other, _DescText):
            return NotImplemented
        return self.value > other.value

    def __eq__(self, other: object) -> bool:
        return isinstance(other, _DescText) and self.value == other.value

    def __le__(self, other: object) -> bool:
        if not isinstance(other, _DescText):
            return NotImplemented
        return self.value >= other.value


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
    folded = [nfkc_fold(item) for item in haystacks]
    for seg in plan.segments:
        needle = nfkc_fold(seg)
        if not needle:
            continue
        if not any(needle in item or needle in item.replace("\\\\", "\\") for item in folded):
            return "\\" in raw
    return True


def file_tier(path: str, plan: QueryPlan) -> str | None:
    segs = plan.segments
    if not segs:
        return None
    norm_path = nfkc_fold(path.replace("\\", "/"))
    name = nfkc_fold(Path(path).name)
    suffix = Path(path).suffix
    norm_ext = nfkc_fold(suffix[1:] if suffix.startswith(".") else suffix)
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


def _map_index(mapping: list[int], norm_index: int, display_len: int) -> int:
    if not mapping:
        return min(max(norm_index, 0), display_len)
    if norm_index <= 0:
        return mapping[0]
    if norm_index >= len(mapping):
        return display_len
    return mapping[norm_index]


def _map_end(mapping: list[int], norm_end: int, display_len: int) -> int:
    if not mapping:
        return min(max(norm_end, 0), display_len)
    if norm_end <= 0:
        return 0
    if norm_end >= len(mapping):
        return display_len
    return mapping[norm_end]


def _highlights_for_name(
    filename: str, plan: QueryPlan, text_api: SearchTextApi | None
) -> tuple[SearchHighlightSpan, ...]:
    if text_api is not None:
        norm, mapping = text_api.normalize_with_map(filename)
    else:
        norm = nfkc_fold(filename)
        mapping = list(range(len(filename)))
    spans: list[SearchHighlightSpan] = []
    for seg in plan.segments:
        needle = nfkc_fold(seg)
        idx = norm.find(needle)
        if idx < 0:
            continue
        start = _map_index(mapping, idx, len(filename))
        end = _map_end(mapping, idx + len(needle), len(filename))
        if end < start:
            end = start
        spans.append(SearchHighlightSpan(start=start, end=end))
    return tuple(spans)


def parse_file_after(after: dict[str, Any]) -> tuple[int, tuple[Any, ...]] | None:
    try:
        tier = int(after.get("tier", 0))
        last_active = int(after.get("last_active", 0))
    except (TypeError, ValueError):
        return None
    if not (_INT64_MIN <= last_active <= _INT64_MAX) or not (0 <= tier <= 3):
        return None
    thread_id = after.get("thread_id", "")
    producer = after.get("producer", "")
    path = after.get("path", "")
    if (
        not isinstance(thread_id, str)
        or not isinstance(producer, str)
        or not isinstance(path, str)
        or "\x00" in thread_id
        or "\x00" in producer
        or "\x00" in path
    ):
        return None
    return tier, file_sort_key(
        tier=tier,
        last_active=last_active,
        thread_id=thread_id,
        producer=producer,
        path=path,
    )


def file_sort_key(
    *,
    tier: int,
    last_active: int,
    thread_id: str,
    producer: str,
    path: str,
) -> tuple[Any, ...]:
    return (tier, -last_active, _DescText(thread_id), producer, path)


def _thread_visible_row(
    *,
    thread_id: str,
    agent_id: str,
    user_id: int,
    contributed: bool,
    scope: SearchScopeFilter,
) -> bool:
    visible = scope.visible_agent_ids
    if visible is not None and agent_id not in visible:
        return False
    if scope.agent_id is not None and agent_id != scope.agent_id:
        return False
    if scope.thread_id is not None and thread_id != scope.thread_id:
        return False
    return user_id == scope.effective_user_id or contributed


def _hits_for_thread(
    *,
    services: Any,
    scope: SearchScopeFilter,
    plan: QueryPlan,
    cache: FileAccessCache,
    text_api: SearchTextApi | None,
    thread_id: str,
    agent_id: str,
    last_active: int,
    raw: str | None,
    user_id: int,
    contributed: bool,
    title: str | None,
    tier_name: str,
) -> list[FileHitItem]:
    if raw is None:
        return []
    if not _thread_visible_row(
        thread_id=thread_id,
        agent_id=agent_id,
        user_id=user_id,
        contributed=contributed,
        scope=scope,
    ):
        return []
    if not _cheap_raw_may_match(raw, plan):
        return []
    hits: list[FileHitItem] = []
    seen: set[tuple[str, str]] = set()
    for artifact in parse_thread_artifacts(raw):
        producer_id = artifact.agent_id or agent_id
        rel = _artifact_relative_path(
            artifact.path,
            producer_id=producer_id,
            cache=cache,
        )
        if rel is None:
            continue
        if file_tier(rel, plan) != tier_name:
            continue
        if not file_path_allowed(
            services,
            producer_agent_id=producer_id,
            relative_path=rel,
            scope=scope,
            cache=cache,
        ):
            continue
        key = (producer_id, rel)
        if key in seen:
            continue
        seen.add(key)
        filename = Path(rel).name
        producer = cache.agent(producer_id)
        hits.append(
            FileHitItem(
                thread_id=thread_id,
                agent_id=agent_id,
                producer_agent_id=producer_id,
                producer_agent_name=getattr(producer, "name", None),
                title=title,
                filename=filename,
                relative_path=rel,
                last_active=last_active,
                highlights=_highlights_for_name(filename, plan, text_api),
            )
        )
    hits.sort(key=lambda item: (item.producer_agent_id, item.relative_path))
    return hits


def page_visible_files(
    services: Any,
    *,
    scope: SearchScopeFilter,
    plan: QueryPlan,
    limit: int,
    after: dict[str, Any] | None,
    text_api: SearchTextApi | None = None,
) -> tuple[list[FileHitItem], FileHitItem | None, bool]:
    """Page file hits in global tier order without collecting the full match set."""
    db = services.repos.db
    agent_ids = None if scope.visible_agent_ids is None else sorted(scope.visible_agent_ids)
    cache = FileAccessCache(services, scope)
    start_tier = 0
    resume_key: tuple[Any, ...] | None = None
    if after is not None:
        parsed = parse_file_after(after)
        if parsed is None:
            return [], None, False
        start_tier, resume_key = parsed
    page: list[FileHitItem] = []
    last_emitted: FileHitItem | None = None
    more = False
    tier_names = ("filename", "extension", "filename_substr", "path_substr")
    for rank, tier_name in enumerate(tier_names):
        if rank < start_tier:
            continue
        thread_after: tuple[int, str] | None = None
        while True:
            with read_snapshot(db) as conn:
                batch = list_artifact_thread_batch(
                    conn,
                    effective_user_id=scope.effective_user_id,
                    agent_ids=agent_ids,
                    thread_id=scope.thread_id,
                    after=thread_after,
                    limit=_ARTIFACT_BATCH,
                )
            if not batch:
                break
            for thread_id, agent_id, last_active, raw, user_id, contributed, title in batch:
                hits = _hits_for_thread(
                    services=services,
                    scope=scope,
                    plan=plan,
                    cache=cache,
                    text_api=text_api,
                    thread_id=thread_id,
                    agent_id=agent_id,
                    last_active=last_active,
                    raw=raw,
                    user_id=user_id,
                    contributed=contributed,
                    title=title,
                    tier_name=tier_name,
                )
                for hit in hits:
                    key = file_sort_key(
                        tier=rank,
                        last_active=hit.last_active,
                        thread_id=hit.thread_id,
                        producer=hit.producer_agent_id,
                        path=hit.relative_path,
                    )
                    if resume_key is not None and key <= resume_key:
                        continue
                    if len(page) >= limit:
                        more = True
                        return page, last_emitted, more
                    page.append(hit)
                    last_emitted = hit
            if len(batch) < _ARTIFACT_BATCH:
                break
            thread_after = (batch[-1][2], batch[-1][0])
        resume_key = None
    return page, last_emitted if more else None, more


def collect_file_hits(
    services: Any,
    *,
    scope: SearchScopeFilter,
    plan: QueryPlan,
    text_api: SearchTextApi | None = None,
) -> list[FileHitItem]:
    hits, _nxt, _more = page_visible_files(
        services,
        scope=scope,
        plan=plan,
        limit=10_000,
        after=None,
        text_api=text_api,
    )
    return hits


def page_file_hits(
    hits: list[FileHitItem],
    *,
    limit: int,
    after: dict[str, Any] | None,
    plan: QueryPlan,
) -> tuple[list[FileHitItem], FileHitItem | None]:
    start = 0
    if after is not None:
        for index, hit in enumerate(hits):
            tier = file_tier(hit.relative_path, plan)
            rank = _FILE_TIER_RANK.get(tier or "", 99)
            key = file_sort_key(
                tier=rank,
                last_active=hit.last_active,
                thread_id=hit.thread_id,
                producer=hit.producer_agent_id,
                path=hit.relative_path,
            )
            parsed = parse_file_after(after)
            if parsed is None:
                return [], None
            _tier, cursor_key = parsed
            if key > cursor_key:
                start = index
                break
        else:
            return [], None
    page = hits[start : start + limit]
    nxt = page[-1] if page and start + limit < len(hits) else None
    return page, nxt
