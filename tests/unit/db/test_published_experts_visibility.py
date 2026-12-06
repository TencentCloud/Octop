"""Published expert visibility tests."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest

from octop.infra.db.migrate import _discover, run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.users.groups import published_expert_visible_to


def _official_max_version() -> int:
    return max(version for version, _path in _discover("sqlite"))


@pytest.fixture
def db(tmp_path: Path) -> SqlitePool:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    return pool


def test_visibility_column_exists(db: SqlitePool) -> None:
    with db.connect() as conn:
        version = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(published_experts)").fetchall()}
    assert version == _official_max_version()
    assert "visibility" in cols


def test_visibility_column_is_restored_without_version_bump(
    tmp_path: Path,
) -> None:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    with pool.connect() as conn:
        conn.execute("ALTER TABLE published_experts DROP COLUMN visibility")
        before = conn.execute("SELECT version FROM _schema_version").fetchone()[0]

    run_migrations(pool)

    with pool.connect() as conn:
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(published_experts)").fetchall()}
        after = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
    assert "visibility" in cols
    assert after == before


class _EmptyGrants:
    def group_ids(self, _resource_type: str, _resource_key: str) -> set[str]:
        return set()


def test_groups_visibility_without_grants_stays_hidden() -> None:
    repos = SimpleNamespace(resource_group_grant_repo=_EmptyGrants())
    row = SimpleNamespace(id="expert-1", created_by="1", visibility="groups")
    assert not published_expert_visible_to(repos, row, user_id=2, is_admin=False)
    assert published_expert_visible_to(repos, row, user_id=1, is_admin=False)
    assert published_expert_visible_to(repos, row, user_id=2, is_admin=True)


def test_watermark_27_with_column_upgrades_to_28(tmp_path: Path) -> None:
    """A database at 027 that already has the column still applies v28."""
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    with pool.connect() as conn:
        conn.execute("UPDATE _schema_version SET version = 27")

    run_migrations(pool)

    with pool.connect() as conn:
        version = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(published_experts)").fetchall()}
    assert version == _official_max_version()
    assert "visibility" in cols


def test_watermark_above_official_max_clamps_back(tmp_path: Path) -> None:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    max_version = _official_max_version()
    with pool.connect() as conn:
        conn.execute("UPDATE _schema_version SET version = ?", (max_version + 1,))
        conn.execute("ALTER TABLE published_experts DROP COLUMN visibility")

    run_migrations(pool)

    with pool.connect() as conn:
        version = conn.execute("SELECT version FROM _schema_version").fetchone()[0]
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(published_experts)").fetchall()}
    assert version == max_version
    assert "visibility" in cols
