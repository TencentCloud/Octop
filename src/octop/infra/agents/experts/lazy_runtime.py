"""Defer harness startup until something in this process actually uses it.

Template files and published snapshots are still copied at create. That copy
is the agent's own workspace: welcome cards, publish, and a later unpublish
of the source all read it. ``running`` only means the agent may be used.
Process start leaves those agents cold; the first conversation, scheduled
run, or explicit start loads them. ``expert_runtime_pending`` is narrower:
a new template expert whose remote sandbox has not been seeded yet.
"""

from __future__ import annotations

from typing import Any

PENDING_KEY = "expert_runtime_pending"


def should_defer_expert_runtime(
    *,
    kind: str,
    template_name: str | None,
    published_expert_id: str | None,
) -> bool:
    """Experts born from a template or published snapshot start cold."""
    if kind == "team":
        return False
    return bool((template_name or "").strip() or (published_expert_id or "").strip())


def mark_runtime_pending(config: dict[str, Any]) -> None:
    config[PENDING_KEY] = True


def runtime_pending(config: dict[str, Any]) -> bool:
    return config.get(PENDING_KEY) is True
