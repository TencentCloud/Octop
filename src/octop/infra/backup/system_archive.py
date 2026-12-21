"""Full-system backup and restore (database + local agent workspaces + config)."""

from __future__ import annotations

import io
import json
import logging
import os
import shutil
import sqlite3
import tarfile
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from octop import __version__
from octop.config import DatabaseConfig
from octop.infra.agents.workspace.dir import (
    system_files_path_from_config,
    workspace_dir_from_config_json,
)
from octop.infra.backup.chats import (
    CHAT_TABLES_CHILD_FIRST,
    capture_chat_tables,
    is_chat_workspace_rel,
    restore_preserved_chats,
    strip_chat_tables_from_sqlite_file,
)
from octop.infra.backup.manifest import MANIFEST_VERSION, AgentBackupEntry, BackupManifest
from octop.infra.backup.pg_dump import (
    dump_contains_table_data,
    dump_postgres,
    postgres_dump_data_exclusions,
    restore_postgres,
)
from octop.infra.backup.snapshot import (
    capture_secrets_from_pool,
    capture_users_from_pool,
    infer_owner_user_id,
    prune_users_not_in,
    redact_secrets_from_sqlite_file,
    remap_ownership_to_user,
    replace_secrets_in_pool,
    restore_sqlite_into_pool,
    snapshot_sqlite_file,
    sqlite_file_has_secret_rows,
    upsert_users_into_pool,
)
from octop.infra.db.migrate import _current_version, _max_discovered_version, run_migrations
from octop.infra.db.pool import DatabasePool, SqlitePool
from octop.infra.db.repos.agents import AgentRepo
from octop.infra.db.repos.control_files import ControlFileRepo
from octop.infra.db.repos.secrets import SecretRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.env_file import env_file_path
from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)

_CONFIG_DIR = "config"
_DB_DIR = "db"
_WORKSPACES_DIR = "workspaces"
_SKILL_PACKAGES_DIR = "skill-packages"
_PLUGINS_DIR = "plugins"
_KNOWLEDGE_DIR = "knowledge"
_MANIFEST_NAME = "manifest.json"
_SQLITE_DB_ARC = f"{_DB_DIR}/octop.db"
_PG_DUMP_ARC = f"{_DB_DIR}/octop.dump"
_MIGRATION_VERSION_SUFFIX = "-migrated-from-lightclaw"

# Align with workspace zip export; keep backups smaller / faster.
_SKIP_DIR_NAMES = frozenset(
    {
        ".git",
        "__pycache__",
        ".venv",
        "venv",
        "node_modules",
        ".mypy_cache",
        ".pytest_cache",
        ".ruff_cache",
        ".tox",
        ".next",
        ".turbo",
        "dist",
        "build",
        # Workspace runtime caches (harness media offload / tool-result spill).
        ".media-cache",
        "large_tool_results",
    }
)

# ``octop memory slim`` leaves full pre-slim copies next to the database; they
# are transient and would otherwise double that agent's backed-up bytes.
_SLIM_BACKUP_SUFFIX = ".bak"
_SLIM_BACKUP_MARKER = ".before-slim."

# Live SQLite databases are archived through the online backup API: a raw copy
# of ``-wal``/``-shm`` can be torn, and a restored ``-shm`` is at best ignored.
_SQLITE_SNAPSHOT_NAMES = frozenset({"memory.sqlite"})
_SQLITE_SIDECAR_SUFFIXES = ("-wal", "-shm")


def _timestamp() -> str:
    return datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")


def suggested_backup_filename() -> str:
    """Canonical basename for a newly created manual backup archive."""
    return f"octop-backup-{_timestamp()}.tar.gz"


def _is_slim_backup(rel: Path) -> bool:
    name = rel.name
    return name.endswith(_SLIM_BACKUP_SUFFIX) and _SLIM_BACKUP_MARKER in name


def _is_snapshot_sidecar(rel: Path) -> bool:
    name = rel.name
    return any(
        name.endswith(suffix) and name[: -len(suffix)] in _SQLITE_SNAPSHOT_NAMES
        for suffix in _SQLITE_SIDECAR_SUFFIXES
    )


