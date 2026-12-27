"""Unit tests for the four-view token usage analytics domain service."""

from __future__ import annotations

import time
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.trajectory_events import TrajectoryEventRepo
from octop.infra.db.repos.usage import UsageRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.history.trajectory.types import TrajectoryEvent
from octop.infra.usage.analytics import (
    build_usage_context,
    build_usage_ledger,
    build_usage_overview,
    build_usage_sessions,
)


def test_analytics_four_views_end_to_end(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "usage.db")
    run_migrations(pool)
    users = UserRepo(pool)
    agents = AgentRepo(pool)
    threads = ThreadRepo(pool)
    traj = TrajectoryEventRepo(pool)
    usage = UsageRepo(pool)

    uid = users.create(username="carol", password_hash="hash", role="user")
    agents.create(agent_id="a-live", user_id=uid, name="Live Agent")
    agents.create(agent_id="a-team", user_id=uid, name="Team Agent")

    tz = ZoneInfo("Asia/Shanghai")
    ts1 = int(datetime(2026, 6, 10, 10, 0, tzinfo=tz).timestamp())
    ts2 = int(datetime(2026, 6, 10, 10, 5, tzinfo=tz).timestamp())
    ts3 = int(datetime(2026, 6, 11, 14, 0, tzinfo=tz).timestamp())

    threads.insert(
        thread_id="t-1",
        agent_id="a-live",
        user_id=uid,
        channel_type="web",
        session_key="web:t-1",
        title="Context Design Session",
    )

    usage.record(
        agent_id="a-live",
        user_id=uid,
        thread_id="t-1",
        model="anthropic/claude-sonnet-4-6",
        input_tokens=40_000,
        output_tokens=2_000,
        cache_read_tokens=28_000,
        cache_write_tokens=4_000,
        reasoning_tokens=500,
        model_calls=2,
        source="chat",
        ts=ts1,
    )
    usage.record(
        agent_id="a-live",
        user_id=uid,
        thread_id="t-1",
        model="anthropic/claude-sonnet-4-6",
        input_tokens=15_000,  # sharp drop -> compaction sawtooth
        output_tokens=1_500,
        cache_read_tokens=10_000,
        cache_write_tokens=1_000,
        reasoning_tokens=200,
        model_calls=1,
        source="chat",
        ts=ts2,
    )
    usage.record(
        agent_id="a-team",
        user_id=uid,
        thread_id="t-2",
        model="openai/gpt-4o",
        input_tokens=5_000,
        output_tokens=1_000,
        source="team",
        ts=ts3,
    )

    traj.append(
        TrajectoryEvent(
            event_id="ev-tool-1",
            agent_id="a-live",
            thread_id="t-1",
            seq=1,
            ts=float(ts1),
            kind="tool",
            turn_id="turn-1",
            request_seq=1,
            is_error=False,
            summary="bash",
            payload={
                "name": "bash",
                "tool_duration_ms": 1250,
                "result": "ok" * 100,
            },
        )
    )
    traj.append(
        TrajectoryEvent(
            event_id="ev-cmp-1",
            agent_id="a-live",
            thread_id="t-1",
            seq=2,
            ts=float(ts2),
            kind="compacted",
            turn_id="turn-2",
            request_seq=2,
            is_error=False,
            summary="compacted",
            payload={"summary": "compacted"},
        )
    )

    fake_server = SimpleNamespace(
        services=SimpleNamespace(
            usage_repo=usage,
            agent_repo=agents,
            user_repo=users,
            thread_repo=threads,
            trajectory_event_repo=traj,
        )
    )

    ov = build_usage_overview(
        fake_server,
        user_id=uid,
        agent_id=None,
        source=None,
        model=None,
        window="all",
        split_by="agent",
        timezone="Asia/Shanghai",
    )
    assert ov["totals"]["total_tokens"] == 64_500
    assert ov["totals"]["chat_turns"] == 2
    assert len(ov["top_models"]) == 2
    assert len(ov["calendar"]["days"]) >= 360

    led = build_usage_ledger(
        fake_server,
        user_id=uid,
        agent_id=None,
        source=None,
        model=None,
        window="all",
        query="claude",
        limit=20,
        offset=0,
        timezone="Asia/Shanghai",
    )
    assert led["total"] == 2
    assert all("claude" in r["model"] for r in led["items"])

    sess = build_usage_sessions(
        fake_server,
        user_id=uid,
        agent_id=None,
        source=None,
        model=None,
        window="all",
        sort_by="tokens",
        query=None,
        limit=20,
        timezone="Asia/Shanghai",
    )
    assert sess["kpis"]["total_sessions"] == 2
    assert sess["kpis"]["total_tool_calls"] == 1
    assert sess["tools"][0]["name"] == "bash"
    assert sess["tools"][0]["avg_duration_ms"] == 1250
    assert "heatmap" not in sess
    assert "shape_distribution" not in sess
    assert "tool_trend_8w" not in sess

    ctx = build_usage_context(
        fake_server,
        user_id=uid,
        agent_id=None,
        window="all",
        timezone="Asia/Shanghai",
    )
    assert len(ctx["experts"]) == 2
    live_ctx = next(a for a in ctx["experts"] if a["agent_id"] == "a-live")
    assert live_ctx["compactions"] >= 1
    assert live_ctx["score"] >= 0
    assert len(ctx["sessions"]) >= 1
    pool.close()


