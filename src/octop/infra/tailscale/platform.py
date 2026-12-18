"""Platform detection for Tailscale v1 (Linux only)."""

from __future__ import annotations

import os
import platform
from typing import Literal

LinuxArch = Literal["amd64", "arm64"]


def is_linux() -> bool:
    return os.name == "posix" and platform.system().lower() == "linux"


def linux_arch() -> LinuxArch | None:
    """Return the Tailscale static-tarball arch name, or None if unsupported."""
    if not is_linux():
        return None
    machine = platform.machine().lower()
    if machine in {"x86_64", "amd64"}:
        return "amd64"
    if machine in {"aarch64", "arm64"}:
        return "arm64"
    return None


def platform_supported() -> bool:
    return linux_arch() is not None


def unsupported_reason() -> str | None:
    if platform_supported():
        return None
    if not is_linux():
        return "Tailscale v1 supports Docker and Linux servers only"
    return f"unsupported Linux architecture: {platform.machine()}"
