"""Unit tests for team and background LLM usage accounting (#1890, #3240)."""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from octop.infra.agents.manager import AgentManager
from octop.infra.agents.teams.team_manager import TeamManager
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.usage import UsageRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.utils.llm_text import ainvoke_text_with_message


@dataclass(frozen=True)
class _FakeAuxEvent:
    source: str
    model_ref: str
    usage: dict[str, int]
    response_model: str = ""
    thread_id: str = ""


def test_agent_manager_aux_usage_callback_records_background_source(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "aux.db")
    run_migrations(pool)
    users = UserRepo(pool)
    agents = AgentRepo(pool)
    usage = UsageRepo(pool)

    uid = users.create(username="alice", password_hash="hash", role="user")
    agents.create(agent_id="agt-1", user_id=uid, name="Helper")
    row = agents.get("agt-1")
    assert row is not None

    fake_mgr = SimpleNamespace(_repos=SimpleNamespace(usage_repo=usage))
    callback = AgentManager._make_aux_usage_callback(fake_mgr, row)  # type: ignore[arg-type]

    callback(
        _FakeAuxEvent(
            source="memory_extract",
            model_ref="openai/gpt-4.1-mini",
            response_model="gpt-4.1-mini",
            usage={"input_tokens": 320, "output_tokens": 80, "total_tokens": 400},
            thread_id="thr-mem-1",
        )
    )

    rows = usage.list_detail(user_id=uid, window="all")
    assert len(rows) == 1
    assert rows[0].source == "memory_extract"
    assert rows[0].model == "gpt-4.1-mini"
    assert rows[0].input_tokens == 320
    assert rows[0].output_tokens == 80
    assert rows[0].thread_id == "thr-mem-1"
    pool.close()


@pytest.mark.asyncio
async def test_ainvoke_text_with_message_preserves_raw_usage_metadata() -> None:
    raw_msg = SimpleNamespace(
        content="<think>internal</think>Hello there!",
        usage_metadata={"input_tokens": 120, "output_tokens": 25, "total_tokens": 145},
    )

    class _FakeLLM:
        async def ainvoke(self, messages: list[Any]) -> Any:
            return raw_msg

    text, returned = await ainvoke_text_with_message(_FakeLLM(), [], timeout=5.0)
    assert text == "Hello there!"
    assert returned is raw_msg


@pytest.mark.asyncio
async def test_team_manager_records_team_source_usage(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "team.db")
    run_migrations(pool)
    users = UserRepo(pool)
    agents = AgentRepo(pool)
    usage = UsageRepo(pool)

    uid = users.create(username="bob", password_hash="hash", role="user")
    agents.create(agent_id="speaker-1", user_id=uid, name="Analyst")
    speaker_row = agents.get("speaker-1")

    async def _fake_stream(*_args: Any, **_kwargs: Any) -> AsyncIterator[dict[str, Any]]:
        yield {"type": "token", "content": "Team reply"}
        yield {
            "type": "usage",
            "usage": {
                "input_tokens": 500,
                "output_tokens": 100,
                "cache_read_tokens": 200,
                "model": "anthropic/claude-sonnet-4-6",
                "model_calls": 2,
            },
        }
        yield {"type": "done"}

    fake_agent = SimpleNamespace(
        config=SimpleNamespace(default_model="anthropic/claude-sonnet-4-6"),
    )
    fake_agent_manager = SimpleNamespace(
        get_row=lambda aid: speaker_row if aid == "speaker-1" else None,
        get_agent=lambda aid: fake_agent if aid == "speaker-1" else None,
        stream=lambda *_a, **_kw: _fake_stream(),
    )
    fake_thread_registry = SimpleNamespace(
        get_thread=lambda tid: SimpleNamespace(
            thread_id=tid,
            user_id=uid,
            model_ref="anthropic/claude-sonnet-4-6",
            agent_id="host-1",
        )
    )
    tm = TeamManager(
        agent_manager=fake_agent_manager,  # type: ignore[arg-type]
        thread_registry=fake_thread_registry,  # type: ignore[arg-type]
        user_repo=users,
        usage_repo=usage,
    )

    async def _noop_async(*_a: Any, **_kw: Any) -> None:
        return None

    tm._defer_member_wall = lambda *_a, **_kw: False  # type: ignore[method-assign]
    tm._pin_room_turn = lambda *_a, **_kw: "turn-1"  # type: ignore[method-assign]
    tm._prepare_member_request = _noop_async  # type: ignore[method-assign]
    tm._relay_chunk = _noop_async  # type: ignore[method-assign]
    tm._thread_is_watched = lambda *_a, **_kw: False  # type: ignore[method-assign]
    tm._clear_live_member = _noop_async  # type: ignore[method-assign]
    tm._release_room_turn = lambda *_a, **_kw: None  # type: ignore[method-assign]

    res = await tm.stream_peer_to_room(
        {"user_id": str(uid), "thread_id": "member-1", "message": "Hi"},
        room_thread_id="room-1",
        speaker_id="speaker-1",
    )
    assert res["stream_text"] == "Team reply"

    rows = usage.list_detail(user_id=uid, window="all")
    assert len(rows) == 1
    assert rows[0].source == "team"
    assert rows[0].agent_id == "speaker-1"
    assert rows[0].thread_id == "room-1"
    assert rows[0].input_tokens == 500
    assert rows[0].output_tokens == 100
    assert rows[0].cache_read_tokens == 200
    assert rows[0].model_calls == 1
    pool.close()
