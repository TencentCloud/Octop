"""Primary-DB snapshot reads for search rechecks."""

from __future__ import annotations

import json
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from itertools import batched
from typing import Any, NamedTuple

from octop.infra.db.repos.thread_messages import ThreadMessageRow
from octop.infra.db.repos.threads import ThreadRow


@contextmanager
def read_snapshot(db: Any) -> Iterator[Any]:
    """Hold one connection and a consistent read snapshot.

    SQLite uses a short deferred read transaction. PostgreSQL uses
    REPEATABLE READ READ ONLY so later statements cannot observe commits
    that landed after the first read. The connection is committed or rolled
    back before it returns to the pool.
    """
    with db.connect() as conn:
        started = False
        try:
            dialect = getattr(db, "dialect", "")
            if dialect == "sqlite":
                conn.execute("BEGIN")
                started = True
            elif dialect == "postgresql":
                # Isolation must be chosen before the first statement. A pooled
                # psycopg connection can already be inside an implicit transaction
                # or open one automatically on the first execute().
                rollback = getattr(conn, "rollback", None)
                if callable(rollback):
                    rollback()
                else:
                    conn.execute("ROLLBACK")
                if getattr(conn, "autocommit", False):
                    conn.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
                else:
                    conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
                started = True
            yield conn
            if started:
                conn.execute("COMMIT")
                started = False
        except Exception:
            if started:
                conn.execute("ROLLBACK")
            raise


def thread_from_snapshot(conn: Any, thread_id: str) -> ThreadRow | None:
    row = conn.execute("SELECT * FROM threads WHERE thread_id = ?", (thread_id,)).fetchone()
    return ThreadRow.from_row(row) if row is not None else None


def threads_from_snapshot(conn: Any, thread_ids: Sequence[str]) -> dict[str, ThreadRow]:
    wanted = [str(thread_id) for thread_id in thread_ids if thread_id]
    if not wanted:
        return {}
    placeholders = ",".join("?" for _ in wanted)
    rows = conn.execute(
        f"SELECT * FROM threads WHERE thread_id IN ({placeholders})",
        tuple(wanted),
    ).fetchall()
    return {str(row["thread_id"]): ThreadRow.from_row(row) for row in rows}


def agent_names_from_snapshot(conn: Any, agent_ids: Sequence[str]) -> dict[str, str]:
    wanted = tuple(dict.fromkeys(agent_ids))
    if not wanted:
        return {}
    placeholders = ",".join("?" for _ in wanted)
    rows = conn.execute(
        f"SELECT agent_id, name FROM agents WHERE agent_id IN ({placeholders})",
        wanted,
    ).fetchall()
    return {str(row["agent_id"]): str(row["name"]) for row in rows}


def projection_from_snapshot(conn: Any, thread_id: str) -> tuple[str, int]:
    row = conn.execute(
        "SELECT status, generation FROM thread_history_projection WHERE thread_id = ?",
        (thread_id,),
    ).fetchone()
    if row is None:
        return ("pending", 1)
    return (str(row["status"]), int(row["generation"]))


def projections_from_snapshot(conn: Any, thread_ids: Sequence[str]) -> dict[str, tuple[str, int]]:
    wanted = [str(thread_id) for thread_id in thread_ids if thread_id]
    if not wanted:
        return {}
    placeholders = ",".join("?" for _ in wanted)
    rows = conn.execute(
        "SELECT thread_id, status, generation FROM thread_history_projection "
        f"WHERE thread_id IN ({placeholders})",
        tuple(wanted),
    ).fetchall()
    out = dict.fromkeys(wanted, ("pending", 1))
    for row in rows:
        out[str(row["thread_id"])] = (str(row["status"]), int(row["generation"]))
    return out


