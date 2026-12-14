"""Conversation occupancy for a scheduled run."""

from __future__ import annotations

import asyncio

import pytest

from octop.infra.gateway.session_execution import (
    ApprovalTimeout,
    CronRunCancelled,
    SessionBusyTimeout,
    SessionExecutionRegistry,
)


@pytest.mark.asyncio
async def test_acquire_blocks_input_until_release() -> None:
    registry = SessionExecutionRegistry()
    await registry.acquire("thread-1", run_id="run-1", cron_id="cron-1", timeout=1)
    assert registry.blocks_input("thread-1")
    snap = registry.snapshot("thread-1")
    assert snap["phase"] == "running"
    assert snap["blocks_input"] is True
    registry.release("thread-1", "run-1")
    assert registry.blocks_input("thread-1") is False
    assert registry.snapshot("thread-1")["phase"] == "idle"


@pytest.mark.asyncio
async def test_second_acquire_waits_for_the_first_to_finish() -> None:
    registry = SessionExecutionRegistry()
    await registry.acquire("thread-1", run_id="run-1", cron_id="cron-1", timeout=1)

    async def _release() -> None:
        await asyncio.sleep(0.3)
        registry.release("thread-1", "run-1")

    releaser = asyncio.create_task(_release())
    await registry.acquire("thread-1", run_id="run-2", cron_id="cron-1", timeout=2)
    await releaser
    assert registry.snapshot("thread-1")["run_id"] == "run-2"
    registry.release("thread-1", "run-2")


@pytest.mark.asyncio
async def test_busy_timeout() -> None:
    registry = SessionExecutionRegistry()
    await registry.acquire("thread-1", run_id="run-1", cron_id="cron-1", timeout=1)
    with pytest.raises(SessionBusyTimeout):
        await registry.acquire("thread-1", run_id="run-2", cron_id="cron-1", timeout=0.2)
    registry.release("thread-1", "run-1")


@pytest.mark.asyncio
async def test_submit_wakes_the_waiting_run() -> None:
    registry = SessionExecutionRegistry()
    await registry.acquire("thread-1", run_id="run-1", cron_id="cron-1", timeout=1)
    registry.set_pending("thread-1", pending_id="pend-1", action_requests=[{"name": "tool"}])

    async def _answer() -> None:
        await asyncio.sleep(0.05)
        assert registry.submit("pend-1", [{"type": "approve"}]) is True

    waiter = asyncio.create_task(
        registry.wait("pend-1", thread_id="thread-1", timeout=2),
    )
    await _answer()
    assert await waiter == [{"type": "approve"}]
    registry.release("thread-1", "run-1")


@pytest.mark.asyncio
async def test_cancel_during_approval() -> None:
    registry = SessionExecutionRegistry()
    await registry.acquire("thread-1", run_id="run-1", cron_id="cron-1", timeout=1)
    registry.set_pending("thread-1", pending_id="pend-1", action_requests=[])

    async def _cancel() -> None:
        await asyncio.sleep(0.05)
        registry.cancel("thread-1")

    asyncio.create_task(_cancel())
    with pytest.raises(CronRunCancelled):
        await registry.wait("pend-1", thread_id="thread-1", timeout=2)
    registry.release("thread-1", "run-1")


@pytest.mark.asyncio
async def test_approval_timeout() -> None:
    registry = SessionExecutionRegistry()
    await registry.acquire("thread-1", run_id="run-1", cron_id="cron-1", timeout=1)
    with pytest.raises(ApprovalTimeout):
        await registry.wait("missing", thread_id="thread-1", timeout=0.2)
    registry.release("thread-1", "run-1")


def test_submit_without_a_waiter_is_false() -> None:
    registry = SessionExecutionRegistry()
    assert registry.submit("nobody", [{"type": "approve"}]) is False
