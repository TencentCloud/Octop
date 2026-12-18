"""Admin Tailscale instance attachment API."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from octop.api.deps import get_server, require_permission
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.server import OctopServer
from octop.infra.tailscale import TailscaleManager

router = APIRouter(prefix="/tailscale", tags=["tailscale"])


class TailscaleNode(BaseModel):
    hostname: str | None = None
    dns_name: str | None = None
    os: str | None = None
    online: bool = False
    active: bool = False
    relay: str | None = None
    ips: list[str] = Field(default_factory=list)
    last_seen: str | None = None
    rx_bytes: int = 0
    tx_bytes: int = 0


class TailscaleLease(BaseModel):
    held: bool = Field(False, description="True while a replica holds an unexpired lease.")
    owner: str | None = Field(None, description="Replica that holds it, as ``hostname:pid``.")
    until: int | None = Field(None, description="Lease expiry, Unix seconds.")
    expired: bool = False


class TailscaleStatusResponse(BaseModel):
    supported: bool = Field(description="False outside Docker / Linux on amd64 or arm64.")
    unsupported_reason: str | None = None
    plugin_enabled: bool = Field(description="The built-in Tailscale plugin is switched on.")
    binaries_ready: bool = Field(description="tailscale and tailscaled are downloaded.")
    daemon_running: bool
    desired: bool = Field(description="Connect was requested; the node resumes on boot.")
    auth_url: str | None = Field(
        None, description="Login URL to open in a browser while sign-in is pending."
    )
    backend_state: str | None = Field(
        None, description="tailscaled state, e.g. Running, NeedsLogin, Stopped."
    )
    dns_name: str | None = None
    ips: list[str] = Field(default_factory=list)
    online: bool = False
    lease: TailscaleLease = Field(description="Single-owner lease: only one replica runs the node.")
    tailnet_name: str | None = None
    magic_dns_suffix: str | None = None
    self: TailscaleNode | None = None
    peers: list[TailscaleNode] = Field(default_factory=list)
    health: list[str] = Field(default_factory=list)
    version: str | None = None


def _manager(server: OctopServer) -> TailscaleManager:
    mgr = server.tailscale_manager
    if mgr is None:
        raise OctopError(ErrorCode.TAILSCALE_DAEMON_FAILED, "Tailscale manager is not available")
    return mgr


@router.get(
    "/status", summary="Tailscale instance status (admin)", response_model=TailscaleStatusResponse
)
async def tailscale_status(
    server: OctopServer = Depends(get_server),
    _user: Any = Depends(require_permission("plugins")),
) -> TailscaleStatusResponse:
    return TailscaleStatusResponse.model_validate(await _manager(server).status())


@router.post(
    "/connect",
    summary="Connect Octop to a Tailscale tailnet (admin)",
    response_model=TailscaleStatusResponse,
)
async def tailscale_connect(
    server: OctopServer = Depends(get_server),
    _user: Any = Depends(require_permission("plugins")),
) -> TailscaleStatusResponse:
    status = await _manager(server).connect()
    return TailscaleStatusResponse.model_validate(status)


@router.post(
    "/disconnect",
    summary="Leave the Tailscale tailnet and stop the daemon (admin)",
    response_model=TailscaleStatusResponse,
)
async def tailscale_disconnect(
    server: OctopServer = Depends(get_server),
    _user: Any = Depends(require_permission("plugins")),
) -> TailscaleStatusResponse:
    status = await _manager(server).disconnect()
    return TailscaleStatusResponse.model_validate(status)