def test_usage_context_marks_compaction_on_first_or_trailing_turn(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "usage_first.db")
    run_migrations(pool)
    users = UserRepo(pool)
    agents = AgentRepo(pool)
    usage = UsageRepo(pool)
    threads = ThreadRepo(pool)
    traj = TrajectoryEventRepo(pool)

    uid = users.create(username="bob", password_hash="hash", role="user")
    agents.create(agent_id="a1", name="Agent 1", user_id=uid)
    now = int(time.time())
    t1 = now - 20
    t2 = now - 10
    threads.insert(
        thread_id="thr-first",
        agent_id="a1",
        user_id=uid,
        channel_type="web",
        session_key="web:thr-first",
        title="first turn compact",
    )
    usage.record(
        agent_id="a1",
        user_id=uid,
        thread_id="thr-first",
        model="openai/gpt-4o",
        input_tokens=10_000,
        output_tokens=200,
        source="web",
        ts=t1,
    )
    usage.record(
        agent_id="a1",
        user_id=uid,
        thread_id="thr-first",
        model="openai/gpt-4o",
        input_tokens=12_000,
        output_tokens=200,
        source="web",
        ts=t2,
    )
    # Compaction during turn 0 AND after the last turn.
    traj.append(
        TrajectoryEvent(
            event_id="ev-c0",
            agent_id="a1",
            thread_id="thr-first",
            seq=1,
            ts=float(t1 - 1),
            kind="compacted",
            turn_id="turn-1",
            request_seq=1,
            is_error=False,
            summary="compacted",
            payload={"summary": "compacted"},
        )
    )
    traj.append(
        TrajectoryEvent(
            event_id="ev-c-end",
            agent_id="a1",
            thread_id="thr-first",
            seq=2,
            ts=float(t2 + 5),
            kind="compacted",
            turn_id="turn-2",
            request_seq=2,
            is_error=False,
            summary="compacted",
            payload={"summary": "compacted"},
        )
    )
    fake_server = SimpleNamespace(
        services=SimpleNamespace(
            usage_repo=usage,
            agent_repo=agents,
            user_repo=users,
            thread_repo=threads,
            trajectory_event_repo=traj,
        )
    )
    ctx = build_usage_context(
        fake_server,
        user_id=uid,
        agent_id=None,
        window="all",
        timezone="Asia/Shanghai",
    )
    session = next(s for s in ctx["sessions"] if s["thread_id"] == "thr-first")
    assert session["compactions"] == 2
    assert session["compaction_indices"] == [0, 1]
    pool.close()
