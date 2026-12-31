"""Durable document jobs. A fresh owner token fences each attempt, including retries."""

from __future__ import annotations

from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

from octop.infra.db.lease import unix_now_sql
from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import DbRow, now_ts
from octop.infra.utils.ulid import new_ulid


@dataclass(frozen=True)
class KnowledgeJob:
    job_id: str
    kb_id: str
    doc_id: str
    job_type: str
    generation: int
    owner_id: str
    lease_until: int
    attempts: int

    @classmethod
    def from_row(cls, row: DbRow) -> KnowledgeJob:
        return cls(**{key: row[key] for key in cls.__annotations__})


_INSERT = (
    "INSERT INTO knowledge_jobs "
    "(job_id, kb_id, doc_id, job_type, generation, status, created_at, updated_at) "
    "VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)"
)
_JOIN = (
    " FROM knowledge_documents d JOIN knowledge_jobs j ON j.doc_id = d.document_id "
    "AND j.kb_id = d.kb_id AND j.generation = d.generation "
    "WHERE d.is_dir = 0 AND j.cancel_requested = 0 "
)


def cancel_jobs(conn: Any, where: str, params: Sequence[object]) -> int:
    """Cancel inside the same transaction that deletes or supersedes the document."""
    cursor = conn.execute(
        "UPDATE knowledge_jobs SET status = 'cancelled', cancel_requested = 1, "
        "lease_until = 0, updated_at = ? WHERE status IN ('pending', 'processing') "
        f"AND {where}",
        (now_ts(), *params),
    )
    return int(cursor.rowcount)


def queue_indexes(conn: Any, rows: Sequence[DbRow]) -> None:
    """New documents and generations already have an exclusive document lock."""
    ts = now_ts()
    conn.executemany(
        _INSERT,
        [
            (new_ulid(), r["kb_id"], r["document_id"], "index", r["generation"], ts, ts)
            for r in rows
        ],
    )


