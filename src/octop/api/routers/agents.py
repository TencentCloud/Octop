"""Agents router."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Query, Request, UploadFile
from fastapi.responses import Response

from octop.api.common.agent import (
    apply_agent_audience,
    assert_agent_access_row,
    assert_agent_owner,
)
from octop.api.common.agent_runtime import AgentRuntimeFields, persisted_agent_settings
from octop.api.common.validators import assert_user_backend_root_dirs
from octop.api.common.workspace import require_agent_workspace
from octop.api.deps import (
    SKIP_SLIDING_RENEWAL_ATTR,
    agent_token_id_of,
    current_user,
    get_server,
    is_agent_token_request,
)
from octop.infra.agents.experts.avatar import (
    agent_avatar_api_path,
    avatar_etag,
    delete_workspace_avatar,
    display_agent_icon_url,
    read_workspace_avatar,
    write_workspace_avatar,
)
from octop.infra.agents.settings.compaction import COMPACTION_CONFIG_KEY, compaction_for_api
from octop.infra.agents.settings.profile import (
    id_list_from_row,
    parse_config_json,
    parse_id_list_json,
    strip_profile_config,
    welcome_from_row,
)
from octop.infra.agents.settings.runtime_limits import (
    AGENT_RUNTIME_CONFIG_KEYS,
    agent_runtime_values,
)
from octop.infra.agents.workspace.reads import run_workspace_read
from octop.infra.cron.script_policy import can_agent_run_cron_script
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.groups import RESOURCE_EXPERT, GroupAccess
from octop.infra.users.permissions import user_has_permission
from octop.infra.users.resource_policy import (
    backends_semantically_equal,
    canonical_backend_spec,
    is_implicit_local_shell_clear,
)

logger = logging.getLogger(__name__)

router = APIRouter()


class AgentCreateBody(AgentRuntimeFields):
    name: str
    description: str | None = None
    persona_mbti: str | None = None
    default_model: str | None = None
    system_prompt: str | None = None
    config: dict[str, Any] = {}
    icon: str | None = None
    template_name: str | None = None
    is_shared: bool = False
    visibility: Literal["owner", "all", "groups"] | None = None
    group_ids: list[str] | None = None
    color: str | None = None
    icon_name: str | None = None
    icon_url: str | None = None
    welcome_message: str | None = None
    skill_package_ids: list[str] | None = None
    knowledge_base_ids: list[str] | None = None
    mcp_servers: list[str] | None = None


class AgentPatchBody(AgentRuntimeFields):
    name: str | None = None
    description: str | None = None
    persona_mbti: str | None = None
    default_model: str | None = None
    system_prompt: str | None = None
    config: dict[str, Any] | None = None
    icon: str | None = None
    template_name: str | None = None
    is_shared: bool | None = None
    visibility: Literal["owner", "all", "groups"] | None = None
    group_ids: list[str] | None = None
    color: str | None = None
    icon_name: str | None = None
    icon_url: str | None = None
    welcome_message: str | None = None
    skill_package_ids: list[str] | None = None
    knowledge_base_ids: list[str] | None = None
    mcp_servers: list[str] | None = None


def _attach_viewer_stats(
    server: Any, user_id: int, payloads: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Unread totals and this viewer's latest chat time, one query each."""
    agent_ids = [p["agent_id"] for p in payloads]
    totals = server.services.session_repo.unread_totals_by_agent(user_id, agent_ids)
    activity = server.services.thread_repo.latest_activity_by_agent(user_id, agent_ids)
    for payload in payloads:
        payload["unread_count"] = totals.get(payload["agent_id"], 0)
        payload["last_active"] = activity.get(payload["agent_id"])
    return payloads


def _bootstrap_pending_for(server: Any, agent_id: str) -> bool:
    return not server.app_runtime.agent_registry.is_bootstrapped(agent_id)


def _loaded_for(server: Any, agent_id: str) -> bool:
    runtime = getattr(server, "app_runtime", None) if server is not None else None
    registry = getattr(runtime, "agent_registry", None) if runtime is not None else None
    checker = getattr(registry, "is_loaded", None)
    return bool(checker(agent_id)) if callable(checker) else False


