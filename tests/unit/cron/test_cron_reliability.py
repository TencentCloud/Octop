"""Targeted tests for PR 5A Cron reliability (#1443, #2610, #3200, #3045, #3001)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from click.testing import CliRunner

from octop.api.routers.cron import CronCreateBody
from octop.cli.commands.cron import cron as cron_cli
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
    """#3045: CLI converts ValueError into a friendly UsageError (exit != 0, no traceback)."""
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
    assert result.exit_code != 0
    assert "prompt cannot be empty" in result.output
    assert "Traceback" not in result.output


@pytest.mark.asyncio
async def test_cron_delivery_validates_and_falls_back_stale_or_disallowed_model() -> None:
    """#2610: Stale or disallowed command.model falls back to an allowed usable model."""
    providers = MagicMock()
    providers.is_model_ref_usable.side_effect = lambda ref: (
        ref
        in {
            "prov/disallowed",
            "prov/allowed-fallback",
        }
    )
    providers.resolve_explicit_default_model.return_value = "prov/disallowed"
    providers.list_resolved_models.return_value = [
        {"provider_name": "prov", "model": "disallowed"},
        {"provider_name": "prov", "model": "allowed-fallback"},
    ]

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
async def test_bind_latest_thread_isolates_when_target_turn_is_active() -> None:
    """#3200: When latest thread has an active turn, reset to fresh thread instead of colliding."""
    active_thread = ThreadRow(
        id=1,
        thread_id="thr_live",
        agent_id="agent_1",
        user_id=7,
        session_key="agent_1:dashboard:7",
        channel_type="dashboard",
        title="Live chat",
        created_at=1,
        last_active=10,
    )
    registry = MagicMock()
    registry.latest_active_thread.return_value = active_thread
    registry.get_bound_thread_id.return_value = "thr_live"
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

    await svc._bind_latest_thread("agent_1:dashboard:7")
    registry.reset_by_session_key.assert_awaited_once_with("agent_1:dashboard:7")
    registry.rebind.assert_not_awaited()

    # When the thread is idle, normal rebind behavior is preserved.
    registry.reset_by_session_key.reset_mock()
    registry.get_bound_thread_id.return_value = "thr_older"
    registry.get_session.return_value = SimpleNamespace(agent_id="agent_1", user_id=7)
    ws_hub.is_turn_active.side_effect = lambda tid: False

    await svc._bind_latest_thread("agent_1:dashboard:7")
    registry.reset_by_session_key.assert_not_awaited()
    registry.rebind.assert_awaited_once()


@pytest.mark.asyncio
async def test_cron_manager_releases_lock_before_mail_watch_unsubscribe() -> None:
    """#3001: delete/reload_from_db must not hold self._lock while awaiting mail watch shutdown."""
    mgr = CronManager.__new__(CronManager)
    mgr._lock = asyncio.Lock()
    mgr._scheduled_spec = {"c1": "agently:inst1"}
    mgr._system_job_ids = set()
    mgr._scheduler = MagicMock()
    mgr._scheduler.get_job.return_value = None
    mgr._scheduler.get_jobs.return_value = []
    mgr._repos = MagicMock()
    mgr._repos.cron_repo.list_all.return_value = []

    lock_held_during_unsub: list[bool] = []
    lock_held_during_close: list[bool] = []

    async def _unsub(cid: str) -> None:
        lock_held_during_unsub.append(mgr._lock.locked())

    async def _close() -> None:
        lock_held_during_close.append(mgr._lock.locked())

    mgr._mail_watch = SimpleNamespace(  # type: ignore[assignment]
        unsubscribe=_unsub,
        close=_close,
        stop_instance=AsyncMock(),
        has_job=lambda cid: False,
    )

    await mgr.delete("c1")
    assert lock_held_during_unsub == [False]

    await mgr.reload_from_db()
    assert lock_held_during_close == [False]
