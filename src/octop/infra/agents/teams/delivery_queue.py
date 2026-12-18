"""Durable message queue for cross-agent deliveries.

Why this exists
---------------
The harness inbox (``octop_harness.teams.inbox``) keeps queued work in process
memory only: ``self._messages`` is a dict, ``self._queue`` is an
``asyncio.Queue``, and a finished message is pruned from the dict. A process
restart therefore drops every message that was accepted but not yet consumed.

The failure is silent, and it is not rare: the host thread keeps an
``ask_agent`` tool call with no result, the peer never receives the
requirement, and nothing in the product reports it. Observed on this machine:
a dispatch issued at 22:44 produced no tool result, no peer-side inbound
message, and no error anywhere - only a 33-minute gap before the next turn.

This module adds the missing piece: a **durable ledger** plus a **recovery
pass**.

* every dispatch is written to the ledger *before* it is attempted;
* every message is moved to a terminal state when it is consumed, when it
  fails, or when a human cancels it;
* every message that is still non-terminal when the process starts again is
  re-delivered - it was accepted, so it must be consumed.

The ledger is the seam for a real broker
----------------------------------------
``DeliveryQueue`` is a protocol. ``DbDeliveryQueue`` is the implementation
that stores rows in the platform's own control-plane database (SQLite or
PostgreSQL - the same named volume that holds agents, threads and messages),
so it survives a container rebuild without introducing another service. A
broker-backed queue (Redis Streams, RabbitMQ, ...) can be added later by
implementing the same protocol; nothing else in the product has to change.

Delivery semantics
------------------
* **at-least-once** - a message that was accepted is delivered again after a
  restart. Duplicate work is possible and is preferred over silent loss.
* **terminal states** - ``done`` / ``failed`` / ``cancelled``. A cancelled
  message is *not* re-delivered: the cancel is recorded, so recovery can tell
  "a human stopped this" from "the process died".
* **bounded retries** - a message that keeps failing is parked as ``failed``
  with the error text instead of being retried forever.
* **no silent hang** - a peer call that never returns is cut off by a
  timeout, so it ends in ``failed`` instead of blocking the queue.
"""

from __future__ import annotations

import asyncio
import contextvars
import logging
import os
import uuid
from collections.abc import Callable
from typing import Any, Protocol

from octop.infra.db.repos.peer_deliveries import (
    CANCELLED,
    DONE,
    FAILED,
    QUEUED,
    RECOVERING,
    PeerDelivery,
    PeerDeliveryRepo,
)

logger = logging.getLogger(__name__)

#: Peer calls longer than this are cut off and recorded as ``failed``.
DEFAULT_PEER_CALL_TIMEOUT_SECONDS = 1800
#: Environment override for the timeout (seconds). ``0`` disables the cutoff.
PEER_CALL_TIMEOUT_ENV = "OCTOP_PEER_CALL_TIMEOUT_SECONDS"
#: How often a lost message may be re-delivered before it is parked as failed.
DEFAULT_MAX_DELIVERY_ATTEMPTS = 3

# Delivery id of the dispatch that is currently on the stack. The harness
# routes a team host's sync dispatch through ``submit_peer`` internally, so
# the nested call must reuse the outer delivery id instead of opening a
# second ledger row for the same message.
_active_delivery: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "octop_peer_delivery_id",
    default=None,
)


def _new_delivery_id() -> str:
    return uuid.uuid4().hex


def peer_call_timeout_seconds() -> int | None:
    """Timeout for one peer call, or ``None`` when the cutoff is disabled."""
    raw = (os.environ.get(PEER_CALL_TIMEOUT_ENV) or "").strip()
    if not raw:
        return DEFAULT_PEER_CALL_TIMEOUT_SECONDS
    try:
        value = int(raw)
    except ValueError:
        logger.warning("%s=%r is not an integer; using the default", PEER_CALL_TIMEOUT_ENV, raw)
        return DEFAULT_PEER_CALL_TIMEOUT_SECONDS
    if value <= 0:
        return None
    return value


class DeliveryQueue(Protocol):
    """The queue seam: swap the storage, keep the product unchanged."""

    def record(
        self,
        *,
        delivery_id: str,
        mode: str,
        source_agent_id: str,
        target_agent_id: str,
        message: str,
        user_id: str | int,
        source_thread_id: str | None = None,
        session_key: str | None = None,
        job_id: str | None = None,
        attempts: int = 1,
    ) -> None:
        """Persist a message that was accepted, before it is dispatched."""

    def set_status(
        self,
        delivery_id: str,
        status: str,
        *,
        error_text: str | None = None,
        job_id: str | None = None,
        mode: str | None = None,
        attempts: int | None = None,
    ) -> None:
        """Move a message to another state."""

    def pending(self) -> list[PeerDelivery]:
        """Messages that were accepted but never reached a terminal state."""

    def by_job_id(self, job_id: str) -> PeerDelivery | None:
        """The delivery that a background job id belongs to."""


