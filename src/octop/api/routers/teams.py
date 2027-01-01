"""Expert teams — create, list, update roster."""

from __future__ import annotations

import asyncio
from typing import Any, Literal, cast

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from octop.api.common.agent import (
    apply_agent_audience,
    assert_agent_access_row,
    assert_agent_owner,
)
from octop.api.deps import current_user, get_server
from octop.infra.agents.manager import AgentCreateSpec
from octop.infra.agents.teams import (
    TEAM_KIND,
    TEAM_TEMPLATE_NAME,
    TEMPLATE_DIR,
    is_team_agent,
    team_icon_url,
)
from octop.infra.agents.teams.swarm import Board, Claim, SwarmRequest, SwarmService
from octop.infra.agents.teams.swarm_chat import SwarmChat
from octop.infra.agents.workspace.reads import run_workspace_read
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.groups import GroupAccess

router = APIRouter()


class TeamCreateBody(BaseModel):
    name: str
    description: str | None = None
    default_model: str | None = None
    color: str | None = None
    icon_name: str | None = None
    icon_url: str | None = None
    welcome_message: str | None = None
    member_ids: list[str] = Field(default_factory=list)
    agent_id: str | None = Field(
        default=None,
        max_length=64,
        description="Optional custom agent id; auto-generated when omitted",
    )
    config: dict[str, Any] = Field(
        default_factory=dict,
        description=(
            "Harness config. ``workspace_dir`` is kept only when ``backend`` is "
            "local_shell or filesystem rooted at the filesystem root."
        ),
    )
    is_shared: bool = False
    visibility: Literal["owner", "all", "groups"] | None = Field(
        default=None,
        description="Who may chat with this team. Overrides is_shared when set.",
    )
    group_ids: list[str] = Field(
        default_factory=list,
        description="User group ids when visibility is groups",
    )


class TeamPatchBody(BaseModel):
    name: str | None = None
    description: str | None = None
    default_model: str | None = None
    color: str | None = None
    icon_name: str | None = None
    icon_url: str | None = None
    welcome_message: str | None = None
    member_ids: list[str] | None = None
    is_shared: bool | None = None
    visibility: Literal["owner", "all", "groups"] | None = Field(
        default=None,
        description="Who may chat with this team. Overrides is_shared when set.",
    )
    group_ids: list[str] | None = Field(
        default=None,
        description="User group ids when visibility is groups",
    )


def _teams(server: Any) -> Any:
    assert server.app_runtime is not None
    return server.app_runtime.agent_registry.teams


def _load_team_row(server: Any, team_id: str) -> Any:
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(team_id)
    if row is None or not is_team_agent(row):
        raise OctopError(ErrorCode.TEAM_NOT_FOUND, f"team {team_id!r} not found")
    return row


def _require_visible_team(server: Any, user: Any, team_id: str) -> Any:
    row = _load_team_row(server, team_id)
    assert_agent_access_row(row, user, repos=server.services.repos)
    return row


def _require_owned_team(server: Any, user: Any, team_id: str) -> Any:
    row = _require_visible_team(server, user, team_id)
    assert_agent_owner(row, user)
    return row


def _validate_team_audience(server: Any, body: TeamCreateBody | TeamPatchBody) -> None:
    if body.visibility is None:
        return
    GroupAccess(server.services.repos).validate_visibility(body.visibility, body.group_ids)