def _memory_maintenance_status(server: Any, agent_id: str) -> dict[str, Any] | None:
    """Phase snapshot while this agent's SQLite is being slimmed. None if idle/unloaded."""
    runtime = server.app_runtime
    coordinator = runtime.agent_registry.memory_slim if runtime is not None else None
    if coordinator is not None:
        current = coordinator.status(agent_id)
        if isinstance(current, dict):
            return current
    try:
        agent = server.app_runtime.agent_registry.get_agent(agent_id)
    except OctopError:
        return None
    except Exception:
        logger.debug("memory_maintenance status unavailable for %s", agent_id, exc_info=True)
        return None
    fn = getattr(agent, "memory_maintenance_status", None)
    if not callable(fn):
        return None
    try:
        status = fn()
    except Exception:
        logger.debug("memory_maintenance status failed for %s", agent_id, exc_info=True)
        return None
    # ``fn`` is reached through getattr, so its result is untyped: only hand a
    # real mapping to the JSON response, never whatever the duck-typed call returned.
    return status if isinstance(status, dict) else None


def _owner_username(server: Any, row: Any) -> str | None:
    if row.user_id is None:
        return None
    owner = server.services.user_repo.get(row.user_id)
    return owner.username if owner is not None else None


def _agent_icon_url(row: Any, cfg: dict[str, Any]) -> str | None:
    stored = row.icon_url or cfg.get("icon_url")
    if getattr(row, "kind", None) != "team":
        return stored
    from octop.infra.agents.teams import team_icon_url  # noqa: PLC0415

    return team_icon_url(stored)


def _viewer_mcp_servers(
    row: Any,
    *,
    viewer_user_id: int | None,
    server: Any | None,
) -> list[str]:
    """MCP names for this viewer. Shared custom servers use the catalog name."""
    if (getattr(row, "kind", None) or "expert") == "team":
        return []
    names = id_list_from_row(row, "mcp_servers")
    owner_id = getattr(row, "user_id", None)
    if (
        not names
        or viewer_user_id is None
        or not isinstance(owner_id, int)
        or owner_id == viewer_user_id
        or server is None
    ):
        return names
    registry = getattr(getattr(server, "app_runtime", None), "agent_registry", None)
    present = getattr(registry, "present_mcp_names_for_viewer", None)
    if not callable(present):
        return names
    return list(present(owner_id, viewer_user_id, names))


def _same_user_id(left: Any, right: Any) -> bool:
    """True when both ids are present and numerically equal."""
    if left is None or right is None:
        return False
    try:
        return int(left) == int(right)
    except (TypeError, ValueError):
        return False


