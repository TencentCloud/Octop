"""Safe subprocess execution with process-tree reaping and bounded timeouts.

On Windows, wrappers such as ``Git\\cmd\\git.exe`` (and Scoop/Chocolatey shims)
spawn a grandchild executable that inherits stdout/stderr pipe handles. Calling
``subprocess.run(..., capture_output=True, timeout=...)`` kills only the outer
process and then performs an unbounded ``communicate()`` -> ``Thread.join()``,
deadlocking the caller indefinitely if the grandchild keeps a pipe open.

This module:
1. Always isolates stdin with ``DEVNULL`` and sets ``CREATE_NO_WINDOW`` on Windows
   (or ``start_new_session=True`` on POSIX).
2. Attaches Windows children to a Job Object with
   ``JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`` so grandchildren are reaped even after
   an outer shim exits early.
3. On timeout, terminates the process tree, closes pipes, and waits with a short
   bound instead of calling ``communicate()`` a second time.
"""

from __future__ import annotations

import ctypes
import os
import signal
import subprocess
import sys
from collections.abc import Mapping, Sequence
from contextlib import suppress
from typing import Any

_JOB_OBJECT_EXTENDED_LIMIT_INFO_CLASS = 9
_JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
_PROCESS_SET_QUOTA = 0x0100
_PROCESS_TERMINATE = 0x0001


class _IoCounters(ctypes.Structure):
    _fields_ = [
        ("ReadOperationCount", ctypes.c_uint64),
        ("WriteOperationCount", ctypes.c_uint64),
        ("OtherOperationCount", ctypes.c_uint64),
        ("ReadTransferCount", ctypes.c_uint64),
        ("WriteTransferCount", ctypes.c_uint64),
        ("OtherTransferCount", ctypes.c_uint64),
    ]


class _JobObjectBasicLimitInformation(ctypes.Structure):
    _fields_ = [
        ("PerProcessUserTimeLimit", ctypes.c_int64),
        ("PerJobUserTimeLimit", ctypes.c_int64),
        ("LimitFlags", ctypes.c_uint32),
        ("MinimumWorkingSetSize", ctypes.c_size_t),
        ("MaximumWorkingSetSize", ctypes.c_size_t),
        ("ActiveProcessLimit", ctypes.c_uint32),
        ("Affinity", ctypes.c_size_t),
        ("PriorityClass", ctypes.c_uint32),
        ("SchedulingClass", ctypes.c_uint32),
    ]


class _JobObjectExtendedLimitInformation(ctypes.Structure):
    _fields_ = [
        ("BasicLimitInformation", _JobObjectBasicLimitInformation),
        ("IoInfo", _IoCounters),
        ("ProcessMemoryLimit", ctypes.c_size_t),
        ("JobMemoryLimit", ctypes.c_size_t),
        ("PeakProcessMemoryUsed", ctypes.c_size_t),
        ("PeakJobMemoryUsed", ctypes.c_size_t),
    ]


def windows_no_window_flags() -> int:
    """Return ``subprocess.CREATE_NO_WINDOW`` on Windows, else ``0``."""
    if sys.platform != "win32":
        return 0
    return int(getattr(subprocess, "CREATE_NO_WINDOW", 0))


def _load_kernel32() -> Any | None:
    win_dll = getattr(ctypes, "WinDLL", None)
    if win_dll is None:
        return None
    kernel32 = win_dll("kernel32", use_last_error=True)
    kernel32.CreateJobObjectW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p]
    kernel32.CreateJobObjectW.restype = ctypes.c_void_p
    kernel32.SetInformationJobObject.argtypes = [
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_void_p,
        ctypes.c_uint32,
    ]
    kernel32.SetInformationJobObject.restype = ctypes.c_int
    kernel32.OpenProcess.argtypes = [ctypes.c_uint32, ctypes.c_int, ctypes.c_uint32]
    kernel32.OpenProcess.restype = ctypes.c_void_p
    kernel32.AssignProcessToJobObject.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    kernel32.AssignProcessToJobObject.restype = ctypes.c_int
    kernel32.TerminateJobObject.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
    kernel32.TerminateJobObject.restype = ctypes.c_int
    kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
    kernel32.CloseHandle.restype = ctypes.c_int
    return kernel32


