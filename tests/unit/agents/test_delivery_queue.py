"""The peer delivery queue: an accepted message always reaches a terminal state.

The harness inbox keeps queued work in process memory only, so a restart used
to drop every message that was accepted but not consumed. These tests pin the
contract that replaces it: the message is written down *before* the peer is
called, it ends in ``done`` / ``failed`` / ``cancelled``, and whatever is left
non-terminal after a restart is delivered again.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from octop.infra.agents.teams.delivery_queue import (
    DbDeliveryQueue,
    install_delivery_queue,
    install_reply_hook,
    note_peer_reply,
    recover_pending_deliveries,
)
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.peer_deliveries import (
    CANCELLED,
    DONE,
    FAILED,
    QUEUED,
    PeerDeliveryRepo,
)


class _FakeTeam:
    """Stand-in for the harness team manager (only the seams we wrap)."""

    def __init__(self) -> None:
        self.peer_calls: list[dict[str, Any]] = []
        self.submitted: list[dict[str, Any]] = []
        self.call_peer_result: Any = SimpleNamespace(mode="sync", response="ok", job_id=None)
        self.call_peer_error: BaseException | None = None
        self.submit_peer_result: Any = SimpleNamespace(mode="background", job_id="job-1")
        self.peer_call_hook: Any = None

    async def _call_agent(self, agent_id: str, request: Any) -> Any:
        return {"agent_id": agent_id, "request": request}

    async def call_peer(self, **kwargs: Any) -> Any:
        self.peer_calls.append(kwargs)
        if self.peer_call_hook is not None:
            self.peer_call_hook()
        if self.call_peer_error is not None:
            raise self.call_peer_error
        await self._call_agent(str(kwargs.get("to_agent_id") or ""), kwargs)
        return self.call_peer_result

    def submit_peer(self, **kwargs: Any) -> Any:
        self.submitted.append(kwargs)
        return self.submit_peer_result


@pytest.fixture()
def ledger(tmp_path: Path) -> tuple[DbDeliveryQueue, PeerDeliveryRepo]:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    repo = PeerDeliveryRepo(db)
    return DbDeliveryQueue(repo), repo


def _seed(repo: PeerDeliveryRepo, **overrides: Any) -> str:
    payload: dict[str, Any] = {
        "delivery_id": "d1",
        "mode": "sync",
        "source_agent_id": "797A77",
        "target_agent_id": "EQW646",
        "message": "需求：列出仓里的 skill",
        "user_id": "7",
        "status": QUEUED,
    }
    payload.update(overrides)
    repo.upsert(**payload)
    return str(payload["delivery_id"])


@pytest.mark.asyncio
async def test_the_message_is_written_down_before_the_peer_is_called(
    ledger: tuple[DbDeliveryQueue, PeerDeliveryRepo],
) -> None:
    queue, repo = ledger
    team = _FakeTeam()
    seen: list[int] = []
    team.peer_call_hook = lambda: seen.append(len(repo.pending()))
    install_delivery_queue(team, queue)

    await team.call_peer(
        from_agent_id="797A77",
        to_agent_id="EQW646",
        message="需求：列出仓里的 skill",
        user_id=7,
    )

    # The row existed while the peer was still running ...
    assert seen == [1]
    # ... and the message ended in a terminal state.
    assert repo.pending() == []
    assert repo.all()[0].status == DONE


@pytest.mark.asyncio
async def test_a_failed_dispatch_ends_as_failed_with_the_reason(
    ledger: tuple[DbDeliveryQueue, PeerDeliveryRepo],
) -> None:
    queue, repo = ledger
    team = _FakeTeam()
    team.call_peer_error = RuntimeError("peer exploded")
    install_delivery_queue(team, queue)

    with pytest.raises(RuntimeError):
        await team.call_peer(
            from_agent_id="797A77",
            to_agent_id="EQW646",
            message="需求",
            user_id=7,
        )

    row = repo.all()[0]
    assert row.status == FAILED
    assert "peer exploded" in (row.error_text or "")


@pytest.mark.asyncio
async def test_a_cancelled_dispatch_is_terminal_and_will_not_run_again(
    ledger: tuple[DbDeliveryQueue, PeerDeliveryRepo],
) -> None:
    queue, repo = ledger
    team = _FakeTeam()
    team.call_peer_error = asyncio.CancelledError()
    install_delivery_queue(team, queue)

    with pytest.raises(asyncio.CancelledError):
        await team.call_peer(
            from_agent_id="797A77",
            to_agent_id="EQW646",
            message="需求",
            user_id=7,
        )

    row = repo.all()[0]
    assert row.status == CANCELLED
    assert repo.pending() == []


@pytest.mark.asyncio
async def test_a_team_host_dispatch_opens_exactly_one_row(
    ledger: tuple[DbDeliveryQueue, PeerDeliveryRepo],
) -> None:
    """A team host routes its sync dispatch through submit_peer internally."""
    queue, repo = ledger
    team = _FakeTeam()

    async def call_peer(**kwargs: Any) -> Any:
        team.submitted.append(kwargs)
        return SimpleNamespace(mode="background", job_id="job-9", response=None)

    team.call_peer = call_peer  # type: ignore[method-assign]
    install_delivery_queue(team, queue)

    await team.call_peer(
        from_agent_id="797A77",
        to_agent_id="EQW646",
        message="需求",
        user_id=7,
    )

    assert len(repo.all()) == 1
    assert repo.all()[0].mode == "background"
    assert repo.all()[0].job_id == "job-9"


def test_a_message_that_was_never_consumed_is_delivered_again(
    ledger: tuple[DbDeliveryQueue, PeerDeliveryRepo],
) -> None:
    queue, repo = ledger
    delivery_id = _seed(repo, status=QUEUED)
    team = _FakeTeam()
    team.submit_peer_result = SimpleNamespace(mode="background", job_id="job-2")
    install_delivery_queue(team, queue)

    recovered = recover_pending_deliveries(team, queue)

    assert recovered == [delivery_id]
    assert team.submitted[0]["message"] == "需求：列出仓里的 skill"
    row = repo.get(delivery_id)
    assert row is not None
    assert row.status == QUEUED
    assert row.job_id == "job-2"
    assert row.attempts == 2


def test_a_cancelled_message_is_not_delivered_again(
    ledger: tuple[DbDeliveryQueue, PeerDeliveryRepo],
) -> None:
    queue, repo = ledger
    delivery_id = _seed(repo, status=CANCELLED)
    team = _FakeTeam()
    install_delivery_queue(team, queue)

    assert recover_pending_deliveries(team, queue) == []
    assert team.submitted == []
    row = repo.get(delivery_id)
    assert row is not None and row.status == CANCELLED


def test_a_message_that_keeps_failing_is_parked_instead_of_looping(
    ledger: tuple[DbDeliveryQueue, PeerDeliveryRepo],
) -> None:
    queue, repo = ledger
    delivery_id = _seed(repo, status=QUEUED, attempts=3)
    team = _FakeTeam()
    install_delivery_queue(team, queue)

    assert recover_pending_deliveries(team, queue, max_attempts=3) == []
    assert team.submitted == []
    row = repo.get(delivery_id)
    assert row is not None
    assert row.status == FAILED
    assert "retry budget" in (row.error_text or "")


@pytest.mark.asyncio
async def test_a_peer_call_that_never_returns_is_cut_off(
    ledger: tuple[DbDeliveryQueue, PeerDeliveryRepo],
) -> None:
    queue, repo = ledger
    team = _FakeTeam()

    async def call_agent(agent_id: str, request: Any) -> Any:
        await asyncio.sleep(30)
        return None

    team._call_agent = call_agent  # type: ignore[method-assign]
    install_delivery_queue(team, queue, timeout=1)

    with pytest.raises(asyncio.TimeoutError):
        await team.call_peer(
            from_agent_id="797A77",
            to_agent_id="EQW646",
            message="需求",
            user_id=7,
        )

    row = repo.all()[0]
    assert row.status == FAILED
    assert "TimeoutError" in (row.error_text or "")


def test_the_reply_of_a_background_job_ends_the_message(
    ledger: tuple[DbDeliveryQueue, PeerDeliveryRepo],
) -> None:
    queue, repo = ledger
    delivery_id = _seed(repo, status=QUEUED, job_id="job-3")

    note_peer_reply(queue, "job-3", "done", None)

    row = repo.get(delivery_id)
    assert row is not None and row.status == DONE
    assert repo.pending() == []


@pytest.mark.asyncio
async def test_the_room_manager_reports_the_end_of_a_background_job(
    ledger: tuple[DbDeliveryQueue, PeerDeliveryRepo],
) -> None:
    """The harness hands the reply event to the room-side manager, not the processor."""
    queue, repo = ledger
    delivery_id = _seed(repo, status=QUEUED, job_id="job-4")

    class _Rooms:
        def __init__(self) -> None:
            self.events: list[Any] = []

        async def on_reply(self, event: Any) -> None:
            self.events.append(event)

    rooms = _Rooms()
    install_reply_hook(
        rooms,
        lambda event: note_peer_reply(
            queue,
            str(getattr(event, "inbox_id", "") or ""),
            str(getattr(event, "status", "") or ""),
            getattr(event, "error_text", None),
        ),
    )

    await rooms.on_reply(SimpleNamespace(inbox_id="job-4", status="done", error_text=None))

    row = repo.get(delivery_id)
    assert row is not None and row.status == DONE
