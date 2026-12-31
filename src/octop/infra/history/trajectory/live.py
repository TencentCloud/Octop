"""In-process pub/sub for trajectory live SSE fan-out."""

from __future__ import annotations

import asyncio
from typing import Any


class TrajectoryLiveBus:
    def __init__(self, *, subscriber_queue_size: int = 256) -> None:
        self._subscriber_queue_size = subscriber_queue_size
        self._subscribers: dict[str, set[asyncio.Queue[dict[str, Any]]]] = {}
        # Trajectory writes run off the event loop. Queues are not thread-safe,
        # so a worker publishes by scheduling onto the loop that owns them.
        self._loop: asyncio.AbstractEventLoop | None = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop | None = None) -> None:
        """Remember the loop that owns subscriber queues."""
        if loop is None:
            try:
                loop = asyncio.get_running_loop()
            except RuntimeError:
                return
        self._loop = loop

    def subscribe(self, thread_id: str) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=self._subscriber_queue_size)
        self._subscribers.setdefault(thread_id, set()).add(queue)
        return queue

    def unsubscribe(self, thread_id: str, queue: asyncio.Queue[dict[str, Any]]) -> None:
        queues = self._subscribers.get(thread_id)
        if queues is None:
            return
        queues.discard(queue)
        if not queues:
            del self._subscribers[thread_id]

    def publish(self, thread_id: str, message: dict[str, Any]) -> None:
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        if running is not None:
            if self._loop is None:
                self._loop = running
            self._fanout(thread_id, message)
            return
        owner = self._loop
        if owner is not None and owner.is_running():
            owner.call_soon_threadsafe(self._fanout, thread_id, message)
            return
        self._fanout(thread_id, message)

    def _fanout(self, thread_id: str, message: dict[str, Any]) -> None:
        for queue in list(self._subscribers.get(thread_id, ())):
            if queue.full():
                queue.get_nowait()
            queue.put_nowait(message)