class DbDeliveryQueue:
    """Delivery queue backed by the control-plane database."""

    def __init__(self, repo: PeerDeliveryRepo) -> None:
        self._repo = repo

    def record(
        self,
        *,
        delivery_id: str,
        mode: str,
        source_agent_id: str,
        target_agent_id: str,
        message: str,
        user_id: str | int,
        source_thread_id: str | None = None,
        session_key: str | None = None,
        job_id: str | None = None,
        attempts: int = 1,
    ) -> None:
        self._repo.upsert(
            delivery_id=delivery_id,
            mode=mode,
            source_agent_id=source_agent_id,
            target_agent_id=target_agent_id,
            message=message,
            user_id=user_id,
            source_thread_id=source_thread_id,
            session_key=session_key,
            job_id=job_id,
            attempts=attempts,
        )

    def set_status(
        self,
        delivery_id: str,
        status: str,
        *,
        error_text: str | None = None,
        job_id: str | None = None,
        mode: str | None = None,
        attempts: int | None = None,
    ) -> None:
        self._repo.set_status(
            delivery_id,
            status,
            error_text=error_text,
            job_id=job_id,
            mode=mode,
            attempts=attempts,
        )

    def pending(self) -> list[PeerDelivery]:
        return self._repo.pending()

    def by_job_id(self, job_id: str) -> PeerDelivery | None:
        return self._repo.by_job_id(job_id)


def _record_peer_result(queue: DeliveryQueue, delivery_id: str, peer: Any) -> None:
    """Move a delivery to the state that matches what the dispatch returned."""
    mode = getattr(peer, "mode", None)
    job_id = getattr(peer, "job_id", None)
    if mode == "background":
        # The peer works on it; the terminal state arrives with the reply.
        queue.set_status(delivery_id, QUEUED, mode="background", job_id=job_id)
        return
    if mode == "sync":
        queue.set_status(delivery_id, DONE, mode="sync")
        return
    queue.set_status(
        delivery_id,
        FAILED,
        error_text=f"peer dispatch returned no result (mode={mode!r})",
    )


def install_delivery_queue(
    harness_team: Any,
    queue: DeliveryQueue,
    *,
    timeout: int | None = None,
) -> None:
    """Make every peer dispatch pass through the durable queue.

    Wraps three harness seams:

    ``call_peer``
        the sync dispatch - the row is written before the peer is called, and
        the result (answer, failure, or cancellation) ends the message.
    ``submit_peer``
        the async dispatch - the row is written before the job is queued, and
        the harness job id is stored on it.
    ``_call_agent``
        the actual peer call - a cutoff so a peer that never answers ends in
        ``failed`` instead of hanging the queue forever.
    """
    if harness_team is None or queue is None:
        return
    if getattr(harness_team, "_octop_delivery_queue_installed", False):
        return
    harness_team._octop_delivery_queue_installed = True

    original_call_peer = getattr(harness_team, "call_peer", None)
    original_submit_peer = getattr(harness_team, "submit_peer", None)

    if callable(original_call_peer):

        async def call_peer(**kwargs: Any) -> Any:
            delivery_id = _new_delivery_id()
            token = _active_delivery.set(delivery_id)
            try:
                queue.record(
                    delivery_id=delivery_id,
                    mode="sync",
                    source_agent_id=str(kwargs.get("from_agent_id") or ""),
                    target_agent_id=str(kwargs.get("to_agent_id") or ""),
                    message=str(kwargs.get("message") or ""),
                    user_id=kwargs.get("user_id") or "",
                    source_thread_id=kwargs.get("source_thread_id"),
                    session_key=kwargs.get("session_key"),
                )
                try:
                    peer = await original_call_peer(**kwargs)
                except asyncio.CancelledError:
                    queue.set_status(delivery_id, CANCELLED)
                    raise
                except Exception as exc:  # noqa: BLE001 - the message must reach a terminal state
                    queue.set_status(
                        delivery_id,
                        FAILED,
                        error_text=f"{type(exc).__name__}: {exc}",
                    )
                    raise
                _record_peer_result(queue, delivery_id, peer)
                return peer
            finally:
                _active_delivery.reset(token)

        harness_team.call_peer = call_peer

    if callable(original_submit_peer):

        def submit_peer(**kwargs: Any) -> Any:
            nested = _active_delivery.get()
            delivery_id = nested or _new_delivery_id()
            token = _active_delivery.set(delivery_id) if nested is None else None
            try:
                queue.record(
                    delivery_id=delivery_id,
                    mode="background",
                    source_agent_id=str(kwargs.get("from_agent_id") or ""),
                    target_agent_id=str(kwargs.get("to_agent_id") or ""),
                    message=str(kwargs.get("message") or ""),
                    user_id=kwargs.get("user_id") or "",
                    source_thread_id=kwargs.get("source_thread_id"),
                    session_key=(kwargs.get("metadata") or {}).get("session_key")
                    if isinstance(kwargs.get("metadata"), dict)
                    else None,
                )
                try:
                    peer = original_submit_peer(**kwargs)
                except asyncio.CancelledError:
                    queue.set_status(delivery_id, CANCELLED)
                    raise
                except Exception as exc:  # noqa: BLE001 - the message must reach a terminal state
                    queue.set_status(
                        delivery_id,
                        FAILED,
                        error_text=f"{type(exc).__name__}: {exc}",
                    )
                    raise
                queue.set_status(
                    delivery_id,
                    QUEUED,
                    mode="background",
                    job_id=getattr(peer, "job_id", None),
                )
                return peer
            finally:
                if token is not None:
                    _active_delivery.reset(token)

        harness_team.submit_peer = submit_peer

    _install_call_timeout(harness_team, timeout)


