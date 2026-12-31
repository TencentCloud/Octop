"""Computer use: host runtime status, macOS permissions, and Linux desktop target.

Computer use operates the desktop of the machine running Octop, so every route
needs the ``desktop`` permission (same trust level as the remote desktop).
"""

from __future__ import annotations

import asyncio
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field

from octop.api.deps import require_permission
from octop.infra.control import computer_use_session
from octop.infra.control.computer_use import (
    capture_screen,
    computer_use_status,
    open_mac_privacy_pane,
    request_mac_permissions,
    set_target,
)
from octop.infra.control.desktop.session import capture_executor
from octop.infra.errors import ErrorCode, OctopError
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


class OpenPermissionBody(BaseModel):
    permission: Literal["accessibility", "screenRecording"]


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


@router.get(
    "/computer-use/screen",
    summary="Picture of the desktop computer use operates",
    description=(
        "One JPEG, scaled down to `width`. Live Control on another Octop shows it "
        "while an expert here operates this desktop."
    ),
    response_class=Response,
    responses={200: {"content": {"image/jpeg": {}}}},
)
async def get_screen(
    request: Request,
    width: int = Query(default=960, ge=240, le=1920),
    _user: Any = Depends(require_permission("desktop")),
) -> Response:
    loop = asyncio.get_running_loop()
    image = await loop.run_in_executor(capture_executor(), capture_screen, width)
    if image is None:
        raise OctopError.localized(
            ErrorCode.DESKTOP_CAPTURE_FAILED, resolve_request_locale(request)
        )
    return Response(image, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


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
