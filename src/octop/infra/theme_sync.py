"""Multi-replica theme synchronization backed by the control-plane database.

In PostgreSQL cluster deployments each Octop replica keeps its own local
``~/.octop/themes/`` directory. This module stores uploaded theme ZIP archives
in ``control_files`` (``namespace="theme"``) and the active theme id in
``settings`` (``key="active_frontend_theme"``), then reconciles each replica's
local cache atomically so static serving stays 100% local disk with zero DB
hits on the request hot path.
"""

from __future__ import annotations

import hashlib
import io
import json
import logging
import shutil
import threading
import zipfile
from pathlib import Path
from typing import Any

from octop.config import DEFAULT_THEME, normalize_theme_id
from octop.infra.db.repos.control_files import ControlFileRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.themes import (
    install_theme_zip,
    read_persisted_theme,
    set_persisted_theme,
)
from octop.infra.utils.paths import is_single_path_segment

logger = logging.getLogger(__name__)

SETTINGS_KEY_ACTIVE_THEME = "active_frontend_theme"
META_PATH = "meta.json"
ARCHIVE_PATH = "archive.zip"
LOCAL_SHA_FILENAME = ".cluster-sha256"
SYNC_INTERVAL_SECONDS = 15.0

THEME_SYNC_LOCK = threading.RLock()


def is_cluster_theme_sync_enabled(server: Any) -> bool:
    """Return True when the server runs on a shared PostgreSQL control plane."""
    services = getattr(server, "services", None)
    if services is None:
        return False
    db = getattr(services, "db", None)
    return getattr(db, "dialect", None) == "postgresql"


