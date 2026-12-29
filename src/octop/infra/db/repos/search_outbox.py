"""Primary-DB search activation, lease, thread state, and outbox."""

from __future__ import annotations

import uuid
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass
from typing import Any

from octop.infra.db.lease import (
    LEASE_SECONDS,
    claim_lease_sql,
    release_lease_sql,
    renew_lease_sql,
)
from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import now_ts, sql_in_placeholders

SEARCH_LEASE_NAME = "search_index_worker"
_META_PRIMARY_DB_ID = "primary_db_id"
_META_BUILD_EPOCH = "build_epoch"
_META_ACTIVATION_VERSION = "activation_version"
_OUTBOX_OPS = frozenset(
    {
        "upsert_title",
        "upsert_msg_range",
        "rebuild_thread",
        "sync_thread_meta",
        "delete_thread",
        "delete_agent",
        "delete_user",
    }
)
_EXPERT_VISIBILITY_SQL = (
    "NOT EXISTS ("
    " SELECT 1 FROM resource_group_grant g"
    " WHERE g.resource_type = 'expert' AND g.resource_key = ag.agent_id"
    ") OR EXISTS ("
    " SELECT 1 FROM resource_group_grant g"
    " JOIN user_group_member m ON m.user_group_id = g.user_group_id"
    " JOIN user_group ug ON ug.user_group_id = g.user_group_id AND ug.enabled = 1"
    " WHERE g.resource_type = 'expert' AND g.resource_key = ag.agent_id"
    " AND m.user_id = a.user_id"
    ")"
)

# Share the visibility rule between enqueue (bound agent id) and worker
# backfill (correlated thread). Only the SQL expressions below are interpolated.
_ACTIVATED_VIEWER = (
    "EXISTS (SELECT 1 FROM search_user_activation a "
    "JOIN users u ON u.id = a.user_id "
    "JOIN agents ag ON ag.agent_id = {agent} "
    "WHERE u.role = 'admin' OR ag.user_id = a.user_id "
    "OR (ag.is_shared = 1 AND (" + _EXPERT_VISIBILITY_SQL + ")))"
)
ELIGIBLE_SEARCH_THREAD_SQL = (
    " AND (t.user_id IN (SELECT user_id FROM search_user_activation)"
    " OR (t.contributed = 1 AND " + _ACTIVATED_VIEWER.format(agent="t.agent_id") + "))"
)


@dataclass(frozen=True)
class OutboxEventRow:
    id: int
    op: str
    thread_id: str | None
    agent_id: str | None
    user_id: int | None
    generation: int
    seq_start: int
    seq_end: int
    created_at: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> OutboxEventRow:
        user_id = row["user_id"]
        return cls(
            id=int(row["id"]),
            op=str(row["op"]),
            thread_id=str(row["thread_id"]) if row["thread_id"] is not None else None,
            agent_id=str(row["agent_id"]) if row["agent_id"] is not None else None,
            user_id=int(user_id) if user_id is not None else None,
            generation=int(row["generation"]),
            seq_start=int(row["seq_start"]),
            seq_end=int(row["seq_end"]),
            created_at=int(row["created_at"]),
        )


@dataclass(frozen=True)
class SearchThreadStateRow:
    thread_id: str
    build_epoch: int
    indexed_generation: int
    indexed_max_seq: int
    title_synced_at: int
    status: str
    error: str | None
    updated_at: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> SearchThreadStateRow:
        error = row["error"]
        return cls(
            thread_id=str(row["thread_id"]),
            build_epoch=int(row["build_epoch"]),
            indexed_generation=int(row["indexed_generation"]),
            indexed_max_seq=int(row["indexed_max_seq"]),
            title_synced_at=int(row["title_synced_at"]),
            status=str(row["status"]),
            error=str(error) if error is not None else None,
            updated_at=int(row["updated_at"]),
        )


@dataclass(frozen=True)
class SearchLeaseRow:
    lease_name: str
    owner: str | None
    token: str | None
    lease_until: int | None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_row(cls, row: Mapping[str, Any]) -> SearchLeaseRow:
        until = row["lease_until"]
        owner = row["owner"]
        token = row["token"]
        return cls(
            lease_name=str(row["lease_name"]),
            owner=str(owner) if owner is not None else None,
            token=str(token) if token is not None else None,
            lease_until=int(until) if until is not None else None,
        )


