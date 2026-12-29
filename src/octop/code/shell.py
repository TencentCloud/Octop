"""A project shell whose running commands can be stopped.

Harness runs commands with ``subprocess.run`` on a worker thread, which
``agent.cancel`` cannot reach. This backend starts each command in its own
process group so that Esc kills it, together with anything it spawned.
When a jail is available, the command may write only inside the project,
added directories, and temp.
"""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import threading
from contextlib import suppress
from pathlib import Path
from typing import Any

from deepagents.backends.protocol import ExecuteResponse
from octop_harness.backends.local_shell import (
    HarnessLocalShellBackend,
    decode_child_output,
    format_execute_result,
)

from octop.code.sandbox import jail_kind, wrap_command

INTERRUPTED = "Error: the user interrupted this command."


class ProjectShell(HarnessLocalShellBackend):
    """``HarnessLocalShellBackend`` plus :meth:`kill_running`."""

    def __init__(self, *args: Any, sandbox: bool = True, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._running: set[subprocess.Popen[bytes]] = set()
        self._killed: set[int] = set()
        self._lock = threading.Lock()
        self.sandbox = sandbox and bool(jail_kind())
        self._writable: list[Path] = []
        root = getattr(self, "cwd", None)
        if root is not None:
            self._writable.append(Path(root))

    def set_writable(self, paths: list[Path]) -> None:
        """Directories the jailed command may write, besides temp."""
        found: list[Path] = []
        for path in paths:
            resolved = path.expanduser().resolve()
            if resolved not in found:
                found.append(resolved)
        self._writable = found

    def kill_running(self) -> None:
        with self._lock:
            for process in self._running:
                self._killed.add(process.pid)
                _kill_group(process.pid)

    def _execute_on_host(self, command: str, *, timeout: int | None) -> ExecuteResponse:
        limit = timeout if timeout is not None else self._default_timeout
        if limit <= 0:
            return ExecuteResponse(
                output=f"Error: timeout must be positive, got {limit}", exit_code=1
            )
        cwd = Path(self._host_execute_cwd())
        wrapped = (
            wrap_command(command, cwd=cwd, writable=self._writable or [cwd])
            if self.sandbox
            else None
        )
        popen: dict[str, Any] = {
            "stdin": subprocess.DEVNULL,
            "stdout": subprocess.PIPE,
            "stderr": subprocess.PIPE,
            "env": self._env,
            "cwd": str(cwd),
        }
        if sys.platform == "win32":
            popen["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
        else:
            popen["start_new_session"] = True
        try:
            if wrapped is None:
                process = subprocess.Popen(command, shell=True, **popen)
            else:
                process = subprocess.Popen(wrapped, shell=False, **popen)
        except OSError as exc:
            return ExecuteResponse(output=f"Error executing command: {exc}", exit_code=1)
        with self._lock:
            self._running.add(process)
        timed_out = False
        try:
            try:
                stdout, stderr = process.communicate(timeout=limit)
            except subprocess.TimeoutExpired:
                timed_out = True
                _kill_group(process.pid)
                stdout, stderr = process.communicate()
        finally:
            with self._lock:
                self._running.discard(process)
                interrupted = process.pid in self._killed
                self._killed.discard(process.pid)
        if interrupted:
            return ExecuteResponse(output=INTERRUPTED, exit_code=130)
        if timed_out:
            return ExecuteResponse(
                output=f"Error: Command timed out after {limit} seconds.", exit_code=124
            )
        done = subprocess.CompletedProcess(
            command, process.returncode, decode_child_output(stdout), decode_child_output(stderr)
        )
        return format_execute_result(done, max_output_bytes=self._max_output_bytes)


def _kill_group(pid: int) -> None:
    if sys.platform == "win32":
        with suppress(OSError):
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(pid)],
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        return
    with suppress(ProcessLookupError, PermissionError):
        os.killpg(pid, signal.SIGKILL)
