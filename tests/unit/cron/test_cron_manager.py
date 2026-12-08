"""tests/unit/test_cron_manager.py

Unit tests for CronManager.  APScheduler and Gateway are patched out so no
real async tasks or LLM calls are made.
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from octop.config import OctopConfig
from octop.infra.cron.delivery import CronDeliveryService
from octop.infra.cron.manager import CronManager
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.services import build_shared_services
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.utils.paths import PathLayout
from octop.infra.utils.ulid import new_ulid


def _cron_session_key(agent_id: str, cron_id: str) -> str:
    return ThreadRegistry.make_key(
        agent_id=agent_id,
        channel_type="cron",
        channel_subject_id=cron_id,
        channel_chat_type=ThreadRegistry.CHAT_TYPE_DM,
    )


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _make_services(tmp_path: Path):
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    return build_shared_services(db=db, paths=PathLayout(tmp_path), config=OctopConfig())


def _make_agent(
    services,
    *,
    user_id: int | None = None,
    name: str = "test-agent",
) -> tuple[str, int]:
    """Insert agent + owner user; return (agent_id, user_id)."""
    uid = user_id
    if uid is None:
        uid = services.repos.user_repo.create(
            username=f"u-{new_ulid()}",
            password_hash="x",
            role="user",
        )
    aid = new_ulid()
    services.repos.agent_repo.create(agent_id=aid, user_id=uid, name=name)
    return aid, uid


def _make_gateway() -> MagicMock:
    gw = MagicMock()
    gw.send = AsyncMock(return_value=_aiter([]))
    gw.thread_registry = MagicMock()
    gw.thread_registry.get_session = MagicMock(return_value=None)
    gw.thread_registry.get_or_create_by_key = AsyncMock(return_value="thr_mock")
    return gw


async def _aiter(items):
    for item in items:
        yield item


def _make_manager(
    services, *, gateway: MagicMock | None = None, timezone: str = "UTC"
) -> CronManager:
    gw = gateway or _make_gateway()
    mgr = CronManager(
        gateway=gw,
        delivery_service=CronDeliveryService(
            gateway=gw,
            agent_manager=MagicMock(),
            repos=services.repos,
        ),
        repos=services.repos,
        timezone=timezone,
    )
    # Replace real APScheduler with a mock to avoid background threads
    fake_scheduler = MagicMock()
    fake_scheduler.running = False
    fake_scheduler.get_job = MagicMock(return_value=None)
    fake_scheduler.get_jobs = MagicMock(return_value=[])
    mgr._scheduler = fake_scheduler
    return mgr


def _cron_id() -> str:
    return new_ulid()


# ---------------------------------------------------------------------------
# boot() / shutdown()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_boot_starts_scheduler(tmp_path: Path) -> None:
    """boot() calls scheduler.start()."""
    services = _make_services(tmp_path)
    mgr = _make_manager(services)

    await mgr.boot()

    mgr._scheduler.start.assert_called_once()


@pytest.mark.asyncio
async def test_boot_schedules_enabled_jobs(tmp_path: Path) -> None:
    """boot() calls scheduler.add_job() for every enabled cron row."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)

    for _ in range(2):
        cid = _cron_id()
        services.repos.cron_repo.create(
            cron_id=cid,
            agent_id=aid,
            user_id=uid,
            trigger="interval:60",
            prompt="hello",
            session_key=_cron_session_key(aid, cid),
        )

    await mgr.boot()

    assert mgr._scheduler.add_job.call_count == 2


