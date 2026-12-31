"""TailscaleDaemon: CLI plumbing and ``tailscale up`` output parsing."""

from __future__ import annotations

import os
import subprocess
from pathlib import Path
from typing import Any

import pytest

from octop.infra.errors import ErrorCode, OctopError
from octop.infra.tailscale import daemon as daemon_module
from octop.infra.tailscale.daemon import TailscaleDaemon
from octop.infra.tailscale.paths import TailscalePaths
from octop.infra.utils.paths import PathLayout

posix_only = pytest.mark.skipif(os.name != "posix", reason="spawns a /bin/sh stand-in binary")

AUTH_URL = "https://login.tailscale.example/a/abc123"


class FakeStdout:
    def __init__(self, lines: list[str]) -> None:
        self._lines = list(lines)
        self.closed = False

    def readline(self) -> str:
        return self._lines.pop(0) if self._lines else ""

    def close(self) -> None:
        self.closed = True


class FakeProcess:
    """A child process that prints ``lines`` and then keeps running or has exited."""

    def __init__(self, lines: list[str] | None = None, *, exit_code: int | None = None) -> None:
        self.stdout = FakeStdout(lines or [])
        self._exit_code = exit_code
        self.terminated = False

    def poll(self) -> int | None:
        return self._exit_code

    def terminate(self) -> None:
        self.terminated = True
        self._exit_code = -15

    def kill(self) -> None:
        self._exit_code = -9

    def wait(self, timeout: float | None = None) -> int | None:
        del timeout
        return self._exit_code


@pytest.fixture
def paths(tmp_path: Path) -> TailscalePaths:
    layout = TailscalePaths.from_layout(PathLayout(tmp_path))
    layout.ensure()
    # Only the CLI's presence is checked; nothing in these tests executes it.
    layout.tailscale.write_text("", encoding="utf-8")
    return layout


@pytest.fixture
def daemon(paths: TailscalePaths) -> TailscaleDaemon:
    instance = TailscaleDaemon(paths, hostname="lab-node")
    # Mark tailscaled as running without spawning it.
    instance._proc = FakeProcess()  # type: ignore[assignment]
    return instance


def _spawn_up(monkeypatch: pytest.MonkeyPatch, process: FakeProcess) -> list[list[str]]:
    """Make ``tailscale up`` return ``process``; collect the argv it was started with."""
    commands: list[list[str]] = []

    def fake_popen(cmd: list[str], **_kwargs: Any) -> FakeProcess:
        commands.append(list(cmd))
        return process

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    return commands