class WindowsProcessJob:
    """Owns a Windows Job Object configured with ``KILL_ON_JOB_CLOSE``."""

    def __init__(self, kernel32: Any, handle: int) -> None:
        self._kernel32 = kernel32
        self._handle: int | None = handle

    def terminate_and_close(self) -> None:
        """Terminate all processes in the job and close the handle (idempotent)."""
        handle = self._handle
        if handle is None:
            return
        self._handle = None
        with suppress(OSError):
            self._kernel32.TerminateJobObject(ctypes.c_void_p(handle), 1)
        with suppress(OSError):
            self._kernel32.CloseHandle(ctypes.c_void_p(handle))

    def close(self) -> None:
        """Close the job handle, reaping any remaining descendants (idempotent)."""
        handle = self._handle
        if handle is None:
            return
        self._handle = None
        with suppress(OSError):
            self._kernel32.CloseHandle(ctypes.c_void_p(handle))


def attach_windows_process_job(pid: int) -> WindowsProcessJob | None:
    """Attach *pid* to a ``KILL_ON_JOB_CLOSE`` Job Object on Windows.

    Best-effort: returns ``None`` off Windows or if any Win32 call fails.
    """
    if sys.platform != "win32":
        return None
    try:
        kernel32 = _load_kernel32()
        if kernel32 is None:
            return None
        job_handle = kernel32.CreateJobObjectW(None, None)
        if not job_handle:
            return None

        info = _JobObjectExtendedLimitInformation()
        info.BasicLimitInformation.LimitFlags = _JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        ok = kernel32.SetInformationJobObject(
            ctypes.c_void_p(job_handle),
            _JOB_OBJECT_EXTENDED_LIMIT_INFO_CLASS,
            ctypes.byref(info),
            ctypes.sizeof(info),
        )
        if not ok:
            kernel32.CloseHandle(ctypes.c_void_p(job_handle))
            return None

        proc_handle = kernel32.OpenProcess(_PROCESS_SET_QUOTA | _PROCESS_TERMINATE, 0, pid)
        if not proc_handle:
            kernel32.CloseHandle(ctypes.c_void_p(job_handle))
            return None

        try:
            assigned = kernel32.AssignProcessToJobObject(
                ctypes.c_void_p(job_handle),
                ctypes.c_void_p(proc_handle),
            )
        finally:
            kernel32.CloseHandle(ctypes.c_void_p(proc_handle))

        if not assigned:
            kernel32.CloseHandle(ctypes.c_void_p(job_handle))
            return None
        return WindowsProcessJob(kernel32, int(job_handle))
    except OSError:
        return None


def kill_process_tree(pid: int, *, job: WindowsProcessJob | None = None) -> None:
    """Force-terminate *pid* and its descendants across platforms."""
    if sys.platform == "win32":
        if job is not None:
            job.terminate_and_close()
            return
        with suppress(OSError, subprocess.TimeoutExpired):
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(pid)],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=windows_no_window_flags(),
                timeout=3,
                check=False,
            )
        return

    if os.name == "posix":
        sigkill = int(getattr(signal, "SIGKILL", signal.SIGTERM))
        killpg = getattr(os, "killpg", None)
        if callable(killpg):
            with suppress(ProcessLookupError, PermissionError, OSError):
                killpg(pid, sigkill)
                return
        with suppress(ProcessLookupError, PermissionError, OSError):
            os.kill(pid, sigkill)


def run_subprocess_safe(
    args: Sequence[str],
    *,
    timeout: float,
    cwd: str | os.PathLike[str] | None = None,
    env: Mapping[str, str] | None = None,
) -> subprocess.CompletedProcess[bytes]:
    """Run a command with isolated stdio, process-tree cleanup, and bounded timeout."""
    cmd = list(args)
    kwargs: dict[str, Any] = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.PIPE,
        "stderr": subprocess.PIPE,
        "cwd": cwd,
        "env": env,
    }
    if sys.platform == "win32":
        kwargs["creationflags"] = windows_no_window_flags()
    elif os.name == "posix":
        kwargs["start_new_session"] = True

    proc = subprocess.Popen(cmd, **kwargs)
    job = attach_windows_process_job(proc.pid)
    try:
        try:
            stdout, stderr = proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            kill_process_tree(proc.pid, job=job)
            with suppress(OSError):
                proc.kill()
            if proc.stdout is not None:
                with suppress(OSError):
                    proc.stdout.close()
            if proc.stderr is not None:
                with suppress(OSError):
                    proc.stderr.close()
            with suppress(subprocess.TimeoutExpired, OSError):
                proc.wait(timeout=1.0)
            raise
    finally:
        if job is not None:
            job.close()

    return subprocess.CompletedProcess(cmd, proc.returncode or 0, stdout, stderr)


__all__ = [
    "WindowsProcessJob",
    "attach_windows_process_job",
    "kill_process_tree",
    "run_subprocess_safe",
    "windows_no_window_flags",
]
