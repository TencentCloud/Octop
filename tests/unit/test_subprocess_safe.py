"""Tests for safe subprocess execution with process-tree cleanup."""

from __future__ import annotations

import os
import stat
import subprocess
import sys
import time
from contextlib import suppress
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from octop.infra.utils import subprocess_safe

posix_only = pytest.mark.skipif(os.name != "posix", reason="needs shell scripts")


def _pid_exited(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    # A zombie was killed but PID 1 has not reaped it yet (container inits that
    # never wait()); it is exited for our purposes. /proc is Linux-only; other
    # platforms fall back to the kill(pid, 0) check above, where init reaps
    # orphans promptly.
    try:
        stat_text = Path(f"/proc/{pid}/stat").read_text(encoding="utf-8")
    except OSError:
        return False
    state = stat_text.rsplit(")", 1)[-1].split()
    return bool(state) and state[0] == "Z"


def _wait_for_exit(pid: int, timeout: float = 0.5) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if _pid_exited(pid):
            return True
        time.sleep(0.02)
    return False


def test_run_subprocess_safe_captures_output_and_isolates_stdin() -> None:
    result = subprocess_safe.run_subprocess_safe(
        [
            sys.executable,
            "-c",
            "import sys; data = sys.stdin.read(); sys.stdout.write(f'in={data!r}'); sys.stderr.write('err')",
        ],
        timeout=5.0,
    )
    assert result.returncode == 0
    assert result.stdout == b"in=''"
    assert result.stderr == b"err"


@posix_only
def test_run_subprocess_safe_reaps_grandchild_holding_pipe(tmp_path: Path) -> None:
    pidfile = tmp_path / "grandchild.pid"
    script = tmp_path / "spawn_orphan.sh"
    script.write_text(
        f'#!/bin/sh\nsleep 30 &\necho $! > "{pidfile}"\nexit 0\n',
        encoding="utf-8",
    )
    script.chmod(script.stat().st_mode | stat.S_IXUSR)

    started = time.monotonic()
    with pytest.raises(subprocess.TimeoutExpired):
        subprocess_safe.run_subprocess_safe([str(script)], timeout=0.4)
    elapsed = time.monotonic() - started
    assert elapsed < 3.0

    grandchild_pid = int(pidfile.read_text(encoding="utf-8").strip())
    try:
        assert _wait_for_exit(grandchild_pid, timeout=1.0), (
            f"grandchild {grandchild_pid} still alive after timeout"
        )
    finally:
        with suppress(ProcessLookupError):
            os.kill(grandchild_pid, 9)


def test_run_subprocess_safe_win32_uses_no_window_and_job(monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict[str, Any] = {}
    events: list[str] = []

    class FakeJob:
        def terminate_and_close(self) -> None:
            events.append("job.terminate_and_close")

        def close(self) -> None:
            events.append("job.close")

    class FakePipe:
        def close(self) -> None:
            events.append("pipe.close")

    class FakePopen:
        def __init__(self, args: list[str], **kwargs: Any) -> None:
            captured["args"] = args
            captured["kwargs"] = kwargs
            self.pid = 4242
            self.returncode = None
            self.stdout = FakePipe()
            self.stderr = FakePipe()

        def communicate(self, timeout: float | None = None) -> tuple[bytes, bytes]:
            events.append(f"communicate:{timeout}")
            raise subprocess.TimeoutExpired(captured["args"], timeout or 0)

        def kill(self) -> None:
            events.append("proc.kill")

        def wait(self, timeout: float | None = None) -> int:
            events.append(f"wait:{timeout}")
            return 1

    fake_flag = 0x08000000
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(subprocess, "CREATE_NO_WINDOW", fake_flag, raising=False)
    monkeypatch.setattr(subprocess, "Popen", FakePopen)
    monkeypatch.setattr(
        subprocess_safe,
        "attach_windows_process_job",
        lambda pid: events.append(f"attach:{pid}") or FakeJob(),
    )
    monkeypatch.setattr(
        subprocess_safe,
        "kill_process_tree",
        lambda pid, *, job=None: (
            events.append(f"kill_tree:{pid}") or (job.terminate_and_close() if job else None)
        ),
    )

    with pytest.raises(subprocess.TimeoutExpired):
        subprocess_safe.run_subprocess_safe(["git", "--version"], timeout=5.0)

    assert captured["kwargs"]["stdin"] is subprocess.DEVNULL
    assert captured["kwargs"]["creationflags"] == fake_flag
    assert "start_new_session" not in captured["kwargs"]
    assert events == [
        "attach:4242",
        "communicate:5.0",
        "kill_tree:4242",
        "job.terminate_and_close",
        "proc.kill",
        "pipe.close",
        "pipe.close",
        "wait:1.0",
        "job.close",
    ]


def test_kill_process_tree_win32_fallback_uses_taskkill(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[list[str], dict[str, Any]]] = []
    fake_flag = 0x08000000

    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(subprocess, "CREATE_NO_WINDOW", fake_flag, raising=False)
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda args, **kwargs: calls.append((list(args), kwargs)) or SimpleNamespace(returncode=0),
    )

    subprocess_safe.kill_process_tree(9999)
    assert len(calls) == 1
    cmd, kwargs = calls[0]
    assert cmd == ["taskkill", "/F", "/T", "/PID", "9999"]
    assert kwargs["stdin"] is subprocess.DEVNULL
    assert kwargs["stdout"] is subprocess.DEVNULL
    assert kwargs["stderr"] is subprocess.DEVNULL
    assert kwargs["creationflags"] == fake_flag
    assert kwargs["timeout"] == 3
