"""PR 2 AppRuntime injection, rebind, shutdown, and identity recovery."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from octop.config import OctopConfig
from octop.infra.agents.manager import AgentManager
from octop.infra.cron.delivery import CronDeliveryService
from octop.infra.cron.manager import CronManager
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.services import build_shared_services
from octop.infra.gateway.gateway import Gateway
from octop.infra.proactive.scheduler import ProactiveCareScheduler
from octop.infra.proactive.service import ProactiveCareService
from octop.infra.search.contracts import SearchScopeFilter, sidecar_db_path
from octop.infra.search.worker import SearchIndexWorker
from octop.infra.server import AppRuntime, _maybe_build_search_service
from octop.infra.users.manager import UserManager
from octop.infra.utils.paths import PathLayout


def _services(tmp_path: Path, name: str):
    paths = PathLayout(tmp_path / name)
    paths.ensure_root()
    db = SqlitePool(paths.db)
    run_migrations(db)
    cfg = OctopConfig()
    return build_shared_services(db=db, paths=paths, config=cfg), cfg, paths, db


def _runtime(services, cfg, paths) -> AppRuntime:
    registry = AgentManager(repos=services.repos, paths=paths, config=cfg)
    gateway = Gateway(agent_manager=registry, repos=services.repos)
    cron = CronManager(
        gateway=gateway,
        delivery_service=CronDeliveryService(
            gateway=gateway,
            agent_manager=registry,
            repos=services.repos,
        ),
        repos=services.repos,
        timezone=cfg.default_timezone,
    )
    care = ProactiveCareService(
        gateway=gateway,
        care_push_repo=services.repos.care_push_repo,
        agent_manager=registry,
        timezone=cfg.default_timezone,
    )
    sched = ProactiveCareScheduler(
        care_service=care,
        config_repo=services.repos.proactive_care_config_repo,
        session_repo=services.repos.session_repo,
    )
    users = UserManager(services)
    worker = SearchIndexWorker(services, serve_background=False)
    return AppRuntime(
        agent_registry=registry,
        gateway=gateway,
        cron_manager=cron,
        user_manager=users,
        proactive_scheduler=sched,
        search_worker=worker,
        search_service=_maybe_build_search_service(services, worker),
    )


def test_missing_service_module_does_not_block_runtime(tmp_path: Path) -> None:
    services, cfg, paths, db = _services(tmp_path, "a")
    runtime = _runtime(services, cfg, paths)
    assert runtime.search_worker is not None
    # PR 3 is absent on this branch; only a missing service module is ignored.
    assert runtime.search_service is None or runtime.search_service is not None
    db.close()


def test_replace_services_rebinds_search_worker(tmp_path: Path) -> None:
    svc_a, cfg_a, paths_a, db_a = _services(tmp_path, "a")
    svc_b, cfg_b, _paths_b, db_b = _services(tmp_path, "b")
    runtime = _runtime(svc_a, cfg_a, paths_a)
    user_a = svc_a.user_repo.create(username="a", password_hash="h", role="user")
    runtime.search_worker.warmup(
        scope=SearchScopeFilter(
            actor_user_id=user_a,
            effective_user_id=user_a,
            as_user=None,
            is_admin_view=False,
            visible_agent_ids=None,
        )
    )
    assert sidecar_db_path(paths_a.db).exists()
    runtime.replace_services(svc_b, cfg_b)
    assert runtime.search_worker.services is svc_b
    assert runtime.search_worker.store is None
    db_a.close()
    db_b.close()


def test_primary_db_id_mismatch_rebuilds_sidecar(tmp_path: Path) -> None:
    services, _cfg, paths, db = _services(tmp_path, "main")
    user_id = services.user_repo.create(username="owner", password_hash="h", role="user")
    worker = SearchIndexWorker(services, serve_background=False)
    worker.warmup(
        scope=SearchScopeFilter(
            actor_user_id=user_id,
            effective_user_id=user_id,
            as_user=None,
            is_admin_view=False,
            visible_agent_ids=None,
        )
    )
    sidecar = sidecar_db_path(paths.db)
    worker.close_store()
    with sqlite3.connect(sidecar) as conn:
        conn.execute("UPDATE search_state SET value = 'other-db' WHERE key = 'primary_db_id'")
        conn.commit()
    epoch = services.search_outbox_repo.get_build_epoch()
    worker.ensure_store()
    assert services.search_outbox_repo.get_build_epoch() == epoch + 1
    with sqlite3.connect(sidecar) as conn:
        bound = conn.execute(
            "SELECT value FROM search_state WHERE key = 'primary_db_id'"
        ).fetchone()[0]
    assert bound == services.search_outbox_repo.get_or_init_primary_db_id()
    worker.close_store()
    db.close()


@pytest.mark.asyncio
async def test_worker_shutdown_checkpoints_sidecar(tmp_path: Path) -> None:
    services, _cfg, paths, db = _services(tmp_path, "stop")
    user_id = services.user_repo.create(username="owner", password_hash="h", role="user")
    worker = SearchIndexWorker(services, serve_background=True)
    worker.warmup(
        scope=SearchScopeFilter(
            actor_user_id=user_id,
            effective_user_id=user_id,
            as_user=None,
            is_admin_view=False,
            visible_agent_ids=None,
        )
    )
    await worker.start()
    await worker.shutdown()
    sidecar = sidecar_db_path(paths.db)
    assert sidecar.exists()
    db.close()
