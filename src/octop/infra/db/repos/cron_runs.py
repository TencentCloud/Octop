"""Execution history for scheduled jobs.

Rows are a query index. The live phase of a run that is still in progress
lives on the conversation (:class:`SessionExecutionRegistry`).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from octop.infra.db.lease import unix_now_sql
from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import map_rows, now_ts

_TERMINAL = ("succeeded", "failed", "cancelled", "timed_out")


@dataclass(frozen=True)
class CronRunRow:
    run_id: str
    cron_id: str
    agent_id: str
    user_id: int
    thread_id: str
    session_key: str
    status: str
    started_at: int | None
    finished_at: int | None
    summary: str
    error: str | None
    pending_id: str | None
    created_at: int
    updated_at: int

    @classmethod
    def from_row(cls, row: Any) -> CronRunRow:
        return cls(
            run_id=row["run_id"],
            cron_id=row["cron_id"],
            agent_id=row["agent_id"],
            user_id=int(row["user_id"]),
            thread_id=str(row["thread_id"] or ""),
            session_key=str(row["session_key"] or ""),
            status=str(row["status"] or ""),
            started_at=row["started_at"],
            finished_at=row["finished_at"],
            summary=str(row["summary"] or ""),
            error=row["error"],
            pending_id=row["pending_id"],
            created_at=int(row["created_at"]),
            updated_at=int(row["updated_at"]),
        )

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "run_id": self.run_id,
            "cron_id": self.cron_id,
            "thread_id": self.thread_id,
            "status": self.status,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "summary": self.summary,
            "error": self.error,
            "pending_id": self.pending_id,
            "created_at": self.created_at,
        }


class CronRunRepo:
    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    def open(
        self,
        *,
        run_id: str,
        cron_id: str,
        agent_id: str,
        user_id: int,
        session_key: str,
    ) -> str:
        ts = now_ts()
        with self._db.transaction() as conn:
            conn.execute(
                "INSERT INTO cron_runs(run_id, cron_id, agent_id, user_id, thread_id, "
                "session_key, status, summary, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, '', ?, 'queued', '', ?, ?)",
                (run_id, cron_id, agent_id, user_id, session_key, ts, ts),
            )
        return run_id

    def attach(
        self,
        run_id: str,
        *,
        thread_id: str | None = None,
        status: str | None = None,
        pending_id: str | None = None,
        started: bool = False,
    ) -> None:
        fields = ["updated_at = ?"]
        params: list[Any] = [now_ts()]
        if thread_id is not None:
            fields.append("thread_id = ?")
            params.append(thread_id)
        if status is not None:
            fields.append("status = ?")
            params.append(status)
        if pending_id is not None:
            fields.append("pending_id = ?")
            params.append(pending_id)
        if started:
            fields.append("started_at = ?")
            params.append(now_ts())
        # A reconciler can close the run while its worker is waiting for approval.
        with self._db.transaction() as conn:
            conn.execute(
                f"UPDATE cron_runs SET {', '.join(fields)} WHERE run_id = ? "
                f"AND status NOT IN ({', '.join('?' for _ in _TERMINAL)})",
                (*params, run_id, *_TERMINAL),
            )

    def finish(
        self,
        run_id: str,
        *,
        status: str,
        summary: str = "",
        error: str | None = None,
    ) -> None:
        with self._db.transaction() as conn:
            conn.execute(
                "UPDATE cron_runs SET status = ?, summary = ?, error = ?, finished_at = ?, "
                "updated_at = ? WHERE run_id = ? AND status NOT IN "
                f"({', '.join('?' for _ in _TERMINAL)})",
                (status, summary[:4000], error, now_ts(), now_ts(), run_id, *_TERMINAL),
            )

    def count_for_cron(self, cron_id: str) -> int:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS n FROM cron_runs WHERE cron_id = ?",
                (cron_id,),
            ).fetchone()
        return int(row["n"]) if row is not None else 0

    def list_for_cron(self, cron_id: str, *, limit: int = 50, offset: int = 0) -> list[CronRunRow]:
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM cron_runs WHERE cron_id = ? "
                "ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
                (cron_id, int(limit), int(offset)),
            ).fetchall()
        return map_rows(rows, CronRunRow)

    def active_for_thread(self, thread_id: str) -> CronRunRow | None:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM cron_runs WHERE thread_id = ? AND status IN "
                "('queued', 'running', 'waiting_approval') ORDER BY created_at DESC LIMIT 1",
                (thread_id,),
            ).fetchone()
        return CronRunRow.from_row(row) if row else None

    def finish_orphaned(self, *, error: str = "worker lease expired") -> int:
        """Close non-terminal runs whose parent cron job no longer holds a live lease."""
        now = unix_now_sql(self._db.dialect)
        ts = now_ts()
        sql = (
            "UPDATE cron_runs SET status = 'failed', error = COALESCE(error, ?), "
            "finished_at = ?, updated_at = ? "
            f"WHERE status NOT IN ({', '.join('?' for _ in _TERMINAL)}) "
            "AND NOT EXISTS ("
            "SELECT 1 FROM cron_jobs j "
            "WHERE j.cron_id = cron_runs.cron_id "
            f"AND j.run_lease_until IS NOT NULL AND j.run_lease_until >= {now}"
            ")"
        )
        with self._db.transaction() as conn:
            cur = conn.execute(sql, (error, ts, ts, *_TERMINAL))
            return int(cur.rowcount or 0)
