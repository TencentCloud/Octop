"""Stable Tailscale HostName for one Octop install."""

from __future__ import annotations

import os
import re

# Default MagicDNS / admin-console label. Prefer this over Docker's ephemeral
# container id so reconnects do not look like new devices.
DEFAULT_HOSTNAME = "octop"

_HOSTNAME_RE = re.compile(r"^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$", re.IGNORECASE)


def resolve_hostname(override: str | None = None) -> str:
    """Return a DNS-safe hostname for ``tailscale up --hostname``.

    Order: explicit override → ``OCTOP_TAILSCALE_HOSTNAME`` → ``octop``.
    """
    raw = (override if override is not None else os.environ.get("OCTOP_TAILSCALE_HOSTNAME")) or ""
    candidate = raw.strip().lower()
    if candidate and _HOSTNAME_RE.fullmatch(candidate):
        return candidate
    return DEFAULT_HOSTNAME
