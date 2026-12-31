"""Start the Open Computer Use MCP server on the desktop Octop's remote desktop shows.

Linux only. The MCP client spawns stdio servers with a scrubbed environment, and
Octop on a headless server has no ``DISPLAY`` of its own: its remote desktop is
the virtual X display from the desktop install (``:99``), whose session D-Bus
address changes every time that desktop starts. So the address is read here, at
spawn time, instead of being frozen into the connector spec.

Stdlib only: this runs as ``python -m octop.infra.control.ocu_launch`` for
every MCP session.
"""

from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
from collections.abc import Mapping
from pathlib import Path
from typing import Literal

OCU_COMMAND = "open-computer-use"
# Written by the virtual desktop's start-session.sh (see scripts/linux/v1.0/install.sh).
DESKTOP_DBUS_ENV_FILE = Path("/tmp/octop-desktop-dbus-env")
DESKTOP_RUNTIME_DIR = Path("/tmp/runtime-octop-desktop")
DEFAULT_VIRTUAL_DISPLAY = ":99"
# Which desktop the user picked when both exist ("local" or "remote"); see
# ``octop.infra.control.computer_use.set_target``. Read at every spawn.
TARGET_FILE = "computer-use-target.json"
Target = Literal["local", "remote"]
# Passed through from Octop's own environment when it runs inside a desktop session.
SESSION_ENV_KEYS = (
    "DISPLAY",
    "XAUTHORITY",
    "DBUS_SESSION_BUS_ADDRESS",
    "XDG_RUNTIME_DIR",
)


def _octop_home(environ: Mapping[str, str]) -> Path:
    home = environ.get("OCTOP_HOME")
    return Path(home) if home else Path.home() / ".octop"


def _read_exports(path: Path) -> dict[str, str]:
    """Parse ``export KEY=value`` / ``KEY=value`` lines; missing file -> ``{}``."""
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return {}
    out: dict[str, str] = {}
    for raw in text.splitlines():
        line = raw.strip().removeprefix("export ").strip()
        key, sep, value = line.partition("=")
        if sep and key:
            out[key.strip()] = value.strip().strip('"').strip("'")
    return out


def read_target(environ: Mapping[str, str]) -> Target | None:
    try:
        raw = json.loads((_octop_home(environ) / "desktop" / TARGET_FILE).read_text("utf-8"))
    except (OSError, ValueError):
        return None
    target = raw.get("target") if isinstance(raw, dict) else None
    if target == "local":
        return "local"
    if target == "remote":
        return "remote"
    return None


def virtual_display(environ: Mapping[str, str]) -> str:
    """The display of Octop's Linux virtual desktop (``:99`` unless resized elsewhere)."""
    env_file = _octop_home(environ) / "desktop" / "desktop.env"
    return _read_exports(env_file).get("DISPLAY") or DEFAULT_VIRTUAL_DISPLAY


def display_socket_exists(display: str) -> bool:
    """True when an X server answers on *display*'s socket.

    A socket file left behind by an Xvnc that died refuses connections, so the
    file existing is not enough.
    """
    if sys.platform == "win32":
        return False  # no X11 sockets (and no AF_UNIX for mypy) on Windows
    head = display.removeprefix(":").split(".", 1)[0]
    path = Path(f"/tmp/.X11-unix/X{head}")
    if not head.isdigit() or not path.exists():
        return False
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
            sock.settimeout(1)
            sock.connect(str(path))
    except OSError:
        return False
    return True


def available_desktops(environ: Mapping[str, str]) -> dict[Target, str]:
    """Desktops computer use can reach: Octop's own session and/or the virtual one."""
    out: dict[Target, str] = {}
    own = (environ.get("DISPLAY") or "").strip()
    display = virtual_display(environ)
    virtual_up = display_socket_exists(display)
    # Headed browser setup mutates os.environ["DISPLAY"] to the virtual display
    # (:99); treat that as the virtual desktop, not a separate local session.
    if own and not (virtual_up and own == display):
        out["local"] = own
    if virtual_up:
        out["remote"] = display
    return out


def target_desktop(environ: Mapping[str, str]) -> tuple[str | None, bool]:
    """Return ``(display, is_virtual)`` for the desktop computer use should operate.

    The user's pick wins, and is never swapped for the other desktop: when the
    picked one is down, there is no target. Without a pick, Octop's own session
    comes first (the remote desktop page shows that same display), then the
    virtual desktop. ``(None, False)`` when there is no desktop at all.
    """
    desktops = available_desktops(environ)
    target = read_target(environ)
    if target is None:
        target = "local" if "local" in desktops else "remote"
    display = desktops.get(target)
    if display is None:
        return None, False
    return display, target == "remote"


