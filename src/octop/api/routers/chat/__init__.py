"""Dashboard chat routers — WebSocket turns, thread CRUD, polish, HITL."""

from __future__ import annotations

from fastapi import APIRouter

from octop.api.routers.chat.ag_ui import router as ag_ui_router
from octop.api.routers.chat.artifacts import router as artifacts_router
from octop.api.routers.chat.history import router as history_router
from octop.api.routers.chat.notify_ws import router as notify_ws_router
from octop.api.routers.chat.routes import router as routes_router
from octop.api.routers.chat.search import router as search_router
from octop.api.routers.chat.share import router as share_router
from octop.api.routers.chat.trajectory import router as trajectory_router
from octop.api.routers.chat.ws import router as ws_router

router = APIRouter()
router.include_router(ag_ui_router)
router.include_router(artifacts_router)
router.include_router(search_router)
router.include_router(routes_router)
router.include_router(history_router)
router.include_router(share_router)
router.include_router(trajectory_router)
router.include_router(ws_router)
router.include_router(notify_ws_router)

__all__ = ["router"]
