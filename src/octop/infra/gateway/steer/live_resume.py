"""Let Live Control correct an expert that is running on after an answer."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from octop.infra.agents.middleware.live_control import MODEL_CALLS


async def iter_interruptible_resume(
    steer: Any, processor: Any, *, agent_id: str, thread_id: str, **kwargs: Any
) -> AsyncIterator[dict[str, Any]]:
    """HITL resume chunks that end early when the user says something.

    What the user says stops the model call; the caller then drains the queue
    into a normal turn, as it does for steers parked across the pause.
    """
    chunks = processor.iter_hitl_resume_chunks(agent_id=agent_id, thread_id=thread_id, **kwargs)
    if steer is None or not steer.unpark_live_control(thread_id):
        async for chunk in chunks:
            yield chunk
        return

    interrupted = False

    def interrupt() -> None:
        nonlocal interrupted
        if not interrupted and steer.has_pending(thread_id):
            interrupted = True
            processor.cancel_agent_stream(agent_id, thread_id)

    MODEL_CALLS.watch(thread_id, interrupt)
    try:
        async for chunk in chunks:
            # Output after the cancel is not in the checkpoint: do not show it.
            if not interrupted or chunk.get("type") in ("done", "error"):
                yield chunk
    finally:
        MODEL_CALLS.unwatch(thread_id)
        steer.repark(thread_id)
