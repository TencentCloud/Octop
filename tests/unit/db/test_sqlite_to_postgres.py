"""SQLite → PostgreSQL CLI and transfer safety checks."""

from __future__ import annotations

import json
import os
import uuid
from collections.abc import Iterator
from pathlib import Path

import psycopg
import pytest
from click.testing import CliRunner
from psycopg import sql
from psycopg.conninfo import make_conninfo
from tests.support.postgresql import requires_postgresql

from octop.cli.main import cli
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import PostgresPool, SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.knowledge import KnowledgeRepo
from octop.infra.db.repos.search_outbox import SearchOutboxRepo
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.db.repos.skill_packages import SkillPackageRepo
from octop.infra.db.repos.thread_messages import ThreadMessageRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.db.sqlite_to_postgres import MigrationError, migrate_sqlite_to_postgres


@pytest.fixture
def source(tmp_path: Path) -> Iterator[SqlitePool]:
    db = SqlitePool(tmp_path / "source #1.db")
    try:
        run_migrations(db)
        yield db
    finally:
        db.close()


def _command(source: SqlitePool) -> list[str]:
    return ["--json", "migrate", "sqlite-to-postgres", "--from", str(source.path)]


def test_requires_separate_target(source: SqlitePool, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("OCTOP_MIGRATE_DATABASE_URL", raising=False)
    monkeypatch.setenv("OCTOP_DATABASE_URL", "postgresql://invalid/dont-open")
    result = CliRunner().invoke(cli, _command(source))
    assert result.exit_code == 1
    assert "OCTOP_MIGRATE_DATABASE_URL" in result.output


@pytest.mark.parametrize("unsupported", ["knowledge", "skills", "version"])
def test_refuse_incomplete_transfer_before_connecting(source: SqlitePool, unsupported: str) -> None:
    if unsupported == "knowledge":
        owner = UserRepo(source).create(username="owner", role="admin")
        KnowledgeRepo(source).create_base(owner_user_id=owner, name="base")
    elif unsupported == "skills":
        SkillPackageRepo(source).create(id="pkg", name="package", created_by="owner")
    else:
        with source.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = 0")
    with pytest.raises(MigrationError, match="schema" if unsupported == "version" else "content"):
        migrate_sqlite_to_postgres(source.path, "invalid", dry_run=False)


def test_target_error_is_redacted(source: SqlitePool) -> None:
    env = {"OCTOP_MIGRATE_DATABASE_URL": "invalid secret-token"}
    result = CliRunner().invoke(cli, _command(source), env=env)
    assert result.exit_code == 1
    assert "secret-token" not in result.output


@pytest.fixture
def target() -> Iterator[str]:
    url = os.environ["OCTOP_TEST_DATABASE_URL"]
    database = "octop_transfer_" + uuid.uuid4().hex
    with psycopg.connect(url, autocommit=True) as admin:
        try:
            admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(database)))
        except psycopg.errors.InsufficientPrivilege:
            pytest.skip("The PostgreSQL test role needs CREATEDB for an isolated target")
        try:
            yield make_conninfo(url, dbname=database)
        finally:
            admin.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(database)))


