"""tests/unit/test_db_pool.py"""

from __future__ import annotations

import os
import sqlite3
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool


@pytest.fixture
def db(tmp_path: Path) -> SqlitePool:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    return pool


def test_close_waits_for_in_flight_query(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "octop.db")
    entered = threading.Event()
    result: dict[str, int] = {}

    def query() -> None:
        with pool.connect() as conn:
            entered.set()
            time.sleep(0.2)
            result["row"] = int(conn.execute("SELECT 1").fetchone()[0])

    worker = threading.Thread(target=query)
    worker.start()
    assert entered.wait(2)
    pool.close()
    worker.join(2)
    assert not worker.is_alive()
    assert result["row"] == 1
    with pytest.raises(sqlite3.ProgrammingError), pool.connect():
        pass


def test_db_pool_creates_file(tmp_path: Path):
    db_path = tmp_path / "octop.db"
    SqlitePool(db_path)
    assert db_path.exists()


@pytest.mark.skipif(os.name != "posix", reason="POSIX-only mode bits")
def test_db_pool_file_is_0600(tmp_path: Path):
    db_path = tmp_path / "octop.db"
    SqlitePool(db_path)
    mode = db_path.stat().st_mode & 0o777
    assert mode == 0o600


@pytest.mark.parametrize("read_only", [False, True])
def test_close_waits_for_in_flight_connection(db: SqlitePool, read_only: bool) -> None:
    """Closing must not free the connection while another thread is inside it."""
    started = threading.Event()
    release = threading.Event()
    connect = db.read_connect if read_only else db.connect

    def hold() -> None:
        with connect() as conn:
            started.set()
            assert release.wait(timeout=5)
            conn.execute("SELECT 1").fetchone()

    holder = threading.Thread(target=hold)
    holder.start()
    assert started.wait(timeout=5)
    closer = threading.Thread(target=db.close)
    closer.start()
    closer.join(timeout=0.2)
    assert closer.is_alive()
    release.set()
    closer.join(timeout=5)
    holder.join(timeout=5)
    assert not closer.is_alive()
    assert not holder.is_alive()


def test_read_connect_does_not_wait_for_writer(tmp_path: Path) -> None:
    name = "目录 #1.db" if os.name == "nt" else "目录 #1?.db"
    pool = SqlitePool(tmp_path / name)

    def read() -> int:
        with pool.read_connect() as reader:
            assert reader.execute("PRAGMA query_only").fetchone()[0] == 1
            with pytest.raises(sqlite3.OperationalError, match="readonly"):
                reader.execute("INSERT INTO items VALUES (1)")
            return reader.execute("SELECT count(*) AS n FROM items").fetchone()["n"]

    with pool.connect() as writer:
        writer.execute("CREATE TABLE items (id INTEGER)")
    with ThreadPoolExecutor(max_workers=1) as executor, pool.transaction() as writer:
        writer.execute("INSERT INTO items VALUES (2)")
        assert executor.submit(read).result(timeout=5) == 0
    assert read() == 1
    pool.close()


def test_read_connect_is_bounded_reuses_and_closes_all_handles(db: SqlitePool) -> None:
    started = threading.Event()

    def borrow() -> sqlite3.Connection:
        started.set()
        with db.read_connect() as reader:
            return reader

    with ThreadPoolExecutor(max_workers=1) as executor:
        with ExitStack() as stack:
            readers = {stack.enter_context(db.read_connect()) for _ in range(4)}
            assert len(readers) == 4
            waiting = executor.submit(borrow)
            assert started.wait(timeout=5)
            with pytest.raises(TimeoutError):
                waiting.result(timeout=0.1)
        assert waiting.result(timeout=5) in readers
    db.close()
    for reader in readers:
        with pytest.raises(sqlite3.ProgrammingError, match="closed"):
            reader.execute("SELECT 1")
    with pytest.raises(sqlite3.ProgrammingError, match="closed"), db.read_connect():
        pass


def test_read_connect_shares_in_memory_database() -> None:
    pool = SqlitePool(Path(":memory:"))
    with pool.connect() as writer:
        writer.execute("CREATE TABLE items (id INTEGER)")
    with pool.read_connect() as reader:
        assert reader is writer
        assert reader.execute("SELECT count(*) FROM items").fetchone()[0] == 0
    pool.close()


