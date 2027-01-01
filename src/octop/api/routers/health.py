"""Public liveness and readiness probes."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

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


@router.get("/ready/", include_in_schema=False)
@router.get("/ready", summary="Readiness check", responses={503: {"description": "Not ready"}})
async def readiness(request: Request) -> JSONResponse:
    # get_server raises a 500 before initialization or after shutdown.
    server = request.app.state.octop_server
    ready = await server.is_ready()
    return JSONResponse(
        {"status": "ready" if ready else "unready"},
        status_code=200 if ready else 503,
        headers={"Cache-Control": "no-store"},
    )
