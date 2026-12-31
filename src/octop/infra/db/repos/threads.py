"""Threads table — conversation metadata for history listing and /resume."""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

from octop.infra.db.lease import (
    LEASE_SECONDS,
    claim_lease_sql,
    opt_int,
    release_lease_sql,
    renew_lease_sql,
)
from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import (
    DbRow,
    bool_int,
    map_rows,
    now_ts,
    sql_in_placeholders,
)
from octop.infra.db.repos.search_outbox import SearchOutboxRepo
from octop.infra.utils.thread_artifact import (
    MAX_THREAD_ARTIFACTS,
    ThreadArtifact,
    merge_thread_artifacts,
    parse_thread_artifacts,
    serialize_thread_artifacts,
)

__all__ = [
    "MAX_THREAD_ARTIFACTS",
    "ThreadArchiveFilter",
    "ThreadArtifact",
    "ThreadRepo",
    "ThreadRow",
    "clip_thread_title",
    "merge_thread_artifacts",
    "parse_thread_artifacts",
    "serialize_thread_artifacts",
]

ThreadArchiveFilter = Literal["active", "archived", "all"]


def _archive_filter_clause(archived: ThreadArchiveFilter) -> str:
    if archived == "active":
        return " AND archived_at IS NULL"
    if archived == "archived":
        return " AND archived_at IS NOT NULL"
    if archived == "all":
        return ""
    msg = f"unsupported archived filter: {archived!r}"
    raise ValueError(msg)