@router.get("/teams", summary="List expert teams I can use")
async def list_teams(
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> list[dict[str, Any]]:
    """Owned teams, plus teams other users have shared with the caller."""
    return cast(list[dict[str, Any]], await run_workspace_read(_teams(server).list_visible, user))


@router.post("/teams", summary="Create an expert team")
async def create_team(
    body: TeamCreateBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    teams = _teams(server)
    _validate_team_audience(server, body)
    member_ids = teams.validate_member_ids(user, body.member_ids)
    assert server.app_runtime is not None
    from octop.api.common.validators import assert_user_backend_root_dirs  # noqa: PLC0415
    from octop.infra.agents.workspace.dir import apply_explicit_workspace_dir  # noqa: PLC0415

    config = dict(body.config)
    assert_user_backend_root_dirs(
        user,
        config.get("backend"),
        policy_repo=server.services.repos.user_policy_repo,
    )
    raw_workspace = config.pop("workspace_dir", None)
    apply_explicit_workspace_dir(
        config,
        raw_workspace if isinstance(raw_workspace, str) else None,
    )
    spec = AgentCreateSpec(
        name=body.name.strip(),
        agent_id=(body.agent_id or "").strip() or None,
        user_id=user.id,
        description=body.description,
        default_model=body.default_model,
        color=body.color,
        icon_name=body.icon_name or "users",
        icon_url=team_icon_url(body.icon_url),
        welcome_message=body.welcome_message,
        template_name=TEAM_TEMPLATE_NAME,
        kind=TEAM_KIND,
        config=config,
        member_ids=member_ids,
        mcp_servers=[],
    )
    row = await server.app_runtime.agent_registry.create(spec)
    if body.visibility is not None or body.is_shared:
        row = await apply_agent_audience(
            server,
            row.agent_id,
            visibility=body.visibility,
            group_ids=body.group_ids,
            shared=body.is_shared,
        )
    saved = server.app_runtime.agent_registry.get_row(row.agent_id) or row
    return cast(
        dict[str, Any], await asyncio.to_thread(teams.team_payload, saved, viewer_user_id=user.id)
    )


@router.get("/teams/template", summary="Preview default team workspace files")
async def team_template_files(
    _user: Any = Depends(current_user),
) -> list[dict[str, str]]:
    files: list[dict[str, str]] = []
    if TEMPLATE_DIR.is_dir():
        for path in sorted(TEMPLATE_DIR.iterdir()):
            if path.is_file() and path.suffix.lower() == ".md" and not path.name.startswith("."):
                files.append(
                    {
                        "name": path.name,
                        "content": path.read_text(encoding="utf-8"),
                    }
                )
    return files


def _owned_swarms(server: Any, user: Any, team_id: str) -> SwarmService:
    row = _require_owned_team(server, user, team_id)
    if row.user_id != user.id:
        raise OctopError(ErrorCode.FORBIDDEN, "Only the team owner can access this board")
    return cast(SwarmService, server.app_runtime.agent_registry.swarms)


@router.get("/teams/{team_id}/swarm", summary="Read the latest private team run")
async def swarm_board(
    team_id: str, user: Any = Depends(current_user), server: Any = Depends(get_server)
) -> Board | None:
    runs = await asyncio.to_thread(_owned_swarms, server, user, team_id)
    return await runs.latest(team_id, user.id)


@router.post("/teams/{team_id}/swarm", status_code=202, summary="Start a swarm or workflow")
async def start_swarm(
    team_id: str,
    body: SwarmRequest,
    thread_id: str | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Board:
    """Set thread_id to post the goal and reply to a private dashboard conversation."""
    runs = await asyncio.to_thread(_owned_swarms, server, user, team_id)
    chat = (
        SwarmChat(runs.manager, server.app_runtime.gateway, team_id, user.id, thread_id)
        if thread_id is not None
        else None
    )
    return await runs.start(team_id, user.id, body, chat=chat)


@router.get(
    "/teams/{team_id}/swarm/{run_id}", summary="Read a private conversation's saved team run"
)
async def swarm_chat_run(
    team_id: str,
    run_id: str,
    thread_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Board:
    runs = await asyncio.to_thread(_owned_swarms, server, user, team_id)
    chat = SwarmChat(runs.manager, server.app_runtime.gateway, team_id, user.id, thread_id)
    return await runs.read_chat(chat, run_id)


@router.post("/teams/{team_id}/swarm/{run_id}/deliver", summary="Retry a failed team reply")
async def deliver_swarm_reply(
    team_id: str,
    run_id: str,
    thread_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Board:
    runs = await asyncio.to_thread(_owned_swarms, server, user, team_id)
    chat = SwarmChat(runs.manager, server.app_runtime.gateway, team_id, user.id, thread_id)
    return await runs.deliver(chat, run_id)


@router.patch("/teams/{team_id}/swarm/{run_id}", summary="Assign a waiting step to a team member")
async def assign_swarm_step(
    team_id: str,
    run_id: str,
    body: Claim,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> Board:
    runs = await asyncio.to_thread(_owned_swarms, server, user, team_id)
    return runs.assign(team_id, user.id, run_id, body)


@router.post("/teams/{team_id}/swarm/{run_id}/stop", summary="Stop a specific team run")
async def stop_swarm(
    team_id: str, run_id: str, user: Any = Depends(current_user), server: Any = Depends(get_server)
) -> Board:
    runs = await asyncio.to_thread(_owned_swarms, server, user, team_id)
    return await runs.stop(team_id, user.id, run_id)


@router.get("/teams/{team_id}", summary="Get an expert team")
async def get_team(
    team_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    row = _require_visible_team(server, user, team_id)
    return cast(
        dict[str, Any],
        await run_workspace_read(_teams(server).team_payload, row, viewer_user_id=user.id),
    )


@router.patch("/teams/{team_id}", summary="Update an expert team")
async def patch_team(
    team_id: str,
    body: TeamPatchBody,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    _require_owned_team(server, user, team_id)
    _validate_team_audience(server, body)
    teams = _teams(server)
    assert server.app_runtime is not None
    roster_changed = False
    if body.member_ids is not None:
        next_ids = teams.validate_member_ids(user, body.member_ids)
        await asyncio.to_thread(teams.replace_members, team_id, next_ids)
        roster_changed = True
    updates: dict[str, Any] = {}
    if body.name is not None:
        updates["name"] = body.name.strip()
    if body.description is not None:
        updates["description"] = body.description
    if "default_model" in body.model_fields_set:
        raw_model = body.default_model
        updates["default_model"] = (
            raw_model.strip() if isinstance(raw_model, str) and raw_model.strip() else None
        )
    if body.color is not None:
        updates["color"] = body.color
    if body.icon_name is not None:
        updates["icon_name"] = body.icon_name
    if "icon_url" in body.model_fields_set:
        updates["icon_url"] = team_icon_url(body.icon_url)
    if body.welcome_message is not None:
        updates["welcome_message"] = body.welcome_message
    if updates:
        await server.app_runtime.agent_registry.update(team_id, **updates)
    if roster_changed:
        await server.app_runtime.agent_registry.reload(team_id)
    if "visibility" in body.model_fields_set or "is_shared" in body.model_fields_set:
        await apply_agent_audience(
            server,
            team_id,
            visibility=body.visibility,
            group_ids=body.group_ids,
            shared=body.is_shared,
        )
    row = server.app_runtime.agent_registry.get_row(team_id)
    if row is None:
        raise OctopError(ErrorCode.TEAM_NOT_FOUND, f"team {team_id!r} not found")
    return cast(
        dict[str, Any], await asyncio.to_thread(teams.team_payload, row, viewer_user_id=user.id)
    )


@router.delete("/teams/{team_id}", status_code=204, summary="Delete an expert team")
async def delete_team(
    team_id: str,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> None:
    _require_owned_team(server, user, team_id)
    assert server.app_runtime is not None
    await server.app_runtime.agent_registry.delete(team_id)
