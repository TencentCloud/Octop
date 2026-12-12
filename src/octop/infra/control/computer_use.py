"""Host side of computer use: the Open Computer Use runtime and macOS permissions.

The runtime is the upstream ``open-computer-use`` CLI (bundled into the desktop
app under ``tools/bin``; ``npm install -g open-computer-use`` elsewhere). On
macOS it runs in-process (``OPEN_COMPUTER_USE_DISABLE_APP_AGENT_PROXY=1``), so
Accessibility and Screen Recording belong to the app that launched Octop: the
desktop client, not a separate "Open Computer Use" identity.
"""

from __future__ import annotations

import ctypes
import json
import logging
import os
import shutil
import subprocess
import sys
import threading
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Literal

from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)

OCU_COMMAND = "open-computer-use"
COMPUTER_USE_SKILL = "open-computer-use"
COMPUTER_USE_CONNECTOR_KIND = "open-computer-use"
# Keep the runtime inside the caller's process so macOS attributes it to Octop.
OCU_ENV: dict[str, str] = {"OPEN_COMPUTER_USE_DISABLE_APP_AGENT_PROXY": "1"}

MacPermission = Literal["accessibility", "screenRecording"]
_PRIVACY_PANES: dict[str, str] = {
    "accessibility": "Privacy_Accessibility",
    "screenRecording": "Privacy_ScreenCapture",
}
_TIMEOUT_S = 15.0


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
    error: str | None = None

    @property
    def ready(self) -> bool:
        return self.installed and not self.missing_permissions and self.error is None

    def to_dict(self) -> dict[str, Any]:
        out = asdict(self)
        out["ready"] = self.ready
        return out


def ocu_mcp_spec() -> dict[str, Any]:
    """Stdio MCP spec for upstream's own server entry point (command is fixed)."""
    return {
        "transport": "stdio",
        "command": OCU_COMMAND,
        "args": ["mcp"],
        "env": dict(OCU_ENV),
    }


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


def computer_use_status() -> ComputerUseStatus:
    """Probe the runtime (blocking: call through ``asyncio.to_thread``)."""
    status = ComputerUseStatus(platform=_platform(), installed=False)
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
    "ComputerUseStatus",
    "MacPermission",
    "computer_use_status",
    "ocu_mcp_spec",
    "open_mac_privacy_pane",
    "request_mac_permissions",
]
