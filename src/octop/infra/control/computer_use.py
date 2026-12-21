"""Host side of computer use: the Open Computer Use runtime and macOS permissions.

The runtime is the upstream ``open-computer-use`` CLI (bundled into the desktop
app under ``tools/bin``; ``npm install -g open-computer-use`` elsewhere). On
macOS it runs in-process (``OPEN_COMPUTER_USE_DISABLE_APP_AGENT_PROXY=1``), so
Accessibility and Screen Recording belong to the app that launched Octop: the
desktop client, not a separate "Open Computer Use" identity.
"""

from __future__ import annotations

import contextlib
import ctypes
import json
import logging
import os
import shutil
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Literal

from octop.infra.control import ocu_launch
from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)

OCU_COMMAND = "open-computer-use"
COMPUTER_USE_SKILL = "open-computer-use"
COMPUTER_USE_CONNECTOR_KIND = "open-computer-use"
# Keep the runtime inside the caller's process so macOS attributes it to Octop.
OCU_ENV: dict[str, str] = {"OPEN_COMPUTER_USE_DISABLE_APP_AGENT_PROXY": "1"}

# Linux reads app UIs over AT-SPI; this D-Bus service comes with ``at-spi2-core``.
_A11Y_BUS_SERVICE = Path("/usr/share/dbus-1/services/org.a11y.Bus.service")

MacPermission = Literal["accessibility", "screenRecording"]
_PRIVACY_PANES: dict[str, str] = {
    "accessibility": "Privacy_Accessibility",
    "screenRecording": "Privacy_ScreenCapture",
}
_TIMEOUT_S = 15.0
_INSTALL_TIMEOUT_S = 300.0
_NPM_USER_PREFIX_NAME = ".npm-global"
_DEFAULT_INSTALL_COMMAND = f"npm install -g {OCU_COMMAND}"


@dataclass
class ComputerUseStatus:
    """Whether this host can run computer use right now."""

    platform: str
    installed: bool
    binary: str | None = None
    version: str | None = None
    # macOS only; ``None`` elsewhere (no permission model to report).
    accessibility: bool | None = None
    screen_recording: bool | None = None
    missing_permissions: list[str] = field(default_factory=list)
    # Linux only: the X display it operates, and whether that is Octop's virtual
    # remote desktop (``True``) or the session Octop itself runs in (``False``).
    display: str | None = None
    remote_desktop: bool | None = None
    # Linux only: every desktop it could operate, when there is a choice to make
    # (Octop's own session and its virtual remote desktop), and the user's pick.
    desktops: list[dict[str, Any]] = field(default_factory=list)
    target: str | None = None
    # Linux only: what the host still lacks ("desktop", "at-spi2-core").
    missing_components: list[str] = field(default_factory=list)
    error: str | None = None

    @property
    def ready(self) -> bool:
        return (
            self.installed
            and not self.missing_permissions
            and not self.missing_components
            and self.error is None
        )

    def to_dict(self) -> dict[str, Any]:
        out = asdict(self)
        out["ready"] = self.ready
        return out


@dataclass
class ComputerUseInstallResult:
    """Outcome of attempting to install ``open-computer-use`` on the Octop host."""

    ok: bool
    already_installed: bool
    install_command: str
    status: ComputerUseStatus
    error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "already_installed": self.already_installed,
            "install_command": self.install_command,
            "status": self.status.to_dict(),
            "error": self.error,
        }


def ocu_mcp_spec() -> dict[str, Any]:
    """Stdio MCP spec for upstream's own server entry point (command is fixed).

    On Linux the server starts through :mod:`octop.infra.control.ocu_launch`, which
    points it at the desktop the remote desktop page shows (Octop's virtual
    desktop on a headless server) when it spawns.
    """
    if _platform() != "linux":
        return {
            "transport": "stdio",
            "command": OCU_COMMAND,
            "args": ["mcp"],
            "env": dict(OCU_ENV),
        }
    env = dict(OCU_ENV)
    env["OCTOP_HOME"] = str(PathLayout.from_env().root)
    for key in ocu_launch.SESSION_ENV_KEYS:
        value = os.environ.get(key)
        if value:
            env[key] = value
    return {
        "transport": "stdio",
        "command": sys.executable,
        "args": ["-m", "octop.infra.control.ocu_launch", "mcp"],
        "env": env,
    }


