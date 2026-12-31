"""Schema v33 global thread search migration."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.db.repos.users import UserRepo


def _tables(db: SqlitePool) -> set[str]:
    with db.connect() as conn:
        return {
            str(row["name"])
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }


def _projection_cols(db: SqlitePool) -> set[str]:
    with db.connect() as conn:
        return {
            str(row["name"]) for row in conn.execute("PRAGMA table_info(thread_history_projection)")
        }


def test_fresh_init_creates_search_schema(tmp_path: Path) -> None:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    names = _tables(db)
    assert {
        "search_index_meta",
        "search_worker_lease",
        "search_user_activation",
        "search_thread_state",
        "search_index_outbox",
    }.issubset(names)
    assert "thread_search_docs" not in names
    assert {"generation", "write_version"}.issubset(_projection_cols(db))
    with db.connect() as conn:
        version = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
        lease = conn.execute(
            "SELECT lease_name FROM search_worker_lease WHERE lease_name = 'search_index_worker'"
        ).fetchone()
        artifacts = {row["name"] for row in conn.execute("PRAGMA table_info(threads)").fetchall()}
    assert version == 36
    assert lease is not None
    assert "artifacts" in artifacts
    db.close()


@pytest.mark.parametrize("version", [32, 33])
def test_search_schema_upgrade_and_repair(tmp_path: Path, version: int) -> None:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    with db.connect() as conn:
        conn.execute("DROP TABLE IF EXISTS search_index_outbox")
        conn.execute("DROP TABLE IF EXISTS search_thread_state")
        conn.execute("DROP TABLE IF EXISTS search_user_activation")
        conn.execute("DROP TABLE IF EXISTS search_worker_lease")
        conn.execute("DROP TABLE IF EXISTS search_index_meta")
        conn.execute("ALTER TABLE thread_history_projection DROP COLUMN generation")
        conn.execute("ALTER TABLE thread_history_projection DROP COLUMN write_version")
        conn.execute("UPDATE _schema_version SET version = ?", (version,))
    run_migrations(db)
    run_migrations(db)
    names = _tables(db)
    assert "search_index_outbox" in names
    assert {"generation", "write_version"}.issubset(_projection_cols(db))
    with db.connect() as conn:
        assert conn.execute("SELECT version FROM _schema_version").fetchone()[0] == 36
        assert (
            conn.execute(
                "SELECT COUNT(*) FROM search_worker_lease WHERE lease_name = 'search_index_worker'"
            ).fetchone()[0]
            == 1
        )
    db.close()


def test_migration_leaves_thread_artifacts_untouched(tmp_path: Path) -> None:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    user_id = UserRepo(db).create(username="u", password_hash="h", role="user")
    AgentRepo(db).create(agent_id="agt", user_id=user_id, name="Agent")
    ThreadRepo(db).insert(
        thread_id="thr",
        agent_id="agt",
        user_id=user_id,
        channel_type="dashboard",
        session_key="sk",
        title="Hello",
    )
    ThreadRepo(db).append_artifacts("thr", ["notes/a.md"], agent_id="agt")
    before = ThreadRepo(db).get("thr")
    assert before is not None
    run_migrations(db)
    after = ThreadRepo(db).get("thr")
    assert after is not None
    assert after.artifacts == before.artifacts
    names = _tables(db)
    assert "thread_search_docs" not in names
    # Only explicit saves populate the private library. Search migrations must
    # leave thread attachment paths in the original column.
    assert {name for name in names if "artifact" in name} == {"ui_artifacts"}
    with db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM ui_artifacts").fetchone()[0] == 0
    db.close()


def test_existing_v36_reconciles_private_library(tmp_path: Path) -> None:
    db = SqlitePool(tmp_path / "octop.db")
    run_migrations(db)
    with db.transaction() as conn:
        conn.execute("DROP TABLE ui_artifacts")
    run_migrations(db)
    assert "ui_artifacts" in _tables(db)
    with db.transaction() as conn:
        conn.execute("DROP INDEX idx_ui_artifacts_owner")
    run_migrations(db)
    with db.connect() as conn:
        assert conn.execute(
            "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_ui_artifacts_owner'"
        ).fetchone()
    db.close()
