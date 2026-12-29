"""Confine coding-shell writes to the project, added directories, and temp.

Reads and the network stay available so compilers and package tools still run.
The jail is used only when the platform can enforce it: bubblewrap on Linux,
``sandbox-exec`` on macOS. Windows has no jail in this version.
"""

from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path


def jail_kind() -> str:
    """``bwrap``, ``seatbelt``, or empty when commands cannot be jailed."""
    if sys.platform == "linux" and shutil.which("bwrap"):
        return "bwrap"
    if sys.platform == "darwin" and Path("/usr/bin/sandbox-exec").is_file():
        return "seatbelt"
    return ""


def _seatbelt_path(path: Path) -> str:
    text = str(path.resolve())
    return text.replace("\\", "\\\\").replace('"', '\\"')


def seatbelt_profile(writable: list[Path]) -> str:
    """A profile that allows the usual reads and denies writes outside *writable*."""
    roots = []
    for path in writable:
        if path.exists() or path.parent.exists():
            roots.append(f'(subpath "{_seatbelt_path(path)}")')
    temps = ["/tmp", "/private/tmp", "/var/tmp", "/private/var/tmp"]
    tmpdir = os.environ.get("TMPDIR", "").strip()
    if tmpdir:
        temps.append(tmpdir)
    for extra in temps:
        roots.append(f'(subpath "{_seatbelt_path(Path(extra))}")')
    roots.extend(
        (
            '(literal "/dev/null")',
            '(literal "/dev/tty")',
            '(literal "/dev/stdout")',
            '(literal "/dev/stderr")',
            '(regex #"^/dev/fd/")',
        )
    )
    allow = " ".join(roots)
    return f"(version 1)(allow default)(deny file-write*)(allow file-write* {allow})"


def bwrap_argv(command: str, *, cwd: Path, writable: list[Path], bwrap: str) -> list[str]:
    """Read-only host root, with *writable* directories bound back read-write."""
    argv = [
        bwrap,
        "--die-with-parent",
        "--ro-bind",
        "/",
        "/",
        "--dev",
        "/dev",
        "--proc",
        "/proc",
    ]
    seen: set[str] = set()
    for path in [*writable, Path("/tmp"), Path("/var/tmp")]:
        resolved = path.expanduser()
        try:
            resolved = resolved.resolve()
        except OSError:
            continue
        key = str(resolved)
        if key in seen or not resolved.exists():
            continue
        seen.add(key)
        argv.extend(["--bind", key, key])
    argv.extend(["--chdir", str(cwd.resolve()), "--", "/bin/sh", "-c", command])
    return argv


def wrap_command(
    command: str,
    *,
    cwd: Path,
    writable: list[Path],
) -> list[str] | None:
    """Return argv for a jailed command, or ``None`` to run *command* unjailed."""
    kind = jail_kind()
    if kind == "seatbelt":
        return ["/usr/bin/sandbox-exec", "-p", seatbelt_profile(writable), "/bin/sh", "-c", command]
    if kind == "bwrap":
        found = shutil.which("bwrap")
        if found:
            return bwrap_argv(command, cwd=cwd, writable=writable, bwrap=found)
    return None
