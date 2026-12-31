"""Project workspace CRUD and folder-grouped sidebar tree API."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from octop.api.common.project_workspace import (
    deployment_policy_for_user,
    normalize_and_validate_host_dir,
    require_user_workspace,
    user_workspace_root_policy,
    validate_expert_for_project_overlay,
)
from octop.api.deps import current_user, get_server
from octop.infra.agents.project_runtime import is_project_runtime_id
from octop.infra.agents.threads.artifact import thread_artifacts_payload
from octop.infra.agents.workspace.dir import agent_facing_workspace_dir_from_config
from octop.infra.backend.project_workspace_resolver import (
    REMOTE_STORAGE_KINDS,
    SANDBOX_STORAGE_KINDS,
    VALID_STORAGE_KINDS,
    WorkspaceCapabilities,
    project_persistence_summary,
    resolve_project_workspace,
)
from octop.infra.db.repos._base import UNSET
from octop.infra.db.repos.threads import ThreadRow
from octop.infra.db.repos.workspaces import WorkspaceRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.threads import thread_row_has_messages
from octop.infra.users.identity import User
from octop.infra.utils.host_dirs import host_path_text

router = APIRouter(prefix="/workspaces")


class WorkspaceCreateBody(BaseModel):
    path: str | None = Field(
        default=None,
        description="Absolute host directory path (required when storage_kind='host_dir')",
    )
    title: str | None = Field(default=None, max_length=120)
    description: str = Field(default="", max_length=500)
    default_agent_id: str | None = Field(default=None, max_length=128)
    storage_kind: str | None = Field(
        default=None,
        description="host_dir | managed_local | sandbox | remote_storage",
    )
    storage_backend_name: str | None = Field(
        default=None,
        description="Named storage_backends entry (for sandbox / remote_storage)",
    )
    config: dict[str, Any] = Field(default_factory=dict)
    pinned: bool = False


class WorkspacePatchBody(BaseModel):
    title: str | None = Field(default=None, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    default_agent_id: str | None = Field(default=None, max_length=128)
    pinned: bool | None = None


class WorkspaceReorderBody(BaseModel):
    workspace_ids: list[str] = Field(default_factory=list)


def _probe_dir_sync(path_str: str) -> tuple[str, bool]:
    p = Path(path_str)
    try:
        is_dir = p.is_dir()
    except OSError:
        return "missing_dir", False
    if not is_dir:
        return "missing_dir", False
    try:
        is_git = (p / ".git").exists()
    except OSError:
        is_git = False
    return "ok", is_git


def _probe_workspace_sync(row: WorkspaceRow) -> tuple[str, bool]:
    kind = (row.storage_kind or "host_dir").strip().lower() or "host_dir"
    if kind in {"sandbox", "remote_storage", "bridge_dir"}:
        return "ok", False
    return _probe_dir_sync(row.location or row.path)


def _capabilities_for_row(server: Any, row: WorkspaceRow) -> dict[str, Any]:
    services = getattr(server, "services", None)
    if services is None:
        return {
            "storage_kind": row.storage_kind or "host_dir",
            "can_browse_files": False,
            "can_write_files": False,
            "can_exec_shell": False,
            "can_git": False,
            "can_terminal": False,
            "is_cluster_shared": False,
            "execution_mode": "none",
        }
    try:
        resolved = resolve_project_workspace(
            row,
            paths=services.paths,
            storage_backend_repo=getattr(services, "storage_backend_repo", None),
            user_repo=getattr(services, "user_repo", None),
            policy_repo=getattr(services, "user_policy_repo", None),
            sandbox_binding_repo=getattr(services, "sandbox_binding_repo", None),
            instantiate_backend=False,
        )
        return resolved.capabilities.to_dict()
    except Exception:
        return {
            "storage_kind": row.storage_kind or "host_dir",
            "can_browse_files": False,
            "can_write_files": False,
            "can_exec_shell": False,
            "can_git": False,
            "can_terminal": False,
            "is_cluster_shared": False,
            "execution_mode": "none",
        }


def _serialize_workspace(
    row: WorkspaceRow,
    *,
    path_status: str = "ok",
    is_git_repo: bool = False,
    server: Any | None = None,
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "workspace_id": row.workspace_id,
        "path": row.path,
        "title": row.title,
        "description": row.description,
        "default_agent_id": row.default_agent_id,
        "storage_kind": row.storage_kind or "host_dir",
        "storage_backend_name": row.storage_backend_name,
        "location": row.location or row.path,
        "visibility": row.visibility or "private",
        "pinned": row.pinned,
        "position": row.position,
        "path_status": path_status,
        "is_git_repo": is_git_repo,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }
    if server is not None:
        caps_dict = _capabilities_for_row(server, row)
        out["capabilities"] = caps_dict
        services = getattr(server, "services", None)
        out["persistence"] = project_persistence_summary(
            row,
            config=getattr(services, "config", None) if services is not None else None,
            capabilities=WorkspaceCapabilities(
                storage_kind=str(caps_dict["storage_kind"]),
                can_browse_files=bool(caps_dict["can_browse_files"]),
                can_write_files=bool(caps_dict["can_write_files"]),
                can_exec_shell=bool(caps_dict["can_exec_shell"]),
                can_git=bool(caps_dict["can_git"]),
                can_terminal=bool(caps_dict["can_terminal"]),
                is_cluster_shared=bool(caps_dict["is_cluster_shared"]),
                execution_mode=caps_dict["execution_mode"],
            ),
        )
    return out


def _agent_facing_workspace_dir(server: Any, agent_id: str) -> Path:
    if is_project_runtime_id(agent_id):
        return Path(server.services.paths.project_data_dir(agent_id))
    registry = getattr(getattr(server, "app_runtime", None), "agent_registry", None)
    if registry is not None and hasattr(registry, "get_config"):
        facing = agent_facing_workspace_dir_from_config(registry.get_config(agent_id))
        if facing:
            return Path(facing)
    if registry is not None and hasattr(registry, "resolve_workspace_dir"):
        try:
            return Path(registry.resolve_workspace_dir(agent_id, persist_if_missing=False))
        except Exception:
            pass
    return Path(server.services.paths.agent_workspace(agent_id))


def _serialize_tree_thread(
    row: ThreadRow,
    *,
    server: Any,
    user_id: int,
    has_messages: bool,
    unread_count: int,
    turn_active: bool,
    awaiting_user: bool,
) -> dict[str, Any]:
    ws_dir = Path(row.cwd) if row.cwd else _agent_facing_workspace_dir(server, row.agent_id)
    return {
        "thread_id": row.thread_id,
        "agent_id": row.agent_id,
        "title": row.title,
        "channel_type": row.channel_type,
        "session_key": row.session_key,
        "last_active": row.last_active,
        "created_at": row.created_at,
        "has_messages": has_messages,
        "pinned": row.pinned,
        "archived": row.archived,
        "archived_at": row.archived_at,
        "unread_count": unread_count,
        "contributed": bool(row.contributed),
        "owned": row.user_id == user_id,
        "conversation_mode": row.conversation_mode or "craft",
        "pending_plan_path": row.pending_plan_path,
        "turn_active": turn_active,
        "awaiting_user": awaiting_user,
        "workspace_id": row.workspace_id,
        "cwd": row.cwd,
        "expert_id": row.expert_id,
        **thread_artifacts_payload(
            row.artifacts,
            ws_dir,
            default_agent_id=row.agent_id,
        ),
    }


@router.get("/policy", summary="Deployment policy and available backends for project workspaces")
async def get_workspace_policy(
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    policy = deployment_policy_for_user(server, user.id)
    storage_repo = getattr(getattr(server, "services", None), "storage_backend_repo", None)
    backends: list[dict[str, str]] = []
    if storage_repo is not None and hasattr(storage_repo, "list_all"):
        for sb in storage_repo.list_all():
            kind = str(getattr(sb, "kind", "") or "").strip().lower()
            name = str(getattr(sb, "name", "") or "").strip()
            if not name:
                continue
            if kind in SANDBOX_STORAGE_KINDS:
                backends.append({"name": name, "kind": kind, "category": "sandbox"})
            elif kind in REMOTE_STORAGE_KINDS:
                backends.append({"name": name, "kind": kind, "category": "remote_storage"})
    return {"policy": policy.to_dict(), "storage_backends": backends}


@router.get("/tree", summary="Read-only project workspaces tree with grouped threads")
async def get_workspaces_tree(
    ungrouped_limit: int = Query(default=50, ge=1, le=200),
    archived: Literal["active", "archived", "all"] = Query(default="active"),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return active workspaces + threads grouped strictly by workspace_id.

    Never starts or loads any agent runtime. Probes each workspace folder
    status concurrently without mutating persistence.
    """
    workspaces = server.services.workspace_repo.list_for_user(user.id)
    probe_results = await asyncio.gather(
        *(asyncio.to_thread(_probe_workspace_sync, ws) for ws in workspaces)
    )

    all_threads = server.services.thread_repo.list_threads_for_user(
        user.id, limit=500, archived=archived
    )
    message_repo = server.services.thread_message_repo
    thread_ids = [t.thread_id for t in all_threads]
    ids_with_messages = message_repo.threads_with_messages(thread_ids)

    runtime = getattr(server, "app_runtime", None)
    gateway = getattr(runtime, "gateway", None) if runtime is not None else None
    thread_registry = getattr(gateway, "thread_registry", None) if gateway is not None else None
    unread_map = (
        thread_registry.unread_counts_for_threads(thread_ids) if thread_registry is not None else {}
    )
    hub = getattr(gateway, "ws_hub", None) if gateway is not None else None
    processor = getattr(gateway, "processor", None) if gateway is not None else None
    hitl_coordinator = (
        getattr(processor, "hitl_coordinator", None) if processor is not None else None
    )
    hitl_store = getattr(hitl_coordinator, "store", None) if hitl_coordinator is not None else None

    awaiting_by_agent: dict[str, set[str]] = {}
    for agent_id in {t.agent_id for t in all_threads}:
        if hitl_store is not None:
            awaiting_by_agent[agent_id] = hitl_store.pending_thread_ids(
                agent_id=agent_id, user_id=user.id
            )
        else:
            awaiting_by_agent[agent_id] = set()

    def _has_messages(t: ThreadRow) -> bool:
        if not thread_row_has_messages(t):
            return False
        if t.thread_id in ids_with_messages:
            return True
        return bool(message_repo.projection_status(t.thread_id) != "ready")

    active_ws_ids = {ws.workspace_id for ws in workspaces}
    by_ws: dict[str, list[dict[str, Any]]] = {ws.workspace_id: [] for ws in workspaces}
    by_agent: dict[str, list[dict[str, Any]]] = {}
    ungrouped: list[dict[str, Any]] = []

    for row in all_threads:
        has_msg = _has_messages(row)
        turn_active = bool(hub.is_turn_active(row.thread_id)) if hub is not None else False
        awaiting = row.thread_id in awaiting_by_agent.get(row.agent_id, set())
        # Keep threads that have messages, are currently streaming/awaiting, or are pinned.
        if not (has_msg or turn_active or awaiting or row.pinned):
            continue
        item = _serialize_tree_thread(
            row,
            server=server,
            user_id=user.id,
            has_messages=has_msg,
            unread_count=int(unread_map.get(row.thread_id, 0)),
            turn_active=turn_active,
            awaiting_user=awaiting,
        )
        if row.workspace_id and row.workspace_id in active_ws_ids:
            by_ws[row.workspace_id].append(item)
        elif not is_project_runtime_id(row.agent_id):
            by_agent.setdefault(row.agent_id, []).append(item)
        else:
            ungrouped.append(item)

    ws_archived_counts: dict[str, int] = {}
    agent_archived_counts: dict[str, int] = {}
    ungrouped_archived_total = 0
    archived_total = 0
    for ws_id, aid, cnt in server.services.thread_repo.archived_counts_by_group(user.id):
        archived_total += cnt
        if ws_id and ws_id in active_ws_ids:
            ws_archived_counts[ws_id] = ws_archived_counts.get(ws_id, 0) + cnt
        elif not is_project_runtime_id(aid):
            agent_archived_counts[aid] = agent_archived_counts.get(aid, 0) + cnt
        else:
            ungrouped_archived_total += cnt

    workspace_payloads = []
    for ws, (path_status, is_git) in zip(workspaces, probe_results, strict=True):
        payload = _serialize_workspace(
            ws, path_status=path_status, is_git_repo=is_git, server=server
        )
        payload["threads"] = by_ws.get(ws.workspace_id, [])
        payload["archived_thread_count"] = ws_archived_counts.get(ws.workspace_id, 0)
        workspace_payloads.append(payload)

    has_more_ungrouped = len(ungrouped) > ungrouped_limit
    return {
        "workspaces": workspace_payloads,
        "agent_threads": {aid: items[:ungrouped_limit] for aid, items in by_agent.items()},
        "ungrouped_threads": ungrouped[:ungrouped_limit],
        "ungrouped_total": len(ungrouped),
        "has_more_ungrouped": has_more_ungrouped,
        "archived_total": archived_total,
        "agent_archived_counts": agent_archived_counts,
        "ungrouped_archived_total": ungrouped_archived_total,
    }


