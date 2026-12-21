"""Computer use: host runtime status, macOS permissions, and the per-expert switch.

Computer use operates the desktop of the machine running Octop, so every route
needs the ``desktop`` permission (same trust level as the remote desktop).
"""

from __future__ import annotations

import asyncio
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from octop.api.common.agent import assert_agent_owner
from octop.api.deps import get_server, require_permission
from octop.infra.agents.computer_use import agent_computer_use, set_agent_computer_use
from octop.infra.agents.teams import is_team_agent
from octop.infra.control import computer_use_session
from octop.infra.control.computer_use import (
    computer_use_status,
    install_computer_use_runtime,
    open_mac_privacy_pane,
    request_mac_permissions,
    set_target,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.server import OctopServer
from octop.infra.utils.locale import resolve_request_locale

router = APIRouter()


class ComputerUseDesktop(BaseModel):
    id: Literal["local", "remote"] = Field(
        description="local: the session Octop runs in. remote: Octop's virtual remote desktop."
    )
    display: str
    connected: bool = Field(
        default=False, description="Someone is viewing it on the remote desktop page now."
    )


class TargetBody(BaseModel):
    target: Literal["local", "remote"]


class ComputerUseStatusResponse(BaseModel):
    platform: Literal["macos", "windows", "linux"]
    installed: bool = Field(description="The open-computer-use runtime is on PATH.")
    ready: bool = Field(description="Installed, permissions granted, and the probe succeeded.")
    binary: str | None = None
    version: str | None = None
    accessibility: bool | None = Field(
        default=None, description="macOS Accessibility granted to the app running Octop."
    )
    screen_recording: bool | None = Field(
        default=None, description="macOS Screen Recording granted to the app running Octop."
    )
    missing_permissions: list[str] = Field(default_factory=list)
    display: str | None = Field(
        default=None, description="Linux: the X display computer use operates."
    )
    remote_desktop: bool | None = Field(
        default=None,
        description=(
            "Linux: true when that display is Octop's virtual remote desktop, false "
            "when it is the desktop session Octop runs in."
        ),
    )
    desktops: list[ComputerUseDesktop] = Field(
        default_factory=list,
        description=(
            "Linux: desktops computer use can reach. Two entries mean the user picks "
            "one (see PUT /computer-use/target)."
        ),
    )
    target: Literal["local", "remote"] | None = Field(
        default=None, description="Linux: the desktop the user picked; null means automatic."
    )
    missing_components: list[str] = Field(
        default_factory=list,
        description='Linux: what the host lacks: "desktop" (no display) or "at-spi2-core".',
    )
    error: str | None = None


class ComputerUseInstallResponse(BaseModel):
    ok: bool = Field(description="Whether the runtime is now installed and detected.")
    already_installed: bool = False
    install_command: str = Field(
        description="Manual npm command to run if automatic installation failed."
    )
    status: ComputerUseStatusResponse
    error: str | None = None


class OpenPermissionBody(BaseModel):
    permission: Literal["accessibility", "screenRecording"]


class AgentComputerUseResponse(BaseModel):
    enabled: bool = Field(description="Skill on and the connector attached to the expert.")
    skill_enabled: bool
    connector: str | None = Field(default=None, description="Attached MCP server name.")


class AgentComputerUseBody(BaseModel):
    enabled: bool


@router.get(
    "/computer-use/status",
    summary="Computer use runtime and permission status",
    description=(
        "Probes the bundled `open-computer-use` runtime. On macOS it also reports "
        "Accessibility and Screen Recording for the app that runs Octop. On Linux it "
        "reports the desktop it operates: Octop's remote desktop on a headless server."
    ),
    response_model=ComputerUseStatusResponse,
)
async def get_status(
    _user: Any = Depends(require_permission("desktop")),
) -> ComputerUseStatusResponse:
    status = await asyncio.to_thread(computer_use_status)
    return ComputerUseStatusResponse(**status.to_dict())


@router.post(
    "/computer-use/install",
    summary="Install the open-computer-use runtime",
    description=(
        "Runs `npm install -g open-computer-use` on the Octop host (falling back to "
        "`~/.npm-global` when the global npm prefix is not writable) and returns the "
        "refreshed status. Returns `ok: false` with `error` and `install_command` on failure."
    ),
    response_model=ComputerUseInstallResponse,
)
async def install_runtime(
    _user: Any = Depends(require_permission("desktop")),
) -> ComputerUseInstallResponse:
    result = await asyncio.to_thread(install_computer_use_runtime)
    return ComputerUseInstallResponse(**result.to_dict())


@router.post(
    "/computer-use/permissions/request",
    summary="Ask macOS for computer use permissions",
    description=(
        "Shows the system prompts and adds the app running Octop to the Accessibility "
        "and Screen Recording lists. No-op off macOS."
    ),
    status_code=204,
)
async def request_permissions(_user: Any = Depends(require_permission("desktop"))) -> None:
    await asyncio.to_thread(request_mac_permissions)


@router.post(
    "/computer-use/permissions/open",
    summary="Open the macOS privacy pane for a permission",
    status_code=204,
)
async def open_permission_pane(
    body: OpenPermissionBody,
    _user: Any = Depends(require_permission("desktop")),
) -> None:
    await asyncio.to_thread(open_mac_privacy_pane, body.permission)


@router.put(
    "/computer-use/target",
    summary="Pick the desktop computer use operates",
    description=(
        "Linux, when Octop runs in a desktop session and its virtual remote desktop "
        "is also up: `local` operates Octop's own session, `remote` the remote "
        "desktop. Applies from the next computer use session."
    ),
    response_model=ComputerUseStatusResponse,
)
async def put_target(
    body: TargetBody,
    _user: Any = Depends(require_permission("desktop")),
) -> ComputerUseStatusResponse:
    await asyncio.to_thread(set_target, body.target)
    # Stop runtimes bound to the old desktop now instead of leaving them idle.
    await computer_use_session.close_all()
    status = await asyncio.to_thread(computer_use_status)
    return ComputerUseStatusResponse(**status.to_dict())


def _owned_agent(server: OctopServer, agent_id: str, user: Any) -> Any:
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(agent_id)
    if row is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    assert_agent_owner(row, user)
    if is_team_agent(row):
        raise HTTPException(status_code=400, detail="teams use their members' computer use")
    return row


@router.get(
    "/agents/{agent_id}/computer-use",
    summary="Whether computer use is on for an expert",
    response_model=AgentComputerUseResponse,
)
async def get_agent_computer_use(
    agent_id: str,
    server: OctopServer = Depends(get_server),
    user: Any = Depends(require_permission("desktop")),
) -> AgentComputerUseResponse:
    _owned_agent(server, agent_id, user)
    assert server.app_runtime is not None
    state = agent_computer_use(server.app_runtime.agent_registry, agent_id)
    return AgentComputerUseResponse(**state.to_dict())


@router.put(
    "/agents/{agent_id}/computer-use",
    summary="Turn computer use on or off for an expert",
    description=(
        "On: enables the `open-computer-use` built-in skill and attaches the user's "
        "computer use connector (created the first time) to the expert's default "
        "MCP servers. Off: removes both."
    ),
    response_model=AgentComputerUseResponse,
)
async def put_agent_computer_use(
    agent_id: str,
    body: AgentComputerUseBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: Any = Depends(require_permission("desktop")),
) -> AgentComputerUseResponse:
    _owned_agent(server, agent_id, user)
    assert server.app_runtime is not None
    state = await set_agent_computer_use(
        server.app_runtime.agent_registry,
        agent_id,
        user_id=user.id,
        enabled=body.enabled,
        locale=resolve_request_locale(request),
    )
    return AgentComputerUseResponse(**state.to_dict())
