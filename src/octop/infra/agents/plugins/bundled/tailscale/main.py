"""Built-in Tailscale plugin — skill + admin UI; daemon in ``octop.infra.tailscale``."""

from __future__ import annotations

from typing import Any


def setup(ctx: Any) -> None:
    # Reachability skill syncs into agent workspaces when the plugin is enabled.
    ctx.skills("skills")
