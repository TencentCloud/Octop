"""Project workspaces repository."""

from __future__ import annotations

import json
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import UNSET, DbRow, bool_int, map_rows, now_ts


def _new_workspace_id() -> str:
    return f"ws_{uuid.uuid4().hex[:16]}"


@dataclass(frozen=True)
class WorkspaceRow:
    workspace_id: str
    user_id: int
    path: str
    title: str
    description: str
    default_agent_id: str | None
    pinned: bool
    position: int
    deleted_at: int | None
    created_at: int
    updated_at: int
    storage_kind: str = "host_dir"
    storage_backend_name: str | None = None
    location: str = ""
    config_json: str = "{}"
    visibility: str = "private"

    @property
    def parsed_config(self) -> dict[str, Any]:
        try:
            data = json.loads(self.config_json or "{}")
            return data if isinstance(data, dict) else {}
        except ValueError:
            return {}

    @classmethod
    def from_row(cls, r: DbRow) -> WorkspaceRow:
        raw_default = r["default_agent_id"]
        default_agent_id = (
            str(raw_default).strip()
            if isinstance(raw_default, str) and raw_default.strip()
            else None
        )
        raw_deleted = r["deleted_at"]
        try:
            raw_kind = r["storage_kind"]
        except (KeyError, IndexError):
            raw_kind = "host_dir"
        try:
            raw_backend = r["storage_backend_name"]
        except (KeyError, IndexError):
            raw_backend = None
        try:
            raw_loc = r["location"]
        except (KeyError, IndexError):
            raw_loc = ""
        try:
            raw_cfg = r["config_json"]
        except (KeyError, IndexError):
            raw_cfg = "{}"
        try:
            raw_vis = r["visibility"]
        except (KeyError, IndexError):
            raw_vis = "private"
        path_val = str(r["path"])
        return cls(
            workspace_id=str(r["workspace_id"]),
            user_id=int(r["user_id"]),
            path=path_val,
            title=str(r["title"]),
            description=str(r["description"] or ""),
            default_agent_id=default_agent_id,
            pinned=bool(r["pinned"]),
            position=int(r["position"] or 0),
            deleted_at=int(raw_deleted) if raw_deleted is not None else None,
            created_at=int(r["created_at"]),
            updated_at=int(r["updated_at"]),
            storage_kind=str(raw_kind).strip()
            if isinstance(raw_kind, str) and raw_kind.strip()
            else "host_dir",
            storage_backend_name=str(raw_backend).strip()
            if isinstance(raw_backend, str) and raw_backend.strip()
            else None,
            location=str(raw_loc).strip()
            if isinstance(raw_loc, str) and raw_loc.strip()
            else path_val,
            config_json=str(raw_cfg) if isinstance(raw_cfg, str) and raw_cfg.strip() else "{}",
            visibility=str(raw_vis).strip()
            if isinstance(raw_vis, str) and raw_vis.strip()
            else "private",
        )