def _add_sqlite_snapshot(tf: tarfile.TarFile, path: Path, arcname: str) -> None:
    """Archive a consistent copy of a live database instead of its files."""
    with tempfile.TemporaryDirectory() as tmp:
        snap = Path(tmp) / path.name
        try:
            snapshot_sqlite_file(path, snap)
        except (OSError, sqlite3.Error):
            logger.warning("sqlite snapshot failed, archiving %s as-is", path, exc_info=True)
            tf.add(path, arcname=arcname)
            return
        tf.add(snap, arcname=arcname)


def _should_skip_path(
    rel: Path,
    *,
    skip_chats: bool,
    system_files_path: str = "",
) -> bool:
    if any(part in _SKIP_DIR_NAMES for part in rel.parts):
        return True
    if _is_slim_backup(rel) or _is_snapshot_sidecar(rel):
        return True
    return skip_chats and is_chat_workspace_rel(
        rel,
        system_files_path=system_files_path,
    )


def _add_dir(
    tf: tarfile.TarFile,
    src: Path,
    arc_root: str,
    *,
    skip_chats: bool,
    system_files_path: str = "",
) -> None:
    if not src.is_dir():
        return
    for path in sorted(src.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(src)
        if _should_skip_path(
            rel,
            skip_chats=skip_chats,
            system_files_path=system_files_path,
        ):
            continue
        arcname = f"{arc_root}/{rel.as_posix()}"
        if rel.name in _SQLITE_SNAPSHOT_NAMES:
            _add_sqlite_snapshot(tf, path, arcname)
            continue
        tf.add(path, arcname=arcname)


def _system_files_path_from_row(row: Any) -> str:
    raw = getattr(row, "config_json", None)
    if not isinstance(raw, str) or not raw.strip():
        return ""
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError, json.JSONDecodeError):
        return ""
    return system_files_path_from_config(parsed if isinstance(parsed, dict) else None)


def _build_manifest(
    *,
    paths: PathLayout,
    agent_rows: list[Any],
    pool: DatabasePool,
    db_arc: str,
    database_driver: str,
    database_dump_format: str,
    env_path: Path,
    include_config: bool,
    include_workspaces: bool,
    include_skill_packages: bool,
    include_plugins: bool,
    include_knowledge: bool,
    include_chats: bool,
) -> BackupManifest:
    try:
        schema_version = _current_version(pool)
    except Exception:
        schema_version = 0
    agents = [
        AgentBackupEntry(
            agent_id=str(row.agent_id),
            name=str(row.name),
            workspace_included=include_workspaces,
        )
        for row in agent_rows
    ]
    return BackupManifest(
        manifest_version=MANIFEST_VERSION,
        octop_version=__version__,
        schema_version=schema_version,
        created_at=datetime.now(UTC).isoformat(),
        home=str(paths.root),
        db_file=db_arc,
        database_driver=database_driver,
        database_dump_format=database_dump_format,
        agents=agents,
        includes_config=include_config and paths.config.is_file(),
        includes_env=include_config and env_path.is_file(),
        includes_skill_packages=include_skill_packages,
        includes_plugins=include_plugins,
        includes_knowledge=include_knowledge,
        includes_chats=include_chats,
    )


