"""Dashboard thread list/history REST APIs."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse, Response
from langchain_core.messages import messages_from_dict

from octop.api.common.agent import agent_is_shared, require_agent_row
from octop.api.common.agent_workspace import resolve_agent_workspace_dir
from octop.api.deps import current_user, get_server
from octop.api.routers.chat.models import (
    ForkThreadBody,
    RebindSessionBody,
    RenameThreadBody,
    SetThreadExpertBody,
)
from octop.api.routers.chat.serialize import (
    _HISTORY_DATA_ERRORS,
    HISTORY_DEFAULT_LIMIT,
    _alias_managed_file_delivery,
    _backfill_thread_projection,
    _clamp_history_limit,
    _enrich_history_tool_media,
    _HistoryPage,
    _load_projected_thread_messages,
    _load_thread_messages_from_sessions,
    _sanitize_surrogate_values,
    _serialize_history_message,
)
from octop.i18n import error_message
from octop.infra.agents.security.hitl_session import parse_hitl_session_policy
from octop.infra.agents.threads.artifact import thread_artifacts_payload
from octop.infra.agents.threads.context_breakdown import SEGMENT_KEYS, compute_context_breakdown
from octop.infra.agents.threads.fork import fork_dashboard_thread
from octop.infra.agents.workspace.dir import agent_facing_workspace_dir_from_config
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.hitl.coordinator import pending_hitl_payload
from octop.infra.gateway.threads import ThreadRegistry, thread_row_has_messages, thread_visible_to
from octop.infra.history.trajectory.service import TrajectoryService
from octop.infra.utils.locale import resolve_request_locale

router = APIRouter()
logger = logging.getLogger(__name__)


def _agent_is_busy(server: Any, agent_id: str) -> bool:
    checker = getattr(server.app_runtime.agent_registry, "is_agent_active", None)
    return callable(checker) and checker(agent_id) is True


def _agent_config(server: Any, agent_id: str) -> dict[str, Any]:
    repo = getattr(getattr(server, "services", None), "agent_repo", None)
    get = getattr(repo, "get", None)
    if not callable(get):
        return {}
    row = get(agent_id)
    if row is None:
        return {}
    from octop.infra.agents.settings.profile import parse_config_json

    config = parse_config_json(getattr(row, "config_json", None))
    kind = getattr(row, "kind", None)
    if isinstance(kind, str):
        config = {**config, "kind": kind}
    return config


def _managed_yolo_default(server: Any, agent_id: str) -> bool:
    from octop.infra.agents.managed import read_managed_permission_mode

    return read_managed_permission_mode(_agent_config(server, agent_id)) == "yolo"


def _listed_session_mode(config: dict[str, Any], row: Any) -> str | None:
    from octop.infra.agents.acp.session_modes import resolve_managed_session_mode

    if config.get("kind") != "managed":
        return None
    mode = resolve_managed_session_mode(
        stored=getattr(row, "conversation_mode", None),
        config=config,
    )
    return mode or None


def _session_mode_payload(server: Any, agent_id: str, row: Any) -> str | None:
    from octop.infra.agents.acp.session_modes import resolve_managed_session_mode

    config = _agent_config(server, agent_id)
    if config.get("kind") != "managed":
        return None
    mode = resolve_managed_session_mode(
        stored=getattr(row, "conversation_mode", None),
        config=config,
    )
    return mode or None


def _hitl_policy_payload(row: Any, *, default_yolo: bool = False) -> dict[str, Any]:
    raw = getattr(row, "hitl_policy", None)
    if isinstance(raw, str) and raw.strip():
        return parse_hitl_session_policy(raw).to_dict()
    if default_yolo:
        return {"mode": "allow_all"}
    return {"mode": "ask"}


def _message_author_profile(server: Any, user_id: int) -> dict[str, Any] | None:
    """Name and portrait for one sender. Skips mocks and missing accounts."""
    repo = getattr(getattr(server, "services", None), "user_repo", None)
    get = getattr(repo, "get", None)
    if not callable(get):
        return None
    row = get(user_id)
    username = getattr(row, "username", None)
    if not isinstance(username, str) or not username:
        return None
    from octop.infra.users.profile_avatar import profile_avatar_url  # noqa: PLC0415

    avatars = getattr(getattr(server, "services", None), "avatars", None)
    avatar_url = None
    if callable(avatars):
        avatar_url = profile_avatar_url(
            avatars("user"),
            str(user_id),
            f"/api/users/{user_id}/avatar",
        )
    display_name = getattr(row, "display_name", None)
    icon = getattr(row, "avatar_icon", None)
    return {
        "user_id": user_id,
        "display_name": display_name if isinstance(display_name, str) else "",
        "username": username,
        "avatar_icon": icon if isinstance(icon, str) and icon else None,
        "avatar_url": avatar_url,
    }


def _attach_message_authors(
    server: Any, messages: list[dict[str, Any]], *, owner_user_id: int
) -> None:
    """Fill each user turn with who asked it.

    Turns written before this stamp belong to the thread owner. Later turns
    keep the person who actually sent them, so a shared conversation can show
    a different head for each person.
    """
    if not isinstance(owner_user_id, int) or owner_user_id <= 0:
        return
    needed: set[int] = set()
    for item in messages:
        if item.get("role") != "user":
            continue
        author_id = item.get("author_user_id")
        if not isinstance(author_id, int) or author_id <= 0:
            author_id = owner_user_id
            item["author_user_id"] = author_id
        needed.add(author_id)
    profiles = {user_id: _message_author_profile(server, user_id) for user_id in needed}
    for item in messages:
        if item.get("role") != "user":
            continue
        raw_author = item.get("author_user_id")
        profile = profiles.get(raw_author) if isinstance(raw_author, int) else None
        if profile is not None:
            item["author"] = profile


def _history_migration_payload(server: Any, *, agent_id: str, user_id: int) -> dict[str, Any]:
    repo = server.services.thread_message_repo
    summary = repo.migration_summary(
        agent_id=agent_id,
        user_id=user_id,
    )
    queue = server.app_runtime.gateway.history_backfill
    processing = any(
        queue.contains(thread_id)
        for thread_id in repo.migration_active_thread_ids(agent_id=agent_id, user_id=user_id)
    )
    agent_busy = _agent_is_busy(server, agent_id)
    return {
        "remaining": summary.remaining,
        "pending": summary.pending,
        "queued": summary.queued,
        "running": summary.running,
        "failed": summary.failed,
        "processing": processing,
        "agent_busy": agent_busy,
        "can_start": (summary.remaining > 0 and queue.available_slots > 0 and not agent_busy),
    }


def _is_project_runtime(server: Any, agent_id: str) -> bool:
    from octop.infra.agents.project_runtime import is_project_runtime_id  # noqa: PLC0415

    ws_repo = getattr(getattr(server, "services", None), "workspace_repo", None)
    return is_project_runtime_id(agent_id, ws_repo)


def _require_runtime_access(
    server: Any,
    agent_id: str,
    user: Any,
    as_user: int | None,
) -> Any:
    from octop.infra.agents.project_runtime import (  # noqa: PLC0415
        is_ungrouped_runtime_id,
        require_ungrouped_runtime_access,
    )

    if is_ungrouped_runtime_id(agent_id):
        effective_uid = as_user if as_user is not None else user.id
        require_ungrouped_runtime_access(agent_id, user_id=effective_uid)
        return None
    if _is_project_runtime(server, agent_id):
        from octop.api.common.project_workspace import require_user_workspace  # noqa: PLC0415

        effective_uid = as_user if as_user is not None else user.id
        return require_user_workspace(agent_id, user_id=effective_uid, server=server)
    return require_agent_row(agent_id, user=user, as_user=as_user, server=server)


def _agent_facing_workspace_dir(server: Any, agent_id: str) -> Path:
    """Agent-visible workspace_dir for artifact path joins (not host root_dir map)."""
    from octop.infra.agents.project_runtime import is_ungrouped_runtime_id  # noqa: PLC0415

    if is_ungrouped_runtime_id(agent_id):
        return Path(server.services.paths.project_data_dir(agent_id))
    if _is_project_runtime(server, agent_id):
        ws_repo = getattr(getattr(server, "services", None), "workspace_repo", None)
        ws_row = ws_repo.get(agent_id) if ws_repo is not None else None
        if ws_row is not None:
            return Path(ws_row.path)
    registry = getattr(getattr(server, "app_runtime", None), "agent_registry", None)
    if registry is not None and hasattr(registry, "get_config"):
        facing = agent_facing_workspace_dir_from_config(registry.get_config(agent_id))
        if facing:
            return Path(facing)
    return resolve_agent_workspace_dir(server, agent_id)


def _require_thread(
    server: Any,
    agent_id: str,
    thread_id: str,
    user: Any,
    as_user: int | None,
    *,
    write: bool = False,
) -> Any:
    """Load a thread the caller may open.

    ``write`` is the owner's management actions (rename, delete, fork, contribute).
    A contributed thread stays readable and continuable by anyone who can open the expert.
    """
    _require_runtime_access(server, agent_id, user, as_user)
    row = server.app_runtime.gateway.thread_registry.get_thread(thread_id)
    if row is None or row.agent_id != agent_id:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"thread {thread_id!r} not found")
    effective_uid = as_user if as_user is not None else user.id
    if write:
        if row.user_id != effective_uid:
            raise OctopError(ErrorCode.FORBIDDEN, "thread not owned by user")
    elif not thread_visible_to(row, effective_uid):
        raise OctopError(ErrorCode.FORBIDDEN, "thread not owned by user")
    return row


@router.get("/workspaces/{workspace_id}/threads", summary="List project workspace threads")
async def list_workspace_threads(
    workspace_id: str,
    limit: int = 50,
    archived: Literal["active", "archived", "all"] = Query(default="active"),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    return await list_threads(
        agent_id=workspace_id,
        limit=limit,
        archived=archived,
        as_user=None,
        user=user,
        server=server,
    )


@router.get("/agents/{agent_id}/threads", summary="List threads")
async def list_threads(
    agent_id: str,
    limit: int = 50,
    archived: Literal["active", "archived", "all"] = Query(default="active"),
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    """List conversation threads for an agent, including which thread is active for this user.

    ``turn_active`` is true while a turn is still streaming; ``awaiting_user``
    is true when the thread is paused on a HITL approval or question.
    """
    _require_runtime_access(server, agent_id, user, as_user)
    thread_registry = server.app_runtime.gateway.thread_registry
    effective_uid = as_user if as_user is not None else user.id
    rows = thread_registry.list_visible_threads(
        agent_id=agent_id,
        user_id=effective_uid,
        limit=limit,
        archived=archived,
    )
    bound = thread_registry.get_bound_thread_id(
        ThreadRegistry.dashboard_key(agent_id=agent_id, user_id=effective_uid)
    )
    workspace_dir = await asyncio.to_thread(_agent_facing_workspace_dir, server, agent_id)
    hub = server.app_runtime.gateway.ws_hub
    hitl_store = server.app_runtime.gateway.processor.hitl_coordinator.store
    awaiting_ids = hitl_store.pending_thread_ids(agent_id=agent_id, user_id=effective_uid)
    shared_awaiting_ids = hitl_store.pending_thread_ids(
        agent_id=agent_id, user_id=effective_uid, any_user=True
    )
    # title / last_active 只能说明「建过会话」，不能说明「有内容」：
    # 有些 thread 有标题但从未落过消息，点开就是空白。这里补一次真实计数。
    message_repo = server.services.thread_message_repo
    ids_with_messages = message_repo.threads_with_messages([r.thread_id for r in rows])
    unread = thread_registry.unread_counts_for_threads([r.thread_id for r in rows])
    default_yolo = _managed_yolo_default(server, agent_id)
    agent_config = _agent_config(server, agent_id)

    def _has_messages(row: Any) -> bool:
        if not thread_row_has_messages(row):
            return False
        if row.thread_id in ids_with_messages:
            return True
        # 投影还没 ready 时消息可能仍在 checkpoint，不能断言为空
        return bool(message_repo.projection_status(row.thread_id) != "ready")

    return [
        {
            "thread_id": r.thread_id,
            "title": r.title,
            "channel_type": r.channel_type,
            "session_key": r.session_key,
            "last_active": r.last_active,
            "created_at": r.created_at,
            "is_active": r.thread_id == bound,
            "has_messages": _has_messages(r),
            "pinned": r.pinned,
            "archived": r.archived,
            "archived_at": r.archived_at,
            "unread_count": int(unread.get(r.thread_id, 0)),
            "contributed": bool(r.contributed),
            "owned": r.user_id == effective_uid,
            "model_ref": r.model_ref,
            "reasoning_mode": r.reasoning_mode,
            "reasoning_effort": r.reasoning_effort,
            "conversation_mode": r.conversation_mode or "craft",
            "session_mode": _listed_session_mode(agent_config, r),
            "pending_plan_path": r.pending_plan_path,
            "hitl_policy": _hitl_policy_payload(r, default_yolo=default_yolo),
            "last_turn": getattr(r, "last_turn", None),
            "turn_active": hub.is_turn_active(r.thread_id),
            "awaiting_user": r.thread_id
            in (shared_awaiting_ids if r.contributed else awaiting_ids),
            "workspace_id": r.workspace_id,
            "cwd": r.cwd,
            "expert_id": r.expert_id,
            **thread_artifacts_payload(
                r.artifacts,
                Path(r.cwd) if r.cwd else workspace_dir,
                default_agent_id=agent_id,
            ),
        }
        for r in rows
    ]


@router.get(
    "/agents/{agent_id}/history-migration/status",
    summary="Legacy history migration status",
)
async def get_history_migration_status(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Report old conversations awaiting the v10 dashboard history projection."""
    require_agent_row(agent_id, user=user, as_user=as_user, server=server)
    effective_uid = as_user if as_user is not None else user.id
    return _history_migration_payload(server, agent_id=agent_id, user_id=effective_uid)