def message_map_from_snapshot(
    conn: Any,
    wanted: Sequence[tuple[str, int, int]],
    projections: Mapping[str, tuple[str, int]],
) -> dict[tuple[str, int], ThreadMessageRow]:
    """Fetch only the exact candidate pairs in this snapshot's ready generations."""
    pairs = dict.fromkeys(
        (tid, seq) for tid, seq, gen in wanted if projections.get(tid) == ("ready", gen)
    )
    out: dict[tuple[str, int], ThreadMessageRow] = {}
    # Two binds per pair. Stay below the 999-parameter SQLite limit.
    for chunk in batched(pairs, 400):
        values = ",".join("(?, ?)" for _ in chunk)
        rows = conn.execute(
            f"WITH wanted(tid, n) AS (VALUES {values}) "
            "SELECT m.thread_id, m.seq, m.message_id, m.role, m.message_json, m.created_at "
            "FROM wanted JOIN thread_messages m ON m.thread_id = wanted.tid AND m.seq = wanted.n",
            tuple(value for pair in chunk for value in pair),
        ).fetchall()
        for row in rows:
            out[(str(row["thread_id"]), int(row["seq"]))] = ThreadMessageRow.from_row(row)
    return out


def decode_message_json(raw: str) -> dict[str, Any] | None:
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def searchable_message_payload(raw: str) -> dict[str, Any] | None:
    """Return a mapping suitable for extract_searchable_message_text."""
    data = decode_message_json(raw)
    if data is None:
        return None
    inner = data.get("data")
    if isinstance(inner, dict) and "content" in inner:
        merged = dict(inner)
        if "type" in data and "type" not in merged:
            merged["type"] = data["type"]
        return merged
    return data


def _is_pg_conn(conn: Any) -> bool:
    return getattr(conn, "_conn", None) is not None and type(conn).__name__ == "_PgConnectionProxy"


def list_visible_threads_for_titles(
    conn: Any,
    *,
    effective_user_id: int,
    agent_ids: Sequence[str] | None,
    thread_id: str | None,
    after: tuple[int, str] | None,
    limit: int,
    include_archived: bool = True,
) -> list[ThreadRow]:
    is_pg = _is_pg_conn(conn)
    sql = [
        "SELECT * FROM threads WHERE (user_id = ? OR contributed = 1)",
    ]
    if not include_archived:
        sql.append("AND archived_at IS NULL")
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
        if is_pg:
            sql.append(
                'AND (last_active < ? OR (last_active = ? AND thread_id COLLATE "C" < ? COLLATE "C"))'
            )
        else:
            sql.append("AND (last_active < ? OR (last_active = ? AND thread_id < ?))")
        params.extend([after[0], after[0], after[1]])
    if is_pg:
        sql.append('ORDER BY last_active DESC, thread_id COLLATE "C" DESC LIMIT ?')
    else:
        sql.append("ORDER BY last_active DESC, thread_id DESC LIMIT ?")
    params.append(limit)
    rows = conn.execute(" ".join(sql), params).fetchall()
    return [ThreadRow.from_row(row) for row in rows]


class ArtifactThread(NamedTuple):
    thread_id: str
    agent_id: str
    last_active: int
    artifacts: str
    user_id: int
    contributed: bool
    title: str | None


def list_artifact_thread_batch(
    conn: Any,
    *,
    effective_user_id: int,
    agent_ids: Sequence[str] | None,
    thread_id: str | None,
    after: tuple[int, str] | None,
    limit: int,
    inclusive: bool = False,
    before: tuple[int, str] | None = None,
) -> list[ArtifactThread]:
    id_expr = 'thread_id COLLATE "C"' if _is_pg_conn(conn) else "thread_id"
    sql = [
        "SELECT thread_id, agent_id, last_active, artifacts, user_id, contributed, title "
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
        op = "<=" if inclusive else "<"
        sql.append(f"AND (last_active, {id_expr}) {op} (?, ?)")
        params.extend(after)
    if before is not None:
        sql.append(f"AND (last_active, {id_expr}) > (?, ?)")
        params.extend(before)
    sql.append(f"ORDER BY last_active DESC, {id_expr} DESC LIMIT ?")
    params.append(limit)
    rows = conn.execute(" ".join(sql), params).fetchall()
    return [
        ArtifactThread(
            str(row["thread_id"]),
            str(row["agent_id"]),
            int(row["last_active"]),
            str(row["artifacts"]),
            int(row["user_id"]),
            bool(row["contributed"]),
            row["title"],
        )
        for row in rows
    ]