def create_system_backup(
    *,
    paths: PathLayout,
    agent_rows: list[Any],
    pool: DatabasePool,
    db_config: DatabaseConfig,
    dest: Path,
    include_config: bool = True,
    include_workspaces: bool = True,
    include_skill_packages: bool = True,
    include_plugins: bool = True,
    include_knowledge: bool = True,
    include_chats: bool = False,
) -> str:
    """Write a ``.tar.gz`` archive to *dest* (streamed to disk).

    Configuration, agent workspaces, skill packages, plugins, and knowledge
    files can be omitted independently. ``include_chats`` defaults to False
    because thread/session history usually dominates archive size. Restore
    keeps live chats and omitted directories when the manifest says they were
    not packed.

    Returns the suggested basename (``octop-backup-….tar.gz``). Callers that
    need a different name should rename/move *dest* afterward.
    """
    if pool.dialect == "postgresql":
        db_arc = _PG_DUMP_ARC
        database_driver = "postgresql"
        database_dump_format = "pg_custom"
    else:
        db_arc = _SQLITE_DB_ARC
        database_driver = "sqlite"
        database_dump_format = "sqlite_file"
        if not isinstance(pool, SqlitePool):
            raise OctopError(ErrorCode.INTERNAL_ERROR, "sqlite backup requires SqlitePool")
        if not pool.path.is_file():
            raise OctopError(ErrorCode.NOT_FOUND, f"database not found: {pool.path}")

    # Offline CLI backups can precede the first server start after an upgrade.
    # Published snapshots belong to the database even when workspaces are omitted.
    if paths.published_experts_dir.is_dir():
        from octop.infra.agents.experts.snapshot_store import adopt_local_snapshots

        adopt_local_snapshots(
            ControlFileRepo(pool), SettingsRepo(pool), paths.published_experts_dir
        )

    env_path = env_file_path(paths.root)
    manifest = _build_manifest(
        paths=paths,
        agent_rows=agent_rows,
        pool=pool,
        db_arc=db_arc,
        database_driver=database_driver,
        database_dump_format=database_dump_format,
        env_path=env_path,
        include_config=include_config,
        include_workspaces=include_workspaces,
        include_skill_packages=include_skill_packages,
        include_plugins=include_plugins,
        include_knowledge=include_knowledge,
        include_chats=include_chats,
    )
    filename = suggested_backup_filename()
    dest = Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    partial = dest.with_name(dest.name + ".partial")

    try:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            db_dest = root / db_arc
            if pool.dialect == "postgresql":
                dump_postgres(
                    db_config.postgresql_conninfo(),
                    db_dest,
                    exclude_table_data=postgres_dump_data_exclusions(
                        include_chats=include_chats,
                        chat_tables=CHAT_TABLES_CHILD_FIRST,
                    ),
                )
            else:
                assert isinstance(pool, SqlitePool)
                snapshot_sqlite_file(pool.path, db_dest)
                if not include_chats:
                    strip_chat_tables_from_sqlite_file(db_dest)
                # Credentials stay on this instance. The copy must not carry them.
                redact_secrets_from_sqlite_file(db_dest)

            manifest_path = root / _MANIFEST_NAME
            manifest_path.write_text(manifest.to_json(), encoding="utf-8")

            if include_config and paths.config.is_file():
                cfg_dir = root / _CONFIG_DIR
                cfg_dir.mkdir(parents=True, exist_ok=True)
                shutil.copy2(paths.config, cfg_dir / "config.json")
            if include_config and env_path.is_file():
                cfg_dir = root / _CONFIG_DIR
                cfg_dir.mkdir(parents=True, exist_ok=True)
                shutil.copy2(env_path, cfg_dir / "env")

            with tarfile.open(partial, mode="w:gz") as tf:
                tf.add(manifest_path, arcname=_MANIFEST_NAME)
                tf.add(db_dest, arcname=db_arc)
                if include_config and paths.config.is_file():
                    tf.add(
                        root / _CONFIG_DIR / "config.json",
                        arcname=f"{_CONFIG_DIR}/config.json",
                    )
                if include_config and env_path.is_file():
                    tf.add(root / _CONFIG_DIR / "env", arcname=f"{_CONFIG_DIR}/env")
                if include_workspaces:
                    for row in agent_rows:
                        agent_id = str(row.agent_id)
                        try:
                            ws = workspace_dir_from_config_json(
                                getattr(row, "config_json", None),
                                paths=paths,
                                agent_id=agent_id,
                                ensure=False,
                            )
                            if not ws.is_dir():
                                continue
                            _add_dir(
                                tf,
                                ws,
                                f"{_WORKSPACES_DIR}/{agent_id}",
                                skip_chats=not include_chats,
                                system_files_path=_system_files_path_from_row(row),
                            )
                        except OSError:
                            logger.warning(
                                "skipping workspace for agent %s",
                                agent_id,
                                exc_info=True,
                            )
                if include_skill_packages and paths.skill_packages_dir.is_dir():
                    _add_dir(
                        tf,
                        paths.skill_packages_dir,
                        _SKILL_PACKAGES_DIR,
                        skip_chats=False,
                    )
                if include_plugins and paths.plugins_dir.is_dir():
                    _add_dir(
                        tf,
                        paths.plugins_dir,
                        _PLUGINS_DIR,
                        skip_chats=False,
                    )
                if include_knowledge and paths.knowledge_dir.is_dir():
                    _add_dir(
                        tf,
                        paths.knowledge_dir,
                        _KNOWLEDGE_DIR,
                        skip_chats=False,
                    )

        partial.replace(dest)
    except Exception:
        partial.unlink(missing_ok=True)
        raise

    return filename


