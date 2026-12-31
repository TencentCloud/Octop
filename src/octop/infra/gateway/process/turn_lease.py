"""Cross-replica single-writer turn lease for decoupled project threads."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from octop.infra.db.lease import LEASE_SECONDS, RENEW_SECONDS
from octop.infra.errors import ErrorCode, OctopError

logger = logging.getLogger(__name__)


@asynccontextmanager
async def acquire_thread_turn_lease(
    thread_registry: Any,
    thread_id: str,
    *,
    owner: str,
    lease_seconds: int = LEASE_SECONDS,
    renew_seconds: int = RENEW_SECONDS,
) -> AsyncIterator[str]:
    """Hold a DB-backed single-writer lease on *thread_id* for the duration of one turn."""
    token = await asyncio.to_thread(
        thread_registry.claim_turn_lease,
        thread_id,
        owner=owner,
        lease_seconds=lease_seconds,
    )
    if not token:
        raise OctopError(
            ErrorCode.THREAD_TURN_ACTIVE,
            f"thread {thread_id!r} turn is already active on another instance",
            details={"thread_id": thread_id},
        )

    async def _renew_loop() -> None:
        while True:
            await asyncio.sleep(renew_seconds)
            try:
                ok = await asyncio.to_thread(
                    thread_registry.renew_turn_lease,
                    thread_id,
                    token=token,
                    lease_seconds=lease_seconds,
                )
                if not ok:
                    logger.warning("lost turn lease for thread=%s owner=%s", thread_id, owner)
                    return
            except Exception:
                logger.warning(
                    "failed to renew turn lease for thread=%s owner=%s",
                    thread_id,
                    owner,
                    exc_info=True,
                )

    renew_task = asyncio.create_task(_renew_loop())
    try:
        yield token
    finally:
        renew_task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await renew_task
        with contextlib.suppress(Exception):
            await asyncio.to_thread(
                thread_registry.release_turn_lease,
                thread_id,
                token=token,
            )