@router.post(
    "/agents/{agent_id}/history-migration/start",
    summary="Start legacy history migration",
)
async def start_history_migration(
    agent_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Queue a bounded batch; the gateway decodes exactly one checkpoint at a time."""
    require_agent_row(agent_id, user=user, as_user=as_user, server=server)
    # Fail before changing persisted states when this agent is not actually available.
    await server.app_runtime.agent_registry.ensure_expert_runtime(agent_id)
    server.app_runtime.agent_registry.get_agent(agent_id)
    effective_uid = as_user if as_user is not None else user.id
    if _agent_is_busy(server, agent_id):
        return {
            **_history_migration_payload(server, agent_id=agent_id, user_id=effective_uid),
            "accepted": 0,
        }
    queue = server.app_runtime.gateway.history_backfill
    repo = server.services.thread_message_repo
    candidate_limit = queue.available_slots + queue.active_jobs
    candidates = repo.migration_candidates(
        agent_id=agent_id,
        user_id=effective_uid,
        limit=candidate_limit,
    )
    accepted = 0
    for candidate in candidates:
        if queue.contains(candidate.thread_id):
            continue

        async def _work(thread_id: str = candidate.thread_id) -> None:
            await _backfill_thread_projection(
                server,
                agent_id,
                thread_id,
                user=user,
            )

        if not queue.enqueue(candidate.thread_id, _work):
            break
        if candidate.status != "running":
            repo.mark_projection(candidate.thread_id, "queued")
        accepted += 1
    return {
        **_history_migration_payload(server, agent_id=agent_id, user_id=effective_uid),
        "accepted": accepted,
    }


@router.post("/workspaces/{workspace_id}/threads", status_code=201, summary="New project thread")
async def create_workspace_thread(
    workspace_id: str,
    rebind: bool = True,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await create_thread(
        agent_id=workspace_id,
        as_user=None,
        rebind=rebind,
        workspace_id=workspace_id,
        user=user,
        server=server,
    )


@router.post("/agents/{agent_id}/threads", status_code=201, summary="New thread")
async def create_thread(
    agent_id: str,
    as_user: int | None = None,
    rebind: bool = True,
    workspace_id: str | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Start a new conversation (/new equivalent for dashboard).

    ``rebind=false`` inserts a thread without moving the agent's current
    dashboard session, so an embedded panel can keep its own conversation.
    """
    from octop.infra.agents.project_runtime import is_ungrouped_runtime_id  # noqa: PLC0415

    is_ungrouped_rt = is_ungrouped_runtime_id(agent_id)
    is_project_rt = _is_project_runtime(server, agent_id)
    _require_runtime_access(server, agent_id, user, as_user)
    effective_uid = as_user if as_user is not None else user.id
    clean_ws_id: str | None = None
    pinned_cwd: str | None = None
    target_ws_id = (workspace_id or "").strip() or (
        agent_id if (is_project_rt and not is_ungrouped_rt) else ""
    )
    if target_ws_id:
        from octop.api.common.project_workspace import (
            require_live_workspace_dir,
            validate_agent_for_workspace_dir,
        )

        ws, live_dir = require_live_workspace_dir(
            target_ws_id, user_id=effective_uid, server=server
        )
        if not is_project_rt:
            validate_agent_for_workspace_dir(
                agent_id, live_dir, user=user, server=server, as_user=as_user
            )
        clean_ws_id = ws.workspace_id
        pinned_cwd = str(live_dir)

    sk = ThreadRegistry.dashboard_key(agent_id=agent_id, user_id=effective_uid)
    registry = server.app_runtime.gateway.thread_registry
    if rebind:
        tid = await registry.reset(
            agent_id=agent_id,
            user_id=effective_uid,
            channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
            channel_subject_id=str(effective_uid),
        )
    else:
        tid = registry.create_thread(
            agent_id=agent_id,
            user_id=effective_uid,
            channel_type=ThreadRegistry.CHANNEL_DASHBOARD,
            session_key=sk,
        )
    if clean_ws_id is not None:
        server.services.thread_repo.set_workspace(tid, workspace_id=clean_ws_id, cwd=pinned_cwd)
    return {
        "thread_id": tid,
        "session_key": sk,
        "workspace_id": clean_ws_id,
        "cwd": pinned_cwd,
    }


def _parse_csv_query(raw: str | None) -> list[str] | None:
    if raw is None:
        return None
    if not raw.strip():
        return []
    return [part.strip() for part in raw.split(",") if part.strip()]


@router.get(
    "/agents/{agent_id}/threads/{thread_id}/context-usage",
    summary="Context window usage breakdown",
)
async def get_thread_context_usage(
    agent_id: str,
    thread_id: str,
    max_tokens: int = 128_000,
    input_tokens: int | None = None,
    mcp_servers: str | None = None,
    skills: str | None = None,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return persisted context-window usage for a thread (octop-harness snapshot)."""
    _require_thread(server, agent_id, thread_id, user, as_user)
    registry = server.app_runtime.agent_registry
    effective_max = registry.resolve_context_max_tokens(agent_id, fallback=max_tokens)
    breakdown = await compute_context_breakdown(
        registry,
        agent_id=agent_id,
        thread_id=thread_id,
        max_tokens=effective_max,
        input_tokens=input_tokens,
        mcp_servers=_parse_csv_query(mcp_servers),
        skills=_parse_csv_query(skills),
        usage_repo=server.services.usage_repo,
        message_repo=server.services.thread_message_repo,
    )
    return {
        "max_tokens": breakdown.max_tokens,
        "used_tokens": breakdown.used_tokens,
        "decision_saved": breakdown.decision_saved,
        "segments": [
            {"key": key, "tokens": breakdown.segments.get(key, 0)}
            for key in SEGMENT_KEYS
            if breakdown.segments.get(key, 0) > 0
        ],
    }


@router.get(
    "/agents/{agent_id}/threads/{thread_id}/history/around",
    summary="History window around a search anchor",
)
async def get_thread_history_around(
    agent_id: str,
    thread_id: str,
    anchor: str | None = None,
    direction: Literal["around", "older", "newer"] = "around",
    cursor: str | None = None,
    before: int = 10,
    after: int = 10,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return a bidirectional window around ``msg:<id>`` or ``seq:<gen>:<seq>``.

    Each row carries a stable ``anchor_key``. A rebuilt generation marks the
    previous ``seq`` anchor as ``anchor_stale``.
    """
    _require_runtime_access(server, agent_id, user, as_user)
    runtime = getattr(server, "app_runtime", None)
    service = getattr(runtime, "search_service", None) if runtime is not None else None
    if service is None:
        raise OctopError(ErrorCode.NOT_FOUND, "search service is not available")
    loop = asyncio.get_running_loop()
    result = await loop.run_in_executor(
        None,
        lambda: service.history_around(
            actor_user_id=user.id,
            agent_id=agent_id,
            thread_id=thread_id,
            anchor=anchor,
            direction=direction,
            cursor=cursor,
            before=before,
            after=after,
            as_user=as_user,
        ),
    )
    payload: dict[str, Any] = result.to_dict()
    services = getattr(server, "services", None)
    thread_repo = getattr(services, "thread_repo", None) or getattr(
        getattr(services, "repos", None), "thread_repo", None
    )
    thread_row = thread_repo.get(thread_id) if thread_repo is not None else None
    has_user_repo = getattr(services, "user_repo", None) is not None
    payload["messages"] = _serialize_around_messages(
        payload.get("messages") or [],
        user=user,
        agent_id=agent_id,
        thread_id=thread_id,
        server=server if has_user_repo else None,
        owner_user_id=getattr(thread_row, "user_id", None),
    )
    return payload


def _serialize_around_messages(
    rows: list[Any],
    *,
    user: Any,
    agent_id: str,
    thread_id: str | None = None,
    server: Any = None,
    owner_user_id: int | None = None,
) -> list[dict[str, Any]]:
    """Project stored wire messages into the dashboard history shape."""
    serialized: list[dict[str, Any]] = []
    meta: list[dict[str, Any]] = []
    page = _HistoryPage(thread_id=thread_id)
    for page_index, row in enumerate(rows):
        if not isinstance(row, dict):
            continue
        wire = row.get("message")
        if not isinstance(wire, dict):
            continue
        seq = row.get("seq")
        seq_int = seq if isinstance(seq, int) else None
        stage = "row_decode"
        try:
            message = messages_from_dict([wire])[0]
            stage = "message_serialize"
            entry = _serialize_history_message(
                message,
                user=user,
                fallback_created_at=row.get("created_at"),
                page=page,
                seq=seq_int,
            )
            if entry is None:
                continue
            entry = _sanitize_surrogate_values(entry)
        except _HISTORY_DATA_ERRORS as exc:
            page.warn(stage, type(exc), seq=seq_int, page_index=page_index)
            continue
        serialized.append(entry)
        meta.append(row)
    _alias_managed_file_delivery(serialized, page=page)
    serialized = _enrich_history_tool_media(serialized, agent_id=agent_id, page=page)
    if server is not None and isinstance(owner_user_id, int) and owner_user_id > 0:
        _attach_message_authors(server, serialized, owner_user_id=owner_user_id)
    out: list[dict[str, Any]] = []
    for row, entry in zip(meta, serialized, strict=True):
        out.append(
            {
                "anchor_key": row.get("anchor_key"),
                "seq": row.get("seq"),
                "message_id": row.get("message_id"),
                "role": entry.get("role"),
                "message": entry,
                "created_at": row.get("created_at"),
            }
        )
    return out


@router.get(
    "/workspaces/{workspace_id}/threads/{thread_id}/history",
    summary="Project thread history",
)
async def get_workspace_thread_history(
    workspace_id: str,
    thread_id: str,
    limit: int = HISTORY_DEFAULT_LIMIT,
    offset: int = 0,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await get_thread_history(
        agent_id=workspace_id,
        thread_id=thread_id,
        limit=limit,
        offset=offset,
        as_user=None,
        user=user,
        server=server,
    )


@router.get("/agents/{agent_id}/threads/{thread_id}/history", summary="Thread history")
async def get_thread_history(
    agent_id: str,
    thread_id: str,
    limit: int = HISTORY_DEFAULT_LIMIT,
    offset: int = 0,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return recent messages for a thread, including tool calls and thinking blocks.

    ``turn_active`` reports whether a turn is still streaming server-side, so a
    client that reloaded (or navigated away) can re-subscribe over the chat
    WebSocket instead of inferring liveness from the message list.
    """
    row = _require_thread(server, agent_id, thread_id, user, as_user)
    page_limit = _clamp_history_limit(limit)
    page_offset = max(0, offset)
    projection_repo = server.services.thread_message_repo
    projection_status = projection_repo.projection_status(thread_id)
    history_loading = projection_status != "ready"
    if history_loading:

        async def _work() -> None:
            await _backfill_thread_projection(
                server,
                agent_id,
                thread_id,
                user=user,
            )

        accepted = (
            False
            if _agent_is_busy(server, agent_id)
            else server.app_runtime.gateway.history_backfill.enqueue(thread_id, _work)
        )
        if accepted and projection_status not in ("queued", "running"):
            projection_repo.mark_projection(thread_id, "queued")
        messages: list[dict[str, Any]] = []
        has_more = False
        projection_status = (
            projection_status
            if accepted and projection_status in ("queued", "running")
            else "queued"
            if accepted
            else "pending"
        )
    else:
        messages, has_more = _load_projected_thread_messages(
            server,
            agent_id,
            thread_id,
            page_limit,
            offset=page_offset,
            user=user,
        )
        # A completed turn can have a durable transcript even if projection failed.
        # A past-the-end page of a healthy projection must stay empty.
        if not messages and row.last_active and projection_repo.head(thread_id) == 0:
            messages, has_more = await _load_thread_messages_from_sessions(
                server,
                agent_id,
                thread_id,
                page_limit,
                offset=page_offset,
                user=user,
                require_thread_id=True,
            )
    effective_uid = as_user if as_user is not None else user.id
    _attach_message_authors(server, messages, owner_user_id=row.user_id)
    hitl_pending = pending_hitl_payload(
        server.app_runtime.gateway.processor.hitl_coordinator.store,
        thread_id=thread_id,
        agent_id=agent_id,
        user_id=None if row.contributed else effective_uid,
    )
    workspace_dir = await asyncio.to_thread(_agent_facing_workspace_dir, server, agent_id)
    return {
        "thread_id": thread_id,
        "messages": messages,
        "has_more": has_more,
        "limit": page_limit,
        "offset": page_offset,
        "next_cursor": None,
        "history_loading": history_loading,
        "history_status": projection_status,
        "history_retry_after_ms": 1500 if history_loading else 0,
        "last_turn": getattr(row, "last_turn", None),
        "turn_active": server.app_runtime.gateway.ws_hub.is_turn_active(thread_id),
        "hitl_pending": hitl_pending,
        "archived": row.archived,
        "archived_at": row.archived_at,
        "workspace_id": row.workspace_id,
        "cwd": row.cwd,
        **thread_artifacts_payload(
            row.artifacts,
            Path(row.cwd) if row.cwd else workspace_dir,
            default_agent_id=agent_id,
        ),
        "conversation_mode": row.conversation_mode or "craft",
        "session_mode": _session_mode_payload(server, agent_id, row),
        "pending_plan_path": row.pending_plan_path,
        "hitl_policy": _hitl_policy_payload(
            row, default_yolo=_managed_yolo_default(server, agent_id)
        ),
    }


@router.get(
    "/agents/{agent_id}/threads/{thread_id}/execution",
    summary="Live conversation execution",
)
async def thread_execution(
    agent_id: str,
    thread_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return the conversation's live scheduled-run phase.

    Idle means nothing occupies the conversation. Running and waiting for
    approval are read from the in-process registry, which is the same state
    the composer uses to block ordinary input.
    """
    _require_thread(server, agent_id, thread_id, user, as_user)
    gateway = server.app_runtime.gateway
    snapshot = getattr(getattr(gateway, "session_executions", None), "snapshot", None)
    if not callable(snapshot):
        return {"phase": "idle", "blocks_input": False, "partial_text": "", "action_requests": []}
    return dict(snapshot(thread_id))


@router.post(
    "/agents/{agent_id}/threads/{thread_id}/read",
    status_code=204,
    summary="Mark thread read",
)
async def mark_thread_read(
    agent_id: str,
    thread_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> None:
    """Clear unread message count for a thread (e.g. when the user opens it in the dashboard)."""
    _require_thread(server, agent_id, thread_id, user, as_user)
    effective_uid = as_user if as_user is not None else user.id
    server.app_runtime.gateway.thread_registry.mark_thread_read_for_user(thread_id, effective_uid)


@router.post(
    "/agents/{agent_id}/threads/{thread_id}/cancel",
    summary="Cancel the running turn",
)
async def cancel_thread_turn(
    agent_id: str,
    thread_id: str,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Stop whatever turn is in flight for this thread.

    The WS ``cancel`` frame only lands while the browser that started the turn
    still owns a subscribed socket. After a reload, an approval park, or from a
    second surface, that frame is a no-op and the UI looks frozen — so Stop is
    also routed over HTTP, which always reaches the server.
    """
    _require_thread(server, agent_id, thread_id, user, as_user)
    gateway = server.app_runtime.gateway
    gateway.cancel_thread_turn(agent_id, thread_id)
    return {"thread_id": thread_id, "cancelled": True}


@router.post(
    "/agents/{agent_id}/threads/{thread_id}/fork",
    status_code=201,
    summary="Fork thread from an assistant message",
)
async def fork_thread(
    agent_id: str,
    thread_id: str,
    body: ForkThreadBody,
    request: Request,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Create a new dashboard thread with history through *message_id*.

    The original thread is left unchanged. History includes the selected
    assistant reply so the user can continue from that point.
    """
    if not (body.message_id or "").strip() and body.assistant_turns_from_end is None:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            "message_id or assistant_turns_from_end is required",
        )
    row = _require_thread(server, agent_id, thread_id, user, as_user, write=True)
    effective_uid = as_user if as_user is not None else user.id
    await server.app_runtime.agent_registry.ensure_expert_runtime(agent_id)
    harness = server.app_runtime.agent_registry.get_agent(agent_id)
    return await fork_dashboard_thread(
        thread_registry=server.app_runtime.gateway.thread_registry,
        harness=harness,
        source=row,
        user_id=effective_uid,
        message_id=body.message_id,
        content=body.content,
        assistant_turns_from_end=body.assistant_turns_from_end,
        locale=resolve_request_locale(request),
        thread_message_repo=server.services.thread_message_repo,
    )


@router.patch("/agents/{agent_id}/session", summary="Rebind dashboard session")
async def rebind_session(
    agent_id: str,
    body: RebindSessionBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Point the user's dashboard session at an existing thread."""
    _require_thread(server, agent_id, body.thread_id, user, as_user=None)
    sk = ThreadRegistry.dashboard_key(agent_id=agent_id, user_id=user.id)
    await server.app_runtime.gateway.thread_registry.rebind(
        session_key=sk,
        thread_id=body.thread_id,
        agent_id=agent_id,
        acting_user_id=user.id,
    )
    return {"session_key": sk, "thread_id": body.thread_id}


@router.get("/threads/archived", summary="List archived threads across workspaces and bots")
async def list_archived_threads(
    scope: Literal["all", "workspace", "bot", "ungrouped"] = Query(default="all"),
    workspace_id: str | None = Query(default=None),
    agent_id: str | None = Query(default=None),
    q: str | None = Query(default=None, max_length=120),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return paginated archived conversations owned by the current user, newest archive first."""
    workspaces = server.services.workspace_repo.list_for_user(user.id)
    active_ws_ids = {ws.workspace_id for ws in workspaces}
    thread_registry = server.app_runtime.gateway.thread_registry
    rows, total = thread_registry.list_archived_for_user(
        user_id=user.id,
        active_workspace_ids=active_ws_ids,
        scope=scope,
        workspace_id=workspace_id,
        agent_id=agent_id,
        q=q,
        limit=limit,
        offset=offset,
    )
    thread_ids = [r.thread_id for r in rows]
    message_repo = server.services.thread_message_repo
    ids_with_messages = message_repo.threads_with_messages(thread_ids)
    unread = thread_registry.unread_counts_for_threads(thread_ids)
    hub = server.app_runtime.gateway.ws_hub
    hitl_store = server.app_runtime.gateway.processor.hitl_coordinator.store
    awaiting_by_agent: dict[str, set[str]] = {}
    for aid in {r.agent_id for r in rows}:
        awaiting_by_agent[aid] = hitl_store.pending_thread_ids(agent_id=aid, user_id=user.id)

    ws_dirs: dict[str, Path] = {}
    for aid in {r.agent_id for r in rows}:
        ws_dirs[aid] = await asyncio.to_thread(_agent_facing_workspace_dir, server, aid)

    def _has_messages(r: Any) -> bool:
        if not thread_row_has_messages(r):
            return False
        if r.thread_id in ids_with_messages:
            return True
        return bool(message_repo.projection_status(r.thread_id) != "ready")

    items = [
        {
            "thread_id": r.thread_id,
            "agent_id": r.agent_id,
            "title": r.title,
            "channel_type": r.channel_type,
            "session_key": r.session_key,
            "last_active": r.last_active,
            "created_at": r.created_at,
            "has_messages": _has_messages(r),
            "pinned": r.pinned,
            "archived": True,
            "archived_at": r.archived_at,
            "unread_count": int(unread.get(r.thread_id, 0)),
            "contributed": bool(r.contributed),
            "owned": r.user_id == user.id,
            "conversation_mode": r.conversation_mode or "craft",
            "pending_plan_path": r.pending_plan_path,
            "turn_active": hub.is_turn_active(r.thread_id),
            "awaiting_user": r.thread_id in awaiting_by_agent.get(r.agent_id, set()),
            "workspace_id": r.workspace_id,
            "cwd": r.cwd,
            "expert_id": r.expert_id,
            **thread_artifacts_payload(
                r.artifacts,
                Path(r.cwd) if r.cwd else ws_dirs[r.agent_id],
                default_agent_id=r.agent_id,
            ),
        }
        for r in rows
    ]
    return {
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
        "has_more": (offset + len(items)) < total,
    }


@router.get("/threads/{thread_id}", summary="Get thread metadata by id")
async def get_thread_metadata(
    thread_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return ownership and scope metadata for a single thread id."""
    registry = server.app_runtime.gateway.thread_registry
    row = registry.get_thread(thread_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"thread {thread_id!r} not found")
    if row.user_id != user.id and not getattr(user, "is_admin", False):
        raise OctopError(ErrorCode.FORBIDDEN, "thread not owned by user")
    return {
        "thread_id": row.thread_id,
        "agent_id": row.agent_id,
        "workspace_id": row.workspace_id,
        "expert_id": row.expert_id,
        "title": row.title,
        "pinned": bool(row.pinned),
        "archived": bool(row.archived),
        "created_at": row.created_at,
        "last_active": row.last_active,
    }


@router.patch("/threads/{thread_id}/expert", summary="Set optional expert on a project thread")
async def set_thread_expert(
    thread_id: str,
    body: SetThreadExpertBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Attach, switch, or detach a portable expert on a project workspace thread.

    Preserves the thread id, message history, checkpoints, and project files.
    """
    registry = server.app_runtime.gateway.thread_registry
    row = registry.get_thread(thread_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"thread {thread_id!r} not found")
    if row.user_id != user.id and not getattr(user, "is_admin", False):
        raise OctopError(ErrorCode.FORBIDDEN, "thread not owned by user")
    if not row.workspace_id:
        raise OctopError(
            ErrorCode.WORKSPACE_OP_UNSUPPORTED,
            "switching expert is only supported on project workspace threads",
        )
    clean_expert = (
        body.expert_id.strip()
        if isinstance(body.expert_id, str) and body.expert_id.strip()
        else None
    )
    if clean_expert is not None:
        raise OctopError(
            ErrorCode.WORKSPACE_OP_UNSUPPORTED,
            "Experts cannot be associated with project workspace sessions.",
        )
    updated = registry.set_expert(thread_id, None)
    if updated is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"thread {thread_id!r} not found")
    return {
        "thread_id": updated.thread_id,
        "workspace_id": updated.workspace_id,
        "expert_id": updated.expert_id,
        "expert_name": None,
    }


@router.patch("/workspaces/{workspace_id}/threads/{thread_id}", summary="Update project thread")
async def patch_workspace_thread(
    workspace_id: str,
    thread_id: str,
    body: RenameThreadBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await patch_thread(
        agent_id=workspace_id,
        thread_id=thread_id,
        body=body,
        as_user=None,
        user=user,
        server=server,
    )


@router.patch("/agents/{agent_id}/threads/{thread_id}", summary="Update thread")
async def patch_thread(
    agent_id: str,
    thread_id: str,
    body: RenameThreadBody,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Update sidebar metadata or sticky composer settings for a thread."""
    row = _require_thread(server, agent_id, thread_id, user, as_user)
    effective_uid = as_user if as_user is not None else user.id
    default_yolo = _managed_yolo_default(server, agent_id)
    composer_fields = {
        "model_ref",
        "reasoning_mode",
        "reasoning_effort",
        "conversation_mode",
        "session_mode",
        "hitl_policy",
    }
    managing = bool(body.model_fields_set)
    if managing and row.user_id != effective_uid:
        raise OctopError(ErrorCode.FORBIDDEN, "thread not owned by user")
    if (
        body.title is None
        and body.pinned is None
        and "archived" not in body.model_fields_set
        and "contributed" not in body.model_fields_set
        and not body.model_fields_set.intersection(composer_fields)
    ):
        return {
            "thread_id": thread_id,
            "title": row.title,
            "pinned": row.pinned,
            "archived": row.archived,
            "archived_at": row.archived_at,
            "contributed": bool(row.contributed),
            "owned": row.user_id == effective_uid,
            "model_ref": row.model_ref,
            "reasoning_mode": row.reasoning_mode,
            "reasoning_effort": row.reasoning_effort,
            "conversation_mode": row.conversation_mode or "craft",
            "session_mode": _session_mode_payload(server, agent_id, row),
            "pending_plan_path": row.pending_plan_path,
            "hitl_policy": _hitl_policy_payload(row, default_yolo=default_yolo),
        }
    registry = server.app_runtime.gateway.thread_registry
    archiving = "archived" in body.model_fields_set and body.archived is True
    unarchiving = "archived" in body.model_fields_set and body.archived is False
    if archiving and server.app_runtime.gateway.ws_hub.is_turn_active(thread_id):
        raise OctopError(
            ErrorCode.THREAD_TURN_ACTIVE,
            error_message(ErrorCode.THREAD_TURN_ACTIVE.value, "en"),
        )
    if body.pinned is True and row.archived and not unarchiving and not archiving:
        raise OctopError(
            ErrorCode.WORKSPACE_OP_UNSUPPORTED,
            "cannot pin an archived thread",
        )
    if "contributed" in body.model_fields_set:
        if body.contributed:
            agent_row = require_agent_row(agent_id, user=user, as_user=as_user, server=server)
            if not agent_is_shared(agent_row):
                raise OctopError(
                    ErrorCode.THREAD_CONTRIBUTE_REQUIRES_SHARE,
                    "only a shared expert can accept a contributed conversation",
                )
        registry.set_contributed(thread_id, bool(body.contributed))
    if body.title is not None:
        registry.update_title(thread_id, body.title)
    if archiving:
        registry.set_archived(thread_id, True, user_id=effective_uid)
    elif unarchiving:
        registry.set_archived(thread_id, False, user_id=effective_uid)
    if body.pinned is not None and not archiving:
        registry.set_pinned(thread_id, body.pinned)
    model_ref: str | None | object = ...
    reasoning_mode: str | None | object = ...
    reasoning_effort: str | None | object = ...
    conversation_mode: str | None | object = ...
    pending_plan_path: str | None | object = ...
    if "model_ref" in body.model_fields_set:
        model_ref = (body.model_ref or "").strip() or None
        if (
            model_ref is not None
            and not server.app_runtime.agent_registry.providers.is_model_ref_usable(model_ref)
        ):
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                "model_ref must reference an enabled model",
            )
        if (
            model_ref is not None
            and not server.app_runtime.agent_registry.model_ref_allowed_for_user(
                user.id,
                model_ref,
            )
        ):
            raise OctopError(ErrorCode.RESOURCE_NOT_ALLOWED, "resource is not visible to this user")
    if "reasoning_mode" in body.model_fields_set:
        reasoning_mode = body.reasoning_mode
    if "reasoning_effort" in body.model_fields_set:
        reasoning_effort = (body.reasoning_effort or "").strip().lower() or None
    if "session_mode" in body.model_fields_set:
        from octop.infra.agents.acp.session_modes import resolve_managed_session_mode

        conversation_mode = resolve_managed_session_mode(explicit=body.session_mode) or None
    elif "conversation_mode" in body.model_fields_set:
        conversation_mode = body.conversation_mode or "craft"
    if "hitl_policy" in body.model_fields_set:
        policy = parse_hitl_session_policy(
            body.hitl_policy.model_dump() if body.hitl_policy is not None else None
        )
        server.app_runtime.gateway.processor.hitl_coordinator.session_policies.set(
            thread_id,
            policy,
        )
    registry.update_composer(
        thread_id,
        model_ref=model_ref,
        reasoning_mode=reasoning_mode,
        reasoning_effort=reasoning_effort,
        conversation_mode=conversation_mode,
        pending_plan_path=pending_plan_path,
    )
    updated = registry.get_thread(thread_id)
    assert updated is not None
    return {
        "thread_id": thread_id,
        "title": updated.title,
        "pinned": updated.pinned,
        "archived": updated.archived,
        "archived_at": updated.archived_at,
        "contributed": bool(updated.contributed),
        "owned": updated.user_id == effective_uid,
        "model_ref": updated.model_ref,
        "reasoning_mode": updated.reasoning_mode,
        "reasoning_effort": updated.reasoning_effort,
        "conversation_mode": updated.conversation_mode or "craft",
        "session_mode": _session_mode_payload(server, agent_id, updated),
        "pending_plan_path": updated.pending_plan_path,
        "hitl_policy": _hitl_policy_payload(updated, default_yolo=default_yolo),
    }


@router.delete(
    "/workspaces/{workspace_id}/threads/{thread_id}",
    status_code=204,
    summary="Delete project thread",
)
async def delete_workspace_thread(
    workspace_id: str,
    thread_id: str,
    compact: bool | None = Query(default=None),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Response:
    return await delete_thread(
        agent_id=workspace_id,
        thread_id=thread_id,
        as_user=None,
        compact=compact,
        user=user,
        server=server,
    )


@router.delete("/agents/{agent_id}/threads/{thread_id}", status_code=204, summary="Delete thread")
async def delete_thread(
    agent_id: str,
    thread_id: str,
    as_user: int | None = None,
    compact: bool | None = Query(default=None),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Response:
    """Remove a conversation thread, its checkpoint data, and its metadata.

    Checkpoint deletion runs first. ``CHECKPOINT_DELETE_FAILED`` leaves
    the thread row in place so the caller can retry, instead of dropping
    the only handle to data that is still on disk.

    ``compact=true`` rebuilds the SQLite file before the response returns,
    so the file can shrink immediately. The expert pauses while that runs.
    ``compact=false`` only deletes the rows. It does not vacuum. Idle
    maintenance reclaims the free space later, once the freelist is large
    enough. Omitting ``compact`` keeps the previous empty 204.
    """
    _require_thread(server, agent_id, thread_id, user, as_user, write=True)
    if server.app_runtime.gateway.ws_hub.is_turn_active(thread_id):
        raise OctopError(
            ErrorCode.THREAD_TURN_ACTIVE,
            error_message(ErrorCode.THREAD_TURN_ACTIVE.value, "en"),
        )
    registry = server.app_runtime.agent_registry
    with registry.swarms.deleting_thread(thread_id):
        if compact is False:
            await registry.delete_thread_checkpoint(agent_id, thread_id, reclaim=False)
        else:
            await registry.delete_thread_checkpoint(agent_id, thread_id)
        server.app_runtime.gateway.thread_registry.delete_thread(thread_id)
    runtime = getattr(server, "app_runtime", None)
    trajectory = getattr(runtime, "trajectory_service", None) if runtime is not None else None
    if isinstance(trajectory, TrajectoryService):
        try:
            trajectory.delete_for_thread(thread_id)
        except Exception:
            logger.exception("trajectory cascade delete failed thread=%s", thread_id)
    if compact is None:
        return Response(status_code=204)
    compacted = False
    scheduled = False
    if compact:
        compact_now = getattr(registry, "compact_agent_database", None)
        if callable(compact_now):
            compacted = bool(await compact_now(agent_id))
        scheduled = not compacted
    return JSONResponse({"compacted": compacted, "scheduled": scheduled})
