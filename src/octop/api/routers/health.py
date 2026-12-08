"""Liveness probe (public) and detailed operational health (admin-only)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends

from octop.api.deps import get_server, require_admin

router = APIRouter()


@router.get("", summary="Health check")
async def health(server: Any = Depends(get_server)) -> dict[str, Any]:
    """Liveness probe: minimal availability status and process start timestamp. No auth required."""
    return {
        "ok": True,
        "started_at": server._started_at,
        "db": server.database_bound,
    }


@router.get("/details", summary="Detailed operational health")
async def health_details(
    _admin: Any = Depends(require_admin()),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Operational details: user count, running agents, and IM channel health. Admin only."""
    bound = server.database_bound
    users = server.user_manager.count() if server.user_manager is not None else 0
    agents = (
        len(server.app_runtime.agent_registry.list_rows()) if server.app_runtime is not None else 0
    )
    channels: list[dict[str, Any]] = []
    runtime = getattr(server, "app_runtime", None)
    gateway = getattr(runtime, "gateway", None) if runtime is not None else None
    report = getattr(gateway, "channel_health", None)
    if callable(report):
        channels = report()
    return {
        "ok": True,
        "started_at": server._started_at,
        "db": bound,
        "users_loaded": users,
        "agents_running": agents,
        "channels": channels,
    }
