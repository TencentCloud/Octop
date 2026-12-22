"""On-demand file search over currently visible ``threads.artifacts``."""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any

from octop.infra.agents.security.shared_asset_guard import (
    is_protected_shared_agent_asset,
    is_protected_shared_workspace_path,
)
from octop.infra.agents.settings.profile import parse_config_json
from octop.infra.agents.workspace.dir import resolve_workspace_host_path
from octop.infra.search.contracts import FileHitItem, SearchHighlightSpan, SearchScopeFilter
from octop.infra.search.query_plan import QueryPlan, nfkc_fold
from octop.infra.search.scope import thread_in_scope
from octop.infra.search.snapshot import list_artifact_thread_batch, read_snapshot
from octop.infra.utils.thread_artifact import parse_thread_artifacts

_FILE_TIER_RANK = {
    "filename": 0,
    "extension": 1,
    "filename_substr": 2,
    "path_substr": 3,
}
_UNICODE_ESCAPE_RE = re.compile(r"\\u[0-9a-fA-F]{4}")
_ARTIFACT_BATCH = 100


def safe_relative_path(path: str) -> str | None:
    raw = (path or "").strip().replace("\\", "/")
    if not raw:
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


def _workspace_dir_for_agent(services: Any, agent_id: str) -> Path | None:
    row = services.repos.agent_repo.get(agent_id)
    if row is None:
        return None
    cfg = parse_config_json(getattr(row, "config_json", None))
    raw = cfg.get("workspace_dir")
    if isinstance(raw, str) and raw.strip():
        try:
            return resolve_workspace_host_path(raw, cfg)
        except (OSError, ValueError):
            return None
    paths = getattr(services, "paths", None)
    root = getattr(paths, "root", None)
    if isinstance(root, Path):
        return root / "agents" / agent_id
    return None


def file_path_allowed(
    services: Any,
    *,
    producer_agent_id: str,
    relative_path: str,
    scope: SearchScopeFilter,
) -> bool:
    visible = scope.visible_agent_ids
    if visible is not None and producer_agent_id not in visible:
        producer = services.repos.agent_repo.get(producer_agent_id)
        if producer is None:
            return False
        # Recheck live visibility; the precomputed set can lag a revoke.
        from octop.infra.search.scope import list_visible_agent_ids, load_actor_user

        viewer = load_actor_user(services, scope.actor_user_id)
        live = list_visible_agent_ids(services, viewer=viewer, as_user=scope.as_user)
        if producer_agent_id not in live:
            return False
    producer = services.repos.agent_repo.get(producer_agent_id)
    if producer is None:
        return False
    ws_dir = _workspace_dir_for_agent(services, producer_agent_id)
    owner_id = getattr(producer, "user_id", None)
    is_owner = owner_id is not None and int(owner_id) == int(scope.effective_user_id)
    admin_unimpersonated = scope.is_admin_view and (
        scope.as_user is None or scope.as_user == scope.actor_user_id
    )
    if not is_owner and not admin_unimpersonated:
        if is_protected_shared_agent_asset(relative_path, workspace_dir=ws_dir):
            return False
        if ws_dir is not None and is_protected_shared_workspace_path(
            None, relative_path, workspace_dir=ws_dir
        ):
            return False
    if ws_dir is None:
        return True
    candidate = ws_dir / relative_path
    try:
        if candidate.exists() or candidate.is_symlink():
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
    except OSError:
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
            # JSON may still hide the token behind escapes we did not decode.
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
        return seg in name or seg in norm_path or bare == norm_ext or bare in name

    if not all(term_hits(seg) for seg in segs):
        return None
    if query == name:
        return "filename"
    query_ext = query[1:] if query.startswith(".") else query
    if query_ext == norm_ext or query == f".{norm_ext}":
        return "extension"
    if all((seg in name) or (seg.lstrip(".") == norm_ext) for seg in segs):
        return "filename_substr"
    if all(seg in norm_path or seg.lstrip(".") == norm_ext for seg in segs):
        return "path_substr"
    return None