class SearchOutboxRepo:
    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    def get_or_init_primary_db_id(self) -> str:
        with self._db.transaction() as conn:
            existing = self._meta_get(conn, _META_PRIMARY_DB_ID)
            if existing:
                return existing
            value = str(uuid.uuid4())
            self._meta_set(conn, _META_PRIMARY_DB_ID, value)
            stored = self._meta_get(conn, _META_PRIMARY_DB_ID)
            return stored or value

    def get_build_epoch(self) -> int:
        with self._db.connect() as conn:
            raw = self._meta_get(conn, _META_BUILD_EPOCH)
        if raw is None:
            return 1
        try:
            value = int(raw)
        except ValueError:
            return 1
        return value if value >= 1 else 1

    def bump_build_epoch(self, reset_thread_states: bool = True) -> int:
        with self._db.transaction() as conn:
            current = self._build_epoch_in_tx(conn)
            nxt = current + 1
            self._meta_set(conn, _META_BUILD_EPOCH, str(nxt))
            if reset_thread_states:
                conn.execute(
                    "UPDATE search_thread_state SET status = 'pending', build_epoch = ?, "
                    "indexed_generation = 0, indexed_max_seq = 0, title_synced_at = 0, "
                    "error = NULL, updated_at = ? WHERE build_epoch < ?",
                    (nxt, now_ts(), nxt),
                )
            return nxt

    def get_activation_version(self) -> int:
        with self._db.connect() as conn:
            return self._activation_version_in_tx(conn)

    def activate_user(self, user_id: int) -> bool:
        with self._db.transaction() as conn:
            # If the last viewer was deleted, writes while nobody was active
            # skipped the outbox. Invalidate surviving shared thread checkpoints
            # once, without queueing updates throughout the inactive period.
            if not self._any_activated_in_tx(conn):
                conn.execute(
                    "UPDATE search_thread_state SET status = 'pending', indexed_generation = 0, "
                    "indexed_max_seq = 0, title_synced_at = 0, updated_at = ? WHERE status != 'failed'",
                    (now_ts(),),
                )
            inserted = conn.execute(
                "INSERT INTO search_user_activation(user_id, activated_at) VALUES (?, ?) "
                "ON CONFLICT(user_id) DO NOTHING",
                (user_id, now_ts()),
            )
            if not inserted.rowcount:
                return False
            version = self._activation_version_in_tx(conn) + 1
            self._meta_set(conn, _META_ACTIVATION_VERSION, str(version))
            return True

    def is_any_user_activated(self) -> bool:
        with self._db.connect() as conn:
            return self._any_activated_in_tx(conn)

    def is_user_activated(self, user_id: int) -> bool:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT 1 FROM search_user_activation WHERE user_id = ?", (user_id,)
            ).fetchone()
        return row is not None

    def list_activated_user_ids(self) -> set[int]:
        with self._db.connect() as conn:
            rows = conn.execute("SELECT user_id FROM search_user_activation").fetchall()
        return {int(row["user_id"]) for row in rows}

    def should_enqueue_thread_in_tx(
        self,
        conn: Any,
        thread_id: str,
        *,
        thread_user_id: int | None = None,
        agent_id: str | None = None,
        contributed: bool | None = None,
        force_if_indexed: bool = True,
    ) -> bool:
        if not self._any_activated_in_tx(conn):
            return False
        if force_if_indexed:
            indexed = conn.execute(
                "SELECT 1 FROM search_thread_state WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
            if indexed is not None:
                return True
        user_id = thread_user_id
        resolved_agent = agent_id
        resolved_contributed = contributed
        if user_id is None or resolved_agent is None or resolved_contributed is None:
            row = conn.execute(
                "SELECT user_id, agent_id, contributed FROM threads WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
            if row is None:
                return False
            if user_id is None:
                user_id = int(row["user_id"])
            if resolved_agent is None:
                resolved_agent = str(row["agent_id"])
            if resolved_contributed is None:
                resolved_contributed = bool(row["contributed"])
        if user_id is not None:
            activated = conn.execute(
                "SELECT 1 FROM search_user_activation WHERE user_id = ?",
                (user_id,),
            ).fetchone()
            if activated is not None:
                return True
        if resolved_contributed and resolved_agent:
            sql = "SELECT 1 WHERE " + _ACTIVATED_VIEWER.format(agent="?")
            return conn.execute(sql, (resolved_agent,)).fetchone() is not None
        return False

    def enqueue_in_tx(
        self,
        conn: Any,
        op: str,
        *,
        thread_id: str | None = None,
        agent_id: str | None = None,
        user_id: int | None = None,
        generation: int = 0,
        seq_start: int = 0,
        seq_end: int = 0,
    ) -> None:
        if op not in _OUTBOX_OPS:
            raise ValueError(f"unknown search outbox op {op!r}")
        conn.execute(
            "INSERT INTO search_index_outbox("
            "op, thread_id, agent_id, user_id, generation, seq_start, seq_end, created_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (op, thread_id, agent_id, user_id, generation, seq_start, seq_end, now_ts()),
        )

    def enqueue_thread_if_eligible_in_tx(
        self,
        conn: Any,
        op: str,
        thread_id: str,
        *,
        thread_user_id: int | None = None,
        agent_id: str | None = None,
        contributed: bool | None = None,
        force_if_indexed: bool = True,
        generation: int = 0,
        seq_start: int = 0,
        seq_end: int = 0,
    ) -> bool:
        if not self.should_enqueue_thread_in_tx(
            conn,
            thread_id,
            thread_user_id=thread_user_id,
            agent_id=agent_id,
            contributed=contributed,
            force_if_indexed=force_if_indexed,
        ):
            return False
        self.enqueue_in_tx(
            conn,
            op,
            thread_id=thread_id,
            agent_id=agent_id,
            user_id=thread_user_id,
            generation=generation,
            seq_start=seq_start,
            seq_end=seq_end,
        )
        return True

    def enqueue_if_activated_in_tx(
        self,
        conn: Any,
        op: str,
        *,
        thread_id: str | None = None,
        agent_id: str | None = None,
        user_id: int | None = None,
        generation: int = 0,
        seq_start: int = 0,
        seq_end: int = 0,
    ) -> bool:
        if not self._any_activated_in_tx(conn):
            return False
        self.enqueue_in_tx(
            conn,
            op,
            thread_id=thread_id,
            agent_id=agent_id,
            user_id=user_id,
            generation=generation,
            seq_start=seq_start,
            seq_end=seq_end,
        )
        return True

    def fetch_outbox_batch(self, limit: int = 200) -> list[OutboxEventRow]:
        if limit <= 0:
            return []
        with self._db.connect() as conn:
            rows = conn.execute(
                "SELECT id, op, thread_id, agent_id, user_id, generation, seq_start, "
                "seq_end, created_at FROM search_index_outbox ORDER BY id ASC LIMIT ?",
                (limit,),
            ).fetchall()
        return [OutboxEventRow.from_row(row) for row in rows]

    def ack_outbox_ids(self, ids: Sequence[int]) -> int:
        unique = [int(item) for item in dict.fromkeys(ids)]
        if not unique:
            return 0
        deleted = 0
        with self._db.transaction() as conn:
            for offset in range(0, len(unique), 400):
                chunk = unique[offset : offset + 400]
                cur = conn.execute(
                    f"DELETE FROM search_index_outbox WHERE id IN ({sql_in_placeholders(len(chunk))})",
                    chunk,
                )
                deleted += int(cur.rowcount or 0)
        return deleted

    def claim_lease(
        self, owner: str, token: str, seconds: int = LEASE_SECONDS
    ) -> SearchLeaseRow | None:
        sql = claim_lease_sql(
            self._db.dialect,
            table="search_worker_lease",
            id_column="lease_name",
            owner_column="owner",
            token_column="token",
            until_column="lease_until",
        )
        with self._db.transaction() as conn:
            row = conn.execute(sql, (owner, token, int(seconds), SEARCH_LEASE_NAME)).fetchone()
        return SearchLeaseRow.from_row(row) if row else None

    def renew_lease(self, token: str, seconds: int = LEASE_SECONDS) -> bool:
        sql = renew_lease_sql(
            self._db.dialect,
            table="search_worker_lease",
            id_column="lease_name",
            token_column="token",
            until_column="lease_until",
        )
        with self._db.transaction() as conn:
            cur = conn.execute(sql, (int(seconds), SEARCH_LEASE_NAME, token))
            return int(cur.rowcount or 0) > 0

    def release_lease(self, token: str) -> None:
        sql = release_lease_sql(
            table="search_worker_lease",
            id_column="lease_name",
            owner_column="owner",
            token_column="token",
            until_column="lease_until",
        )
        with self._db.transaction() as conn:
            conn.execute(sql, (SEARCH_LEASE_NAME, token))

    def upsert_thread_state(
        self,
        thread_id: str,
        *,
        build_epoch: int | None = None,
        indexed_generation: int | None = None,
        indexed_max_seq: int | None = None,
        title_synced_at: int | None = None,
        status: str = "pending",
        error: str | None = None,
    ) -> SearchThreadStateRow:
        epoch = self.get_build_epoch() if build_epoch is None else build_epoch
        ts = now_ts()
        with self._db.transaction() as conn:
            conn.execute(
                "INSERT INTO search_thread_state("
                "thread_id, build_epoch, indexed_generation, indexed_max_seq, "
                "title_synced_at, status, error, updated_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(thread_id) DO UPDATE SET "
                "build_epoch = excluded.build_epoch, "
                "indexed_generation = excluded.indexed_generation, "
                "indexed_max_seq = excluded.indexed_max_seq, "
                "title_synced_at = excluded.title_synced_at, "
                "status = excluded.status, "
                "error = excluded.error, "
                "updated_at = excluded.updated_at",
                (
                    thread_id,
                    epoch,
                    0 if indexed_generation is None else indexed_generation,
                    0 if indexed_max_seq is None else indexed_max_seq,
                    0 if title_synced_at is None else title_synced_at,
                    status,
                    error,
                    ts,
                ),
            )
            row = conn.execute(
                "SELECT * FROM search_thread_state WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
        if row is None:
            raise RuntimeError("search_thread_state upsert returned no row")
        return SearchThreadStateRow.from_row(row)

    def mark_thread_state_failed(self, thread_id: str, error: str) -> None:
        ts = now_ts()
        epoch = self.get_build_epoch()
        with self._db.transaction() as conn:
            conn.execute(
                "INSERT INTO search_thread_state("
                "thread_id, build_epoch, indexed_generation, indexed_max_seq, "
                "title_synced_at, status, error, updated_at"
                ") VALUES (?, ?, 0, 0, 0, 'failed', ?, ?) "
                "ON CONFLICT(thread_id) DO UPDATE SET "
                "status = 'failed', error = excluded.error, updated_at = excluded.updated_at",
                (thread_id, epoch, error, ts),
            )

    def get_thread_state(self, thread_id: str) -> SearchThreadStateRow | None:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT * FROM search_thread_state WHERE thread_id = ?",
                (thread_id,),
            ).fetchone()
        return SearchThreadStateRow.from_row(row) if row else None

    def reset_failed_threads(self) -> int:
        with self._db.transaction() as conn:
            cur = conn.execute(
                "UPDATE search_thread_state SET status = 'pending', error = NULL, "
                "updated_at = ? WHERE status = 'failed'",
                (now_ts(),),
            )
            return int(cur.rowcount or 0)

    def _meta_get(self, conn: Any, key: str) -> str | None:
        row = conn.execute(
            "SELECT value FROM search_index_meta WHERE key = ?",
            (key,),
        ).fetchone()
        if row is None:
            return None
        return str(row["value"])

    def _meta_set(self, conn: Any, key: str, value: str) -> None:
        conn.execute(
            "INSERT INTO search_index_meta(key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )

    def _build_epoch_in_tx(self, conn: Any) -> int:
        raw = self._meta_get(conn, _META_BUILD_EPOCH)
        if raw is None:
            self._meta_set(conn, _META_BUILD_EPOCH, "1")
            return 1
        try:
            value = int(raw)
        except ValueError:
            return 1
        return value if value >= 1 else 1

    def _activation_version_in_tx(self, conn: Any) -> int:
        raw = self._meta_get(conn, _META_ACTIVATION_VERSION)
        if raw is None:
            return 0
        try:
            return int(raw)
        except ValueError:
            return 0

    def _any_activated_in_tx(self, conn: Any) -> bool:
        row = conn.execute("SELECT 1 FROM search_user_activation LIMIT 1").fetchone()
        return row is not None
