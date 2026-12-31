"""Accept-loop races and resource exhaustion must not look like crashes."""

from __future__ import annotations

import asyncio
import errno
import logging
from types import SimpleNamespace
from typing import Any

import pytest

from octop.infra.utils.accept_errors import coalesce_accept_errors


def _attach_assertion() -> AssertionError:
    """Build the AssertionError CPython raises from ``BaseServer._attach``."""
    namespace: dict[str, Any] = {}
    exec(  # noqa: S102 - compiling a fixture traceback, no user input
        compile("def _attach():\n    assert False\n", "base_events.py", "exec"),
        namespace,
    )
    try:
        namespace["_attach"]()
    except AssertionError as exc:
        return exc
    raise AssertionError("unreachable")


def _proactor_accept_callback() -> Any:
    """Return a closure whose qualname matches the Proactor accept callback."""

    def _start_serving() -> Any:
        def loop(future: Any = None) -> Any:
            return future

        return loop

    return _start_serving()


class _FakeSocket:
    def __init__(self) -> None:
        self.closed = False

    def close(self) -> None:
        self.closed = True


@pytest.mark.asyncio
async def test_accept_burst_keeps_first_traceback_and_flushes_count(caplog):
    loop = asyncio.get_running_loop()
    previous = loop.get_exception_handler()
    context = {
        "message": "socket.accept() out of system resource",
        "exception": OSError(errno.EMFILE, "Too many open files"),
    }
    with caplog.at_level(logging.WARNING), coalesce_accept_errors(loop):
        for _ in range(2048):
            loop.call_exception_handler(context)
        assert len(caplog.records) == 1
        assert caplog.records[0].exc_info[1] is context["exception"]
    assert loop.get_exception_handler() is previous
    assert len(caplog.records) == 2
    assert "2047" in caplog.records[-1].getMessage()


@pytest.mark.asyncio
async def test_other_exceptions_reach_existing_handler():
    loop = asyncio.get_running_loop()
    previous = loop.get_exception_handler()
    seen = []

    def handler(_loop, context):
        seen.append(context)

    loop.set_exception_handler(handler)
    contexts = [
        {"message": "task failed", "exception": OSError(errno.EMFILE, "file open failed")},
        {
            "message": "socket.accept() out of system resource",
            "exception": OSError(errno.EBADF, "bad fd"),
        },
    ]
    try:
        with coalesce_accept_errors(loop):
            for context in contexts:
                loop.call_exception_handler(context)
        assert seen == contexts
        assert loop.get_exception_handler() is handler
    finally:
        loop.set_exception_handler(previous)


@pytest.mark.asyncio
async def test_window_flushes_while_the_server_keeps_running(monkeypatch, caplog):
    from octop.infra.utils import accept_errors

    monkeypatch.setattr(accept_errors, "ACCEPT_ERROR_WINDOW_SECONDS", 0)
    loop = asyncio.get_running_loop()
    context = {
        "message": "socket.accept() out of system resource",
        "exception": OSError(errno.ENFILE, "file table overflow"),
    }
    with caplog.at_level(logging.WARNING), coalesce_accept_errors(loop):
        for _ in range(3):
            loop.call_exception_handler(context)
        await asyncio.sleep(0.001)
        assert len(caplog.records) == 2
        assert "2 additional" in caplog.records[-1].getMessage()
        loop.call_exception_handler(context)
        assert len(caplog.records) == 3


@pytest.mark.asyncio
async def test_proactor_close_race_is_absorbed_and_leaked_socket_closed(caplog):
    """Server.close() racing an accept must not surface as a fatal traceback.

    CPython's Proactor accept callback raises AssertionError from
    BaseServer._attach once the listening server closed (gh-109564) and drops
    the accepted connection without closing it. The guard absorbs the report
    and releases the socket so the peer is not left waiting.
    """
    loop = asyncio.get_running_loop()
    previous = loop.get_exception_handler()
    reported: list[dict[str, Any]] = []
    loop.set_exception_handler(lambda _loop, context: reported.append(context))
    accepted = _FakeSocket()
    future: asyncio.Future[tuple[Any, tuple[str, int]]] = loop.create_future()
    future.set_result((accepted, ("127.0.0.1", 51234)))
    handle = SimpleNamespace(
        _callback=_proactor_accept_callback(),
        _args=(future,),
    )
    context = {
        "message": "Exception in callback BaseProactorEventLoop._start_serving.<locals>.loop",
        "exception": _attach_assertion(),
        "handle": handle,
    }
    try:
        with caplog.at_level(logging.DEBUG), coalesce_accept_errors(loop):
            loop.call_exception_handler(context)
        assert accepted.closed is True
        assert reported == []
        assert not [record for record in caplog.records if record.levelno >= logging.ERROR]
    finally:
        loop.set_exception_handler(previous)


@pytest.mark.asyncio
async def test_proactor_close_race_without_accepted_socket_is_still_absorbed():
    """A cancelled accept future leaves nothing to close; the report is still absorbed."""
    loop = asyncio.get_running_loop()
    previous = loop.get_exception_handler()
    reported: list[dict[str, Any]] = []
    loop.set_exception_handler(lambda _loop, context: reported.append(context))
    future: asyncio.Future[Any] = loop.create_future()
    future.cancel()
    contexts = [
        {
            "message": "Exception in callback",
            "exception": _attach_assertion(),
            "handle": SimpleNamespace(_callback=_proactor_accept_callback(), _args=(future,)),
        },
        {
            "message": "Exception in callback",
            "exception": _attach_assertion(),
            "handle": SimpleNamespace(_callback=_proactor_accept_callback(), _args=()),
        },
    ]
    try:
        with coalesce_accept_errors(loop):
            for context in contexts:
                loop.call_exception_handler(context)
        assert reported == []
    finally:
        loop.set_exception_handler(previous)


@pytest.mark.asyncio
async def test_unrelated_assertion_errors_reach_the_existing_handler():
    """Only the proactor accept race is absorbed; other assertions stay visible."""
    loop = asyncio.get_running_loop()
    previous = loop.get_exception_handler()
    reported: list[dict[str, Any]] = []
    loop.set_exception_handler(lambda _loop, context: reported.append(context))

    def _attach() -> None:
        raise AssertionError("other subsystem")

    try:
        _attach()
    except AssertionError as exc:
        other = exc
    contexts = [
        # Right traceback frame, wrong callback: not the accept loop.
        {
            "message": "Exception in callback",
            "exception": _attach_assertion(),
            "handle": SimpleNamespace(_callback=lambda: None, _args=()),
        },
        # Right callback, unrelated assertion.
        {
            "message": "Exception in callback",
            "exception": other,
            "handle": SimpleNamespace(_callback=_proactor_accept_callback(), _args=()),
        },
    ]
    try:
        with coalesce_accept_errors(loop):
            for context in contexts:
                loop.call_exception_handler(context)
        assert reported == contexts
    finally:
        loop.set_exception_handler(previous)
