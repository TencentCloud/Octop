"""Dashboard HITL resume SSE must persist follow-up approvals in the pending store."""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from octop.api.routers.chat.routes import iter_dashboard_hitl_resume_sse
from octop.infra.gateway.hitl.coordinator import HitlChannelCoordinator


def _parse_sse_chunks(raw: str) -> list[dict[str, Any]]:
    chunks: list[dict[str, Any]] = []
    for block in raw.split("\n\n"):
        if not block.strip():
            continue
        data_line = next(
            (line[6:] for line in block.split("\n") if line.startswith("data: ")),
            None,
        )
        if data_line is None:
            continue
        chunks.append(json.loads(data_line))
    return chunks


@pytest.mark.asyncio
async def test_dashboard_hitl_resume_registers_followup_hitl_required() -> None:
    async def _resume(*_args: object, **_kwargs: object):
        yield {"type": "token", "content": "ok"}
        yield {
            "type": "hitl_required",
            "request": {
                "action_requests": [
                    {"name": "execute", "args": {"command": "ls -la /private/etc"}},
                ],
                "review_configs": [
                    {"action_name": "execute", "allowed_decisions": ["approve", "reject"]},
                ],
            },
        }

    processor = MagicMock()
    processor.iter_hitl_resume_chunks = _resume
    hitl = HitlChannelCoordinator()
    first = hitl.store.register(
        thread_id="thr-follow",
        agent_id="agent-1",
        user_id=1,
        session_key="agent-1:dashboard:1:dm",
        channel_type="dashboard",
        action_requests=[{"name": "execute", "args": {"command": "ls -la /etc"}}],
        review_configs=None,
    )

    frames: list[str] = []
    async for frame in iter_dashboard_hitl_resume_sse(
        server=object(),
        processor=processor,
        hitl_coordinator=hitl,
        agent_id="agent-1",
        thread_id="thr-follow",
        user_id=1,
        decisions=[{"type": "approve"}],
        pending=first,
        session_key="agent-1:dashboard:1:dm",
        channel_type="dashboard",
        locale="zh",
        is_disconnected=AsyncMock(return_value=False),
    ):
        frames.append(frame)

    chunks = _parse_sse_chunks("".join(frames))
    hitl_chunks = [c for c in chunks if c.get("type") == "hitl_required"]
    assert hitl_chunks
    assert chunks[-1] == {"type": "done", "hitl_paused": True}

    followup = hitl.store.resolve_pending_for_thread(
        "thr-follow",
        agent_id="agent-1",
        user_id=1,
    )
    assert followup is not None
    assert hitl_chunks[0]["request"]["pending_id"] == followup.pending_id
    assert followup.pending_id != first.pending_id
    assert followup.action_requests[0]["args"]["command"] == "ls -la /private/etc"
    assert hitl.store.get(first.pending_id) is not None
    assert hitl.store.get(first.pending_id).status == "approved"  # type: ignore[union-attr]


@pytest.mark.asyncio
async def test_dashboard_hitl_resume_wakes_team_member_without_host_resume() -> None:
    from types import SimpleNamespace

    hitl = HitlChannelCoordinator()
    pending = hitl.store.register(
        thread_id="thr-room",
        agent_id="host",
        user_id=1,
        session_key="host:dashboard:1:dm",
        channel_type="dashboard",
        action_requests=[{"name": "execute", "args": {"command": "df"}}],
        review_configs=None,
    )
    pending.resume_agent_id = "member"
    pending.resume_thread_id = "thr-room~member"
    delivered: dict[str, object] = {}

    def deliver(pending_id: str, decisions: list[dict[str, str]]) -> bool:
        delivered["id"] = pending_id
        delivered["decisions"] = decisions
        return True

    processor = SimpleNamespace(teams=SimpleNamespace(deliver_member_hitl=deliver))
    frames: list[str] = []
    async for frame in iter_dashboard_hitl_resume_sse(
        server=object(),
        processor=processor,
        hitl_coordinator=hitl,
        agent_id="host",
        thread_id="thr-room",
        user_id=1,
        decisions=[{"type": "approve"}],
        pending=pending,
        session_key="host:dashboard:1:dm",
        channel_type="dashboard",
        locale="zh",
        is_disconnected=AsyncMock(return_value=False),
    ):
        frames.append(frame)

    chunks = _parse_sse_chunks("".join(frames))
    assert chunks == [{"type": "done", "team_member_continuing": True}]
    assert delivered == {"id": pending.pending_id, "decisions": [{"type": "approve"}]}
    assert hitl.store.get(pending.pending_id) is not None
    assert hitl.store.get(pending.pending_id).status == "approved"  # type: ignore[union-attr]