@requires_postgresql
@pytest.mark.postgresql
def test_dry_run_transfer_and_refuse_overwrite(source: SqlitePool, target: str) -> None:
    user = UserRepo(source).create(
        username="测试", role="admin", permissions=["channels"], email="user@example.org"
    )
    removed = UserRepo(source).create(username="gone", role="user")
    original = '{"memory":{"capture_enabled":false}}'
    explicit = '{"memory":{"backend":{"type":"sqlite","db_path":"custom.sqlite"}}}'
    agents = AgentRepo(source)
    agents.create(agent_id="one", user_id=user, name="One", config_json=original)
    agents.create(agent_id="two", user_id=user, name="Two", config_json=explicit)
    SecretRepo(source).put("sample", b"\x00\xff\\\t")
    search = SearchOutboxRepo(source)
    search.activate_user(user)
    assert search.claim_lease("sqlite", "source-token") is not None
    UserRepo(source).delete(removed)
    assert search.fetch_outbox_batch()[0].op == "delete_user"
    with source.transaction() as conn:
        conn.execute("UPDATE settings SET value = 'other' WHERE key = 'active_stt_provider'")
        conn.execute(
            "INSERT INTO threads(thread_id, agent_id, user_id, channel_type, session_key, "
            "last_active, created_at) VALUES ('thread', 'one', ?, 'dashboard', 'session', 1, 1)",
            (user,),
        )
        conn.execute(
            "INSERT INTO thread_messages(thread_id, seq, role, message_json, created_at) "
            "VALUES ('thread', 1, 'user', ?, 4102444800)",
            ('{"text":"你好"}',),
        )
    ThreadMessageRepo(source).mark_projection("thread", "ready")
    search.upsert_thread_state("thread", status="ready", indexed_generation=1, indexed_max_seq=1)

    runner = CliRunner()
    env = {"OCTOP_MIGRATE_DATABASE_URL": target}
    preview = runner.invoke(cli, [*_command(source), "--dry-run"], env=env)
    assert preview.exit_code == 0, preview.output
    assert json.loads(preview.output)["dry_run"] is True
    with psycopg.connect(target) as check:
        assert check.execute("SELECT to_regclass('public.users')").fetchone() == (None,)

    result = runner.invoke(cli, _command(source), env=env)
    assert result.exit_code == 0, result.output
    report = json.loads(result.output)
    assert report["dry_run"] is False and report["rows"]["users"] == 1
    with pytest.raises(MigrationError, match="target"):
        migrate_sqlite_to_postgres(source.path, target, dry_run=False)
    assert agents.get("one").config_json == original
    pg = PostgresPool(target)
    try:
        run_migrations(pg)
        assert UserRepo(pg).get(user) == UserRepo(source).get(user)
        assert UserRepo(pg).create(username="next", role="user") > removed
        assert SecretRepo(pg).get("sample") == SecretRepo(source).get("sample")
        assert AgentRepo(pg).get("two").config_json == explicit
        memory = json.loads(AgentRepo(pg).get("one").config_json)["memory"]
        assert memory == {"capture_enabled": False, "backend": {"type": "sqlite"}}
        pg_search = SearchOutboxRepo(pg)
        assert pg_search.list_activated_user_ids() == {user}
        assert ThreadMessageRepo(pg).projection_status("thread") == "ready"
        assert pg_search.get_thread_state("thread") is None
        assert pg_search.fetch_outbox_batch() == []
        assert pg_search.claim_lease("postgres", "target-token") is not None
        with pg.connect() as conn:
            assert conn.execute("SELECT 1 FROM search_index_meta").fetchone() is None
            assert conn.execute("SELECT 1 FROM thread_search_docs").fetchone() is None
            row = conn.execute("SELECT message_json, created_at FROM thread_messages").fetchone()
            assert row[0] == '{"text":"你好"}' and row[1] == 4102444800
            assert (
                conn.execute(
                    "SELECT value FROM settings WHERE key = 'active_stt_provider'"
                ).fetchone()[0]
                == "other"
            )
    finally:
        pg.close()


@requires_postgresql
@pytest.mark.postgresql
def test_late_copy_error_rolls_back_schema_and_data(source: SqlitePool, target: str) -> None:
    UserRepo(source).create(username="personal", role="admin")
    with source.connect() as conn:
        conn.execute("UPDATE users SET permissions = 'private-invalid-json'")
    result = CliRunner().invoke(cli, _command(source), env={"OCTOP_MIGRATE_DATABASE_URL": target})
    assert result.exit_code == 1
    assert "users" in result.output and "private-invalid-json" not in result.output
    with psycopg.connect(target) as check:
        assert check.execute("SELECT to_regclass('public.settings')").fetchone() == (None,)


@requires_postgresql
@pytest.mark.postgresql
@pytest.mark.parametrize(
    "ddl",
    [
        "ALTER TABLE users ADD COLUMN extra TEXT",
        "ALTER TABLE search_index_outbox ADD COLUMN extra TEXT",
        "CREATE TABLE unexpected (id INTEGER)",
        "CREATE TABLE thread_search_docs (doc_id INTEGER)",
        "DROP TABLE search_thread_state",
    ],
)
def test_schema_drift_leaves_target_empty(source: SqlitePool, target: str, ddl: str) -> None:
    with source.connect() as conn:
        conn.execute(ddl)
    with pytest.raises(MigrationError, match="schema"):
        migrate_sqlite_to_postgres(source.path, target, dry_run=False)
    with psycopg.connect(target) as check:
        assert check.execute("SELECT to_regclass('public.users')").fetchone() == (None,)