def _archive_sha256(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def _local_sha_path(themes_dir: Path, theme_id: str) -> Path:
    return themes_dir / theme_id / LOCAL_SHA_FILENAME


def _read_local_sha(themes_dir: Path, theme_id: str) -> str:
    marker = _local_sha_path(themes_dir, theme_id)
    try:
        return marker.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def _write_local_sha(themes_dir: Path, theme_id: str, sha256: str) -> None:
    marker = _local_sha_path(themes_dir, theme_id)
    try:
        marker.write_text(sha256, encoding="utf-8")
    except OSError:
        logger.debug("could not write theme sync marker %s", marker, exc_info=True)


def _pack_local_theme_dir(themes_dir: Path, theme_id: str) -> bytes:
    """Pack a manual local theme directory into a normalized ZIP archive."""
    theme_dir = themes_dir / theme_id
    if not theme_dir.is_dir():
        raise ValueError(f"theme directory '{theme_id}' does not exist")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(theme_dir.rglob("*")):
            if path.is_symlink() or not path.is_file():
                continue
            rel = path.relative_to(theme_dir)
            if rel.name == LOCAL_SHA_FILENAME:
                continue
            zf.write(path, f"{theme_id}/{rel.as_posix()}")
    return buf.getvalue()


def publish_theme_archive(
    control_files: ControlFileRepo,
    themes_dir: Path,
    theme_id: str,
    zip_bytes: bytes,
) -> str:
    """Persist a validated theme archive to the shared DB and mark local cache."""
    with THEME_SYNC_LOCK:
        sha256 = _archive_sha256(zip_bytes)
        meta_bytes = json.dumps({"id": theme_id, "sha256": sha256}, separators=(",", ":")).encode(
            "utf-8"
        )
        control_files.replace_tree(
            ControlFileRepo.THEME,
            theme_id,
            [(META_PATH, meta_bytes), (ARCHIVE_PATH, zip_bytes)],
        )
        _write_local_sha(themes_dir, theme_id, sha256)
        return sha256


def ensure_theme_published(
    control_files: ControlFileRepo,
    themes_dir: Path,
    theme_id: str,
) -> str | None:
    """Ensure a custom theme exists in the shared DB before activating it cluster-wide.

    If an admin manually dropped a theme folder onto one replica without using
    ZIP upload, pack and publish it on activation so sibling replicas will not
    hit 503 when they pick up ``active_frontend_theme``.
    """
    normalized = normalize_theme_id(theme_id)
    if normalized == DEFAULT_THEME:
        return None
    with THEME_SYNC_LOCK:
        if control_files.has_owner(ControlFileRepo.THEME, normalized):
            return _read_remote_sha(control_files, normalized) or None
        archive = _pack_local_theme_dir(themes_dir, normalized)
        return publish_theme_archive(control_files, themes_dir, normalized, archive)


def delete_theme_from_db(control_files: ControlFileRepo, theme_id: str) -> None:
    """Remove a custom theme archive from the shared DB."""
    with THEME_SYNC_LOCK:
        control_files.delete_owner(ControlFileRepo.THEME, theme_id)


def get_db_active_theme(settings_repo: SettingsRepo) -> str | None:
    """Read the cluster-wide active theme id from ``settings``, if configured."""
    raw = settings_repo.get(SETTINGS_KEY_ACTIVE_THEME)
    if not raw:
        return None
    try:
        return normalize_theme_id(raw)
    except ValueError:
        return None


def set_db_active_theme(settings_repo: SettingsRepo, theme_id: str) -> str:
    """Persist the cluster-wide active theme id in ``settings``."""
    normalized = normalize_theme_id(theme_id)
    settings_repo.set(SETTINGS_KEY_ACTIVE_THEME, normalized)
    return normalized


def _read_remote_sha(control_files: ControlFileRepo, theme_id: str) -> str:
    raw = control_files.get(ControlFileRepo.THEME, theme_id, META_PATH)
    if not raw:
        return ""
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return ""
    sha = data.get("sha256") if isinstance(data, dict) else None
    return sha.strip() if isinstance(sha, str) else ""


def sync_themes_from_db(
    control_files: ControlFileRepo,
    settings_repo: SettingsRepo,
    themes_dir: Path,
    config_path: Path,
) -> str | None:
    """Reconcile local ``themes_dir`` and ``config.json`` with the shared DB.

    Downloads and atomically extracts any theme whose ``sha256`` differs from
    the local marker, prunes DB-managed themes that were deleted, and updates
    local ``config.json`` after archives are ready so replicas do not hit a
    transient 503 window. Tolerates read-only ``config.json`` mounts by
    returning the synced active theme id for in-memory application.
    """
    with THEME_SYNC_LOCK:
        remote_ids = {
            owner
            for owner in control_files.owners(ControlFileRepo.THEME)
            if is_single_path_segment(owner) and owner != DEFAULT_THEME
        }

        for theme_id in sorted(remote_ids):
            remote_sha = _read_remote_sha(control_files, theme_id)
            local_dir = themes_dir / theme_id
            if (
                remote_sha
                and local_dir.is_dir()
                and _read_local_sha(themes_dir, theme_id) == remote_sha
            ):
                continue
            archive = control_files.get(ControlFileRepo.THEME, theme_id, ARCHIVE_PATH)
            if not archive:
                continue
            actual_sha = remote_sha or _archive_sha256(archive)
            try:
                install_theme_zip(themes_dir, archive)
                _write_local_sha(themes_dir, theme_id, actual_sha)
            except Exception:
                logger.warning("failed to sync theme %s from database", theme_id, exc_info=True)

        # Prune only themes that were previously synced from DB; leave manual local themes intact.
        if themes_dir.is_dir():
            for child in list(themes_dir.iterdir()):
                if not child.is_dir():
                    continue
                if child.name in remote_ids:
                    continue
                if (child / LOCAL_SHA_FILENAME).is_file():
                    shutil.rmtree(child, ignore_errors=True)

        remote_active = get_db_active_theme(settings_repo)
        if remote_active is not None:
            local_active = read_persisted_theme(config_path, fallback=DEFAULT_THEME)
            if local_active != remote_active:
                try:
                    set_persisted_theme(config_path, remote_active)
                except OSError:
                    logger.warning(
                        "config.json is not writable at %s; applying cluster theme '%s' in memory only",
                        config_path,
                        remote_active,
                    )
        return remote_active
