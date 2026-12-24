"""Gated PostgreSQL control-plane integration tests.

Set ``OCTOP_TEST_DATABASE_URL`` to a **dedicated** database (tests DROP SCHEMA public).
Example::

    export OCTOP_TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:15432/octop_test'

Avoid pointing at a shared app DB (locks from other sessions will hang resets).
Without the env var these tests are skipped — default CI stays SQLite-only.
"""

from __future__ import annotations

import os
import shutil
import threading
import time
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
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
