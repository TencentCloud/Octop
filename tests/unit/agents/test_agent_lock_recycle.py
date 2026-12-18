"""Recycling of per-agent / per-thread bookkeeping locks."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any

import pytest

from octop.infra.agents.manager import AgentManager


def _bare_manager() -> AgentManager:
    """AgentManager shell with just the attributes the lock paths touch."""
    manager = AgentManager.__new__(AgentManager)
    manager._thread_execution_locks = {}
    manager._agent_lifecycle_locks = {}
    return manager


def test_thread_lock_released_after_turn() -> None:
    manager = _bare_manager()
    lock = manager._thread_execution_lock("agt", "thr_1")
    manager._release_thread_execution_lock("agt", "thr_1")
    assert manager._thread_execution_locks == {}
    # The next turn on that thread gets a fresh, unlocked lock.
    again = manager._thread_execution_lock("agt", "thr_1")
    assert again is not lock
    assert not again.locked()


def test_thread_lock_kept_while_held() -> None:
    manager = _bare_manager()
    lock = manager._thread_execution_lock("agt", "thr_1")

    async def _hold() -> None:
        async with lock:
            # A release attempt while the lock is held must keep the entry.
            manager._release_thread_execution_lock("agt", "thr_1")
            assert manager._thread_execution_locks == {("agt", "thr_1"): lock}

    asyncio.run(_hold())
    manager._release_thread_execution_lock("agt", "thr_1")
    assert manager._thread_execution_locks == {}


def test_lifecycle_lock_released_when_idle() -> None:
    manager = _bare_manager()
    manager._lifecycle_lock_for("agt")
    manager._release_lifecycle_lock("agt")
    assert manager._agent_lifecycle_locks == {}


def test_release_agent_locks_clears_only_that_agent() -> None:
    manager = _bare_manager()
    manager._lifecycle_lock_for("agt_a")
    manager._lifecycle_lock_for("agt_b")
    manager._thread_execution_lock("agt_a", "thr_1")
    manager._thread_execution_lock("agt_a", "thr_2")
    manager._thread_execution_lock("agt_b", "thr_1")
    manager._release_agent_locks("agt_a")
    assert set(manager._agent_lifecycle_locks) == {"agt_b"}
    assert set(manager._thread_execution_locks) == {("agt_b", "thr_1")}


@pytest.mark.asyncio
async def test_resume_hitl_releases_execution_lock() -> None:
    async def fake_resume(agent_id: str, thread_id: str, decisions: list[dict[str, Any]]) -> Any:
        yield {"type": "chunk"}

    manager = AgentManager.__new__(AgentManager)
    manager._harness_manager = SimpleNamespace(resume_hitl=fake_resume)
    manager._history_backfills = {}
    manager._reclaim_pending = set()
    manager._reclaim_holds = {}
    manager._reclaim_task = None
    manager._reclaim_wake = None
    manager._invocation_waiters = {}
    manager._active_invocations = {}
    manager._archive_tasks = {}
    manager._thread_execution_locks = {}
    manager._agent_lifecycle_locks = {}
    manager._bootstrap_graph_refresh_pending = set()

    chunks = [item async for item in manager.resume_hitl("agt", "thr_1", [{"type": "approve"}])]
    assert chunks == [{"type": "chunk"}]
    assert manager._thread_execution_locks == {}
