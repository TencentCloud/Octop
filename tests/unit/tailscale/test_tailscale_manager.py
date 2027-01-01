"""TailscaleManager orchestration against a fake daemon (no binaries, no network)."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from octop_harness.plugins import PluginRegistry

from octop.infra.agents.plugins.manager import PluginManager
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.tailscale import manager as manager_module
from octop.infra.tailscale.daemon import UpProgress
from octop.infra.tailscale.lease import (
    claim_tailscale_lease,
    is_desired,
    lease_snapshot,
    set_desired,
)
from octop.infra.tailscale.manager import TailscaleManager
from octop.infra.utils.paths import PathLayout

AUTH_URL = "https://login.tailscale.example/a/abc123"


class FakeDaemon:
    """Stands in for TailscaleDaemon: same surface, no subprocesses."""

    def __init__(self, *, state: str = "NeedsLogin") -> None:
        self.state = state
        self.running = False
        self.login_pending = False
        self.login_error: str | None = None
        self.login_hang: asyncio.Event | None = None
        self.login_finished = asyncio.Event()
        self.calls: list[str] = []

    def start(self) -> None:
        self.calls.append("start")
        self.running = True

    def stop(self) -> None:
        self.calls.append("stop")
        self.running = False
        self.login_pending = False

    def stop_login(self) -> None:
        self.calls.append("stop_login")
        self.login_pending = False

    def logout(self) -> None:
        self.calls.append("logout")

    def apply_stable_hostname(self) -> None:
        self.calls.append("apply_stable_hostname")

    def status_json(self) -> dict[str, Any]:
        if not self.running:
            return {"BackendState": "Stopped"}
        return {"BackendState": self.state}

    async def start_login(self) -> UpProgress:
        self.calls.append("start_login")
        if self.login_error is not None:
            return UpProgress(error=self.login_error)
        if self.state == "Running":
            return UpProgress(backend_state="Running", done=True)
        if self.login_hang is not None:
            self.login_pending = True
            await self.login_hang.wait()
        self.login_pending = True
        return UpProgress(auth_url=AUTH_URL, backend_state="NeedsLogin")

    async def wait_until_running(self, *, timeout: float = 300.0) -> dict[str, Any]:
        del timeout
        await self.login_finished.wait()
        self.state = "Running"
        return self.status_json()

    def finish_login(self) -> None:
        """The admin completed the browser sign-in."""
        self.login_finished.set()


class FakePluginManager:
    def __init__(self, *, enabled: bool = True) -> None:
        self.enabled = enabled

    def global_enabled_map(self) -> dict[str, bool]:
        return {"tailscale": self.enabled}


@pytest.fixture
def settings(tmp_path: Path) -> SettingsRepo:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    return SettingsRepo(pool)


@pytest.fixture(autouse=True)
def _linux_host(monkeypatch: pytest.MonkeyPatch) -> None:
    """Pretend to be a supported host with binaries in place, on every CI platform."""
    monkeypatch.setattr(manager_module, "platform_supported", lambda: True)
    monkeypatch.setattr(manager_module, "unsupported_reason", lambda: None)
    monkeypatch.setattr(manager_module, "binaries_ready", lambda _paths: True)
    monkeypatch.setattr(manager_module, "ensure_binaries", lambda _paths: {"downloaded": False})


@pytest.fixture
async def manager(tmp_path: Path, settings: SettingsRepo) -> AsyncIterator[TailscaleManager]:
    mgr = TailscaleManager(
        paths=PathLayout(tmp_path),
        settings_repo=settings,
        plugin_manager=FakePluginManager(),
    )
    mgr._daemon = FakeDaemon()  # type: ignore[assignment]
    yield mgr
    # Cancels the lease-renew loop and any pending login watcher.
    await mgr.shutdown()


def _daemon(mgr: TailscaleManager) -> FakeDaemon:
    return mgr._daemon  # type: ignore[return-value]


def test_plugin_enabled_follows_the_real_plugin_switch(tmp_path: Path) -> None:
    """The built-in plugin seeds disabled; only an explicit enable turns the manager on."""
    plugins = PluginManager(plugins_dir=tmp_path / "plugins", config_path=tmp_path / "config.json")
    assert plugins.seed_bundled() == ["tailscale"]
    mgr = TailscaleManager(paths=PathLayout(tmp_path), plugin_manager=plugins)
    try:
        assert mgr.plugin_enabled is False

        plugins.set_enabled("tailscale", True)
        assert mgr.plugin_enabled is True
        assert plugins.plugin_skill_names("tailscale") == {"tailscale-reachability"}
        assert [(app.plugin_id, app.app_id) for app in plugins.list_enabled_apps()] == [
            ("tailscale", "admin")
        ]

        plugins.set_enabled("tailscale", False)
        assert mgr.plugin_enabled is False
        assert plugins.list_enabled_apps() == []
    finally:
        PluginRegistry.reset()


def test_manager_without_a_plugin_manager_is_disabled(tmp_path: Path) -> None:
    assert TailscaleManager(paths=PathLayout(tmp_path)).plugin_enabled is False


async def test_status_of_a_node_that_was_never_connected(manager: TailscaleManager) -> None:
    status = await manager.status()

    assert status["supported"] is True
    assert status["plugin_enabled"] is True
    assert status["daemon_running"] is False
    assert status["desired"] is False
    assert status["backend_state"] == "Stopped"
    assert status["online"] is False
    assert status["auth_url"] is None
    assert status["lease"] == {"held": False}


async def test_connect_refuses_an_unsupported_platform(
    manager: TailscaleManager, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(manager_module, "platform_supported", lambda: False)
    monkeypatch.setattr(manager_module, "unsupported_reason", lambda: "linux only")

    with pytest.raises(OctopError) as raised:
        await manager.connect()

    assert raised.value.code is ErrorCode.TAILSCALE_UNSUPPORTED
    assert _daemon(manager).calls == []


async def test_connect_requires_the_plugin_to_be_enabled(
    tmp_path: Path, settings: SettingsRepo
) -> None:
    mgr = TailscaleManager(
        paths=PathLayout(tmp_path),
        settings_repo=settings,
        plugin_manager=FakePluginManager(enabled=False),
    )
    mgr._daemon = FakeDaemon()  # type: ignore[assignment]

    with pytest.raises(OctopError) as raised:
        await mgr.connect()

    assert raised.value.code is ErrorCode.TAILSCALE_PLUGIN_DISABLED
    assert _daemon(mgr).calls == []
    assert lease_snapshot(settings) == {"held": False}


async def test_connect_requires_a_bound_database(tmp_path: Path) -> None:
    mgr = TailscaleManager(
        paths=PathLayout(tmp_path),
        settings_repo=None,
        plugin_manager=FakePluginManager(),
    )
    mgr._daemon = FakeDaemon()  # type: ignore[assignment]

    with pytest.raises(OctopError) as raised:
        await mgr.connect()

    assert raised.value.code is ErrorCode.TAILSCALE_DAEMON_FAILED
    assert _daemon(mgr).calls == []


async def test_connect_yields_to_the_replica_that_holds_the_lease(
    manager: TailscaleManager, settings: SettingsRepo
) -> None:
    assert claim_tailscale_lease(settings, owner="other-replica:1") is not None

    with pytest.raises(OctopError) as raised:
        await manager.connect()

    assert raised.value.code is ErrorCode.TAILSCALE_NOT_OWNER
    assert _daemon(manager).calls == []
    assert lease_snapshot(settings)["owner"] == "other-replica:1"


async def test_connect_returns_the_login_url_and_holds_the_lease(
    manager: TailscaleManager, settings: SettingsRepo
) -> None:
    status = await manager.connect()

    assert status["auth_url"] == AUTH_URL
    assert status["backend_state"] == "NeedsLogin"
    assert status["online"] is False
    assert status["daemon_running"] is True
    assert status["desired"] is True
    assert status["lease"]["held"] is True
    assert is_desired(settings) is True


async def test_second_connect_reuses_the_pending_login(manager: TailscaleManager) -> None:
    """Another ``tailscale up`` would invalidate the URL the admin is already using."""
    first = await manager.connect()
    second = await manager.connect()

    assert second["auth_url"] == first["auth_url"] == AUTH_URL
    assert _daemon(manager).calls.count("start_login") == 1


async def test_login_url_clears_once_the_browser_sign_in_completes(
    manager: TailscaleManager,
) -> None:
    await manager.connect()
    watcher = manager._watch_task
    assert watcher is not None

    _daemon(manager).finish_login()
    await asyncio.wait_for(watcher, timeout=5)

    status = await manager.status()
    assert status["auth_url"] is None
    assert status["online"] is True
    assert _daemon(manager).login_pending is False


async def test_login_watch_clears_auth_url_and_stops_login_on_timeout(
    manager: TailscaleManager,
) -> None:
    await manager.connect()
    assert (await manager.status())["auth_url"] == AUTH_URL

    async def fail_wait(*, timeout: float = 300.0) -> dict[str, Any]:
        del timeout
        raise OctopError(ErrorCode.TAILSCALE_AUTH_TIMEOUT, "timed out")

    # The first watch is already blocked on login_finished; replace and restart.
    manager._cancel_login_watch()
    _daemon(manager).wait_until_running = fail_wait  # type: ignore[method-assign]
    manager._start_login_watch()
    watcher = manager._watch_task
    assert watcher is not None
    await asyncio.wait_for(watcher, timeout=5)

    assert manager._auth_url is None
    assert "stop_login" in _daemon(manager).calls


async def test_connect_to_an_already_joined_node_needs_no_login(
    manager: TailscaleManager,
) -> None:
    _daemon(manager).state = "Running"

    status = await manager.connect()

    assert status["auth_url"] is None
    assert status["online"] is True
    assert "start_login" not in _daemon(manager).calls
    assert "apply_stable_hostname" in _daemon(manager).calls


async def test_connect_releases_the_lease_when_binaries_cannot_be_fetched(
    manager: TailscaleManager,
    settings: SettingsRepo,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail(_paths: object) -> dict[str, Any]:
        raise OctopError(ErrorCode.TAILSCALE_DOWNLOAD_FAILED, "network error")

    monkeypatch.setattr(manager_module, "ensure_binaries", fail)

    with pytest.raises(OctopError) as raised:
        await manager.connect()

    assert raised.value.code is ErrorCode.TAILSCALE_DOWNLOAD_FAILED
    assert "start" not in _daemon(manager).calls
    assert lease_snapshot(settings) == {"held": False}
    assert is_desired(settings) is False


async def test_connect_surfaces_a_login_error(manager: TailscaleManager) -> None:
    _daemon(manager).login_error = "control plane refused the node"

    with pytest.raises(OctopError) as raised:
        await manager.connect()

    assert raised.value.code is ErrorCode.TAILSCALE_DAEMON_FAILED
    assert "control plane refused the node" in raised.value.message


async def test_disconnect_leaves_the_tailnet_and_releases_the_lease(
    manager: TailscaleManager, settings: SettingsRepo
) -> None:
    await manager.connect()

    status = await manager.disconnect()

    daemon = _daemon(manager)
    assert daemon.calls.index("logout") < daemon.calls.index("stop")
    assert status["daemon_running"] is False
    assert status["backend_state"] == "Stopped"
    assert status["auth_url"] is None
    assert status["desired"] is False
    assert status["lease"] == {"held": False}
    assert is_desired(settings) is False
    # The pending-login watcher must not outlive the session it watched.
    assert manager._watch_task is None


async def test_disabling_the_plugin_stops_the_node_but_remembers_intent(
    manager: TailscaleManager, settings: SettingsRepo
) -> None:
    _daemon(manager).state = "Running"
    await manager.connect()

    await manager.on_plugin_enabled_changed(False)

    assert _daemon(manager).running is False
    assert lease_snapshot(settings) == {"held": False}
    # Disable pauses the node; only Disconnect forgets it.
    assert is_desired(settings) is True
    assert "logout" not in _daemon(manager).calls


async def test_shutdown_cancels_a_resume_blocked_in_start_login(
    manager: TailscaleManager, settings: SettingsRepo
) -> None:
    """shutdown must not wait on ``_lock`` before it can cancel resume."""
    set_desired(settings, True)
    hang = asyncio.Event()
    _daemon(manager).login_hang = hang

    manager.schedule_resume()
    # Let resume take the lock and block inside start_login.
    for _ in range(50):
        if "start_login" in _daemon(manager).calls:
            break
        await asyncio.sleep(0.02)
    assert "start_login" in _daemon(manager).calls

    await asyncio.wait_for(manager.shutdown(), timeout=2)

    assert manager._resume_task is None
    assert _daemon(manager).running is False
    assert lease_snapshot(settings) == {"held": False}


async def test_enabling_the_plugin_schedules_resume_when_desired(
    manager: TailscaleManager, settings: SettingsRepo
) -> None:
    set_desired(settings, True)
    _daemon(manager).state = "Running"

    await manager.on_plugin_enabled_changed(True)
    task = manager._resume_task
    assert task is not None
    await asyncio.wait_for(task, timeout=5)

    assert "start" in _daemon(manager).calls
    assert (await manager.status())["online"] is True


async def test_enabling_the_plugin_without_desired_starts_nothing(
    manager: TailscaleManager,
) -> None:
    await manager.on_plugin_enabled_changed(True)
    task = manager._resume_task
    assert task is not None
    await asyncio.wait_for(task, timeout=5)

    assert _daemon(manager).calls == []


async def test_resume_starts_a_node_that_was_connected_before_restart(
    manager: TailscaleManager, settings: SettingsRepo
) -> None:
    set_desired(settings, True)
    _daemon(manager).state = "Running"

    await manager.resume_if_needed()

    status = await manager.status()
    assert status["online"] is True
    assert status["auth_url"] is None
    assert status["lease"]["held"] is True
    assert "start_login" not in _daemon(manager).calls


async def test_resume_reissues_a_login_url_when_the_node_was_logged_out(
    manager: TailscaleManager, settings: SettingsRepo
) -> None:
    set_desired(settings, True)

    await manager.resume_if_needed()

    status = await manager.status()
    assert status["auth_url"] == AUTH_URL
    assert status["online"] is False


async def test_resume_does_nothing_unless_connect_was_requested(
    manager: TailscaleManager,
) -> None:
    await manager.resume_if_needed()

    assert _daemon(manager).calls == []


async def test_resume_does_nothing_while_the_plugin_is_disabled(
    tmp_path: Path, settings: SettingsRepo
) -> None:
    set_desired(settings, True)
    mgr = TailscaleManager(
        paths=PathLayout(tmp_path),
        settings_repo=settings,
        plugin_manager=FakePluginManager(enabled=False),
    )
    mgr._daemon = FakeDaemon()  # type: ignore[assignment]

    await mgr.resume_if_needed()

    assert _daemon(mgr).calls == []
    assert lease_snapshot(settings) == {"held": False}


async def test_resume_skips_when_binaries_are_missing(
    manager: TailscaleManager,
    settings: SettingsRepo,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    set_desired(settings, True)
    monkeypatch.setattr(manager_module, "binaries_ready", lambda _paths: False)

    await manager.resume_if_needed()

    assert _daemon(manager).calls == []
    assert lease_snapshot(settings) == {"held": False}
