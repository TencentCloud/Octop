"""Tests for TokenQuotaMiddleware timezone injection and daily/monthly quota enforcement."""

from __future__ import annotations

from unittest.mock import patch

import pytest

from octop.infra.agents.middleware.token_quota import TokenQuotaMiddleware
from octop.infra.errors import ErrorCode, OctopError


class _PolicyRepo:
    def __init__(self, value: str | None) -> None:
        self.value = value

    def get(self, user_id: int, name: str) -> str | None:
        return self.value


class _UsageRepo:
    def __init__(self, total: int) -> None:
        self._total = total
        self.last_since: int | None = None

    def total_tokens_for_user(self, user_id: int, since: int | None = None) -> int:
        self.last_since = since
        return self._total


def _make_middleware(
    policy_value: str | None,
    usage_total: int,
    timezone: str = "UTC",
) -> TokenQuotaMiddleware:
    return TokenQuotaMiddleware(
        policy_repo=_PolicyRepo(policy_value),
        usage_repo=_UsageRepo(usage_total),
        timezone=timezone,
    )


def test_middleware_passes_timezone_to_assert() -> None:
    """Middleware forwards its timezone to assert_token_quota_available."""
    mw = _make_middleware("1000000:daily", 500, timezone="Asia/Shanghai")
    with patch(
        "octop.infra.agents.middleware.token_quota.assert_token_quota_available"
    ) as mock_assert:
        with patch(
            "octop.infra.agents.middleware.token_quota.configurable_user_id",
            return_value=7,
        ):
            mw._enforce()
        mock_assert.assert_called_once()
        _, kwargs = mock_assert.call_args
        assert kwargs.get("timezone") == "Asia/Shanghai"


def test_middleware_default_timezone_utc() -> None:
    mw = _make_middleware("100:daily", 0)
    assert mw._timezone == "UTC"


def test_daily_quota_under_limit_no_raise() -> None:
    mw = _make_middleware("1000000:daily", 999999, timezone="UTC")
    with patch(
        "octop.infra.agents.middleware.token_quota.configurable_user_id",
        return_value=7,
    ):
        mw._enforce()  # should not raise


def test_daily_quota_exceeded_raises() -> None:
    mw = _make_middleware("1000000:daily", 1000001, timezone="UTC")
    with patch(
        "octop.infra.agents.middleware.token_quota.configurable_user_id",
        return_value=7,
    ):
        with pytest.raises(OctopError) as exc:
            mw._enforce()
        assert exc.value.code is ErrorCode.TOKEN_QUOTA_EXCEEDED
        assert exc.value.details["period"] == "daily"
        assert exc.value.details["timezone"] == "UTC"


def test_monthly_quota_exceeded_raises() -> None:
    mw = _make_middleware("500000:monthly", 500001, timezone="Asia/Shanghai")
    with patch(
        "octop.infra.agents.middleware.token_quota.configurable_user_id",
        return_value=7,
    ):
        with pytest.raises(OctopError) as exc:
            mw._enforce()
        assert exc.value.details["period"] == "monthly"
        assert exc.value.details["timezone"] == "Asia/Shanghai"


def test_lifetime_quota_still_works() -> None:
    """Lifetime quota (no period) calls total_tokens_for_user without since."""
    usage = _UsageRepo(1000001)
    mw = TokenQuotaMiddleware(
        policy_repo=_PolicyRepo("1000000"),
        usage_repo=usage,
        timezone="UTC",
    )
    with (
        patch(
            "octop.infra.agents.middleware.token_quota.configurable_user_id",
            return_value=7,
        ),
        pytest.raises(OctopError),
    ):
        mw._enforce()
    # lifetime: since should be None
    assert usage.last_since is None


def test_daily_quota_calls_with_since() -> None:
    """Daily quota: total_tokens_for_user called with a since value."""
    usage = _UsageRepo(500)
    mw = TokenQuotaMiddleware(
        policy_repo=_PolicyRepo("1000000:daily"),
        usage_repo=usage,
        timezone="UTC",
    )
    with patch(
        "octop.infra.agents.middleware.token_quota.configurable_user_id",
        return_value=7,
    ):
        mw._enforce()
    assert usage.last_since is not None
    assert usage.last_since > 0