def _row_dict(
    row: Any,
    *,
    viewer_user_id: int | None = None,
    viewer_is_admin: bool = False,
    owner_username: str | None = None,
    include_bootstrap: bool = False,
    roster_deadline: float | None = None,
    server: Any | None = None,
) -> dict[str, Any]:
    cfg = parse_config_json(row.config_json)
    public_cfg = {
        key: value
        for key, value in strip_profile_config(cfg).items()
        if key not in AGENT_RUNTIME_CONFIG_KEYS and key != COMPACTION_CONFIG_KEY
    }
    is_owner = _same_user_id(row.user_id, viewer_user_id)
    redact_shared_prompt = viewer_user_id is not None and not viewer_is_admin and not is_owner
    if redact_shared_prompt:
        public_cfg.pop("system_prompt", None)
    packages = parse_id_list_json(row.skill_package_ids)
    if packages is None:
        raw_packages = cfg.get("skill_package_ids")
        packages = (
            [str(item) for item in raw_packages if str(item).strip()]
            if isinstance(raw_packages, list)
            else []
        )
    payload: dict[str, Any] = {
        "id": row.id,
        "agent_id": row.agent_id,
        "user_id": row.user_id,
        "name": row.name,
        "description": row.description,
        "persona_mbti": row.persona_mbti,
        "default_model": row.default_model,
        "system_prompt": "" if redact_shared_prompt else row.system_prompt,
        "state": row.last_state or "unknown",
        "loaded": _loaded_for(server, row.agent_id),
        "last_error": row.last_error,
        "config": public_cfg,
        "icon": row.icon,
        "template_name": row.template_name,
        "icon_name": row.icon_name or cfg.get("icon_name"),
        "icon_url": display_agent_icon_url(
            agent_id=row.agent_id,
            stored=_agent_icon_url(row, cfg),
            updated_at=getattr(row, "updated_at", None),
        ),
        "color": row.color or cfg.get("color"),
        "skill_package_ids": packages,
        "knowledge_base_ids": id_list_from_row(row, "knowledge_base_ids"),
        "mcp_servers": _viewer_mcp_servers(row, viewer_user_id=viewer_user_id, server=server),
        "published_expert_id": row.published_expert_id,
        "welcome_message": welcome_from_row(row),
        "is_shared": bool(int(getattr(row, "is_shared", 0) or 0)),
        "is_owner": is_owner,
        "owner_username": owner_username,
        "kind": getattr(row, "kind", None) or "expert",
        **agent_runtime_values(cfg),
        "compaction": compaction_for_api(cfg),
    }
    if payload["kind"] == "team":
        registry = getattr(getattr(server, "app_runtime", None), "agent_registry", None)
        teams = getattr(registry, "teams", None)
        if teams is not None:
            payload.update(teams.roster_payload(row, display_deadline=roster_deadline))
        else:
            payload["member_ids"] = []
            payload["members"] = []
    if include_bootstrap:
        payload["bootstrap_pending"] = _bootstrap_pending_for(server, row.agent_id)
    repos = getattr(getattr(server, "services", None), "repos", None)
    from octop.infra.backend.workspace_capability import (  # noqa: PLC0415
        classify_agent_workspace_capability,
        classify_expert_portability,
    )

    storage_repo = getattr(repos, "storage_backend_repo", None) if repos is not None else None
    payload["workspace_capability"] = classify_agent_workspace_capability(
        row,
        cfg,
        storage_backend_repo=storage_repo,
    )
    payload["portability"] = classify_expert_portability(row, cfg)
    if repos is not None:
        payload["script_cron_supported"] = can_agent_run_cron_script(
            repos,
            row=row,
            user_id=viewer_user_id,
        )
        payload.update(
            GroupAccess(repos).visibility(
                RESOURCE_EXPERT,
                row.agent_id,
                shared=payload["is_shared"],
            )
        )
    return payload


@router.get("", summary="List agents")
async def list_agents(
    include_bootstrap: bool = Query(
        True, description="Include bootstrap_pending. Disable to skip workspace marker reads."
    ),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
    scope: Literal["mine", "all"] = Query(
        "mine",
        description="mine: agents owned by the current user; all: every agent (admin only)",
    ),
) -> list[dict[str, Any]]:
    """List agents for the dashboard.

    Default ``scope=mine`` returns agents owned by the authenticated user plus
    agents other users have explicitly shared.
    Holders of the ``users`` permission (and admins) may pass ``scope=all``.
    With ``include_bootstrap=false``, team rosters are display snapshots. A
    ``roster_state`` of ``unknown`` means the roster was unavailable or still
    loading. Fetch team details before editing members.

    Each row includes ``unread_count`` and ``last_active`` for the caller.
    ``last_active`` is the newest ``threads.last_active`` on that user's own
    threads (empty threads are omitted, so a never-chatted agent is ``null``).
    A shared expert does not inherit another user's activity.
    """
    if scope == "all" and not user_has_permission(user, "users"):
        raise OctopError(
            ErrorCode.FORBIDDEN,
            "permission required",
            details={"permission": "users"},
        )

    return await run_workspace_read(_list_agents, server, user, scope, include_bootstrap)


