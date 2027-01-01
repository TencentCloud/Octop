"""Projection rows used by the dashboard history API."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import DbRow, now_ts
from octop.infra.db.repos.search_outbox import SearchOutboxRepo


@dataclass(frozen=True)
class ThreadMessageInput:
    message_id: str | None
    role: str
    message_json: str
    created_at: int


@dataclass(frozen=True)
class ThreadMessageRow:
    seq: int
    message_id: str | None
    role: str
    message_json: str
    created_at: int
    turn_user_message_id: str | None = None

    @classmethod
    def from_row(cls, row: DbRow, *, turn_user_message_id: str | None = None) -> ThreadMessageRow:
        return cls(
            seq=int(row["seq"]),
            message_id=str(row["message_id"]) if row["message_id"] else None,
            role=str(row["role"]),
            message_json=str(row["message_json"]),
            created_at=int(row["created_at"]),
            turn_user_message_id=turn_user_message_id,
        )


@dataclass(frozen=True)
class ThreadProjectionCandidate:
    thread_id: str
    status: str


@dataclass(frozen=True)
class ThreadProjectionSummary:
    pending: int = 0
    queued: int = 0
    running: int = 0
    failed: int = 0

    @property
    def remaining(self) -> int:
        return self.pending + self.queued + self.running + self.failed


class ThreadMessageRepo:
    """Keep checkpoint-sized data out of normal dashboard history reads."""

    def __init__(
        self, db: DatabasePool, search_outbox_repo: SearchOutboxRepo | None = None
    ) -> None:
        self._db = db
        self._search = search_outbox_repo or SearchOutboxRepo(db)

    def get_projection_state(self, thread_id: str) -> tuple[str, int, int]:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT status, generation, write_version FROM thread_history_projection "
                "WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
        if row is None:
            return ("pending", 1, 0)
        return (str(row["status"]), int(row["generation"]), int(row["write_version"]))

    def read_rows_if_ready(
        self,
        thread_id: str,
        seqs: Sequence[int],
        *,
        expected_generation: int | None = None,
    ) -> list[ThreadMessageRow] | None:
        """Return None for stale projections, or the matching rows in sequence order."""
        if isinstance(seqs, range) and seqs.step == 1 and seqs:
            predicate = "tm.seq BETWEEN ? AND ?"
            params = [seqs[0], seqs[-1]]
        else:
            params = [int(seq) for seq in seqs]
            predicate = f"tm.seq IN ({','.join('?' for _ in params)})" if params else "1=0"
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT tm.seq, tm.message_id, tm.role, tm.message_json, tm.created_at "
                "FROM thread_history_projection p "
                "LEFT JOIN thread_messages tm ON tm.thread_id = p.thread_id "
                f"AND {predicate} WHERE p.thread_id = ? AND p.status = 'ready' "
                "AND p.generation = COALESCE(?, p.generation) ORDER BY tm.seq",
                (*params, thread_id, expected_generation),
            ).fetchall()
        if not rows:
            return None
        return [ThreadMessageRow.from_row(row) for row in rows if row["seq"] is not None]

    def bump_write_version(self, thread_id: str) -> int:
        ts = now_ts()
        with self._db.transaction() as conn:
            conn.execute(
                "INSERT INTO thread_history_projection("
                "thread_id, status, updated_at, error, generation, write_version"
                ") VALUES (?, 'pending', ?, NULL, 1, 1) "
                "ON CONFLICT(thread_id) DO UPDATE SET "
                "write_version = thread_history_projection.write_version + 1, "
                "updated_at = excluded.updated_at",
                (thread_id, ts),
            )
            row = conn.execute(
                "SELECT write_version FROM thread_history_projection WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
        return int(row["write_version"]) if row is not None else 1

    def _enqueue_rebuild_in_tx(self, conn: Any, thread_id: str, generation: int) -> None:
        self._search.enqueue_thread_if_eligible_in_tx(
            conn,
            "rebuild_thread",
            thread_id,
            generation=generation,
        )

    def head(self, thread_id: str) -> int:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT COALESCE(MAX(seq),0) FROM thread_messages WHERE thread_id=?", (thread_id,)
            ).fetchone()
        return int(row[0])

    def latest_human_activity(self, agent_id: str) -> int | None:
        """Latest real human message timestamp (unix seconds) for *agent_id*.

        Excludes synthetic cron prompts (``cron:%``) so scheduled runs and
        proactive care messages do not distort the user-idle clock.
        """
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT MAX(tm.created_at) "
                "FROM thread_messages tm "
                "JOIN threads t ON t.thread_id = tm.thread_id "
                "WHERE t.agent_id = ? "
                "AND tm.role IN ('human', 'user') "
                "AND (tm.message_id IS NULL OR tm.message_id NOT LIKE 'cron:%')",
                (agent_id,),
            ).fetchone()
        if row is None or row[0] is None:
            return None
        ts = int(row[0])
        return ts if ts > 0 else None

    def threads_with_messages(self, thread_ids: Sequence[str]) -> set[str]:
        """Which threads have projected messages or a recorded user turn.

        The dashboard used to infer this from ``title`` / ``last_active``,
        which marks threads that were created and named but never received a
        turn as "has messages" — clicking them opened an empty conversation.
        """
        ids = [tid for tid in thread_ids if tid]
        if not ids:
            return set()
        placeholders = ",".join("?" for _ in ids)
        with self._db.connect() as conn:
            rows = conn.execute(
                f"SELECT DISTINCT thread_id FROM thread_messages "  # noqa: S608 - placeholders only
                f"WHERE thread_id IN ({placeholders}) "
                f"UNION SELECT thread_id FROM trajectory_events "
                f"WHERE kind = 'user' AND thread_id IN ({placeholders})",
                (*ids, *ids),
            ).fetchall()
        return {str(row[0]) for row in rows}

    def range_rows(self, thread_id: str, start: int, end: int) -> list[ThreadMessageRow]:
        """Read an immutable legacy interval without triggering projection backfill."""
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT seq,message_id,role,message_json,created_at FROM thread_messages "
                "WHERE thread_id=? AND seq>? AND seq<=? ORDER BY seq",
                (thread_id, start, end),
            ).fetchall()
        return [ThreadMessageRow.from_row(row) for row in rows]

    def projection_status(self, thread_id: str) -> str:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT status FROM thread_history_projection WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
        return str(row["status"]) if row else "pending"

    def mark_projection(
        self,
        thread_id: str,
        status: str,
        *,
        error: str | None = None,
    ) -> None:
        with self._db.transaction() as conn:
            conn.execute(
                "INSERT INTO thread_history_projection(thread_id, status, updated_at, error) "
                "VALUES (?, ?, ?, ?) "
                "ON CONFLICT(thread_id) DO UPDATE SET "
                "status = excluded.status, updated_at = excluded.updated_at, error = excluded.error",
                (thread_id, status, now_ts(), error),
            )

    def migration_summary(self, *, agent_id: str, user_id: int) -> ThreadProjectionSummary:
        """Count legacy threads that still need a history projection."""
        counts = {"pending": 0, "queued": 0, "running": 0, "failed": 0}
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT COALESCE(p.status, 'pending') AS status, COUNT(*) AS total "
                "FROM threads t LEFT JOIN thread_history_projection p "
                "ON p.thread_id = t.thread_id "
                "WHERE t.agent_id = ? AND t.user_id = ? "
                "AND COALESCE(p.status, 'pending') != 'ready' "
                "GROUP BY COALESCE(p.status, 'pending')",
                (agent_id, user_id),
            ).fetchall()
        for row in rows:
            status = str(row["status"])
            if status in counts:
                counts[status] = int(row["total"])
            else:
                counts["pending"] += int(row["total"])
        return ThreadProjectionSummary(**counts)

    def migration_candidates(
        self,
        *,
        agent_id: str,
        user_id: int,
        limit: int,
    ) -> list[ThreadProjectionCandidate]:
        """Return recent legacy threads first without reading checkpoint blobs."""
        if limit <= 0:
            return []
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT t.thread_id, COALESCE(p.status, 'pending') AS status "
                "FROM threads t LEFT JOIN thread_history_projection p "
                "ON p.thread_id = t.thread_id "
                "WHERE t.agent_id = ? AND t.user_id = ? "
                "AND COALESCE(p.status, 'pending') != 'ready' "
                "ORDER BY t.last_active DESC, t.thread_id DESC LIMIT ?",
                (agent_id, user_id, limit),
            ).fetchall()
        return [
            ThreadProjectionCandidate(thread_id=str(row["thread_id"]), status=str(row["status"]))
            for row in rows
        ]

    def migration_active_thread_ids(self, *, agent_id: str, user_id: int) -> list[str]:
        """Persisted queued/running IDs, used to distinguish live work from restart residue."""
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT t.thread_id FROM threads t "
                "JOIN thread_history_projection p ON p.thread_id = t.thread_id "
                "WHERE t.agent_id = ? AND t.user_id = ? "
                "AND p.status IN ('queued', 'running')",
                (agent_id, user_id),
            ).fetchall()
        return [str(row["thread_id"]) for row in rows]

    def recent_json(
        self,
        thread_id: str,
        *,
        roles: Sequence[str],
        limit: int = 8,
    ) -> list[str]:
        """Return the newest projected messages for *roles*, newest first."""
        wanted = [role for role in roles if role]
        if not thread_id or not wanted or limit <= 0:
            return []
        placeholders = ",".join("?" for _ in wanted)
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT message_json FROM thread_messages "  # noqa: S608 - placeholders only
                f"WHERE thread_id = ? AND role IN ({placeholders}) "
                "ORDER BY seq DESC LIMIT ?",
                (thread_id, *wanted, limit),
            ).fetchall()
        return [str(row["message_json"]) for row in rows]

    def page(
        self,
        thread_id: str,
        *,
        limit: int,
        offset: int = 0,
    ) -> tuple[list[ThreadMessageRow], bool]:
        with self._db.connect() as conn:
            rows = conn.execute(
                "WITH recent AS ("
                "  SELECT seq, message_id, role, message_json, created_at "
                "  FROM thread_messages WHERE thread_id = ? "
                "  ORDER BY seq DESC LIMIT ? OFFSET ?"
                ") SELECT recent.*, ("
                "  SELECT message_id FROM thread_messages "
                "  WHERE thread_id = ? AND role IN ('user', 'human') "
                "    AND seq <= (SELECT MIN(seq) FROM recent) "
                "  ORDER BY seq DESC LIMIT 1"
                ") AS leading_user_message_id FROM recent ORDER BY seq DESC",
                (thread_id, limit + 1, max(0, offset), thread_id),
            ).fetchall()
        # Start at or before the lookahead row, then follow user boundaries
        # within the page. Both reads share the same database snapshot.
        turn_user_message_id = rows[0]["leading_user_message_id"] if rows else None
        page = []
        for row in reversed(rows[:limit]):
            if row["role"] in ("user", "human"):
                turn_user_message_id = row["message_id"]
            page.append(ThreadMessageRow.from_row(row, turn_user_message_id=turn_user_message_id))
        return page, len(rows) > limit

    def append_if_ready(
        self,
        thread_id: str,
        messages: Sequence[ThreadMessageInput],
    ) -> int:
        """Append one completed turn. Pending legacy threads wait for backfill."""
        if not messages:
            return 0
        inserted = 0
        with self._db.transaction() as conn:
            state = conn.execute(
                "SELECT status FROM thread_history_projection WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
            if state is None or str(state["status"]) != "ready":
                # Turns can land while projection is pending/running. Bump
                # write_version so an in-flight replace_all CAS cannot publish
                # a stale checkpoint as ready.
                if state is not None:
                    conn.execute(
                        "UPDATE thread_history_projection SET write_version = write_version + 1, "
                        "updated_at = ? WHERE thread_id = ?",
                        (now_ts(), thread_id),
                    )
                return 0
            if self._db.dialect == "postgresql":
                conn.execute(
                    "SELECT thread_id FROM threads WHERE thread_id = ? FOR UPDATE",
                    (thread_id,),
                ).fetchone()
            row = conn.execute(
                "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM thread_messages WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
            seq = int(row["max_seq"]) if row else 0
            first_new_seq = 0
            last_new_seq = 0
            for message in messages:
                if message.message_id:
                    duplicate = conn.execute(
                        "SELECT 1 FROM thread_messages WHERE thread_id = ? AND message_id = ?",
                        (thread_id, message.message_id),
                    ).fetchone()
                    if duplicate is not None:
                        continue
                seq += 1
                conn.execute(
                    "INSERT INTO thread_messages("
                    "thread_id, seq, message_id, role, message_json, created_at"
                    ") VALUES (?, ?, ?, ?, ?, ?)",
                    (
                        thread_id,
                        seq,
                        message.message_id,
                        message.role,
                        message.message_json,
                        message.created_at,
                    ),
                )
                if inserted == 0:
                    first_new_seq = seq
                last_new_seq = seq
                inserted += 1
            if inserted > 0:
                conn.execute(
                    "UPDATE thread_history_projection SET write_version = write_version + 1, "
                    "updated_at = ? WHERE thread_id = ?",
                    (now_ts(), thread_id),
                )
                gen_row = conn.execute(
                    "SELECT generation FROM thread_history_projection WHERE thread_id = ?",
                    (thread_id,),
                ).fetchone()
                generation = int(gen_row["generation"]) if gen_row is not None else 1
                self._search.enqueue_thread_if_eligible_in_tx(
                    conn,
                    "upsert_msg_range",
                    thread_id,
                    generation=generation,
                    seq_start=first_new_seq,
                    seq_end=last_new_seq,
                )
        return inserted

    def replace_all(
        self,
        thread_id: str,
        messages: Sequence[ThreadMessageInput],
        *,
        expected_write_version: int | None = None,
    ) -> int:
        """Publish a decoded legacy checkpoint using short write batches.

        Readers are gated by ``status != ready``, so the batches stay invisible
        without holding SQLite's writer lock for the entire transcript.
        """
        started = self._begin_replace_all(thread_id, expected_write_version)
        if started is None:
            return 0
        captured_write_version = started
        with self._db.transaction() as conn:
            if self._db.dialect == "postgresql":
                conn.execute(
                    "SELECT thread_id FROM threads WHERE thread_id = ? FOR UPDATE",
                    (thread_id,),
                ).fetchone()
            conn.execute("DELETE FROM thread_messages WHERE thread_id = ?", (thread_id,))
        batch_size = 200
        for start in range(0, len(messages), batch_size):
            with self._db.transaction() as conn:
                for index, message in enumerate(messages[start : start + batch_size], start=start):
                    conn.execute(
                        "INSERT INTO thread_messages("
                        "thread_id, seq, message_id, role, message_json, created_at"
                        ") VALUES (?, ?, ?, ?, ?, ?)",
                        (
                            thread_id,
                            index + 1,
                            message.message_id,
                            message.role,
                            message.message_json,
                            message.created_at,
                        ),
                    )
        self._publish_replace_all(thread_id, captured_write_version)
        return len(messages)

    def _begin_replace_all(self, thread_id: str, expected_write_version: int | None) -> int | None:
        ts = now_ts()
        with self._db.transaction() as conn:
            if self._db.dialect == "postgresql":
                conn.execute(
                    "SELECT thread_id FROM threads WHERE thread_id = ? FOR UPDATE",
                    (thread_id,),
                ).fetchone()
            row = conn.execute(
                "SELECT write_version FROM thread_history_projection WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
            current = int(row["write_version"]) if row is not None else 0
            if expected_write_version is not None and current != expected_write_version:
                return None
            conn.execute(
                "INSERT INTO thread_history_projection("
                "thread_id, status, updated_at, error, generation, write_version"
                ") VALUES (?, 'running', ?, NULL, 1, ?) "
                "ON CONFLICT(thread_id) DO UPDATE SET "
                "status = 'running', updated_at = excluded.updated_at, error = NULL",
                (thread_id, ts, current),
            )
            return current

    def _publish_replace_all(self, thread_id: str, captured_write_version: int) -> bool:
        ts = now_ts()
        with self._db.transaction() as conn:
            if self._db.dialect == "postgresql":
                conn.execute(
                    "SELECT thread_id FROM thread_history_projection "
                    "WHERE thread_id = ? FOR UPDATE",
                    (thread_id,),
                ).fetchone()
            row = conn.execute(
                "SELECT write_version, generation FROM thread_history_projection "
                "WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
            current = int(row["write_version"]) if row is not None else -1
            if row is None or current != captured_write_version:
                conn.execute(
                    "INSERT INTO thread_history_projection("
                    "thread_id, status, updated_at, error, generation, write_version"
                    ") VALUES (?, 'pending', ?, NULL, 1, ?) "
                    "ON CONFLICT(thread_id) DO UPDATE SET "
                    "status = 'pending', updated_at = excluded.updated_at",
                    (thread_id, ts, max(current, 0)),
                )
                return False
            new_generation = int(row["generation"]) + 1
            cur = conn.execute(
                "UPDATE thread_history_projection SET status = 'ready', "
                "generation = generation + 1, write_version = write_version + 1, "
                "updated_at = ?, error = NULL WHERE thread_id = ? AND write_version = ?",
                (ts, thread_id, captured_write_version),
            )
            if int(cur.rowcount or 0) != 1:
                conn.execute(
                    "UPDATE thread_history_projection SET status = 'pending', "
                    "updated_at = ? WHERE thread_id = ?",
                    (ts, thread_id),
                )
                return False
            self._enqueue_rebuild_in_tx(conn, thread_id, new_generation)
            return True
