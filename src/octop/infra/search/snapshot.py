"""Primary-DB snapshot reads for search rechecks."""

from __future__ import annotations

import json
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from typing import Any

from octop.infra.db.repos.thread_messages import ThreadMessageRow
from octop.infra.db.repos.threads import ThreadRow


@contextmanager
def read_snapshot(db: Any) -> Iterator[Any]:
    """Hold one connection and a read transaction for a consistent recheck."""
    with db.connect() as conn:
        started = False
        try:
            if getattr(db, "dialect", "") == "sqlite":
                conn.execute("BEGIN")
                started = True
            elif getattr(db, "dialect", "") == "postgresql":
                conn.execute("BEGIN")
                conn.execute("SET LOCAL TRANSACTION READ ONLY")
                started = True
            yield conn
            if started:
                conn.execute("COMMIT")
        except Exception:
            if started:
                conn.execute("ROLLBACK")
            raise


def thread_from_snapshot(conn: Any, thread_id: str) -> ThreadRow | None:
    row = conn.execute("SELECT * FROM threads WHERE thread_id = ?", (thread_id,)).fetchone()
    return ThreadRow.from_row(row) if row is not None else None


def projection_from_snapshot(conn: Any, thread_id: str) -> tuple[str, int]:
    row = conn.execute(
        "SELECT status, generation FROM thread_history_projection WHERE thread_id = ?",
        (thread_id,),
    ).fetchone()
    if row is None:
        return ("pending", 1)
    return (str(row["status"]), int(row["generation"]))


def messages_from_snapshot(
    conn: Any,
    thread_id: str,
    seqs: Sequence[int],
    *,
    expected_generation: int,
) -> list[ThreadMessageRow] | None:
    status, generation = projection_from_snapshot(conn, thread_id)
    if status != "ready" or generation != expected_generation:
        return None
    wanted = [int(seq) for seq in seqs]
    if not wanted:
        return []
    placeholders = ",".join("?" for _ in wanted)
    rows = conn.execute(
        "SELECT seq, message_id, role, message_json, created_at FROM thread_messages "
        f"WHERE thread_id = ? AND seq IN ({placeholders}) ORDER BY seq",
        (thread_id, *wanted),
    ).fetchall()
    return [ThreadMessageRow.from_row(row) for row in rows]


def decode_message_json(raw: str) -> dict[str, Any] | None:
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return None
    if isinstance(data, dict):
        inner = data.get("data")
        if isinstance(inner, dict) and "content" in inner:
            merged = dict(inner)
            if "type" in data and "type" not in merged:
                merged["type"] = data["type"]
            return merged
        return data
    return None


def list_visible_threads_for_titles(
    conn: Any,
    *,
    effective_user_id: int,
    agent_ids: Sequence[str] | None,
    thread_id: str | None,
    after: tuple[int, str] | None,
    limit: int,
) -> list[ThreadRow]:
    sql = [
        "SELECT * FROM threads WHERE (user_id = ? OR contributed = 1)",
    ]
    params: list[Any] = [effective_user_id]
    if thread_id:
        sql.append("AND thread_id = ?")
        params.append(thread_id)
    if agent_ids is not None:
        if not agent_ids:
            return []
        placeholders = ",".join("?" for _ in agent_ids)
        sql.append(f"AND agent_id IN ({placeholders})")
        params.extend(agent_ids)
    if after is not None:
        sql.append("AND (last_active < ? OR (last_active = ? AND thread_id < ?))")
        params.extend([after[0], after[0], after[1]])
    sql.append("ORDER BY last_active DESC, thread_id DESC LIMIT ?")
    params.append(limit)
    rows = conn.execute(" ".join(sql), params).fetchall()
    return [ThreadRow.from_row(row) for row in rows]


def list_artifact_thread_batch(
    conn: Any,
    *,
    effective_user_id: int,
    agent_ids: Sequence[str] | None,
    thread_id: str | None,
    after: tuple[int, str] | None,
    limit: int,
) -> list[tuple[str, str, int, str | None, int, bool]]:
    sql = [
        "SELECT thread_id, agent_id, last_active, artifacts, user_id, contributed "
        "FROM threads WHERE artifacts IS NOT NULL AND artifacts != '[]' "
        "AND (user_id = ? OR contributed = 1)",
    ]
    params: list[Any] = [effective_user_id]
    if thread_id:
        sql.append("AND thread_id = ?")
        params.append(thread_id)
    if agent_ids is not None:
        if not agent_ids:
            return []
        placeholders = ",".join("?" for _ in agent_ids)
        sql.append(f"AND agent_id IN ({placeholders})")
        params.extend(agent_ids)
    if after is not None:
        sql.append("AND (last_active < ? OR (last_active = ? AND thread_id < ?))")
        params.extend([after[0], after[0], after[1]])
    sql.append("ORDER BY last_active DESC, thread_id DESC LIMIT ?")
    params.append(limit)
    rows = conn.execute(" ".join(sql), params).fetchall()
    out: list[tuple[str, str, int, str | None, int, bool]] = []
    for row in rows:
        artifacts = row["artifacts"]
        out.append(
            (
                str(row["thread_id"]),
                str(row["agent_id"]),
                int(row["last_active"]),
                str(artifacts) if artifacts is not None else None,
                int(row["user_id"]),
                bool(row["contributed"]),
            )
        )
    return out
