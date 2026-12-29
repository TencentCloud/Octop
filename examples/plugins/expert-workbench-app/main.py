"""Minimal plugin entry for the Expert Workbench frontend app."""

from __future__ import annotations

from typing import Any


def setup(ctx: Any) -> None:
    """Pure frontend app plugin — no backend tools registered."""
    _ = ctx
