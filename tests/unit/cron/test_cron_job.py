"""tests/unit/test_cron_job.py — CronJob bookkeeping around CronDeliveryService."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

import pytest

from octop.config import OctopConfig
from octop.infra.cron.job import CronJob
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.services import RepoBundle, build_shared_services
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.utils.paths import PathLayout


@pytest.fixture
def setup(tmp_path: Path):
    db = SqlitePool(tmp_path / "x.db")
    run_migrations(db)
    repos = build_shared_services(db=db, paths=PathLayout(tmp_path), config=OctopConfig()).repos
    repos.user_repo.create(username="u", password_hash="h", role="user")
    repos.agent_repo.create(agent_id="a1", user_id=1, name="bot")
    session_key = ThreadRegistry.make_key(
        agent_id="a1",
        channel_type="cron",
        channel_subject_id="j1",
        channel_chat_type=ThreadRegistry.CHAT_TYPE_DM,
    )
    repos.session_repo.upsert(
        session_key=session_key,
        agent_id="a1",
        user_id=1,
        channel_type="cron",
        chat_type=ThreadRegistry.CHAT_TYPE_DM,
        thread_id="thr_seed",
        channel_subject_id="j1",
        channel_chat_type=ThreadRegistry.CHAT_TYPE_DM,
        channel_metadata={"channel_type": "cron", "user_id": 1},
    )
    cid = repos.cron_repo.create(
        cron_id="j1",
        agent_id="a1",
        user_id=1,
        trigger="interval:60",
        prompt="say hi",
        session_key=session_key,
    )
    return repos, cid, session_key


def _job(
    *,
    repos: RepoBundle,
    cid: str,
    session_key: str,
    delivery_service: MagicMock,
    fresh_thread: bool = False,
    task_type: str = "agent",
    mcp_servers: list[str] | None = None,
) -> CronJob:
    return CronJob(
        cron_id=cid,
        name="say hi",
        agent_id="a1",
        prompt="hi",
        fresh_thread=fresh_thread,
        session_key=session_key,
        model=None,
        task_type=task_type,
        mcp_servers=mcp_servers,
        user_id=1,
        delivery_service=delivery_service,
        repos=repos,
    )


@pytest.mark.asyncio
async def test_run_records_ok(setup) -> None:
    repos, cid, session_key = setup
    delivery = MagicMock()
    delivery.deliver = AsyncMock()

    job = _job(
        repos=repos,
        cid=cid,
        session_key=session_key,
        delivery_service=delivery,
    )
    await job.run()
    row = repos.cron_repo.get(cid)
    assert row.last_status == "ok"
    assert row.last_run_at is not None
    delivery.deliver.assert_awaited_once()


@pytest.mark.asyncio
async def test_run_passes_delivery_command(setup) -> None:
    repos, cid, session_key = setup
    delivery = MagicMock()
    delivery.deliver = AsyncMock()

    job = _job(
        repos=repos,
        cid=cid,
        session_key=session_key,
        delivery_service=delivery,
        mcp_servers=["github__1"],
        task_type="text",
        fresh_thread=True,
    )
    await job.run()

    command = delivery.deliver.await_args.args[0]
    assert command.cron_id == cid
    assert command.cron_name == "say hi"
    assert command.agent_id == "a1"
    assert command.user_id == 1
    assert command.session_key == session_key
    assert command.prompt == "hi"
    assert command.fresh_thread is True
    assert command.task_type == "text"
    assert command.mcp_servers == ("github__1",)


@pytest.mark.asyncio
async def test_run_records_error_on_failure(setup) -> None:
    repos, cid, session_key = setup
    delivery = MagicMock()
    delivery.deliver = AsyncMock(side_effect=RuntimeError("nope"))

    job = _job(
        repos=repos,
        cid=cid,
        session_key=session_key,
        delivery_service=delivery,
    )
    await job.run()
    row = repos.cron_repo.get(cid)
    assert row.last_status == "error"
    assert row.last_error == "nope"
    rows = repos.audit_repo.query(action="cron.run_failed")
    assert rows


@pytest.mark.asyncio
async def test_from_row_reads_persisted_session_key(setup) -> None:
    repos, cid, session_key = setup
    row = repos.cron_repo.get(cid)
    assert row is not None

    delivery = MagicMock()
    job = CronJob.from_row(
        row,
        delivery_service=delivery,
        repos=repos,
    )
    assert job._session_key == session_key
    assert job._task_type == "agent"
    assert job._name == row.name
    assert job._user_id == 1
