"""Liveness and readiness probes (no auth)."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from octop.api.deps import get_server

logger = logging.getLogger(__name__)
router = APIRouter()

_READY_TIMEOUT_S = 2.0


def _ping_db(db: Any, timeout: float) -> bool:
    ping = getattr(db, "ping", None)
    if callable(ping):
        return bool(ping(timeout=timeout))
    with db.connect() as conn:
        conn.execute("SELECT 1")
    return True


def _unready_response() -> JSONResponse:
    return JSONResponse(status_code=503, content={"ok": False, "status": "unready"})


@router.get("", summary="Health check")
async def health(server: Any = Depends(get_server)) -> dict[str, Any]:
    """Liveness probe: minimal availability status and process start timestamp. No auth required."""
    return {
        "ok": True,
        "started_at": server._started_at,
        "db": server.database_bound,
    }


@router.get("/ready", summary="Readiness check")
async def ready(server: Any = Depends(get_server)) -> Any:
    """Readiness probe: verifies initialization, non-draining state, and DB connectivity."""
    if server.draining or not server.database_bound or server.services is None:
        return _unready_response()
    try:
        ok = await asyncio.wait_for(
            asyncio.to_thread(_ping_db, server.services.db, _READY_TIMEOUT_S),
            timeout=_READY_TIMEOUT_S,
        )
    except Exception as exc:  # noqa: BLE001 - unauthenticated probe must stay generic
        logger.warning("readiness DB check failed: %s", type(exc).__name__)
        return _unready_response()
    if not ok:
        return _unready_response()
    return {"ok": True, "status": "ready"}
