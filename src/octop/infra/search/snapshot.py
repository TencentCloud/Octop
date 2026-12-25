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


def message_map_from_snapshot(
    conn: Any,
    wanted: Sequence[tuple[str, int, int]],
) -> dict[tuple[str, int], ThreadMessageRow]:
    """Load ready messages for ``(thread_id, seq, generation)`` triples."""
    by_thread: dict[str, list[tuple[int, int]]] = {}
    for thread_id, seq, generation in wanted:
        by_thread.setdefault(thread_id, []).append((int(seq), int(generation)))
    projections = projections_from_snapshot(conn, list(by_thread))
    allowed: dict[str, set[int]] = {}
    for thread_id, items in by_thread.items():
        status, generation = projections.get(thread_id, ("pending", 1))
        if status != "ready":
            continue
        seqs = {seq for seq, expected in items if expected == generation}
        if seqs:
            allowed[thread_id] = seqs
    if not allowed:
        return {}
    thread_ids = list(allowed)
    seq_values = sorted({seq for values in allowed.values() for seq in values})
    thread_ph = ",".join("?" for _ in thread_ids)
    seq_ph = ",".join("?" for _ in seq_values)
    rows = conn.execute(
        "SELECT thread_id, seq, message_id, role, message_json, created_at FROM thread_messages "
        f"WHERE thread_id IN ({thread_ph}) AND seq IN ({seq_ph}) ORDER BY thread_id, seq",
        (*thread_ids, *seq_values),
    ).fetchall()
    out: dict[tuple[str, int], ThreadMessageRow] = {}
    for row in rows:
        thread_id = str(row["thread_id"])
        seq = int(row["seq"])
        if seq not in allowed.get(thread_id, ()):
            continue
        out[(thread_id, seq)] = ThreadMessageRow.from_row(row)
    return out


def thread_messages_from_snapshot(conn: Any, thread_id: str) -> list[ThreadMessageRow]:
    rows = conn.execute(
        "SELECT seq, message_id, role, message_json, created_at FROM thread_messages "
        "WHERE thread_id = ? ORDER BY seq",
        (thread_id,),
    ).fetchall()
    return [ThreadMessageRow.from_row(row) for row in rows]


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
) -> list[ThreadRow]:
    is_pg = _is_pg_conn(conn)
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


def list_artifact_thread_batch(
    conn: Any,
    *,
    effective_user_id: int,
    agent_ids: Sequence[str] | None,
    thread_id: str | None,
    after: tuple[int, str] | None,
    limit: int,
) -> list[tuple[str, str, int, str | None, int, bool, str | None]]:
    is_pg = _is_pg_conn(conn)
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
    out: list[tuple[str, str, int, str | None, int, bool, str | None]] = []
    for row in rows:
        artifacts = row["artifacts"]
        title = row["title"]
        out.append(
            (
                str(row["thread_id"]),
                str(row["agent_id"]),
                int(row["last_active"]),
                str(artifacts) if artifacts is not None else None,
                int(row["user_id"]),
                bool(row["contributed"]),
                str(title) if title is not None else None,
            )
        )
    return out
