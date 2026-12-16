"""One-time first-boot seeding of bundled example themes and plugins."""

from __future__ import annotations

import logging
import os
import shutil
from pathlib import Path
from typing import TYPE_CHECKING

from octop.infra.theme_sync import ensure_theme_published, is_cluster_theme_sync_enabled

if TYPE_CHECKING:
    from octop.infra.server import OctopServer

logger = logging.getLogger(__name__)

EXAMPLES_SEEDED_KEY = "examples.seeded"
EXAMPLES_DIR_ENV = "OCTOP_EXAMPLES_DIR"


def resolve_examples_dir() -> Path | None:
    """Resolve the examples directory (env override -> wheel bundle -> repo root)."""
    raw = os.environ.get(EXAMPLES_DIR_ENV)
    if raw is not None:
        cleaned = raw.strip()
        if not cleaned or cleaned.lower() in {"0", "false", "none", "off"}:
            return None
        candidate = Path(cleaned).expanduser()
        return candidate if candidate.is_dir() else None

    pkg_dir = Path(__file__).resolve().parent.parent
    bundled = pkg_dir / "_examples"
    if bundled.is_dir():
        return bundled

    repo_root = pkg_dir.parent.parent
    repo_examples = repo_root / "examples"
    if repo_examples.is_dir():
        return repo_examples
    return None


def _copy_subdirs(src_parent: Path, dst_parent: Path, marker_file: str) -> list[str]:
    if not src_parent.is_dir():
        return []
    dst_parent.mkdir(parents=True, exist_ok=True)
    copied: list[str] = []
    for entry in sorted(src_parent.iterdir()):
        if not entry.is_dir() or not (entry / marker_file).is_file():
            continue
        dest = dst_parent / entry.name
        if dest.exists():
            continue
        shutil.copytree(entry, dest)
        copied.append(entry.name)
    return copied


def seed_examples_once(server: OctopServer) -> tuple[list[str], list[str]]:
    """Copy example themes and plugins on first boot; never re-copy afterward.

    Plugins are copied without enabling them (disabled by default).
    In cluster mode, copied themes and plugins are published through the
    existing DB sync mechanisms and the ``examples.seeded`` setting prevents
    repeated seeding across restarts and peer replicas.
    """
    services = server.services
    if services is None:
        return [], []
    if services.settings_repo.get(EXAMPLES_SEEDED_KEY) == "1":
        return [], []

    examples_dir = resolve_examples_dir()
    if examples_dir is None:
        return [], []

    copied_themes = _copy_subdirs(
        examples_dir / "themes",
        server.paths.themes_dir,
        "theme.json",
    )
    if copied_themes and is_cluster_theme_sync_enabled(server):
        for theme_id in copied_themes:
            try:
                ensure_theme_published(
                    services.repos.control_file_repo,
                    server.paths.themes_dir,
                    theme_id,
                )
            except Exception as exc:
                logger.warning("Failed to publish seeded theme %s: %s", theme_id, exc)

    copied_plugins = _copy_subdirs(
        examples_dir / "plugins",
        server.paths.plugins_dir,
        "plugin.yaml",
    )
    if copied_plugins and server.plugin_manager is not None:
        for plugin_id in copied_plugins:
            try:
                server.plugin_manager.persist_plugin_tree(plugin_id)
            except Exception as exc:
                logger.warning("Failed to publish seeded plugin %s: %s", plugin_id, exc)

    services.settings_repo.set(EXAMPLES_SEEDED_KEY, "1")
    if copied_themes or copied_plugins:
        logger.info(
            "Seeded bundled examples (themes=%s, plugins=%s)",
            copied_themes,
            copied_plugins,
        )
    return copied_themes, copied_plugins