@router.get("", summary="List active project workspaces")
async def list_workspaces(
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    workspaces = server.services.workspace_repo.list_for_user(user.id)
    probe_results = await asyncio.gather(
        *(asyncio.to_thread(_probe_workspace_sync, ws) for ws in workspaces)
    )
    return [
        _serialize_workspace(ws, path_status=status, is_git_repo=is_git, server=server)
        for ws, (status, is_git) in zip(workspaces, probe_results, strict=True)
    ]


@router.post("", summary="Create or reuse a project workspace")
async def create_workspace(
    body: WorkspaceCreateBody,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    import json as _json  # noqa: PLC0415
    import uuid as _uuid  # noqa: PLC0415

    policy = deployment_policy_for_user(server, user.id)
    storage_kind = (
        (body.storage_kind or "").strip().lower()
        if isinstance(body.storage_kind, str) and body.storage_kind.strip()
        else (
            "host_dir"
            if (body.path or "").strip() and policy.allow_host_dir
            else policy.default_storage_kind
        )
    )
    if storage_kind not in VALID_STORAGE_KINDS:
        raise OctopError(
            ErrorCode.WORKSPACE_OP_UNSUPPORTED,
            f"unsupported storage_kind {storage_kind!r}",
        )
    if storage_kind not in policy.allowed_storage_kinds:
        raise OctopError(
            ErrorCode.WORKSPACE_OP_UNSUPPORTED,
            f"storage_kind {storage_kind!r} is disabled in {policy.deployment_mode} mode",
            details={
                "storage_kind": storage_kind,
                "deployment_mode": policy.deployment_mode,
                "allowed_storage_kinds": list(policy.allowed_storage_kinds),
            },
        )

    clean_agent = (
        body.default_agent_id.strip()
        if isinstance(body.default_agent_id, str) and body.default_agent_id.strip()
        else None
    )
    if clean_agent is not None:
        validate_expert_for_project_overlay(
            clean_agent,
            user=user,
            server=server,
        )

    ws_id_override: str | None = None
    backend_name: str | None = None
    path_value: str
    location_value: str
    default_title: str

    if storage_kind == "host_dir":
        canonical_dir = await asyncio.to_thread(
            normalize_and_validate_host_dir,
            body.path or "",
            user_id=user.id,
            server=server,
        )
        canonical_text = host_path_text(canonical_dir)
        path_value = canonical_text
        location_value = canonical_text
        default_title = canonical_dir.name or canonical_text
    elif storage_kind == "managed_local":
        ws_id_override = f"ws_{_uuid.uuid4().hex[:16]}"
        user_root = user_workspace_root_policy(server, user.id)
        managed_dir = await asyncio.to_thread(
            server.services.paths.ensure_managed_project_dir,
            ws_id_override,
            user_root=user_root,
        )
        managed_text = host_path_text(managed_dir)
        path_value = managed_text
        location_value = managed_text
        default_title = ws_id_override
    elif storage_kind in {"sandbox", "remote_storage"}:
        backend_name = (body.storage_backend_name or "").strip()
        if not backend_name:
            raise OctopError(
                ErrorCode.WORKSPACE_OP_UNSUPPORTED,
                f"storage_kind={storage_kind!r} requires storage_backend_name",
            )
        storage_repo = getattr(server.services, "storage_backend_repo", None)
        sb_row = storage_repo.get_by_name(backend_name) if storage_repo is not None else None
        if sb_row is None:
            raise OctopError(
                ErrorCode.NOT_FOUND,
                f"storage backend {backend_name!r} not found",
            )
        sb_kind = str(getattr(sb_row, "kind", "") or "").strip().lower()
        allowed_set = SANDBOX_STORAGE_KINDS if storage_kind == "sandbox" else REMOTE_STORAGE_KINDS
        if sb_kind not in allowed_set:
            raise OctopError(
                ErrorCode.WORKSPACE_OP_UNSUPPORTED,
                f"storage backend {backend_name!r} (kind={sb_kind!r}) cannot be used as {storage_kind!r}",
            )
        ws_id_override = f"ws_{_uuid.uuid4().hex[:16]}"
        if storage_kind == "sandbox":
            location_value = f"/workspaces/{ws_id_override}"
            path_value = f"sandbox://{backend_name}/{ws_id_override}"
        else:
            location_value = f"projects/{ws_id_override}"
            path_value = f"remote://{backend_name}/projects/{ws_id_override}"
        default_title = ws_id_override
    else:
        raise OctopError(
            ErrorCode.WORKSPACE_OP_UNSUPPORTED,
            f"storage_kind {storage_kind!r} is not yet implemented",
        )

    title = (body.title or "").strip() or default_title
    row, created = server.services.workspace_repo.create(
        user_id=user.id,
        path=path_value,
        title=title,
        description=body.description,
        default_agent_id=clean_agent,
        pinned=body.pinned,
        storage_kind=storage_kind,
        storage_backend_name=backend_name,
        location=location_value,
        config_json=_json.dumps(body.config or {}, ensure_ascii=False),
        workspace_id=ws_id_override,
    )
    status, is_git = await asyncio.to_thread(_probe_workspace_sync, row)
    return {
        "workspace": _serialize_workspace(
            row, path_status=status, is_git_repo=is_git, server=server
        ),
        "created": created,
    }


@router.patch("/{workspace_id}", summary="Update project workspace metadata")
async def patch_workspace(
    workspace_id: str,
    body: WorkspacePatchBody,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    require_user_workspace(workspace_id, user_id=user.id, server=server)
    fields = body.model_dump(exclude_unset=True)

    default_agent_arg: str | None | object = UNSET
    if "default_agent_id" in fields:
        raw_agent = fields["default_agent_id"]
        clean_agent = (
            str(raw_agent).strip()
            if isinstance(raw_agent, str) and str(raw_agent).strip()
            else None
        )
        if clean_agent is not None:
            validate_expert_for_project_overlay(
                clean_agent,
                user=user,
                server=server,
            )
        default_agent_arg = clean_agent

    updated = server.services.workspace_repo.update(
        workspace_id,
        user.id,
        title=fields["title"] if "title" in fields and fields["title"] is not None else UNSET,
        description=fields.get("description", UNSET),
        default_agent_id=default_agent_arg,
        pinned=fields["pinned"] if "pinned" in fields and fields["pinned"] is not None else UNSET,
    )
    if updated is None:
        require_user_workspace(workspace_id, user_id=user.id, server=server)
        assert updated is not None
    status, is_git = await asyncio.to_thread(_probe_workspace_sync, updated)
    return {
        "workspace": _serialize_workspace(
            updated, path_status=status, is_git_repo=is_git, server=server
        )
    }


@router.post("/reorder", summary="Persist workspace sidebar order")
async def reorder_workspaces(
    body: WorkspaceReorderBody,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    rows = server.services.workspace_repo.reorder(user.id, body.workspace_ids)
    return {"workspace_ids": [row.workspace_id for row in rows]}


@router.delete("/{workspace_id}", summary="Remove project workspace registration")
async def delete_workspace(
    workspace_id: str,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Soft-delete workspace registration only; never touches disk folders or threads."""
    require_user_workspace(workspace_id, user_id=user.id, server=server)
    server.services.workspace_repo.soft_delete(workspace_id, user.id)
    runtime = getattr(server, "app_runtime", None)
    registry = getattr(runtime, "agent_registry", None) if runtime is not None else None
    closer = getattr(registry, "close_project_runtime", None)
    if callable(closer):
        await closer(workspace_id)
    return {"deleted": True, "workspace_id": workspace_id}
