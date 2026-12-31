"""Let Live Control correct an expert that is running on after an answer."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from typing import Any

from octop.infra.agents.middleware.live_control import MODEL_CALLS
from octop.infra.utils.stream_close import close_event_stream


async def iter_interruptible_resume(
    steer: Any, processor: Any, *, agent_id: str, thread_id: str, **kwargs: Any
) -> AsyncGenerator[dict[str, Any], None]:
    """HITL resume chunks that end early when the user says something.

    What the user says stops the model call; the caller then drains the queue
    into a normal turn, as it does for steers parked across the pause.
    """
    chunks = processor.iter_hitl_resume_chunks(agent_id=agent_id, thread_id=thread_id, **kwargs)
    live = steer is not None and steer.unpark_live_control(thread_id)

    interrupted = False

    def interrupt() -> None:
        nonlocal interrupted
        if not interrupted and steer.has_pending(thread_id):
            interrupted = True
            processor.cancel_agent_stream(agent_id, thread_id)

    if live:
        MODEL_CALLS.watch(thread_id, interrupt)
    try:
        async for chunk in chunks:
            # Output after the cancel is not in the checkpoint: do not show it.
            if not interrupted or chunk.get("type") in ("done", "error"):
                yield chunk
    finally:
        if live:
            MODEL_CALLS.unwatch(thread_id)
            steer.repark(thread_id)
        # Cancellation can arrive while the relay is waiting for a slow reader.
        await close_event_stream(chunks)
