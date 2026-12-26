"""#2384: the tracked cron route must not expose ordinary tool preambles."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Iterator
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from octop.infra.cron.delivery import CronDeliveryCommand, CronDeliveryService
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.cron_runs import CronRunRepo
from octop.infra.db.repos.sessions import SessionRepo
from octop.infra.db.repos.thread_messages import ThreadMessageRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.gateway.session_execution import SessionExecutionRegistry
from octop.infra.gateway.threads import ThreadRegistry

ACTIVE = "thr_active"
ISOLATED = "thr_cron_isolated"
PREAMBLE = "Preparing the ordinary tool. "
TEAM_NARRATION = "Handing off to the team. "
FINAL = "晚间中文摘要。"
PENDING = "pending-cron-2384"


@pytest.fixture
def cron_db(tmp_path: Path) -> Iterator[SqlitePool]:
    db = SqlitePool(tmp_path / "octop.db")
    try:
        run_migrations(db)
        UserRepo(db).create(username="cron-user", password_hash="h", role="user")
        AgentRepo(db).create(agent_id="a1", user_id=1, name="bot")
        yield db
    finally:
        db.close()


@pytest.mark.parametrize(
    ("case", "token_type", "tracked"),
    [
        ("ordinary_tool", "token", True),
        ("ordinary_tool", "delta", True),
        ("approval_resume", "token", True),
        ("team_dispatch", "token", True),
        ("no_tool", "token", True),
        ("ordinary_tool", "token", False),
        ("team_dispatch", "token", False),
    ],
    ids=[
        "ordinary-token",
        "ordinary-delta",
        "approval-resume",
        "ask-agent",
        "no-tool",
        "fallback-ordinary",
        "fallback-ask-agent",
    ],
)
@pytest.mark.asyncio
async def test_tracked_cron_discards_only_ordinary_tool_preamble(
    cron_db: SqlitePool, case: str, token_type: str, tracked: bool
) -> None:
    active_turn = case == "approval_resume"
    cron_thread = ISOLATED if active_turn else ACTIVE
    channel = ThreadRegistry.CHANNEL_DASHBOARD if active_turn else "weixin"
    session_key = f"a1:{channel}:1:dm"
    thread_repo = ThreadRepo(cron_db)
    session_repo = SessionRepo(cron_db)
    for thread_id in (ACTIVE, ISOLATED):
        thread_repo.insert(
            thread_id=thread_id,
            agent_id="a1",
            user_id=1,
            channel_type=channel,
            session_key=session_key,
        )
    session_repo.upsert(
        session_key=session_key,
        agent_id="a1",
        user_id=1,
        channel_type=channel,
        chat_type=ThreadRegistry.CHAT_TYPE_DM,
        thread_id=ACTIVE,
    )
    session = session_repo.get(session_key)
    assert session is not None

    registry = SessionExecutionRegistry()
    frames: list[tuple[str, dict[str, Any]]] = []
    partials: list[str] = []
    approval_state: list[dict[str, Any]] = []
    approval_submitted: list[bool] = []
    decisions = [{"type": "approve"}]

    def submit_approval() -> None:
        approval_submitted.append(registry.submit(PENDING, decisions))

    async def publish(thread_id: str, frame: dict[str, Any]) -> None:
        frames.append((thread_id, frame))
        if frame["type"] == "token":
            partials.append(registry.snapshot(thread_id)["partial_text"])
        if frame["type"] == "hitl_required":
            approval_state.append(registry.snapshot(thread_id))
            # Let the real waiter park before submitting the UI decision.
            asyncio.get_running_loop().call_soon(submit_approval)

    async def locked(_agent_id: str, _session_key: str, operation: Any) -> None:
        await operation()

    tool_name = "ask_agent" if case == "team_dispatch" else "current_time"
    preamble = TEAM_NARRATION if case == "team_dispatch" else PREAMBLE
    expected = TEAM_NARRATION + FINAL if case == "team_dispatch" else FINAL
    human = HumanMessage(id="human", content="日报")
    plan = AIMessage(
        id="plan",
        content=TEAM_NARRATION if case == "team_dispatch" else "",
        tool_calls=[{"name": tool_name, "id": "call-1", "args": {}}],
    )
    tool = ToolMessage(id="result", content="ok", name=tool_name, tool_call_id="call-1")
    final = AIMessage(id="final", content=FINAL)
    approval = {"action_requests": [{"name": tool_name, "args": {}}]}

    async def finish() -> AsyncIterator[dict[str, Any]]:
        messages = [human, final] if case == "no_tool" else [human, plan, tool, final]
        if case != "no_tool":
            yield {"type": "tool_result", "messages": [tool]}
        yield {"type": token_type, "content": FINAL}
        yield {"type": "state_snapshot", "data": {"messages": messages}}

    async def stream(_agent_id: str, request: dict[str, Any]) -> AsyncIterator[dict[str, Any]]:
        assert request["messages"][0].content == "日报"
        if case != "no_tool":
            yield {"type": token_type, "content": preamble}
            yield {"type": "tool_call_chunk", "name": tool_name, "id": "call-1", "index": 0}
        if case == "approval_resume":
            yield {"type": "hitl_required", "request": approval}
            return
        async for event in finish():
            yield event

    resumed: list[tuple[str, str, list[dict[str, Any]]]] = []

    async def resume(
        agent_id: str, thread_id: str, replies: list[dict[str, Any]]
    ) -> AsyncIterator[dict[str, Any]]:
        resumed.append((agent_id, thread_id, replies))
        async for event in finish():
            yield event

    manager = MagicMock()
    manager.stream = stream
    manager.resume_hitl = resume
    manager.get_row.return_value = None
    manager.merge_turn_mcp_servers.return_value = None
    manager.providers = None
    manager.default_knowledge_base_ids.return_value = []

    binding = MagicMock()
    binding.get_session.side_effect = session_repo.get
    binding.latest_active_thread.return_value = thread_repo.get(ACTIVE)
    binding.get_bound_thread_id.return_value = ACTIVE
    binding.create_thread.return_value = ISOLATED
    binding.rebind = AsyncMock()
    binding.reset_by_session_key = AsyncMock()
    coordinator = MagicMock()
    coordinator.register_from_request.return_value = SimpleNamespace(
        pending_id=PENDING, action_requests=approval["action_requests"]
    )
    hub = SimpleNamespace(
        is_turn_active=lambda thread_id: active_turn and thread_id == ACTIVE,
        push_to_thread=publish,
    )
    gateway = SimpleNamespace(
        session_executions=registry if tracked else None,
        thread_registry=binding,
        ws_hub=hub,
        require_session=lambda _agent_id, key: session_repo.get(key),
        run_in_session=locked,
        push_session_text=AsyncMock(),
        notify_dashboard_push=AsyncMock(),
        processor=SimpleNamespace(hitl_coordinator=coordinator),
    )
    runs = CronRunRepo(cron_db)
    history = ThreadMessageRepo(cron_db)
    repos = SimpleNamespace(
        cron_run_repo=runs,
        thread_message_repo=history,
        user_repo=UserRepo(cron_db),
        knowledge_repo=SimpleNamespace(list_visible=lambda _uid: []),
    )
    service = CronDeliveryService(
        gateway=gateway,  # type: ignore[arg-type]
        agent_manager=manager,
        repos=repos,  # type: ignore[arg-type]
    )
    command = CronDeliveryCommand(
        cron_id="cron-2384",
        cron_name="日报",
        agent_id="a1",
        user_id=1,
        session_key=session_key,
        prompt="日报",
        fresh_thread=False,
        task_type="agent",
        model=None,
        mcp_servers=(),
    )
    await asyncio.wait_for(service.deliver(command), timeout=5)

    assert binding.create_thread.call_count == int(active_turn)
    binding.rebind.assert_not_awaited()
    binding.reset_by_session_key.assert_not_awaited()
    assert session_repo.get(session_key) == session
    assert {thread_id for thread_id, _frame in frames} == ({cron_thread} if tracked else set())
    assert registry.snapshot(cron_thread)["phase"] == "idle"
    gateway.push_session_text.assert_awaited_once()
    assert gateway.push_session_text.await_args.args[0].thread_id == cron_thread

    if case == "approval_resume":
        assert [
            frame["request"]["pending_id"]
            for _, frame in frames
            if frame["type"] == "hitl_required"
        ] == [PENDING]
        assert approval_submitted == [True]
        assert approval_state[0]["phase"] == "waiting_approval"
        assert resumed == [("a1", cron_thread, decisions)]
        coordinator.store.mark_resolved.assert_called_once_with(PENDING, "approved")
    else:
        assert not approval_state
        assert not resumed

    rows, _ = history.page(cron_thread, limit=20)
    by_id = {row.message_id: row for row in rows}
    assert FINAL in by_id["final"].message_json
    if case != "no_tool":
        assert "call-1" in by_id["plan"].message_json
        assert "call-1" in by_id["result"].message_json

    expected_ids = ["human", "final"] if case == "no_tool" else ["human", "plan", "result", "final"]
    assert gateway.push_session_text.await_args.args[1] == expected
    assert not any(PREAMBLE in row.message_json for row in rows)
    assert [row.message_id for row in rows] == expected_ids
    if tracked:
        (run,) = runs.list_for_cron(command.cron_id)
        assert (run.thread_id, run.status, run.summary) == (cron_thread, "succeeded", expected)
        assert (
            "".join(frame["content"] for _, frame in frames if frame["type"] == "token") == expected
        )
        assert partials[-1] == expected
        assert not any(PREAMBLE in state["partial_text"] for state in approval_state)
    else:
        assert runs.list_for_cron(command.cron_id) == []
