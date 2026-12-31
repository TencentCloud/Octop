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
from octop.config import DatabaseConfig
from octop.infra.db.file_store import open_postgres_files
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
from octop.infra.knowledge.blobs import KnowledgeBlobs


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
def test_postgres_knowledge_upgrade_and_dual_read(
    target: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Exercise v35 -> v36 in an isolated database, including real Harness JSONB rows."""
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    database = DatabaseConfig(driver="postgresql", url=target)
    pg = PostgresPool(target)
    try:
        run_migrations(pg)
        repo = KnowledgeRepo(pg)
        user = UserRepo(pg).create(username="owner", role="admin")
        kb = repo.create_base(owner_user_id=user, name="Upgrade")
        old = repo.create_document(
            kb_id=kb.id, filename="old.pdf", content_type="application/pdf", byte_size=2
        )
        with pg.transaction() as conn:
            conn.execute("ALTER TABLE knowledge_documents DROP COLUMN blob_key")
            conn.execute("DROP TABLE public.knowledge_blobs")
            conn.execute("UPDATE _schema_version SET version = 35")
        legacy = open_postgres_files(database, schema="public", table="knowledge_files")
        old_path = f"{kb.id}/docs/{old.id}.pdf"
        assert not legacy.upload_files([("/" + old_path, b"\xff\x00")])[0].error
        run_migrations(pg)
        run_migrations(pg)
        assert repo.get_document(old.id).blob_key == ""
        with pg.connect() as conn:
            assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 37
            assert conn.execute("SELECT to_regclass('public.idx_knowledge_blobs_kb')").fetchone()[0]

        blobs = KnowledgeBlobs(database, pool=pg)
        assert blobs.read_bytes(kb.id, old.id, "old.pdf", blob_key="") == b"\xff\x00"
        assert blobs.read_bytes(kb.id, old.id, "renamed.txt", blob_key=old_path) == b"\xff\x00"
        key = f"{kb.id}/blobs/new"
        data = b"\x00\xff\x01"
        local = blobs.write(kb.id, "new", "a.pdf", data)
        blobs.write_parsed_text(kb.id, "new", "预览")
        assert blobs.read_parsed_text(kb.id, "new") == "预览"
        local.unlink()
        assert blobs.ensure_local(kb.id, "new", "b", blob_key=key).read_bytes() == data
        with pg.connect() as conn:
            row = conn.execute(
                "SELECT content, byte_size, pg_typeof(content)::text FROM public.knowledge_blobs WHERE blob_key = ?",
                (key,),
            ).fetchone()
            assert (row[0], row[1], row[2]) == (data, len(data), "bytea")
        blobs.write(kb.id, "new", "b", b"new")
        assert blobs.read_parsed_text(kb.id, "new") is None
        blobs.write_parsed_text(kb.id, "new", "again")
        blobs.write("other", "new", "b", data)
        blobs.delete_many(kb.id, [(old.id, "renamed.txt", old_path), ("new", "b", key)])
        with pg.connect() as conn:
            assert conn.execute("SELECT path FROM public.knowledge_files").fetchall() == []
            assert [
                r[0] for r in conn.execute("SELECT kb_id FROM public.knowledge_blobs").fetchall()
            ] == ["other"]
        blobs.delete_base("other")
        assert not blobs.exists("other", "new", "b")
    finally:
        pg.close()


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


@requires_postgresql
@pytest.mark.postgresql
def test_postgres_knowledge_jobs_upgrade_and_skip_locked(target: str) -> None:
    pg = PostgresPool(target)
    try:
        run_migrations(pg)
        repo = KnowledgeRepo(pg)
        owner = UserRepo(pg).create(username="owner", role="admin")
        kb = repo.create_base(owner_user_id=owner, name="Jobs")
        doc = repo.create_document(
            kb_id=kb.id, filename="old.md", content_type="text/markdown", byte_size=1
        )
        with pg.transaction() as conn:
            conn.execute("ALTER TABLE knowledge_documents DROP COLUMN generation")
            conn.execute("DROP TABLE knowledge_jobs")
            conn.execute("UPDATE _schema_version SET version = 36")
        run_migrations(pg)
        run_migrations(pg)
        assert repo.get_document(doc.id).generation == 1
        assert repo.resume_pending_documents() == [repo.get_document(doc.id)]
        with pg.transaction() as conn:
            assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 37
            assert conn.execute("SELECT to_regclass('public.idx_knowledge_jobs_claim')").fetchone()[
                0
            ]
            conn.execute("SELECT job_id FROM knowledge_jobs FOR UPDATE").fetchall()
            assert repo.jobs.claim_next("index", "skipped", 90) is None
        job = repo.jobs.claim_job(kb.id, doc.id, "index", "peer", 90)
        assert job and repo.jobs.renew_lease(job.job_id, "peer", 180)
        assert not repo.resume_pending_documents()
        assert not repo.jobs.reclaim_expired_targets()
        assert repo.jobs.reclaim_expired_jobs(job.lease_until) == 0
        assert repo.jobs.fail_job(job.job_id, "peer", "failed")
        assert repo.get_document(doc.id).status == "failed"
        assert repo.reindex_all_documents("new")[0].generation == 2
        assert repo.jobs.claim_next("index", "crashed", 0)
        with pg.transaction() as conn:
            conn.execute("SELECT document_id FROM knowledge_documents FOR UPDATE").fetchall()
            assert repo.jobs.reclaim_expired_targets() == []
        assert repo.jobs.reclaim_expired_targets() == [("index", kb.id, doc.id)]
        assert repo.get_document(doc.id).status == "pending"
        assert not repo.jobs.reclaim_expired_targets()
        retry = repo.jobs.claim_next("index", "next", 90)
        with repo.jobs.publish_index(retry, 2, 16, None) as current:
            assert current
        assert repo.get_document(doc.id).status == "ready"
        assert repo.get_base(kb.id).embedding_dim == 16
        assert repo.jobs.enqueue_job(kb.id, doc.id, "graph", 2)
        assert repo.jobs.claim_next("graph", "builder", 90)
        repo.delete_base(kb.id)
        with pg.connect() as conn:
            assert (
                conn.execute(
                    "SELECT status FROM knowledge_jobs WHERE job_type = 'graph'"
                ).fetchone()[0]
                == "cancelled"
            )
    finally:
        pg.close()
