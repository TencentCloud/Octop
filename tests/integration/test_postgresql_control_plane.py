"""Gated PostgreSQL control-plane integration tests.

Set ``OCTOP_TEST_DATABASE_URL`` to a **dedicated** database (tests DROP SCHEMA public).
Example::

    export OCTOP_TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:15432/octop_test'

Avoid pointing at a shared app DB (locks from other sessions will hang resets).
Without the env var these tests are skipped — default CI stays SQLite-only.
"""

from __future__ import annotations

import asyncio
import os
import shutil
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock
from urllib.parse import urlparse

import pytest

from octop.infra.db.pool import PostgresPool
from tests.support.postgresql import requires_postgresql


def _conninfo() -> str:
    return os.environ["OCTOP_TEST_DATABASE_URL"]


def _reset_public_schema(pool: object) -> None:
    with pool.connect() as conn:  # type: ignore[attr-defined]
        conn.execute("DROP SCHEMA public CASCADE")
        conn.execute("CREATE SCHEMA public")
        conn.execute("GRANT ALL ON SCHEMA public TO CURRENT_USER")
        conn.execute("COMMIT")


def _pg_payload_from_url(url: str) -> dict[str, object]:
    parsed = urlparse(url)
    return {
        "driver": "postgresql",
        "host": parsed.hostname or "127.0.0.1",
        "port": parsed.port or 5432,
        "database": (parsed.path or "/octop").lstrip("/") or "octop",
        "user": parsed.username or "postgres",
        "password": parsed.password or "",
        "url": url,
    }


def _isolated_auth_pool() -> tuple[PostgresPool, str, str]:
    import psycopg
    from psycopg.conninfo import conninfo_to_dict, make_conninfo

    schema = "auth_counter_" + uuid.uuid4().hex[:12]
    application_name = "octop-auth-counter-" + uuid.uuid4().hex[:8]
    url = _conninfo()
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(f'CREATE SCHEMA "{schema}"')
    info = conninfo_to_dict(url)
    info["options"] = f"-c search_path={schema}"
    info["application_name"] = application_name
    return PostgresPool(make_conninfo(**info), min_size=1, max_size=8), schema, application_name


def _wait_for_pg_lock_waiters(application_name: str, expected: int) -> None:
    import psycopg

    deadline = time.monotonic() + 10
    observed = 0
    with psycopg.connect(_conninfo(), autocommit=True) as conn:
        while time.monotonic() < deadline:
            row = conn.execute(
                "SELECT count(*) FROM pg_stat_activity "
                "WHERE application_name = %s AND wait_event_type = 'Lock'",
                (application_name,),
            ).fetchone()
            observed = int(row[0])
            if observed >= expected:
                return
            time.sleep(0.01)
    raise AssertionError(f"only {observed} of {expected} workers reached a PostgreSQL lock wait")


def _run_with_pg_row_lock(
    pool: PostgresPool,
    application_name: str,
    lock_sql: str,
    row_id: int,
    operation: Callable[[], object],
) -> list[object]:
    worker_count = 5
    start = threading.Barrier(worker_count + 1)

    def worker() -> object:
        start.wait(timeout=10)
        return operation()

    with pool.connect() as holder:
        holder.execute("BEGIN")
        holder.execute(lock_sql, (row_id,))
        with ThreadPoolExecutor(max_workers=worker_count) as executor:
            futures = [executor.submit(worker) for _ in range(worker_count)]
            start.wait(timeout=10)
            try:
                _wait_for_pg_lock_waiters(application_name, worker_count)
            finally:
                holder.execute("ROLLBACK")
            return [future.result(timeout=10) for future in futures]