def _install_call_timeout(harness_team: Any, timeout: int | None) -> None:
    """Cut off a peer call that never returns."""
    if timeout is None or timeout <= 0:
        return
    original_call_agent = getattr(harness_team, "_call_agent", None)
    if not callable(original_call_agent):
        return

    async def call_agent(agent_id: str, request: Any) -> Any:
        return await asyncio.wait_for(original_call_agent(agent_id, request), timeout=timeout)

    harness_team._call_agent = call_agent
    inbox = getattr(harness_team, "inbox", None)
    if inbox is not None and getattr(inbox, "_call_agent", None) is not None:
        inbox._call_agent = call_agent


def install_reply_hook(teams: Any, on_reply: Callable[[Any], None]) -> None:
    """Route the end of a background job to *on_reply*.

    The harness reports the end of a background job to the **room-side**
    team manager (``registry.set_team_processor(gateway.processor.teams)``),
    not to the gateway processor - so the hook has to be installed there.
    """
    if teams is None:
        return
    original = getattr(teams, "on_reply", None)
    if original is None or getattr(teams, "_octop_delivery_reply_hook", False):
        return
    teams._octop_delivery_reply_hook = True

    async def reply(event: Any) -> None:
        try:
            await original(event)
        finally:
            on_reply(event)

    teams.on_reply = reply


def note_peer_reply(queue: DeliveryQueue, inbox_id: str, status: str, error_text: str | None) -> None:
    """Record the terminal state of an async delivery.

    The harness reports the end of a background job through
    ``ReplyEvent(status=...)``; ``done`` / ``failed`` / ``cancelled`` are the
    terminal states of the message.
    """
    if not inbox_id:
        return
    terminal = {
        "done": DONE,
        "failed": FAILED,
        "cancelled": CANCELLED,
    }.get(status)
    if terminal is None:
        return
    delivery = queue.by_job_id(inbox_id)
    if delivery is None:
        logger.warning("no peer delivery found for job %s", inbox_id)
        return
    queue.set_status(delivery.id, terminal, error_text=error_text)


def recover_pending_deliveries(
    harness_team: Any,
    queue: DeliveryQueue,
    *,
    max_attempts: int = DEFAULT_MAX_DELIVERY_ATTEMPTS,
) -> list[str]:
    """Re-deliver the messages that were accepted but never consumed.

    Called on start-up: every delivery that is still non-terminal was cut off
    by the previous process, so the peer has to look at it again. A message
    that keeps failing is parked as ``failed`` instead of looping forever.
    """
    if harness_team is None or queue is None:
        return []
    recovered: list[str] = []
    for delivery in queue.pending():
        attempts = delivery.attempts + 1
        if attempts > max_attempts:
            queue.set_status(
                delivery.id,
                FAILED,
                error_text=(
                    f"not consumed after {delivery.attempts} attempt(s); "
                    f"retry budget ({max_attempts}) exhausted"
                ),
                attempts=attempts,
            )
            logger.warning("peer delivery %s parked as failed", delivery.id)
            continue
        queue.set_status(delivery.id, RECOVERING, attempts=attempts)
        token = _active_delivery.set(delivery.id)
        try:
            peer = harness_team.submit_peer(
                from_agent_id=delivery.source_agent_id,
                to_agent_id=delivery.target_agent_id,
                message=delivery.message,
                user_id=delivery.user_id,
                source_thread_id=delivery.source_thread_id,
                metadata={"session_key": delivery.session_key} if delivery.session_key else None,
            )
        except Exception as exc:  # noqa: BLE001 - recovery must not stop the boot
            queue.set_status(
                delivery.id,
                FAILED,
                error_text=f"{type(exc).__name__}: {exc}",
                attempts=attempts,
            )
            logger.warning("peer delivery %s could not be re-delivered: %s", delivery.id, exc)
            continue
        finally:
            _active_delivery.reset(token)
        queue.set_status(
            delivery.id,
            QUEUED,
            job_id=getattr(peer, "job_id", None),
            attempts=attempts,
        )
        recovered.append(delivery.id)
        logger.info("re-delivered peer delivery %s (attempt %s)", delivery.id, attempts)
    return recovered


__all__ = [
    "DEFAULT_MAX_DELIVERY_ATTEMPTS",
    "DEFAULT_PEER_CALL_TIMEOUT_SECONDS",
    "PEER_CALL_TIMEOUT_ENV",
    "DbDeliveryQueue",
    "DeliveryQueue",
    "install_delivery_queue",
    "install_reply_hook",
    "note_peer_reply",
    "peer_call_timeout_seconds",
    "recover_pending_deliveries",
]
