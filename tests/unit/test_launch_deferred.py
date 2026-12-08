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
            return None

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
