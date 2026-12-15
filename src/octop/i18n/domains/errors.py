"""``errors.*`` — API / OctopError messages."""

from __future__ import annotations

from octop.i18n.loader import lookup, tr
from octop.infra.utils.locale import Locale

__all__ = ["error_message"]


def error_message(code: str, locale: str | Locale = "en", **kwargs: object) -> str:
    if code == "TOKEN_QUOTA_EXCEEDED":
        period = kwargs.get("period")
        suffix = str(period) if period in ("daily", "monthly") else ""
        kwargs.setdefault("period_scope", lookup(f"tokenQuota.scope_{suffix}", locale) or "")
        kwargs.setdefault("reset_hint", lookup(f"tokenQuota.reset_hint_{suffix}", locale) or "")
    return tr(f"errors.{code}", locale, **kwargs)
