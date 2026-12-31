"""Unit tests for usage ledger model attribution and write-failure observability."""

from __future__ import annotations

import logging
from typing import Any

import pytest

from octop.infra.gateway.process.usage_record import record_turn_usage, resolve_ledger_model_name
from octop.infra.metrics import METRICS


class _FailingUsageRepo:
    def record(self, **kwargs: Any) -> int:
        raise RuntimeError("disk I/O error")


class _RecordingUsageRepo:
    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    def record(self, **kwargs: Any) -> int:
        self.calls.append(kwargs)
        return len(self.calls)


@pytest.mark.parametrize(
    ("usage_model", "model_ref", "expected"),
    [
        # Prefix completion when bare response model matches configured ref
        ("claude-sonnet-4-6", "anthropic/claude-sonnet-4-6", "anthropic/claude-sonnet-4-6"),
        # Dot vs hyphen variant normalization
        ("claude-sonnet-4-6", "anthropic/claude-sonnet-4.6", "anthropic/claude-sonnet-4.6"),
        # Date suffix normalization
        (
            "claude-sonnet-4-6-20260101",
            "anthropic/claude-sonnet-4-6",
            "anthropic/claude-sonnet-4-6",
        ),
        # Already prefixed response model with colon separator is preserved
        ("openai:gpt-4o", None, "openai:gpt-4o"),
        # Already prefixed response model is preserved
        ("openai/gpt-4o-mini", "anthropic/claude-sonnet-4-6", "openai/gpt-4o-mini"),
        # Failover model must NOT be misattributed to the configured model_ref
        ("gpt-4o", "anthropic/claude-sonnet-4-6", "gpt-4o"),
        # Missing usage_model falls back to model_ref
        ("", "anthropic/claude-sonnet-4-6", "anthropic/claude-sonnet-4-6"),
        (None, "openai:gpt-4o", "openai:gpt-4o"),
        (None, None, ""),
    ],
)
def test_resolve_ledger_model_name(
    usage_model: str | None, model_ref: str | None, expected: str
) -> None:
    assert resolve_ledger_model_name(usage_model, model_ref) == expected


def test_record_turn_usage_logs_and_increments_metric_on_failure(
    caplog: pytest.LogCaptureFixture,
) -> None:
    before = METRICS.snapshot()["usage_record_failed"]
    with caplog.at_level(logging.ERROR):
        record_turn_usage(
            _FailingUsageRepo(),  # type: ignore[arg-type]
            agent_id="agt-1",
            user_id=1,
            thread_id="t-1",
            usage={"input_tokens": 120, "output_tokens": 30, "model": "gpt-4o"},
            source="chat",
            model_ref="openai/gpt-4o",
            agent_name="Research",
            username="alice",
        )
    after = METRICS.snapshot()["usage_record_failed"]
    assert after == before + 1
    assert any("failed to record usage" in r.message for r in caplog.records)


def test_record_turn_usage_forwards_normalized_model_and_snapshots() -> None:
    repo = _RecordingUsageRepo()
    record_turn_usage(
        repo,  # type: ignore[arg-type]
        agent_id="agt-1",
        user_id=7,
        thread_id="t-42",
        usage={
            "input_tokens": 500,
            "output_tokens": 120,
            "cache_read_tokens": 300,
            "cache_write_tokens": 50,
            "reasoning_tokens": 20,
            "model_calls": 2,
            "model": "claude-sonnet-4-6",
        },
        source="team",
        model_ref="anthropic/claude-sonnet-4.6",
        agent_name="Planner",
        username="bob",
    )
    assert len(repo.calls) == 1
    call = repo.calls[0]
    assert call["model"] == "anthropic/claude-sonnet-4.6"
    assert call["source"] == "team"
    assert call["agent_name"] == "Planner"
    assert call["username"] == "bob"
    assert call["model_calls"] == 2


def test_manual_continuation_does_not_rebill_old_snapshot():
    from octop.infra.gateway.process.usage_record import UsageTracker

    tracker = UsageTracker(explicit_only=True)
    tracker.observe(
        {
            "type": "state_snapshot",
            "data": {
                "messages": [
                    {
                        "role": "assistant",
                        "id": "prior",
                        "usage_metadata": {"input_tokens": 32, "output_tokens": 8},
                    }
                ]
            },
        }
    )
    assert tracker.usage is None
    tracker.observe(
        {"type": "usage", "call_id": "new", "usage": {"input_tokens": 40, "output_tokens": 2}}
    )
    assert tracker.usage and tracker.usage["model_calls"] == 1
