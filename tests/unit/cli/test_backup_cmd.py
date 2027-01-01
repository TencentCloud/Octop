"""Offline backups must work before the upgraded server has started."""

from __future__ import annotations

import os
from contextlib import closing
from pathlib import Path

import pytest
from click.testing import CliRunner

from octop.cli.main import cli
from octop.config import DatabaseConfig
from octop.infra.agents.experts.snapshot_store import materialize_snapshot
from octop.infra.backup.system_archive import restore_system_backup
from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.control_files import ControlFileRepo
from octop.infra.db.repos.published_experts import PublishedExpertRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.utils.paths import PathLayout


@pytest.mark.parametrize(
    "args",
    [("create",), ("create", "--no-workspaces"), ("auto", "run")],
    ids=["manual", "no-workspaces", "auto"],
)
def test_first_backup_after_upgrade_keeps_published_snapshots(
    tmp_path: Path, args: tuple[str, ...]
) -> None:
    source = PathLayout(tmp_path / "source")
    with closing(SqlitePool(source.db)) as pool:
        run_migrations(pool)
        PublishedExpertRepo(pool).create(id="exp1", slug="writer", name="Writer", created_by="1")

    # Legacy installations store the published version separately from the agent workspace.
    snapshot = source.published_experts_dir / "exp1"
    skill = snapshot / "skills" / "writing" / "SKILL.md"
    skill.parent.mkdir(parents=True)
    skill.write_bytes(b"# Writing")
    (snapshot / "SOUL.md").write_bytes(b"# Published writer")
    manifest = b'{"id":"writer","welcome_message":{"en":"Hello"}}'
    (snapshot / "manifest.json").write_bytes(manifest)

    runner = CliRunner(env={key: None for key in os.environ if key.startswith("OCTOP_DATABASE_")})
    result = runner.invoke(cli, ["backup", *args, "--home", str(source.root)])
    assert result.exit_code == 0, result.output
    (archive,) = source.backups_dir.glob("*.tar.gz")

    target = PathLayout(tmp_path / "restored")
    with closing(SqlitePool(target.db)) as pool:
        run_migrations(pool)
        restore_system_backup(archive, paths=target, pool=pool, db_config=DatabaseConfig())
        expert = PublishedExpertRepo(pool).get_by_slug("writer")
        assert expert is not None
        # Use the same snapshot lookup as install_published_expert on a clean instance.
        dest = tmp_path / "installed"
        assert materialize_snapshot(ControlFileRepo(pool), expert.id, dest)
        assert (dest / "SOUL.md").read_bytes() == b"# Published writer"
        assert (dest / "skills" / "writing" / "SKILL.md").read_bytes() == b"# Writing"
        assert (dest / "manifest.json").read_bytes() == manifest


@pytest.mark.parametrize("args", [("create",), ("auto", "run")], ids=["manual", "auto"])
def test_backup_uses_the_database_from_the_env_file(tmp_path: Path, args: tuple[str, ...]) -> None:
    source = PathLayout(tmp_path / "source")
    with closing(SqlitePool(source.root / "live.db")) as pool:
        run_migrations(pool)
        UserRepo(pool).create(username="alice", password_hash="x", role="admin")
    (source.root / "env").write_text("OCTOP_DATABASE_SQLITE_PATH=live.db\n", encoding="utf-8")

    env = {key: None for key in os.environ if key.startswith("OCTOP_DATABASE_")}
    runner = CliRunner(env=env | {"OCTOP_DATABASE_SQLITE_PATH": None})
    result = runner.invoke(cli, ["backup", *args, "--home", str(source.root)])
    assert result.exit_code == 0, result.output
    (archive,) = source.backups_dir.glob("*.tar.gz")

    target = PathLayout(tmp_path / "restored")
    with closing(SqlitePool(target.db)) as pool:
        run_migrations(pool)
        restore_system_backup(archive, paths=target, pool=pool, db_config=DatabaseConfig())
        assert UserRepo(pool).get_by_username("alice") is not None