@pytest.mark.asyncio
async def test_dashboard_hitl_resume_expires_when_member_job_is_gone() -> None:
    from types import SimpleNamespace

    hitl = HitlChannelCoordinator()
    pending = hitl.store.register(
        thread_id="thr-room",
        agent_id="host",
        user_id=1,
        session_key="host:dashboard:1:dm",
        channel_type="dashboard",
        action_requests=[{"name": "execute", "args": {}}],
        review_configs=None,
    )
    pending.resume_agent_id = "member"
    pending.resume_thread_id = "thr-room~member"
    processor = SimpleNamespace(
        teams=SimpleNamespace(deliver_member_hitl=lambda *_args, **_kwargs: False)
    )
    frames: list[str] = []
    async for frame in iter_dashboard_hitl_resume_sse(
        server=object(),
        processor=processor,
        hitl_coordinator=hitl,
        agent_id="host",
        thread_id="thr-room",
        user_id=1,
        decisions=[{"type": "reject"}],
        pending=pending,
        session_key="host:dashboard:1:dm",
        channel_type="dashboard",
        locale="en",
        is_disconnected=AsyncMock(return_value=False),
    ):
        frames.append(frame)

    chunks = _parse_sse_chunks("".join(frames))
    assert chunks[0]["type"] == "error"
    assert "expired" in chunks[0]["message"].lower()
    assert hitl.store.get(pending.pending_id) is not None
    assert hitl.store.get(pending.pending_id).status == "expired"  # type: ignore[union-attr]


@pytest.mark.asyncio
async def test_dashboard_hitl_resume_registers_without_prior_pending() -> None:
    async def _resume(*_args: object, **_kwargs: object):
        yield {
            "type": "hitl_required",
            "request": {
                "action_requests": [{"name": "execute", "args": {"command": "echo hi"}}],
            },
        }

    processor = MagicMock()
    processor.iter_hitl_resume_chunks = _resume
    hitl = HitlChannelCoordinator()

    async for _ in iter_dashboard_hitl_resume_sse(
        server=object(),
        processor=processor,
        hitl_coordinator=hitl,
        agent_id="agent-1",
        thread_id="thr-orphan",
        user_id=9,
        decisions=[{"type": "approve"}],
        pending=None,
        session_key="sk-orphan",
        channel_type="dashboard",
        locale="en",
        is_disconnected=AsyncMock(return_value=False),
    ):
        pass

    pending = hitl.store.resolve_pending_for_thread(
        "thr-orphan",
        agent_id="agent-1",
        user_id=9,
    )
    assert pending is not None
    assert pending.action_requests[0]["args"]["command"] == "echo hi"


@pytest.mark.asyncio
async def test_dashboard_hitl_resume_finishes_after_client_disconnect() -> None:
    completed = False

    async def _resume(*_args: object, **_kwargs: object):
        nonlocal completed
        yield {"type": "token", "content": "hidden after disconnect"}
        completed = True

    processor = MagicMock()
    processor.iter_hitl_resume_chunks = _resume
    hitl = HitlChannelCoordinator()

    frames = [
        frame
        async for frame in iter_dashboard_hitl_resume_sse(
            server=object(),
            processor=processor,
            hitl_coordinator=hitl,
            agent_id="agent-1",
            thread_id="thr-disconnected",
            user_id=9,
            decisions=[{"type": "respond", "message": "answer"}],
            pending=None,
            session_key="sk-disconnected",
            channel_type="dashboard",
            locale="en",
            is_disconnected=AsyncMock(return_value=True),
        )
    ]

    assert completed is True
    assert frames == []