@pytest.mark.asyncio
async def test_boot_skips_disabled_jobs(tmp_path: Path) -> None:
    """boot() must not schedule jobs that have enabled=0."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    cid = _cron_id()
    services.repos.cron_repo.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="interval:60",
        prompt="hi",
        session_key=_cron_session_key(aid, cid),
    )
    services.repos.cron_repo.update(cid, enabled=False)

    mgr = _make_manager(services)
    await mgr.boot()

    mgr._scheduler.add_job.assert_not_called()


@pytest.mark.asyncio
async def test_boot_schedules_cron_trigger_in_server_timezone(tmp_path: Path) -> None:
    """A scheduled cron job must run on the configured server timezone.

    The manager hands APScheduler a pre-built trigger, so the scheduler timezone is never
    injected (APScheduler only does that for string trigger specs). Without forwarding it,
    ``cron:`` jobs follow the host OS zone: on a UTC container with the default
    ``Asia/Shanghai`` config, ``0 9 * * *`` fired at 17:00 Beijing time.
    """
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    cid = _cron_id()
    services.repos.cron_repo.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="cron:0 9 * * *",
        prompt="hello",
        session_key=_cron_session_key(aid, cid),
    )
    mgr = _make_manager(services, timezone="America/New_York")

    await mgr.boot()

    trigger = mgr._scheduler.add_job.call_args.kwargs["trigger"]
    assert str(trigger.timezone) == "America/New_York"


def test_schedule_system_job_uses_server_timezone(tmp_path: Path) -> None:
    """Process-level jobs (TLS renew, auto backup) use the same server timezone."""
    services = _make_services(tmp_path)
    mgr = _make_manager(services, timezone="America/New_York")

    mgr.schedule_system_job("sys-job", trigger="cron:0 3 * * *", func=lambda: None)

    trigger = mgr._scheduler.add_job.call_args.kwargs["trigger"]
    assert str(trigger.timezone) == "America/New_York"


@pytest.mark.asyncio
async def test_reload_from_db_clears_user_jobs_then_reschedules(tmp_path: Path) -> None:
    """reload_from_db removes stale user jobs and schedules current DB rows."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)

    stale = MagicMock()
    stale.id = "stale-cron"
    system = MagicMock()
    system.id = "octop_tls_auto_renew"
    mgr._system_job_ids.add(system.id)
    mgr._scheduler.get_jobs = MagicMock(return_value=[stale, system])

    keep_id = _cron_id()
    services.repos.cron_repo.create(
        cron_id=keep_id,
        agent_id=aid,
        user_id=uid,
        trigger="interval:60",
        prompt="keep me",
        session_key=_cron_session_key(aid, keep_id),
    )
    disabled_id = _cron_id()
    services.repos.cron_repo.create(
        cron_id=disabled_id,
        agent_id=aid,
        user_id=uid,
        trigger="interval:60",
        prompt="skip me",
        session_key=_cron_session_key(aid, disabled_id),
    )
    services.repos.cron_repo.update(disabled_id, enabled=False)

    await mgr.reload_from_db()

    mgr._scheduler.remove_job.assert_called_once_with("stale-cron")
    assert mgr._scheduler.add_job.call_count == 1
    assert mgr._scheduler.add_job.call_args.kwargs["id"] == keep_id


@pytest.mark.asyncio
async def test_shutdown_stops_scheduler(tmp_path: Path) -> None:
    """shutdown() calls scheduler.shutdown() when running."""
    services = _make_services(tmp_path)
    mgr = _make_manager(services)
    mgr._scheduler.running = True

    await mgr.shutdown()

    mgr._scheduler.shutdown.assert_called_once_with(wait=False)


@pytest.mark.asyncio
async def test_shutdown_noop_when_not_running(tmp_path: Path) -> None:
    """shutdown() is a no-op when the scheduler is already stopped."""
    services = _make_services(tmp_path)
    mgr = _make_manager(services)
    mgr._scheduler.running = False

    await mgr.shutdown()

    mgr._scheduler.shutdown.assert_not_called()


# ---------------------------------------------------------------------------
# create()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_create_persists_row(tmp_path: Path) -> None:
    """create() inserts a row into the DB and returns it."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()

    row = await mgr.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        name="Morning report",
        trigger="cron:0 9 * * *",
        prompt="morning report",
    )

    assert row.cron_id == cid
    assert row.name == "Morning report"
    assert row.prompt == "morning report"
    assert row.agent_id == aid
    assert mgr.get(cid) is not None


@pytest.mark.asyncio
async def test_create_script_drops_model_and_allow_all(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)

    row = await mgr.create(
        cron_id=_cron_id(),
        agent_id=aid,
        user_id=uid,
        name="nightly",
        trigger="cron:0 9 * * *",
        prompt="print(1)",
        task_type="script",
        script_lang="Python",
        script_source="inline",
        allow_all=True,
        model="gpt-x",
        mcp_servers=["mail"],
    )

    assert row.task_type == "script"
    assert row.script_lang == "python"
    assert row.script_source == "inline"
    assert row.allow_all == 0
    assert row.model is None
    assert row.mcp_servers == []


@pytest.mark.asyncio
async def test_create_schedules_job(tmp_path: Path) -> None:
    """create() calls scheduler.add_job() for the new enabled row."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)

    await mgr.create(
        cron_id=_cron_id(),
        agent_id=aid,
        user_id=uid,
        trigger="interval:30",
        prompt="ping",
    )

    mgr._scheduler.add_job.assert_called_once()


@pytest.mark.asyncio
async def test_create_can_start_disabled(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)

    row = await mgr.create(
        cron_id=_cron_id(),
        agent_id=aid,
        user_id=uid,
        trigger="interval:30",
        prompt="ping",
        enabled=False,
    )

    assert row.enabled == 0
    mgr._scheduler.add_job.assert_not_called()


@pytest.mark.asyncio
async def test_create_writes_audit_entry(tmp_path: Path) -> None:
    """create() writes a cron.create audit log entry."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()

    await mgr.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="interval:60",
        prompt="check",
    )

    audit = services.repos.audit_repo.query(action="cron.create", limit=5)
    assert any(a.target == cid for a in audit)


@pytest.mark.asyncio
async def test_create_rejects_invalid_trigger(tmp_path: Path) -> None:
    """create() raises OctopError for a malformed trigger spec."""
    from octop.infra.errors import OctopError  # noqa: PLC0415

    services = _make_services(tmp_path)
    mgr = _make_manager(services)
    _aid, uid = _make_agent(services)

    with pytest.raises(OctopError):
        await mgr.create(
            cron_id=_cron_id(),
            agent_id="whatever",
            user_id=uid,
            trigger="not-valid-spec",
            prompt="x",
        )


@pytest.mark.asyncio
async def test_create_stores_fresh_thread(tmp_path: Path) -> None:
    """create() persists fresh_thread correctly."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()

    row = await mgr.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="interval:120",
        prompt="work",
        fresh_thread=True,
    )

    assert bool(row.fresh_thread) is True


