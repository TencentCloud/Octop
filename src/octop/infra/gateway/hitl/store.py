"""Pending HITL approvals for IM channels.

Without a repo the records stay in this process. With ``HitlPendingRepo`` they
live in ``hitl_pending`` and are visible to every instance.
"""

from __future__ import annotations

import json
import secrets
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Literal, cast

from octop.infra.db.repos.hitl_pending import HitlPendingRepo, HitlPendingRow


def _db_roundtrip[F: Callable[..., Any]](method: F) -> F:
    """Load pending rows before the call and write back what it changed."""

    def wrapped(self: HitlPendingStore, *args: Any, **kwargs: Any) -> Any:
        self._enter()
        try:
            return method(self, *args, **kwargs)
        finally:
            self._exit()

    return cast(F, wrapped)


HitlPendingStatus = Literal["pending", "approved", "rejected", "expired"]

_DEFAULT_TTL_SECONDS = 30 * 60


def _same_pause_slot(
    existing: HitlPendingRecord,
    *,
    session_key: str,
    thread_id: str,
    resume_agent_id: str | None,
) -> bool:
    """True when *existing* occupies the slot a new pause would replace.

    Dashboard chats for one user and agent share a ``session_key``. The slot
    is that key plus the thread, so a pause in chat B does not expire chat A.
    Team members that share a room thread stay distinct via ``resume_agent_id``.
    """
    if existing.session_key != session_key or existing.status != "pending":
        return False
    if (existing.thread_id or "") != (thread_id or ""):
        return False
    if resume_agent_id:
        return existing.resume_agent_id == resume_agent_id
    return not existing.resume_agent_id


def _actions_equivalent(
    left: list[dict[str, Any]],
    right: list[dict[str, Any]],
) -> bool:
    return json.dumps(left, sort_keys=True, default=str) == json.dumps(
        right, sort_keys=True, default=str
    )


@dataclass
class HitlPendingRecord:
    pending_id: str
    thread_id: str
    agent_id: str
    user_id: int
    session_key: str
    channel_type: str
    action_requests: list[dict[str, Any]]
    review_configs: list[dict[str, Any]] | None
    created_at: float
    status: HitlPendingStatus = "pending"
    ask_question_index: int = 0
    ask_answers: list[str] = field(default_factory=list)
    # Team member pauses are stored on the room thread the user is viewing.
    # Resume still targets the member agent and ``room~member`` thread.
    resume_agent_id: str | None = None
    resume_thread_id: str | None = None


