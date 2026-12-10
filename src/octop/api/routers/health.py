"""Liveness probe (no auth)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends

from octop.api.deps import get_server

router = APIRouter()


@router.get("", summary="Health check")
async def health(server: Any = Depends(get_server)) -> dict[str, Any]:
    """Liveness probe: minimal availability status and process start timestamp. No auth required."""
    return {
        "ok": True,
        "started_at": server._started_at,
        "db": server.database_bound,
    }