async def test_start_login_reads_the_login_url_from_pretty_printed_json(
    daemon: TailscaleDaemon, paths: TailscalePaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    up = FakeProcess(
        [
            "{\n",
            f'  "AuthURL": "{AUTH_URL}",\n',
            '  "BackendState": "NeedsLogin"\n',
            "}\n",
        ]
    )
    commands = _spawn_up(monkeypatch, up)

    progress = await daemon.start_login()

    assert progress.auth_url == AUTH_URL
    assert progress.backend_state == "NeedsLogin"
    assert progress.done is False
    assert progress.error is None
    # ``up`` must stay alive, or the browser sign-in is cancelled.
    assert daemon.login_pending is True
    assert up.terminated is False
    assert commands == [
        [
            str(paths.tailscale),
            f"--socket={paths.socket_path}",
            "up",
            "--json",
            "--timeout=15m",
            "--hostname=lab-node",
        ]
    ]


async def test_start_login_skips_state_objects_printed_before_the_url(
    daemon: TailscaleDaemon, monkeypatch: pytest.MonkeyPatch
) -> None:
    up = FakeProcess(
        [
            '{"BackendState": "NoState"}\n',
            f'{{"AuthURL": "{AUTH_URL}", "BackendState": "NeedsLogin"}}\n',
        ]
    )
    _spawn_up(monkeypatch, up)

    progress = await daemon.start_login()

    assert progress.auth_url == AUTH_URL
    assert daemon.login_pending is True


async def test_start_login_finishes_at_once_when_the_node_is_already_running(
    daemon: TailscaleDaemon, monkeypatch: pytest.MonkeyPatch
) -> None:
    up = FakeProcess(['{"BackendState": "Running"}\n'])
    _spawn_up(monkeypatch, up)

    progress = await daemon.start_login()

    assert progress.done is True
    assert progress.auth_url is None
    assert daemon.login_pending is False
    assert up.terminated is True


async def test_start_login_reports_an_error_object_and_stops_the_child(
    daemon: TailscaleDaemon, monkeypatch: pytest.MonkeyPatch
) -> None:
    up = FakeProcess(['{"Error": "invalid key: API key does not exist"}\n'])
    _spawn_up(monkeypatch, up)

    progress = await daemon.start_login()

    assert progress.error == "invalid key: API key does not exist"
    assert progress.auth_url is None
    assert daemon.login_pending is False
    assert up.terminated is True


async def test_start_login_fails_when_the_child_exits_without_a_url(
    daemon: TailscaleDaemon, monkeypatch: pytest.MonkeyPatch
) -> None:
    _spawn_up(monkeypatch, FakeProcess(exit_code=1))

    with pytest.raises(OctopError) as raised:
        await daemon.start_login()

    assert raised.value.code is ErrorCode.TAILSCALE_DAEMON_FAILED
    assert daemon.login_pending is False


async def test_start_login_times_out_when_the_child_stays_silent(
    daemon: TailscaleDaemon, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An unreachable control plane prints nothing; the wait must still end."""
    monkeypatch.setattr(daemon_module, "_AUTH_URL_TIMEOUT_SECONDS", 0.2)
    up = FakeProcess()
    _spawn_up(monkeypatch, up)

    with pytest.raises(OctopError) as raised:
        await daemon.start_login()

    assert raised.value.code is ErrorCode.TAILSCALE_AUTH_TIMEOUT
    assert up.terminated is True
    assert daemon.login_pending is False


async def test_start_login_needs_a_running_daemon(paths: TailscalePaths) -> None:
    stopped = TailscaleDaemon(paths)

    with pytest.raises(OctopError) as raised:
        await stopped.start_login()

    assert raised.value.code is ErrorCode.TAILSCALE_DAEMON_FAILED


def test_start_without_downloaded_binaries_says_so(tmp_path: Path) -> None:
    empty = TailscalePaths.from_layout(PathLayout(tmp_path))

    with pytest.raises(OctopError) as raised:
        TailscaleDaemon(empty).start()

    assert raised.value.code is ErrorCode.TAILSCALE_NOT_INSTALLED


def test_status_of_a_stopped_daemon_runs_no_command(paths: TailscalePaths) -> None:
    stopped = TailscaleDaemon(paths)

    assert stopped.status_json() == {"BackendState": "Stopped"}


def _cli_result(returncode: int, stdout: str = "", stderr: str = "") -> Any:
    return subprocess.CompletedProcess(args=[], returncode=returncode, stdout=stdout, stderr=stderr)


def test_status_parses_cli_json(daemon: TailscaleDaemon, monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[tuple[str, ...]] = []

    def run_cli(*args: str, timeout: float = 30.0) -> Any:
        del timeout
        seen.append(args)
        return _cli_result(0, '{"BackendState": "Running", "Version": "1.80.0"}')

    monkeypatch.setattr(daemon, "run_cli", run_cli)

    assert daemon.status_json() == {"BackendState": "Running", "Version": "1.80.0"}
    assert seen == [("status", "--json")]


def test_status_reports_a_failing_cli_instead_of_raising(
    daemon: TailscaleDaemon, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(daemon, "run_cli", lambda *_a, **_k: _cli_result(1, stderr="no socket\n"))

    assert daemon.status_json() == {"BackendState": "Unknown", "Error": "no socket"}


def test_status_reports_unreadable_cli_output(
    daemon: TailscaleDaemon, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(daemon, "run_cli", lambda *_a, **_k: _cli_result(0, "not json"))

    assert daemon.status_json() == {"BackendState": "Unknown", "Error": "invalid status JSON"}


def test_status_turns_a_cli_timeout_into_a_daemon_error(
    daemon: TailscaleDaemon, monkeypatch: pytest.MonkeyPatch
) -> None:
    def hang(*_args: str, **_kwargs: Any) -> Any:
        raise subprocess.TimeoutExpired(cmd="tailscale status", timeout=10.0)

    monkeypatch.setattr(daemon, "run_cli", hang)

    with pytest.raises(OctopError) as raised:
        daemon.status_json()

    assert raised.value.code is ErrorCode.TAILSCALE_DAEMON_FAILED


def test_stable_hostname_is_applied_to_a_running_node(
    daemon: TailscaleDaemon, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[tuple[str, ...]] = []

    def run_cli(*args: str, timeout: float = 30.0) -> Any:
        del timeout
        seen.append(args)
        return _cli_result(0)

    monkeypatch.setattr(daemon, "run_cli", run_cli)

    daemon.apply_stable_hostname()

    assert seen == [("set", "--hostname=lab-node")]


def test_stable_hostname_is_skipped_while_stopped(
    paths: TailscalePaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    stopped = TailscaleDaemon(paths, hostname="lab-node")
    seen: list[tuple[str, ...]] = []
    monkeypatch.setattr(stopped, "run_cli", lambda *args, **_k: seen.append(args))

    stopped.apply_stable_hostname()

    assert seen == []


async def test_wait_until_running_renames_the_node_and_writes_ssh_config(
    daemon: TailscaleDaemon, paths: TailscalePaths, monkeypatch: pytest.MonkeyPatch
) -> None:
    renamed: list[bool] = []
    monkeypatch.setattr(daemon, "status_json", lambda: {"BackendState": "Running"})
    monkeypatch.setattr(daemon, "apply_stable_hostname", lambda: renamed.append(True))

    status = await daemon.wait_until_running(timeout=5.0)

    assert status == {"BackendState": "Running"}
    assert renamed == [True]
    assert "ProxyCommand" in paths.ssh_config.read_text(encoding="utf-8")


async def test_wait_until_running_stops_when_the_daemon_went_away(
    daemon: TailscaleDaemon, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(daemon, "status_json", lambda: {"BackendState": "Stopped"})

    with pytest.raises(OctopError) as raised:
        await daemon.wait_until_running(timeout=5.0)

    assert raised.value.code is ErrorCode.TAILSCALE_DAEMON_FAILED


def test_stop_ends_a_pending_login_and_the_daemon(daemon: TailscaleDaemon) -> None:
    tailscaled = daemon._proc
    up = FakeProcess()
    daemon._up_proc = up  # type: ignore[assignment]

    daemon.stop()

    assert up.terminated is True
    assert tailscaled.terminated is True  # type: ignore[union-attr]
    assert daemon.running is False
    assert daemon.login_pending is False


@posix_only
def test_start_runs_the_binary_and_stop_reaps_it(tmp_path: Path) -> None:
    layout = TailscalePaths.from_layout(PathLayout(tmp_path))
    layout.ensure()
    layout.tailscaled.write_text("#!/bin/sh\nexec sleep 30\n", encoding="utf-8")
    layout.tailscaled.chmod(0o755)
    instance = TailscaleDaemon(layout)

    instance.start()
    child = instance._proc
    try:
        assert instance.running is True
        assert child is not None
        # The OpenSSH fragment experts rely on is written as soon as the daemon is up.
        assert "ProxyCommand" in layout.ssh_config.read_text(encoding="utf-8")
    finally:
        instance.stop()

    assert instance.running is False
    assert child.poll() is not None
    assert not layout.socket_path.exists()
