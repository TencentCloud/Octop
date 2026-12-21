"""Targeted tests for PR 5A Cron reliability (#1443, #2610, #3200, #3045, #3001)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, create_autospec

import pytest
from click.testing import CliRunner

from octop.api.routers.cron import CronCreateBody
from octop.cli.commands.cron import cron as cron_cli
from octop.infra.agents.providers.store import ProviderStore
from octop.infra.connectors.gateway.agently_watch import AgentlyWatchManager
from octop.infra.cron.delivery import CronDeliveryCommand, CronDeliveryService
from octop.infra.cron.manager import CronManager
from octop.infra.db.repos.threads import ThreadRow


def test_cron_create_body_defaults_task_type_to_agent() -> None:
    """#1443: CronCreateBody defaults task_type to 'agent'."""
    body = CronCreateBody(trigger="interval:3600", prompt="check status")
    assert body.task_type == "agent"


def test_cron_cli_create_catches_value_error_without_traceback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """#3045: CLI turns ValueError into ClickException (exit 1 like agent/chats, no traceback)."""
    monkeypatch.setattr("octop.cli.commands.cron.require_agent", lambda aid: "agent_1")
    monkeypatch.setattr(
        "octop.cli.support.offline_ops.resolve_cron_user_id",
        lambda aid, u: 1,
    )

    def _raise_value_error(**kwargs: object) -> dict[str, object]:
        raise ValueError("prompt cannot be empty")

    monkeypatch.setattr(
        "octop.cli.support.offline_ops.create_cron_offline",
        _raise_value_error,
    )

    runner = CliRunner()
    result = runner.invoke(
        cron_cli,
        ["create", "--agent", "agent_1", "--trigger", "interval:60", "--prompt", ""],
    )
    assert result.exit_code == 1
    assert "prompt cannot be empty" in result.output
    assert "Traceback" not in result.output


@pytest.mark.asyncio
async def test_cron_delivery_validates_and_falls_back_stale_or_disallowed_model() -> None:
    """#2610: Stale or disallowed command.model falls back to an allowed usable model."""
    # autospec of the real store: an attribute that does not exist on
    # ``ProviderStore`` (e.g. ``list_resolved_models``) raises instead of
    # silently returning a MagicMock, so the dead-code trap cannot recur.
    providers = create_autospec(ProviderStore, instance=True)
    providers.is_model_ref_usable.side_effect = lambda ref: (
        ref
        in {
            "prov/disallowed",
            "prov/allowed-fallback",
        }
    )
    providers.resolve_explicit_default_model.return_value = "prov/disallowed"
    providers.list_auto_route_candidates.return_value = [
        SimpleNamespace(ref="prov/disallowed"),
        SimpleNamespace(ref="prov/allowed-fallback"),
    ]
    with pytest.raises(AttributeError):
        providers.list_resolved_models  # noqa: B018

    agent_manager = MagicMock()
    agent_manager.providers = providers
    agent_manager.get_row.return_value = SimpleNamespace(default_model="prov/disallowed")
    agent_manager.get_config.return_value = {}
    agent_manager.model_ref_allowed_for_user.side_effect = lambda uid, ref: (
        ref == "prov/allowed-fallback"
    )
    agent_manager.is_auto_route_model_available.return_value = True
    agent_manager.resolve_fallback_model_ref.return_value = "prov/disallowed"
    agent_manager.default_mcp_servers.return_value = []
    agent_manager.merge_turn_mcp_servers.return_value = []
    agent_manager.default_knowledge_base_ids.return_value = []

    repos = MagicMock()
    repos.user_repo.get.return_value = SimpleNamespace(
        role="user",
        locale="en",
        preferences_json='{"preferred_model": "prov/deleted"}',
    )
    repos.knowledge_repo.list_visible.return_value = []

    svc = CronDeliveryService(
        gateway=MagicMock(),
        agent_manager=agent_manager,
        repos=repos,
    )
    cmd = CronDeliveryCommand(
        cron_id="cron_1",
        cron_name="daily",
        agent_id="agent_1",
        user_id=7,
        session_key="agent_1:dashboard:7",
        prompt="summarize",
        task_type="agent",
        fresh_thread=False,
        model="prov/deleted",
        mcp_servers=(),
    )
    session = SimpleNamespace(
        thread_id="thr_1",
        user_id=7,
        channel_type="dashboard",
    )

    req = await svc._build_agent_request(cmd, session)  # type: ignore[arg-type]
    assert req["model"] == "prov/allowed-fallback"


