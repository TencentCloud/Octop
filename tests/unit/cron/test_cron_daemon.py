"""Supervised tasks: protocol parsing, queue caps, batching."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from octop.infra.cron.daemon import (
    DaemonEvent,
    SupervisorSpec,
    SupervisorSpecError,
    SupervisorTask,
    render_batch,
    truncate,
)


def _row(**over: object) -> SimpleNamespace:
    base = {
        "cron_id": "c1",
        "name": "watch",
        "agent_id": "a1",
        "user_id": 1,
        "session_key": "agent:telegram:1:dm",
        "extra_session_keys": [],
        "prompt": "do it",
        "fresh_thread": False,
        "model": None,
        "mcp_servers": [],
        "task_type": "agent",
        "script_spec": json.dumps({"path": "watch.py"}),
        "supervisor_spec": None,
    }
    base.update(over)
    return SimpleNamespace(**base)


def _task(**over: object) -> SupervisorTask:
    return SupervisorTask(
        row=_row(**over),
        workspace_dir=MagicMock(),
        delivery_service=MagicMock(),
        cron_repo=MagicMock(),
    )


def test_spec_defaults() -> None:
    spec = SupervisorSpec.parse(None)
    assert spec.max_queue == 32
    assert spec.max_batch_chars == 200_000
    assert spec.max_event_chars == 100_000
    assert spec.max_event_age_seconds == 600


def test_spec_clamps_and_rejects() -> None:
    spec = SupervisorSpec.parse({"max_queue": 4, "restart": {"max_restarts": 3}})
    assert spec.max_queue == 4
    assert spec.max_restarts == 3
    with pytest.raises(SupervisorSpecError):
        SupervisorSpec.parse({"max_queue": 0})
    with pytest.raises(SupervisorSpecError):
        SupervisorSpec.parse({"max_batch_chars": 5})
    with pytest.raises(SupervisorSpecError):
        SupervisorSpec.parse({"restart": {"backoff_max": 9999}})


def test_truncate_keeps_head_and_tail() -> None:
    text = "A" * 100 + "B" * 100
    out = truncate(text, 50)
    assert len(out) <= 50
    assert "truncated" in out
    assert out.startswith("A")
    assert out.endswith("B")
    assert truncate("short", 50) == "short"


def test_render_batch() -> None:
    one = render_batch([DaemonEvent("e1", "hello", 0.0)])
    assert one == "hello"
    two = render_batch([DaemonEvent("e1", "a", 0.0), DaemonEvent("e2", "b", 0.0)])
    assert "--- event e1 ---" in two and "--- event e2 ---" in two


def test_queue_drops_oldest_when_full() -> None:
    task = _task(supervisor_spec=json.dumps({"max_queue": 2}))
    for i in range(4):
        task._enqueue(DaemonEvent(f"e{i}", "x" * 10, 0.0))
    assert [e.event_id for e in task._queue] == ["e2", "e3"]
    assert task._dropped == 2


def test_queue_bytes_cap() -> None:
    spec = json.dumps({"max_queue": 10, "max_queue_bytes": 1024 * 1024})
    task = _task(supervisor_spec=spec)
    big = "x" * (600 * 1024)
    task._enqueue(DaemonEvent("a", big, 0.0))
    task._enqueue(DaemonEvent("b", big, 0.0))
    assert [e.event_id for e in task._queue] == ["b"]
    assert task._dropped == 1


def test_take_batch_respects_limits_and_age() -> None:
    task = _task(supervisor_spec=json.dumps({"max_batch_events": 2}))
    now = 1_000_000.0
    import time as _time

    task._queue.extend(
        [
            DaemonEvent("old", "a", now - 10_000),
            DaemonEvent("e1", "b", now),
            DaemonEvent("e2", "c", now),
        ]
    )
    task._queued_bytes = 3
    original = _time.monotonic
    _time.monotonic = lambda: now  # type: ignore[assignment]
    try:
        batch = task._take_batch()
    finally:
        _time.monotonic = original  # type: ignore[assignment]
    assert [e.event_id for e in batch] == ["e1", "e2"]
    assert task._stale == 1


@pytest.mark.asyncio
async def test_skip_event_never_queues() -> None:
    task = _task()
    task._handle_line(json.dumps({"type": "event", "id": "e1", "action": "skip"}))
    assert not task._queue
    assert task._skipped == 1


@pytest.mark.asyncio
async def test_agent_event_queues() -> None:
    task = _task()
    task._handle_line(
        json.dumps({"type": "event", "id": "e1", "action": "agent", "text": "mail"})
    )
    assert [e.event_id for e in task._queue] == ["e1"]
    assert task._queue[0].text == "mail"


@pytest.mark.asyncio
async def test_duplicate_event_is_ignored() -> None:
    task = _task()
    line = json.dumps({"type": "event", "id": "e1", "action": "agent", "text": "mail"})
    task._handle_line(line)
    task._handle_line(line)
    assert len(task._queue) == 1


@pytest.mark.asyncio
async def test_non_event_lines_are_ignored() -> None:
    task = _task()
    task._handle_line(json.dumps({"type": "log", "message": "hi"}))
    task._handle_line("not json")
    assert not task._queue


@pytest.mark.asyncio
async def test_notify_is_delivered_without_queueing() -> None:
    delivery = MagicMock()
    delivery.deliver = AsyncMock()
    task = SupervisorTask(
        row=_row(),
        workspace_dir=MagicMock(),
        delivery_service=delivery,
        cron_repo=MagicMock(),
    )
    task._handle_line(
        json.dumps({"type": "event", "id": "n1", "action": "notify", "text": "down"})
    )
    await __import__("asyncio").sleep(0)
    assert not task._queue
    assert task._notified == 1
    command = delivery.deliver.await_args.args[0]
    assert command.script_action == "text"
    assert command.script_output == "down"


@pytest.mark.asyncio
async def test_batch_delivery_uses_agent_action() -> None:
    delivery = MagicMock()
    delivery.deliver = AsyncMock()
    task = SupervisorTask(
        row=_row(),
        workspace_dir=MagicMock(),
        delivery_service=delivery,
        cron_repo=MagicMock(),
    )
    await task._deliver_batch([DaemonEvent("e1", "a", 0.0), DaemonEvent("e2", "b", 0.0)])
    command = delivery.deliver.await_args.args[0]
    assert command.script_action == "agent"
    assert "--- event e1 ---" in command.script_output
    assert command.extra_session_keys == ()
    assert task._runs == 1


def test_supervisor_trigger_is_not_schedulable() -> None:
    from octop.infra.cron.trigger import build_trigger, is_supervisor_trigger

    assert is_supervisor_trigger("supervisor")
    assert is_supervisor_trigger(" supervisor ")
    assert not is_supervisor_trigger("interval:60")
    with pytest.raises(Exception):
        build_trigger("supervisor")



@pytest.mark.asyncio
async def test_event_id_with_newline_is_dropped() -> None:
    task = _task()
    task._handle_line(
        json.dumps(
            {"type": "event", "id": "bad\nname", "action": "agent", "text": "x"}
        )
    )
    assert not task._queue



def test_supervisor_trigger_skips_mail_source() -> None:
    """Creating a supervisor job must not run the Agent Mail trigger parser."""
    from unittest.mock import MagicMock

    from octop.infra.cron.manager import CronManager

    manager = CronManager(
        gateway=MagicMock(), delivery_service=MagicMock(), repos=MagicMock()
    )
    assert manager._mail_source("supervisor", 1) is None




@pytest.mark.asyncio
async def test_event_without_action_uses_text_task_type() -> None:
    delivery = MagicMock()
    delivery.deliver = AsyncMock()
    task = SupervisorTask(
        row=_row(task_type="text"),
        workspace_dir=MagicMock(),
        delivery_service=delivery,
        cron_repo=MagicMock(),
    )
    task._handle_line(
        json.dumps({"type": "event", "id": "n1", "text": "no action here"})
    )
    await __import__("asyncio").sleep(0)
    assert not task._queue
    assert task._notified == 1


@pytest.mark.asyncio
async def test_event_without_action_uses_agent_task_type() -> None:
    task = _task(task_type="agent")
    task._handle_line(
        json.dumps({"type": "event", "id": "e1", "text": "no action here"})
    )
    assert [e.event_id for e in task._queue] == ["e1"]


@pytest.mark.asyncio
async def test_explicit_invalid_action_is_still_rejected() -> None:
    task = _task(task_type="text")
    task._handle_line(
        json.dumps({"type": "event", "id": "e1", "action": "nope", "text": "x"})
    )
    assert not task._queue
    assert task._notified == 0



def test_log_lines_are_kept_and_never_trigger() -> None:
    task = _task()
    task._handle_line(
        json.dumps({"type": "log", "level": "warn", "message": "reconnect"})
    )
    assert not task._queue
    assert len(task._logs) == 1
    assert task._logs[0]["level"] == "warning"
    assert task._logs[0]["message"] == "reconnect"


def test_log_message_is_truncated_and_level_normalized() -> None:
    task = _task()
    task._handle_line(
        json.dumps({"type": "log", "level": "bogus", "message": "x" * 1000})
    )
    assert task._logs[0]["level"] == "info"
    assert len(task._logs[0]["message"]) <= 300


def test_log_ring_buffer_is_bounded() -> None:
    task = _task()
    for index in range(120):
        task._handle_line(
            json.dumps({"type": "log", "message": f"line {index}"})
        )
    assert len(task._logs) == 100
    assert task._logs[-1]["message"] == "line 119"



def test_bare_action_line_is_an_event() -> None:
    task = _task()
    task._handle_line(json.dumps({"action": "agent", "text": "guard style"}))
    assert [e.event_id for e in task._queue] == ["auto-1"]
    assert task._queue[0].text == "guard style"


def test_bare_log_line_is_kept() -> None:
    task = _task()
    task._handle_line(json.dumps({"time": "t", "msg": "incremental pull done"}))
    assert not task._queue
    assert task._logs[-1]["message"] == "incremental pull done"


def test_auto_ids_are_unique_and_not_deduplicated() -> None:
    task = _task()
    line = json.dumps({"action": "agent", "text": "same"})
    task._handle_line(line)
    task._handle_line(line)
    assert [e.event_id for e in task._queue] == ["auto-1", "auto-2"]

