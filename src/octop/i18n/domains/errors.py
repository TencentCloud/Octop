"""``errors.*`` — API / OctopError messages."""

from __future__ import annotations

from octop.i18n.loader import lookup, tr
from octop.infra.utils.locale import Locale

__all__ = ["error_message"]


def error_message(code: str, locale: str | Locale = "en", **kwargs: object) -> str:
    if code == "TOKEN_QUOTA_EXCEEDED":
        used = kwargs.get("used")
        quota = kwargs.get("quota")
        if used is None or quota is None:
            text = lookup(f"errors.{code}", locale)
            if text is None:
                raise KeyError(f"errors.{code}")
            return text
        period = kwargs.get("period")
        timezone = str(kwargs.get("timezone") or "")
        if period == "daily":
            return tr(
                "tokenQuota.exceeded_daily",
                locale,
                used=used,
                quota=quota,
                timezone=timezone,
            )
        if period == "monthly":
            return tr(
                "tokenQuota.exceeded_monthly",
                locale,
                used=used,
                quota=quota,
                timezone=timezone,
            )
        return tr(f"errors.{code}", locale, used=used, quota=quota)
    return tr(f"errors.{code}", locale, **kwargs)
