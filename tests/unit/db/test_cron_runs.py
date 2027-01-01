"""cron_runs is an index; finishing a terminal row does not overwrite it."""

from __future__ import annotations

from pathlib import Path

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.cron_runs import CronRunRepo


def test_cron_run_open_attach_finish(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = CronRunRepo(pool)
    repo.open(
        run_id="run-1",
        cron_id="cron-1",
        agent_id="agent-1",
        user_id=1,
        session_key="dashboard:1",
    )
    repo.attach("run-1", thread_id="thread-1", status="running", started=True)
    repo.attach("run-1", status="waiting_approval", pending_id="pend-1")
    repo.finish("run-1", status="succeeded", summary="done")
    repo.finish("run-1", status="failed", error="too late")
    rows = repo.list_for_cron("cron-1")
    assert len(rows) == 1
    assert rows[0].status == "succeeded"
    assert rows[0].thread_id == "thread-1"
    assert rows[0].summary == "done"
    assert rows[0].pending_id == "pend-1"
    pool.close()


def test_cron_run_list_pages(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = CronRunRepo(pool)
    for index in range(3):
        repo.open(
            run_id=f"page-{index}",
            cron_id="cron-page",
            agent_id="agent-1",
            user_id=1,
            session_key="dashboard:1",
        )
    assert repo.count_for_cron("cron-page") == 3
    first_page = repo.list_for_cron("cron-page", limit=2, offset=0)
    second_page = repo.list_for_cron("cron-page", limit=2, offset=2)
    assert [row.run_id for row in first_page] == ["page-2", "page-1"]
    assert [row.run_id for row in second_page] == ["page-0"]
    pool.close()


def test_finish_orphaned_closes_only_unleased_runs(tmp_path: Path) -> None:
    from octop.infra.db.repos.agents import AgentRepo
    from octop.infra.db.repos.cron import CronJobRepo
    from octop.infra.db.repos.users import UserRepo

    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    uid = UserRepo(pool).create(username="u1", password_hash="hash", role="user")
    AgentRepo(pool).create(agent_id="agent-1", user_id=uid, name="a1")
    cron_repo = CronJobRepo(pool)
    cron_repo.create(
        cron_id="cron-live",
        agent_id="agent-1",
        user_id=uid,
        trigger="interval:3600",
        prompt="hi",
        session_key="dashboard:1",
    )
    cron_repo.create(
        cron_id="cron-dead",
        agent_id="agent-1",
        user_id=uid,
        trigger="interval:3600",
        prompt="hi",
        session_key="dashboard:1",
    )
    assert cron_repo.claim_run("cron-live", owner="inst-a", lease_seconds=90) is not None

    run_repo = CronRunRepo(pool)
    run_repo.open(
        run_id="run-live",
        cron_id="cron-live",
        agent_id="agent-1",
        user_id=uid,
        session_key="dashboard:1",
    )
    run_repo.attach("run-live", status="running", started=True)
    run_repo.open(
        run_id="run-dead",
        cron_id="cron-dead",
        agent_id="agent-1",
        user_id=uid,
        session_key="dashboard:1",
    )
    run_repo.attach("run-dead", status="waiting_approval", started=True)

    closed = run_repo.finish_orphaned()
    assert closed == 1
    assert run_repo.list_for_cron("cron-live")[0].status == "running"
    dead = run_repo.list_for_cron("cron-dead")[0]
    assert dead.status == "failed"
    assert dead.error == "worker lease expired"
    assert dead.finished_at is not None

    # A late approval response from the old worker must not revive a closed run.
    run_repo.attach("run-dead", status="running", pending_id="")
    assert run_repo.list_for_cron("cron-dead")[0] == dead
    run_repo.finish("run-dead", status="succeeded", summary="late result")
    assert run_repo.list_for_cron("cron-dead")[0] == dead
    pool.close()