def _list_agents(
    server: Any, user: Any, scope: Literal["mine", "all"], include_bootstrap: bool
) -> list[dict[str, Any]]:
    assert server.app_runtime is not None
    registry = server.app_runtime.agent_registry
    roster_deadline = None if include_bootstrap else time.monotonic() + 0.1
    if scope == "all":
        rows = registry.list_rows()
        user_ids = {r.user_id for r in rows if r.user_id is not None}
        username_by_id: dict[int, str] = {}
        for uid in user_ids:
            owner = server.services.user_repo.get(uid)
            if owner is not None:
                username_by_id[uid] = owner.username
        payloads = [
            _row_dict(
                r,
                viewer_user_id=user.id,
                viewer_is_admin=bool(getattr(user, "is_admin", False)),
                owner_username=username_by_id.get(r.user_id) if r.user_id is not None else None,
                include_bootstrap=include_bootstrap,
                roster_deadline=roster_deadline,
                server=server,
            )
            for r in rows
        ]
        return _attach_viewer_stats(server, user.id, payloads)

    owned = registry.list_agents(user.id)
    shared = server.services.agent_repo.list_shared(
        exclude_user_id=user.id,
        viewer_user_id=None if user.is_admin else user.id,
    )
    rows = list({row.agent_id: row for row in [*shared, *owned]}.values())
    shared_owner_username_by_id: dict[int, str] = {}
    for row in shared:
        if row.user_id is None or row.user_id in shared_owner_username_by_id:
            continue
        owner = server.services.user_repo.get(row.user_id)
        if owner is not None:
            shared_owner_username_by_id[row.user_id] = owner.username
    return _attach_viewer_stats(
        server,
        user.id,
        [
            _row_dict(
                r,
                viewer_user_id=user.id,
                viewer_is_admin=bool(getattr(user, "is_admin", False)),
                owner_username=(
                    shared_owner_username_by_id.get(r.user_id) if r.user_id is not None else None
                ),
                include_bootstrap=include_bootstrap,
                roster_deadline=roster_deadline,
                server=server,
            )
            for r in rows
        ],
    )


