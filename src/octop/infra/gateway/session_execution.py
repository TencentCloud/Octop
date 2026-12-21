"""Session-owned execution occupancy for scheduled runs.

The conversation is the source of truth for "running" and "waiting for a
person". A cron run only records that occupancy so the task list and the
composer can read it. The registry is in-process: a restart drops the live
phase, and the run row is finished by lease expiry bookkeeping.
"""

from __future__ import annotations

import asyncio
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Literal

ExecutionPhase = Literal["queued", "running", "waiting_approval"]

QUEUE_WAIT_SECONDS = 15 * 60
APPROVAL_WAIT_SECONDS = 30 * 60
_PARTIAL_LIMIT = 8000


class SessionBusyTimeout(Exception):
    """The target conversation stayed busy until the wait elapsed."""


class ApprovalTimeout(Exception):
    """Nobody answered the in-progress approval before the deadline."""


class CronRunCancelled(Exception):
    """The user stopped the scheduled run."""


@dataclass
class SessionExecution:
    thread_id: str
    run_id: str
    cron_id: str
    phase: ExecutionPhase = "running"
    partial_text: str = ""
    pending_id: str = ""
    action_requests: list[dict[str, Any]] = field(default_factory=list)
    cancel_event: asyncio.Event = field(default_factory=asyncio.Event)
    started_at: float = field(default_factory=time.time)


class SessionExecutionRegistry:
    """One active scheduled execution per conversation."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._by_thread: dict[str, SessionExecution] = {}
        self._waiters: dict[str, asyncio.Future[list[dict[str, Any]]]] = {}

    def current(self, thread_id: str) -> SessionExecution | None:
        with self._lock:
            execution = self._by_thread.get(thread_id.strip())
            if execution is None:
                return None
            return execution

    def blocks_input(self, thread_id: str) -> bool:
        """True while a scheduled run owns the conversation."""
        return self.current(thread_id) is not None

    def try_acquire(self, thread_id: str, *, run_id: str, cron_id: str) -> bool:
        tid = thread_id.strip()
        if not tid:
            return False
        with self._lock:
            if tid in self._by_thread:
                return False
            self._by_thread[tid] = SessionExecution(
                thread_id=tid,
                run_id=run_id,
                cron_id=cron_id,
            )
            return True

    async def acquire(
        self,
        thread_id: str,
        *,
        run_id: str,
        cron_id: str,
        steer: Any | None = None,
        timeout: float = QUEUE_WAIT_SECONDS,
    ) -> None:
        """Wait until the conversation is idle, then occupy it."""
        deadline = time.monotonic() + timeout
        while True:
            chat_busy = False
            is_active = getattr(steer, "is_active", None)
            if callable(is_active) and is_active(thread_id):
                chat_busy = True
            if not chat_busy and self.try_acquire(thread_id, run_id=run_id, cron_id=cron_id):
                return
            if time.monotonic() >= deadline:
                raise SessionBusyTimeout(thread_id)
            await asyncio.sleep(0.25)

    def set_phase(self, thread_id: str, phase: ExecutionPhase) -> None:
        with self._lock:
            execution = self._by_thread.get(thread_id.strip())
            if execution is not None:
                execution.phase = phase

    def append_partial(self, thread_id: str, text: str) -> None:
        if not text:
            return
        with self._lock:
            execution = self._by_thread.get(thread_id.strip())
            if execution is None:
                return
            execution.partial_text = (execution.partial_text + text)[-_PARTIAL_LIMIT:]

    def set_pending(
        self,
        thread_id: str,
        *,
        pending_id: str,
        action_requests: list[dict[str, Any]],
    ) -> None:
        with self._lock:
            execution = self._by_thread.get(thread_id.strip())
            if execution is None:
                return
            execution.phase = "waiting_approval"
            execution.pending_id = pending_id
            execution.action_requests = list(action_requests)

    def clear_pending(self, thread_id: str) -> None:
        with self._lock:
            execution = self._by_thread.get(thread_id.strip())
            if execution is None:
                return
            execution.phase = "running"
            execution.pending_id = ""
            execution.action_requests = []

    def cancel(self, thread_id: str) -> None:
        with self._lock:
            execution = self._by_thread.get(thread_id.strip())
            waiter_id = execution.pending_id if execution is not None else ""
            waiter = self._waiters.get(waiter_id) if waiter_id else None
        if execution is not None:
            execution.cancel_event.set()
        if waiter is not None and not waiter.done():
            waiter.cancel()

    def release(self, thread_id: str, run_id: str) -> None:
        with self._lock:
            execution = self._by_thread.get(thread_id.strip())
            if execution is None or execution.run_id != run_id:
                return
            self._by_thread.pop(thread_id.strip(), None)
            waiter = self._waiters.pop(execution.pending_id, None)
        if waiter is not None and not waiter.done():
            waiter.cancel()

    def park(self, pending_id: str) -> asyncio.Future[list[dict[str, Any]]]:
        future: asyncio.Future[list[dict[str, Any]]] = asyncio.get_running_loop().create_future()
        with self._lock:
            previous = self._waiters.get(pending_id)
            self._waiters[pending_id] = future
        if previous is not None and not previous.done():
            previous.cancel()
        return future

    def submit(self, pending_id: str, decisions: list[dict[str, Any]]) -> bool:
        """Hand a decision to the scheduled run that is waiting on it.

        Returns False when no scheduled run is parked, so a normal chat
        approval keeps resuming itself.
        """
        with self._lock:
            future = self._waiters.get(pending_id)
        if future is None or future.done():
            return False
        future.set_result(list(decisions))
        return True

    async def wait(
        self,
        pending_id: str,
        *,
        thread_id: str,
        timeout: float = APPROVAL_WAIT_SECONDS,
    ) -> list[dict[str, Any]]:
        future = self.park(pending_id)
        execution = self.current(thread_id)
        cancel_task: asyncio.Task[bool] | None = None
        if execution is not None:
            cancel_task = asyncio.create_task(execution.cancel_event.wait())
        try:
            if cancel_task is None:
                return list(await asyncio.wait_for(future, timeout))
            waiters: set[asyncio.Future[Any]] = {future, cancel_task}
            done, _pending = await asyncio.wait(
                waiters,
                timeout=timeout,
                return_when=asyncio.FIRST_COMPLETED,
            )
            if future in done and not future.cancelled():
                return list(future.result())
            if execution is not None and execution.cancel_event.is_set():
                raise CronRunCancelled()
            raise ApprovalTimeout(pending_id)
        finally:
            if cancel_task is not None and not cancel_task.done():
                cancel_task.cancel()
            with self._lock:
                if self._waiters.get(pending_id) is future:
                    self._waiters.pop(pending_id, None)

    def snapshot(self, thread_id: str) -> dict[str, Any]:
        execution = self.current(thread_id)
        if execution is None:
            return {
                "phase": "idle",
                "blocks_input": False,
                "partial_text": "",
                "action_requests": [],
            }
        return {
            "phase": execution.phase,
            "run_id": execution.run_id,
            "cron_id": execution.cron_id,
            "blocks_input": True,
            "partial_text": execution.partial_text,
            "pending_id": execution.pending_id,
            "action_requests": list(execution.action_requests),
        }
