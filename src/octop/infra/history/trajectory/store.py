"""Append-only trajectory ledger — thin wrapper around TrajectoryEventRepo."""

from __future__ import annotations

from collections.abc import Iterator

from octop.infra.db.repos.trajectory_events import TrajectoryEventRepo
from octop.infra.history.trajectory.settings import clip_persisted_event
from octop.infra.history.trajectory.types import TrajectoryEvent


class TrajectoryStore:
    def __init__(self, repo: TrajectoryEventRepo) -> None:
        self._repo = repo

    def record_failure(self, thread_id: str) -> None:
        """Optional diagnostic hook for stores requiring archive completeness."""

    def append(self, event: TrajectoryEvent) -> bool:
        return self._repo.append(self._bounded(event))

    def upsert(self, event: TrajectoryEvent) -> bool:
        return self._repo.upsert(self._bounded(event))

    @staticmethod
    def _bounded(event: TrajectoryEvent) -> TrajectoryEvent:
        """Bound the event before any backend persists it.

        The caps bound SQLite row size, not one particular table, so a subclass
        that writes through another store has to apply them as well.
        """
        return clip_persisted_event(event)

    def list_before(
        self,
        thread_id: str,
        *,
        before_seq: int | None,
        limit: int,
        kinds: list[str] | None,
    ) -> list[TrajectoryEvent]:
        return self._repo.list_before(thread_id, before_seq=before_seq, limit=limit, kinds=kinds)

    def list_from_seq(
        self,
        thread_id: str,
        *,
        from_seq: int,
        limit: int,
    ) -> list[TrajectoryEvent]:
        return self._repo.list_from_seq(thread_id, from_seq=from_seq, limit=limit)

    def list_turn_ids(self, thread_id: str) -> list[str]:
        return self._repo.list_turn_ids(thread_id)

    def prune_older_than_user_turns(self, thread_id: str, keep_user_turns: int) -> int:
        return self._repo.prune_older_than_user_turns(thread_id, keep_user_turns)

    def get(self, event_id: str) -> TrajectoryEvent | None:
        return self._repo.get(event_id)

    def delete_for_thread(self, thread_id: str) -> int:
        return self._repo.delete_for_thread(thread_id)

    def iter_for_export(self, thread_id: str) -> Iterator[TrajectoryEvent]:
        return self._repo.iter_for_export(thread_id)