class WorkspaceRepo:
    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    def list_for_user(
        self,
        user_id: int,
        *,
        include_deleted: bool = False,
    ) -> list[WorkspaceRow]:
        where = "user_id = ?" if include_deleted else "user_id = ? AND deleted_at IS NULL"
        with self._db.connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM workspaces WHERE {where} "
                "ORDER BY pinned DESC, position ASC, updated_at DESC, workspace_id ASC",
                (user_id,),
            ).fetchall()
        return map_rows(rows, WorkspaceRow)

    def get(self, workspace_id: str) -> WorkspaceRow | None:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM workspaces WHERE workspace_id = ?",
                (workspace_id,),
            ).fetchone()
        return WorkspaceRow.from_row(row) if row else None

    def get_for_user(
        self,
        workspace_id: str,
        user_id: int,
        *,
        include_deleted: bool = False,
    ) -> WorkspaceRow | None:
        where = (
            "workspace_id = ? AND user_id = ?"
            if include_deleted
            else "workspace_id = ? AND user_id = ? AND deleted_at IS NULL"
        )
        with self._db.connect() as conn:
            row = conn.execute(
                f"SELECT * FROM workspaces WHERE {where}",
                (workspace_id, user_id),
            ).fetchone()
        return WorkspaceRow.from_row(row) if row else None

    def get_active_by_path(self, user_id: int, path: str) -> WorkspaceRow | None:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM workspaces WHERE user_id = ? AND path = ? AND deleted_at IS NULL",
                (user_id, path),
            ).fetchone()
        return WorkspaceRow.from_row(row) if row else None

    def create(
        self,
        *,
        user_id: int,
        path: str,
        title: str,
        description: str = "",
        default_agent_id: str | None = None,
        pinned: bool = False,
        storage_kind: str = "host_dir",
        storage_backend_name: str | None = None,
        location: str | None = None,
        config_json: str = "{}",
        visibility: str = "private",
        workspace_id: str | None = None,
    ) -> tuple[WorkspaceRow, bool]:
        """Register an active workspace for *user_id*, reusing active ``host_dir`` paths."""
        clean_kind = (storage_kind or "host_dir").strip() or "host_dir"
        if clean_kind == "host_dir":
            existing = self.get_active_by_path(user_id, path)
            if existing is not None:
                return existing, False
        ts = now_ts()
        ws_id = (workspace_id or "").strip() or _new_workspace_id()
        clean_agent = (
            default_agent_id.strip()
            if isinstance(default_agent_id, str) and default_agent_id.strip()
            else None
        )
        clean_backend = (
            storage_backend_name.strip()
            if isinstance(storage_backend_name, str) and storage_backend_name.strip()
            else None
        )
        clean_location = (location or "").strip() or path
        clean_cfg = (
            config_json.strip() if isinstance(config_json, str) and config_json.strip() else "{}"
        )
        clean_vis = (visibility or "private").strip() or "private"
        with self._db.transaction() as conn:
            if clean_kind == "host_dir":
                existing_tx = conn.execute(
                    "SELECT * FROM workspaces WHERE user_id = ? AND path = ? AND deleted_at IS NULL",
                    (user_id, path),
                ).fetchone()
                if existing_tx is not None:
                    return WorkspaceRow.from_row(existing_tx), False
            min_pos_row = conn.execute(
                "SELECT COALESCE(MIN(position), 0) FROM workspaces "
                "WHERE user_id = ? AND deleted_at IS NULL",
                (user_id,),
            ).fetchone()
            next_position = (
                int(min_pos_row[0]) - 1 if min_pos_row and min_pos_row[0] is not None else 0
            )
            conn.execute(
                "INSERT INTO workspaces("
                "workspace_id, user_id, path, title, description, default_agent_id, "
                "storage_kind, storage_backend_name, location, config_json, visibility, "
                "pinned, position, deleted_at, created_at, updated_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)",
                (
                    ws_id,
                    user_id,
                    path,
                    title.strip() or path,
                    description.strip(),
                    clean_agent,
                    clean_kind,
                    clean_backend,
                    clean_location,
                    clean_cfg,
                    clean_vis,
                    bool_int(pinned),
                    next_position,
                    ts,
                    ts,
                ),
            )
            created_row = conn.execute(
                "SELECT * FROM workspaces WHERE workspace_id = ?",
                (ws_id,),
            ).fetchone()
        assert created_row is not None
        return WorkspaceRow.from_row(created_row), True

    def update(
        self,
        workspace_id: str,
        user_id: int,
        *,
        title: str | object = UNSET,
        description: str | object = UNSET,
        default_agent_id: str | None | object = UNSET,
        pinned: bool | object = UNSET,
        config_json: str | object = UNSET,
        visibility: str | object = UNSET,
    ) -> WorkspaceRow | None:
        fields: list[str] = []
        params: list[object] = []
        if title is not UNSET:
            text = str(title).strip()
            if text:
                fields.append("title = ?")
                params.append(text)
        if description is not UNSET:
            fields.append("description = ?")
            params.append(str(description or "").strip())
        if default_agent_id is not UNSET:
            clean = (
                str(default_agent_id).strip()
                if isinstance(default_agent_id, str) and str(default_agent_id).strip()
                else None
            )
            fields.append("default_agent_id = ?")
            params.append(clean)
        if pinned is not UNSET:
            fields.append("pinned = ?")
            params.append(bool_int(bool(pinned)))
        if config_json is not UNSET:
            fields.append("config_json = ?")
            params.append(str(config_json or "{}"))
        if visibility is not UNSET:
            vis = str(visibility or "private").strip() or "private"
            fields.append("visibility = ?")
            params.append(vis)
        if not fields:
            return self.get_for_user(workspace_id, user_id)
        ts = now_ts()
        fields.append("updated_at = ?")
        params.append(ts)
        params.extend([workspace_id, user_id])
        with self._db.transaction() as conn:
            conn.execute(
                f"UPDATE workspaces SET {', '.join(fields)} "
                "WHERE workspace_id = ? AND user_id = ? AND deleted_at IS NULL",
                params,
            )
            row = conn.execute(
                "SELECT * FROM workspaces WHERE workspace_id = ? AND user_id = ? AND deleted_at IS NULL",
                (workspace_id, user_id),
            ).fetchone()
        return WorkspaceRow.from_row(row) if row else None

    def reorder(self, user_id: int, workspace_ids: Sequence[str]) -> list[WorkspaceRow]:
        ordered = [wid.strip() for wid in dict.fromkeys(workspace_ids) if wid and wid.strip()]
        if not ordered:
            return self.list_for_user(user_id)
        current = self.list_for_user(user_id)
        active_ids = [row.workspace_id for row in current]
        active_set = set(active_ids)
        final_order = [wid for wid in ordered if wid in active_set]
        for wid in active_ids:
            if wid not in final_order:
                final_order.append(wid)
        with self._db.transaction() as conn:
            for pos, wid in enumerate(final_order):
                conn.execute(
                    "UPDATE workspaces SET position = ? "
                    "WHERE workspace_id = ? AND user_id = ? AND deleted_at IS NULL",
                    (pos, wid, user_id),
                )
        return self.list_for_user(user_id)

    def soft_delete(self, workspace_id: str, user_id: int) -> bool:
        ts = now_ts()
        with self._db.transaction() as conn:
            cur = conn.execute(
                "UPDATE workspaces SET deleted_at = ?, updated_at = ?, pinned = 0 "
                "WHERE workspace_id = ? AND user_id = ? AND deleted_at IS NULL",
                (ts, ts, workspace_id, user_id),
            )
        return (cur.rowcount or 0) > 0
