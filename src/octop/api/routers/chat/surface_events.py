"""Opt-in AG-UI activity stream backed by the authenticated Octop thread."""

from __future__ import annotations

import json
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from octop.infra.gateway.process.interactive_views import View

Surfaces = dict[str, dict[str, Any]]


class SurfaceAction(BaseModel):
    """An untrusted user submission, never an instruction to execute a tool."""

    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    name: str = Field(min_length=1, max_length=128)
    surfaceId: str = Field(min_length=1, max_length=128)
    sourceComponentId: str = Field(min_length=1, max_length=128)
    context: dict[str, str | float | bool | list[str] | None] = Field(
        default_factory=dict, max_length=64
    )
    timestamp: str | None = Field(default=None, max_length=64)

    def as_text(self, surfaces: Surfaces) -> str:
        surface = surfaces.get(self.surfaceId, {})
        for node in surface.get("components", []):
            if node["id"] != self.sourceComponentId or node.get("component") != "Button":
                continue
            action = node.get("action")
            event = action.get("event") if isinstance(action, dict) else None
            if not isinstance(event, dict) or event.get("name") != self.name:
                break
            context = event.get("context", {})
            if not isinstance(context, dict) or context.keys() != self.context.keys():
                break
            wire = json.dumps(
                {"version": "1.0", "action": self.model_dump(exclude_none=True)},
                ensure_ascii=False,
                separators=(",", ":"),
            )
            if len(wire) <= 16000:
                return wire
        raise HTTPException(422, "Unknown or outdated surface action")


def snapshot(sid: str, operations: list[dict[str, Any]], status: str) -> dict[str, Any]:
    return {
        "type": "ACTIVITY_SNAPSHOT",
        "messageId": "a2ui-surface-" + sid,
        "activityType": "a2ui-surface",
        "content": {"a2ui_operations": operations, "status": status},
        "replace": True,
    }


def replay(surfaces: Surfaces) -> list[dict[str, Any]]:
    return [
        {"type": "STATE_SNAPSHOT", "snapshot": {"surfaceIds": list(surfaces)}},
        *(
            snapshot(sid, [{"version": "1.0", "createSurface": value}], "ready")
            for sid, value in surfaces.items()
        ),
    ]


class Activities:
    """Only complete NDJSON operations are announced before the final validated snapshot."""

    def __init__(self, surfaces: Surfaces) -> None:
        self.surfaces = surfaces
        self.pending: list[dict[str, Any]] = []
        self.sid = ""
        self.count = 0

    def line(self, line: str) -> None:
        if not line.strip() or self.count >= 128:
            return
        try:
            op = json.loads(line)
            if not isinstance(op, dict) or op.get("version") != "1.0" or len(op) != 2:
                return
            verb = next(k for k in op if k != "version")
            body = op[verb]
            sid = body.get("surfaceId") if isinstance(body, dict) else None
            if not isinstance(sid, str) or not 1 <= len(sid) <= 128:
                return
            json.dumps(op, ensure_ascii=False, allow_nan=False).encode("utf-8")
        except (ValueError, RecursionError):
            return
        if verb == "createSurface" and not self.sid:
            if body.get("catalogId") not in (
                "urn:octop:ui:1",
                "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
            ):
                return
            self.sid = sid
            self.pending.append(snapshot(sid, [op], "building"))
        elif sid == self.sid and verb in ("updateDataModel", "updateComponents"):
            self.pending.append(
                {
                    "type": "ACTIVITY_DELTA",
                    "messageId": "a2ui-surface-" + sid,
                    "activityType": "a2ui-surface",
                    "patch": [{"op": "add", "path": "/a2ui_operations/-", "value": op}],
                }
            )
        else:
            return
        self.count += 1

    def invalid(self) -> None:
        if self.sid:
            saved = self.surfaces.get(self.sid)
            self.pending.append(
                snapshot(
                    self.sid,
                    [{"version": "1.0", "createSurface": saved}] if saved else [],
                    "ready" if saved else "failed",
                )
            )
        self.sid = ""
        self.count = 0

    def complete(self, view: View) -> None:
        if not isinstance(view.data, list):
            return
        op = view.data[-1]
        sid = next(v for k, v in op.items() if k != "version")["surfaceId"]
        saved = self.surfaces.get(sid)
        data = [{"version": "1.0", "createSurface": saved}] if saved else [op]
        self.pending.append(snapshot(sid, data, "ready" if saved else "deleted"))
        self.pending.append(
            {
                "type": "STATE_DELTA",
                "delta": [{"op": "replace", "path": "/surfaceIds", "value": list(self.surfaces)}],
            }
        )
        self.sid = ""
        self.count = 0