class KnowledgeJobRepo:
    def __init__(self, db: DatabasePool) -> None:
        self._db = db
        self._now = unix_now_sql(db.dialect)
        self._lock = " FOR UPDATE" if db.dialect == "postgresql" else ""

    def enqueue_job(self, kb_id: str, doc_id: str, job_type: str, generation: int) -> str | None:
        """Serialize duplicate submissions on the document, preserving any live owner."""
        with self._db.transaction() as conn:
            if not conn.execute(
                "SELECT 1 FROM knowledge_documents WHERE document_id = ? AND kb_id = ? "
                "AND generation = ? AND is_dir = 0" + self._lock,
                (doc_id, kb_id, generation),
            ).fetchone():
                return None
            key = (kb_id, doc_id, job_type, generation)
            active = conn.execute(
                "SELECT job_id FROM knowledge_jobs WHERE kb_id = ? AND doc_id = ? "
                "AND job_type = ? AND generation = ? AND status IN ('pending', 'processing')",
                key,
            ).fetchone()
            if active:
                return str(active["job_id"])
            cancel_jobs(conn, "kb_id = ? AND doc_id = ? AND job_type = ? AND generation < ?", key)
            job_id, ts = new_ulid(), now_ts()
            conn.execute(_INSERT, (job_id, *key, ts, ts))
            return job_id

    def claim_job(
        self,
        kb_id: str,
        doc_id: str,
        job_type: str,
        owner_id: str,
        lease_seconds: int,
        *,
        generation: int | None = None,
    ) -> KnowledgeJob | None:
        where = "AND j.kb_id = ? AND j.doc_id = ? "
        params: list[object] = [kb_id, doc_id]
        if generation is not None:
            where += "AND j.generation = ? "
            params.append(generation)
        return self._claim(job_type, owner_id, lease_seconds, where, params)

    def claim_next(self, job_type: str, owner_id: str, lease_seconds: int) -> KnowledgeJob | None:
        return self._claim(job_type, owner_id, lease_seconds, "", [])

    def _claim(
        self, job_type: str, owner_id: str, lease_seconds: int, where: str, params: list[object]
    ) -> KnowledgeJob | None:
        # SqlitePool.transaction uses BEGIN IMMEDIATE. PostgreSQL workers skip busy rows.
        lock = " FOR UPDATE OF d, j SKIP LOCKED" if self._lock else ""
        with self._db.transaction() as conn:
            row = conn.execute(
                f"SELECT j.job_id {_JOIN} AND j.job_type = ? {where}"
                f"AND (j.status = 'pending' OR (j.status = 'processing' AND j.lease_until <= {self._now})) "
                f"ORDER BY j.created_at, j.job_id LIMIT 1{lock}",
                (job_type, *params),
            ).fetchone()
            if not row:
                return None
            job = KnowledgeJob.from_row(
                conn.execute(
                    "UPDATE knowledge_jobs SET status = 'processing', attempts = attempts + 1, "
                    f"owner_id = ?, lease_until = {self._now} + ?, updated_at = {self._now} "
                    "WHERE job_id = ? RETURNING *",
                    (owner_id, lease_seconds, row["job_id"]),
                ).fetchone()
            )
            if job_type == "index":
                conn.execute(
                    "UPDATE knowledge_documents SET status = 'processing', error_message = '', "
                    "updated_at = ? WHERE document_id = ? AND kb_id = ? AND generation = ?",
                    (now_ts(), job.doc_id, job.kb_id, job.generation),
                )
            return job

    def _owned(self) -> str:
        return (
            "job_id = ? AND owner_id = ? AND cancel_requested = 0 "
            f"AND status = 'processing' AND lease_until > {self._now}"
        )

    def renew_lease(self, job_id: str, owner_id: str, lease_seconds: int) -> bool:
        with self._db.transaction() as conn:
            cursor = conn.execute(
                f"UPDATE knowledge_jobs SET lease_until = {self._now} + ?, updated_at = {self._now} "
                f"WHERE {self._owned()}",
                (lease_seconds, job_id, owner_id),
            )
            return int(cursor.rowcount) == 1

    def _finish(self, conn: Any, job_id: str, owner_id: str, status: str, error: str) -> bool:
        cursor = conn.execute(
            f"UPDATE knowledge_jobs SET status = ?, error_message = ?, lease_until = 0, "
            f"updated_at = {self._now} WHERE {self._owned()}",
            (status, error, job_id, owner_id),
        )
        return int(cursor.rowcount) == 1

    def complete_job(self, job_id: str, owner_id: str) -> bool:
        with self._db.transaction() as conn:
            return self._finish(conn, job_id, owner_id, "completed", "")

    def fail_job(self, job_id: str, owner_id: str, error_message: str) -> bool:
        with self._db.transaction() as conn:
            row = conn.execute(
                f"SELECT j.* {_JOIN} AND j.job_id = ? AND j.owner_id = ?{self._lock}",
                (job_id, owner_id),
            ).fetchone()
            if not row or not self._finish(conn, job_id, owner_id, "failed", error_message):
                return False
            if row["job_type"] == "index":
                conn.execute(
                    "UPDATE knowledge_documents SET status = 'failed', error_message = ?, "
                    "chunk_count = 0, updated_at = ? "
                    "WHERE document_id = ? AND kb_id = ? AND generation = ?",
                    (error_message, now_ts(), row["doc_id"], row["kb_id"], row["generation"]),
                )
            return True

    def cancel_for_document(self, kb_id: str, doc_id: str) -> int:
        with self._db.transaction() as conn:
            return cancel_jobs(conn, "kb_id = ? AND doc_id = ?", (kb_id, doc_id))

    def cancel_for_base(self, kb_id: str, *, job_type: str | None = None) -> int:
        with self._db.transaction() as conn:
            if job_type is not None:
                return cancel_jobs(conn, "kb_id = ? AND job_type = ?", (kb_id, job_type))
            return cancel_jobs(conn, "kb_id = ?", (kb_id,))

    def reclaim_expired_jobs(self, now: int) -> int:
        with self._db.transaction() as conn:
            cursor = conn.execute(
                "UPDATE knowledge_jobs SET status = 'pending', owner_id = '', lease_until = 0, "
                "updated_at = ? WHERE status = 'processing' AND lease_until <= ? AND cancel_requested = 0",
                (now, now),
            )
            return int(cursor.rowcount)

    def reclaim_expired_targets(self) -> list[tuple[str, str, str]]:
        """Recover leases that were still live at startup, without scanning bases or graphs."""
        expired = (
            "job_type IN ('index', 'graph') AND status = 'processing' "
            f"AND lease_until <= {self._now} AND cancel_requested = 0"
        )
        document = (
            "SELECT 1 FROM knowledge_documents WHERE document_id = ? AND kb_id = ? "
            "AND generation = ? AND is_dir = 0"
        )
        lock = " FOR UPDATE SKIP LOCKED" if self._lock else ""
        targets = []
        with self._db.transaction() as conn:
            rows = conn.execute(
                f"SELECT job_id, job_type, kb_id, doc_id, generation FROM knowledge_jobs WHERE {expired} "
                "ORDER BY doc_id"
            ).fetchall()
            for row in rows:
                # Lock document before job, as in publication. Recheck expiry in the
                # write so that only one replica can return a given attempt.
                key = (row["doc_id"], row["kb_id"], row["generation"])
                if not conn.execute(document + lock, key).fetchone():
                    # A locked document is still present. Leave it for a later tick.
                    cancel_jobs(
                        conn,
                        f"job_id = ? AND {expired} AND NOT EXISTS ({document})",
                        (row["job_id"], *key),
                    )
                    continue
                cursor = conn.execute(
                    "UPDATE knowledge_jobs SET status = 'pending', owner_id = '', "
                    f"lease_until = 0, updated_at = {self._now} WHERE job_id = ? AND {expired}",
                    (row["job_id"],),
                )
                if cursor.rowcount != 1:
                    continue
                if row["job_type"] == "index":
                    conn.execute(
                        f"UPDATE knowledge_documents SET status = 'pending', updated_at = {self._now} "
                        "WHERE document_id = ? AND kb_id = ? AND generation = ? AND status = 'processing'",
                        key,
                    )
                targets.append((row["job_type"], row["kb_id"], row["doc_id"]))
        return targets

    @contextmanager
    def base_transaction(self, kb_id: str) -> Iterator[Any]:
        """Lock base → document → job in the same order as a model switch or base deletion."""
        with self._db.transaction() as conn:
            if self._lock:
                conn.execute(
                    "SELECT 1 FROM knowledge_bases WHERE knowledge_base_id = ? FOR UPDATE",
                    (kb_id,),
                )
            yield conn

    @contextmanager
    def guard(
        self,
        kb_id: str,
        doc_id: str,
        generation: int,
        *,
        job: KnowledgeJob | None = None,
    ) -> Iterator[bool]:
        """Hold the document through a short sidecar write, never through inference."""
        with self._db.transaction() as conn:
            row = conn.execute(
                "SELECT 1 FROM knowledge_documents WHERE document_id = ? AND kb_id = ? "
                "AND generation = ?" + self._lock,
                (doc_id, kb_id, generation),
            ).fetchone()
            if row and job:
                row = conn.execute(
                    f"SELECT 1 FROM knowledge_jobs WHERE {self._owned()}{self._lock}",
                    (job.job_id, job.owner_id),
                ).fetchone()
            yield bool(row)

    @contextmanager
    def publish_index(
        self, job: KnowledgeJob, chunk_count: int, dimension: int, fingerprint: str | None
    ) -> Iterator[bool]:
        """CAS the generation and lease before opening the index. Roll back on write failure."""
        with self.base_transaction(job.kb_id) as conn:
            current = conn.execute(
                "SELECT 1 FROM knowledge_documents WHERE document_id = ? AND kb_id = ? AND generation = ?"
                + self._lock,
                (job.doc_id, job.kb_id, job.generation),
            ).fetchone()
            if not current or not self._finish(conn, job.job_id, job.owner_id, "completed", ""):
                yield False
                return
            conn.execute(
                "UPDATE knowledge_documents SET status = 'ready', chunk_count = ?, error_message = '', "
                "content_hash = COALESCE(?, content_hash), updated_at = ? "
                "WHERE document_id = ? AND kb_id = ? AND generation = ?",
                (chunk_count, fingerprint, now_ts(), job.doc_id, job.kb_id, job.generation),
            )
            if dimension:
                conn.execute(
                    "UPDATE knowledge_bases SET embedding_dim = ?, updated_at = ? "
                    "WHERE knowledge_base_id = ? AND embedding_dim <> ?",
                    (dimension, now_ts(), job.kb_id, dimension),
                )
            yield True