@pytest.mark.asyncio
async def test_create_pins_history_thread(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    channel_key = ThreadRegistry.dashboard_key(agent_id=aid, user_id=uid)
    thread = MagicMock()
    thread.agent_id = aid
    thread.user_id = uid
    thread.session_key = channel_key
    gateway = _make_gateway()
    gateway.thread_registry.get_thread = MagicMock(return_value=thread)
    mgr = _make_manager(services, gateway=gateway)

    row = await mgr.create(
        cron_id=_cron_id(),
        agent_id=aid,
        user_id=uid,
        trigger="interval:120",
        prompt="work",
        session_key="thread:thr_old",
    )

    assert row.session_key == "thread:thr_old"
    gateway.thread_registry.get_or_create_by_key.assert_awaited()


@pytest.mark.asyncio
async def test_create_rejects_missing_history_thread(tmp_path: Path) -> None:
    from octop.infra.errors import OctopError  # noqa: PLC0415

    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    gateway = _make_gateway()
    gateway.thread_registry.get_thread = MagicMock(return_value=None)
    mgr = _make_manager(services, gateway=gateway)

    with pytest.raises(OctopError):
        await mgr.create(
            cron_id=_cron_id(),
            agent_id=aid,
            user_id=uid,
            trigger="interval:120",
            prompt="work",
            session_key="thread:missing",
        )


# ---------------------------------------------------------------------------
# get() / list_by_agent() / list_all()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_get_returns_none_for_unknown(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    mgr = _make_manager(services)

    assert mgr.get("nonexistent") is None


@pytest.mark.asyncio
async def test_get_returns_created_row(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()

    await mgr.create(cron_id=cid, agent_id=aid, user_id=uid, trigger="interval:10", prompt="y")

    row = mgr.get(cid)
    assert row is not None
    assert row.cron_id == cid


@pytest.mark.asyncio
async def test_list_by_agent_returns_only_that_agents_jobs(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid_a, uid = _make_agent(services)
    aid_b, _ = _make_agent(services, user_id=uid, name="test-agent-b")
    mgr = _make_manager(services)

    await mgr.create(
        cron_id=_cron_id(),
        agent_id=aid_a,
        user_id=uid,
        trigger="interval:60",
        prompt="x",
    )
    await mgr.create(
        cron_id=_cron_id(),
        agent_id=aid_b,
        user_id=uid,
        trigger="interval:60",
        prompt="x",
    )

    rows_a = mgr.list_by_agent(aid_a)
    rows_b = mgr.list_by_agent(aid_b)

    assert len(rows_a) == 1
    assert rows_a[0].agent_id == aid_a
    assert len(rows_b) == 1


@pytest.mark.asyncio
async def test_list_all_returns_all_jobs(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    mgr = _make_manager(services)

    for i in range(3):
        aid, uid = _make_agent(services, name=f"ag-{i}")
        await mgr.create(
            cron_id=_cron_id(),
            agent_id=aid,
            user_id=uid,
            trigger="interval:60",
            prompt="p",
        )

    assert len(mgr.list_all()) == 3


@pytest.mark.asyncio
async def test_list_by_agent_exclude_disabled(tmp_path: Path) -> None:
    """list_by_agent() with include_disabled=False hides disabled rows."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()

    await mgr.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="interval:10",
        prompt="x",
    )
    await mgr.update(cid, enabled=0)

    rows = mgr.list_by_agent(aid, include_disabled=False)
    assert rows == []


# ---------------------------------------------------------------------------
# update()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_update_persists_prompt_change(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()
    await mgr.create(cron_id=cid, agent_id=aid, user_id=uid, trigger="interval:10", prompt="p")

    updated = await mgr.update(cid, prompt="new prompt")

    assert updated.prompt == "new prompt"
    assert mgr.get(cid).prompt == "new prompt"


@pytest.mark.asyncio
async def test_update_metadata_keeps_pending_schedule(tmp_path: Path) -> None:
    """Name/prompt edits, including an echoed trigger and enabled flag, do not reschedule."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()
    await mgr.create(cron_id=cid, agent_id=aid, user_id=uid, trigger="interval:3600", prompt="p")
    mgr._scheduler.get_job = MagicMock(return_value=MagicMock())
    mgr._scheduler.add_job.reset_mock()
    mgr._scheduler.remove_job.reset_mock()

    await mgr.update(cid, name="Renamed", prompt="Updated", trigger="interval:3600", enabled=1)

    mgr._scheduler.remove_job.assert_not_called()
    mgr._scheduler.add_job.assert_not_called()
    assert mgr.get(cid).prompt == "Updated"
    assert mgr.get(cid).name == "Renamed"


@pytest.mark.asyncio
async def test_update_restores_missing_schedule(tmp_path: Path) -> None:
    """An enabled job that fell off the scheduler is attached again on any update."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()
    await mgr.create(cron_id=cid, agent_id=aid, user_id=uid, trigger="interval:10", prompt="p")
    mgr._scheduler.add_job.reset_mock()
    mgr._scheduler.get_job = MagicMock(return_value=None)

    await mgr.update(cid, prompt="still due")

    mgr._scheduler.add_job.assert_called_once()


@pytest.mark.asyncio
async def test_metadata_update_preserves_interval_deadline(tmp_path: Path) -> None:
    """A real interval job keeps next_run_time when only name and prompt change."""
    from datetime import timedelta  # noqa: PLC0415

    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    gw = _make_gateway()
    mgr = CronManager(
        gateway=gw,
        delivery_service=CronDeliveryService(
            gateway=gw,
            agent_manager=MagicMock(),
            repos=services.repos,
        ),
        repos=services.repos,
        timezone="UTC",
    )
    cid = _cron_id()
    await mgr.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="interval:3600",
        prompt="Original",
        name="Hourly",
    )
    mgr._scheduler.start(paused=True)
    try:
        scheduled = mgr._scheduler.get_job(cid)
        assert scheduled is not None
        assert scheduled.next_run_time is not None
        pending = scheduled.next_run_time - timedelta(minutes=30)
        mgr._scheduler.modify_job(cid, next_run_time=pending)

        await mgr.update(cid, name="Renamed", prompt="Updated", trigger="interval:3600", enabled=1)

        kept = mgr._scheduler.get_job(cid)
        assert kept is not None
        assert kept.next_run_time == pending

        await mgr.update(cid, trigger="interval:7200")
        rebuilt = mgr._scheduler.get_job(cid)
        assert rebuilt is not None
        assert rebuilt.next_run_time is not None
        assert rebuilt.next_run_time > pending
    finally:
        if mgr._scheduler.running:
            mgr._scheduler.shutdown(wait=False)


@pytest.mark.asyncio
async def test_update_reschedules_on_trigger_change(tmp_path: Path) -> None:
    """update() with a new trigger removes old job and re-adds."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()
    await mgr.create(cron_id=cid, agent_id=aid, user_id=uid, trigger="interval:10", prompt="p")
    mgr._scheduler.get_job = MagicMock(return_value=MagicMock())
    mgr._scheduler.add_job.reset_mock()
    mgr._scheduler.remove_job.reset_mock()

    await mgr.update(cid, trigger="interval:120")

    mgr._scheduler.remove_job.assert_called_with(cid)
    mgr._scheduler.add_job.assert_called_once()


@pytest.mark.asyncio
async def test_update_unschedules_when_disabled(tmp_path: Path) -> None:
    """update(enabled=0) removes the APScheduler job."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()
    await mgr.create(cron_id=cid, agent_id=aid, user_id=uid, trigger="interval:10", prompt="p")
    mgr._scheduler.get_job = MagicMock(return_value=MagicMock())
    mgr._scheduler.remove_job.reset_mock()
    mgr._scheduler.add_job.reset_mock()

    await mgr.update(cid, enabled=0)

    mgr._scheduler.remove_job.assert_called_with(cid)
    mgr._scheduler.add_job.assert_not_called()


@pytest.mark.asyncio
async def test_update_reschedules_when_re_enabled(tmp_path: Path) -> None:
    """update(enabled=1) on a disabled job re-adds it to the scheduler."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()
    await mgr.create(cron_id=cid, agent_id=aid, user_id=uid, trigger="interval:10", prompt="p")
    await mgr.update(cid, enabled=0)
    mgr._scheduler.add_job.reset_mock()
    mgr._scheduler.get_job = MagicMock(return_value=None)

    await mgr.update(cid, enabled=1)

    mgr._scheduler.add_job.assert_called_once()


def test_mail_watch_counts_as_attached_schedule(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    mgr = _make_manager(services)
    row = MagicMock(trigger="agently:box", cron_id="mail-job")
    mgr._mail_watch.has_job = MagicMock(return_value=True)

    assert mgr._schedule_is_attached(row) is True
    mgr._scheduler.get_job.assert_not_called()


@pytest.mark.asyncio
async def test_update_raises_for_unknown_id(tmp_path: Path) -> None:
    from octop.infra.errors import OctopError  # noqa: PLC0415

    services = _make_services(tmp_path)
    mgr = _make_manager(services)

    with pytest.raises(OctopError):
        await mgr.update("no-such-id", prompt="x")


@pytest.mark.asyncio
async def test_update_rejects_invalid_trigger(tmp_path: Path) -> None:
    from octop.infra.errors import OctopError  # noqa: PLC0415

    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()
    await mgr.create(cron_id=cid, agent_id=aid, user_id=uid, trigger="interval:10", prompt="p")

    with pytest.raises(OctopError):
        await mgr.update(cid, trigger="bad::spec")


# ---------------------------------------------------------------------------
# delete()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_delete_removes_from_db(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()
    await mgr.create(cron_id=cid, agent_id=aid, user_id=uid, trigger="interval:10", prompt="p")

    await mgr.delete(cid)

    assert mgr.get(cid) is None


@pytest.mark.asyncio
async def test_delete_unschedules_job(tmp_path: Path) -> None:
    """delete() calls scheduler.remove_job when the job is registered."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()
    await mgr.create(cron_id=cid, agent_id=aid, user_id=uid, trigger="interval:10", prompt="p")
    mgr._scheduler.get_job = MagicMock(return_value=MagicMock())
    mgr._scheduler.remove_job.reset_mock()

    await mgr.delete(cid)

    mgr._scheduler.remove_job.assert_called_with(cid)


@pytest.mark.asyncio
async def test_delete_writes_audit_entry(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()
    await mgr.create(cron_id=cid, agent_id=aid, user_id=uid, trigger="interval:10", prompt="p")

    await mgr.delete(cid)

    audit = services.repos.audit_repo.query(action="cron.delete", limit=5)
    assert any(a.target == cid for a in audit)


# ---------------------------------------------------------------------------
# run_now()
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_run_now_raises_for_unknown(tmp_path: Path) -> None:
    from octop.infra.errors import OctopError  # noqa: PLC0415

    services = _make_services(tmp_path)
    mgr = _make_manager(services)

    with pytest.raises(OctopError):
        await mgr.run_now("no-such-id")


@pytest.mark.asyncio
async def test_run_now_fires_job(tmp_path: Path) -> None:
    """run_now() schedules an immediate async task via ensure_future."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    gateway = _make_gateway()
    mgr = _make_manager(services, gateway=gateway)
    cid = _cron_id()
    await mgr.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="interval:3600",
        prompt="run",
    )

    with patch("octop.infra.cron.manager.asyncio.ensure_future") as mock_ef:
        await mgr.run_now(cid)
        mock_ef.assert_called_once()
        coro = mock_ef.call_args[0][0]
        coro.close()  # clean up without awaiting


# ---------------------------------------------------------------------------
# _schedule() edge cases
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_schedule_skips_invalid_trigger_gracefully(tmp_path: Path) -> None:
    """_schedule() logs a warning but does not raise for bad trigger specs."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)

    cid = _cron_id()
    services.repos.cron_repo.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="garbage:???",
        prompt="x",
        session_key=_cron_session_key(aid, cid),
    )
    row = services.repos.cron_repo.get(cid)

    mgr._schedule(row)  # must not raise

    mgr._scheduler.add_job.assert_not_called()


@pytest.mark.asyncio
async def test_schedule_replaces_existing_job(tmp_path: Path) -> None:
    """_schedule() removes the old APScheduler job before adding the new one."""
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    mgr._scheduler.get_job = MagicMock(return_value=MagicMock())

    cid = _cron_id()
    services.repos.cron_repo.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="interval:5",
        prompt="x",
        session_key=_cron_session_key(aid, cid),
    )
    row = services.repos.cron_repo.get(cid)
    mgr._schedule(row)

    mgr._scheduler.remove_job.assert_called_with(cid)
    mgr._scheduler.add_job.assert_called_once()


@pytest.mark.asyncio
async def test_mail_trigger_validates_owner_delivers_context_and_can_be_disabled(
    tmp_path, monkeypatch
):
    from octop.infra.connectors.crypto import encrypt_credentials
    from octop.infra.cron import manager as cron_manager
    from octop.infra.cron.trigger import AgentlyMailTrigger, build_trigger
    from octop.infra.errors import OctopError

    monkeypatch.setattr(
        cron_manager,
        "read_auth_status",
        lambda creds: {"logged_in": True, "token_status": "ok"},
    )
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    _, stranger = _make_agent(services)
    source_id = new_ulid()
    services.repos.connector_repo.create(
        instance_id=source_id,
        user_id=uid,
        kind="agently-cli",
        display_name="mail",
        mcp_server_name="mail_source",
    )
    services.repos.connector_repo.upsert_credentials(
        instance_id=source_id,
        blob=encrypt_credentials(services.secret_repo, {"cli_config_key": "mail"}),
    )
    mgr = _make_manager(services)
    mgr._mail_watch = MagicMock()
    mgr._mail_watch.unsubscribe = AsyncMock()
    mgr._mail_watch.detach = MagicMock(return_value=[])
    mgr._mail_watch.detach_instance = MagicMock(return_value=[])
    mgr._mail_watch.detach_all = MagicMock(return_value=[])
    mgr._mail_watch.wait_cancelled = AsyncMock()
    mgr._mail_watch.close = AsyncMock()
    mgr._mail_watch.stop_instance = AsyncMock()
    mgr._mail_watch.has_job = MagicMock(return_value=False)
    cid = _cron_id()
    trigger = f"agently:{source_id}"
    assert isinstance(build_trigger(trigger), AgentlyMailTrigger)
    with pytest.raises(OctopError):
        await mgr.create(
            cron_id=cid, agent_id=aid, user_id=stranger, trigger=trigger, prompt="Read new mail"
        )
    assert mgr.get(cid) is None
    await mgr.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger=trigger,
        prompt="Read new mail",
        task_type="agent",
    )
    mgr._scheduler.add_job.assert_not_called()
    assert mgr._mail_watch.subscribe.call_args.args[:2] == (source_id, cid)
    delivered = []
    mgr._make_job = lambda row: delivered.append(row) or MagicMock(run=AsyncMock())
    await mgr._run_mail_event(cid, "msg_safe")
    assert delivered[0].mcp_servers == ["mail_source"]
    assert "msg_safe" in delivered[0].prompt
    assert "mail_source_agently_read" in delivered[0].prompt
    assert mgr.get(cid).prompt == "Read new mail"
    await mgr.update(cid, enabled=0)
    mgr._mail_watch.detach.assert_called_once_with(cid)
    mgr._mail_watch.wait_cancelled.assert_awaited_once()
    await mgr._run_mail_event(cid, "msg_next")
    assert len(delivered) == 1
    await mgr.shutdown()
    mgr._mail_watch.close.assert_awaited_once()


@pytest.mark.asyncio
async def test_mail_trigger_rejects_unauthorized_mailbox(tmp_path, monkeypatch):
    from octop.infra.connectors.crypto import encrypt_credentials
    from octop.infra.cron import manager as cron_manager
    from octop.infra.errors import ErrorCode, OctopError

    monkeypatch.setattr(
        cron_manager,
        "read_auth_status",
        lambda creds: {"logged_in": False, "token_status": "expired"},
    )
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    source_id = new_ulid()
    services.repos.connector_repo.create(
        instance_id=source_id,
        user_id=uid,
        kind="agently-cli",
        display_name="mail",
        mcp_server_name="mail_source",
    )
    services.repos.connector_repo.upsert_credentials(
        instance_id=source_id,
        blob=encrypt_credentials(services.secret_repo, {"cli_config_key": "mail"}),
    )
    mgr = _make_manager(services)
    with pytest.raises(OctopError) as exc:
        await mgr.create(
            cron_id=_cron_id(),
            agent_id=aid,
            user_id=uid,
            trigger=f"agently:{source_id}",
            prompt="Read new mail",
        )
    assert exc.value.code == ErrorCode.CRON_TRIGGER_INVALID
    await mgr.shutdown()


@pytest.mark.asyncio
async def test_sync_mail_watch_does_not_restart_other_mailboxes(tmp_path, monkeypatch):
    from octop.infra.connectors.crypto import encrypt_credentials
    from octop.infra.cron import manager as cron_manager

    monkeypatch.setattr(
        cron_manager,
        "read_auth_status",
        lambda creds: {"logged_in": True, "token_status": "ok"},
    )
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    first = new_ulid()
    second = new_ulid()
    for source_id, name in ((first, "mail_a"), (second, "mail_b")):
        services.repos.connector_repo.create(
            instance_id=source_id,
            user_id=uid,
            kind="agently-cli",
            display_name=name,
            mcp_server_name=name,
        )
        services.repos.connector_repo.upsert_credentials(
            instance_id=source_id,
            blob=encrypt_credentials(services.secret_repo, {"cli_config_key": name}),
        )
    mgr = _make_manager(services)
    mgr._mail_watch = MagicMock()
    mgr._mail_watch.unsubscribe = AsyncMock()
    mgr._mail_watch.detach = MagicMock(return_value=[])
    mgr._mail_watch.detach_instance = MagicMock(return_value=[])
    mgr._mail_watch.detach_all = MagicMock(return_value=[])
    mgr._mail_watch.wait_cancelled = AsyncMock()
    mgr._mail_watch.close = AsyncMock()
    mgr._mail_watch.stop_instance = AsyncMock()
    mgr._mail_watch.has_job = MagicMock(return_value=False)
    await mgr.create(
        cron_id=_cron_id(),
        agent_id=aid,
        user_id=uid,
        trigger=f"agently:{first}",
        prompt="A",
        task_type="agent",
    )
    await mgr.create(
        cron_id=_cron_id(),
        agent_id=aid,
        user_id=uid,
        trigger=f"agently:{second}",
        prompt="B",
        task_type="agent",
    )
    assert mgr._mail_watch.subscribe.call_count == 2
    mgr._mail_watch.close.reset_mock()
    mgr._mail_watch.stop_instance.reset_mock()
    await mgr.sync_mail_watch(second)
    mgr._mail_watch.close.assert_not_awaited()
    mgr._mail_watch.stop_instance.assert_not_awaited()
    mgr._mail_watch.detach_instance.assert_not_called()
    await mgr.shutdown()


def test_system_job_rejects_agently_trigger(tmp_path):
    from octop.infra.errors import ErrorCode, OctopError

    mgr = _make_manager(_make_services(tmp_path))
    with pytest.raises(OctopError) as exc:
        mgr.schedule_system_job("sys", trigger="agently:mailbox", func=lambda: None)
    assert exc.value.code == ErrorCode.CRON_TRIGGER_INVALID


def _date_trigger(delta_hours: float) -> str:
    import datetime as dt

    moment = dt.datetime.now(dt.UTC) + dt.timedelta(hours=delta_hours)
    return "date:" + moment.replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%S")


@pytest.mark.asyncio
async def test_run_now_disables_one_shot_after_success(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    mgr._delivery_service.deliver = AsyncMock()
    cid = _cron_id()
    await mgr.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="date:2099-01-01T00:00:00",
        prompt="once",
    )
    mgr._scheduler.get_job = MagicMock(return_value=MagicMock())

    await mgr.run_now(cid, wait=True)

    row = services.repos.cron_repo.get(cid)
    assert row is not None
    assert row.enabled == 0
    assert row.last_status == "ok"
    mgr._scheduler.remove_job.assert_called_with(cid)


@pytest.mark.asyncio
async def test_run_now_disables_one_shot_after_failure(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    mgr._delivery_service.deliver = AsyncMock(side_effect=RuntimeError("boom"))
    cid = _cron_id()
    await mgr.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="date:2099-01-01T00:00:00",
        prompt="once",
    )

    with pytest.raises(RuntimeError, match="boom"):
        await mgr.run_now(cid, wait=True)

    row = services.repos.cron_repo.get(cid)
    assert row is not None
    assert row.enabled == 0
    assert row.last_status == "error"


@pytest.mark.asyncio
async def test_run_now_keeps_recurring_job_enabled(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    mgr._delivery_service.deliver = AsyncMock()
    cid = _cron_id()
    await mgr.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="interval:3600",
        prompt="again",
    )

    await mgr.run_now(cid, wait=True)

    row = services.repos.cron_repo.get(cid)
    assert row is not None
    assert row.enabled == 1
    assert row.last_status == "ok"


@pytest.mark.asyncio
async def test_create_marks_expired_one_shot_missed(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    cid = _cron_id()

    row = await mgr.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger=_date_trigger(-25),
        prompt="late",
    )

    assert row.enabled == 0
    assert row.last_status == "missed"
    assert row.last_run_at is None
    mgr._scheduler.add_job.assert_not_called()


@pytest.mark.asyncio
async def test_boot_schedules_one_shot_inside_grace(tmp_path: Path) -> None:
    from octop.infra.cron.trigger import ONE_SHOT_MISFIRE_GRACE_SECONDS

    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    cid = _cron_id()
    services.repos.cron_repo.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger=_date_trigger(-1),
        prompt="catch up",
        session_key=_cron_session_key(aid, cid),
    )
    mgr = _make_manager(services)

    await mgr.boot()

    mgr._scheduler.add_job.assert_called_once()
    assert (
        mgr._scheduler.add_job.call_args.kwargs["misfire_grace_time"]
        == ONE_SHOT_MISFIRE_GRACE_SECONDS
    )
    row = services.repos.cron_repo.get(cid)
    assert row is not None and row.enabled == 1


@pytest.mark.asyncio
async def test_boot_marks_one_shot_missed_past_grace(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    cid = _cron_id()
    services.repos.cron_repo.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger=_date_trigger(-25),
        prompt="gone",
        session_key=_cron_session_key(aid, cid),
    )
    mgr = _make_manager(services)

    await mgr.boot()

    mgr._scheduler.add_job.assert_not_called()
    row = services.repos.cron_repo.get(cid)
    assert row is not None
    assert row.enabled == 0
    assert row.last_status == "missed"
    assert row.last_run_at is None


@pytest.mark.asyncio
async def test_boot_does_not_rerun_a_finished_one_shot(tmp_path: Path) -> None:
    import time

    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    cid = _cron_id()
    services.repos.cron_repo.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger=_date_trigger(-1),
        prompt="done",
        session_key=_cron_session_key(aid, cid),
    )
    services.repos.cron_repo.set_run_status(cid, ts=int(time.time()), status="ok")
    mgr = _make_manager(services)

    await mgr.boot()

    mgr._scheduler.add_job.assert_not_called()
    row = services.repos.cron_repo.get(cid)
    assert row is not None
    assert row.enabled == 0
    assert row.last_status == "ok"


@pytest.mark.asyncio
async def test_reenable_future_one_shot_schedules_again(tmp_path: Path) -> None:
    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)
    mgr._delivery_service.deliver = AsyncMock()
    cid = _cron_id()
    await mgr.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="date:2099-06-01T08:00:00",
        prompt="later",
    )
    await mgr.run_now(cid, wait=True)
    mgr._scheduler.add_job.reset_mock()

    updated = await mgr.update(cid, enabled=1)

    assert updated.enabled == 1
    mgr._scheduler.add_job.assert_called_once()


@pytest.mark.asyncio
async def test_reenable_past_one_shot_stays_finished(tmp_path: Path) -> None:
    import time

    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    cid = _cron_id()
    services.repos.cron_repo.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger=_date_trigger(-2),
        prompt="past",
        session_key=_cron_session_key(aid, cid),
    )
    services.repos.cron_repo.set_run_status(cid, ts=int(time.time()), status="ok")
    mgr = _make_manager(services)

    updated = await mgr.update(cid, enabled=1)

    assert updated.enabled == 0
    assert updated.last_status == "ok"
    mgr._scheduler.add_job.assert_not_called()


def test_scheduler_miss_marks_unrun_one_shot(tmp_path: Path) -> None:
    from apscheduler.events import EVENT_JOB_MISSED, JobEvent

    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    cid = _cron_id()
    services.repos.cron_repo.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="date:2099-01-01T00:00:00",
        prompt="later",
        session_key=_cron_session_key(aid, cid),
    )
    mgr = _make_manager(services)

    mgr._on_job_missed(JobEvent(EVENT_JOB_MISSED, cid, "default"))

    row = services.repos.cron_repo.get(cid)
    assert row is not None
    assert row.enabled == 0
    assert row.last_status == "missed"
    assert row.last_run_at is None


def test_scheduler_miss_leaves_recurring_job_enabled(tmp_path: Path) -> None:
    from apscheduler.events import EVENT_JOB_MISSED, JobEvent

    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    cid = _cron_id()
    services.repos.cron_repo.create(
        cron_id=cid,
        agent_id=aid,
        user_id=uid,
        trigger="interval:3600",
        prompt="again",
        session_key=_cron_session_key(aid, cid),
    )
    mgr = _make_manager(services)

    mgr._on_job_missed(JobEvent(EVENT_JOB_MISSED, cid, "default"))

    row = services.repos.cron_repo.get(cid)
    assert row is not None
    assert row.enabled == 1
    assert row.last_status is None


@pytest.mark.asyncio
async def test_script_rejected_when_agent_uses_filesystem_backend(tmp_path: Path) -> None:
    from octop.infra.errors import ErrorCode, OctopError

    services = _make_services(tmp_path)
    uid = services.repos.user_repo.create(username="fs-user", password_hash="x", role="user")
    aid = new_ulid()
    services.repos.agent_repo.create(
        agent_id=aid,
        user_id=uid,
        name="fs-bot",
        config_json='{"backend":{"type":"filesystem","virtual_mode":true}}',
    )
    mgr = _make_manager(services)

    with pytest.raises(OctopError) as exc:
        await mgr.create(
            cron_id=_cron_id(),
            agent_id=aid,
            user_id=uid,
            name="rce",
            trigger="interval:10",
            prompt="id",
            task_type="script",
            script_lang="bash",
            script_source="inline",
        )
    assert exc.value.code == ErrorCode.CRON_SCRIPT_BACKEND_UNSUPPORTED

    text_row = await mgr.create(
        cron_id=_cron_id(),
        agent_id=aid,
        user_id=uid,
        name="reminder",
        trigger="interval:60",
        prompt="hello",
        task_type="text",
    )
    with pytest.raises(OctopError) as patch_exc:
        await mgr.update(
            text_row.cron_id,
            task_type="script",
            script_lang="bash",
            script_source="inline",
            prompt="id",
        )
    assert patch_exc.value.code == ErrorCode.CRON_SCRIPT_BACKEND_UNSUPPORTED


@pytest.mark.asyncio
async def test_script_respects_user_allowed_backend_types_and_allows_disabling(
    tmp_path: Path,
) -> None:
    from octop.infra.errors import ErrorCode, OctopError
    from octop.infra.users.resource_policy import POLICY_ALLOWED_BACKEND_TYPES

    services = _make_services(tmp_path)
    aid, uid = _make_agent(services)
    mgr = _make_manager(services)

    row = await mgr.create(
        cron_id=_cron_id(),
        agent_id=aid,
        user_id=uid,
        name="legit",
        trigger="interval:60",
        prompt="print(1)",
        task_type="script",
        script_lang="python",
        script_source="inline",
    )

    services.repos.user_policy_repo.set(uid, POLICY_ALLOWED_BACKEND_TYPES, "filesystem")

    with pytest.raises(OctopError) as create_exc:
        await mgr.create(
            cron_id=_cron_id(),
            agent_id=aid,
            user_id=uid,
            name="blocked",
            trigger="interval:60",
            prompt="print(2)",
            task_type="script",
            script_lang="python",
            script_source="inline",
        )
    assert create_exc.value.code == ErrorCode.BACKEND_TYPE_NOT_ALLOWED

    with pytest.raises(OctopError) as edit_exc:
        await mgr.update(row.cron_id, prompt="print(3)")
    assert edit_exc.value.code == ErrorCode.BACKEND_TYPE_NOT_ALLOWED

    disabled = await mgr.update(row.cron_id, enabled=0)
    assert disabled.enabled == 0

    with pytest.raises(OctopError) as reenable_exc:
        await mgr.update(row.cron_id, enabled=1)
    assert reenable_exc.value.code == ErrorCode.BACKEND_TYPE_NOT_ALLOWED