def test_run_migrations_creates_tables(db: SqlitePool):
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
        ).fetchall()
    names = {r["name"] for r in rows}
    expected = {
        "users",
        "user_policies",
        "agents",
        "providers",
        "channels",
        "cron_jobs",
        "sessions",
        "threads",
        "connectors",
        "connector_oauth_states",
        "secrets",
        "audit_log",
        "_schema_version",
        "storage_backends",
        "usage_log",
        "settings",
        "voice_providers",
        "proactive_care_config",
        "care_push_records",
        "skill_packages",
        "published_experts",
        "knowledge_bases",
        "knowledge_documents",
        "sso_providers",
        "sso_login_states",
        "trajectory_events",
    }
    assert expected.issubset(names)
    assert "knowledge_base_members" not in names


def test_run_migrations_idempotent(db: SqlitePool):
    run_migrations(db)
    with db.connect() as conn:
        v = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        cron_cols = {r["name"] for r in conn.execute("PRAGMA table_info(cron_jobs)").fetchall()}
        thread_cols = {r["name"] for r in conn.execute("PRAGMA table_info(threads)").fetchall()}
        agent_cols = {r["name"] for r in conn.execute("PRAGMA table_info(agents)").fetchall()}
        table_names = {
            r["name"]
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        kb_cols = {r["name"] for r in conn.execute("PRAGMA table_info(knowledge_bases)").fetchall()}
        doc_cols = {
            r["name"] for r in conn.execute("PRAGMA table_info(knowledge_documents)").fetchall()
        }
        connector_cols = {
            r["name"] for r in conn.execute("PRAGMA table_info(connectors)").fetchall()
        }
        connector_indexes = {
            r["name"] for r in conn.execute("PRAGMA index_list(connectors)").fetchall()
        }
        sso_cols = {r["name"] for r in conn.execute("PRAGMA table_info(sso_providers)").fetchall()}
        sso_indexes = {
            r["name"] for r in conn.execute("PRAGMA index_list(sso_providers)").fetchall()
        }
        usage_cols = {r["name"] for r in conn.execute("PRAGMA table_info(usage_log)").fetchall()}
        usage_indexes = {r["name"] for r in conn.execute("PRAGMA index_list(usage_log)").fetchall()}
    assert "tailscale_runtime" in table_names
    assert {"last_turn_id", "last_turn_json"}.issubset(thread_cols)
    assert {"turn_id", "outcome_json"}.issubset(usage_cols)
    assert "idx_usage_chat_turn" in usage_indexes
    assert v == 38
    assert "login_failed_count" in cols
    assert "login_locked_until" in cols
    assert {"mfa_version", "mfa_failed_count", "mfa_locked_until", "password_version"}.issubset(
        cols
    )
    assert "last_login_at" in cols
    assert {
        "user_totp",
        "user_webauthn_credentials",
        "user_recovery_codes",
        "auth_challenges",
        "profile_avatars",
        "control_files",
        "thread_shares",
    }.issubset(table_names)
    assert "preferences_json" in cols
    assert "permissions" in cols
    assert "workspace_root_dir" not in cols
    assert "token_quota" not in cols
    assert "user_policies" in table_names
    assert "agent_team_members" not in table_names
    assert "kind" in agent_cols
    assert {"email", "sso_provider_id", "sso_subject"}.issubset(cols)
    assert {"kind", "extra"}.issubset(sso_cols)
    assert "idx_sso_providers_kind" in sso_indexes
    assert "user_invites" in table_names
    assert {"thread_messages", "thread_history_projection", "trajectory_events"}.issubset(
        table_names
    )
    assert "task_type" in cron_cols
    assert "mcp_servers" in cron_cols
    assert "name" in cron_cols
    assert {"allow_all", "script_lang", "script_source", "script_path"}.issubset(cron_cols)
    assert "shared" in connector_cols
    assert "idx_connectors_user_display_name" in connector_indexes
    assert {
        "model_ref",
        "reasoning_mode",
        "reasoning_effort",
        "artifacts",
        "conversation_mode",
        "pending_plan_path",
        "hitl_policy",
    }.issubset(thread_cols)
    assert {
        "color",
        "icon_name",
        "icon_url",
        "skill_package_ids",
        "published_expert_id",
        "welcome_message",
        "knowledge_base_ids",
        "mcp_servers",
    }.issubset(agent_cols)
    assert "skill_packages" in table_names
    assert "knowledge_base_id" in kb_cols
    assert {"document_id", "path", "is_dir"}.issubset(doc_cols)


def test_legacy_cron_trigger_column_renamed_to_schedule_spec(tmp_path: Path) -> None:
    """Old cron_jobs.trigger must become schedule_spec without dropping job rows."""
    from octop.infra.db.repos.agents import AgentRepo
    from octop.infra.db.repos.cron import CronJobRepo
    from octop.infra.db.repos.users import UserRepo
    from octop.infra.utils.ulid import new_ulid

    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    user_id = UserRepo(pool).create(username="alice", password_hash="h", role="admin")
    agent_id = new_ulid()
    AgentRepo(pool).create(agent_id=agent_id, user_id=user_id, name="bot")
    cron_id = new_ulid()
    with pool.connect() as conn:
        conn.execute('ALTER TABLE cron_jobs RENAME COLUMN schedule_spec TO "trigger"')
        conn.execute(
            "INSERT INTO cron_jobs("
            "cron_id, agent_id, user_id, trigger, prompt, session_key, created_at, updated_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (cron_id, agent_id, user_id, "interval:3600", "ping", "sess", 1, 1),
        )
    run_migrations(pool)
    with pool.connect() as conn:
        cols = {row["name"] for row in conn.execute("PRAGMA table_info(cron_jobs)").fetchall()}
    assert "schedule_spec" in cols
    assert "trigger" not in cols
    row = CronJobRepo(pool).get(cron_id)
    assert row is not None
    assert row.trigger == "interval:3600"
    created = new_ulid()
    CronJobRepo(pool).create(
        cron_id=created,
        agent_id=agent_id,
        user_id=user_id,
        name="hourly",
        trigger="interval:60",
        prompt="again",
        session_key="sess",
    )
    assert CronJobRepo(pool).get(created) is not None


def test_repair_legacy_schema_ensures_columns(tmp_path: Path) -> None:
    """DBs missing columns must be repaired on boot even if schema version is ahead."""
    db_path = tmp_path / "octop.db"
    pool = SqlitePool(db_path)
    with pool.connect() as conn:
        conn.executescript(
            (
                Path(__file__).resolve().parents[3]
                / "src/octop/infra/db/migrations/001_initial.sql"
            ).read_text(encoding="utf-8")
        )
        # Simulate a schema version ahead of what the columns reflect
        conn.execute("UPDATE _schema_version SET version = 2")
    run_migrations(pool)
    with pool.connect() as conn:
        cron_cols = {r["name"] for r in conn.execute("PRAGMA table_info(cron_jobs)").fetchall()}
    assert "task_type" in cron_cols
    assert "name" in cron_cols


def test_migration_002_idempotent_when_column_already_present(tmp_path: Path) -> None:
    """Partial upgrade: mcp_servers exists but version still 1 must not fail."""
    db_path = tmp_path / "octop.db"
    pool = SqlitePool(db_path)
    with pool.connect() as conn:
        conn.executescript(
            (
                Path(__file__).resolve().parents[3]
                / "src/octop/infra/db/migrations/001_initial.sql"
            ).read_text(encoding="utf-8")
        )
        conn.execute("ALTER TABLE cron_jobs ADD COLUMN mcp_servers TEXT NOT NULL DEFAULT '[]'")
    run_migrations(pool)
    with pool.connect() as conn:
        v = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
        cron_cols = {r["name"] for r in conn.execute("PRAGMA table_info(cron_jobs)").fetchall()}
    assert v == 38
    assert "mcp_servers" in cron_cols
    assert "skill_packages" in {
        r["name"]
        for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    }


def test_migration_005_preserves_populated_users_and_constraints(tmp_path: Path) -> None:
    """A populated v4 DB keeps users and their foreign-key references at v5."""
    db_path = tmp_path / "octop.db"
    pool = SqlitePool(db_path)
    initial_migration = (
        Path(__file__).resolve().parents[3] / "src/octop/infra/db/migrations/001_initial.sql"
    )
    with pool.connect() as conn:
        conn.executescript(initial_migration.read_text(encoding="utf-8"))
        conn.execute("UPDATE _schema_version SET version = 4")
        conn.execute(
            """
            INSERT INTO users(
              id, username, password_hash, role, display_name, disabled, locale,
              created_at, login_failed_count, login_locked_until, preferences_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (101, "legacy-user", "legacy-hash", "admin", "Legacy User", 1, "en", 10, 2, 20, "{}"),
        )
        conn.execute(
            """
            INSERT INTO agents(agent_id, user_id, name, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            ("legacy-agent", 101, "Legacy Agent", 10, 20),
        )

    run_migrations(pool)

    with pool.connect() as conn:
        user = conn.execute("SELECT * FROM users WHERE id = ?", (101,)).fetchone()
        agent = conn.execute(
            "SELECT agent_id, user_id, name FROM agents WHERE agent_id = ?",
            ("legacy-agent",),
        ).fetchone()
        assert user is not None
        assert dict(user) == {
            "id": 101,
            "username": "legacy-user",
            "password_hash": "legacy-hash",
            "role": "admin",
            "display_name": "Legacy User",
            "disabled": 1,
            "locale": "en",
            "created_at": 10,
            "login_failed_count": 2,
            "login_locked_until": 20,
            "preferences_json": "{}",
            "email": None,
            "sso_provider_id": None,
            "sso_subject": None,
            "permissions": "[]",
            "role_name": None,
            "avatar_icon": None,
            "mfa_version": 0,
            "mfa_failed_count": 0,
            "mfa_locked_until": 0,
            "password_version": 0,
            "last_login_at": None,
        }
        assert dict(agent) == {
            "agent_id": "legacy-agent",
            "user_id": 101,
            "name": "Legacy Agent",
        }
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        user_indexes = {
            row["name"]: row["partial"] for row in conn.execute("PRAGMA index_list(users)")
        }
        assert user_indexes["idx_users_email"] == 1
        assert user_indexes["idx_users_sso"] == 1
        user_foreign_keys = conn.execute("PRAGMA foreign_key_list(users)").fetchall()
        assert any(
            row["from"] == "sso_provider_id" and row["table"] == "sso_providers"
            for row in user_foreign_keys
        )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """
                INSERT INTO agents(agent_id, user_id, name, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                ("invalid-agent", 999, "Invalid Agent", 10, 20),
            )

        conn.execute(
            "INSERT INTO users(username, password_hash, role, created_at, email) VALUES (?, ?, ?, ?, ?)",
            ("passwordless", None, "user", 30, "person@example.com"),
        )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO users(username, password_hash, role, created_at, email) VALUES (?, ?, ?, ?, ?)",
                ("duplicate-email", None, "user", 30, "person@example.com"),
            )

        conn.execute(
            """
            INSERT INTO sso_providers(
              id, enabled, display_name, issuer, client_id, scopes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (1, 1, "SSO", "https://issuer.example", "octop-client", "openid", 30, 30),
        )
        conn.execute(
            """
            INSERT INTO users(username, password_hash, role, created_at, sso_provider_id, sso_subject)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            ("sso-user", None, "user", 30, 1, "subject-1"),
        )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                """
                INSERT INTO users(username, password_hash, role, created_at, sso_provider_id, sso_subject)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                ("duplicate-sso", None, "user", 30, 1, "subject-1"),
            )


def test_stuck_version_6_without_permissions_column_is_repaired(tmp_path: Path) -> None:
    """Pre-squash version clamp can leave schema at 6 without users.permissions."""
    db_path = tmp_path / "octop.db"
    pool = SqlitePool(db_path)
    with pool.connect() as conn:
        conn.executescript(
            (
                Path(__file__).resolve().parents[3]
                / "src/octop/infra/db/migrations/001_initial.sql"
            ).read_text(encoding="utf-8")
        )
        conn.execute("UPDATE _schema_version SET version = 6")
    run_migrations(pool)
    with pool.connect() as conn:
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        version = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
    assert version == 38
    assert "permissions" in cols


def test_schema_v10_without_projection_tables_is_repaired(tmp_path: Path) -> None:
    """DBs that bumped to v10 via a colliding 010 file still get projection tables."""
    db_path = tmp_path / "octop.db"
    pool = SqlitePool(db_path)
    with pool.connect() as conn:
        conn.executescript(
            (
                Path(__file__).resolve().parents[3]
                / "src/octop/infra/db/migrations/001_initial.sql"
            ).read_text(encoding="utf-8")
        )
        conn.execute("UPDATE _schema_version SET version = 10")
    run_migrations(pool)
    with pool.connect() as conn:
        version = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
        table_names = {
            r["name"]
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        kb_cols = {r["name"] for r in conn.execute("PRAGMA table_info(knowledge_bases)").fetchall()}
        cron_cols = {r["name"] for r in conn.execute("PRAGMA table_info(cron_jobs)").fetchall()}
    assert version == 38
    assert {"thread_messages", "thread_history_projection", "trajectory_events"}.issubset(
        table_names
    )
    assert "max_documents" in kb_cols
    assert "name" in cron_cols


def test_ahead_of_max_schema_version_clamps_to_max(tmp_path: Path) -> None:
    """A DB whose watermark is ahead of discovered migrations clamps on boot.

    When the recorded version equals an older max (here 8) and a newer migration
    (9) exists, ``run_migrations`` applies the gap instead of clamping.
    """
    db_path = tmp_path / "octop.db"
    pool = SqlitePool(db_path)
    with pool.connect() as conn:
        conn.executescript(
            (
                Path(__file__).resolve().parents[3]
                / "src/octop/infra/db/migrations/001_initial.sql"
            ).read_text(encoding="utf-8")
        )
        conn.execute("UPDATE _schema_version SET version = 8")
    run_migrations(pool)
    with pool.connect() as conn:
        version = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
        pkg_cols = {r["name"] for r in conn.execute("PRAGMA table_info(skill_packages)").fetchall()}
        pub_cols = {
            r["name"] for r in conn.execute("PRAGMA table_info(published_experts)").fetchall()
        }
        invite_tables = {
            r["name"]
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
    assert version == 38
    assert "skill_package_id" in pkg_cols
    assert "published_expert_id" in pub_cols
    assert "user_invites" in invite_tables


def test_current_watermark_repairs_pre_v13_connectors_schema(tmp_path: Path) -> None:
    """A folded v13 schema change is repaired even when migration 013 is skipped."""
    pool = SqlitePool(tmp_path / "octop.db")
    with pool.connect() as conn:
        conn.executescript(
            (
                Path(__file__).resolve().parents[3]
                / "src/octop/infra/db/migrations/001_initial.sql"
            ).read_text(encoding="utf-8")
        )
        conn.execute("UPDATE _schema_version SET version = 13")
        conn.execute(
            "INSERT INTO users(username, password_hash, role, created_at) "
            "VALUES ('owner', 'hash', 'admin', 1)"
        )
        user_id = conn.execute("SELECT id FROM users WHERE username = 'owner'").fetchone()[0]
        conn.execute(
            "INSERT INTO connectors("
            "instance_id, user_id, kind, display_name, mcp_server_name, created_at, updated_at"
            ") VALUES ('instance-1', ?, 'github', 'GitHub', 'connector_github_1', 1, 1)",
            (user_id,),
        )

    run_migrations(pool)

    with pool.connect() as conn:
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(connectors)").fetchall()}
        user_id = conn.execute("SELECT id FROM users WHERE username = 'owner'").fetchone()[0]
        conn.execute(
            "INSERT INTO connectors("
            "instance_id, user_id, kind, display_name, mcp_server_name, created_at, updated_at"
            ") VALUES ('instance-2', ?, 'github', 'GitHub Work', 'connector_github_2', 1, 1)",
            (user_id,),
        )
        count = conn.execute(
            "SELECT COUNT(*) FROM connectors WHERE user_id = ? AND kind = 'github'",
            (user_id,),
        ).fetchone()[0]

    assert "shared" in columns
    assert count == 2
    pool.close()


def test_foreign_keys_enabled(db: SqlitePool):
    with db.connect() as conn:
        fk = conn.execute("PRAGMA foreign_keys").fetchone()[0]
    assert fk == 1


def test_wal_synchronous_is_normal(tmp_path: Path):
    pool = SqlitePool(tmp_path / "octop.db")
    with pool.connect() as conn:
        mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
        sync = conn.execute("PRAGMA synchronous").fetchone()[0]
    pool.close()
    assert mode == "wal"
    assert sync == 1  # NORMAL


def test_pre_squash_schema_version_clamped_and_knowledge_tables_filled(
    tmp_path: Path,
) -> None:
    """Develop DBs that applied split 005–009 must clamp to consolidated v5."""
    db_path = tmp_path / "octop.db"
    pool = SqlitePool(db_path)
    with pool.connect() as conn:
        conn.executescript(
            (
                Path(__file__).resolve().parents[3]
                / "src/octop/infra/db/migrations/001_initial.sql"
            ).read_text(encoding="utf-8")
        )
        # Simulate a develop DB whose recorded version is ahead of the
        # consolidated max, so reconcile clamps and repairs knowledge tables.
        conn.execute("UPDATE _schema_version SET version = 13")
        conn.execute("ALTER TABLE agents ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0")

    run_migrations(pool)

    with pool.connect() as conn:
        version = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
        tables = {
            row["name"]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        user_cols = {r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
    assert version == 38
    assert "permissions" in user_cols
    assert {
        "published_experts",
        "sso_providers",
        "sso_login_states",
        "knowledge_bases",
        "knowledge_documents",
    }.issubset(tables)
    kb_cols = {r["name"] for r in conn.execute("PRAGMA table_info(knowledge_bases)").fetchall()}
    pkg_cols = {r["name"] for r in conn.execute("PRAGMA table_info(skill_packages)").fetchall()}
    pub_cols = {r["name"] for r in conn.execute("PRAGMA table_info(published_experts)").fetchall()}
    assert "knowledge_base_id" in kb_cols
    assert "skill_package_id" in pkg_cols
    assert "published_expert_id" in pub_cols


def test_transaction_rolls_back_on_exception(db: SqlitePool):
    with pytest.raises(RuntimeError), db.transaction() as conn:
        conn.execute(
            "INSERT INTO users(username, password_hash, role, created_at) VALUES (?, ?, ?, 0)",
            ("a", "h", "user"),
        )
        raise RuntimeError("boom")
    with db.connect() as conn:
        n = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    assert n == 0


def test_v7_sql_files_declare_identity_rebuild() -> None:
    """The numbered v7 pair must contain the table rebuild, not only ADD COLUMN."""
    root = Path(__file__).resolve().parents[3] / "src/octop/infra/db/migrations"
    sqlite_sql = (root / "007_resource_identity_and_profile.sql").read_text(encoding="utf-8")
    pg_sql = (root / "007_resource_identity_and_profile.pg.sql").read_text(encoding="utf-8")
    for sql in (sqlite_sql, pg_sql):
        for token in (
            "knowledge_base_id",
            "document_id",
            "skill_package_id",
            "published_expert_id",
            "ALTER TABLE knowledge_bases RENAME",
            "ALTER TABLE skill_packages RENAME",
            "ALTER TABLE published_experts RENAME",
            "DROP TABLE IF EXISTS knowledge_base_members",
            "ADD COLUMN",
            "welcome_message",
            "artifacts",
        ):
            assert token in sql


def test_v7_sqlite_sql_upgrades_legacy_text_pks(tmp_path: Path) -> None:
    """A clean v6-shaped DB can execute 007.sql without going through Python helpers."""
    db_path = tmp_path / "octop.db"
    pool = SqlitePool(db_path)
    migrations = Path(__file__).resolve().parents[3] / "src/octop/infra/db/migrations"
    with pool.connect() as conn:
        conn.executescript((migrations / "001_initial.sql").read_text(encoding="utf-8"))
        conn.executescript(
            """
            CREATE TABLE skill_packages (
              id TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              description TEXT NOT NULL DEFAULT '',
              created_by TEXT NOT NULL,
              skill_count INTEGER NOT NULL DEFAULT 0,
              icon_name TEXT NOT NULL DEFAULT '',
              icon_url TEXT NOT NULL DEFAULT '',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            CREATE TABLE published_experts (
              id TEXT PRIMARY KEY,
              slug TEXT NOT NULL,
              name TEXT NOT NULL,
              description TEXT NOT NULL DEFAULT '',
              created_by TEXT NOT NULL,
              source_agent_id TEXT,
              icon_name TEXT NOT NULL DEFAULT '',
              color TEXT NOT NULL DEFAULT '',
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            );
            CREATE TABLE knowledge_bases (
              id TEXT PRIMARY KEY,
              owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              name TEXT NOT NULL,
              description TEXT NOT NULL DEFAULT '',
              default_open INTEGER NOT NULL DEFAULT 0,
              shared INTEGER NOT NULL DEFAULT 0,
              icon_name TEXT NOT NULL DEFAULT '',
              embedding_model TEXT NOT NULL DEFAULT '',
              embedding_dim INTEGER NOT NULL DEFAULT 0,
              doc_count INTEGER NOT NULL DEFAULT 0,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            );
            CREATE TABLE knowledge_base_members (
              kb_id TEXT NOT NULL,
              user_id INTEGER NOT NULL,
              role TEXT NOT NULL,
              created_at INTEGER NOT NULL,
              PRIMARY KEY (kb_id, user_id)
            );
            CREATE TABLE knowledge_documents (
              id TEXT PRIMARY KEY,
              kb_id TEXT NOT NULL,
              filename TEXT NOT NULL,
              content_type TEXT NOT NULL,
              byte_size INTEGER NOT NULL,
              content_hash TEXT NOT NULL DEFAULT '',
              status TEXT NOT NULL DEFAULT 'pending',
              error_message TEXT NOT NULL DEFAULT '',
              chunk_count INTEGER NOT NULL DEFAULT 0,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            );
            """
        )
        conn.execute(
            "INSERT INTO users(username, password_hash, role, created_at) VALUES (?, ?, ?, 1)",
            ("owner", "h", "user"),
        )
        user_id = conn.execute("SELECT id FROM users WHERE username = 'owner'").fetchone()[0]
        conn.execute(
            "INSERT INTO skill_packages(id, name, created_by, created_at, updated_at) "
            "VALUES ('pkg1', 'Pack', 'owner', '1', '1')"
        )
        conn.execute(
            "INSERT INTO published_experts(id, slug, name, created_by, created_at, updated_at) "
            "VALUES ('pub1', 'slug', 'Expert', 'owner', 1, 1)"
        )
        conn.execute(
            "INSERT INTO knowledge_bases("
            "id, owner_user_id, name, embedding_model, embedding_dim, "
            "doc_count, created_at, updated_at) VALUES (?, ?, 'Docs', '', 0, 1, 1, 1)",
            ("kb1", user_id),
        )
        conn.execute(
            "INSERT INTO knowledge_base_members(kb_id, user_id, role, created_at) "
            "VALUES ('kb1', ?, 'owner', 1)",
            (user_id,),
        )
        conn.execute(
            "INSERT INTO knowledge_documents("
            "id, kb_id, filename, content_type, byte_size, created_at, updated_at) "
            "VALUES ('doc1', 'kb1', 'a.md', 'text/markdown', 1, 1, 1)"
        )
        conn.executescript(
            (migrations / "007_resource_identity_and_profile.sql").read_text(encoding="utf-8")
        )

    with pool.connect() as conn:
        version = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
        pkg = conn.execute("SELECT * FROM skill_packages").fetchone()
        pub = conn.execute("SELECT * FROM published_experts").fetchone()
        kb = conn.execute("SELECT * FROM knowledge_bases").fetchone()
        doc = conn.execute("SELECT * FROM knowledge_documents").fetchone()
        tables = {
            r["name"]
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        agent_cols = {r["name"] for r in conn.execute("PRAGMA table_info(agents)").fetchall()}
        thread_cols = {r["name"] for r in conn.execute("PRAGMA table_info(threads)").fetchall()}
    assert version == 7
    assert "knowledge_base_members" not in tables
    assert "welcome_message" in agent_cols
    assert "artifacts" in thread_cols
    assert pkg["skill_package_id"] == "pkg1"
    assert pub["published_expert_id"] == "pub1"
    assert kb["knowledge_base_id"] == "kb1"
    assert doc["document_id"] == "doc1"
    assert doc["path"] == "a.md"
    assert doc["filename"] == "a.md"


def test_v14_to_v15_adds_sso_provider_kind_without_rebuilding(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    with pool.connect() as conn:
        conn.execute("DROP INDEX IF EXISTS idx_sso_providers_kind")
        conn.execute("ALTER TABLE sso_providers DROP COLUMN extra")
        conn.execute("ALTER TABLE sso_providers DROP COLUMN kind")
        conn.execute("UPDATE _schema_version SET version = 14")
        conn.execute(
            """
            INSERT INTO sso_providers(
              enabled, display_name, issuer, client_id, scopes, created_at, updated_at
            ) VALUES (1, 'Company', 'https://issuer.example', 'client', 'openid', 1, 1)
            """
        )
        provider_id = conn.execute("SELECT id FROM sso_providers").fetchone()[0]
        conn.execute(
            """
            INSERT INTO users(username, password_hash, role, created_at, sso_provider_id, sso_subject)
            VALUES ('sso-admin', 'x', 'admin', 1, ?, 'sub-1')
            """,
            (provider_id,),
        )
    run_migrations(pool)
    run_migrations(pool)
    with pool.connect() as conn:
        version = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
        row = conn.execute("SELECT id, kind, extra FROM sso_providers").fetchone()
        indexes = {r["name"] for r in conn.execute("PRAGMA index_list(sso_providers)").fetchall()}
        bound = conn.execute(
            "SELECT sso_provider_id FROM users WHERE username = 'sso-admin'"
        ).fetchone()[0]
    assert version == 38
    assert int(row["id"]) == int(provider_id)
    assert row["kind"] == "oidc"
    assert row["extra"] == "{}"
    assert "idx_sso_providers_kind" in indexes
    assert int(bound) == int(provider_id)


def _scratch(pool: SqlitePool) -> None:
    with pool.connect() as conn:
        conn.execute("CREATE TABLE IF NOT EXISTS scratch (k TEXT PRIMARY KEY)")


def _competitor(path: Path, *, timeout_ms: int) -> sqlite3.Connection:
    conn = sqlite3.connect(path, isolation_level=None, check_same_thread=False)
    conn.execute(f"PRAGMA busy_timeout = {timeout_ms}")
    return conn


def test_transaction_takes_the_write_lock_up_front(db: SqlitePool, tmp_path: Path) -> None:
    """A competing writer must not be able to commit in the middle of our transaction.

    With a deferred ``BEGIN`` the write lock is only taken at the first write, so a second
    connection (``octop run --workers N``, or a CLI run against a running server) commits in
    between; our own write is then rejected with SQLITE_BUSY_SNAPSHOT, which the 5s busy
    timeout cannot wait out.
    """
    _scratch(db)
    competitor = _competitor(tmp_path / "octop.db", timeout_ms=100)
    try:
        with db.transaction() as conn:
            conn.execute("SELECT COUNT(*) FROM scratch")  # read first: the trap
            with pytest.raises(sqlite3.OperationalError, match="locked"):
                competitor.execute("BEGIN IMMEDIATE")
    finally:
        competitor.close()


def test_transaction_completes_while_a_competing_writer_waits(
    db: SqlitePool, tmp_path: Path
) -> None:
    """A read-then-write transaction must survive a competing writer instead of aborting."""
    _scratch(db)
    competitor = _competitor(tmp_path / "octop.db", timeout_ms=5000)
    failures: list[Exception] = []

    def compete() -> None:
        try:
            competitor.execute("BEGIN IMMEDIATE")
            competitor.execute("INSERT INTO scratch VALUES('competitor')")
            competitor.execute("COMMIT")
        except Exception as exc:  # pragma: no cover - only reached on a regression
            failures.append(exc)

    with db.transaction() as conn:
        conn.execute("SELECT COUNT(*) FROM scratch")
        thread = threading.Thread(target=compete)
        thread.start()
        time.sleep(0.2)  # the competitor commits here unless our transaction holds the lock
        conn.execute("INSERT INTO scratch VALUES('ours')")
    thread.join(timeout=5)

    assert failures == []
    with db.connect() as conn:
        keys = {row["k"] for row in conn.execute("SELECT k FROM scratch").fetchall()}
    assert keys == {"competitor", "ours"}
    competitor.close()


def test_v34_drops_agent_fk_for_decoupled_project_threads(db: SqlitePool) -> None:
    """After v34 migrations, threads/sessions accept ws_* project runtime IDs without agents FK."""
    from octop.infra.db.migrate import _ensure_project_workspaces_schema

    run_migrations(db)
    # Re-running the idempotent helper must succeed cleanly.
    _ensure_project_workspaces_schema(db)

    with db.connect() as conn:
        threads_fks = [
            row["table"] for row in conn.execute("PRAGMA foreign_key_list(threads)").fetchall()
        ]
        sessions_fks = [
            row["table"] for row in conn.execute("PRAGMA foreign_key_list(sessions)").fetchall()
        ]
        thread_cols = {r["name"] for r in conn.execute("PRAGMA table_info(threads)").fetchall()}
    assert "agents" not in threads_fks
    assert "agents" not in sessions_fks
    assert {"workspace_id", "cwd", "expert_id", "workspace_snapshot_json"}.issubset(thread_cols)

    with db.transaction() as conn:
        conn.execute(
            "INSERT INTO users(username, password_hash, role, created_at) VALUES (?, ?, ?, ?)",
            ("proj_u", "h", "admin", 1),
        )
        uid = int(conn.execute("SELECT id FROM users WHERE username = 'proj_u'").fetchone()["id"])
        conn.execute(
            "INSERT INTO threads(thread_id, agent_id, user_id, channel_type, session_key, "
            "last_active, created_at, workspace_id, expert_id) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "thr_ws_1",
                "ws_test123",
                uid,
                "dashboard",
                "ws_test123:dashboard:1:dm",
                0,
                1,
                "ws_test123",
                None,
            ),
        )
        conn.execute(
            "INSERT INTO sessions(session_key, agent_id, user_id, channel_type, thread_id, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            ("ws_test123:dashboard:1:dm", "ws_test123", uid, "dashboard", "thr_ws_1", 1),
        )
    with db.connect() as conn:
        row = conn.execute(
            "SELECT agent_id, workspace_id, expert_id FROM threads WHERE thread_id='thr_ws_1'"
        ).fetchone()
    assert row["agent_id"] == "ws_test123"
    assert row["workspace_id"] == "ws_test123"
    assert row["expert_id"] is None