def desktop_env(environ: Mapping[str, str]) -> dict[str, str]:
    """Environment for the runtime: *environ* plus the target desktop's session."""
    env = dict(environ)
    display, is_virtual = target_desktop(environ)
    if display is None or is_virtual:
        # Octop's own session values point at the other desktop: drop them all, so
        # a missing value fails instead of quietly reaching this computer's screen.
        for key in SESSION_ENV_KEYS:
            env.pop(key, None)
    if display is None:
        # The picked desktop is down: never fall through to the other one.
        return env
    env["DISPLAY"] = display
    if not is_virtual:
        return env
    session = _read_exports(DESKTOP_DBUS_ENV_FILE)
    if session.get("DBUS_SESSION_BUS_ADDRESS"):
        env["DBUS_SESSION_BUS_ADDRESS"] = session["DBUS_SESSION_BUS_ADDRESS"]
    if DESKTOP_RUNTIME_DIR.is_dir():
        env["XDG_RUNTIME_DIR"] = str(DESKTOP_RUNTIME_DIR)
    return env


# Extra environment variables forwarded across ``sudo -n env ...`` when
# elevating to match a root-owned virtual desktop session.
_SUDO_FORWARD_ENV_KEYS = (
    *SESSION_ENV_KEYS,
    "OPEN_COMPUTER_USE_DISABLE_APP_AGENT_PROXY",
    "LANG",
    "LC_ALL",
)


def _virtual_desktop_owned_by_root() -> bool:
    """True when the virtual desktop's runtime dir or D-Bus env file is owned by uid 0."""
    for path in (DESKTOP_RUNTIME_DIR, DESKTOP_DBUS_ENV_FILE):
        try:
            if path.stat().st_uid == 0:
                return True
        except OSError:
            continue
    return False


def _can_sudo_noninteractive(sudo_bin: str) -> bool:
    try:
        res = subprocess.run(
            [sudo_bin, "-n", "true"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=5,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return res.returncode == 0


def needs_sudo_for_virtual_desktop(environ: Mapping[str, str]) -> bool:
    """True when crossing from a non-root Octop process into a root-owned virtual desktop via sudo."""
    if sys.platform == "win32":
        return False
    geteuid = getattr(os, "geteuid", None)
    if geteuid is None or geteuid() == 0:
        return False
    _, is_virtual = target_desktop(environ)
    if not is_virtual or not _virtual_desktop_owned_by_root():
        return False
    sudo_bin = shutil.which("sudo")
    return bool(sudo_bin and _can_sudo_noninteractive(sudo_bin))


def _sudo_exec_args(args: list[str], env: Mapping[str, str]) -> tuple[str, list[str]] | None:
    """Build ``sudo -n env ... <binary> <*args>`` when crossing into a root virtual desktop.

    Octop's Linux virtual desktop runs its X11/D-Bus/AT-SPI session as ``root``
    (see ``desktop/scripts/linux/v1.0/install.sh``). D-Bus ``EXTERNAL`` auth on
    the AT-SPI accessibility bus rejects peer connections from other UIDs, so a
    non-root Octop process must exec ``open-computer-use`` as ``root`` when
    passwordless ``sudo`` is available.
    """
    if sys.platform == "win32":
        return None
    geteuid = getattr(os, "geteuid", None)
    if geteuid is None or geteuid() == 0:
        return None
    if not _virtual_desktop_owned_by_root():
        return None
    sudo_bin = shutil.which("sudo")
    binary = shutil.which(OCU_COMMAND, path=env.get("PATH"))
    if not sudo_bin or not binary or not _can_sudo_noninteractive(sudo_bin):
        return None
    env_pairs = ["HOME=/root"]
    for key in _SUDO_FORWARD_ENV_KEYS:
        value = env.get(key)
        if value:
            env_pairs.append(f"{key}={value}")
    return sudo_bin, [sudo_bin, "-n", "env", *env_pairs, binary, *args]


def main(argv: list[str] | None = None) -> None:
    args = list(sys.argv[1:] if argv is None else argv) or ["mcp"]
    _, is_virtual = target_desktop(os.environ)
    env = desktop_env(os.environ)
    if is_virtual:
        elevated = _sudo_exec_args(args, env)
        if elevated is not None:
            sudo_bin, sudo_argv = elevated
            os.execvpe(sudo_bin, sudo_argv, env)
            return
    os.execvpe(OCU_COMMAND, [OCU_COMMAND, *args], env)


if __name__ == "__main__":
    main()