@pytest.mark.asyncio
async def test_dashboard_hitl_resume_marks_pending_resolved_when_stream_errors() -> None:
    async def _resume(*_args: object, **_kwargs: object):
        raise RuntimeError("stream died")
        yield {}  # pragma: no cover

    processor = MagicMock()
    processor.iter_hitl_resume_chunks = _resume
    hitl = HitlChannelCoordinator()
    first = hitl.store.register(
        thread_id="thr-err",
        agent_id="agent-1",
        user_id=1,
        session_key="sk-err",
        channel_type="dashboard",
        action_requests=[{"name": "ask_user_question", "args": {"questions": []}}],
        review_configs=None,
    )

    frames: list[str] = []
    async for frame in iter_dashboard_hitl_resume_sse(
        server=object(),
        processor=processor,
        hitl_coordinator=hitl,
        agent_id="agent-1",
        thread_id="thr-err",
        user_id=1,
        decisions=[{"type": "respond", "message": "ok"}],
        pending=first,
        session_key="sk-err",
        channel_type="dashboard",
        locale="zh",
        is_disconnected=AsyncMock(return_value=False),
    ):
        frames.append(frame)

    chunks = _parse_sse_chunks("".join(frames))
    assert any(c.get("type") == "error" for c in chunks)
    resolved = hitl.store.get(first.pending_id)
    assert resolved is not None
    assert resolved.status == "expired"
    assert hitl.store.resolve_pending_for_thread("thr-err", agent_id="agent-1", user_id=1) is None


@pytest.mark.asyncio
async def test_dashboard_hitl_resume_deduplicates_duplicate_followup_hitl_required() -> None:
    """LangGraph astream v2 emits the same interrupt on updates + values; register once."""

    async def _resume(*_args: object, **_kwargs: object):
        req = {
            "action_requests": [
                {"name": "ask_user_question", "args": {"questions": [{"question": "Round 2?"}]}}
            ],
            "review_configs": [
                {"action_name": "ask_user_question", "allowed_decisions": ["respond"]}
            ],
        }
        yield {"type": "hitl_required", "request": dict(req)}
        yield {"type": "hitl_required", "request": dict(req)}

    processor = MagicMock()
    processor.iter_hitl_resume_chunks = _resume
    hitl = HitlChannelCoordinator()
    first = hitl.store.register(
        thread_id="thr-dup",
        agent_id="agent-1",
        user_id=1,
        session_key="sk-dup",
        channel_type="dashboard",
        action_requests=[
            {"name": "ask_user_question", "args": {"questions": [{"question": "Round 1?"}]}}
        ],
        review_configs=[{"action_name": "ask_user_question", "allowed_decisions": ["respond"]}],
    )

    frames: list[str] = []
    async for frame in iter_dashboard_hitl_resume_sse(
        server=object(),
        processor=processor,
        hitl_coordinator=hitl,
        agent_id="agent-1",
        thread_id="thr-dup",
        user_id=1,
        decisions=[{"type": "respond", "message": "Answer 1"}],
        pending=first,
        session_key="sk-dup",
        channel_type="dashboard",
        locale="zh",
        is_disconnected=AsyncMock(return_value=False),
    ):
        frames.append(frame)

    chunks = _parse_sse_chunks("".join(frames))
    hitl_chunks = [c for c in chunks if c.get("type") == "hitl_required"]
    assert len(hitl_chunks) == 1
    assert any(c.get("type") == "done" and c.get("hitl_paused") is True for c in chunks)
    pending_records = [r for r in hitl.store.bound_to_thread("thr-dup") if r.status == "pending"]
    assert len(pending_records) == 1
    assert hitl_chunks[0]["request"]["pending_id"] == pending_records[0].pending_id