@pytest.mark.asyncio
async def test_cron_delivery_fails_closed_when_no_authorized_model() -> None:
    """#2610/#3200: never hand ``None`` to the harness and run on the baked default."""
    providers = create_autospec(ProviderStore, instance=True)
    providers.is_model_ref_usable.side_effect = lambda ref: ref == "prov/restricted"
    providers.resolve_explicit_default_model.return_value = "prov/restricted"
    providers.list_auto_route_candidates.return_value = [SimpleNamespace(ref="prov/restricted")]

    agent_manager = MagicMock()
    agent_manager.providers = providers
    agent_manager.get_row.return_value = SimpleNamespace(default_model="prov/restricted")
    agent_manager.get_config.return_value = {}
    agent_manager.model_ref_allowed_for_user.return_value = False  # no grants at all
    agent_manager.is_auto_route_model_available.return_value = True
    agent_manager.resolve_fallback_model_ref.return_value = None
    agent_manager.default_mcp_servers.return_value = []
    agent_manager.default_knowledge_base_ids.return_value = []

    repos = MagicMock()
    repos.user_repo.get.return_value = SimpleNamespace(
        role="user", locale="en", preferences_json=None
    )
    svc = CronDeliveryService(gateway=MagicMock(), agent_manager=agent_manager, repos=repos)
    cmd = CronDeliveryCommand(
        cron_id="cron_1",
        cron_name="daily",
        agent_id="agent_1",
        user_id=7,
        session_key="agent_1:dashboard:7",
        prompt="summarize",
        task_type="agent",
        fresh_thread=False,
        model=None,
        mcp_servers=(),
    )
    session = SimpleNamespace(thread_id="thr_1", user_id=7, channel_type="dashboard")

    with pytest.raises(RuntimeError, match="no authorized and available model"):
        await svc._build_agent_request(cmd, session)  # type: ignore[arg-type]


def _thread(thread_id: str) -> ThreadRow:
    return ThreadRow(
        id=1,
        thread_id=thread_id,
        agent_id="agent_1",
        user_id=7,
        session_key="agent_1:dashboard:7",
        channel_type="dashboard",
        title="Live chat",
        created_at=1,
        last_active=10,
    )


@pytest.mark.asyncio
async def test_bind_latest_thread_isolates_without_moving_session_pointer() -> None:
    """#3200: an active turn gets an isolated thread; ``sessions.thread_id`` is untouched."""
    registry = MagicMock()
    registry.latest_active_thread.return_value = _thread("thr_live")
    registry.get_bound_thread_id.return_value = "thr_live"
    registry.get_session.return_value = SimpleNamespace(
        agent_id="agent_1", user_id=7, channel_type="dashboard"
    )
    registry.create_thread.return_value = "thr_cron"
    registry.reset_by_session_key = AsyncMock()
    registry.rebind = AsyncMock()

    ws_hub = MagicMock()
    ws_hub.is_turn_active.side_effect = lambda tid: tid == "thr_live"
    gateway = SimpleNamespace(thread_registry=registry, ws_hub=ws_hub)
    svc = CronDeliveryService(
        gateway=gateway,  # type: ignore[arg-type]
        agent_manager=MagicMock(),
        repos=MagicMock(),
    )

    isolated = await svc._bind_latest_thread("agent_1:dashboard:7")
    assert isolated == "thr_cron"
    registry.create_thread.assert_called_once()
    registry.reset_by_session_key.assert_not_awaited()
    registry.rebind.assert_not_awaited()

    # Idle thread: normal rebind behaviour, no isolation.
    registry.create_thread.reset_mock()
    registry.get_bound_thread_id.return_value = "thr_older"
    ws_hub.is_turn_active.side_effect = lambda tid: False
    assert await svc._bind_latest_thread("agent_1:dashboard:7") is None
    registry.create_thread.assert_not_called()
    registry.rebind.assert_awaited_once()


