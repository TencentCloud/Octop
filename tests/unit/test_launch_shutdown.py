"""Exercise shutdown through the same uvicorn callback used in production."""

from __future__ import annotations

import signal
from typing import Any
from unittest.mock import MagicMock

import pytest
import uvicorn

from octop.launch import _build_uvicorn_server, _shutdown_callback


@pytest.mark.parametrize(
    "sig",
    [signal.SIGTERM, signal.SIGINT, *([signal.SIGBREAK] if hasattr(signal, "SIGBREAK") else [])],
)
def test_first_signal_drains_and_second_forces_exit(sig: int) -> None:
    srv = MagicMock()
    servers: list[Any] = []
    request_exit = _shutdown_callback(servers, srv)
    for _ in range(2):
        config = uvicorn.Config(app=MagicMock())
        servers.append(_build_uvicorn_server(uvicorn, config, on_signal=request_exit))

    before = signal.getsignal(sig)
    with servers[0].capture_signals(), servers[1].capture_signals():
        handler = signal.getsignal(sig)
        assert callable(handler)
        handler(sig, None)
        assert all(server.should_exit and not server.force_exit for server in servers)
        srv.begin_shutdown.assert_called_once_with()

        handler(sig, None)
        assert all(server.force_exit for server in servers)
        srv.begin_shutdown.assert_called_once_with()

    assert signal.getsignal(sig) is before


def test_begin_shutdown_failure_does_not_block_exit() -> None:
    srv = MagicMock()
    srv.begin_shutdown.side_effect = RuntimeError("boom")
    server = MagicMock(should_exit=False)
    request_exit = _shutdown_callback([server], srv)
    request_exit()
    assert server.should_exit is True