def _highlights_for_name(filename: str, plan: QueryPlan) -> tuple[SearchHighlightSpan, ...]:
    folded = nfkc_fold(filename)
    spans: list[SearchHighlightSpan] = []
    for seg in plan.segments:
        needle = nfkc_fold(seg)
        idx = folded.find(needle)
        if idx < 0:
            continue
        # Highlights are counted on the display filename, not the folded copy.
        display_idx = filename.casefold().find(seg.casefold())
        if display_idx < 0:
            display_idx = idx
        spans.append(SearchHighlightSpan(start=display_idx, end=display_idx + len(seg)))
    return tuple(spans)


def _sort_key(item: tuple[int, int, str, str, str, FileHitItem]) -> tuple[Any, ...]:
    tier, last_active, thread_id, producer, path, _hit = item
    return (tier, -last_active, tuple(-ord(ch) for ch in thread_id), producer, path)


def collect_file_hits(
    services: Any,
    *,
    scope: SearchScopeFilter,
    plan: QueryPlan,
) -> list[FileHitItem]:
    db = services.repos.db
    agent_ids = None if scope.visible_agent_ids is None else sorted(scope.visible_agent_ids)
    ranked: list[tuple[int, int, str, str, str, FileHitItem]] = []
    after: tuple[int, str] | None = None
    while True:
        with read_snapshot(db) as conn:
            batch = list_artifact_thread_batch(
                conn,
                effective_user_id=scope.effective_user_id,
                agent_ids=agent_ids,
                thread_id=scope.thread_id,
                after=after,
                limit=_ARTIFACT_BATCH,
            )
        if not batch:
            break
        for thread_id, agent_id, last_active, raw, user_id, contributed in batch:
            thread = services.repos.thread_repo.get(thread_id)
            if thread is None or not thread_in_scope(thread, scope):
                continue
            if raw is None:
                continue
            if not _cheap_raw_may_match(raw, plan):
                continue
            for artifact in parse_thread_artifacts(raw):
                rel = safe_relative_path(artifact.path)
                if rel is None:
                    continue
                producer = artifact.agent_id or agent_id
                if not file_path_allowed(
                    services,
                    producer_agent_id=producer,
                    relative_path=rel,
                    scope=scope,
                ):
                    continue
                tier = file_tier(rel, plan)
                if tier is None:
                    continue
                filename = Path(rel).name
                hit = FileHitItem(
                    thread_id=thread_id,
                    agent_id=agent_id,
                    producer_agent_id=producer,
                    title=thread.title,
                    filename=filename,
                    relative_path=rel,
                    last_active=last_active,
                    highlights=_highlights_for_name(filename, plan),
                )
                ranked.append(
                    (
                        _FILE_TIER_RANK[tier],
                        last_active,
                        thread_id,
                        producer,
                        rel,
                        hit,
                    )
                )
            del user_id, contributed
        if len(batch) < _ARTIFACT_BATCH:
            break
        after = (batch[-1][2], batch[-1][0])
    ranked.sort(key=_sort_key)
    # Deduplicate identical producer+path within a thread after ranking.
    seen: set[tuple[str, str, str]] = set()
    out: list[FileHitItem] = []
    for _tier, _la, thread_id, producer, path, hit in ranked:
        key = (thread_id, producer, path)
        if key in seen:
            continue
        seen.add(key)
        out.append(hit)
    return out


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
            key = (
                rank,
                -hit.last_active,
                tuple(-ord(ch) for ch in hit.thread_id),
                hit.producer_agent_id,
                hit.relative_path,
            )
            cursor_key = (
                int(after.get("tier", 99)),
                -int(after.get("last_active", 0)),
                tuple(-ord(ch) for ch in str(after.get("thread_id", ""))),
                str(after.get("producer", "")),
                str(after.get("path", "")),
            )
            if key > cursor_key:
                start = index
                break
        else:
            return [], None
    page = hits[start : start + limit]
    nxt = page[-1] if page and start + limit < len(hits) else None
    return page, nxt