@pytest.mark.asyncio
@pytest.mark.parametrize("surface", ["live_control", None])
async def test_live_control_steer_interrupts_the_run_after_an_answer(surface: str | None) -> None:
    from types import SimpleNamespace

    from octop.infra.agents.middleware.live_control import MODEL_CALLS
    from octop.infra.gateway.steer import SteerAdmitOk, SteerCoordinator

    steer = SteerCoordinator()
    steer.begin_turn("thr", user_id=1)
    steer.remember_context("thr", {"surface": surface, "mcp_servers": ["desk"]})
    steer.set_phase("thr", "hitl_paused")
    steer.end_turn("thr")

    live = surface == "live_control"
    cancelled: list[str] = []
    admitted: list[bool] = []

    async def _resume(*_args: object, **_kwargs: object):
        with MODEL_CALLS.running("thr"):
            result = steer.admit(
                "thr",
                text="use the other file",
                client_pending_id="cp",
                expected_turn_id=None,
            )
            admitted.append(isinstance(result, SteerAdmitOk))
            yield {"type": "token", "content": "before"}
            MODEL_CALLS.poke("thr")
        yield {"type": "token", "content": "after"}

    queued: list[Any] = []
    hub = SimpleNamespace(push_to_thread=AsyncMock())
    manager = SimpleNamespace(
        _queues={"octop-dashboard": object()},
        enqueue=lambda _channel, message: queued.append(message),
    )
    gateway = SimpleNamespace(steer=steer, ws_hub=hub, channel_manager=manager)
    processor = SimpleNamespace(
        iter_hitl_resume_chunks=_resume,
        cancel_agent_stream=lambda _agent, thread: cancelled.append(thread),
    )
    frames: list[str] = []
    async for frame in iter_dashboard_hitl_resume_sse(
        server=SimpleNamespace(app_runtime=SimpleNamespace(gateway=gateway)),
        processor=processor,
        hitl_coordinator=HitlChannelCoordinator(),
        agent_id="agent-1",
        thread_id="thr",
        user_id=1,
        decisions=[{"type": "respond", "message": "yes"}],
        pending=None,
        session_key="sk",
        channel_type="dashboard",
        locale="zh",
        is_disconnected=AsyncMock(return_value=False),
    ):
        frames.append(frame)

    chunks = _parse_sse_chunks("".join(frames))
    # What the stopped model call still sends is not in the checkpoint.
    assert [c["content"] for c in chunks if c["type"] == "token"] == (
        ["before"] if live else ["before", "after"]
    )
    done = chunks[-1]
    assert done == ({"type": "done", "steer_continuing": True} if live else {"type": "done"})
    assert admitted == [live]
    assert cancelled == (["thr"] if live else [])
    assert [message.text for message in queued] == (["use the other file"] if live else [])
    if live:
        assert queued[0].metadata["surface"] == "live_control"
        assert queued[0].metadata["mcp_servers"] == ["desk"]
    # Nothing keeps the thread busy after the run.
    assert not steer.is_active("thr")


def test_hitl_steer_continuation_keeps_device_target_per_thread() -> None:
    from octop.infra.gateway.steer import SteerCoordinator

    device_id = "device_" + "a" * 24
    target = {
        "token": "tok-device",
        "directory": "device-workspace",
        "execute": False,
        "device": True,
    }
    other_id = "device_" + "b" * 24
    other_target = {
        "token": "tok-other",
        "directory": "other-workspace",
        "execute": True,
        "device": True,
    }

    steer = SteerCoordinator()
    steer.begin_turn("thr-device", user_id=1)
    steer.remember_context(
        "thr-device",
        {
            "session_key": "sk-device",
            "device_id": device_id,
            "bridge_file_target": target,
            "surface": "chat",
        },
    )
    steer.set_phase("thr-device", "hitl_paused")
    steer.end_turn("thr-device")

    steer.begin_turn("thr-other", user_id=1)
    steer.remember_context(
        "thr-other",
        {"device_id": other_id, "bridge_file_target": other_target},
    )
    steer.set_phase("thr-other", "hitl_paused")
    steer.end_turn("thr-other")

    kept = steer.continuation_metadata("thr-device")
    assert kept["device_id"] == device_id
    assert kept["bridge_file_target"] == target
    assert kept["bridge_file_target"] is not target

    other = steer.continuation_metadata("thr-other")
    assert other["device_id"] == other_id
    assert other["bridge_file_target"] == other_target
    assert other["device_id"] != kept["device_id"]
    assert other["bridge_file_target"] != kept["bridge_file_target"]
    assert steer.continuation_metadata("thr-missing") == {}

    steer.begin_turn("thr-device", user_id=1)
    steer.remember_context("thr-device", {"session_key": "sk-cloud", "surface": "chat"})
    cloud = steer.continuation_metadata("thr-device")
    assert "device_id" not in cloud
    assert "bridge_file_target" not in cloud
    assert cloud.get("session_key") == "sk-cloud"

    still = steer.continuation_metadata("thr-other")
    assert still["device_id"] == other_id
    assert still["bridge_file_target"] == other_target