def _extract_manifest_from_dir(extracted: Path) -> BackupManifest:
    manifest_path = extracted / _MANIFEST_NAME
    if not manifest_path.is_file():
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "backup archive missing manifest.json")
    try:
        manifest = BackupManifest.load_text(manifest_path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, ValueError, TypeError, OSError) as exc:
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, f"invalid manifest: {exc}") from exc
    if manifest.manifest_version != MANIFEST_VERSION:
        raise OctopError(
            ErrorCode.SLASH_BAD_ARGS,
            f"unsupported manifest version {manifest.manifest_version}",
        )
    return manifest


def _extract_named_member(archive: Path, name: str, dest: Path) -> bool:
    """Copy one archive member to *dest*. Return False when it is absent."""
    with tarfile.open(archive, mode="r:*") as tf:
        try:
            member = tf.getmember(name)
        except KeyError:
            return False
        src = tf.extractfile(member)
        if src is None:
            return False
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open("wb") as out:
            shutil.copyfileobj(src, out)
    return True


def _replace_tar_member(archive: Path, member_name: str, replacement: Path, dest: Path) -> None:
    """Write *dest* as a copy of *archive* with one regular file replaced."""
    with tarfile.open(archive, mode="r:*") as tin, tarfile.open(dest, mode="w:gz") as tout:
        for member in tin.getmembers():
            if member.name == member_name:
                info = tarfile.TarInfo(name=member.name)
                info.size = replacement.stat().st_size
                info.mtime = int(replacement.stat().st_mtime)
                info.mode = member.mode & 0o777
                info.type = tarfile.REGTYPE
                with replacement.open("rb") as handle:
                    tout.addfile(info, handle)
                continue
            if not member.isreg():
                tout.addfile(member)
                continue
            fileobj = tin.extractfile(member)
            tout.addfile(member, fileobj)


def prepare_backup_download(
    archive: Path,
    *,
    allow_embedded_signing_key: bool,
) -> tuple[Path, bool]:
    """Return ``(path, ephemeral)`` safe for a backup operator to download.

    New archives already omit ``secrets``. Older SQLite archives are copied
    with those rows removed. An older PostgreSQL dump that still contains
    ``secrets`` data is only returned when ``allow_embedded_signing_key`` is set.
    """
    try:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            manifest = _extract_manifest_from_dir(_peek_extracted_manifest(archive, root))
            db_copy = root / "dbfile"
            if not _extract_named_member(archive, manifest.db_file, db_copy):
                raise OctopError(ErrorCode.SLASH_BAD_ARGS, "backup archive missing database file")
            if manifest.database_driver == "postgresql":
                if dump_contains_table_data(db_copy, "secrets") and not allow_embedded_signing_key:
                    raise OctopError(ErrorCode.FORBIDDEN, "admin required")
                return archive, False
            if not sqlite_file_has_secret_rows(db_copy):
                return archive, False
            redact_secrets_from_sqlite_file(db_copy)
            fd, name = tempfile.mkstemp(prefix="octop-backup-", suffix=".tar.gz")
            os.close(fd)
            redacted = Path(name)
            try:
                _replace_tar_member(archive, manifest.db_file, db_copy, redacted)
            except Exception:
                redacted.unlink(missing_ok=True)
                raise
            return redacted, True
    except OctopError:
        raise
    except (tarfile.TarError, OSError, json.JSONDecodeError, ValueError, KeyError) as exc:
        if allow_embedded_signing_key:
            return archive, False
        raise OctopError(ErrorCode.FORBIDDEN, "admin required") from exc