@dataclass
class HitlPendingStore:
    """Session-scoped pending HITL records, with TTL garbage collection."""

    ttl_seconds: float = _DEFAULT_TTL_SECONDS
    _records: dict[str, HitlPendingRecord] = field(default_factory=dict)
    repo: HitlPendingRepo | None = None
    _depth: int = 0
    _before: dict[str, tuple[Any, ...]] = field(default_factory=dict)

    def _row(self, record: HitlPendingRecord) -> HitlPendingRow:
        return HitlPendingRow(
            pending_id=record.pending_id,
            thread_id=record.thread_id,
            agent_id=record.agent_id,
            user_id=record.user_id,
            session_key=record.session_key,
            channel_type=record.channel_type,
            action_requests=list(record.action_requests),
            review_configs=list(record.review_configs) if record.review_configs else None,
            status=record.status,
            ask_question_index=record.ask_question_index,
            ask_answers=list(record.ask_answers),
            resume_agent_id=record.resume_agent_id,
            resume_thread_id=record.resume_thread_id,
            created_at=record.created_at,
        )

    def _record(self, row: HitlPendingRow) -> HitlPendingRecord:
        return HitlPendingRecord(
            pending_id=row.pending_id,
            thread_id=row.thread_id,
            agent_id=row.agent_id,
            user_id=row.user_id,
            session_key=row.session_key,
            channel_type=row.channel_type,
            action_requests=list(row.action_requests),
            review_configs=list(row.review_configs) if row.review_configs else None,
            created_at=row.created_at,
            status=cast(HitlPendingStatus, row.status),
            ask_question_index=row.ask_question_index,
            ask_answers=list(row.ask_answers),
            resume_agent_id=row.resume_agent_id,
            resume_thread_id=row.resume_thread_id,
        )

    def _snapshot(self) -> dict[str, tuple[Any, ...]]:
        return {
            pending_id: (
                record.status,
                record.ask_question_index,
                tuple(record.ask_answers),
                record.resume_agent_id,
                record.resume_thread_id,
                record.thread_id,
                record.agent_id,
                record.session_key,
                json.dumps(record.action_requests, sort_keys=True, default=str),
            )
            for pending_id, record in self._records.items()
        }

    def _enter(self) -> None:
        if self._depth == 0 and self.repo is not None:
            self._records = {row.pending_id: self._record(row) for row in self.repo.list_all()}
            self._before = self._snapshot()
        self._depth += 1

    def _exit(self) -> None:
        self._depth -= 1
        if self._depth > 0 or self.repo is None:
            return
        after = self._snapshot()
        for pending_id, snap in after.items():
            if self._before.get(pending_id) != snap:
                self.repo.upsert(self._row(self._records[pending_id]))
        for pending_id in self._before:
            if pending_id not in self._records:
                self.repo.delete(pending_id)

    def bind_resume(self, record: HitlPendingRecord) -> None:
        """Persist a resume target set on the record after ``register`` returns."""
        self._records[record.pending_id] = record
        if self.repo is not None:
            self.repo.upsert(self._row(record))

    @_db_roundtrip
    def register(
        self,
        *,
        thread_id: str,
        agent_id: str,
        user_id: int,
        session_key: str,
        channel_type: str,
        action_requests: list[dict[str, Any]],
        review_configs: list[dict[str, Any]] | None,
        resume_agent_id: str | None = None,
        resume_thread_id: str | None = None,
    ) -> HitlPendingRecord:
        self._gc()
        # A new pause replaces only the same slot. Two team members share the
        # room session, so one member's card must not expire the other's.
        # Dashboard threads also share a session key; thread_id keeps them apart.
        # The same interrupt is often projected twice; reuse that pending id
        # so an automatic resume of the first frame is not already expired.
        for existing in list(self._records.values()):
            if not _same_pause_slot(
                existing,
                session_key=session_key,
                thread_id=thread_id,
                resume_agent_id=resume_agent_id,
            ):
                continue
            if _actions_equivalent(existing.action_requests, action_requests):
                if resume_agent_id:
                    existing.resume_agent_id = resume_agent_id
                if resume_thread_id:
                    existing.resume_thread_id = resume_thread_id
                return existing
        for existing in list(self._records.values()):
            if not _same_pause_slot(
                existing,
                session_key=session_key,
                thread_id=thread_id,
                resume_agent_id=resume_agent_id,
            ):
                continue
            existing.status = "expired"
        pending_id = secrets.token_hex(2)
        while pending_id in self._records:
            pending_id = secrets.token_hex(2)
        record = HitlPendingRecord(
            pending_id=pending_id,
            thread_id=thread_id,
            agent_id=agent_id,
            user_id=user_id,
            session_key=session_key,
            channel_type=channel_type,
            action_requests=list(action_requests),
            review_configs=list(review_configs) if review_configs else None,
            created_at=time.time(),
            resume_agent_id=resume_agent_id,
            resume_thread_id=resume_thread_id,
        )
        self._records[pending_id] = record
        return record

    @_db_roundtrip
    def get(self, pending_id: str) -> HitlPendingRecord | None:
        self._gc()
        record = self._records.get(pending_id)
        if record is None:
            return None
        if record.status != "pending":
            return record
        if time.time() - record.created_at > self.ttl_seconds:
            record.status = "expired"
            return record
        return record

    @_db_roundtrip
    def get_pending(
        self,
        pending_id: str,
        *,
        session_key: str,
        agent_id: str,
    ) -> HitlPendingRecord | None:
        record = self.get(pending_id)
        if record is None or record.status != "pending":
            return None
        if record.session_key != session_key or record.agent_id != agent_id:
            return None
        return record

    @_db_roundtrip
    def resolve_for_session(
        self,
        session_key: str,
        pending_id: str | None = None,
        *,
        agent_id: str | None = None,
    ) -> HitlPendingRecord | None:
        self._gc()
        if pending_id:
            record = self.get(pending_id)
            if record is None or record.session_key != session_key:
                return None
            if agent_id is not None and record.agent_id != agent_id:
                return None
            return record if record.status == "pending" else None
        latest: HitlPendingRecord | None = None
        for record in self._records.values():
            if record.session_key != session_key or record.status != "pending":
                continue
            if agent_id is not None and record.agent_id != agent_id:
                continue
            if time.time() - record.created_at > self.ttl_seconds:
                record.status = "expired"
                continue
            if latest is None or record.created_at > latest.created_at:
                latest = record
        return latest

    @_db_roundtrip
    def resolve_pending_for_thread(
        self,
        thread_id: str,
        *,
        agent_id: str,
        user_id: int | None = None,
        pending_id: str | None = None,
    ) -> HitlPendingRecord | None:
        """Return a pending approval for a dashboard thread, if any.

        ``pending_id`` selects that card. Without it, the newest pending card
        on the thread is returned.
        """
        self._gc()
        if pending_id:
            record = self._records.get(pending_id)
            if record is None or record.status != "pending":
                return None
            if not self._thread_pending_match(
                record,
                thread_id=thread_id,
                agent_id=agent_id,
                user_id=user_id,
            ):
                return None
            return record
        latest: HitlPendingRecord | None = None
        for record in self._records.values():
            if record.status != "pending":
                continue
            if not self._thread_pending_match(
                record,
                thread_id=thread_id,
                agent_id=agent_id,
                user_id=user_id,
            ):
                continue
            if latest is None or record.created_at > latest.created_at:
                latest = record
        return latest

    def _thread_pending_match(
        self,
        record: HitlPendingRecord,
        *,
        thread_id: str,
        agent_id: str,
        user_id: int | None,
    ) -> bool:
        if record.status != "pending":
            return False
        room_match = record.thread_id == thread_id and record.agent_id == agent_id
        member_match = bool(
            record.resume_thread_id
            and record.resume_thread_id == thread_id
            and record.resume_agent_id == agent_id
        )
        if not room_match and not member_match:
            return False
        if user_id is not None and record.user_id != user_id:
            return False
        if time.time() - record.created_at > self.ttl_seconds:
            record.status = "expired"
            return False
        return True

    @_db_roundtrip
    def bound_to_thread(self, thread_id: str) -> list[HitlPendingRecord]:
        """Records whose room thread or member resume thread is *thread_id*."""
        room = thread_id.strip()
        if not room:
            return []
        self._gc()
        return [
            record
            for record in self._records.values()
            if record.thread_id == room or (record.resume_thread_id or "") == room
        ]

    @_db_roundtrip
    def list_pending_for_session(
        self,
        session_key: str,
        *,
        agent_id: str | None = None,
    ) -> list[HitlPendingRecord]:
        self._gc()
        rows = [
            r
            for r in self._records.values()
            if r.session_key == session_key
            and r.status == "pending"
            and (agent_id is None or r.agent_id == agent_id)
        ]
        rows.sort(key=lambda r: r.created_at, reverse=True)
        return rows

    @_db_roundtrip
    def pending_thread_ids(
        self,
        *,
        agent_id: str,
        user_id: int,
        any_user: bool = False,
    ) -> frozenset[str]:
        """Thread ids with a still-pending HITL pause for this agent.

        ``any_user`` includes pauses opened by someone else. Callers use that
        only for conversations that were shared with the current user.
        """
        self._gc()
        now = time.time()
        out: set[str] = set()
        for record in self._records.values():
            if record.status != "pending":
                continue
            if not any_user and record.user_id != user_id:
                continue
            if now - record.created_at > self.ttl_seconds:
                continue
            if record.agent_id == agent_id:
                tid = (record.thread_id or "").strip()
            elif record.resume_agent_id == agent_id:
                tid = (record.resume_thread_id or "").strip()
            else:
                continue
            if tid:
                out.add(tid)
        return frozenset(out)

    @_db_roundtrip
    def has_pending_for_agent(self, agent_id: str) -> bool:
        """Whether *agent_id* has any live pending HITL pause across all users."""
        self._gc()
        now = time.time()
        for record in self._records.values():
            if record.status != "pending":
                continue
            if now - record.created_at > self.ttl_seconds:
                continue
            if record.agent_id == agent_id or record.resume_agent_id == agent_id:
                return True
        return False

    @_db_roundtrip
    def expire_pending_for_thread(
        self,
        thread_id: str,
        *,
        agent_id: str,
        user_id: int | None = None,
    ) -> None:
        """Drop leftover dashboard pauses so history reload cannot reinject them."""
        self._gc()
        for record in self._records.values():
            if record.thread_id != thread_id or record.status != "pending":
                continue
            if record.agent_id != agent_id:
                continue
            if user_id is not None and record.user_id != user_id:
                continue
            record.status = "expired"

    @_db_roundtrip
    def expire_pending_for_session(
        self,
        session_key: str,
        *,
        agent_id: str,
        user_id: int | None = None,
    ) -> None:
        """Expire open pauses bound to *session_key* (e.g. IM ``/new`` or ``/stop``)."""
        self._gc()
        for record in self._records.values():
            if record.session_key != session_key or record.status != "pending":
                continue
            if record.agent_id != agent_id:
                continue
            if user_id is not None and record.user_id != user_id:
                continue
            record.status = "expired"

    def claim(self, pending_id: str, status: Literal["approved", "rejected"]) -> bool:
        """Consume a dashboard card once, including across DB-backed instances."""
        if self.repo is not None:
            return self.repo.claim(pending_id, status)
        record = self.get(pending_id)
        if record is None or record.status != "pending":
            return False
        record.status = status
        return True

    @_db_roundtrip
    def mark_resolved(
        self,
        pending_id: str,
        status: Literal["approved", "rejected", "expired"],
    ) -> None:
        record = self._records.get(pending_id)
        if record is not None:
            record.status = status

    @_db_roundtrip
    def append_ask_answer(self, pending_id: str, answer: str) -> HitlPendingRecord | None:
        """Record one IM answer and advance to the next question."""
        record = self.get(pending_id)
        if record is None or record.status != "pending":
            return None
        record.ask_answers.append(answer)
        record.ask_question_index += 1
        return record

    def _gc(self) -> None:
        now = time.time()
        stale_ids: list[str] = []
        for pending_id, record in self._records.items():
            age = now - record.created_at
            if record.status == "pending" and age > self.ttl_seconds:
                record.status = "expired"
            if record.status != "pending" and age > self.ttl_seconds:
                stale_ids.append(pending_id)
        for pending_id in stale_ids:
            del self._records[pending_id]