def _streamed_displays() -> set[str | None]:
    from octop.infra.control.desktop.session import active_displays  # noqa: PLC0415

    return active_displays()


def _linux_desktop(status: ComputerUseStatus) -> None:
    desktops = ocu_launch.available_desktops(os.environ)
    streamed = _streamed_displays()
    status.desktops = [
        {
            "id": key,
            "display": display,
            # Someone is watching it on the remote desktop page right now.
            "connected": display in streamed,
        }
        for key, display in desktops.items()
    ]
    status.target = ocu_launch.read_target(os.environ)
    display, is_virtual = ocu_launch.target_desktop(os.environ)
    status.display = display
    status.remote_desktop = is_virtual if display else None
    if display is None:
        status.missing_components.append("desktop")
    if not _A11Y_BUS_SERVICE.is_file():
        status.missing_components.append("at-spi2-core")


def _platform() -> str:
    if sys.platform == "darwin":
        return "macos"
    if os.name == "nt":
        return "windows"
    return "linux"


def _run(binary: str, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [binary, *args],
        capture_output=True,
        text=True,
        timeout=_TIMEOUT_S,
        check=False,
        env={**os.environ, **OCU_ENV},
    )


def set_target(target: ocu_launch.Target) -> None:
    """Pick the desktop computer use operates when Octop can reach two (Linux).

    Read by :mod:`ocu_launch` when the runtime starts, so the next computer use
    session uses it without reloading experts.
    """
    path = PathLayout.from_env().root / "desktop" / ocu_launch.TARGET_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    # Unique per write: two requests in one process must not share a temp file.
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    tmp.write_text(json.dumps({"target": target}), encoding="utf-8")
    os.replace(tmp, path)


def picked_remote_display() -> str | None:
    """The virtual remote desktop's display when the user pointed computer use at it.

    Only set on Linux when Octop also runs in its own desktop session and the user
    picked the remote desktop; the remote desktop page then shows that display.
    """
    if _platform() != "linux" or ocu_launch.read_target(os.environ) != "remote":
        return None
    return ocu_launch.available_desktops(os.environ).get("remote")


def _prefix_bin_dir(prefix: str) -> str:
    return prefix if os.name == "nt" else str(Path(prefix) / "bin")


def _user_npm_prefix() -> tuple[str, str]:
    prefix = os.path.join(os.path.expanduser("~"), _NPM_USER_PREFIX_NAME)
    return prefix, _prefix_bin_dir(prefix)


def _prepend_path(bin_dir: str) -> None:
    if not bin_dir or not os.path.isdir(bin_dir):
        return
    current = os.environ.get("PATH", "")
    parts = [part for part in current.split(os.pathsep) if part]
    if bin_dir not in parts:
        os.environ["PATH"] = bin_dir + os.pathsep + current


def _ensure_user_npm_path() -> None:
    _, bin_dir = _user_npm_prefix()
    _prepend_path(bin_dir)


