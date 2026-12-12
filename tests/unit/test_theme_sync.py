"""Unit tests for multi-replica cluster theme synchronization."""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.control_files import ControlFileRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.theme_sync import (
    LOCAL_SHA_FILENAME,
    delete_theme_from_db,
    ensure_theme_published,
    publish_theme_archive,
    set_db_active_theme,
    sync_themes_from_db,
)
from octop.infra.themes import read_persisted_theme


def _build_theme_zip(theme_id: str, html: str = "<h1>Cluster Theme</h1>") -> bytes:
    buf = io.BytesIO()
    manifest = {
        "id": theme_id,
        "name": f"Theme {theme_id}",
        "version": "1.0.0",
        "entry": "dist",
    }
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(f"{theme_id}/theme.json", json.dumps(manifest))
        zf.writestr(f"{theme_id}/dist/index.html", html)
    return buf.getvalue()


def test_cluster_theme_sync_replicates_install_switch_and_delete(tmp_path: Path) -> None:
    db = SqlitePool(tmp_path / "shared.db")
    run_migrations(db)
    control_files = ControlFileRepo(db)
    settings = SettingsRepo(db)

    replica_a_themes = tmp_path / "replica_a" / "themes"
    replica_b_themes = tmp_path / "replica_b" / "themes"
    replica_b_config = tmp_path / "replica_b" / "config.json"
    replica_a_themes.mkdir(parents=True)
    replica_b_themes.mkdir(parents=True)

    # Manual local theme on replica B should not be deleted by cluster sync.
    manual_dir = replica_b_themes / "manual-local"
    manual_dir.mkdir()
    (manual_dir / "theme.json").write_text("{}", encoding="utf-8")

    # Replica A publishes a theme and activates it in the shared DB.
    payload = _build_theme_zip("aurora")
    sha = publish_theme_archive(control_files, replica_a_themes, "aurora", payload)
    set_db_active_theme(settings, "aurora")

    # Replica B syncs from DB and gets both the extracted files and active config.
    synced = sync_themes_from_db(control_files, settings, replica_b_themes, replica_b_config)
    assert synced == "aurora"
    assert (replica_b_themes / "aurora" / "dist" / "index.html").is_file()
    assert (replica_b_themes / "aurora" / LOCAL_SHA_FILENAME).read_text(encoding="utf-8") == sha
    assert read_persisted_theme(replica_b_config) == "aurora"
    assert manual_dir.is_dir()

    # Second sync with matching sha256 is a no-op (does not rewrite index.html).
    index_file = replica_b_themes / "aurora" / "dist" / "index.html"
    index_file.write_text("<h1>cached</h1>", encoding="utf-8")
    sync_themes_from_db(control_files, settings, replica_b_themes, replica_b_config)
    assert index_file.read_text(encoding="utf-8") == "<h1>cached</h1>"

    # Replica A switches back to default and deletes the theme from DB.
    set_db_active_theme(settings, "default")
    delete_theme_from_db(control_files, "aurora")

    # Replica B prunes the DB-managed theme and switches back to default.
    synced_after = sync_themes_from_db(control_files, settings, replica_b_themes, replica_b_config)
    assert synced_after == "default"
    assert not (replica_b_themes / "aurora").exists()
    assert read_persisted_theme(replica_b_config) == "default"
    assert manual_dir.is_dir()
    db.close()


def test_ensure_theme_published_packs_manual_dir_and_tolerates_readonly_config(
    tmp_path: Path,
) -> None:
    db = SqlitePool(tmp_path / "shared.db")
    run_migrations(db)
    control_files = ControlFileRepo(db)
    settings = SettingsRepo(db)

    replica_a_themes = tmp_path / "replica_a" / "themes"
    manual_theme = replica_a_themes / "handcrafted"
    (manual_theme / "dist").mkdir(parents=True)
    (manual_theme / "theme.json").write_text(
        json.dumps(
            {"id": "handcrafted", "name": "Handcrafted", "version": "1.0.0", "entry": "dist"}
        ),
        encoding="utf-8",
    )
    (manual_theme / "dist" / "index.html").write_text("<h1>Handcrafted</h1>", encoding="utf-8")

    # Activating a manually placed theme publishes it into the shared DB.
    sha = ensure_theme_published(control_files, replica_a_themes, "handcrafted")
    assert sha is not None
    set_db_active_theme(settings, "handcrafted")

    # Replica B has a read-only config.json (e.g. Kubernetes ConfigMap mount).
    replica_b_dir = tmp_path / "replica_b"
    replica_b_themes = replica_b_dir / "themes"
    replica_b_themes.mkdir(parents=True)
    readonly_config = replica_b_dir / "config.json"
    readonly_config.write_text('{"theme": "default"}', encoding="utf-8")
    readonly_config.chmod(0o444)
    replica_b_dir.chmod(0o555)
    try:
        synced = sync_themes_from_db(control_files, settings, replica_b_themes, readonly_config)
        assert synced == "handcrafted"
        assert (replica_b_themes / "handcrafted" / "dist" / "index.html").is_file()
    finally:
        replica_b_dir.chmod(0o755)
        readonly_config.chmod(0o644)
        db.close()
