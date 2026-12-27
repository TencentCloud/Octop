"""Project workspaces repository."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass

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

    @classmethod
    def from_row(cls, r: DbRow) -> WorkspaceRow:
        raw_default = r["default_agent_id"]
        default_agent_id = (
            str(raw_default).strip()
            if isinstance(raw_default, str) and raw_default.strip()
            else None
        )
        raw_deleted = r["deleted_at"]
        return cls(
            workspace_id=str(r["workspace_id"]),
            user_id=int(r["user_id"]),
            path=str(r["path"]),
            title=str(r["title"]),
            description=str(r["description"] or ""),
            default_agent_id=default_agent_id,
            pinned=bool(r["pinned"]),
            position=int(r["position"] or 0),
            deleted_at=int(raw_deleted) if raw_deleted is not None else None,
            created_at=int(r["created_at"]),
            updated_at=int(r["updated_at"]),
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
    ) -> tuple[WorkspaceRow, bool]:
        """Register an active workspace for *user_id*, or reuse an existing active path."""
        existing = self.get_active_by_path(user_id, path)
        if existing is not None:
            return existing, False
        ts = now_ts()
        ws_id = _new_workspace_id()
        clean_agent = (
            default_agent_id.strip()
            if isinstance(default_agent_id, str) and default_agent_id.strip()
            else None
        )
        with self._db.transaction() as conn:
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
                "pinned, position, deleted_at, created_at, updated_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)",
                (
                    ws_id,
                    user_id,
                    path,
                    title.strip() or path,
                    description.strip(),
                    clean_agent,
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