def _npm_prefix(npm: str) -> str:
    try:
        completed = subprocess.run(
            [npm, "config", "get", "prefix"],
            capture_output=True,
            text=True,
            timeout=_TIMEOUT_S,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return (completed.stdout or "").strip()


def _prefix_writable(prefix: str) -> bool:
    if not prefix:
        return False
    try:
        return os.access(prefix, os.W_OK)
    except OSError:
        return False


def computer_use_status() -> ComputerUseStatus:
    """Probe the runtime (blocking: call through ``asyncio.to_thread``)."""
    _ensure_user_npm_path()
    status = ComputerUseStatus(platform=_platform(), installed=False)
    if status.platform == "linux":
        _linux_desktop(status)
    binary = shutil.which(OCU_COMMAND)
    if binary is None:
        return status
    status.installed = True
    status.binary = binary
    try:
        version = _run(binary, "version")
        if version.returncode == 0:
            status.version = version.stdout.strip() or None
        if status.platform != "macos":
            return status
        doctor = _run(binary, "doctor", "--json")
        report = json.loads(doctor.stdout)
    except (OSError, subprocess.TimeoutExpired, json.JSONDecodeError) as exc:
        status.error = str(exc) or type(exc).__name__
        return status
    status.accessibility = bool(report.get("accessibilityTrusted"))
    status.screen_recording = bool(report.get("screenCaptureGranted"))
    status.missing_permissions = [str(item) for item in report.get("missingPermissions") or []]
    return status


def install_computer_use_runtime() -> ComputerUseInstallResult:
    """Install ``open-computer-use`` via npm on the Octop host.

    Never raises for install failure — returns ``ok=False`` with ``error`` and
    ``install_command`` so the UI can surface a manual fallback.
    """
    status = computer_use_status()
    if status.installed:
        return ComputerUseInstallResult(
            ok=True,
            already_installed=True,
            install_command=_DEFAULT_INSTALL_COMMAND,
            status=status,
        )

    npm = shutil.which("npm")
    if not npm:
        return ComputerUseInstallResult(
            ok=False,
            already_installed=False,
            install_command=_DEFAULT_INSTALL_COMMAND,
            status=status,
            error="npm not found on PATH (install Node.js first)",
        )

    prefix = _npm_prefix(npm)
    install_args = [npm, "install", "-g"]
    install_command = _DEFAULT_INSTALL_COMMAND
    user_prefix: str | None = None
    if not _prefix_writable(prefix):
        user_prefix, _ = _user_npm_prefix()
        with contextlib.suppress(OSError):
            os.makedirs(user_prefix, exist_ok=True)
        install_args += ["--prefix", user_prefix]
        install_command = f"npm install -g --prefix {user_prefix} {OCU_COMMAND}"

    try:
        completed = subprocess.run(
            [*install_args, OCU_COMMAND],
            capture_output=True,
            text=True,
            timeout=_INSTALL_TIMEOUT_S,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return ComputerUseInstallResult(
            ok=False,
            already_installed=False,
            install_command=install_command,
            status=status,
            error=f"npm install timed out after {int(_INSTALL_TIMEOUT_S)}s",
        )
    except OSError as exc:
        return ComputerUseInstallResult(
            ok=False,
            already_installed=False,
            install_command=install_command,
            status=status,
            error=str(exc) or type(exc).__name__,
        )

    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip()
        if len(detail) > 800:
            detail = detail[-800:]
        msg = f"npm install exited with code {completed.returncode}"
        if detail:
            msg = f"{msg}: {detail}"
        return ComputerUseInstallResult(
            ok=False,
            already_installed=False,
            install_command=install_command,
            status=status,
            error=msg,
        )

    if user_prefix is not None:
        _ensure_user_npm_path()

    refreshed = computer_use_status()
    if not refreshed.installed:
        return ComputerUseInstallResult(
            ok=False,
            already_installed=False,
            install_command=install_command,
            status=refreshed,
            error=f"npm install completed, but {OCU_COMMAND!r} is still not on PATH",
        )

    return ComputerUseInstallResult(
        ok=True,
        already_installed=False,
        install_command=install_command,
        status=refreshed,
    )


def _framework(name: str) -> ctypes.CDLL:
    return ctypes.CDLL(f"/System/Library/Frameworks/{name}.framework/{name}")


def request_mac_permissions() -> None:
    """Ask macOS for both permissions on behalf of the app running Octop.

    Each call adds the app to its System Settings list and shows the system
    prompt the first time. A no-op off macOS.
    """
    if sys.platform != "darwin":
        return
    cf = _framework("CoreFoundation")
    ax = _framework("ApplicationServices")
    cg = _framework("CoreGraphics")

    prompt_key = ctypes.c_void_p.in_dll(ax, "kAXTrustedCheckOptionPrompt")
    true_value = ctypes.c_void_p.in_dll(cf, "kCFBooleanTrue")
    keys = (ctypes.c_void_p * 1)(prompt_key.value)
    values = (ctypes.c_void_p * 1)(true_value.value)
    cf.CFDictionaryCreate.restype = ctypes.c_void_p
    cf.CFDictionaryCreate.argtypes = [
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.c_long,
        ctypes.c_void_p,
        ctypes.c_void_p,
    ]
    options = cf.CFDictionaryCreate(
        None,
        keys,
        values,
        1,
        ctypes.addressof(ctypes.c_char.in_dll(cf, "kCFTypeDictionaryKeyCallBacks")),
        ctypes.addressof(ctypes.c_char.in_dll(cf, "kCFTypeDictionaryValueCallBacks")),
    )
    try:
        ax.AXIsProcessTrustedWithOptions.restype = ctypes.c_bool
        ax.AXIsProcessTrustedWithOptions.argtypes = [ctypes.c_void_p]
        ax.AXIsProcessTrustedWithOptions(options)
    finally:
        cf.CFRelease.argtypes = [ctypes.c_void_p]
        cf.CFRelease(options)
    cg.CGRequestScreenCaptureAccess.restype = ctypes.c_bool
    cg.CGRequestScreenCaptureAccess()


def open_mac_privacy_pane(permission: MacPermission) -> None:
    """Open the System Settings pane for *permission*. A no-op off macOS."""
    if sys.platform != "darwin":
        return
    pane = _PRIVACY_PANES[permission]
    subprocess.run(
        ["open", f"x-apple.systempreferences:com.apple.preference.security?{pane}"],
        check=False,
        timeout=_TIMEOUT_S,
    )


# --- Takeover state shared with the desktop shell -------------------------
#
# While an expert's turn uses computer use, ``<OCTOP_HOME>/run/computer-use.json``
# says so; the desktop app watches it and shows the on-screen takeover banner.
# The banner's Stop button touches ``computer-use.stop``: computer use calls
# from turns that began before that moment are refused; later turns run.

ACTIVITY_FILE = "computer-use.json"
STOP_FILE = "computer-use.stop"


def _run_dir() -> Path:
    return PathLayout.from_env().root / "run"


class ComputerUseActivity:
    """Process-wide record of turns that are operating the desktop."""

    def __init__(self, run_dir: Path | None = None) -> None:
        self._run_dir = run_dir
        self._lock = threading.Lock()
        self._sessions: dict[str, dict[str, str]] = {}

    @property
    def run_dir(self) -> Path:
        return self._run_dir or _run_dir()

    def stopped_since(self, started_at: float) -> bool:
        """True when Stop was pressed after a turn that began at *started_at*."""
        try:
            return (self.run_dir / STOP_FILE).stat().st_mtime >= started_at
        except OSError:
            return False

    def update(self, session: str, *, agent: str, action: str, locale: str = "en") -> None:
        with self._lock:
            self._sessions[session] = {"agent": agent, "action": action, "locale": locale}
            self._write_locked(session)

    def finish(self, session: str) -> None:
        with self._lock:
            if self._sessions.pop(session, None) is None:
                return
            latest = next(reversed(self._sessions), None)
            self._write_locked(latest)

    def _write_locked(self, session: str | None) -> None:
        info = self._sessions.get(session or "")
        payload: dict[str, Any] = {
            "active": info is not None,
            "agent": (info or {}).get("agent", ""),
            "action": (info or {}).get("action", ""),
            "locale": (info or {}).get("locale", ""),
            "pid": os.getpid(),
            "updated_at": time.time(),
        }
        directory = self.run_dir
        try:
            directory.mkdir(parents=True, exist_ok=True)
            tmp = directory / f".{ACTIVITY_FILE}.{os.getpid()}.tmp"
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, directory / ACTIVITY_FILE)
        except OSError:
            logger.warning("computer use: cannot write takeover state", exc_info=True)


ACTIVITY = ComputerUseActivity()


__all__ = [
    "ACTIVITY",
    "ACTIVITY_FILE",
    "COMPUTER_USE_CONNECTOR_KIND",
    "STOP_FILE",
    "ComputerUseActivity",
    "COMPUTER_USE_SKILL",
    "OCU_COMMAND",
    "OCU_ENV",
    "ComputerUseInstallResult",
    "ComputerUseStatus",
    "MacPermission",
    "computer_use_status",
    "install_computer_use_runtime",
    "ocu_mcp_spec",
    "open_mac_privacy_pane",
    "picked_remote_display",
    "request_mac_permissions",
    "set_target",
]
