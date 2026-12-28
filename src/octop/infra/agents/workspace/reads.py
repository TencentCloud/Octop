"""Bound synchronous workspace probes independently of the default asyncio pool."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from functools import partial
from threading import BoundedSemaphore

from octop.infra.errors import ErrorCode, OctopError

# A list occupies one worker, regardless of its size. Leave the default pool
# available to the harness and control plane even when Docker is unavailable.
_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="workspace-read")
_SLOTS = BoundedSemaphore(64)  # active + queued, per process


async def run_workspace_read[T, **P](fn: Callable[P, T], /, *args: P.args, **kwargs: P.kwargs) -> T:
    """Keep the slot until the underlying read actually finishes or is cancelled."""
    slots = _SLOTS
    if not slots.acquire(blocking=False):
        raise OctopError(ErrorCode.WORKSPACE_BUSY, "Workspace reads are busy. Retry shortly.")
    try:
        future = _POOL.submit(copy_context().run, partial(fn, *args, **kwargs))
    except BaseException:
        slots.release()
        raise
    future.add_done_callback(lambda _: slots.release())
    return await asyncio.wrap_future(future)
