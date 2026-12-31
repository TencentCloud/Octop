"""Keep asyncio's accept loop from reporting benign races and error bursts."""

from __future__ import annotations

import asyncio
import errno
import logging
from collections.abc import Iterator
from contextlib import contextmanager, suppress
from typing import Any

logger = logging.getLogger(__name__)

ACCEPT_ERROR_WINDOW_SECONDS = 10.0
_RESOURCE_ERRNOS = frozenset({errno.EMFILE, errno.ENFILE, errno.ENOBUFS, errno.ENOMEM})
# ``BaseProactorEventLoop._start_serving`` schedules this closure for every
# accepted connection; its qualname is stable across CPython versions.
_PROACTOR_ACCEPT_CALLBACK = "_start_serving.<locals>.loop"


def _asserts_in_server_attach(exc: BaseException) -> bool:
    """True when the traceback dies on ``BaseServer._attach``'s socket assert."""
    tb = exc.__traceback__
    while tb is not None:
        code = tb.tb_frame.f_code
        if code.co_name == "_attach" and code.co_filename.endswith("base_events.py"):
            return True
        tb = tb.tb_next
    return False


def _is_proactor_close_race(context: dict[str, Any]) -> bool:
    """Detect the Proactor accept-vs-``Server.close()`` race (CPython gh-109564).

    ``Server.close()`` clears ``_sockets`` while an accept already completed;
    the queued callback then builds the transport and ``_attach`` asserts.
    Only a listener that is shutting down can raise this, so it is benign for
    the process and must not be reported as a crash.
    """
    exc = context.get("exception")
    if not isinstance(exc, AssertionError) or not _asserts_in_server_attach(exc):
        return False
    callback = getattr(context.get("handle"), "_callback", None)
    qualname = getattr(callback, "__qualname__", "") or ""
    return _PROACTOR_ACCEPT_CALLBACK in qualname


def _drop_accepted_socket(handle: Any) -> bool:
    """Close the accepted socket a failed Proactor transport never wrapped.

    The accept callback aborts before the transport owns the connection, so
    nothing else closes it: the peer would otherwise wait on a connection that
    will never be served. Returns True when a socket was released.
    """
    for arg in getattr(handle, "_args", ()) or ():
        if not isinstance(arg, asyncio.Future) or not arg.done() or arg.cancelled():
            continue
        if arg.exception() is not None:
            continue
        result = arg.result()
        if not isinstance(result, tuple) or not result:
            continue
        sock = result[0]
        close = getattr(sock, "close", None)
        if callable(close):
            with suppress(OSError):
                close()
            return True
    return False


@contextmanager
def coalesce_accept_errors(loop: asyncio.AbstractEventLoop) -> Iterator[None]:
    """Keep the first traceback per errno/window and summarize duplicates.

    CPython's accept loop may report the same exhaustion once per backlog
    slot before its delayed retry. It may also report an AssertionError when
    ``Server.close()`` races an accepted connection on the Windows Proactor
    loop; that race is absorbed and its leaked socket closed. Other loop
    exceptions retain their original handler, and pending summaries are
    flushed on shutdown.
    """
    previous = loop.get_exception_handler()
    counts: dict[int, int] = {}
    timers: dict[int, asyncio.TimerHandle] = {}

    def flush(code: int) -> None:
        timers.pop(code).cancel()
        suppressed = counts.pop(code)
        if suppressed:
            logger.warning(
                "Suppressed %s additional socket.accept() resource errors (errno=%s) within %.0fs",
                suppressed,
                code,
                ACCEPT_ERROR_WINDOW_SECONDS,
            )

    def handler(event_loop: asyncio.AbstractEventLoop, context: dict[str, Any]) -> None:
        exc = context.get("exception")
        if _is_proactor_close_race(context):
            dropped = _drop_accepted_socket(context.get("handle"))
            logger.debug(
                "Dropped an accepted connection racing with server shutdown (socket_closed=%s)",
                dropped,
            )
            return
        if (
            context.get("message") == "socket.accept() out of system resource"
            and isinstance(exc, OSError)
            and exc.errno in _RESOURCE_ERRNOS
        ):
            code = exc.errno
            assert code is not None
            if code in counts:
                counts[code] += 1
                return
            counts[code] = 0
            timers[code] = loop.call_later(ACCEPT_ERROR_WINDOW_SECONDS, flush, code)
        if previous is None:
            event_loop.default_exception_handler(context)
        else:
            previous(event_loop, context)

    loop.set_exception_handler(handler)
    try:
        yield
    finally:
        if loop.get_exception_handler() is handler:
            loop.set_exception_handler(previous)
        for code in list(timers):
            flush(code)