def _drop_auth_test_schema(pool: PostgresPool, schema: str) -> None:
    import psycopg

    pool.close()
    with psycopg.connect(_conninfo(), autocommit=True) as conn:
        conn.execute(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE')


@pytest.fixture
def agent_quota_pools() -> Iterator[tuple[PostgresPool, PostgresPool]]:
    import psycopg
    from psycopg.conninfo import conninfo_to_dict, make_conninfo

    from octop.infra.db.migrate import run_migrations

    schema = "agent_quota_" + uuid.uuid4().hex[:12]
    with psycopg.connect(_conninfo(), autocommit=True) as conn:
        conn.execute(f'CREATE SCHEMA "{schema}"')
    info = conninfo_to_dict(_conninfo())
    info["options"] = f"-c search_path={schema} -c statement_timeout=15000"
    conninfo = make_conninfo(**info)
    migration_pool = PostgresPool(conninfo)
    first = PostgresPool(conninfo, max_size=1)
    second = PostgresPool(conninfo, max_size=1)
    try:
        try:
            run_migrations(migration_pool)
        finally:
            migration_pool.close()
        yield first, second
    finally:
        first.close()
        second.close()
        with psycopg.connect(_conninfo(), autocommit=True) as conn:
            conn.execute(f'DROP SCHEMA "{schema}" CASCADE')


@requires_postgresql
@pytest.mark.postgresql
def test_pg_concurrent_agent_creation_enforces_quota(
    agent_quota_pools: tuple[PostgresPool, PostgresPool],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import psycopg

    from octop.infra.agents.manager import AgentCreateSpec, AgentManager
    from octop.infra.db.repos.agents import AgentRepo
    from octop.infra.db.services import RepoBundle
    from octop.infra.errors import ErrorCode, OctopError
    from octop.infra.utils.paths import PathLayout

    repos = [RepoBundle.from_pool(pool) for pool in agent_quota_pools]
    uid = repos[0].user_repo.create(username="quota_user", password_hash="h", role="user")
    repos[0].user_policy_repo.set(uid, "max_agents", "1")
    paths = PathLayout(tmp_path)
    managers = [AgentManager(repos=repo, paths=paths) for repo in repos]
    starts = [AsyncMock(return_value=None) for _ in managers]
    for manager, start in zip(managers, starts, strict=True):
        monkeypatch.setattr(manager, "_start_agent", start)

    ready = threading.Barrier(3)
    original_create = AgentRepo.create

    def create_after_both_prechecks(self: AgentRepo, **kwargs: Any) -> str:
        ready.wait(timeout=10)
        return original_create(self, **kwargs)

    monkeypatch.setattr(AgentRepo, "create", create_after_both_prechecks)
    pids = []
    for pool in agent_quota_pools:
        with pool.connect() as conn:
            pids.append(conn.execute("SELECT pg_backend_pid()").fetchone()[0])

    def create(index: int) -> str | OctopError:
        try:
            row = asyncio.run(
                managers[index].create(
                    AgentCreateSpec(agent_id=f"quota{index}", name=f"expert-{index}", user_id=uid)
                )
            )
            return row.agent_id
        except OctopError as exc:
            return exc

    with ThreadPoolExecutor(max_workers=2) as workers:
        with (
            psycopg.connect(_conninfo(), autocommit=True) as blocker,
            blocker.transaction(),
        ):
            with agent_quota_pools[0].connect() as conn:
                schema = conn.execute("SELECT current_schema()").fetchone()[0]
            blocker.execute(f'SELECT id FROM "{schema}".users WHERE id = %s FOR UPDATE', (uid,))
            futures = [workers.submit(create, index) for index in range(2)]
            ready.wait(timeout=10)
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                waiting = blocker.execute(
                    "SELECT COUNT(*) FROM pg_locks WHERE pid = ANY(%s) AND NOT granted",
                    (pids,),
                ).fetchone()[0]
                if waiting == 2:
                    break
                time.sleep(0.01)
            else:
                pytest.fail("both agent creators did not reach the user row lock")
        results = [future.result(timeout=10) for future in futures]

    successes = [result for result in results if isinstance(result, str)]
    errors = [result for result in results if isinstance(result, OctopError)]
    assert len(successes) == 1, results
    assert len(errors) == 1, results
    assert errors[0].code is ErrorCode.AGENT_QUOTA_EXCEEDED
    assert errors[0].details == {"used": 1, "quota": 1}
    assert repos[0].agent_repo.count_by_user(uid, kind="expert") == 1
    rejected_id = ({"quota0", "quota1"} - set(successes)).pop()
    assert not paths.agent_workspace(rejected_id).exists()
    assert sum(start.await_count for start in starts) == 1
    assert len(repos[0].audit_repo.query(action="agent.create")) == 1


@requires_postgresql
@pytest.mark.postgresql
def test_pg_team_creation_bypasses_agent_quota(
    agent_quota_pools: tuple[PostgresPool, PostgresPool],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.infra.agents.manager import AgentCreateSpec, AgentManager
    from octop.infra.db.services import RepoBundle
    from octop.infra.utils.paths import PathLayout

    repos = RepoBundle.from_pool(agent_quota_pools[0])
    uid = repos.user_repo.create(username="team_owner", password_hash="h", role="user")
    repos.user_policy_repo.set(uid, "max_agents", "1")
    repos.agent_repo.create(agent_id="expert", user_id=uid, name="expert")
    manager = AgentManager(repos=repos, paths=PathLayout(tmp_path))
    monkeypatch.setattr(manager, "_start_agent", AsyncMock(return_value=None))
    monkeypatch.setattr(manager, "_backend_workspace_for_row", MagicMock())
    monkeypatch.setattr("octop.infra.agents.teams.service.seed_team_template", AsyncMock())
    for index in range(2):
        row = asyncio.run(
            manager.create(AgentCreateSpec(name=f"team-{index}", user_id=uid, kind="team"))
        )
        assert row.kind == "team"
    assert repos.agent_repo.count_by_user(uid, kind="team") == 2
    assert repos.agent_repo.count_by_user(uid, kind="expert") == 1


@requires_postgresql
@pytest.mark.postgresql
def test_pg_agent_quota_unowned_and_missing_user(
    agent_quota_pools: tuple[PostgresPool, PostgresPool],
) -> None:
    import psycopg

    from octop.infra.db.repos.agents import AgentRepo

    repo = AgentRepo(agent_quota_pools[0])
    repo.create(agent_id="system", user_id=None, name="system", max_agents=0)
    assert repo.get("system") is not None
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        repo.create(agent_id="orphan", user_id=999999, name="orphan", max_agents=1)
    assert repo.get("orphan") is None


@requires_postgresql
@pytest.mark.postgresql
def test_pg_readiness_uses_bounded_checkout_and_preserves_session_timeout() -> None:
    from psycopg_pool import PoolTimeout

    pool = PostgresPool(_conninfo(), max_size=1)
    try:
        with pool.connect() as conn:
            original_timeout = conn.execute("SHOW statement_timeout").fetchone()[0]
            with pytest.raises(PoolTimeout):
                pool.check_ready()
        assert pool.check_ready()
        with pool.connect() as conn:
            assert conn.execute("SHOW statement_timeout").fetchone()[0] == original_timeout
    finally:
        pool.close()


@requires_postgresql
@pytest.mark.postgresql
def test_pg_migrate_and_user_roundtrip() -> None:
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.pool import PostgresPool
    from octop.infra.db.repos.users import UserRepo

    pool = PostgresPool(_conninfo())
    try:
        _reset_public_schema(pool)
        run_migrations(pool)
        repo = UserRepo(pool)
        username = f"pg_tester_{uuid.uuid4().hex[:8]}"
        uid = repo.create(username=username, password_hash="x", role="user")
        row = repo.get(uid)
        assert row is not None
        assert row.username == username
    finally:
        pool.close()


@requires_postgresql
@pytest.mark.postgresql
def test_pg_control_plane_repo_smoke() -> None:
    """Exercise the main control-plane repos on a live PG schema."""
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.pool import PostgresPool
    from octop.infra.db.repos.agents import AgentRepo
    from octop.infra.db.repos.channels import ChannelRepo
    from octop.infra.db.repos.cron import CronJobRepo
    from octop.infra.db.repos.providers import ProviderRepo
    from octop.infra.db.repos.sessions import SessionRepo
    from octop.infra.db.repos.threads import ThreadRepo
    from octop.infra.db.repos.users import UserRepo
    from octop.infra.gateway.threads import ThreadRegistry
    from octop.infra.utils.ulid import new_ulid

    pool = PostgresPool(_conninfo())
    try:
        _reset_public_schema(pool)
        run_migrations(pool)

        users = UserRepo(pool)
        uid = users.create(username=f"u_{uuid.uuid4().hex[:8]}", password_hash="h", role="admin")
        aid = new_ulid()
        AgentRepo(pool).create(agent_id=aid, user_id=uid, name="bot")
        assert AgentRepo(pool).get(aid) is not None

        cid = new_ulid()
        ChannelRepo(pool).create(
            channel_id=cid,
            agent_id=aid,
            user_id=uid,
            kind="slack",
            name="main",
            config_json="{}",
        )
        assert ChannelRepo(pool).get(cid) is not None

        sk = ThreadRegistry.dashboard_key(agent_id=aid, user_id=uid)
        tid = f"thr_{uuid.uuid4().hex[:10]}"
        ThreadRepo(pool).insert(
            thread_id=tid,
            agent_id=aid,
            user_id=uid,
            channel_type="dashboard",
            session_key=sk,
        )
        SessionRepo(pool).upsert(
            session_key=sk,
            agent_id=aid,
            user_id=uid,
            channel_type="dashboard",
            chat_type="dm",
            thread_id=tid,
        )
        assert SessionRepo(pool).get(sk) is not None
        assert ThreadRepo(pool).get(tid) is not None

        from octop.infra.db.repos.usage import UsageRepo

        running = '{"id":"t1","status":"running"}'
        assert ThreadRepo(pool).save_turn(tid, "t1", running, None)
        usage = UsageRepo(pool)
        for expected in (True, False):
            row_id = usage.record(
                agent_id=aid,
                user_id=uid,
                thread_id=tid,
                turn_id="t1",
                expected_turn=running,
                outcome_json='{"id":"t1","status":"failed"}',
                input_tokens=0,
                output_tokens=0,
                model_calls=0,
            )
            assert bool(row_id) == expected
        current = ThreadRepo(pool).get(tid)
        assert current and current.last_turn == {"id": "t1", "status": "failed"}
        assert usage.thread_totals(agent_id=aid, thread_id=tid)["turns"] == 1

        cron_id = new_ulid()
        CronJobRepo(pool).create(
            cron_id=cron_id,
            agent_id=aid,
            user_id=uid,
            trigger="0 9 * * *",
            prompt="ping",
            session_key=sk,
        )
        assert CronJobRepo(pool).get(cron_id) is not None

        ProviderRepo(pool).create(
            name=f"p_{uuid.uuid4().hex[:6]}",
            kind="openai",
            base_url="https://api.openai.com/v1",
            api_key="sk-test",
        )
        assert len(ProviderRepo(pool).list_all()) >= 1
    finally:
        pool.close()


@requires_postgresql
@pytest.mark.postgresql
def test_pg_auth_failure_counters_serialize_concurrent_failures() -> None:
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.repos.users import UserRepo

    pool, schema, application_name = _isolated_auth_pool()
    try:
        run_migrations(pool)
        users = UserRepo(pool)
        user_id = users.create(
            username=f"auth_counter_{uuid.uuid4().hex[:8]}", password_hash="x", role="user"
        )
        now = 1_800_000_000

        login_results = _run_with_pg_row_lock(
            pool,
            application_name,
            "SELECT id FROM users WHERE id = ? FOR UPDATE",
            user_id,
            lambda: users.record_failed_login(
                user_id, max_attempts=5, lockout_seconds=900, now=now
            ),
        )
        row = users.get(user_id)
        assert row is not None
        assert login_results.count(900) == 1
        assert row.login_failed_count == 0
        assert row.login_locked_until == now + 900
        assert (
            users.record_failed_login(user_id, max_attempts=5, lockout_seconds=900, now=now + 1)
            == 899
        )
        row = users.get(user_id)
        assert row is not None and row.login_failed_count == 0

        mfa_results = _run_with_pg_row_lock(
            pool,
            application_name,
            "SELECT id FROM users WHERE id = ? FOR UPDATE",
            user_id,
            lambda: users.record_mfa_failure(user_id, max_attempts=5, lockout_seconds=900, now=now),
        )
        row = users.get(user_id)
        assert row is not None
        assert mfa_results.count(900) == 1
        assert row.mfa_failed_count == 0
        assert row.mfa_locked_until == now + 900
        assert (
            users.record_mfa_failure(user_id, max_attempts=5, lockout_seconds=900, now=now + 1)
            == 899
        )
        row = users.get(user_id)
        assert row is not None and row.mfa_failed_count == 0
    finally:
        _drop_auth_test_schema(pool, schema)


@requires_postgresql
@pytest.mark.postgresql
def test_pg_auth_challenge_attempts_serialize_and_burn() -> None:
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.repos.auth_challenges import KIND_MFA, AuthChallengeRepo
    from octop.infra.db.repos.users import UserRepo

    pool, schema, application_name = _isolated_auth_pool()
    try:
        run_migrations(pool)
        user_id = UserRepo(pool).create(
            username=f"challenge_counter_{uuid.uuid4().hex[:8]}",
            password_hash="x",
            role="user",
        )
        challenges = AuthChallengeRepo(pool)
        challenge = challenges.insert(
            kind=KIND_MFA,
            user_id=user_id,
            expires_at=1_900_000_000,
        )
        now = 1_800_000_000
        results = _run_with_pg_row_lock(
            pool,
            application_name,
            "SELECT id FROM auth_challenges WHERE id = ? FOR UPDATE",
            challenge.id,
            lambda: challenges.increment_attempts(challenge.id, max_attempts=5, now=now),
        )
        assert all(result is not None for result in results)
        row = challenges.get(challenge.id)
        assert row is not None
        assert row.attempts == 5
        assert row.consumed_at == now
        assert challenges.increment_attempts(challenge.id, max_attempts=5, now=now + 1) is None
    finally:
        _drop_auth_test_schema(pool, schema)


@requires_postgresql
@pytest.mark.postgresql
def test_pg_probe_ok() -> None:
    from octop.config import DatabaseConfig
    from octop.infra.db.probe import probe_database
    from octop.infra.utils.paths import PathLayout

    payload = _pg_payload_from_url(_conninfo())
    cfg = DatabaseConfig(
        driver="postgresql",
        url=str(payload["url"]),
        host=str(payload["host"]),
        port=int(payload["port"]),
        database=str(payload["database"]),
        user=str(payload["user"]),
        password=str(payload["password"]),
    )
    probe_database(cfg, PathLayout(Path("/tmp")))


@requires_postgresql
@pytest.mark.postgresql
def test_pg_backup_roundtrip(tmp_path: Path) -> None:
    if not shutil.which("pg_dump") or not shutil.which("pg_restore"):
        pytest.skip("pg_dump/pg_restore not on PATH")

    from octop.config import DatabaseConfig
    from octop.infra.backup.system_archive import create_system_backup, restore_system_backup
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.pool import PostgresPool
    from octop.infra.db.repos.users import UserRepo
    from octop.infra.utils.paths import PathLayout

    conninfo = _conninfo()
    payload = _pg_payload_from_url(conninfo)
    db_config = DatabaseConfig(
        driver="postgresql",
        url=conninfo,
        host=str(payload["host"]),
        port=int(payload["port"]),
        database=str(payload["database"]),
        user=str(payload["user"]),
        password=str(payload["password"]),
    )
    pool = PostgresPool(conninfo)
    try:
        _reset_public_schema(pool)
        run_migrations(pool)
        repo = UserRepo(pool)
        username = f"pg_bak_{uuid.uuid4().hex[:8]}"
        repo.create(username=username, password_hash="x", role="user")

        layout = PathLayout(tmp_path / ".octop")
        layout.root.mkdir(parents=True, exist_ok=True)
        layout.config.write_text('{"port": 8088}', encoding="utf-8")

        class Row:
            agent_id = "agent01"
            name = "Test"

        archive = tmp_path / "pg-backup.tar.gz"
        create_system_backup(
            paths=layout,
            agent_rows=[Row()],
            pool=pool,
            db_config=db_config,
            dest=archive,
        )

        _reset_public_schema(pool)
        run_migrations(pool)
        result = restore_system_backup(
            archive,
            paths=layout,
            pool=pool,
            db_config=db_config,
            restore_config=False,
        )
        assert result["database_driver"] == "postgresql"
        found = repo.get_by_username(username)
        assert found is not None
    finally:
        pool.close()


@requires_postgresql
@pytest.mark.postgresql
@pytest.mark.asyncio
async def test_setup_database_postgresql_bind(tmp_octop_home: Path) -> None:
    """Wizard: probe + bind live PostgreSQL, then create admin."""
    from octop.infra.db.pool import PostgresPool
    from octop.infra.setup.password_file import read_password
    from tests.support.app import octop_client

    pool = PostgresPool(_conninfo())
    try:
        _reset_public_schema(pool)
    finally:
        pool.close()

    payload = _pg_payload_from_url(_conninfo())
    async with octop_client(tmp_octop_home, bind_database=False) as (client, srv):
        assert srv.database_bound is False

        pw = read_password(tmp_octop_home)
        assert pw is not None
        verified = await client.post("/api/setup/verify-password", json={"password": pw})
        assert verified.status_code == 200, verified.text
        tok = verified.json()["wizard_token"]
        headers = {"Authorization": f"Bearer {tok}"}

        probed = await client.post("/api/setup/test-database", json=payload, headers=headers)
        assert probed.status_code == 200, probed.text
        assert probed.json()["ok"] is True

        bound = await client.post("/api/setup/database", json=payload, headers=headers)
        assert bound.status_code == 200, bound.text
        body = bound.json()
        assert body["ok"] is True
        assert body["driver"] == "postgresql"
        assert srv.database_bound is True

        status = await client.get("/api/setup/status")
        assert status.json()["database_bound"] is True
        assert status.json()["database_driver"] == "postgresql"

        created = await client.post(
            "/api/setup/initial-admin",
            json={"username": "admin", "password": "AdminPass1", "display_name": "Admin"},
            headers={"Authorization": f"Bearer {tok}"},
        )
        assert created.status_code in (200, 201), created.text
        assert srv.user_manager is not None
        assert srv.user_manager.count() == 1


@requires_postgresql
@pytest.mark.postgresql
def test_pg_knowledge_base_max_documents_schema_and_crud() -> None:
    """Ensure PostgreSQL fresh migration includes max_documents on knowledge_bases and CRUD works."""
    from octop.infra.db.migrate import run_migrations
    from octop.infra.db.pool import PostgresPool
    from octop.infra.db.repos.knowledge import KnowledgeRepo
    from octop.infra.db.repos.users import UserRepo

    pool = PostgresPool(_conninfo())
    try:
        _reset_public_schema(pool)
        run_migrations(pool)

        # 1. Assert schema column exists in information_schema
        with pool.connect() as conn:
            cursor = conn.execute(
                """
                SELECT column_name, data_type, column_default
                FROM information_schema.columns
                WHERE table_name = 'knowledge_bases' AND column_name = 'max_documents';
                """
            )
            col = cursor.fetchone()
            assert col is not None, (
                "max_documents column missing from knowledge_bases in PostgreSQL"
            )
            assert col[1] == "integer"
            assert "100" in str(col[2])

        # 2. Assert repo can insert and retrieve knowledge base with default max_documents
        users = UserRepo(pool)
        uid = users.create(
            username=f"kb_user_{uuid.uuid4().hex[:8]}", password_hash="h", role="admin"
        )
        repo = KnowledgeRepo(pool)
        kb_default = repo.create_base(
            owner_user_id=uid,
            name="Default Limit Base",
        )
        assert kb_default.max_documents == 100

        # 3. Assert repo can insert with explicit max_documents
        kb_custom = repo.create_base(
            owner_user_id=uid,
            name="Custom Limit Base",
            max_documents=50,
        )
        assert kb_custom.max_documents == 50

        # 4. Assert update_base works with max_documents
        repo.update_base(kb_custom.id, max_documents=200)
        fetched = repo.get_base(kb_custom.id)
        assert fetched is not None
        assert fetched.max_documents == 200
    finally:
        pool.close()
