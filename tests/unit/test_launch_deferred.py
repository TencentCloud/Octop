"""Launch composition root must tolerate deferred control-plane bind."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.server import OctopServer


@pytest.mark.asyncio
async def test_deferred_start_exposes_config_for_listen(tmp_octop_home: Path, monkeypatch) -> None:
    """``octop run`` reads bind host/port from config before the DB is bound."""
    from octop.infra import server as server_module

    guarded = []
    monkeypatch.setattr(server_module, "ensure_nofile_limit", lambda: guarded.append(True))
    original_probe = server_module.ensure_mobile_capabilities_probed

    def probe(path):
        assert guarded == [True]  # Resource guard runs before runtime/config initialization.
        return original_probe(path)

    monkeypatch.setattr(server_module, "ensure_mobile_capabilities_probed", probe)
    srv = OctopServer(home=tmp_octop_home)
    await srv.start()
    try:
        assert srv.services is None
        cfg = srv.services.config if srv.services is not None else srv.config
        assert cfg is not None
        assert isinstance(cfg.port, int)
        assert cfg.bind_host
    finally:
        await srv.stop()


def test_launch_graceful_shutdown_timeout_below_launchd_exit_timeout() -> None:
    """Graceful shutdown timeout must finish before launchd's 20s ExitTimeOut."""
    from octop import launch as launch_mod

    assert 0 < launch_mod._UVICORN_GRACEFUL_SHUTDOWN_TIMEOUT < 20  # noqa: SLF001


@pytest.mark.asyncio
async def test_run_foreground_passes_graceful_shutdown_timeout(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Ensure uvicorn.Config receives timeout_graceful_shutdown on startup."""
    import types

    import uvicorn

    from octop import launch as launch_mod
    from octop.config import OctopConfig
    from octop.infra.agents.memory import slim_control as slim_mod

    captured_configs: list[dict[str, object]] = []

    class _FakeServer:
        def __init__(self) -> None:
            self.services = None
            self.config = OctopConfig()
            self.paths = types.SimpleNamespace(root=tmp_path)
            self.stopped = False
            self.draining = False

        async def start(self) -> None:
            return None

        async def stop(self) -> None:
            self.stopped = True

    class _FakeSlim:
        def __init__(self, _srv: object) -> None:
            pass

        async def start(self) -> None:
            return None

        async def close(self) -> None:
            return None

    class _FakeUvicornConfig:
        def __init__(self, *args: object, **kwargs: object) -> None:
            captured_configs.append(dict(kwargs))

    class _FakeUvicornServer:
        def __init__(self, config: object) -> None:
            self.config = config

        async def serve(self) -> None:
            assert not fake_srv.draining
            request_exit()
            assert fake_srv.draining
            assert not fake_srv.stopped

    def watch(_loop, on_eof):
        nonlocal request_exit
        request_exit = on_eof

    request_exit = None
    monkeypatch.setattr(launch_mod, "_start_stdin_shutdown_watcher", watch)

    fake_srv = _FakeServer()
    monkeypatch.setattr(launch_mod, "OctopServer", lambda: fake_srv)
    monkeypatch.setattr(launch_mod, "_schedule_linux_bubblewrap_ensure", lambda: None)
    monkeypatch.setattr(slim_mod, "MemorySlimControl", _FakeSlim)
    monkeypatch.setattr("octop.api.app.build_app", lambda _srv: object())
    monkeypatch.setattr(uvicorn, "Config", _FakeUvicornConfig)
    monkeypatch.setattr(uvicorn, "Server", _FakeUvicornServer)

    await launch_mod.run_foreground(
        host="127.0.0.1",
        port=18099,
        reload=False,
        workers=1,
        log_level="warning",
        ssl_certfile=None,
        ssl_keyfile=None,
    )

    assert fake_srv.stopped is True
    assert len(captured_configs) == 1
    assert (
        captured_configs[0].get("timeout_graceful_shutdown")
        == launch_mod._UVICORN_GRACEFUL_SHUTDOWN_TIMEOUT  # noqa: SLF001
    )


def test_build_uvicorn_server_does_not_reraise_sigterm(monkeypatch: pytest.MonkeyPatch) -> None:
    """Clean-exit server handles SIGTERM and exits capture_signals without raise_signal."""
    import signal

    import uvicorn

    from octop import launch as launch_mod

    raised: list[int] = []
    monkeypatch.setattr(signal, "raise_signal", lambda sig: raised.append(sig))
    notified: list[bool] = []
    server = launch_mod._build_uvicorn_server(  # noqa: SLF001
        uvicorn,
        uvicorn.Config(lambda scope, receive, send: None),
        on_signal=lambda: notified.append(True),
    )

    prev_handler = signal.getsignal(signal.SIGTERM)
    with server.capture_signals():
        # Invoke the installed handler in-process. os.kill(pid, SIGTERM) is
        # catchable on POSIX, but on Windows it calls TerminateProcess and
        # kills the pytest-xdist worker before the handler runs.
        handler = signal.getsignal(signal.SIGTERM)
        assert callable(handler)
        handler(signal.SIGTERM, None)

    assert server.should_exit is True
    assert notified == [True]
    assert raised == []
    assert signal.getsignal(signal.SIGTERM) == prev_handler


@pytest.mark.asyncio
async def test_stdin_shutdown_watcher_fires_only_on_eof(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Closing the stdin pipe triggers on_eof on the event loop; stop_event cancels it."""
    import asyncio
    import os
    import types

    from octop import launch as launch_mod

    monkeypatch.setenv("OCTOP_SHELL_SHUTDOWN_STDIN", "1")
    loop = asyncio.get_running_loop()

    r_fd, w_fd = os.pipe()
    r_file = os.fdopen(r_fd, "rb", buffering=0)
    monkeypatch.setattr(
        launch_mod.sys,
        "stdin",
        types.SimpleNamespace(closed=False, buffer=r_file),
    )
    fired = asyncio.Event()
    stop_event = launch_mod._start_stdin_shutdown_watcher(loop, fired.set)  # noqa: SLF001
    assert stop_event is not None
    try:
        await asyncio.sleep(0.05)
        assert fired.is_set() is False
        os.close(w_fd)
        w_fd = -1
        await asyncio.wait_for(fired.wait(), timeout=2.0)
    finally:
        stop_event.set()
        if w_fd != -1:
            os.close(w_fd)
        r_file.close()

    # When stop_event is set before EOF, closing the pipe must not fire on_eof.
    r_fd2, w_fd2 = os.pipe()
    r_file2 = os.fdopen(r_fd2, "rb", buffering=0)
    monkeypatch.setattr(
        launch_mod.sys,
        "stdin",
        types.SimpleNamespace(closed=False, buffer=r_file2),
    )
    fired2 = False

    def _on_eof2() -> None:
        nonlocal fired2
        fired2 = True

    stop_event2 = launch_mod._start_stdin_shutdown_watcher(loop, _on_eof2)  # noqa: SLF001
    assert stop_event2 is not None
    try:
        stop_event2.set()
        os.close(w_fd2)
        w_fd2 = -1
        await asyncio.sleep(0.05)
        assert fired2 is False
    finally:
        if w_fd2 != -1:
            os.close(w_fd2)
        r_file2.close()
