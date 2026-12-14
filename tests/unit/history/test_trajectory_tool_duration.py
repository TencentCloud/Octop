"""Regression tests for trajectory tool_call duration_ms measurement (#3254)."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.trajectory_events import TrajectoryEventRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.history.trajectory.live import TrajectoryLiveBus
from octop.infra.history.trajectory.service import TrajectoryService
from octop.infra.history.trajectory.store import TrajectoryStore


def test_streaming_tool_call_measures_full_duration_without_polluting_payload(
    tmp_path: Path,
    monkeypatch: Any,
) -> None:
    pool = SqlitePool(tmp_path / "traj.db")
    run_migrations(pool)
    uid = UserRepo(pool).create(username="u1", password_hash="h", role="user")
    AgentRepo(pool).create(agent_id="a-1", user_id=uid, name="A1")
    ThreadRepo(pool).insert(
        thread_id="t-1",
        agent_id="a-1",
        user_id=uid,
        channel_type="web",
        session_key="web:1",
    )

    repo = TrajectoryEventRepo(pool)
    svc = TrajectoryService(TrajectoryStore(repo), TrajectoryLiveBus())

    now = [1000.0]
    monkeypatch.setattr(time, "time", lambda: now[0])

    # First tool_call_chunk at t=1000.0
    svc.observe_chunk(
        "a-1",
        "t-1",
        {
            "type": "tool_call_chunk",
            "id": "call-1",
            "name": "bash",
            "args": '{"cmd": "sleep 1',
            "ts": 1000.0,
        },
    )
    # Streaming argument update at t=1000.2 should NOT reset start timestamp
    now[0] = 1000.2
    svc.observe_chunk(
        "a-1",
        "t-1",
        {
            "type": "tool_call_chunk",
            "id": "call-1",
            "name": "bash",
            "args": ' && echo done"}',
            "ts": 1000.2,
        },
    )
    # Tool result arrives at t=1001.5 -> tool_duration_ms should be 1500ms (from 1000.0)
    now[0] = 1001.5
    svc.observe_chunk(
        "a-1",
        "t-1",
        {
            "type": "tool_result",
            "tool_call_id": "call-1",
            "name": "bash",
            "content": "done",
            "ts": 1001.5,
        },
    )
    svc.finish_turn("t-1")

    events = [ev for ev in repo.iter_for_export("t-1") if ev.kind == "tool"]
    assert len(events) == 1
    ev = events[0]
    assert ev.payload.get("tool_duration_ms") == 1500
    assert "_ts_start" not in ev.payload
    assert ev.payload.get("name") == "bash"
    pool.close()
