"""Data-access layer for the ``peer_deliveries`` table.

``peer_deliveries`` is the durable ledger behind the cross-agent message
queue: one row per ``ask_agent`` dispatch (sync or background).

The row is written **before** the dispatch is attempted, so a message that
was accepted but never consumed can be found again after a restart instead of
disappearing with the process. Rows that are still non-terminal when the
process starts again are the ones the queue re-delivers.

Status values:

``queued``
    Accepted, not yet handed to the peer.
``running``
    The peer is working on it right now.
``recovering``
    Re-delivered after a restart; the peer is working on it again.
``done``
    The peer answered and the answer was delivered back to the source.
``failed``
    The peer failed, timed out, or the retry budget ran out. The message was
    still consumed - it has a terminal state and an error text.
``cancelled``
    A human stopped the turn. Terminal on purpose, so recovery skips it.
"""

from __future__ import annotations

import time
from dataclasses import dataclass

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import DbRow

QUEUED = "queued"
RUNNING = "running"
RECOVERING = "recovering"
DONE = "done"
FAILED = "failed"
CANCELLED = "cancelled"

#: A message in one of these states was accepted but not consumed.
PENDING_STATUSES = (QUEUED, RUNNING, RECOVERING)
#: A message in one of these states will never be delivered again.
TERMINAL_STATUSES = (DONE, FAILED, CANCELLED)

_COLUMNS = (
    "id",
    "mode",
    "source_agent_id",
    "target_agent_id",
    "message",
    "user_id",
    "source_thread_id",
    "session_key",
    "job_id",
    "status",
    "attempts",
    "error_text",
    "created_at",
    "updated_at",
)


@dataclass(frozen=True)
class PeerDelivery:
    """One row from ``peer_deliveries``."""

    id: str
    mode: str
    source_agent_id: str
    target_agent_id: str
    message: str
    user_id: str
    source_thread_id: str | None
    session_key: str | None
    job_id: str | None
    status: str
    attempts: int
    error_text: str | None
    created_at: int
    updated_at: int

    @classmethod
    def from_row(cls, row: DbRow) -> PeerDelivery:
        return cls(
            id=str(row["id"]),
            mode=str(row["mode"]),
            source_agent_id=str(row["source_agent_id"]),
            target_agent_id=str(row["target_agent_id"]),
            message=str(row["message"]),
            user_id=str(row["user_id"]),
            source_thread_id=str(row["source_thread_id"]) if row["source_thread_id"] else None,
            session_key=str(row["session_key"]) if row["session_key"] else None,
            job_id=str(row["job_id"]) if row["job_id"] else None,
            status=str(row["status"] or QUEUED),
            attempts=int(row["attempts"] or 1),
            error_text=str(row["error_text"]) if row["error_text"] else None,
            created_at=int(row["created_at"]),
            updated_at=int(row["updated_at"]),
        )

    @property
    def is_terminal(self) -> bool:
        return self.status in TERMINAL_STATUSES


class PeerDeliveryRepo:
    """Data-access object for the ``peer_deliveries`` table."""

    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    def upsert(
        self,
        *,
        delivery_id: str,
        mode: str,
        source_agent_id: str,
        target_agent_id: str,
        message: str,
        user_id: str,
        source_thread_id: str | None = None,
        session_key: str | None = None,
        job_id: str | None = None,
        status: str = QUEUED,
        attempts: int = 1,
        error_text: str | None = None,
        created_at: int | None = None,
    ) -> None:
        """Insert a delivery, or refresh the row that already has this id."""
        now = int(time.time())
        stamp = int(created_at) if created_at is not None else now
        with self._db.transaction() as conn:
            conn.execute(
                """
                INSERT INTO peer_deliveries(
                    id, mode, source_agent_id, target_agent_id, message, user_id,
                    source_thread_id, session_key, job_id, status, attempts,
                    error_text, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    mode = excluded.mode,
                    source_agent_id = excluded.source_agent_id,
                    target_agent_id = excluded.target_agent_id,
                    message = excluded.message,
                    user_id = excluded.user_id,
                    source_thread_id = excluded.source_thread_id,
                    session_key = excluded.session_key,
                    job_id = COALESCE(excluded.job_id, peer_deliveries.job_id),
                    status = excluded.status,
                    attempts = CASE
                        WHEN peer_deliveries.attempts > excluded.attempts
                        THEN peer_deliveries.attempts
                        ELSE excluded.attempts
                    END,
                    error_text = COALESCE(excluded.error_text, peer_deliveries.error_text),
                    updated_at = excluded.updated_at
                """,
                (
                    delivery_id,
                    mode,
                    source_agent_id,
                    target_agent_id,
                    message,
                    str(user_id),
                    source_thread_id,
                    session_key,
                    job_id,
                    status,
                    int(attempts),
                    error_text,
                    stamp,
                    now,
                ),
            )

    def set_status(
        self,
        delivery_id: str,
        status: str,
        *,
        error_text: str | None = None,
        job_id: str | None = None,
        mode: str | None = None,
        attempts: int | None = None,
    ) -> None:
        """Move a delivery to another state.

        ``error_text`` and ``job_id`` are only written when given, so a status
        change never wipes the error of an earlier attempt.
        """
        now = int(time.time())
        with self._db.transaction() as conn:
            conn.execute(
                """
                UPDATE peer_deliveries
                SET status = ?,
                    updated_at = ?,
                    error_text = COALESCE(?, error_text),
                    job_id = COALESCE(?, job_id),
                    mode = COALESCE(?, mode),
                    attempts = COALESCE(?, attempts)
                WHERE id = ?
                """,
                (
                    status,
                    now,
                    error_text,
                    job_id,
                    mode,
                    attempts,
                    delivery_id,
                ),
            )

    def get(self, delivery_id: str) -> PeerDelivery | None:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM peer_deliveries WHERE id = ?",
                (delivery_id,),
            ).fetchone()
        return PeerDelivery.from_row(row) if row is not None else None

    def pending(self) -> list[PeerDelivery]:
        """Deliveries that were accepted but never reached a terminal state."""
        placeholders = ", ".join("?" * len(PENDING_STATUSES))
        with self._db.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT * FROM peer_deliveries
                WHERE status IN ({placeholders})
                ORDER BY created_at ASC
                """,
                PENDING_STATUSES,
            ).fetchall()
        return [PeerDelivery.from_row(row) for row in rows]

    def all(self, limit: int = 200) -> list[PeerDelivery]:
        """Every delivery, newest first - used for inspection and tests."""
        with self._db.connect() as conn:
            rows = conn.execute(
                """
                SELECT * FROM peer_deliveries
                ORDER BY updated_at DESC, created_at DESC
                LIMIT ?
                """,
                (int(limit),),
            ).fetchall()
        return [PeerDelivery.from_row(row) for row in rows]

    def by_job_id(self, job_id: str) -> PeerDelivery | None:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM peer_deliveries WHERE job_id = ? ORDER BY updated_at DESC LIMIT 1",
                (job_id,),
            ).fetchone()
        return PeerDelivery.from_row(row) if row is not None else None