def _escape_like_pattern(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@dataclass(frozen=True)
class ThreadRow:
    id: int
    thread_id: str
    agent_id: str
    user_id: int
    channel_type: str
    session_key: str
    title: str | None
    last_active: int
    created_at: int
    pinned: bool = False
    model_ref: str | None = None
    reasoning_mode: str | None = None
    reasoning_effort: str | None = None
    artifacts: tuple[ThreadArtifact, ...] = field(default_factory=tuple)
    conversation_mode: str | None = None
    pending_plan_path: str | None = None
    hitl_policy: str | None = None
    contributed: bool = False
    workspace_id: str | None = None
    cwd: str | None = None
    expert_id: str | None = None
    workspace_snapshot_json: str | None = None
    turn_lease_owner: str | None = None
    turn_lease_token: str | None = None
    turn_lease_until: int | None = None
    archived_at: int | None = None

    last_turn_json: str | None = field(default=None, repr=False)

    @property
    def archived(self) -> bool:
        return self.archived_at is not None

    @property
    def last_turn(self) -> dict[str, Any] | None:
        if not self.last_turn_json:
            return None
        data: dict[str, Any] = json.loads(self.last_turn_json)
        return {k: v for k, v in data.items() if not k.startswith("_")}

    @classmethod
    def from_row(cls, r: DbRow) -> ThreadRow:
        try:
            raw_artifacts = r["artifacts"]
        except (KeyError, IndexError):
            raw_artifacts = None
        try:
            conversation_mode = r["conversation_mode"]
        except (KeyError, IndexError):
            conversation_mode = None
        try:
            pending_plan_path = r["pending_plan_path"]
        except (KeyError, IndexError):
            pending_plan_path = None
        try:
            hitl_policy = r["hitl_policy"]
        except (KeyError, IndexError):
            hitl_policy = None
        try:
            contributed = bool(r["contributed"])
        except (KeyError, IndexError):
            contributed = False
        try:
            last_turn_json = r["last_turn_json"]
        except (KeyError, IndexError):
            last_turn_json = None
        try:
            raw_workspace_id = r["workspace_id"]
        except (KeyError, IndexError):
            raw_workspace_id = None
        try:
            raw_cwd = r["cwd"]
        except (KeyError, IndexError):
            raw_cwd = None
        try:
            raw_expert_id = r["expert_id"]
        except (KeyError, IndexError):
            raw_expert_id = None
        try:
            raw_ws_snapshot = r["workspace_snapshot_json"]
        except (KeyError, IndexError):
            raw_ws_snapshot = None
        try:
            raw_lease_owner = r["turn_lease_owner"]
        except (KeyError, IndexError):
            raw_lease_owner = None
        try:
            raw_lease_token = r["turn_lease_token"]
        except (KeyError, IndexError):
            raw_lease_token = None
        try:
            raw_lease_until = r["turn_lease_until"]
        except (KeyError, IndexError):
            raw_lease_until = None
        try:
            raw_archived_at = r["archived_at"]
        except (KeyError, IndexError):
            raw_archived_at = None
        return cls(
            id=r["id"],
            thread_id=r["thread_id"],
            agent_id=r["agent_id"],
            user_id=r["user_id"],
            channel_type=r["channel_type"],
            session_key=r["session_key"],
            title=r["title"],
            last_active=r["last_active"],
            created_at=r["created_at"],
            pinned=bool(r["pinned"]),
            model_ref=r["model_ref"],
            reasoning_mode=r["reasoning_mode"],
            reasoning_effort=r["reasoning_effort"],
            artifacts=tuple(parse_thread_artifacts(raw_artifacts)),
            conversation_mode=str(conversation_mode) if conversation_mode else None,
            pending_plan_path=str(pending_plan_path) if pending_plan_path else None,
            hitl_policy=str(hitl_policy) if hitl_policy else None,
            last_turn_json=last_turn_json,
            contributed=contributed,
            workspace_id=str(raw_workspace_id).strip()
            if isinstance(raw_workspace_id, str) and raw_workspace_id.strip()
            else None,
            cwd=str(raw_cwd).strip() if isinstance(raw_cwd, str) and raw_cwd.strip() else None,
            expert_id=str(raw_expert_id).strip()
            if isinstance(raw_expert_id, str) and raw_expert_id.strip()
            else None,
            workspace_snapshot_json=str(raw_ws_snapshot)
            if isinstance(raw_ws_snapshot, str) and raw_ws_snapshot.strip()
            else None,
            turn_lease_owner=str(raw_lease_owner).strip()
            if isinstance(raw_lease_owner, str) and raw_lease_owner.strip()
            else None,
            turn_lease_token=str(raw_lease_token).strip()
            if isinstance(raw_lease_token, str) and raw_lease_token.strip()
            else None,
            turn_lease_until=opt_int(raw_lease_until),
            archived_at=opt_int(raw_archived_at),
        )


def clip_thread_title(title: str, *, max_len: int = 40) -> str:
    """Bound stored thread titles; longer names end with an ellipsis.

    Whitespace is collapsed so auto-titles from multi-line messages stay tidy.
    Exact-length titles (no longer source) are kept without forcing ``…``.
    """
    text = " ".join((title or "").split())
    if not text:
        return ""
    if max_len <= 1:
        return "…"
    if len(text) <= max_len:
        return text
    return f"{text[: max_len - 1].rstrip()}…"


def repair_legacy_thread_title(title: str | None, *, max_len: int = 40) -> str | None:
    """Rewrite hard-cut titles that hit the cap without an ellipsis.

    Pre-clipping storage truncated at ``max_len`` with no ``…``. New writes
    from :func:`clip_thread_title` always end with ``…`` when shortened.
    Title-repair migration and optional repo helpers use this.

    Legitimate full-length titles of exactly ``max_len`` without ellipsis are
    indistinguishable and get the same rewrite once during migration — rare.
    """
    if title is None:
        return None
    text = " ".join(title.split())
    if not text:
        return None
    if text.endswith("…") or text.endswith("..."):
        fixed = clip_thread_title(text, max_len=max_len)
        return fixed or None
    if len(text) == max_len:
        return f"{text[: max_len - 1].rstrip()}…"
    fixed = clip_thread_title(text, max_len=max_len)
    return fixed or None


def repair_all_legacy_thread_titles(db: DatabasePool) -> int:
    """Persist :func:`repair_legacy_thread_title` for every row. Returns update count."""
    updated = 0
    with db.transaction() as conn:
        rows = conn.execute(
            "SELECT thread_id, title FROM threads WHERE title IS NOT NULL"
        ).fetchall()
        for r in rows:
            thread_id = str(r["thread_id"])
            title = r["title"]
            fixed = repair_legacy_thread_title(title if isinstance(title, str) else str(title))
            if fixed is not None and fixed != title:
                conn.execute(
                    "UPDATE threads SET title = ? WHERE thread_id = ?",
                    (fixed, thread_id),
                )
                updated += 1
    return updated


class ThreadRepo:
    def __init__(
        self, db: DatabasePool, search_outbox_repo: SearchOutboxRepo | None = None
    ) -> None:
        self._db = db
        self._search = search_outbox_repo or SearchOutboxRepo(db)

    def _enqueue_thread_op(
        self,
        conn: Any,
        op: str,
        thread_id: str,
        *,
        thread_user_id: int | None = None,
        agent_id: str | None = None,
        contributed: bool | None = None,
        force_if_indexed: bool = True,
    ) -> None:
        self._search.enqueue_thread_if_eligible_in_tx(
            conn,
            op,
            thread_id,
            thread_user_id=thread_user_id,
            agent_id=agent_id,
            contributed=contributed,
            force_if_indexed=force_if_indexed,
        )

    def insert(
        self,
        *,
        thread_id: str,
        agent_id: str,
        user_id: int,
        channel_type: str,
        session_key: str,
        title: str | None = None,
        last_active: int | None = None,
    ) -> None:
        ts = now_ts()
        clipped = clip_thread_title(title) if title else None
        with self._db.transaction() as conn:
            conn.execute(
                "INSERT INTO threads(thread_id, agent_id, user_id, channel_type, "
                "session_key, title, last_active, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    thread_id,
                    agent_id,
                    user_id,
                    channel_type,
                    session_key,
                    clipped,
                    ts if last_active is None else last_active,
                    ts,
                ),
            )
            conn.execute(
                "INSERT INTO thread_history_projection(thread_id, status, updated_at, error) "
                "VALUES (?, 'ready', ?, NULL) ON CONFLICT(thread_id) DO NOTHING",
                (thread_id, ts),
            )
            if clipped:
                self._enqueue_thread_op(
                    conn,
                    "upsert_title",
                    thread_id,
                    thread_user_id=user_id,
                    agent_id=agent_id,
                    contributed=False,
                )

    def get(self, thread_id: str) -> ThreadRow | None:
        with self._db.connect() as conn:
            r = conn.execute("SELECT * FROM threads WHERE thread_id = ?", (thread_id,)).fetchone()
        return ThreadRow.from_row(r) if r else None

    def save_swarm(self, thread_id: str, run_id: str, board: str) -> None:
        with self._db.transaction() as conn:
            conn.execute(
                "INSERT INTO thread_swarm_runs(thread_id, run_id, board_json) VALUES (?, ?, ?) "
                "ON CONFLICT(run_id) DO UPDATE SET board_json = excluded.board_json "
                "WHERE thread_swarm_runs.thread_id = excluded.thread_id",
                (thread_id, run_id, board),
            )

    def get_swarm(self, thread_id: str, run_id: str) -> str | None:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT board_json FROM thread_swarm_runs WHERE thread_id = ? AND run_id = ?",
                (thread_id, run_id),
            ).fetchone()
        return str(row["board_json"]) if row else None

    def save_turn(self, thread_id: str, turn_id: str, data: str, expected: str | None) -> bool:
        """Only the current owner may advance an existing turn or resume it."""
        with self._db.transaction() as conn:
            result = conn.execute(
                "UPDATE threads SET last_turn_id=?, last_turn_json=? WHERE thread_id=?"
                + (
                    " AND last_turn_json=?"
                    if expected is not None
                    else " AND last_turn_json IS NULL"
                ),
                (turn_id, data, thread_id, expected)
                if expected is not None
                else (turn_id, data, thread_id),
            )
            return bool(result.rowcount)

    def list_ids_for_agent(self, agent_id: str) -> set[str]:
        """Every thread id stored for ``agent_id``, with no row cap."""
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT thread_id FROM threads WHERE agent_id = ?",
                (agent_id,),
            ).fetchall()
        return {str(row["thread_id"]) for row in rows}

    def list_for_user(self, user_id: int) -> list[tuple[str, str]]:
        """``(agent_id, thread_id)`` pairs owned by ``user_id``."""
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT agent_id, thread_id FROM threads WHERE user_id = ?",
                (user_id,),
            ).fetchall()
        return [(str(row["agent_id"]), str(row["thread_id"])) for row in rows]

    def list_threads_for_user(
        self,
        user_id: int,
        *,
        limit: int = 500,
        archived: ThreadArchiveFilter = "active",
    ) -> list[ThreadRow]:
        """Return threads owned by ``user_id`` ordered by pin and recent activity."""
        clause = _archive_filter_clause(archived)
        with self._db.connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM threads WHERE user_id = ?{clause} "
                "ORDER BY pinned DESC, "
                "CASE WHEN last_active > 0 THEN last_active ELSE created_at END DESC, "
                "thread_id DESC LIMIT ?",
                (user_id, limit),
            ).fetchall()
        return map_rows(rows, ThreadRow)

    def set_workspace(
        self,
        thread_id: str,
        *,
        workspace_id: str | None,
        cwd: str | None | object = ...,
        workspace_snapshot_json: str | None | object = ...,
        expert_id: str | None | object = ...,
    ) -> None:
        """Bind or update a thread's workspace ownership (optionally pinning ``cwd`` / ``expert_id``)."""
        clean_ws = (
            workspace_id.strip() if isinstance(workspace_id, str) and workspace_id.strip() else None
        )
        sets = ["workspace_id = ?"]
        params: list[Any] = [clean_ws]
        if cwd is not ...:
            sets.append("cwd = ?")
            params.append(cwd.strip() if isinstance(cwd, str) and cwd.strip() else None)
        if workspace_snapshot_json is not ...:
            sets.append("workspace_snapshot_json = ?")
            params.append(
                workspace_snapshot_json
                if isinstance(workspace_snapshot_json, str) and workspace_snapshot_json.strip()
                else None
            )
        if expert_id is not ...:
            sets.append("expert_id = ?")
            params.append(
                expert_id.strip() if isinstance(expert_id, str) and expert_id.strip() else None
            )
        params.append(thread_id)
        with self._db.transaction() as conn:
            conn.execute(f"UPDATE threads SET {', '.join(sets)} WHERE thread_id = ?", params)

    def set_expert(self, thread_id: str, expert_id: str | None) -> ThreadRow | None:
        """Update the optional associated expert for a project thread."""
        clean_expert = (
            expert_id.strip() if isinstance(expert_id, str) and expert_id.strip() else None
        )
        with self._db.transaction() as conn:
            conn.execute(
                "UPDATE threads SET expert_id = ? WHERE thread_id = ?",
                (clean_expert, thread_id),
            )
            row = conn.execute("SELECT * FROM threads WHERE thread_id = ?", (thread_id,)).fetchone()
        return ThreadRow.from_row(row) if row else None

    def list_by_workspace(
        self,
        workspace_id: str,
        user_id: int,
        *,
        limit: int = 200,
        archived: ThreadArchiveFilter = "active",
    ) -> list[ThreadRow]:
        """Return threads bound to ``workspace_id`` owned by ``user_id``."""
        clause = _archive_filter_clause(archived)
        with self._db.connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM threads WHERE workspace_id = ? AND user_id = ?{clause} "
                "ORDER BY pinned DESC, "
                "CASE WHEN last_active > 0 THEN last_active ELSE created_at END DESC, "
                "thread_id DESC LIMIT ?",
                (workspace_id, user_id, limit),
            ).fetchall()
        return map_rows(rows, ThreadRow)

    def claim_turn_lease(
        self,
        thread_id: str,
        *,
        owner: str,
        lease_seconds: int = LEASE_SECONDS,
    ) -> str | None:
        """Claim a single-writer turn lease on *thread_id*; returns fence token or ``None``."""
        token = uuid.uuid4().hex
        sql = claim_lease_sql(
            self._db.dialect,
            table="threads",
            id_column="thread_id",
            owner_column="turn_lease_owner",
            token_column="turn_lease_token",
            until_column="turn_lease_until",
        )
        with self._db.transaction() as conn:
            row = conn.execute(sql, (owner, token, int(lease_seconds), thread_id)).fetchone()
        return token if row is not None else None

    def renew_turn_lease(
        self,
        thread_id: str,
        *,
        token: str,
        lease_seconds: int = LEASE_SECONDS,
    ) -> bool:
        """Extend an active turn lease only if *token* still matches."""
        sql = renew_lease_sql(
            self._db.dialect,
            table="threads",
            id_column="thread_id",
            token_column="turn_lease_token",
            until_column="turn_lease_until",
        )
        with self._db.transaction() as conn:
            cur = conn.execute(sql, (int(lease_seconds), thread_id, token))
            return int(cur.rowcount or 0) > 0

    def release_turn_lease(self, thread_id: str, *, token: str) -> bool:
        """Release a turn lease only if *token* still matches."""
        sql = release_lease_sql(
            table="threads",
            id_column="thread_id",
            owner_column="turn_lease_owner",
            token_column="turn_lease_token",
            until_column="turn_lease_until",
        )
        with self._db.transaction() as conn:
            cur = conn.execute(sql, (thread_id, token))
            return int(cur.rowcount or 0) > 0

    def latest_user_activity(self, agent_id: str) -> int | None:
        """Latest thread touch for ``agent_id``, ignoring empty threads.

        ``last_active`` of 0 means the thread has no turns yet. Proactive care
        uses this as the idle clock; the scheduler separately ignores a touch
        that is only our own care push.
        """
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT MAX(last_active) FROM threads WHERE agent_id = ? AND last_active > 0",
                (agent_id,),
            ).fetchone()
        if row is None or row[0] is None:
            return None
        return int(row[0])

    def latest_activity_by_agent(self, user_id: int, agent_ids: list[str]) -> dict[str, int]:
        """Latest own-thread touch per agent.

        ``last_active`` of 0 means the thread has no turns yet, so those rows
        are ignored. Another user's threads on a shared expert do not count.
        """
        if not agent_ids:
            return {}
        placeholders = sql_in_placeholders(len(agent_ids))
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT agent_id, MAX(last_active) AS last_active FROM threads "
                f"WHERE user_id = ? AND last_active > 0 AND archived_at IS NULL "
                f"AND agent_id IN ({placeholders}) "
                "GROUP BY agent_id",
                (user_id, *agent_ids),
            ).fetchall()
        return {str(row["agent_id"]): int(row["last_active"]) for row in rows}

    def list_by_agent(
        self,
        *,
        agent_id: str,
        limit: int = 50,
        archived: ThreadArchiveFilter = "active",
    ) -> list[ThreadRow]:
        # last_active=0 is "no turns yet" (has_messages sentinel). Fall back to
        # created_at so brand-new empty threads sort to the top of the sidebar
        # instead of sinking below every previously active chat.
        clause = _archive_filter_clause(archived)
        with self._db.connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM threads WHERE agent_id = ?{clause} "
                "ORDER BY pinned DESC, "
                "CASE WHEN last_active > 0 THEN last_active ELSE created_at END DESC, "
                "thread_id DESC LIMIT ?",
                (agent_id, limit),
            ).fetchall()
        return map_rows(rows, ThreadRow)

    def list_by_agent_user(
        self,
        *,
        agent_id: str,
        user_id: int,
        limit: int = 50,
        archived: ThreadArchiveFilter = "active",
    ) -> list[ThreadRow]:
        clause = _archive_filter_clause(archived)
        with self._db.connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM threads WHERE agent_id = ? AND user_id = ?{clause} "
                "ORDER BY pinned DESC, "
                "CASE WHEN last_active > 0 THEN last_active ELSE created_at END DESC, "
                "thread_id DESC LIMIT ?",
                (agent_id, user_id, limit),
            ).fetchall()
        return map_rows(rows, ThreadRow)

    def list_visible(
        self,
        *,
        agent_id: str,
        user_id: int,
        limit: int = 50,
        archived: ThreadArchiveFilter = "active",
    ) -> list[ThreadRow]:
        """Own threads plus conversations contributed to this shared expert."""
        clause = _archive_filter_clause(archived)
        with self._db.connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM threads WHERE agent_id = ? "
                f"AND (user_id = ? OR contributed = 1){clause} "
                "ORDER BY pinned DESC, "
                "CASE WHEN last_active > 0 THEN last_active ELSE created_at END DESC, "
                "thread_id DESC LIMIT ?",
                (agent_id, user_id, limit),
            ).fetchall()
        return map_rows(rows, ThreadRow)

    def set_contributed(self, thread_id: str, contributed: bool) -> None:
        with self._db.transaction() as conn:
            conn.execute(
                "UPDATE threads SET contributed = ? WHERE thread_id = ?",
                (bool_int(contributed), thread_id),
            )
            self._enqueue_thread_op(
                conn,
                "sync_thread_meta",
                thread_id,
                contributed=contributed,
                force_if_indexed=True,
            )

    def list_by_session(
        self,
        *,
        session_key: str,
        limit: int = 50,
        archived: ThreadArchiveFilter = "active",
    ) -> list[ThreadRow]:
        clause = _archive_filter_clause(archived)
        with self._db.connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM threads WHERE session_key = ?{clause} "
                "ORDER BY "
                "CASE WHEN last_active > 0 THEN last_active ELSE created_at END DESC, "
                "thread_id DESC LIMIT ?",
                (session_key, limit),
            ).fetchall()
        return map_rows(rows, ThreadRow)

    def latest_active_for_session(self, *, session_key: str) -> ThreadRow | None:
        """Newest conversation on this channel session that already has a turn.

        ``last_active`` of 0 is an empty thread. A blank chat created later must
        not hide the conversation the user last spoke in.
        """
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM threads WHERE session_key = ? AND last_active > 0 "
                "AND archived_at IS NULL "
                "ORDER BY last_active DESC, thread_id DESC LIMIT 1",
                (session_key,),
            ).fetchone()
        return ThreadRow.from_row(row) if row else None

    def set_title_if_null(self, thread_id: str, title: str) -> None:
        with self._db.transaction() as conn:
            cur = conn.execute(
                "UPDATE threads SET title = ? WHERE thread_id = ? AND title IS NULL",
                (clip_thread_title(title), thread_id),
            )
            if int(cur.rowcount or 0) > 0:
                self._enqueue_thread_op(conn, "upsert_title", thread_id)

    def update_title(self, thread_id: str, title: str) -> None:
        with self._db.transaction() as conn:
            cur = conn.execute(
                "UPDATE threads SET title = ? WHERE thread_id = ?",
                (clip_thread_title(title), thread_id),
            )
            if int(cur.rowcount or 0) > 0:
                self._enqueue_thread_op(conn, "upsert_title", thread_id)

    def set_pinned(self, thread_id: str, pinned: bool) -> None:
        with self._db.transaction() as conn:
            conn.execute(
                "UPDATE threads SET pinned = ? WHERE thread_id = ?",
                (bool_int(pinned), thread_id),
            )

    def set_archived(self, thread_id: str, archived: bool) -> int | None:
        """Archive or unarchive a thread. Archiving idempotently sets ``archived_at`` and clears ``pinned``."""
        with self._db.transaction() as conn:
            if archived:
                ts = now_ts()
                conn.execute(
                    "UPDATE threads SET archived_at = COALESCE(archived_at, ?), pinned = 0 "
                    "WHERE thread_id = ?",
                    (ts, thread_id),
                )
                row = conn.execute(
                    "SELECT archived_at FROM threads WHERE thread_id = ?",
                    (thread_id,),
                ).fetchone()
                return opt_int(row["archived_at"]) if row is not None else None
            conn.execute(
                "UPDATE threads SET archived_at = NULL WHERE thread_id = ?",
                (thread_id,),
            )
            return None

    def unarchive_if_archived(self, thread_id: str) -> bool:
        """Clear ``archived_at`` only when the thread is currently archived."""
        with self._db.transaction() as conn:
            cur = conn.execute(
                "UPDATE threads SET archived_at = NULL WHERE thread_id = ? AND archived_at IS NOT NULL",
                (thread_id,),
            )
        return int(cur.rowcount or 0) > 0

    def archived_counts_by_group(self, user_id: int) -> list[tuple[str | None, str, int]]:
        """Aggregate non-empty archived thread counts by ``(workspace_id, agent_id)``."""
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT workspace_id, agent_id, COUNT(*) AS cnt "
                "FROM threads "
                "WHERE user_id = ? AND archived_at IS NOT NULL "
                "AND (title IS NOT NULL OR last_active > 0) "
                "GROUP BY workspace_id, agent_id",
                (user_id,),
            ).fetchall()
        out: list[tuple[str | None, str, int]] = []
        for row in rows:
            raw_ws = row["workspace_id"]
            ws_id = str(raw_ws).strip() if isinstance(raw_ws, str) and raw_ws.strip() else None
            out.append((ws_id, str(row["agent_id"]), int(row["cnt"] or 0)))
        return out

    def list_archived_for_user(
        self,
        user_id: int,
        *,
        active_workspace_ids: Collection[str] | None = None,
        scope: Literal["all", "workspace", "bot", "ungrouped"] = "all",
        workspace_id: str | None = None,
        agent_id: str | None = None,
        q: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[ThreadRow], int]:
        """Return paginated non-empty archived threads for *user_id*, newest archive first."""
        conditions = [
            "user_id = ?",
            "archived_at IS NOT NULL",
            "(title IS NOT NULL OR last_active > 0)",
        ]
        params: list[Any] = [user_id]
        ws_list = (
            [wid.strip() for wid in dict.fromkeys(active_workspace_ids) if wid and wid.strip()]
            if active_workspace_ids is not None
            else None
        )
        clean_ws = (
            workspace_id.strip() if isinstance(workspace_id, str) and workspace_id.strip() else None
        )
        clean_agent = agent_id.strip() if isinstance(agent_id, str) and agent_id.strip() else None

        if clean_ws is not None:
            conditions.append("workspace_id = ?")
            params.append(clean_ws)
        if clean_agent is not None:
            conditions.append("agent_id = ?")
            params.append(clean_agent)
            if scope == "bot" and ws_list:
                placeholders = sql_in_placeholders(len(ws_list))
                conditions.append(
                    f"(workspace_id IS NULL OR workspace_id = '' OR workspace_id NOT IN ({placeholders}))"
                )
                params.extend(ws_list)
        elif clean_ws is None:
            if scope == "workspace":
                if ws_list is not None:
                    if not ws_list:
                        return [], 0
                    placeholders = sql_in_placeholders(len(ws_list))
                    conditions.append(f"workspace_id IN ({placeholders})")
                    params.extend(ws_list)
                else:
                    conditions.append("(workspace_id IS NOT NULL AND workspace_id != '')")
            elif scope == "bot":
                conditions.append("agent_id NOT LIKE 'ws\\_%' ESCAPE '\\'")
                if ws_list:
                    placeholders = sql_in_placeholders(len(ws_list))
                    conditions.append(
                        f"(workspace_id IS NULL OR workspace_id = '' OR workspace_id NOT IN ({placeholders}))"
                    )
                    params.extend(ws_list)
            elif scope == "ungrouped":
                conditions.append("agent_id LIKE 'ws\\_%' ESCAPE '\\'")
                if ws_list:
                    placeholders = sql_in_placeholders(len(ws_list))
                    conditions.append(
                        f"(workspace_id IS NULL OR workspace_id = '' OR workspace_id NOT IN ({placeholders}))"
                    )
                    params.extend(ws_list)

        clean_q = q.strip() if isinstance(q, str) and q.strip() else None
        if clean_q is not None:
            conditions.append("LOWER(COALESCE(title, '')) LIKE ? ESCAPE '\\'")
            params.append(f"%{_escape_like_pattern(clean_q.lower())}%")

        where_sql = " AND ".join(conditions)
        with self._db.connect() as conn:
            total_row = conn.execute(
                f"SELECT COUNT(*) AS cnt FROM threads WHERE {where_sql}",
                params,
            ).fetchone()
            total = int(total_row["cnt"] or 0) if total_row is not None else 0
            if total == 0:
                return [], 0
            rows = conn.execute(
                f"SELECT * FROM threads WHERE {where_sql} "
                "ORDER BY archived_at DESC, thread_id DESC LIMIT ? OFFSET ?",
                [*params, limit, offset],
            ).fetchall()
        return map_rows(rows, ThreadRow), total

    def update_composer(
        self,
        thread_id: str,
        *,
        model_ref: str | None | object = ...,
        reasoning_mode: str | None | object = ...,
        reasoning_effort: str | None | object = ...,
        conversation_mode: str | None | object = ...,
        pending_plan_path: str | None | object = ...,
        hitl_policy: str | None | object = ...,
    ) -> None:
        fields: list[str] = []
        params: list[object] = []
        for column, value in (
            ("model_ref", model_ref),
            ("reasoning_mode", reasoning_mode),
            ("reasoning_effort", reasoning_effort),
            ("conversation_mode", conversation_mode),
            ("pending_plan_path", pending_plan_path),
            ("hitl_policy", hitl_policy),
        ):
            if value is ...:
                continue
            fields.append(f"{column} = ?")
            params.append(value)
        if not fields:
            return
        params.append(thread_id)
        with self._db.transaction() as conn:
            conn.execute(
                f"UPDATE threads SET {', '.join(fields)} WHERE thread_id = ?",
                params,
            )

    def touch_last_active(self, thread_id: str) -> None:
        with self._db.transaction() as conn:
            cur = conn.execute(
                "UPDATE threads SET last_active = ?, archived_at = NULL WHERE thread_id = ?",
                (now_ts(), thread_id),
            )
            if int(cur.rowcount or 0) > 0:
                self._enqueue_thread_op(conn, "sync_thread_meta", thread_id)

    def append_artifacts(
        self,
        thread_id: str,
        paths: Sequence[str],
        *,
        agent_id: str = "",
    ) -> None:
        aid = (agent_id or "").strip()
        incoming = [
            ThreadArtifact(path=p.strip(), agent_id=aid)
            for p in paths
            if isinstance(p, str) and p.strip()
        ]
        if not incoming:
            return
        with self._db.transaction() as conn:
            row = conn.execute(
                "SELECT artifacts FROM threads WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
            if row is None:
                return
            current = parse_thread_artifacts(row["artifacts"])
            merged = merge_thread_artifacts(current, incoming)
            if merged == current:
                return
            conn.execute(
                "UPDATE threads SET artifacts = ? WHERE thread_id = ?",
                (
                    json.dumps(serialize_thread_artifacts(merged), ensure_ascii=False),
                    thread_id,
                ),
            )

    def list_persisted_model_refs(self) -> list[tuple[str, str | None, str]]:
        """Return ``(thread_id, title, model_ref)`` for threads that pinned a model."""
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT thread_id, title, model_ref FROM threads "
                "WHERE model_ref IS NOT NULL AND TRIM(model_ref) != ''"
            ).fetchall()
        found: list[tuple[str, str | None, str]] = []
        for row in rows:
            thread_id = str(row["thread_id"] or "")
            model_ref = str(row["model_ref"] or "").strip()
            if not thread_id or not model_ref:
                continue
            title = row["title"]
            found.append((thread_id, title if isinstance(title, str) else None, model_ref))
        return found

    def clear_model_ref(self, thread_id: str) -> None:
        with self._db.transaction() as conn:
            conn.execute(
                "UPDATE threads SET model_ref = NULL WHERE thread_id = ?",
                (thread_id,),
            )

    def clear_stale_model_refs(
        self,
        *,
        is_valid: Callable[[int, str], bool],
        provider_name: str | None = None,
        user_ids: Collection[int] | None = None,
    ) -> int:
        """Clear persisted ``threads.model_ref`` entries failing ``is_valid(user_id, ref)``."""
        prefix = f"{provider_name}/" if provider_name else None
        user_filter = {int(uid) for uid in user_ids} if user_ids is not None else None
        stale_ids: list[str] = []
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT thread_id, user_id, model_ref FROM threads "
                "WHERE model_ref IS NOT NULL AND TRIM(model_ref) != ''"
            ).fetchall()
        for row in rows:
            tid = str(row["thread_id"] or "")
            raw_ref = str(row["model_ref"] or "").strip()
            uid = int(row["user_id"] or 0)
            if not tid or not raw_ref:
                continue
            if user_filter is not None and uid not in user_filter:
                continue
            if prefix is not None and not raw_ref.lower().startswith(prefix.lower()):
                continue
            if not is_valid(uid, raw_ref):
                stale_ids.append(tid)
        if not stale_ids:
            return 0
        with self._db.transaction() as conn:
            for offset in range(0, len(stale_ids), 400):
                chunk = stale_ids[offset : offset + 400]
                conn.execute(
                    f"UPDATE threads SET model_ref = NULL WHERE thread_id IN ({sql_in_placeholders(len(chunk))})",
                    list(chunk),
                )
        return len(stale_ids)

    def delete(self, thread_id: str) -> None:
        with self._db.transaction() as conn:
            row = conn.execute(
                "SELECT user_id, agent_id, contributed FROM threads WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
            if row is not None:
                self._enqueue_thread_op(
                    conn,
                    "delete_thread",
                    thread_id,
                    thread_user_id=int(row["user_id"]),
                    agent_id=str(row["agent_id"]),
                    contributed=bool(row["contributed"]),
                    force_if_indexed=True,
                )
            conn.execute("DELETE FROM threads WHERE thread_id = ?", (thread_id,))

    def list_by_thread_ids(self, thread_ids: Sequence[str]) -> dict[str, ThreadRow]:
        """Batch-fetch thread metadata by public ``thread_id``."""
        unique = [tid for tid in dict.fromkeys(thread_ids) if tid]
        if not unique:
            return {}
        out: dict[str, ThreadRow] = {}
        chunk_size = 400
        with self._db.connect() as conn:
            for offset in range(0, len(unique), chunk_size):
                chunk = unique[offset : offset + chunk_size]
                rows = conn.execute(
                    f"SELECT * FROM threads WHERE thread_id IN ({sql_in_placeholders(len(chunk))})",
                    list(chunk),
                ).fetchall()
                for item in map_rows(rows, ThreadRow):
                    out[item.thread_id] = item
        return out
