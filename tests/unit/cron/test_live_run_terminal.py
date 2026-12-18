"""A scheduled run must close the open conversation even when delivery fails."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from octop.infra.cron.delivery import CronDeliveryCommand
from octop.infra.cron.live_run import deliver_tracked
from octop.infra.gateway.session_execution import SessionExecutionRegistry


def _command() -> CronDeliveryCommand:
    return CronDeliveryCommand(
        cron_id="c8TVKHC",
        cron_name="日报",
        agent_id="ETYE0Z",
        user_id=1,
        session_key="sk",
        prompt="播报",
        fresh_thread=False,
        task_type="agent",
        model=None,
        mcp_servers=(),
    )


class _Repo:
    def __init__(self) -> None:
        self.finished: dict[str, Any] | None = None

    def open(self, **_kwargs: Any) -> None:
        return None

    def attach(self, *_args: Any, **_kwargs: Any) -> None:
        return None

    def finish(self, _run_id: str, **kwargs: Any) -> None:
        self.finished = kwargs


@pytest.mark.asyncio
async def test_channel_failure_still_ends_the_dashboard_turn(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    frames: list[dict[str, Any]] = []
    idle: list[str] = []

    async def _push(thread_id: str, frame: dict[str, Any]) -> None:
        frames.append({"thread_id": thread_id, **frame})

    def _idle(thread_id: str) -> None:
        idle.append(thread_id)

    session = SimpleNamespace(thread_id="thr_01M8NWARVJKGHCYFT19W1SQM76", user_id=1)
    repo = _Repo()
    hub = SimpleNamespace(
        mark_turn_active=lambda _thread_id: None,
        mark_turn_idle=_idle,
        push_to_thread=_push,
    )
    service = SimpleNamespace(
        _run_repo=lambda: repo,
        _repos=SimpleNamespace(user_repo=None),
        _gateway=SimpleNamespace(ws_hub=hub),
    )

    async def _prepare(_service: Any, _command: CronDeliveryCommand) -> Any:
        return session

    async def _run_agent(*_args: Any, **_kwargs: Any) -> str:
        raise RuntimeError("WeChat API error: ret=-14, errmsg=session timeout")

    monkeypatch.setattr("octop.infra.cron.live_run._prepare_session", _prepare)
    monkeypatch.setattr("octop.infra.cron.live_run._run_agent", _run_agent)

    registry = SessionExecutionRegistry()
    with pytest.raises(RuntimeError, match="session timeout"):
        await deliver_tracked(service, _command(), registry)

    assert registry.snapshot(session.thread_id)["phase"] == "idle"
    assert idle == [session.thread_id]
    types = [frame["type"] for frame in frames]
    assert types == ["turn_status", "error", "done", "turn_status"]
    assert frames[0]["active"] is True
    assert frames[-1]["active"] is False
    assert "session timeout" in str(frames[1]["message"])
    assert repo.finished is not None
    assert repo.finished["status"] == "failed"


@pytest.mark.asyncio
async def test_script_run_records_stdout(monkeypatch: pytest.MonkeyPatch) -> None:
    session = SimpleNamespace(thread_id="thr_disk", user_id=1)
    repo = _Repo()
    hub = SimpleNamespace(
        mark_turn_active=lambda _thread_id: None,
        mark_turn_idle=lambda _thread_id: None,
        push_to_thread=lambda *_args, **_kwargs: _async_none(),
    )

    async def _run_in_session(_agent_id: str, _session_key: str, operation: Any) -> None:
        await operation()

    async def _script(_command: CronDeliveryCommand, _session: Any) -> str:
        return "📊 磁盘空间日报\n剩余: 10 GB"

    service = SimpleNamespace(
        _run_repo=lambda: repo,
        _repos=SimpleNamespace(user_repo=None),
        _gateway=SimpleNamespace(
            ws_hub=hub,
            steer=None,
            thread_registry=SimpleNamespace(get_thread=lambda _thread_id: None),
            run_in_session=_run_in_session,
        ),
        _deliver_script=_script,
        _run_session_key=lambda _command: ("sk", None),
    )

    async def _prepare(_service: Any, _command: CronDeliveryCommand) -> Any:
        return session

    monkeypatch.setattr("octop.infra.cron.live_run._prepare_session", _prepare)
    command = CronDeliveryCommand(
        cron_id="cPD9Z3E",
        cron_name="每日磁盘空间检查",
        agent_id="ETYE0Z",
        user_id=1,
        session_key="sk",
        prompt="print('disk')",
        fresh_thread=False,
        task_type="script",
        model=None,
        mcp_servers=(),
        script_lang="python",
        script_source="inline",
    )
    await deliver_tracked(service, command, SessionExecutionRegistry())
    assert repo.finished is not None
    assert repo.finished["status"] == "succeeded"
    assert repo.finished["summary"] == "📊 磁盘空间日报\n剩余: 10 GB"


async def _async_none() -> None:
    return None