@pytest.mark.asyncio
async def test_live_run_prepare_session_uses_isolated_thread_when_active() -> None:
    """Tracked cron delivery must honor the isolated thread returned by ``_bind_latest_thread``."""
    from dataclasses import dataclass

    from octop.infra.cron.live_run import _prepare_session

    @dataclass(frozen=True)
    class _FakeSession:
        agent_id: str
        user_id: int
        channel_type: str
        session_key: str
        thread_id: str

    base_session = _FakeSession(
        agent_id="agent_1",
        user_id=7,
        channel_type="dashboard",
        session_key="agent_1:dashboard:7",
        thread_id="thr_live",
    )
    registry = MagicMock()
    registry.get_session.return_value = base_session
    registry.latest_active_thread.return_value = _thread("thr_live")
    registry.get_bound_thread_id.return_value = "thr_live"
    registry.create_thread.return_value = "thr_cron_isolated"
    registry.rebind = AsyncMock()
    registry.reset_by_session_key = AsyncMock()

    ws_hub = MagicMock()
    ws_hub.is_turn_active.side_effect = lambda tid: tid == "thr_live"

    async def _run_in_session(_agent_id: str, _session_key: str, fn: Any) -> Any:
        return await fn()

    gateway = SimpleNamespace(
        thread_registry=registry,
        ws_hub=ws_hub,
        require_session=lambda _agent_id, _session_key: base_session,
        run_in_session=_run_in_session,
    )
    svc = CronDeliveryService(
        gateway=gateway,  # type: ignore[arg-type]
        agent_manager=MagicMock(),
        repos=MagicMock(),
    )
    cmd = CronDeliveryCommand(
        cron_id="cron_1",
        cron_name="daily",
        agent_id="agent_1",
        user_id=7,
        session_key="agent_1:dashboard:7",
        prompt="hi",
        fresh_thread=False,
        task_type="agent",
        model=None,
        mcp_servers=(),
    )

    prepared = await _prepare_session(svc, cmd)
    assert prepared.thread_id == "thr_cron_isolated"
    assert base_session.thread_id == "thr_live"
    registry.reset_by_session_key.assert_not_awaited()
    registry.rebind.assert_not_awaited()


@pytest.mark.asyncio
async def test_cron_manager_mutates_mail_watch_inside_lock_and_waits_outside() -> None:
    """#3001: registry mutation holds ``_lock``; only the await on cancelled tasks leaves it."""
    mgr = CronManager.__new__(CronManager)
    mgr._lock = asyncio.Lock()
    mgr._scheduled_spec = {"c1": "agently:inst1"}
    mgr._system_job_ids = set()
    mgr._scheduler = MagicMock()
    mgr._scheduler.get_job.return_value = None
    mgr._scheduler.get_jobs.return_value = []
    mgr._repos = MagicMock()
    mgr._repos.cron_repo.list_all.return_value = []

    detach_locked: list[bool] = []
    wait_locked: list[bool] = []

    def _detach(cid: str) -> list[asyncio.Task[None]]:
        detach_locked.append(mgr._lock.locked())
        return []

    def _detach_all() -> list[asyncio.Task[None]]:
        detach_locked.append(mgr._lock.locked())
        return []

    async def _wait(tasks: list[asyncio.Task[None]]) -> None:
        wait_locked.append(mgr._lock.locked())

    mgr._mail_watch = SimpleNamespace(  # type: ignore[assignment]
        detach=_detach,
        detach_all=_detach_all,
        detach_instance=lambda iid: [],
        wait_cancelled=_wait,
        has_job=lambda cid: False,
    )

    await mgr.delete("c1")
    assert detach_locked == [True]
    assert wait_locked == [False]

    detach_locked.clear()
    wait_locked.clear()
    await mgr.reload_from_db()
    assert True in detach_locked
    assert wait_locked and all(flag is False for flag in wait_locked)


@pytest.mark.asyncio
async def test_agently_watch_detach_is_synchronous_and_keeps_new_subscription(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A late wait on an old listener must never remove a newer subscription."""

    async def _idle_listen(self: AgentlyWatchManager, *_a: object, **_k: object) -> None:
        await asyncio.sleep(3600)

    monkeypatch.setattr(AgentlyWatchManager, "_listen", _idle_listen)
    watch = AgentlyWatchManager()
    cb = AsyncMock()

    watch.subscribe("inst", "c1", {}, cb)
    watch.subscribe("inst", "c2", {}, cb)
    assert watch.detach("c1") == []  # c2 still listening
    assert watch.has_job("c2")

    cancelled = watch.detach("c2")
    assert len(cancelled) == 1 and not watch.has_job("c2")

    # Re-subscribe immediately (same lock section) before awaiting the old task.
    watch.subscribe("inst", "c2", {}, cb)
    await watch.wait_cancelled(cancelled)
    assert watch.has_job("c2")

    await watch.close()
    assert not watch.has_job("c2")