def _peek_extracted_manifest(archive: Path, root: Path) -> Path:
    """Extract only ``manifest.json`` so download checks do not unpack the archive."""
    dest = root / "peek"
    dest.mkdir(parents=True, exist_ok=True)
    if not _extract_named_member(archive, _MANIFEST_NAME, dest / _MANIFEST_NAME):
        raise OctopError(ErrorCode.SLASH_BAD_ARGS, "backup archive missing manifest.json")
    return dest


def _extract_archive(source: Path | bytes, dest_dir: Path) -> None:
    """Extract *source* into *dest_dir* without holding the whole archive in a dict."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    if isinstance(source, bytes):
        with tarfile.open(fileobj=io.BytesIO(source), mode="r:*") as tf:
            # Python 3.12+: refuse path traversal / special files.
            tf.extractall(dest_dir, filter=tarfile.data_filter)
        return
    if not Path(source).is_file():
        raise OctopError(ErrorCode.NOT_FOUND, f"backup not found: {source}")
    with tarfile.open(source, mode="r:*") as tf:
        tf.extractall(dest_dir, filter=tarfile.data_filter)


def _is_migration_backup(manifest: BackupManifest) -> bool:
    """Return True when the backup was produced by the LightClaw migration tool."""
    return manifest.octop_version.endswith(_MIGRATION_VERSION_SUFFIX)


def _iter_extracted_files(root: Path, prefix: str) -> list[tuple[str, Path]]:
    """Return ``(archive-relative-posix, on-disk path)`` under *prefix*."""
    base = root / prefix
    if not base.is_dir():
        return []
    out: list[tuple[str, Path]] = []
    for path in sorted(base.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(root).as_posix()
        out.append((rel, path))
    return out


def _replace_tree_from_archive(extracted: Path, dest: Path, arc_name: str) -> int:
    """Replace *dest* with files packed under *arc_name* in the extracted archive."""
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True, exist_ok=True)
    count = 0
    prefix = f"{arc_name}/"
    for rel, src_file in _iter_extracted_files(extracted, arc_name):
        rest = rel[len(prefix) :]
        if not rest:
            continue
        out = dest / rest
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src_file, out)
        count += 1
    return count


def restore_system_backup(
    source: Path | bytes,
    *,
    paths: PathLayout,
    pool: DatabasePool,
    db_config: DatabaseConfig,
    restore_config: bool = True,
    preserve_users: bool | None = None,
    owner_user_id: int | None = None,
    allow_legacy_history: bool = True,
) -> dict[str, Any]:
    """Restore database, workspaces, and optional config from a tar.gz archive.

    *source* may be a filesystem path (preferred) or in-memory bytes (tests / legacy).

    ``preserve_users`` controls whether the *current* Octop instance's login
    credentials (``users`` rows + ``secrets.jwt``) are written back after the
    database is replaced:

    * ``None`` (default) — auto-detect: preserves credentials when the backup
      was produced by an external migration tool (``octop_version`` ends with
      ``"-migrated-from-lightclaw"``).
    * ``True`` — always preserve current users + JWT secret (cross-system
      import where passwords and outstanding sessions must remain valid).
    * ``False`` — restore the users table as-is from the backup (normal
      same-instance restore).

    ``secrets`` rows are never taken from the archive. The live instance's
    rows are written back after the database is replaced, and a signing key is
    seeded when this instance does not have one yet.

    For LightClaw migration archives, ``owner_user_id`` (typically the admin
    performing the restore) receives all imported ``user_id`` ownership. When
    omitted, the first preserved admin (else first preserved user) is used.
    """
    with tempfile.TemporaryDirectory() as tmp:
        extracted = Path(tmp) / "extracted"
        _extract_archive(source, extracted)
        manifest = _extract_manifest_from_dir(extracted)
        # Only the stopped CLI restore can install an old archive for next boot.
        # Live restore rehydrates agents, whose timer could prune its anchors.
        from octop.infra.history.retire_v2 import ARCHIVE_NAME, MARKER_NAME, has_history_v2

        archive_history = extracted / "history" / ARCHIVE_NAME
        archive_marker = extracted / "history" / MARKER_NAME
        if has_history_v2(paths):
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                "Migrate the existing history v2 archive before restoring a backup",
            )
        if archive_marker.is_file() and not archive_history.is_file():
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS, "Backup is missing its required history v2 archive"
            )
        if archive_history.is_file() and not allow_legacy_history:
            raise OctopError(
                ErrorCode.SLASH_BAD_ARGS,
                "Stop Octop and use the backup restore CLI for a history v2 archive",
            )
        is_migration = _is_migration_backup(manifest)

        # Resolve effective preserve_users flag before touching the DB.
        effective_preserve_users = is_migration if preserve_users is None else preserve_users

        archive_driver = manifest.database_driver or "sqlite"
        if archive_driver != pool.dialect:
            raise OctopError(
                ErrorCode.BACKUP_DRIVER_MISMATCH,
                f"backup database_driver={archive_driver!r} does not match "
                f"runtime dialect={pool.dialect!r}; cross-engine restore is refused",
                status=400,
                details={"archive_driver": archive_driver, "runtime_driver": pool.dialect},
            )

        runtime_schema_version = _max_discovered_version(pool.dialect)
        if manifest.schema_version > runtime_schema_version:
            details = {
                "archive_schema_version": manifest.schema_version,
                "runtime_schema_version": runtime_schema_version,
            }
            raise OctopError(
                ErrorCode.BACKUP_SCHEMA_INCOMPATIBLE,
                f"backup schema version {manifest.schema_version} is newer than "
                f"the maximum supported version {runtime_schema_version}",
                details=details,
            )

        db_path = extracted / manifest.db_file
        if not db_path.is_file():
            raise OctopError(ErrorCode.SLASH_BAD_ARGS, "backup archive missing database file")

        saved_chats = (
            capture_chat_tables(pool, Path(tmp) / "preserved-chats.sqlite")
            if not manifest.includes_chats
            else None
        )

        # Secrets are instance-local. Capture them before the archive replaces
        # the database, then write this set back afterwards.
        saved_secrets = capture_secrets_from_pool(pool)
        saved_jwt = next((value for key, value, _, _ in saved_secrets if key == "jwt"), None)
        saved_users: list[tuple[object, ...]] = []
        if effective_preserve_users and pool is not None:
            saved_users = capture_users_from_pool(pool)

        effective_owner: int | None = None
        if is_migration:
            effective_owner = owner_user_id
            if effective_owner is None:
                effective_owner = infer_owner_user_id(saved_users)
            if effective_owner is not None and saved_users:
                saved_ids = {int(str(row[0])) for row in saved_users}
                if int(effective_owner) not in saved_ids:
                    raise OctopError(
                        ErrorCode.SLASH_BAD_ARGS,
                        f"owner_user_id={effective_owner} is not among current users",
                        status=400,
                    )

        ownership_remap: dict[str, int] | None = None
        if pool.dialect == "postgresql":
            restore_postgres(db_config.postgresql_conninfo(), db_path)
        else:
            if isinstance(pool, SqlitePool):
                restore_sqlite_into_pool(db_path, pool)
            else:
                raise OctopError(ErrorCode.INTERNAL_ERROR, "sqlite restore requires SqlitePool")

        # Upgrade the restored database before any current-version repository or
        # preservation helper queries it. This keeps old backups usable after
        # tables gain required columns or are rebuilt by later migrations.
        try:
            run_migrations(pool)
        except Exception as exc:
            details = {
                "archive_schema_version": manifest.schema_version,
                "runtime_schema_version": runtime_schema_version,
            }
            raise OctopError(
                ErrorCode.BACKUP_SCHEMA_INCOMPATIBLE,
                f"failed to upgrade backup schema version {manifest.schema_version} "
                f"to {runtime_schema_version}: {exc}",
                details=details,
            ) from exc

        if restore_config:
            cfg_path = extracted / _CONFIG_DIR / "config.json"
            if cfg_path.is_file():
                paths.config.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(cfg_path, paths.config)
            env_blob_path = extracted / _CONFIG_DIR / "env"
            if env_blob_path.is_file():
                env_path = env_file_path(paths.root)
                env_path.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(env_blob_path, env_path)

        # Migration ownership remap must run after the target owner exists and
        # before pruning backup placeholder users (avoids ON DELETE CASCADE).
        if saved_users and pool is not None:
            upsert_users_into_pool(pool, saved_users)
            if is_migration and effective_owner is not None:
                ownership_remap = remap_ownership_to_user(pool, int(effective_owner))
            prune_users_not_in(pool, [row[0] for row in saved_users])

        replace_secrets_in_pool(pool, saved_secrets)
        if saved_jwt is None:
            SecretRepo(pool).get_or_create("jwt", lambda: os.urandom(32))

        restored_workspaces = 0
        prefix = f"{_WORKSPACES_DIR}/"
        agent_repo = AgentRepo(pool)
        workspace_by_agent: dict[str, Path] = {}
        system_path_by_agent: dict[str, str] = {}
        for rel, src_file in _iter_extracted_files(extracted, _WORKSPACES_DIR):
            file_rel = rel[len(prefix) :]
            if "/" not in file_rel:
                continue
            agent_id, _, rest = file_rel.partition("/")
            if not agent_id or not rest:
                continue
            dest_root = workspace_by_agent.get(agent_id)
            if dest_root is None:
                agent_row = agent_repo.get(agent_id)
                dest_root = workspace_dir_from_config_json(
                    None if agent_row is None else agent_row.config_json,
                    paths=paths,
                    agent_id=agent_id,
                )
                workspace_by_agent[agent_id] = dest_root
                system_path_by_agent[agent_id] = (
                    _system_files_path_from_row(agent_row) if agent_row is not None else ""
                )
            dest = dest_root / rest
            if not manifest.includes_chats and is_chat_workspace_rel(
                Path(rest),
                system_files_path=system_path_by_agent.get(agent_id, ""),
            ):
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src_file, dest)
            restored_workspaces += 1

        restored_skill_package_files = 0
        if manifest.includes_skill_packages:
            restored_skill_package_files = _replace_tree_from_archive(
                extracted,
                paths.skill_packages_dir,
                _SKILL_PACKAGES_DIR,
            )

        restored_plugin_files = 0
        if manifest.includes_plugins:
            restored_plugin_files = _replace_tree_from_archive(
                extracted,
                paths.plugins_dir,
                _PLUGINS_DIR,
            )

        restored_knowledge_files = 0
        if manifest.includes_knowledge:
            restored_knowledge_files = _replace_tree_from_archive(
                extracted,
                paths.knowledge_dir,
                _KNOWLEDGE_DIR,
            )

        preserved_chat_rows, skipped_chat_rows = (
            restore_preserved_chats(pool, saved_chats) if saved_chats is not None else (0, 0)
        )
        if archive_history.is_file():
            shutil.copy2(archive_history, paths.root / ARCHIVE_NAME)
            if archive_marker.is_file():
                shutil.copy2(archive_marker, paths.root / MARKER_NAME)
        schema_version = _current_version(pool)

    result: dict[str, Any] = {
        "schema_version": schema_version,
        "octop_version": manifest.octop_version,
        "agents": len(manifest.agents),
        "workspace_files": restored_workspaces,
        "skill_package_files": restored_skill_package_files,
        "plugin_files": restored_plugin_files,
        "knowledge_files": restored_knowledge_files,
        "restore_config": restore_config,
        "chats_restored": manifest.includes_chats,
        "preserved_chat_rows": preserved_chat_rows,
        "skipped_chat_rows": skipped_chat_rows,
        "users_preserved": effective_preserve_users,
        "jwt_preserved": saved_jwt is not None,
        "database_driver": archive_driver,
    }
    if ownership_remap is not None:
        result["owner_user_id"] = int(effective_owner) if effective_owner is not None else None
        result["ownership_remap"] = ownership_remap
    return result