@router.post("", status_code=201, summary="Create agent")
async def create_agent(
    request: Request,
    body: AgentCreateBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Create a new agent from a template or custom config for the current user."""
    from octop.infra.agents.manager import AgentCreateSpec  # noqa: PLC0415

    assert server.app_runtime is not None
    if is_agent_token_request(request):
        caller_id = agent_token_id_of(request)
        caller_row = (
            server.app_runtime.agent_registry.get_row(caller_id) if caller_id is not None else None
        )
        caller_backend = (
            parse_config_json(caller_row.config_json).get("backend")
            if caller_row is not None
            else None
        )
        explicit_backend = isinstance(body.config, dict) and "backend" in body.config
        caller_restricted = (
            caller_row is not None
            and canonical_backend_spec(caller_backend).get("type") != "local_shell"
        )
        if explicit_backend or caller_restricted:
            audit_repo = getattr(server.services, "audit_repo", None)
            if audit_repo is not None:
                audit_repo.write(
                    actor=user.username,
                    action="agent.create_backend_blocked",
                    target=caller_id,
                    payload="agent token attempted to set or escalate config.backend",
                )
            raise OctopError(
                ErrorCode.FORBIDDEN,
                "agent tokens may not configure or escalate config.backend",
            )
    if isinstance(body.config, dict):
        assert_user_backend_root_dirs(
            user,
            body.config.get("backend"),
            policy_repo=server.services.user_policy_repo,
        )
    knowledge_ids = (
        server.app_runtime.agent_registry.validate_knowledge_base_ids(
            user.id, body.knowledge_base_ids
        )
        if body.knowledge_base_ids is not None
        else None
    )
    mcp_servers = (
        server.app_runtime.agent_registry.validate_mcp_servers(user.id, body.mcp_servers)
        if body.mcp_servers is not None
        else None
    )
    spec = AgentCreateSpec(
        name=body.name,
        user_id=user.id,
        description=body.description,
        persona_mbti=body.persona_mbti,
        default_model=body.default_model,
        system_prompt=body.system_prompt,
        config=body.config,
        runtime_config=persisted_agent_settings(body, exclude_unset=True),
        icon=body.icon,
        template_name=body.template_name,
        is_shared=body.is_shared,
        color=body.color,
        icon_name=body.icon_name,
        icon_url=body.icon_url,
        skill_package_ids=body.skill_package_ids,
        welcome_message=body.welcome_message,
        knowledge_base_ids=knowledge_ids,
        mcp_servers=mcp_servers,
    )
    if body.visibility is not None:
        GroupAccess(server.services.repos).validate_visibility(body.visibility, body.group_ids)
    row = await server.app_runtime.agent_registry.create(spec)
    if body.visibility is not None:
        row = await apply_agent_audience(
            server,
            row.agent_id,
            visibility=body.visibility,
            group_ids=body.group_ids,
            shared=body.is_shared,
        )
    return await asyncio.to_thread(
        _row_dict,
        row,
        viewer_user_id=user.id,
        viewer_is_admin=bool(getattr(user, "is_admin", False)),
        owner_username=user.username,
        include_bootstrap=True,
        server=server,
    )


@router.post("/{agent_id}/read", status_code=204, summary="Mark agent read")
async def mark_agent_read(
    agent_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> None:
    """Clear this user's unread counts on an agent they can open.

    Shared viewers clear only their own sessions. Other users' badges stay.
    """
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    assert_agent_access_row(row, user, repos=server.services.repos)
    server.services.session_repo.clear_unread_for_agent(agent_id, user.id)


@router.get("/{agent_id}", summary="Get agent")
async def get_agent(
    agent_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return full configuration and runtime state for one agent."""
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    assert_agent_access_row(row, user, repos=server.services.repos)
    return await run_workspace_read(
        _row_dict,
        row,
        viewer_user_id=user.id,
        viewer_is_admin=bool(getattr(user, "is_admin", False)),
        owner_username=_owner_username(server, row),
        include_bootstrap=True,
        server=server,
    )


_assert_agent_owner = assert_agent_owner


@router.patch("/{agent_id}", summary="Update agent")
async def patch_agent(
    request: Request,
    agent_id: str,
    body: AgentPatchBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Partially update agent fields. Owner or admin only."""
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    _assert_agent_owner(row, user)
    if body.config is not None and isinstance(body.config, dict):
        if "backend" in body.config:
            stored_backend = parse_config_json(row.config_json).get("backend")
            requested_backend = body.config.get("backend")
            if not backends_semantically_equal(requested_backend, stored_backend):
                if is_agent_token_request(request):
                    audit_repo = getattr(server.services, "audit_repo", None)
                    if audit_repo is not None:
                        audit_repo.write(
                            actor=user.username,
                            action="agent.backend_mutation_blocked",
                            target=agent_id,
                            payload=f"agent_token={agent_token_id_of(request) or ''}",
                        )
                    raise OctopError(
                        ErrorCode.FORBIDDEN,
                        "agent tokens may not modify config.backend",
                    )
                if not getattr(user, "is_admin", False) and is_implicit_local_shell_clear(
                    requested_backend, stored_backend
                ):
                    raise OctopError(
                        ErrorCode.BACKEND_TYPE_NOT_ALLOWED,
                        "clearing a restricted backend to local_shell is not allowed",
                    )
        assert_user_backend_root_dirs(
            user,
            body.config.get("backend"),
            policy_repo=server.services.user_policy_repo,
        )
    updates = {
        key: value
        for key, value in body.model_dump(exclude_unset=True).items()
        if key
        not in {
            "config",
            "is_shared",
            "visibility",
            "group_ids",
            "welcome_message",
            "skill_package_ids",
            "knowledge_base_ids",
            "mcp_servers",
        }
    }
    if body.config is not None:
        updates["config_json"] = json.dumps(body.config)
    if body.welcome_message is not None:
        updates["welcome_message"] = body.welcome_message
    if updates:
        row = await server.app_runtime.agent_registry.update(agent_id, **updates)
    if body.skill_package_ids is not None:
        await server.app_runtime.agent_registry.persist_skill_package_ids(
            agent_id, body.skill_package_ids
        )
        refreshed = server.app_runtime.agent_registry.get_row(agent_id)
        if refreshed is not None:
            row = refreshed
    if body.knowledge_base_ids is not None:
        server.app_runtime.agent_registry.persist_knowledge_base_ids(
            agent_id, body.knowledge_base_ids
        )
        refreshed = server.app_runtime.agent_registry.get_row(agent_id)
        if refreshed is not None:
            row = refreshed
    if body.mcp_servers is not None:
        server.app_runtime.agent_registry.persist_mcp_servers(agent_id, body.mcp_servers)
        refreshed = server.app_runtime.agent_registry.get_row(agent_id)
        if refreshed is not None:
            row = refreshed
    if body.visibility is not None or body.is_shared is not None:
        row = await apply_agent_audience(
            server,
            agent_id,
            visibility=body.visibility,
            group_ids=body.group_ids,
            shared=body.is_shared,
        )
    return await asyncio.to_thread(
        _row_dict,
        row,
        viewer_user_id=user.id,
        viewer_is_admin=bool(getattr(user, "is_admin", False)),
        owner_username=user.username,
        include_bootstrap=True,
        server=server,
    )


@router.delete("/{agent_id}", status_code=204, summary="Delete agent")
async def delete_agent(
    agent_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> None:
    """Permanently remove an agent and its runtime. Owner or admin."""
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    _assert_agent_owner(row, user)
    await server.app_runtime.agent_registry.delete(agent_id)


@router.post("/{agent_id}/avatar", status_code=201, summary="Upload expert avatar")
async def upload_agent_avatar(
    agent_id: str,
    file: UploadFile = File(...),  # noqa: B008
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, str]:
    """Store an uploaded image in the agent workspace and set ``icon_url``."""
    data = await file.read()
    workspace = await require_agent_workspace(agent_id, user=user, server=server, owner_only=True)
    await write_workspace_avatar(workspace, data)
    icon_url = agent_avatar_api_path(agent_id)
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.set_icon_url(agent_id, icon_url)
    return {
        "icon_url": display_agent_icon_url(
            agent_id=agent_id,
            stored=row.icon_url,
            updated_at=row.updated_at,
        )
        or icon_url
    }


@router.get("/{agent_id}/avatar", summary="Fetch expert avatar")
async def get_agent_avatar(
    agent_id: str,
    request: Request,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Response:
    """Return the uploaded avatar bytes. Owner or shared-agent viewers."""
    setattr(request.state, SKIP_SLIDING_RENEWAL_ATTR, True)
    workspace = await require_agent_workspace(agent_id, user=user, server=server, owner_only=False)
    found = await read_workspace_avatar(workspace)
    if found is None:
        raise OctopError(ErrorCode.NOT_FOUND, "avatar not uploaded")
    data, media_type = found
    etag = avatar_etag(data)
    headers = {
        "Cache-Control": "private, no-cache",
        "ETag": etag,
    }
    if_none_match = request.headers.get("if-none-match", "")
    if if_none_match == "*" or any(
        tag.strip().removeprefix("W/") == etag for tag in if_none_match.split(",")
    ):
        return Response(status_code=304, headers=headers)
    return Response(
        content=data,
        media_type=media_type,
        headers=headers,
    )


@router.delete("/{agent_id}/avatar", status_code=204, summary="Delete expert avatar")
async def delete_agent_avatar(
    agent_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Response:
    """Remove the workspace avatar file and clear ``icon_url``."""
    workspace = await require_agent_workspace(agent_id, user=user, server=server, owner_only=True)
    await delete_workspace_avatar(workspace)
    assert server.app_runtime is not None
    server.app_runtime.agent_registry.set_icon_url(agent_id, None)
    return Response(status_code=204)


@router.post("/{agent_id}/start", status_code=204, summary="Start agent")
async def start_agent(
    agent_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> None:
    """Load a stopped agent into the harness runtime."""
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    _assert_agent_owner(row, user)
    await server.app_runtime.agent_registry.start(agent_id)


@router.post("/{agent_id}/stop", status_code=204, summary="Stop agent")
async def stop_agent(
    agent_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> None:
    """Unload agent from harness runtime; persists ``last_state=stopped``."""
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    _assert_agent_owner(row, user)
    await server.app_runtime.agent_registry.stop(agent_id)


@router.post("/{agent_id}/reload", status_code=204, summary="Reload agent")
async def reload_agent(
    agent_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> None:
    """Hot-reload agent config, skills, and MCP connectors without restarting the server."""
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    _assert_agent_owner(row, user)
    await server.app_runtime.agent_registry.reload(agent_id)


@router.get("/{agent_id}/status", summary="Agent runtime status")
async def agent_status(
    agent_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Runtime state plus attached IM channels and cron jobs for the agent."""
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    _assert_agent_owner(row, user)
    channels = server.app_runtime.gateway.list_channels(agent_id)
    cron_jobs = server.app_runtime.cron_manager.list_by_agent(agent_id)
    return {
        "state": row.last_state or "unknown",
        "loaded": _loaded_for(server, agent_id),
        "last_error": row.last_error,
        "channels": [{"id": c.channel_id, "kind": c.kind, "name": c.name} for c in channels],
        "cron_jobs": [
            {"id": j.cron_id, "prompt": j.prompt, "trigger": j.trigger} for j in cron_jobs
        ],
        "memory_maintenance": _memory_maintenance_status(server, agent_id),
    }
