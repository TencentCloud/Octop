"""Server extension discovery endpoints (e.g. sidebar navigation entries)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends

from octop.api.deps import current_user, get_server
from octop.infra.extensions import extension_nav_items
from octop.infra.server import OctopServer
from octop.infra.users.identity import User

router = APIRouter()


@router.get("/nav", summary="List sidebar navigation entries contributed by server extensions")
async def list_extension_nav(
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> dict[str, list[dict[str, Any]]]:
    items = await extension_nav_items(server, user)
    payload: list[dict[str, Any]] = []
    for item in items:
        row: dict[str, Any] = {
            "key": item.key,
            "path": item.path,
            "label": item.label,
            "labels": dict(item.labels),
            "icon": item.icon,
            "group": item.group,
            "full_page": item.full_page,
            "order": item.order,
        }
        if item.badge:
            row["badge"] = item.badge
        payload.append(row)
    return {"items": payload}
