"""Apply numbered SQL migrations.

Each file is ``NNN_description.sql`` (SQLite) or ``NNN_description.pg.sql``
(PostgreSQL). Version is stored in ``_schema_version``.
"""

from __future__ import annotations

import json
import re
import time
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from octop.infra.db.pool import DatabasePool
from octop.infra.utils.ulid import new_ulid

_MIGRATIONS_DIR = Path(__file__).parent / "migrations"
_SQL_STMT_RE = re.compile(r";\s*\n")


def _split_pg_sql(sql: str) -> list[str]:
    parts = [p.strip() for p in _SQL_STMT_RE.split(sql)]
    out: list[str] = []
    for part in parts:
        if not part:
            continue
        # Drop leading full-line comments so header+DDL blocks are kept.
        lines = part.splitlines()
        while lines and (not lines[0].strip() or lines[0].lstrip().startswith("--")):
            lines.pop(0)
        cleaned = "\n".join(lines).strip()
        if cleaned:
            out.append(cleaned)
    return out


def _discover(dialect: str = "sqlite") -> list[tuple[int, Path]]:
    out: list[tuple[int, Path]] = []
    if not _MIGRATIONS_DIR.exists():
        return out
    for entry in sorted(_MIGRATIONS_DIR.iterdir()):
        name = entry.name
        if dialect == "postgresql":
            m = re.match(r"^(\d{3})_.*\.pg\.sql$", name)
        else:
            if name.endswith(".pg.sql"):
                continue
            m = re.match(r"^(\d{3})_.*\.sql$", name)
        if m:
            out.append((int(m.group(1)), entry))
    seen: dict[int, Path] = {}
    for version, path in out:
        prior = seen.get(version)
        if prior is not None:
            raise RuntimeError(
                f"Duplicate migration version {version:03d}: {prior.name} and {path.name}. "
                "Fold unreleased schema into a single NNN_*.sql / NNN_*.pg.sql pair."
            )
        seen[version] = path
    return out


def _current_version(db: DatabasePool) -> int:
    with db.connect() as conn:
        try:
            row = conn.execute("SELECT version FROM _schema_version").fetchone()
            if row is None:
                return 0
            version = row["version"] if isinstance(row, Mapping) else row[0]
            return int(version)
        except Exception:
            return 0


def _table_columns(db: DatabasePool, table: str) -> set[str]:
    with db.connect() as conn:
        if db.dialect == "postgresql":
            rows = conn.execute(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema = current_schema() AND table_name = ?",
                (table,),
            ).fetchall()
            names: set[str] = set()
            for row in rows:
                if isinstance(row, Mapping):
                    names.add(str(row["column_name"]))
                else:
                    names.add(str(row[0]))
            return names
        rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return {str(row["name"]) for row in rows}


def _table_exists(db: DatabasePool, table: str) -> bool:
    with db.connect() as conn:
        if db.dialect == "postgresql":
            row = conn.execute(
                "SELECT 1 FROM information_schema.tables "
                "WHERE table_schema = current_schema() AND table_name = ?",
                (table,),
            ).fetchone()
        else:
            row = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
                (table,),
            ).fetchone()
    return row is not None


def _ensure_column(db: DatabasePool, table: str, column: str, definition: str) -> None:
    """Add a missing column on databases created by older Octop builds."""
    if column in _table_columns(db, table):
        return
    with db.connect() as conn:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


_AGENT_PROFILE_COLUMNS = (
    "color",
    "icon_name",
    "icon_url",
    "skill_package_ids",
    "published_expert_id",
    "welcome_message",
    "knowledge_base_ids",
    "mcp_servers",
)


def _drop_column(db: DatabasePool, table: str, column: str) -> None:
    if column not in _table_columns(db, table):
        return
    with db.connect() as conn:
        if db.dialect == "postgresql":
            conn.execute(f"ALTER TABLE {table} DROP COLUMN IF EXISTS {column}")
        else:
            conn.execute(f"ALTER TABLE {table} DROP COLUMN {column}")


def _ensure_agent_profile_columns(db: DatabasePool) -> None:
    if not _table_exists(db, "agents"):
        return
    for column in _AGENT_PROFILE_COLUMNS:
        _ensure_column(db, "agents", column, "TEXT")
    _collapse_legacy_agent_welcome_columns(db)


def _rename_legacy_cron_schedule_column(db: DatabasePool) -> None:
    """Rename pre-squash ``cron_jobs.trigger`` to ``schedule_spec``.

    Current inserts and reads use ``schedule_spec``. Databases created before
    that rename kept the old column, so cron creation failed with
    "no column named schedule_spec" even after later columns were added.
    """
    cols = _table_columns(db, "cron_jobs")
    if "trigger" not in cols:
        return
    if "schedule_spec" not in cols:
        with db.connect() as conn:
            conn.execute('ALTER TABLE cron_jobs RENAME COLUMN "trigger" TO schedule_spec')
        return
    with db.connect() as conn:
        conn.execute(
            'UPDATE cron_jobs SET schedule_spec = "trigger" '
            "WHERE schedule_spec IS NULL OR schedule_spec = ''"
        )
    _drop_column(db, "cron_jobs", "trigger")


def _ensure_cron_jobs_schema(db: DatabasePool) -> None:
    if not _table_exists(db, "cron_jobs"):
        return
    _rename_legacy_cron_schedule_column(db)
    _ensure_column(db, "cron_jobs", "name", "TEXT NOT NULL DEFAULT ''")
    _ensure_column(
        db,
        "cron_jobs",
        "task_type",
        "TEXT NOT NULL DEFAULT 'agent' CHECK (task_type IN ('text', 'agent', 'script'))",
    )
    _ensure_column(
        db,
        "cron_jobs",
        "mcp_servers",
        "TEXT NOT NULL DEFAULT '[]'",
    )
    _ensure_column(
        db,
        "cron_jobs",
        "knowledge_base_ids",
        "TEXT NOT NULL DEFAULT '[]'",
    )
    _ensure_column(db, "cron_jobs", "allow_all", "INTEGER NOT NULL DEFAULT 0")
    _ensure_column(db, "cron_jobs", "script_lang", "TEXT")
    _ensure_column(db, "cron_jobs", "script_source", "TEXT")
    _ensure_column(db, "cron_jobs", "script_path", "TEXT")
    _widen_cron_task_type_check(db)


def _cell(row: Any, key: str) -> str:
    if isinstance(row, Mapping):
        if key in row:
            return str(row[key])
        return str(next(iter(row.values())))
    return str(row[0])


def _cron_task_check_sql(db: DatabasePool) -> str:
    with db.connect() as conn:
        if db.dialect == "postgresql":
            rows = conn.execute(
                "SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint "
                "WHERE conrelid = 'cron_jobs'::regclass AND contype = 'c'"
            ).fetchall()
            return "\n".join(_cell(row, "def") for row in rows)
        row = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'cron_jobs'"
        ).fetchone()
    if row is None:
        return ""
    return _cell(row, "sql")


def _widen_cron_task_type_check(db: DatabasePool) -> None:
    """Allow ``task_type='script'`` on tables created with the text/agent check."""
    if not _table_exists(db, "cron_jobs"):
        return
    if db.dialect == "postgresql":
        _widen_postgres_cron_task_check(db)
        return
    # Column names such as script_lang also contain the letters "script".
    if "'script'" in _cron_task_check_sql(db):
        return
    _rebuild_sqlite_cron_jobs(db)


def _widen_postgres_cron_task_check(db: DatabasePool) -> None:
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint "
            "WHERE conrelid = 'cron_jobs'::regclass AND contype = 'c'"
        ).fetchall()
        has_script = False
        for row in rows:
            definition = _cell(row, "def")
            if "task_type" not in definition:
                continue
            if "'script'" in definition:
                has_script = True
                continue
            name = row["conname"] if isinstance(row, Mapping) else row[0]
            conn.execute(f'ALTER TABLE cron_jobs DROP CONSTRAINT "{name}"')
        if has_script:
            return
        conn.execute(
            "ALTER TABLE cron_jobs ADD CONSTRAINT cron_jobs_task_type_check "
            "CHECK (task_type IN ('text', 'agent', 'script'))"
        )


def _rebuild_sqlite_cron_jobs(db: DatabasePool) -> None:
    columns = _table_columns(db, "cron_jobs")
    select = ", ".join(name for name in _CRON_JOBS_COLUMNS if name in columns)
    with db.transaction() as conn:
        conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute("ALTER TABLE cron_jobs RENAME TO cron_jobs_legacy")
        conn.execute(
            """
            CREATE TABLE cron_jobs (
              id              INTEGER PRIMARY KEY AUTOINCREMENT,
              cron_id         TEXT NOT NULL UNIQUE,
              name            TEXT NOT NULL DEFAULT '',
              agent_id        TEXT NOT NULL REFERENCES agents(agent_id) ON DELETE CASCADE,
              user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              schedule_spec   TEXT NOT NULL,
              prompt          TEXT NOT NULL,
              session_key     TEXT NOT NULL,
              model           TEXT,
              fresh_thread    INTEGER NOT NULL DEFAULT 0,
              task_type       TEXT NOT NULL DEFAULT 'agent'
                              CHECK (task_type IN ('text', 'agent', 'script')),
              mcp_servers     TEXT NOT NULL DEFAULT '[]',
              knowledge_base_ids TEXT NOT NULL DEFAULT '[]',
              allow_all       INTEGER NOT NULL DEFAULT 0,
              script_lang     TEXT,
              script_source   TEXT,
              script_path     TEXT,
              enabled         INTEGER NOT NULL DEFAULT 1,
              last_run_at     INTEGER,
              last_status     TEXT,
              last_error      TEXT,
              run_lease_owner TEXT,
              run_lease_token TEXT,
              run_lease_until INTEGER,
              created_at      INTEGER NOT NULL,
              updated_at      INTEGER NOT NULL
            )
            """
        )
        conn.execute(f"INSERT INTO cron_jobs ({select}) SELECT {select} FROM cron_jobs_legacy")
        conn.execute("DROP TABLE cron_jobs_legacy")
        conn.execute("PRAGMA foreign_keys = ON")


_CRON_JOBS_COLUMNS = (
    "id",
    "cron_id",
    "name",
    "agent_id",
    "user_id",
    "schedule_spec",
    "prompt",
    "session_key",
    "model",
    "fresh_thread",
    "task_type",
    "mcp_servers",
    "knowledge_base_ids",
    "allow_all",
    "script_lang",
    "script_source",
    "script_path",
    "enabled",
    "last_run_at",
    "last_status",
    "last_error",
    "run_lease_owner",
    "run_lease_token",
    "run_lease_until",
    "created_at",
    "updated_at",
)


def _collapse_legacy_agent_welcome_columns(db: DatabasePool) -> None:
    """Fold welcome_message_zh/en into a single instance-owned welcome_message."""
    if not _table_exists(db, "agents"):
        return
    if db.dialect == "postgresql":
        with db.connect() as conn:
            conn.execute("ALTER TABLE agents ADD COLUMN IF NOT EXISTS welcome_message TEXT")
    else:
        _ensure_column(db, "agents", "welcome_message", "TEXT")
    cols = _table_columns(db, "agents")
    has_zh = "welcome_message_zh" in cols
    has_en = "welcome_message_en" in cols
    if not has_zh and not has_en:
        return
    select_cols = ["agent_id", "welcome_message"]
    if has_zh:
        select_cols.append("welcome_message_zh")
    if has_en:
        select_cols.append("welcome_message_en")
    with db.transaction() as conn:
        rows = conn.execute(f"SELECT {', '.join(select_cols)} FROM agents").fetchall()
        for row in rows:
            current = str(row["welcome_message"] or "").strip()
            if current:
                continue
            zh = str(row["welcome_message_zh"] or "").strip() if has_zh else ""
            en = str(row["welcome_message_en"] or "").strip() if has_en else ""
            picked = zh or en
            if not picked:
                continue
            conn.execute(
                "UPDATE agents SET welcome_message = ? WHERE agent_id = ?",
                (picked, row["agent_id"]),
            )
    _drop_column(db, "agents", "welcome_message_zh")
    _drop_column(db, "agents", "welcome_message_en")


def _backfill_agent_profile_from_config(db: DatabasePool) -> None:
    """Copy display metadata out of ``config_json`` into first-class columns."""
    if not _table_exists(db, "agents"):
        return
    cols = _table_columns(db, "agents")
    if "icon_name" not in cols:
        return
    from octop.infra.agents.settings.profile import (  # noqa: PLC0415
        PROFILE_CONFIG_KEYS,
        extract_profile_from_config,
        parse_config_json,
        strip_profile_config,
    )

    profile_columns = (
        "color",
        "icon_name",
        "icon_url",
        "skill_package_ids",
        "published_expert_id",
        "welcome_message",
        "knowledge_base_ids",
        "mcp_servers",
    )
    present = [column for column in profile_columns if column in cols]
    select_cols = ["agent_id", "template_name", *present, "config_json"]

    with db.transaction() as conn:
        rows = conn.execute(f"SELECT {', '.join(select_cols)} FROM agents").fetchall()
        for row in rows:
            cfg = parse_config_json(row["config_json"])
            if not cfg:
                continue
            profile = extract_profile_from_config(cfg)
            needs_strip = any(key in cfg for key in PROFILE_CONFIG_KEYS)
            updates: dict[str, object] = {}
            for column in present:
                if column not in profile:
                    continue
                current = row[column]
                if current is None or not str(current).strip():
                    updates[column] = profile[column]
            template = row["template_name"]
            if (template is None or not str(template).strip()) and profile.get("template_name"):
                updates["template_name"] = profile["template_name"]
            if needs_strip:
                updates["config_json"] = json.dumps(
                    strip_profile_config(cfg),
                    ensure_ascii=False,
                )
            if not updates:
                continue
            assignments = ", ".join(f"{column} = ?" for column in updates)
            params: list[object] = [*updates.values(), row["agent_id"]]
            conn.execute(
                f"UPDATE agents SET {assignments} WHERE agent_id = ?",
                params,
            )


def _integer_pk_sql(db: DatabasePool) -> str:
    if db.dialect == "postgresql":
        return "INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY"
    return "INTEGER PRIMARY KEY AUTOINCREMENT"


def _skill_packages_identity_ready(db: DatabasePool) -> bool:
    return _table_exists(db, "skill_packages") and "skill_package_id" in _table_columns(
        db, "skill_packages"
    )


def _create_skill_packages_identity_table(db: DatabasePool) -> None:
    pk = _integer_pk_sql(db)
    with db.connect() as conn:
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS skill_packages (
              id {pk},
              skill_package_id TEXT NOT NULL UNIQUE,
              name TEXT NOT NULL,
              description TEXT NOT NULL DEFAULT '',
              created_by TEXT NOT NULL,
              skill_count INTEGER NOT NULL DEFAULT 0,
              icon_name TEXT NOT NULL DEFAULT '',
              icon_url TEXT NOT NULL DEFAULT '',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_packages_name ON skill_packages(name)"
        )


def _rebuild_skill_packages_identity_schema(db: DatabasePool) -> None:
    """Give skill_packages an integer PK plus public ``skill_package_id``."""
    if _skill_packages_identity_ready(db):
        return
    if not _table_exists(db, "skill_packages"):
        _create_skill_packages_identity_table(db)
        return
    if "icon_name" not in _table_columns(db, "skill_packages"):
        _ensure_column(db, "skill_packages", "icon_name", "TEXT NOT NULL DEFAULT ''")
    if "icon_url" not in _table_columns(db, "skill_packages"):
        _ensure_column(db, "skill_packages", "icon_url", "TEXT NOT NULL DEFAULT ''")
    pk = _integer_pk_sql(db)
    with db.transaction() as conn:
        if db.dialect == "sqlite":
            conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute("ALTER TABLE skill_packages RENAME TO skill_packages_legacy")
        conn.execute(
            f"""
            CREATE TABLE skill_packages (
              id {pk},
              skill_package_id TEXT NOT NULL UNIQUE,
              name TEXT NOT NULL,
              description TEXT NOT NULL DEFAULT '',
              created_by TEXT NOT NULL,
              skill_count INTEGER NOT NULL DEFAULT 0,
              icon_name TEXT NOT NULL DEFAULT '',
              icon_url TEXT NOT NULL DEFAULT '',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT INTO skill_packages(
              skill_package_id, name, description, created_by, skill_count,
              icon_name, icon_url, created_at, updated_at
            )
            SELECT id, name, description, created_by, skill_count,
              COALESCE(icon_name, ''), COALESCE(icon_url, ''), created_at, updated_at
            FROM skill_packages_legacy
            """
        )
        conn.execute("DROP TABLE skill_packages_legacy")
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_packages_name ON skill_packages(name)"
        )
        if db.dialect == "sqlite":
            conn.execute("PRAGMA foreign_keys = ON")


def _ensure_skill_packages_schema(db: DatabasePool) -> None:
    """Create or rebuild skill_packages to the integer-PK identity schema."""
    _rebuild_skill_packages_identity_schema(db)


def _published_experts_identity_ready(db: DatabasePool) -> bool:
    return _table_exists(db, "published_experts") and "published_expert_id" in _table_columns(
        db, "published_experts"
    )


def _create_published_experts_identity_table(db: DatabasePool) -> None:
    pk = _integer_pk_sql(db)
    with db.connect() as conn:
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS published_experts (
              id {pk},
              published_expert_id TEXT NOT NULL UNIQUE,
              slug TEXT NOT NULL,
              name TEXT NOT NULL,
              description TEXT NOT NULL DEFAULT '',
              created_by TEXT NOT NULL,
              source_agent_id TEXT,
              icon_name TEXT NOT NULL DEFAULT '',
              color TEXT NOT NULL DEFAULT '',
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_published_experts_slug "
            "ON published_experts(slug)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_published_experts_created_by "
            "ON published_experts(created_by)"
        )


def _rebuild_published_experts_identity_schema(db: DatabasePool) -> None:
    """Give published_experts an integer PK plus public ``published_expert_id``."""
    if _published_experts_identity_ready(db):
        return
    if not _table_exists(db, "published_experts"):
        _create_published_experts_identity_table(db)
        return
    pk = _integer_pk_sql(db)
    with db.transaction() as conn:
        if db.dialect == "sqlite":
            conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute("ALTER TABLE published_experts RENAME TO published_experts_legacy")
        conn.execute(
            f"""
            CREATE TABLE published_experts (
              id {pk},
              published_expert_id TEXT NOT NULL UNIQUE,
              slug TEXT NOT NULL,
              name TEXT NOT NULL,
              description TEXT NOT NULL DEFAULT '',
              created_by TEXT NOT NULL,
              source_agent_id TEXT,
              icon_name TEXT NOT NULL DEFAULT '',
              color TEXT NOT NULL DEFAULT '',
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT INTO published_experts(
              published_expert_id, slug, name, description, created_by,
              source_agent_id, icon_name, color, created_at, updated_at
            )
            SELECT id, slug, name, description, created_by,
              source_agent_id, COALESCE(icon_name, ''), COALESCE(color, ''),
              created_at, updated_at
            FROM published_experts_legacy
            """
        )
        conn.execute("DROP TABLE published_experts_legacy")
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_published_experts_slug "
            "ON published_experts(slug)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_published_experts_created_by "
            "ON published_experts(created_by)"
        )
        if db.dialect == "sqlite":
            conn.execute("PRAGMA foreign_keys = ON")


def _ensure_published_experts_schema(db: DatabasePool) -> None:
    """Create or rebuild published_experts to the integer-PK identity schema."""
    _rebuild_published_experts_identity_schema(db)


def _relation_exists(db: DatabasePool, table: str, conn: Any | None = None) -> bool:
    def _run(cursor: Any) -> bool:
        if db.dialect == "postgresql":
            row = cursor.execute(
                "SELECT 1 FROM information_schema.tables "
                "WHERE table_schema = 'public' AND table_name = ?",
                (table,),
            ).fetchone()
        else:
            row = cursor.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
                (table,),
            ).fetchone()
        return row is not None

    if conn is not None:
        return _run(conn)
    with db.connect() as cursor:
        return _run(cursor)


def _relation_columns(db: DatabasePool, table: str) -> set[str]:
    with db.connect() as conn:
        if db.dialect == "postgresql":
            rows = conn.execute(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema = 'public' AND table_name = ?",
                (table,),
            ).fetchall()
            return {str(row["column_name"] if isinstance(row, Mapping) else row[0]) for row in rows}
        rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return {str(row["name"]) for row in rows}


def _knowledge_identity_ready(db: DatabasePool) -> bool:
    if not _relation_exists(db, "knowledge_bases"):
        return False
    cols = _relation_columns(db, "knowledge_bases")
    doc_cols = (
        _relation_columns(db, "knowledge_documents")
        if _relation_exists(db, "knowledge_documents")
        else set()
    )
    return "knowledge_base_id" in cols and "document_id" in doc_cols and "path" in doc_cols


def _create_knowledge_identity_tables(db: DatabasePool) -> None:
    pk = _integer_pk_sql(db)
    with db.connect() as conn:
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS knowledge_bases (
              id {pk},
              knowledge_base_id TEXT NOT NULL UNIQUE,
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
              updated_at INTEGER NOT NULL,
              UNIQUE(owner_user_id, name)
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_knowledge_bases_owner ON knowledge_bases(owner_user_id)"
        )
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS knowledge_documents (
              id {pk},
              document_id TEXT NOT NULL UNIQUE,
              kb_id TEXT NOT NULL REFERENCES knowledge_bases(knowledge_base_id) ON DELETE CASCADE,
              path TEXT NOT NULL,
              filename TEXT NOT NULL,
              is_dir INTEGER NOT NULL DEFAULT 0,
              content_type TEXT NOT NULL,
              byte_size INTEGER NOT NULL,
              content_hash TEXT NOT NULL DEFAULT '',
              status TEXT NOT NULL DEFAULT 'pending',
              error_message TEXT NOT NULL DEFAULT '',
              chunk_count INTEGER NOT NULL DEFAULT 0,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL,
              UNIQUE(kb_id, path)
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_knowledge_documents_kb ON knowledge_documents(kb_id)"
        )


def _rebuild_knowledge_identity_schema(db: DatabasePool) -> None:
    """Give knowledge tables integer PKs + public string ids; add document folders."""
    if _knowledge_identity_ready(db):
        return
    if not _relation_exists(db, "knowledge_bases"):
        _create_knowledge_identity_tables(db)
        return
    pk = _integer_pk_sql(db)
    with db.transaction() as conn:
        if db.dialect == "sqlite":
            conn.execute("PRAGMA foreign_keys = OFF")
        if _relation_exists(db, "knowledge_base_members", conn):
            conn.execute("DROP TABLE knowledge_base_members")
        conn.execute("ALTER TABLE knowledge_bases RENAME TO knowledge_bases_legacy")
        if _relation_exists(db, "knowledge_documents", conn):
            conn.execute("ALTER TABLE knowledge_documents RENAME TO knowledge_documents_legacy")
        else:
            conn.execute(
                """
                CREATE TABLE knowledge_documents_legacy (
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
                )
                """
            )
        conn.execute(
            f"""
            CREATE TABLE knowledge_bases (
              id {pk},
              knowledge_base_id TEXT NOT NULL UNIQUE,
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
              updated_at INTEGER NOT NULL,
              UNIQUE(owner_user_id, name)
            )
            """
        )
        conn.execute(
            """
            INSERT INTO knowledge_bases(
              knowledge_base_id, owner_user_id, name, description, default_open,
              shared, icon_name, embedding_model, embedding_dim, doc_count,
              created_at, updated_at
            )
            SELECT id, owner_user_id, name, description, default_open,
              COALESCE(shared, 0), COALESCE(icon_name, ''), embedding_model,
              embedding_dim, doc_count, created_at, updated_at
            FROM knowledge_bases_legacy
            """
        )
        conn.execute(
            f"""
            CREATE TABLE knowledge_documents (
              id {pk},
              document_id TEXT NOT NULL UNIQUE,
              kb_id TEXT NOT NULL REFERENCES knowledge_bases(knowledge_base_id) ON DELETE CASCADE,
              path TEXT NOT NULL,
              filename TEXT NOT NULL,
              is_dir INTEGER NOT NULL DEFAULT 0,
              content_type TEXT NOT NULL,
              byte_size INTEGER NOT NULL,
              content_hash TEXT NOT NULL DEFAULT '',
              status TEXT NOT NULL DEFAULT 'pending',
              error_message TEXT NOT NULL DEFAULT '',
              chunk_count INTEGER NOT NULL DEFAULT 0,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL,
              UNIQUE(kb_id, path)
            )
            """
        )
        conn.execute(
            """
            INSERT INTO knowledge_documents(
              document_id, kb_id, path, filename, is_dir, content_type, byte_size,
              content_hash, status, error_message, chunk_count, created_at, updated_at
            )
            SELECT id, kb_id, filename, filename, 0, content_type, byte_size,
              content_hash, status, error_message, chunk_count, created_at, updated_at
            FROM knowledge_documents_legacy
            """
        )
        conn.execute("DROP TABLE knowledge_documents_legacy")
        conn.execute("DROP TABLE knowledge_bases_legacy")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_knowledge_bases_owner ON knowledge_bases(owner_user_id)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_knowledge_documents_kb ON knowledge_documents(kb_id)"
        )
        if db.dialect == "sqlite":
            conn.execute("PRAGMA foreign_keys = ON")


def _drop_knowledge_base_members(db: DatabasePool) -> None:
    if not _relation_exists(db, "knowledge_base_members"):
        return
    with db.connect() as conn:
        conn.execute("DROP TABLE knowledge_base_members")


def _ensure_knowledge_bases_schema(db: DatabasePool) -> None:
    """Create or rebuild knowledge tables to the integer-PK identity schema."""
    _rebuild_knowledge_identity_schema(db)
    _drop_knowledge_base_members(db)
    # Schema v10: per-knowledge-base configurable document limit.
    _ensure_column(db, "knowledge_bases", "max_documents", "INTEGER NOT NULL DEFAULT 100")


def _ensure_sso_oidc_schema(db: DatabasePool) -> None:
    """Apply OIDC SSO tables and nullable password_hash (SQLite users rebuild)."""
    if _table_exists(db, "sso_providers"):
        return
    with db.connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS sso_providers (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              enabled INTEGER NOT NULL DEFAULT 0,
              display_name TEXT NOT NULL DEFAULT '',
              issuer TEXT NOT NULL DEFAULT '',
              client_id TEXT NOT NULL DEFAULT '',
              client_secret_enc BLOB,
              scopes TEXT NOT NULL DEFAULT 'openid profile email',
              dashboard_origin TEXT,
              kind TEXT NOT NULL DEFAULT 'oidc',
              extra TEXT NOT NULL DEFAULT '{}',
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_sso_providers_kind ON sso_providers(kind);

            CREATE TABLE IF NOT EXISTS sso_login_states (
              state TEXT PRIMARY KEY,
              provider_id INTEGER NOT NULL REFERENCES sso_providers(id) ON DELETE CASCADE,
              nonce TEXT NOT NULL,
              code_verifier TEXT NOT NULL,
              redirect_after TEXT NOT NULL DEFAULT '/chat',
              login_code TEXT,
              user_id INTEGER,
              expires_at INTEGER NOT NULL,
              consumed_at INTEGER,
              created_at INTEGER NOT NULL
            );

            CREATE UNIQUE INDEX IF NOT EXISTS idx_sso_login_states_login_code
              ON sso_login_states(login_code) WHERE login_code IS NOT NULL;

            PRAGMA foreign_keys = OFF;

            CREATE TABLE users_new (
              id                  INTEGER PRIMARY KEY AUTOINCREMENT,
              username            TEXT NOT NULL,
              password_hash       TEXT,
              role                TEXT NOT NULL,
              display_name        TEXT,
              disabled            INTEGER NOT NULL DEFAULT 0,
              locale              TEXT NOT NULL DEFAULT 'zh',
              created_at          INTEGER NOT NULL,
              login_failed_count  INTEGER NOT NULL DEFAULT 0,
              login_locked_until  INTEGER NOT NULL DEFAULT 0,
              preferences_json    TEXT NOT NULL DEFAULT '{}',
              email               TEXT,
              sso_provider_id     INTEGER REFERENCES sso_providers(id),
              sso_subject         TEXT,
              permissions         TEXT NOT NULL DEFAULT '[]'
            );

            INSERT INTO users_new (
              id,
              username,
              password_hash,
              role,
              display_name,
              disabled,
              locale,
              created_at,
              login_failed_count,
              login_locked_until,
              preferences_json,
              permissions
            )
            SELECT
              id,
              username,
              password_hash,
              role,
              display_name,
              disabled,
              locale,
              created_at,
              login_failed_count,
              login_locked_until,
              preferences_json,
              '[]'
            FROM users;

            DROP TABLE users;
            ALTER TABLE users_new RENAME TO users;

            CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);
            CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email
              ON users(email) WHERE email IS NOT NULL AND email != '';
            CREATE UNIQUE INDEX IF NOT EXISTS idx_users_sso
              ON users(sso_provider_id, sso_subject)
              WHERE sso_provider_id IS NOT NULL AND sso_subject IS NOT NULL;

            PRAGMA foreign_keys = ON;
            """
        )


def _ensure_sso_provider_kind_schema(db: DatabasePool) -> None:
    """Add kind/extra columns and unique-kind index on existing SSO provider tables."""
    if not _table_exists(db, "sso_providers"):
        return
    _ensure_column(db, "sso_providers", "kind", "TEXT NOT NULL DEFAULT 'oidc'")
    _ensure_column(db, "sso_providers", "extra", "TEXT NOT NULL DEFAULT '{}'")
    with db.connect() as conn:
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_sso_providers_kind ON sso_providers(kind)"
        )
    _ensure_user_sso_identities_schema(db)


def _ensure_user_sso_identities_schema(db: DatabasePool) -> None:
    """Create ``user_sso_identities`` and backfill from legacy ``users.sso_*`` slots."""
    if not _table_exists(db, "users") or not _table_exists(db, "sso_providers"):
        return
    if db.dialect == "postgresql":
        with db.connect() as conn, conn.transaction():
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS user_sso_identities (
                  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                  provider_id BIGINT NOT NULL REFERENCES sso_providers(id) ON DELETE CASCADE,
                  subject TEXT NOT NULL,
                  created_at BIGINT NOT NULL,
                  UNIQUE(user_id, provider_id),
                  UNIQUE(provider_id, subject)
                )
                """
            )
            conn.execute(
                """
                INSERT INTO user_sso_identities (user_id, provider_id, subject, created_at)
                SELECT id, sso_provider_id, sso_subject, created_at
                FROM users
                WHERE sso_provider_id IS NOT NULL AND sso_subject IS NOT NULL
                ON CONFLICT DO NOTHING
                """
            )
        return
    with db.connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS user_sso_identities (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              provider_id INTEGER NOT NULL REFERENCES sso_providers(id) ON DELETE CASCADE,
              subject TEXT NOT NULL,
              created_at INTEGER NOT NULL,
              UNIQUE(user_id, provider_id),
              UNIQUE(provider_id, subject)
            );
            INSERT OR IGNORE INTO user_sso_identities
              (user_id, provider_id, subject, created_at)
            SELECT id, sso_provider_id, sso_subject, created_at
            FROM users
            WHERE sso_provider_id IS NOT NULL AND sso_subject IS NOT NULL;
            """
        )


def _ensure_usage_cache_schema(db: DatabasePool) -> None:
    """Backfill cache-aware usage columns for upgraded and repaired databases."""
    if not _table_exists(db, "usage_log"):
        return
    token_type = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    for column in (
        "uncached_input_tokens",
        "cache_read_tokens",
        "cache_write_tokens",
        "reasoning_tokens",
    ):
        _ensure_column(
            db,
            "usage_log",
            column,
            f"{token_type} NOT NULL DEFAULT 0",
        )
    _ensure_column(db, "usage_log", "model_calls", "INTEGER NOT NULL DEFAULT 1")
    with db.connect() as conn:
        conn.execute(
            "UPDATE usage_log SET uncached_input_tokens = input_tokens "
            "WHERE uncached_input_tokens = 0 AND input_tokens > 0 "
            "AND cache_read_tokens = 0 AND cache_write_tokens = 0"
        )


def _usage_log_has_foreign_keys(db: DatabasePool) -> bool:
    with db.connect() as conn:
        if db.dialect == "postgresql":
            rows = conn.execute(
                "SELECT conname FROM pg_constraint "
                "WHERE conrelid = 'usage_log'::regclass AND contype = 'f'"
            ).fetchall()
            return bool(rows)
        rows = conn.execute("PRAGMA foreign_key_list(usage_log)").fetchall()
        return bool(rows)


def _ensure_usage_log_preserve_history_schema(db: DatabasePool) -> None:
    """Drop CASCADE FKs on ``usage_log`` and ensure snapshot name columns exist."""
    if not _table_exists(db, "usage_log"):
        return
    if db.dialect == "postgresql":
        with db.connect() as conn, conn.transaction():
            rows = conn.execute(
                "SELECT conname FROM pg_constraint "
                "WHERE conrelid = 'usage_log'::regclass AND contype = 'f'"
            ).fetchall()
            for row in rows:
                name = row["conname"] if isinstance(row, Mapping) else row[0]
                conn.execute(f'ALTER TABLE usage_log DROP CONSTRAINT IF EXISTS "{name}"')
        _ensure_column(db, "usage_log", "agent_name", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(db, "usage_log", "username", "TEXT NOT NULL DEFAULT ''")
        with db.connect() as conn, conn.transaction():
            if _table_exists(db, "agents"):
                conn.execute(
                    "UPDATE usage_log AS u SET agent_name = COALESCE(a.name, '') "
                    "FROM agents AS a WHERE a.agent_id = u.agent_id AND u.agent_name = ''"
                )
            if _table_exists(db, "users"):
                conn.execute(
                    "UPDATE usage_log AS u SET username = COALESCE(usr.username, '') "
                    "FROM users AS usr WHERE usr.id = u.user_id AND u.username = ''"
                )
        return

    cols = _table_columns(db, "usage_log")
    needs_rebuild = _usage_log_has_foreign_keys(db)
    if needs_rebuild:
        has_agent_name = "agent_name" in cols
        has_username = "username" in cols
        agent_name_expr = (
            "CASE WHEN u.agent_name <> '' THEN u.agent_name ELSE COALESCE(a.name, '') END"
            if has_agent_name
            else "COALESCE(a.name, '')"
        )
        username_expr = (
            "CASE WHEN u.username <> '' THEN u.username ELSE COALESCE(usr.username, '') END"
            if has_username
            else "COALESCE(usr.username, '')"
        )
        with db.transaction() as conn:
            conn.execute("PRAGMA foreign_keys = OFF")
            conn.execute("ALTER TABLE usage_log RENAME TO usage_log_legacy")
            conn.execute(
                """
                CREATE TABLE usage_log (
                  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
                  ts                    INTEGER NOT NULL,
                  agent_id              TEXT NOT NULL,
                  user_id               INTEGER NOT NULL,
                  thread_id             TEXT NOT NULL DEFAULT '',
                  model                 TEXT NOT NULL DEFAULT '',
                  input_tokens          INTEGER NOT NULL DEFAULT 0,
                  uncached_input_tokens INTEGER NOT NULL DEFAULT 0,
                  cache_read_tokens     INTEGER NOT NULL DEFAULT 0,
                  cache_write_tokens    INTEGER NOT NULL DEFAULT 0,
                  output_tokens         INTEGER NOT NULL DEFAULT 0,
                  reasoning_tokens      INTEGER NOT NULL DEFAULT 0,
                  total_tokens          INTEGER NOT NULL DEFAULT 0,
                  model_calls           INTEGER NOT NULL DEFAULT 1,
                  source                TEXT NOT NULL DEFAULT 'chat',
                  agent_name            TEXT NOT NULL DEFAULT '',
                  username              TEXT NOT NULL DEFAULT ''
                )
                """
            )
            conn.execute(
                f"""
                INSERT INTO usage_log (
                  id, ts, agent_id, user_id, thread_id, model,
                  input_tokens, uncached_input_tokens,
                  cache_read_tokens, cache_write_tokens,
                  output_tokens, reasoning_tokens, total_tokens,
                  model_calls, source, agent_name, username
                )
                SELECT
                  u.id, u.ts, u.agent_id, u.user_id, u.thread_id, u.model,
                  u.input_tokens, u.uncached_input_tokens,
                  u.cache_read_tokens, u.cache_write_tokens,
                  u.output_tokens, u.reasoning_tokens, u.total_tokens,
                  u.model_calls, u.source,
                  {agent_name_expr},
                  {username_expr}
                FROM usage_log_legacy AS u
                LEFT JOIN agents AS a ON a.agent_id = u.agent_id
                LEFT JOIN users AS usr ON usr.id = u.user_id
                """
            )
            conn.execute("DROP TABLE usage_log_legacy")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_usage_log_ts ON usage_log(ts)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_usage_log_user ON usage_log(user_id, ts)")
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_usage_log_agent ON usage_log(agent_id, ts)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_usage_log_thread ON usage_log(thread_id, ts)"
            )
            conn.execute("PRAGMA foreign_keys = ON")
        return

    _ensure_column(db, "usage_log", "agent_name", "TEXT NOT NULL DEFAULT ''")
    _ensure_column(db, "usage_log", "username", "TEXT NOT NULL DEFAULT ''")
    with db.connect() as conn:
        if _table_exists(db, "agents"):
            conn.execute(
                "UPDATE usage_log SET agent_name = COALESCE("
                "(SELECT name FROM agents WHERE agents.agent_id = usage_log.agent_id), ''"
                ") WHERE agent_name = ''"
            )
        if _table_exists(db, "users"):
            conn.execute(
                "UPDATE usage_log SET username = COALESCE("
                "(SELECT username FROM users WHERE users.id = usage_log.user_id), ''"
                ") WHERE username = ''"
            )


def _ensure_user_invites_schema(db: DatabasePool) -> None:
    """Create ``user_invites`` when missing (clamp / repair paths)."""
    if _table_exists(db, "user_invites") or not _table_exists(db, "users"):
        return
    if db.dialect == "postgresql":
        with db.connect() as conn, conn.transaction():
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS user_invites (
                  id                BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                  code              TEXT NOT NULL UNIQUE,
                  created_by        BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                  note              TEXT,
                  created_at        BIGINT NOT NULL,
                  expires_at        BIGINT NOT NULL,
                  used_at           BIGINT,
                  used_by_user_id   BIGINT REFERENCES users(id) ON DELETE SET NULL,
                  revoked_at        BIGINT
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_user_invites_created_at "
                "ON user_invites(created_at DESC)"
            )
        return
    with db.connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS user_invites (
              id                INTEGER PRIMARY KEY AUTOINCREMENT,
              code              TEXT NOT NULL UNIQUE,
              created_by        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              note              TEXT,
              created_at        INTEGER NOT NULL,
              expires_at        INTEGER NOT NULL,
              used_at           INTEGER,
              used_by_user_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
              revoked_at        INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_user_invites_created_at
              ON user_invites(created_at DESC);
            """
        )


def _ensure_user_role_schema(db: DatabasePool) -> None:
    """Role templates; users.role / user_invites.role store the template id (v18)."""
    if not _table_exists(db, "users"):
        return
    _ensure_column(db, "users", "role_name", "TEXT")
    _ensure_column(db, "users", "avatar_icon", "TEXT")
    _fold_users_user_role_id_into_role(db)
    if _table_exists(db, "user_invites"):
        _ensure_column(db, "user_invites", "role_name", "TEXT")
        _ensure_column(db, "user_invites", "role", "TEXT")
        _fold_invites_user_role_id_into_role(db)
        for column in (
            "system_role",
            "permissions",
            "workspace_root_dir",
            "token_quota",
            "max_agents",
            "user_role_id",
        ):
            _drop_column(db, "user_invites", column)
    if _table_exists(db, "access_roles"):
        with db.connect() as conn:
            conn.execute("DROP TABLE access_roles")
    if not _table_exists(db, "user_role"):
        _create_user_role_table(db)
    _ensure_column(db, "user_role", "description", "TEXT")
    _ensure_column(db, "user_role", "avatar_icon", "TEXT")
    _seed_user_roles(db)


def _fold_users_user_role_id_into_role(db: DatabasePool) -> None:
    """Promote legacy users.user_role_id into users.role, then drop the column.

    Custom template ids overwrite role; admin/user ids already match the privilege
    strings used before this fold.
    """
    if "user_role_id" not in _table_columns(db, "users"):
        return
    with db.transaction() as conn:
        conn.execute(
            "UPDATE users SET role = user_role_id "
            "WHERE user_role_id IS NOT NULL AND TRIM(user_role_id) != ''"
        )
    _drop_column(db, "users", "user_role_id")


def _fold_invites_user_role_id_into_role(db: DatabasePool) -> None:
    """Copy legacy user_invites.user_role_id into user_invites.role when empty."""
    cols = _table_columns(db, "user_invites")
    if "user_role_id" not in cols or "role" not in cols:
        return
    with db.transaction() as conn:
        conn.execute(
            "UPDATE user_invites SET role = user_role_id "
            "WHERE (role IS NULL OR TRIM(role) = '') "
            "AND user_role_id IS NOT NULL AND TRIM(user_role_id) != ''"
        )


def _create_user_role_table(db: DatabasePool) -> None:
    if db.dialect == "postgresql":
        with db.connect() as conn, conn.transaction():
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS user_role (
                  id              BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                  user_role_id    TEXT NOT NULL UNIQUE,
                  user_role_name  TEXT NOT NULL UNIQUE,
                  description     TEXT,
                  permissions     TEXT NOT NULL DEFAULT '[]',
                  policies        TEXT NOT NULL DEFAULT '[]',
                  avatar_icon     TEXT,
                  created_at      BIGINT NOT NULL,
                  updated_at      BIGINT NOT NULL
                )
                """
            )
        return
    with db.connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS user_role (
              id              INTEGER PRIMARY KEY AUTOINCREMENT,
              user_role_id    TEXT NOT NULL UNIQUE,
              user_role_name  TEXT NOT NULL UNIQUE,
              description     TEXT,
              permissions     TEXT NOT NULL DEFAULT '[]',
              policies        TEXT NOT NULL DEFAULT '[]',
              avatar_icon     TEXT,
              created_at      INTEGER NOT NULL,
              updated_at      INTEGER NOT NULL
            );
            """
        )


def _seed_user_roles(db: DatabasePool) -> None:
    """Ensure locked built-in admin and user role templates exist.

    Both ids are immutable product constants matching ``users.role`` values.
    Existing users are never rewritten.
    """
    if not _table_exists(db, "user_role"):
        return
    from octop.infra.users.permissions import BASELINE_PERMISSIONS

    ts = int(time.time())
    with db.connect() as conn:
        admin = conn.execute(
            "SELECT id FROM user_role WHERE user_role_id = ?",
            ("admin",),
        ).fetchone()
    if admin is None:
        with db.transaction() as conn:
            conn.execute(
                "INSERT INTO user_role("
                "user_role_id, user_role_name, permissions, policies, created_at, updated_at"
                ") VALUES ('admin', ?, '[]', '[]', ?, ?)",
                ("管理员", ts, ts),
            )
    with db.connect() as conn:
        user = conn.execute(
            "SELECT id FROM user_role WHERE user_role_id = ?",
            ("user",),
        ).fetchone()
    if user is None:
        payload = json.dumps(sorted(BASELINE_PERMISSIONS), ensure_ascii=False)
        with db.transaction() as conn:
            conn.execute(
                "INSERT INTO user_role("
                "user_role_id, user_role_name, permissions, policies, created_at, updated_at"
                ") VALUES ('user', ?, ?, '[]', ?, ?)",
                ("用户", payload, ts, ts),
            )


def _ensure_thread_message_projection_schema(db: DatabasePool) -> None:
    """Create dashboard history projection tables if missing (schema v10).

    Idempotent repair for installs that bumped ``_schema_version`` to 10 via a
    colliding parallel ``010_*.sql`` without applying the projection DDL.
    """
    if not _table_exists(db, "threads"):
        return
    if _table_exists(db, "thread_messages") and _table_exists(db, "thread_history_projection"):
        return
    if db.dialect == "postgresql":
        with db.connect() as conn, conn.transaction():
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS thread_messages (
                  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                  thread_id TEXT NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
                  seq BIGINT NOT NULL,
                  message_id TEXT,
                  role TEXT NOT NULL,
                  message_json TEXT NOT NULL,
                  created_at BIGINT NOT NULL,
                  UNIQUE(thread_id, seq),
                  UNIQUE(thread_id, message_id)
                )
                """
            )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_thread_messages_thread_seq
                  ON thread_messages(thread_id, seq DESC)
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS thread_history_projection (
                  thread_id TEXT PRIMARY KEY REFERENCES threads(thread_id) ON DELETE CASCADE,
                  status TEXT NOT NULL,
                  updated_at BIGINT NOT NULL,
                  error TEXT
                )
                """
            )
            conn.execute(
                """
                INSERT INTO thread_history_projection(thread_id, status, updated_at, error)
                SELECT thread_id,
                       CASE WHEN last_active > 0 OR title IS NOT NULL
                            THEN 'pending' ELSE 'ready' END,
                       EXTRACT(EPOCH FROM NOW())::BIGINT,
                       NULL
                FROM threads
                ON CONFLICT(thread_id) DO NOTHING
                """
            )
        return
    with db.connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS thread_messages (
              id            INTEGER PRIMARY KEY AUTOINCREMENT,
              thread_id     TEXT NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
              seq           INTEGER NOT NULL,
              message_id    TEXT,
              role          TEXT NOT NULL,
              message_json  TEXT NOT NULL,
              created_at    INTEGER NOT NULL,
              UNIQUE(thread_id, seq),
              UNIQUE(thread_id, message_id)
            );

            CREATE INDEX IF NOT EXISTS idx_thread_messages_thread_seq
              ON thread_messages(thread_id, seq DESC);

            CREATE TABLE IF NOT EXISTS thread_history_projection (
              thread_id    TEXT PRIMARY KEY REFERENCES threads(thread_id) ON DELETE CASCADE,
              status       TEXT NOT NULL,
              updated_at   INTEGER NOT NULL,
              error        TEXT
            );

            INSERT OR IGNORE INTO thread_history_projection(thread_id, status, updated_at, error)
            SELECT thread_id,
                   CASE WHEN last_active > 0 OR title IS NOT NULL THEN 'pending' ELSE 'ready' END,
                   CAST(strftime('%s', 'now') AS INTEGER),
                   NULL
            FROM threads;
            """
        )


def _ensure_trajectory_events_schema(db: DatabasePool) -> None:
    """Create trajectory_events (schema v12) and ensure thread_id ON DELETE CASCADE."""
    if not _table_exists(db, "threads"):
        return
    if db.dialect == "postgresql":
        _ensure_trajectory_events_postgresql(db)
        return
    if not _table_exists(db, "trajectory_events"):
        with db.connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS trajectory_events (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  event_id TEXT NOT NULL UNIQUE,
                  agent_id TEXT NOT NULL,
                  thread_id TEXT NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
                  seq INTEGER NOT NULL,
                  ts REAL NOT NULL,
                  kind TEXT NOT NULL,
                  turn_id TEXT,
                  request_seq INTEGER,
                  is_error INTEGER NOT NULL DEFAULT 0,
                  summary TEXT NOT NULL DEFAULT '',
                  payload_json TEXT NOT NULL DEFAULT '{}',
                  UNIQUE (thread_id, seq)
                );
                CREATE INDEX IF NOT EXISTS idx_trajectory_events_thread_seq
                  ON trajectory_events (thread_id, seq);
                """
            )
        return
    if _sqlite_references_threads(db, "trajectory_events"):
        return
    with db.transaction() as conn:
        conn.execute("ALTER TABLE trajectory_events RENAME TO trajectory_events_legacy")
        conn.execute(
            """
            CREATE TABLE trajectory_events (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              event_id TEXT NOT NULL UNIQUE,
              agent_id TEXT NOT NULL,
              thread_id TEXT NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
              seq INTEGER NOT NULL,
              ts REAL NOT NULL,
              kind TEXT NOT NULL,
              turn_id TEXT,
              request_seq INTEGER,
              is_error INTEGER NOT NULL DEFAULT 0,
              summary TEXT NOT NULL DEFAULT '',
              payload_json TEXT NOT NULL DEFAULT '{}',
              UNIQUE (thread_id, seq)
            )
            """
        )
        conn.execute(
            """
            INSERT INTO trajectory_events(
              event_id, agent_id, thread_id, seq, ts, kind, turn_id,
              request_seq, is_error, summary, payload_json
            )
            SELECT
              event_id, agent_id, thread_id, seq, ts, kind, turn_id,
              request_seq, is_error, summary, payload_json
            FROM trajectory_events_legacy
            WHERE thread_id IN (SELECT thread_id FROM threads)
            """
        )
        conn.execute("DROP TABLE trajectory_events_legacy")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_trajectory_events_thread_seq "
            "ON trajectory_events (thread_id, seq)"
        )


def _ensure_trajectory_events_postgresql(db: DatabasePool) -> None:
    with db.connect() as conn, conn.transaction():
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS trajectory_events (
              id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
              event_id TEXT NOT NULL UNIQUE,
              agent_id TEXT NOT NULL,
              thread_id TEXT NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
              seq BIGINT NOT NULL,
              ts DOUBLE PRECISION NOT NULL,
              kind TEXT NOT NULL,
              turn_id TEXT,
              request_seq BIGINT,
              is_error INTEGER NOT NULL DEFAULT 0,
              summary TEXT NOT NULL DEFAULT '',
              payload_json TEXT NOT NULL DEFAULT '{}',
              UNIQUE (thread_id, seq)
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_trajectory_events_thread_seq "
            "ON trajectory_events(thread_id, seq)"
        )
        conn.execute(
            """
            DO $$
            BEGIN
              IF NOT EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'trajectory_events_thread_id_fkey'
              ) THEN
                ALTER TABLE trajectory_events
                  ADD CONSTRAINT trajectory_events_thread_id_fkey
                  FOREIGN KEY (thread_id)
                  REFERENCES threads(thread_id) ON DELETE CASCADE;
              END IF;
            END $$
            """
        )


def _ensure_connectors_v13_schema(db: DatabasePool) -> None:
    """Ensure connectors supports multiple named instances and sharing."""
    if not _table_exists(db, "connectors"):
        return
    if db.dialect == "postgresql":
        with db.connect() as conn, conn.transaction():
            conn.execute(
                "ALTER TABLE connectors DROP CONSTRAINT IF EXISTS connectors_user_id_kind_key"
            )
            conn.execute(
                "ALTER TABLE connectors ADD COLUMN IF NOT EXISTS shared INTEGER NOT NULL DEFAULT 0"
            )
            conn.execute(
                """
                WITH ranked AS (
                  SELECT id, display_name, instance_id,
                         ROW_NUMBER() OVER (
                           PARTITION BY user_id, display_name ORDER BY id
                         ) AS duplicate_number
                  FROM connectors
                  WHERE kind <> 'custom-mcp'
                )
                UPDATE connectors AS c
                SET display_name = ranked.display_name || ' (' ||
                    right(ranked.instance_id, 6) || ')'
                FROM ranked
                WHERE c.id = ranked.id AND ranked.duplicate_number > 1
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_connectors_shared "
                "ON connectors(shared) WHERE shared = 1"
            )
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_connectors_user_display_name "
                "ON connectors(user_id, display_name) WHERE kind <> 'custom-mcp'"
            )
        return

    if "shared" in _table_columns(db, "connectors"):
        with db.connect() as conn:
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_connectors_shared "
                "ON connectors(shared) WHERE shared = 1"
            )
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_connectors_user_display_name "
                "ON connectors(user_id, display_name) WHERE kind <> 'custom-mcp'"
            )
        return

    with db.connect() as conn:
        conn.execute("PRAGMA foreign_keys = OFF")
        try:
            conn.execute("BEGIN")
            conn.execute("ALTER TABLE connectors RENAME TO connectors_legacy")
            conn.execute(
                """
                CREATE TABLE connectors (
                  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
                  instance_id           TEXT NOT NULL UNIQUE,
                  user_id               INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                  kind                  TEXT NOT NULL,
                  display_name          TEXT NOT NULL,
                  status                TEXT NOT NULL DEFAULT 'active',
                  shared                INTEGER NOT NULL DEFAULT 0,
                  mcp_server_name       TEXT NOT NULL UNIQUE,
                  credential_blob       BLOB,
                  credential_expires_at INTEGER,
                  credential_rotated_at INTEGER,
                  config_json           TEXT,
                  created_at            INTEGER NOT NULL,
                  updated_at            INTEGER NOT NULL
                )
                """
            )
            conn.execute(
                """
                INSERT INTO connectors(
                  id, instance_id, user_id, kind, display_name, status, shared,
                  mcp_server_name, credential_blob, credential_expires_at,
                  credential_rotated_at, config_json, created_at, updated_at
                )
                SELECT
                  id, instance_id, user_id, kind,
                  CASE
                    WHEN kind = 'custom-mcp' THEN display_name
                    WHEN ROW_NUMBER() OVER (
                      PARTITION BY user_id, display_name ORDER BY id
                    ) = 1 THEN display_name
                    ELSE display_name || ' (' || substr(instance_id, -6) || ')'
                  END,
                  status, 0, mcp_server_name, credential_blob, credential_expires_at,
                  credential_rotated_at, config_json, created_at, updated_at
                FROM connectors_legacy
                """
            )
            conn.execute("DROP TABLE connectors_legacy")
            conn.execute("CREATE INDEX idx_connectors_user ON connectors(user_id)")
            conn.execute(
                "CREATE INDEX idx_connectors_shared ON connectors(shared) WHERE shared = 1"
            )
            conn.execute(
                "CREATE UNIQUE INDEX idx_connectors_user_display_name "
                "ON connectors(user_id, display_name) WHERE kind <> 'custom-mcp'"
            )
            conn.execute("COMMIT")
        except Exception:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.execute("PRAGMA foreign_keys = ON")


_USER_POLICY_IDENTITY_COLUMNS = {
    "id",
    "policy_id",
    "user_id",
    "name",
    "enabled",
    "value",
    "created_at",
    "updated_at",
}


def _user_policies_identity_ready(db: DatabasePool) -> bool:
    return _table_exists(db, "user_policies") and _USER_POLICY_IDENTITY_COLUMNS.issubset(
        _table_columns(db, "user_policies")
    )


def _create_user_policies_table(db: DatabasePool) -> None:
    pk = _integer_pk_sql(db)
    id_type = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    with db.connect() as conn:
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS user_policies (
              id {pk},
              policy_id TEXT NOT NULL UNIQUE,
              user_id {id_type} NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              name TEXT NOT NULL,
              enabled INTEGER NOT NULL DEFAULT 1,
              value TEXT NOT NULL DEFAULT '',
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL,
              UNIQUE(user_id, name)
            )
            """
        )


def _insert_user_policy_row(conn: Any, *, user_id: int, name: str, value: str, ts: int) -> None:
    conn.execute(
        """
        INSERT INTO user_policies(
          policy_id, user_id, name, enabled, value, created_at, updated_at
        )
        VALUES (?, ?, ?, 1, ?, ?, ?)
        ON CONFLICT(user_id, name) DO UPDATE SET
          enabled = 1,
          value = excluded.value,
          updated_at = excluded.updated_at
        """,
        (new_ulid(), user_id, name, value, ts, ts),
    )


def _ensure_agent_teams_schema(db: DatabasePool) -> None:
    if not _table_exists(db, "agents"):
        return
    _ensure_column(db, "agents", "kind", "TEXT NOT NULL DEFAULT 'expert'")


def _ensure_user_policy_schema(db: DatabasePool) -> None:
    if not _table_exists(db, "users"):
        return
    if _table_exists(db, "user_policies") and not _user_policies_identity_ready(db):
        _rebuild_user_policies_from_legacy_kv(db)
    if not _table_exists(db, "user_policies"):
        _create_user_policies_table(db)
    _copy_legacy_user_resource_policies(db)
    _copy_legacy_user_policy_columns(db)


def _rebuild_user_policies_from_legacy_kv(db: DatabasePool) -> None:
    cols = _table_columns(db, "user_policies")
    if "key" not in cols:
        with db.connect() as conn:
            conn.execute("DROP TABLE IF EXISTS user_policies")
        _create_user_policies_table(db)
        return
    ts = int(time.time())
    with db.connect() as conn:
        rows = conn.execute("SELECT user_id, key, value FROM user_policies").fetchall()
    legacy = [
        (int(row["user_id"]), str(row["key"]), str(row["value"]))
        for row in rows
        if row["key"] and row["value"] is not None
    ]
    with db.transaction() as conn:
        if db.dialect == "sqlite":
            conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute("ALTER TABLE user_policies RENAME TO user_policies_kv_legacy")
    _create_user_policies_table(db)
    with db.transaction() as conn:
        for user_id, name, value in legacy:
            if not str(value).strip():
                continue
            _insert_user_policy_row(conn, user_id=user_id, name=name, value=value, ts=ts)
        conn.execute("DROP TABLE IF EXISTS user_policies_kv_legacy")
        if db.dialect == "sqlite":
            conn.execute("PRAGMA foreign_keys = ON")


def _copy_legacy_user_policy_columns(db: DatabasePool) -> None:
    user_columns = _table_columns(db, "users")
    ts = int(time.time())
    if "workspace_root_dir" in user_columns:
        with db.connect() as conn:
            rows = conn.execute(
                "SELECT id, workspace_root_dir FROM users "
                "WHERE workspace_root_dir IS NOT NULL AND workspace_root_dir <> ''"
            ).fetchall()
        with db.transaction() as conn:
            for row in rows:
                _insert_user_policy_row(
                    conn,
                    user_id=int(row["id"]),
                    name="workspace_root_dir",
                    value=str(row["workspace_root_dir"]),
                    ts=ts,
                )
        _drop_column(db, "users", "workspace_root_dir")
    if "token_quota" in user_columns:
        with db.connect() as conn:
            rows = conn.execute(
                "SELECT id, token_quota FROM users WHERE token_quota IS NOT NULL"
            ).fetchall()
        with db.transaction() as conn:
            for row in rows:
                _insert_user_policy_row(
                    conn,
                    user_id=int(row["id"]),
                    name="token_quota",
                    value=str(row["token_quota"]),
                    ts=ts,
                )
        _drop_column(db, "users", "token_quota")


def _copy_legacy_user_resource_policies(db: DatabasePool) -> None:
    if not _table_exists(db, "user_resource_policies"):
        return
    cols = _table_columns(db, "user_resource_policies")
    ts = int(time.time())
    if {"user_id", "workspace_root_dir", "token_quota"}.issubset(cols):
        with db.connect() as conn:
            rows = conn.execute(
                "SELECT user_id, workspace_root_dir, token_quota FROM user_resource_policies"
            ).fetchall()
        with db.transaction() as conn:
            for row in rows:
                uid = int(row["user_id"])
                root = row["workspace_root_dir"]
                quota = row["token_quota"]
                if root:
                    _insert_user_policy_row(
                        conn,
                        user_id=uid,
                        name="workspace_root_dir",
                        value=str(root),
                        ts=ts,
                    )
                if quota is not None:
                    _insert_user_policy_row(
                        conn,
                        user_id=uid,
                        name="token_quota",
                        value=str(quota),
                        ts=ts,
                    )
    with db.connect() as conn:
        conn.execute("DROP TABLE IF EXISTS user_resource_policies")


def _sqlite_references_threads(db: DatabasePool, table: str) -> bool:
    with db.connect() as conn:
        rows = conn.execute(f"PRAGMA foreign_key_list({table})").fetchall()
    return any(str(row["table"]) == "threads" for row in rows)


def _ensure_thread_conversation_mode_schema(db: DatabasePool) -> None:
    if not _table_exists(db, "threads"):
        return
    _ensure_column(db, "threads", "conversation_mode", "TEXT")
    _ensure_column(db, "threads", "pending_plan_path", "TEXT")
    _ensure_column(db, "threads", "hitl_policy", "TEXT")


def _ensure_skill_copy_policy_schema(db: DatabasePool) -> None:
    if not _table_exists(db, "skill_packages"):
        return
    _ensure_column(db, "skill_packages", "copy_policy", "TEXT NOT NULL DEFAULT 'snapshot'")


def _ensure_skill_package_download_schema(db: DatabasePool) -> None:
    if not _table_exists(db, "skill_packages"):
        return
    _ensure_column(db, "skill_packages", "allow_download", "INTEGER NOT NULL DEFAULT 1")


def _ensure_skill_package_shared_schema(db: DatabasePool) -> None:
    if not _table_exists(db, "skill_packages"):
        return
    _ensure_column(db, "skill_packages", "shared", "INTEGER NOT NULL DEFAULT 0")


def _ensure_user_group_profile_schema(db: DatabasePool) -> None:
    """Enable flag and preset avatar on user groups. Idempotent."""
    if not _table_exists(db, "user_group"):
        return
    _ensure_column(db, "user_group", "enabled", "INTEGER NOT NULL DEFAULT 1")
    _ensure_column(db, "user_group", "avatar_icon", "TEXT")


def _ensure_cron_runs_schema(db: DatabasePool) -> None:
    """Scheduled-run history (v28). Idempotent when a database skipped the file."""
    if _table_exists(db, "cron_runs"):
        return
    if db.dialect == "postgresql":
        pk = "BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY"
        user_id = "BIGINT NOT NULL"
        stamp = "BIGINT"
    else:
        pk = "INTEGER PRIMARY KEY AUTOINCREMENT"
        user_id = "INTEGER NOT NULL"
        stamp = "INTEGER"
    with db.connect() as conn:
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS cron_runs (
              id {pk},
              run_id TEXT NOT NULL UNIQUE,
              cron_id TEXT NOT NULL,
              agent_id TEXT NOT NULL,
              user_id {user_id},
              thread_id TEXT NOT NULL DEFAULT '',
              session_key TEXT NOT NULL DEFAULT '',
              status TEXT NOT NULL,
              started_at {stamp},
              finished_at {stamp},
              summary TEXT NOT NULL DEFAULT '',
              error TEXT,
              pending_id TEXT,
              created_at {stamp} NOT NULL,
              updated_at {stamp} NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_cron_runs_cron ON cron_runs(cron_id, created_at DESC)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_cron_runs_thread ON cron_runs(thread_id, status)"
        )


def _ensure_hitl_pending_schema(db: DatabasePool) -> None:
    """Pending approval cards (v28). Idempotent when a database skipped the file."""
    if _table_exists(db, "hitl_pending"):
        return
    if db.dialect == "postgresql":
        pk = "BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY"
        user_id = "BIGINT NOT NULL"
        created = "DOUBLE PRECISION NOT NULL"
    else:
        pk = "INTEGER PRIMARY KEY AUTOINCREMENT"
        user_id = "INTEGER NOT NULL"
        created = "REAL NOT NULL"
    with db.connect() as conn:
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS hitl_pending (
              id {pk},
              pending_id TEXT NOT NULL UNIQUE,
              thread_id TEXT NOT NULL,
              agent_id TEXT NOT NULL,
              user_id {user_id},
              session_key TEXT NOT NULL,
              channel_type TEXT NOT NULL,
              action_requests TEXT NOT NULL,
              review_configs TEXT,
              status TEXT NOT NULL,
              ask_question_index INTEGER NOT NULL DEFAULT 0,
              ask_answers TEXT NOT NULL DEFAULT '[]',
              resume_agent_id TEXT,
              resume_thread_id TEXT,
              created_at {created}
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_hitl_pending_session "
            "ON hitl_pending(session_key, status)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_hitl_pending_thread ON hitl_pending(thread_id, status)"
        )


def _ensure_instance_lease_schema(db: DatabasePool) -> None:
    """Cron run leases and channel connection leases (v25). Idempotent."""
    until = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    if _table_exists(db, "cron_jobs"):
        _ensure_column(db, "cron_jobs", "run_lease_owner", "TEXT")
        _ensure_column(db, "cron_jobs", "run_lease_token", "TEXT")
        _ensure_column(db, "cron_jobs", "run_lease_until", until)
    if _table_exists(db, "channels"):
        _ensure_column(db, "channels", "runtime_lease_owner", "TEXT")
        _ensure_column(db, "channels", "runtime_lease_token", "TEXT")
        _ensure_column(db, "channels", "runtime_lease_until", until)
        _ensure_column(
            db,
            "channels",
            "runtime_generation",
            "INTEGER NOT NULL DEFAULT 0",
        )


def _ensure_connector_credential_lease_schema(db: DatabasePool) -> None:
    """Credential-rotation lease on connectors (v28). Idempotent."""
    if not _table_exists(db, "connectors"):
        return
    until = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    _ensure_column(db, "connectors", "cred_lease_owner", "TEXT")
    _ensure_column(db, "connectors", "cred_lease_token", "TEXT")
    _ensure_column(db, "connectors", "cred_lease_until", until)


def _ensure_control_blobs_schema(db: DatabasePool) -> None:
    """Profile avatars and shared file trees (plugins, published experts)."""
    if db.dialect == "postgresql":
        with db.connect() as conn, conn.transaction():
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS profile_avatars (
                  owner_kind TEXT NOT NULL,
                  owner_id TEXT NOT NULL,
                  media_type TEXT NOT NULL,
                  content BYTEA NOT NULL,
                  updated_at BIGINT NOT NULL,
                  PRIMARY KEY (owner_kind, owner_id)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS control_files (
                  namespace TEXT NOT NULL,
                  owner_id TEXT NOT NULL,
                  path TEXT NOT NULL,
                  content BYTEA NOT NULL,
                  PRIMARY KEY (namespace, owner_id, path)
                )
                """
            )
        return
    with db.connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS profile_avatars (
              owner_kind TEXT NOT NULL,
              owner_id TEXT NOT NULL,
              media_type TEXT NOT NULL,
              content BLOB NOT NULL,
              updated_at INTEGER NOT NULL,
              PRIMARY KEY (owner_kind, owner_id)
            );
            CREATE TABLE IF NOT EXISTS control_files (
              namespace TEXT NOT NULL,
              owner_id TEXT NOT NULL,
              path TEXT NOT NULL,
              content BLOB NOT NULL,
              PRIMARY KEY (namespace, owner_id, path)
            );
            """
        )


def _ensure_thread_contributed_schema(db: DatabasePool) -> None:
    """``threads.contributed`` (v25). Idempotent for SQLite, which skips the SQL file."""
    if not _table_exists(db, "threads"):
        return
    _ensure_column(db, "threads", "contributed", "INTEGER NOT NULL DEFAULT 0")


def _ensure_care_generation_schema(db: DatabasePool) -> None:
    if not _table_exists(db, "proactive_care_config"):
        return
    _ensure_column(db, "proactive_care_config", "model_ref", "TEXT")
    _ensure_column(db, "proactive_care_config", "reasoning_effort", "TEXT NOT NULL DEFAULT 'auto'")
    _ensure_column(
        db, "proactive_care_config", "generation_timeout_seconds", "INTEGER NOT NULL DEFAULT 30"
    )


def _ensure_care_push_reply_schema(db: DatabasePool) -> None:
    """Proactive care thread/message/reply tracking on ``care_push_records``. Idempotent."""
    if not _table_exists(db, "care_push_records"):
        return
    ts_type = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    _ensure_column(db, "care_push_records", "thread_id", "TEXT")
    _ensure_column(db, "care_push_records", "message_id", "TEXT")
    _ensure_column(db, "care_push_records", "care_text", "TEXT")
    _ensure_column(db, "care_push_records", "status", "TEXT NOT NULL DEFAULT 'sent'")
    _ensure_column(db, "care_push_records", "replied_at", ts_type)
    _ensure_column(db, "care_push_records", "reply_message_id", "TEXT")
    if db.dialect == "postgresql":
        with db.connect() as conn, conn.transaction():
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_care_push_thread_status "
                "ON care_push_records(thread_id, status, pushed_at)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_care_push_agent_status "
                "ON care_push_records(agent_id, status, pushed_at)"
            )
        return
    with db.transaction() as conn:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_care_push_thread_status "
            "ON care_push_records(thread_id, status, pushed_at)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_care_push_agent_status "
            "ON care_push_records(agent_id, status, pushed_at)"
        )


_LOGIN_AUDIT_ACTIONS_SQL = (
    "'auth.login', 'auth.ldap_login', 'auth.oidc_login', 'auth.passkey_login'"
)


def _ensure_user_last_login_schema(db: DatabasePool) -> None:
    """``users.last_login_at`` (v25). Idempotent; fills blanks from login audit rows."""
    if not _table_exists(db, "users"):
        return
    _ensure_column(db, "users", "last_login_at", "INTEGER")
    if not _table_exists(db, "audit_log"):
        return
    actions = _LOGIN_AUDIT_ACTIONS_SQL
    with db.connect() as conn:
        conn.execute(
            "UPDATE users SET last_login_at = ("
            "SELECT MAX(ts) FROM audit_log "
            "WHERE actor = users.username "
            f"AND action IN ({actions})"
            ") WHERE last_login_at IS NULL AND EXISTS ("
            "SELECT 1 FROM audit_log "
            "WHERE actor = users.username "
            f"AND action IN ({actions})"
            ")"
        )


def _ensure_thread_shares_schema(db: DatabasePool) -> None:
    """Read-only conversation share links (v25). Idempotent."""
    if not _table_exists(db, "threads") or not _table_exists(db, "users"):
        return
    if not _table_exists(db, "agents"):
        return
    if db.dialect == "postgresql":
        with db.connect() as conn, conn.transaction():
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS thread_shares (
                  id          BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                  share_id    TEXT NOT NULL UNIQUE,
                  thread_id   TEXT NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
                  agent_id    TEXT NOT NULL REFERENCES agents(agent_id) ON DELETE CASCADE,
                  created_by  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                  created_at  BIGINT NOT NULL,
                  revoked_at  BIGINT
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_thread_shares_thread ON thread_shares(thread_id)"
            )
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_thread_shares_active_thread "
                "ON thread_shares(thread_id) WHERE revoked_at IS NULL"
            )
        return
    with db.connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS thread_shares (
              id          INTEGER PRIMARY KEY AUTOINCREMENT,
              share_id    TEXT NOT NULL UNIQUE,
              thread_id   TEXT NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
              agent_id    TEXT NOT NULL REFERENCES agents(agent_id) ON DELETE CASCADE,
              created_by  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              created_at  INTEGER NOT NULL,
              revoked_at  INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_thread_shares_thread ON thread_shares(thread_id);
            CREATE UNIQUE INDEX IF NOT EXISTS idx_thread_shares_active_thread
              ON thread_shares(thread_id) WHERE revoked_at IS NULL;
            """
        )


def _ensure_invite_expert_template_schema(db: DatabasePool) -> None:
    """Ensure user_invites has default-expert template columns (v29)."""
    if not _table_exists(db, "user_invites"):
        return
    _ensure_column(db, "user_invites", "create_default_expert", "INTEGER NOT NULL DEFAULT 1")
    _ensure_column(db, "user_invites", "expert_template_id", "TEXT")


def _ensure_tailscale_runtime_schema(db: DatabasePool) -> None:
    """Singleton Tailscale owner lease row (v31). Idempotent."""
    until = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    singleton = "SMALLINT" if db.dialect == "postgresql" else "INTEGER"
    with db.transaction() as conn:
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS tailscale_runtime (
              singleton   {singleton} PRIMARY KEY CHECK (singleton = 1),
              lease_owner TEXT,
              lease_token TEXT,
              lease_until {until}
            )
            """
        )
        if db.dialect == "postgresql":
            conn.execute(
                "INSERT INTO tailscale_runtime (singleton) VALUES (1) "
                "ON CONFLICT (singleton) DO NOTHING"
            )
        else:
            conn.execute("INSERT OR IGNORE INTO tailscale_runtime (singleton) VALUES (1)")


def _ensure_invite_redemptions_schema(db: DatabasePool) -> None:
    """Repair v26, backfill the cumulative count, and remove legacy fields."""
    columns = _table_columns(db, "user_invites")
    if not columns:
        return
    legacy_columns = ("used_at", "used_by_user_id", "revoked_at")
    if (
        {"enabled", "max_uses", "use_count"} <= columns
        and columns.isdisjoint(legacy_columns)
        and _table_exists(db, "user_invite_redemptions")
    ):
        return
    identity = (
        "BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY"
        if db.dialect == "postgresql"
        else "INTEGER PRIMARY KEY AUTOINCREMENT"
    )
    number = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    with db.transaction() as conn:
        if db.dialect == "postgresql":
            conn.execute("LOCK TABLE user_invites IN ACCESS EXCLUSIVE MODE")
        # Check again under the write lock so concurrent upgrades backfill only once.
        columns = {
            column[0] for column in conn.execute("SELECT * FROM user_invites LIMIT 0").description
        }
        legacy_states = [
            f"{column} IS NOT NULL" for column in ("used_at", "revoked_at") if column in columns
        ]
        missing_enabled = "enabled" not in columns
        legacy_single_use = missing_enabled and bool(legacy_states)
        if missing_enabled:
            conn.execute("ALTER TABLE user_invites ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1")
        if legacy_single_use:
            conn.execute("UPDATE user_invites SET enabled = 0 WHERE " + " OR ".join(legacy_states))
        if "max_uses" not in columns:
            conn.execute(
                "ALTER TABLE user_invites ADD COLUMN max_uses INTEGER CHECK (max_uses > 0)"
            )
            if legacy_single_use:
                conn.execute("UPDATE user_invites SET max_uses = 1")
        missing_count = "use_count" not in columns
        if missing_count:
            conn.execute(
                f"ALTER TABLE user_invites ADD COLUMN use_count {number} NOT NULL DEFAULT 0 "
                "CHECK (use_count >= 0)"
            )
        conn.execute(
            f"CREATE TABLE IF NOT EXISTS user_invite_redemptions (id {identity}, "
            f"invite_id {number} NOT NULL REFERENCES user_invites(id) ON DELETE CASCADE, "
            f"user_id {number} NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, "
            f"redeemed_at {number} NOT NULL)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_invite_redemptions_invite "
            "ON user_invite_redemptions(invite_id, redeemed_at, id)"
        )
        if {"used_at", "used_by_user_id"} <= columns:
            conn.execute(
                "INSERT INTO user_invite_redemptions(invite_id, user_id, redeemed_at) "
                "SELECT id, used_by_user_id, used_at FROM user_invites "
                "WHERE used_by_user_id IS NOT NULL AND used_at IS NOT NULL "
                "ON CONFLICT(user_id) DO NOTHING"
            )
        if missing_count:
            if legacy_single_use and "used_at" in columns:
                conn.execute("UPDATE user_invites SET use_count = 1 WHERE used_at IS NOT NULL")
            else:
                count_sql = (
                    "UPDATE user_invites SET use_count = ("
                    "SELECT COUNT(*) FROM user_invite_redemptions r WHERE r.invite_id = user_invites.id"
                    ")"
                )
                if "used_at" in columns:
                    deleted_user = "used_at IS NOT NULL"
                    if "used_by_user_id" in columns:
                        deleted_user += " AND used_by_user_id IS NULL"
                    count_sql += f" + CASE WHEN {deleted_user} THEN 1 ELSE 0 END"
                conn.execute(count_sql)
            conn.execute("UPDATE user_invites SET enabled = 0 WHERE use_count >= max_uses")
        for column in legacy_columns:
            if column in columns:
                conn.execute(f"ALTER TABLE user_invites DROP COLUMN {column}")


def _ensure_user_mfa_schema(db: DatabasePool) -> None:
    """MFA tables + users.mfa_* / password_version columns (v25). Idempotent."""
    if not _table_exists(db, "users"):
        return
    _ensure_column(db, "users", "mfa_version", "INTEGER NOT NULL DEFAULT 0")
    _ensure_column(db, "users", "mfa_failed_count", "INTEGER NOT NULL DEFAULT 0")
    _ensure_column(db, "users", "mfa_locked_until", "INTEGER NOT NULL DEFAULT 0")
    _ensure_column(db, "users", "password_version", "INTEGER NOT NULL DEFAULT 0")
    if db.dialect == "postgresql":
        with db.connect() as conn, conn.transaction():
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS user_totp (
                  id                  BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                  user_id             BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
                  secret_enc          BYTEA NOT NULL,
                  verified_at         BIGINT,
                  pending_expires_at  BIGINT,
                  last_used_step      BIGINT,
                  created_at          BIGINT NOT NULL,
                  updated_at          BIGINT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS user_webauthn_credentials (
                  id                  BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                  credential_id       TEXT NOT NULL UNIQUE,
                  user_id             BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                  public_key          BYTEA NOT NULL,
                  user_handle         TEXT NOT NULL,
                  rp_id               TEXT NOT NULL,
                  aaguid              TEXT,
                  sign_count          BIGINT NOT NULL DEFAULT 0,
                  backup_eligible     INTEGER NOT NULL DEFAULT 0,
                  backup_state        INTEGER NOT NULL DEFAULT 0,
                  name                TEXT,
                  transports_json     TEXT NOT NULL DEFAULT '[]',
                  created_at          BIGINT NOT NULL,
                  last_used_at        BIGINT
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_user_webauthn_user_id "
                "ON user_webauthn_credentials(user_id)"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS user_recovery_codes (
                  id                  BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                  user_id             BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                  code_hash           TEXT NOT NULL,
                  used_at             BIGINT,
                  created_at          BIGINT NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_user_recovery_codes_user_id "
                "ON user_recovery_codes(user_id)"
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS auth_challenges (
                  id                  BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                  challenge           TEXT UNIQUE,
                  jti                 TEXT UNIQUE,
                  kind                TEXT NOT NULL,
                  user_id             BIGINT REFERENCES users(id) ON DELETE CASCADE,
                  attempts            INTEGER NOT NULL DEFAULT 0,
                  expires_at          BIGINT NOT NULL,
                  consumed_at         BIGINT,
                  created_at          BIGINT NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_auth_challenges_expires_at "
                "ON auth_challenges(expires_at)"
            )
        return
    with db.connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS user_totp (
              id                  INTEGER PRIMARY KEY AUTOINCREMENT,
              user_id             INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
              secret_enc          BLOB NOT NULL,
              verified_at         INTEGER,
              pending_expires_at  INTEGER,
              last_used_step      INTEGER,
              created_at          INTEGER NOT NULL,
              updated_at          INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS user_webauthn_credentials (
              id                  INTEGER PRIMARY KEY AUTOINCREMENT,
              credential_id       TEXT NOT NULL UNIQUE,
              user_id             INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              public_key          BLOB NOT NULL,
              user_handle         TEXT NOT NULL,
              rp_id               TEXT NOT NULL,
              aaguid              TEXT,
              sign_count          INTEGER NOT NULL DEFAULT 0,
              backup_eligible     INTEGER NOT NULL DEFAULT 0,
              backup_state        INTEGER NOT NULL DEFAULT 0,
              name                TEXT,
              transports_json     TEXT NOT NULL DEFAULT '[]',
              created_at          INTEGER NOT NULL,
              last_used_at        INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_user_webauthn_user_id
              ON user_webauthn_credentials(user_id);
            CREATE TABLE IF NOT EXISTS user_recovery_codes (
              id                  INTEGER PRIMARY KEY AUTOINCREMENT,
              user_id             INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              code_hash           TEXT NOT NULL,
              used_at             INTEGER,
              created_at          INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_user_recovery_codes_user_id
              ON user_recovery_codes(user_id);
            CREATE TABLE IF NOT EXISTS auth_challenges (
              id                  INTEGER PRIMARY KEY AUTOINCREMENT,
              challenge           TEXT UNIQUE,
              jti                 TEXT UNIQUE,
              kind                TEXT NOT NULL,
              user_id             INTEGER REFERENCES users(id) ON DELETE CASCADE,
              attempts            INTEGER NOT NULL DEFAULT 0,
              expires_at          INTEGER NOT NULL,
              consumed_at         INTEGER,
              created_at          INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_auth_challenges_expires_at
              ON auth_challenges(expires_at);
            """
        )


def _ensure_knowledge_base_icon_url_schema(db: DatabasePool) -> None:
    """Optional portrait URL on knowledge bases. Idempotent."""
    if not _table_exists(db, "knowledge_bases"):
        return
    _ensure_column(db, "knowledge_bases", "icon_url", "TEXT NOT NULL DEFAULT ''")


def _ensure_turn_result_schema(db: DatabasePool) -> None:
    if _table_exists(db, "threads"):
        _ensure_column(db, "threads", "last_turn_id", "TEXT")
        _ensure_column(db, "threads", "last_turn_json", "TEXT")
    if _table_exists(db, "usage_log"):
        _ensure_column(db, "usage_log", "turn_id", "TEXT")
        _ensure_column(db, "usage_log", "outcome_json", "TEXT")
        with db.connect() as conn:
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_usage_chat_turn ON usage_log(thread_id, turn_id) WHERE turn_id IS NOT NULL"
            )


def _ensure_knowledge_document_order_index(db: DatabasePool) -> None:
    with db.connect() as conn:
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_knowledge_documents_kb_dir_path "
            "ON knowledge_documents(kb_id, is_dir DESC, path)"
        )


def _ensure_global_thread_search_schema(db: DatabasePool) -> None:
    """Projection generation, search activation/lease/outbox tables (v33). Idempotent."""
    if _table_exists(db, "thread_history_projection"):
        _ensure_column(db, "thread_history_projection", "generation", "INTEGER NOT NULL DEFAULT 1")
        _ensure_column(
            db, "thread_history_projection", "write_version", "INTEGER NOT NULL DEFAULT 0"
        )
    until = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    user_id = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    seq = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    identity = (
        "BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY"
        if db.dialect == "postgresql"
        else "INTEGER PRIMARY KEY AUTOINCREMENT"
    )
    with db.transaction() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS search_index_meta (
              key   TEXT PRIMARY KEY,
              value TEXT NOT NULL
            )
            """
        )
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS search_worker_lease (
              lease_name  TEXT PRIMARY KEY,
              owner       TEXT,
              token       TEXT,
              lease_until {until}
            )
            """
        )
        if db.dialect == "postgresql":
            conn.execute(
                "INSERT INTO search_worker_lease(lease_name) VALUES ('search_index_worker') "
                "ON CONFLICT (lease_name) DO NOTHING"
            )
        else:
            conn.execute(
                "INSERT OR IGNORE INTO search_worker_lease(lease_name) VALUES ('search_index_worker')"
            )
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS search_user_activation (
              user_id      {user_id} PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
              activated_at {until} NOT NULL
            )
            """
        )
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS search_thread_state (
              thread_id          TEXT PRIMARY KEY REFERENCES threads(thread_id) ON DELETE CASCADE,
              build_epoch        INTEGER NOT NULL DEFAULT 0,
              indexed_generation INTEGER NOT NULL DEFAULT 0,
              indexed_max_seq    {seq} NOT NULL DEFAULT 0,
              title_synced_at    {until} NOT NULL DEFAULT 0,
              status             TEXT NOT NULL DEFAULT 'pending',
              error              TEXT,
              updated_at         {until} NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_search_thread_state_status "
            "ON search_thread_state(status, build_epoch)"
        )
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS search_index_outbox (
              id          {identity},
              op          TEXT NOT NULL,
              thread_id   TEXT,
              agent_id    TEXT,
              user_id     {user_id},
              generation  INTEGER NOT NULL DEFAULT 0,
              seq_start   {seq} NOT NULL DEFAULT 0,
              seq_end     {seq} NOT NULL DEFAULT 0,
              created_at  {until} NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_search_outbox_thread "
            "ON search_index_outbox(thread_id) WHERE thread_id IS NOT NULL"
        )
        if db.dialect == "postgresql":
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS thread_search_docs (
                  doc_id       BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                  thread_id    TEXT NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
                  agent_id     TEXT NOT NULL,
                  user_id      BIGINT NOT NULL,
                  contributed  SMALLINT NOT NULL DEFAULT 0,
                  kind         TEXT NOT NULL,
                  source_key   TEXT NOT NULL,
                  chunk_no     INTEGER NOT NULL DEFAULT 0,
                  shard_count  INTEGER NOT NULL DEFAULT 1,
                  msg_seq      BIGINT,
                  generation   INTEGER NOT NULL DEFAULT 1,
                  last_active  BIGINT NOT NULL,
                  search_tsv   TSVECTOR NOT NULL,
                  UNIQUE(thread_id, kind, source_key, chunk_no)
                )
                """
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_thread_search_docs_tsv "
                "ON thread_search_docs USING GIN (search_tsv)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_thread_search_docs_scope "
                "ON thread_search_docs (agent_id, last_active DESC, doc_id DESC)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_thread_search_docs_thread "
                "ON thread_search_docs (thread_id)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_thread_search_docs_sharded "
                "ON thread_search_docs (thread_id, kind, source_key) WHERE shard_count > 1"
            )


def _ensure_knowledge_base_config_json_schema(db: DatabasePool) -> None:
    """Per-knowledge-base layered indexing and retrieval settings. Idempotent."""
    if not _table_exists(db, "knowledge_bases"):
        return
    _ensure_column(db, "knowledge_bases", "config_json", "TEXT NOT NULL DEFAULT '{}'")


def _ensure_knowledge_document_source_url_schema(db: DatabasePool) -> None:
    """Web page a knowledge document was fetched from (v30). Idempotent."""
    if not _table_exists(db, "knowledge_documents"):
        return
    _ensure_column(db, "knowledge_documents", "source_url", "TEXT NOT NULL DEFAULT ''")


def _ensure_sandbox_bindings_schema(db: DatabasePool) -> None:
    """Persist sandbox IDs and bind/create leases (v36). Idempotent."""
    until = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    ts = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    with db.transaction() as conn:
        conn.execute(
            f"""
            CREATE TABLE IF NOT EXISTS sandbox_bindings (
              bind_key    TEXT PRIMARY KEY,
              sandbox_id  TEXT NOT NULL DEFAULT '',
              lease_owner TEXT,
              lease_token TEXT,
              lease_until {until},
              created_at  {ts} NOT NULL,
              updated_at  {ts} NOT NULL
            )
            """
        )


def _ensure_knowledge_parent_path_schema(db: DatabasePool, *, upgrade: bool = False) -> None:
    """Backfill once on upgrade or after a legacy table rebuild, never on normal startup."""
    has_column = "parent_path" in _table_columns(db, "knowledge_documents")
    if has_column and not upgrade:
        with db.connect() as conn:
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_knowledge_documents_kb_parent_order "
                "ON knowledge_documents(kb_id, parent_path, is_dir DESC, path)"
            )
        return

    _apply_knowledge_column_migration(db, "034_knowledge_parent_path", has_column, upgrade)


def _ensure_knowledge_blobs_schema(db: DatabasePool, *, upgrade: bool = False) -> None:
    """Repair a skipped v37 column and the PostgreSQL-only binary store."""
    has_column = "blob_key" in _table_columns(db, "knowledge_documents")
    if has_column and not upgrade and db.dialect == "sqlite":
        return
    _apply_knowledge_column_migration(db, "037_knowledge_blobs", has_column, upgrade)


def _ensure_knowledge_jobs_schema(db: DatabasePool, *, upgrade: bool = False) -> None:
    """Repair skipped v38 DDL even when the recorded version is already current."""
    has_column = "generation" in _table_columns(db, "knowledge_documents")
    _apply_knowledge_column_migration(db, "038_knowledge_jobs", has_column, upgrade)


def _apply_knowledge_column_migration(
    db: DatabasePool, name: str, has_column: bool, upgrade: bool
) -> None:
    suffix = ".pg.sql" if db.dialect == "postgresql" else ".sql"
    sql = (_MIGRATIONS_DIR / f"{name}{suffix}").read_text(encoding="utf-8")
    # Keep ALTER and backfill atomic. SQLite lacks ADD COLUMN IF NOT EXISTS,
    # and repairing a skipped migration must not rewind a newer watermark.
    with db.transaction() as conn:
        for stmt in _split_pg_sql(sql):
            if has_column and stmt.startswith("ALTER TABLE"):
                continue
            if not upgrade and stmt.startswith("UPDATE _schema_version"):
                continue
            conn.execute(stmt)


def _ensure_bridge_icon_url_schema(db: DatabasePool) -> None:
    """Optional portrait URL on bridge connections. Idempotent."""
    if not _table_exists(db, "bridge_connections"):
        return
    _ensure_column(db, "bridge_connections", "icon_url", "TEXT NOT NULL DEFAULT ''")


def _ensure_bridge_shared_schema(db: DatabasePool) -> None:
    """Owner can share a bridge link with everyone or selected groups. Idempotent."""
    if not _table_exists(db, "bridge_connections"):
        return
    _ensure_column(db, "bridge_connections", "shared", "INTEGER NOT NULL DEFAULT 0")


def _ensure_bridge_connections_schema(db: DatabasePool) -> None:
    """Fold notes + unique display_name + auto_reconnect into unreleased v19."""
    if not _table_exists(db, "bridge_connections"):
        return
    _ensure_column(db, "bridge_connections", "notes", "TEXT")
    _ensure_column(db, "bridge_connections", "icon_name", "TEXT")
    _ensure_column(db, "bridge_connections", "auto_reconnect", "INTEGER NOT NULL DEFAULT 1")
    _ensure_column(db, "bridge_connections", "peer_client_host", "TEXT")
    # Make every (owner, display_name) unique before creating the index.
    # Empty names are filled from peer username / URL; colliding names get a suffix.
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT id, owner_user_id, peer_base_url, peer_username, display_name "
            "FROM bridge_connections ORDER BY id ASC"
        ).fetchall()
    used: dict[int, set[str]] = {}
    updates: list[tuple[str, int]] = []
    for row in rows:
        owner = int(row["owner_user_id"])
        used.setdefault(owner, set())
        current = str(row["display_name"] or "").strip()
        base = (
            current
            or str(row["peer_username"] or "").strip()
            or str(row["peer_base_url"] or "").strip()
            or f"bridge-{row['id']}"
        )
        candidate = base
        n = 2
        while candidate in used[owner]:
            candidate = f"{base} ({n})"
            n += 1
        used[owner].add(candidate)
        if candidate != str(row["display_name"] or ""):
            updates.append((candidate, int(row["id"])))
    if updates:
        with db.transaction() as conn:
            for name, row_id in updates:
                conn.execute(
                    "UPDATE bridge_connections SET display_name = ? WHERE id = ?",
                    (name, row_id),
                )
    with db.connect() as conn:
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_bridge_connections_owner_display "
            "ON bridge_connections(owner_user_id, display_name)"
        )


def _repair_connector_text_credentials(db: DatabasePool) -> None:
    """Cast TEXT ``connectors.credential_blob`` values back to BLOB.

    Idempotent. PostgreSQL ``BYTEA`` cannot store the historical TEXT row, and
    databases already at the current schema version must still be repaired, so
    this stays out of the numbered migrations.
    """
    if db.dialect != "sqlite" or not _table_exists(db, "connectors"):
        return
    with db.transaction() as conn:
        conn.execute(
            "UPDATE connectors "
            "SET credential_blob = CAST(credential_blob AS BLOB) "
            "WHERE typeof(credential_blob) = 'text'"
        )


def _repair_legacy_schema(db: DatabasePool) -> None:
    """Idempotent compatibility repairs for local databases from old builds."""
    if _table_exists(db, "users"):
        _ensure_column(db, "users", "locale", "TEXT NOT NULL DEFAULT 'zh'")
        _ensure_column(db, "users", "login_failed_count", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(db, "users", "login_locked_until", "INTEGER NOT NULL DEFAULT 0")
        _ensure_column(db, "users", "preferences_json", "TEXT NOT NULL DEFAULT '{}'")
        _ensure_column(db, "users", "email", "TEXT")
        _ensure_column(db, "users", "sso_provider_id", "INTEGER")
        _ensure_column(db, "users", "sso_subject", "TEXT")
        # Pre-squash DBs may already report version ≥6; reconcile can clamp to 6
        # without applying 006_user_permissions.sql — ensure the column here.
        _ensure_column(db, "users", "permissions", "TEXT NOT NULL DEFAULT '[]'")
    _ensure_cron_jobs_schema(db)
    if _table_exists(db, "threads"):
        _ensure_column(db, "threads", "model_ref", "TEXT")
        _ensure_column(db, "threads", "reasoning_mode", "TEXT")
        _ensure_column(db, "threads", "reasoning_effort", "TEXT")
        _ensure_column(db, "threads", "artifacts", "TEXT NOT NULL DEFAULT '[]'")
        _ensure_column(db, "threads", "contributed", "INTEGER NOT NULL DEFAULT 0")
        _ensure_thread_conversation_mode_schema(db)
    if _table_exists(db, "agents"):
        _ensure_column(db, "agents", "is_shared", "INTEGER NOT NULL DEFAULT 0")
        _ensure_agent_profile_columns(db)
        _backfill_agent_profile_from_config(db)
    _ensure_skill_packages_schema(db)
    _ensure_published_experts_schema(db)
    _ensure_usage_cache_schema(db)
    # Cover pre-squash develop DBs that already recorded version ≥5 but only
    # applied a subset of the former 005–009 files (or the old thin 005).
    # Require ``users`` first — SSO rebuild and knowledge FKs need it, and a
    # brand-new DB has not applied 001 yet when repair runs.
    if _table_exists(db, "users"):
        _ensure_sso_oidc_schema(db)
        _ensure_knowledge_bases_schema(db)
        # SSO rebuild recreates ``users``; ensure permissions after that path.
        _ensure_column(db, "users", "permissions", "TEXT NOT NULL DEFAULT '[]'")


def _max_discovered_version(dialect: str) -> int:
    versions = [version for version, _ in _discover(dialect)]
    return max(versions) if versions else 0


def _reconcile_pre_squash_schema_version(db: DatabasePool) -> None:
    """Clamp develop DBs that applied split 005–009 down to the consolidated max.

    Before squash, local/develop installs could sit at schema versions 6–9.
    After those files are merged into a single 005, leaving version > max would
    permanently skip future migrations (e.g. a new 006).
    """
    current = _current_version(db)
    max_version = _max_discovered_version(db.dialect)
    if max_version <= 0 or current <= max_version:
        return
    if db.dialect == "postgresql":
        # v7 SQL rebuilds tables with RENAME; re-applying it would copy integer
        # ``id`` into public ``*_id`` columns. Use idempotent helpers instead.
        if max_version >= 7:
            _ensure_agent_profile_columns(db)
            _backfill_agent_profile_from_config(db)
            if _table_exists(db, "threads"):
                _ensure_column(db, "threads", "artifacts", "TEXT NOT NULL DEFAULT '[]'")
            _ensure_knowledge_bases_schema(db)
            _ensure_skill_packages_schema(db)
            _ensure_published_experts_schema(db)
            if max_version >= 8:
                _ensure_usage_cache_schema(db)
            if max_version >= 9:
                _ensure_user_invites_schema(db)
            if max_version >= 10:
                _ensure_thread_message_projection_schema(db)
            if max_version >= 11:
                _ensure_cron_jobs_schema(db)
            if max_version >= 12:
                _ensure_trajectory_events_schema(db)
            if max_version >= 13:
                _ensure_connectors_v13_schema(db)
            if max_version >= 14:
                _ensure_user_policy_schema(db)
            if max_version >= 15:
                _ensure_sso_provider_kind_schema(db)
            if max_version >= 16:
                _ensure_agent_teams_schema(db)
            if max_version >= 17:
                _ensure_thread_conversation_mode_schema(db)
            if max_version >= 18:
                _ensure_user_role_schema(db)
            if max_version >= 25:
                _ensure_user_mfa_schema(db)
                _ensure_instance_lease_schema(db)
            if max_version >= 26:
                _ensure_invite_redemptions_schema(db)
            if max_version >= 29:
                _ensure_invite_expert_template_schema(db)
            if max_version >= 31:
                _ensure_tailscale_runtime_schema(db)
            if max_version >= 32:
                _ensure_turn_result_schema(db)
            if max_version >= 33:
                _ensure_global_thread_search_schema(db)
            if max_version >= 35:
                _ensure_project_workspaces_schema(db)
            if max_version >= 36:
                _ensure_sandbox_bindings_schema(db)
            if max_version >= 37:
                _ensure_knowledge_blobs_schema(db)
            if max_version >= 38:
                _ensure_knowledge_jobs_schema(db)
            with db.connect() as conn:
                conn.execute("UPDATE _schema_version SET version = %s", (max_version,))
            return
        path = next(path for version, path in _discover("postgresql") if version == max_version)
        sql = path.read_text(encoding="utf-8")
        with db.connect() as conn, conn.transaction():
            _apply_postgresql_migration(conn, sql)
            conn.execute("UPDATE _schema_version SET version = %s", (max_version,))
        return
    # SQLite: ensure helpers already ran via _repair_legacy_schema; also apply
    # the max migration's ensure path so clamping to a new max (e.g. 6) does not
    # skip ADD COLUMN for DBs that previously sat at version 7–9.
    if max_version >= 6 and _table_exists(db, "users"):
        _ensure_column(db, "users", "permissions", "TEXT NOT NULL DEFAULT '[]'")
    if max_version >= 7:
        _ensure_agent_profile_columns(db)
        _backfill_agent_profile_from_config(db)
        if _table_exists(db, "threads"):
            _ensure_column(db, "threads", "artifacts", "TEXT NOT NULL DEFAULT '[]'")
        _ensure_knowledge_bases_schema(db)
        _ensure_skill_packages_schema(db)
        _ensure_published_experts_schema(db)
    if max_version >= 8:
        _ensure_usage_cache_schema(db)
    if max_version >= 9:
        _ensure_user_invites_schema(db)
    if max_version >= 10:
        _ensure_thread_message_projection_schema(db)
    if max_version >= 11:
        _ensure_cron_jobs_schema(db)
    if max_version >= 12:
        _ensure_trajectory_events_schema(db)
    if max_version >= 13:
        _ensure_connectors_v13_schema(db)
    if max_version >= 14:
        _ensure_user_policy_schema(db)
    if max_version >= 15:
        _ensure_sso_provider_kind_schema(db)
    if max_version >= 16:
        _ensure_agent_teams_schema(db)
    if max_version >= 17:
        _ensure_thread_conversation_mode_schema(db)
    if max_version >= 18:
        _ensure_user_role_schema(db)
    if max_version >= 21:
        _ensure_skill_package_download_schema(db)
    if max_version >= 22:
        _ensure_skill_package_shared_schema(db)
    if max_version >= 25:
        _ensure_user_mfa_schema(db)
        _ensure_instance_lease_schema(db)
    if max_version >= 26:
        _ensure_invite_redemptions_schema(db)
    _ensure_invite_expert_template_schema(db)
    if max_version >= 31:
        _ensure_tailscale_runtime_schema(db)
    if max_version >= 32:
        _ensure_turn_result_schema(db)
    if max_version >= 33:
        _ensure_global_thread_search_schema(db)
    if max_version >= 35:
        _ensure_project_workspaces_schema(db)
    if max_version >= 36:
        _ensure_sandbox_bindings_schema(db)
    if max_version >= 37:
        _ensure_knowledge_blobs_schema(db)
    if max_version >= 38:
        _ensure_knowledge_jobs_schema(db)
    with db.connect() as conn:
        conn.execute("UPDATE _schema_version SET version = ?", (max_version,))


def _apply_postgresql_migration(conn: Any, sql: str) -> None:
    for stmt in _split_pg_sql(sql):
        conn.execute(stmt)


def _apply_sqlite_migration(db: DatabasePool, version: int, path: Path) -> None:
    """Apply one SQLite migration.

    Version 2 uses ``_ensure_column`` / table helpers so re-running after a
    partial upgrade does not fail.

    Version 3 bumps schema then rewrites legacy hard-cut thread titles in Python.
    Version 4 adds composer columns idempotently after legacy schema repair.
    Version 5 adds shared experts, published templates, OIDC SSO, and knowledge
    bases idempotently after legacy schema repair.
    Version 6 adds ``users.permissions`` idempotently (also covered by
    ``_repair_legacy_schema`` for DBs whose version was clamped past 006).
    Version 7 matches ``007_resource_identity_and_profile.sql``: profile
    columns, thread artifacts, integer PK + public string ids, document
    folders, drop ``knowledge_base_members``. SQLite uses these helpers
    (idempotent); PostgreSQL runs the ``.pg.sql`` file then the same helpers
    as a no-op safety net. ``config_json`` profile keys are backfilled in
    Python either way.
    Version 8 adds cache-aware usage buckets and model call counts.
    Version 9 adds one-time ``user_invites`` codes.
    Version 10 adds the dashboard thread-message projection when the legacy
    database actually contains conversation tables.
    Version 11 adds cron job display names.
    Version 12 adds the append-only chat trajectory event ledger.
    Version 13 adds multi-instance and shared connectors.
    Version 14 adds per-user named policy rows.
    Version 15 adds pluggable SSO provider ``kind`` / ``extra`` and
    multi-identity ``user_sso_identities``.
    Version 16 adds ``agents.kind`` so team hosts can be listed.
    Version 17 adds sticky ``conversation_mode`` and ``pending_plan_path`` on threads.
    Version 18 adds ``user_role`` templates and non-FK role id/name snapshots.
    """
    if version == 2:
        if _table_exists(db, "cron_jobs"):
            _ensure_column(
                db,
                "cron_jobs",
                "mcp_servers",
                "TEXT NOT NULL DEFAULT '[]'",
            )
        _ensure_skill_packages_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 3:
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        if _table_exists(db, "threads"):
            from octop.infra.db.repos.threads import repair_all_legacy_thread_titles

            repair_all_legacy_thread_titles(db)
        return
    if version == 4:
        if _table_exists(db, "threads"):
            _ensure_column(db, "threads", "model_ref", "TEXT")
            _ensure_column(db, "threads", "reasoning_mode", "TEXT")
            _ensure_column(db, "threads", "reasoning_effort", "TEXT")
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 5:
        if _table_exists(db, "agents"):
            _ensure_column(db, "agents", "is_shared", "INTEGER NOT NULL DEFAULT 0")
            with db.connect() as conn:
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_agents_shared "
                    "ON agents(is_shared) WHERE is_shared = 1"
                )
        _ensure_published_experts_schema(db)
        _ensure_sso_oidc_schema(db)
        _ensure_knowledge_bases_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 6:
        if _table_exists(db, "users"):
            _ensure_column(db, "users", "permissions", "TEXT NOT NULL DEFAULT '[]'")
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 7:
        _ensure_agent_profile_columns(db)
        _backfill_agent_profile_from_config(db)
        if _table_exists(db, "threads"):
            _ensure_column(db, "threads", "artifacts", "TEXT NOT NULL DEFAULT '[]'")
        _rebuild_knowledge_identity_schema(db)
        _drop_knowledge_base_members(db)
        _ensure_skill_packages_schema(db)
        _ensure_published_experts_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 8:
        _ensure_usage_cache_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 9:
        _ensure_user_invites_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 10 and not _table_exists(db, "threads"):
        # Some very old/partial installs only contain ``users``. They still
        # need the version watermark to advance, but there is no history to
        # project and the migration's INSERT ... SELECT threads cannot run.
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 11:
        _ensure_cron_jobs_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 12:
        _ensure_trajectory_events_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 13 and not _table_exists(db, "connectors"):
        # Very old/partial installs may contain only ``users``. There are no
        # connector rows to rebuild, so only advance the migration watermark.
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 14:
        _ensure_agent_profile_columns(db)
        _ensure_user_policy_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 15:
        _ensure_sso_provider_kind_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 16:
        _ensure_agent_teams_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 17:
        _ensure_thread_conversation_mode_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 20:
        _ensure_skill_copy_policy_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 21:
        _ensure_skill_package_download_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 22:
        _ensure_skill_package_shared_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 24:
        _ensure_user_group_profile_schema(db)
        _ensure_knowledge_base_icon_url_schema(db)
        _ensure_bridge_icon_url_schema(db)
        _ensure_bridge_shared_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 25:
        _ensure_user_mfa_schema(db)
        _ensure_instance_lease_schema(db)
        _ensure_thread_contributed_schema(db)
        _ensure_thread_shares_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 29:
        _ensure_invite_expert_template_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 30:
        _ensure_knowledge_document_source_url_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 31:
        _ensure_tailscale_runtime_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    if version == 32:
        _ensure_turn_result_schema(db)
        with db.connect() as conn:
            conn.execute("UPDATE _schema_version SET version = ?", (version,))
        return
    sql = path.read_text(encoding="utf-8")
    with db.connect() as conn:
        conn.executescript(sql)


_NAV_PAGE_PERMISSIONS = ("experts", "tasks", "token_usage")
_NAV_PAGE_PERMISSIONS_FLAG = "granted_nav_page_permissions"
_PERSONALIZATION_TAB_PERMISSIONS = (
    "skills",
    "subagents",
    "tools",
    "agent_plugins",
    "mbti",
    "memory",
)
_PERSONALIZATION_TAB_PERMISSIONS_FLAG = "granted_personalization_tab_permissions"
_BRIDGE_PERMISSIONS = ("bridge",)
_BRIDGE_PERMISSIONS_FLAG = "granted_bridge_permission"


def _parse_perm_list(raw: Any) -> list[str] | None:
    if isinstance(raw, list):
        return [str(item) for item in raw]
    if raw is None:
        return []
    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return []
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError:
            return None
        if isinstance(parsed, list):
            return [str(item) for item in parsed]
    return None


def _grant_permission_keys_once(
    db: DatabasePool,
    keys: tuple[str, ...],
    flag: str,
) -> None:
    """Grant ``keys`` once to accounts that already had those pages open.

    Later removals stick: the settings flag stops this from running again.
    Admins are skipped; an empty permission list means "all" for that role.
    """
    if not _table_exists(db, "settings"):
        return
    with db.connect() as conn:
        existing = conn.execute(
            "SELECT value FROM settings WHERE key = ?",
            (flag,),
        ).fetchone()
    if existing is not None:
        return

    def grant(table: str, id_col: str, skip_where: str) -> None:
        if not _table_exists(db, table):
            return
        with db.connect() as conn:
            rows = conn.execute(
                f"SELECT {id_col}, permissions FROM {table} WHERE {skip_where}"
            ).fetchall()
        updates: list[tuple[str, object]] = []
        for row in rows:
            current = _parse_perm_list(row[1])
            if current is None:
                continue
            merged = list(current)
            changed = False
            for key in keys:
                if key not in merged:
                    merged.append(key)
                    changed = True
            if changed:
                updates.append((json.dumps(merged, ensure_ascii=False), row[0]))
        if not updates:
            return
        with db.transaction() as conn:
            for payload, pk in updates:
                conn.execute(
                    f"UPDATE {table} SET permissions = ? WHERE {id_col} = ?",
                    (payload, pk),
                )

    grant("users", "id", "role <> 'admin'")
    grant("user_role", "id", "user_role_id <> 'admin'")
    with db.transaction() as conn:
        if db.dialect == "postgresql":
            conn.execute(
                "INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING",
                (flag, "1"),
            )
        else:
            conn.execute(
                "INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)",
                (flag, "1"),
            )


def _grant_default_nav_permissions(db: DatabasePool) -> None:
    """Grant experts/tasks/token usage once to accounts that already had them open."""
    _grant_permission_keys_once(db, _NAV_PAGE_PERMISSIONS, _NAV_PAGE_PERMISSIONS_FLAG)


def _grant_personalization_tab_permissions(db: DatabasePool) -> None:
    """Grant personalization tab keys once; those pages used to be open to everyone."""
    _grant_permission_keys_once(
        db,
        _PERSONALIZATION_TAB_PERMISSIONS,
        _PERSONALIZATION_TAB_PERMISSIONS_FLAG,
    )


def _grant_bridge_permission(db: DatabasePool) -> None:
    """Grant cloud-collab once; /bridge used to be ungated for every signed-in user."""
    _grant_permission_keys_once(db, _BRIDGE_PERMISSIONS, _BRIDGE_PERMISSIONS_FLAG)


_PAGE_TAB_EXPANSIONS_FLAG = "expanded_page_tab_permissions_v1"


def _expand_page_tab_permissions(db: DatabasePool) -> None:
    """Copy collapsed page tabs onto grants that already had the parent key.

    Runs once. Removing a tab afterwards stays removed.
    """
    if not _table_exists(db, "settings"):
        return
    with db.connect() as conn:
        existing = conn.execute(
            "SELECT value FROM settings WHERE key = ?",
            (_PAGE_TAB_EXPANSIONS_FLAG,),
        ).fetchone()
    if existing is not None:
        return

    from octop.infra.users.permissions import PAGE_TAB_EXPANSIONS

    def expand(table: str, id_col: str, skip_where: str) -> None:
        if not _table_exists(db, table):
            return
        with db.connect() as conn:
            rows = conn.execute(
                f"SELECT {id_col}, permissions FROM {table} WHERE {skip_where}"
            ).fetchall()
        updates: list[tuple[str, object]] = []
        for row in rows:
            current = _parse_perm_list(row[1])
            if current is None:
                continue
            merged = list(current)
            changed = False
            for parent, children, retire in PAGE_TAB_EXPANSIONS:
                if parent not in merged:
                    continue
                for child in children:
                    if child not in merged:
                        merged.append(child)
                        changed = True
                if retire:
                    merged = [key for key in merged if key != parent]
                    changed = True
            if changed:
                updates.append((json.dumps(merged, ensure_ascii=False), row[0]))
        if not updates:
            return
        with db.transaction() as conn:
            for payload, pk in updates:
                conn.execute(
                    f"UPDATE {table} SET permissions = ? WHERE {id_col} = ?",
                    (payload, pk),
                )

    expand("users", "id", "role <> 'admin'")
    expand("user_role", "id", "user_role_id <> 'admin'")
    with db.transaction() as conn:
        if db.dialect == "postgresql":
            conn.execute(
                "INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING",
                (_PAGE_TAB_EXPANSIONS_FLAG, "1"),
            )
        else:
            conn.execute(
                "INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)",
                (_PAGE_TAB_EXPANSIONS_FLAG, "1"),
            )


def _drop_table_agent_fk_sqlite(db: DatabasePool, table_name: str) -> None:
    """Idempotently drop any FK referencing ``agents`` on a SQLite table."""
    if not _table_exists(db, table_name):
        return
    with db.connect() as conn:
        fk_rows = conn.execute(f"PRAGMA foreign_key_list({table_name})").fetchall()
        has_agent_fk = any(
            str(r["table"] if isinstance(r, Mapping) else r[2]).lower() == "agents" for r in fk_rows
        )
        if not has_agent_fk:
            return
        master = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
            (table_name,),
        ).fetchone()
        if master is None or not master[0]:
            return
        raw_create_sql = str(master[0])
        new_create_sql = re.sub(
            r"\s+REFERENCES\s+agents\s*\(\s*agent_id\s*\)(?:\s+ON\s+(?:DELETE|UPDATE)\s+(?:CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))*",
            "",
            raw_create_sql,
            flags=re.IGNORECASE,
        )
        if new_create_sql == raw_create_sql:
            return
        idx_rows = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL",
            (table_name,),
        ).fetchall()
        index_sqls = [str(r[0]) for r in idx_rows if r[0]]
        col_rows = conn.execute(f"PRAGMA table_info({table_name})").fetchall()
        cols = [str(r["name"] if isinstance(r, Mapping) else r[1]) for r in col_rows]
        col_list = ", ".join(f'"{c}"' for c in cols)
        legacy_name = f"{table_name}_legacy_v34"
        conn.execute("PRAGMA foreign_keys = OFF")
        conn.execute("PRAGMA legacy_alter_table = ON")
        try:
            with db.transaction() as tx:
                tx.execute(f"DROP TABLE IF EXISTS {legacy_name}")
                tx.execute(f"ALTER TABLE {table_name} RENAME TO {legacy_name}")
                tx.execute(new_create_sql)
                tx.execute(
                    f"INSERT INTO {table_name} ({col_list}) SELECT {col_list} FROM {legacy_name}"
                )
                tx.execute(f"DROP TABLE {legacy_name}")
                for idx_sql in index_sqls:
                    tx.execute(idx_sql)
        finally:
            conn.execute("PRAGMA legacy_alter_table = OFF")
            conn.execute("PRAGMA foreign_keys = ON")


def _drop_agent_fk_pg(db: DatabasePool, table_name: str) -> None:
    """Idempotently drop any FK referencing ``agents`` on a PostgreSQL table."""
    if not _table_exists(db, table_name):
        return
    with db.connect() as conn, conn.transaction():
        rows = conn.execute(
            "SELECT conname FROM pg_constraint "
            "WHERE conrelid = %s::regclass AND contype = 'f' "
            "AND confrelid = 'agents'::regclass",
            (table_name,),
        ).fetchall()
        for row in rows:
            name = row["conname"] if isinstance(row, Mapping) else row[0]
            conn.execute(f'ALTER TABLE {table_name} DROP CONSTRAINT IF EXISTS "{name}"')


def _ensure_project_workspaces_schema(db: DatabasePool) -> None:
    """Project workspaces table, thread decoupling columns, and FK drop (v35). Idempotent."""
    stamp = "BIGINT" if db.dialect == "postgresql" else "INTEGER"
    if not _table_exists(db, "workspaces"):
        with db.transaction() as conn:
            conn.execute(
                f"""
                CREATE TABLE IF NOT EXISTS workspaces (
                  workspace_id         TEXT PRIMARY KEY,
                  user_id              {stamp} NOT NULL,
                  path                 TEXT NOT NULL,
                  title                TEXT NOT NULL,
                  description          TEXT NOT NULL DEFAULT '',
                  default_agent_id     TEXT,
                  storage_kind         TEXT NOT NULL DEFAULT 'host_dir',
                  storage_backend_name TEXT,
                  location             TEXT NOT NULL DEFAULT '',
                  config_json          TEXT NOT NULL DEFAULT '{{}}',
                  visibility           TEXT NOT NULL DEFAULT 'private',
                  pinned               INTEGER NOT NULL DEFAULT 0,
                  position             INTEGER NOT NULL DEFAULT 0,
                  deleted_at           {stamp},
                  created_at           {stamp} NOT NULL,
                  updated_at           {stamp} NOT NULL
                )
                """
            )
            conn.execute(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_workspaces_user_active_path "
                "ON workspaces(user_id, path) WHERE deleted_at IS NULL"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_workspaces_user_order "
                "ON workspaces(user_id, deleted_at, pinned DESC, position ASC, updated_at DESC)"
            )
    else:
        _ensure_column(db, "workspaces", "storage_kind", "TEXT NOT NULL DEFAULT 'host_dir'")
        _ensure_column(db, "workspaces", "storage_backend_name", "TEXT")
        _ensure_column(db, "workspaces", "location", "TEXT NOT NULL DEFAULT ''")
        _ensure_column(db, "workspaces", "config_json", "TEXT NOT NULL DEFAULT '{}'")
        _ensure_column(db, "workspaces", "visibility", "TEXT NOT NULL DEFAULT 'private'")
        with db.transaction() as conn:
            conn.execute("UPDATE workspaces SET location = path WHERE location = '' AND path <> ''")
    if _table_exists(db, "threads"):
        _ensure_column(db, "threads", "workspace_id", "TEXT")
        _ensure_column(db, "threads", "cwd", "TEXT")
        _ensure_column(db, "threads", "expert_id", "TEXT")
        _ensure_column(db, "threads", "workspace_snapshot_json", "TEXT")
        _ensure_column(db, "threads", "turn_lease_owner", "TEXT")
        _ensure_column(db, "threads", "turn_lease_token", "TEXT")
        _ensure_column(db, "threads", "turn_lease_until", stamp)
        if db.dialect == "postgresql":
            _drop_agent_fk_pg(db, "threads")
        else:
            _drop_table_agent_fk_sqlite(db, "threads")
        with db.transaction() as conn:
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_threads_user_workspace "
                "ON threads(user_id, workspace_id, last_active DESC)"
            )
    if _table_exists(db, "sessions"):
        if db.dialect == "postgresql":
            _drop_agent_fk_pg(db, "sessions")
        else:
            _drop_table_agent_fk_sqlite(db, "sessions")


def run_migrations(db: DatabasePool) -> None:
    if db.dialect == "sqlite":
        _repair_legacy_schema(db)
    for version, path in _discover(db.dialect):
        if version <= _current_version(db):
            continue
        # v18 touches optional ``user_invites``; use the idempotent helper for both
        # dialects so restores from pre-invite physical schemas do not fail.
        if version == 18:
            _ensure_user_role_schema(db)
            with db.connect() as conn:
                if db.dialect == "postgresql":
                    conn.execute("UPDATE _schema_version SET version = %s", (version,))
                else:
                    conn.execute("UPDATE _schema_version SET version = ?", (version,))
            continue
        # Older restored databases may lack the optional invite table even when
        # their schema watermark is current. Repair it before applying v26.
        if version == 26:
            _ensure_user_invites_schema(db)
            _ensure_invite_redemptions_schema(db)
            with db.connect() as conn:
                conn.execute("UPDATE _schema_version SET version = ?", (version,))
            continue
        if version == 27:
            _ensure_usage_cache_schema(db)
            _ensure_usage_log_preserve_history_schema(db)
            with db.connect() as conn:
                conn.execute("UPDATE _schema_version SET version = ?", (version,))
            continue
        # Replaying from an older watermark re-runs this file. SQLite ALTER
        # COLUMN is not idempotent, so use the same helper as the final repair.
        if version == 28:
            _ensure_care_generation_schema(db)
            _ensure_connector_credential_lease_schema(db)
            _ensure_cron_runs_schema(db)
            _ensure_hitl_pending_schema(db)
            with db.connect() as conn:
                conn.execute("UPDATE _schema_version SET version = ?", (version,))
            continue
        if version == 31:
            _ensure_tailscale_runtime_schema(db)
            with db.connect() as conn:
                conn.execute("UPDATE _schema_version SET version = ?", (version,))
            continue
        if version in (33, 34, 35, 36, 37):
            # Restored databases can have a recent watermark but pre-folder tables.
            _rebuild_knowledge_identity_schema(db)
        if version == 33:
            _ensure_knowledge_document_order_index(db)
            _ensure_global_thread_search_schema(db)
            with db.connect() as conn:
                conn.execute("UPDATE _schema_version SET version = ?", (version,))
            continue
        if version == 34:
            _ensure_knowledge_parent_path_schema(db, upgrade=True)
            continue
        if version == 35:
            _ensure_project_workspaces_schema(db)
            with db.connect() as conn:
                conn.execute("UPDATE _schema_version SET version = ?", (version,))
            continue
        if version == 36:
            _ensure_sandbox_bindings_schema(db)
            with db.connect() as conn:
                conn.execute("UPDATE _schema_version SET version = ?", (version,))
            continue
        if version == 37:
            _ensure_knowledge_blobs_schema(db, upgrade=True)
            continue
        if version == 38:
            _ensure_knowledge_jobs_schema(db, upgrade=True)
            continue
        if db.dialect == "postgresql":
            sql = path.read_text(encoding="utf-8")
            with db.connect() as conn, conn.transaction():
                _apply_postgresql_migration(conn, sql)
            if version == 3:
                from octop.infra.db.repos.threads import repair_all_legacy_thread_titles

                repair_all_legacy_thread_titles(db)
            if version == 7:
                _backfill_agent_profile_from_config(db)
                _rebuild_knowledge_identity_schema(db)
                _drop_knowledge_base_members(db)
                _collapse_legacy_agent_welcome_columns(db)
                _ensure_skill_packages_schema(db)
                _ensure_published_experts_schema(db)
            if version == 10:
                _ensure_knowledge_bases_schema(db)
        else:
            _apply_sqlite_migration(db, version, path)
    _reconcile_pre_squash_schema_version(db)
    _ensure_knowledge_bases_schema(db)
    # Also repair databases which skipped v33 or rebuilt the document table.
    _ensure_knowledge_document_order_index(db)
    _ensure_skill_packages_schema(db)
    _ensure_published_experts_schema(db)
    _ensure_usage_cache_schema(db)
    _ensure_user_invites_schema(db)
    _ensure_thread_message_projection_schema(db)
    _ensure_cron_jobs_schema(db)
    _ensure_trajectory_events_schema(db)
    _ensure_connectors_v13_schema(db)
    _ensure_user_policy_schema(db)
    _ensure_agent_teams_schema(db)
    _ensure_thread_conversation_mode_schema(db)
    _ensure_agent_profile_columns(db)
    _ensure_sso_provider_kind_schema(db)
    _ensure_user_role_schema(db)
    _ensure_bridge_connections_schema(db)
    _ensure_skill_copy_policy_schema(db)
    _ensure_skill_package_download_schema(db)
    _ensure_skill_package_shared_schema(db)
    _ensure_user_group_profile_schema(db)
    _ensure_knowledge_base_icon_url_schema(db)
    _ensure_knowledge_base_config_json_schema(db)
    _ensure_knowledge_document_source_url_schema(db)
    _ensure_knowledge_parent_path_schema(db)
    _ensure_knowledge_blobs_schema(db)
    _ensure_knowledge_jobs_schema(db)
    _ensure_turn_result_schema(db)
    _ensure_global_thread_search_schema(db)
    _ensure_bridge_icon_url_schema(db)
    _ensure_bridge_shared_schema(db)
    # Always repair: version may already be 25 while MFA tables, lease
    # columns, share links, or last_login_at were never created.
    _ensure_user_mfa_schema(db)
    _ensure_thread_shares_schema(db)
    _ensure_user_last_login_schema(db)
    _ensure_instance_lease_schema(db)
    _ensure_connector_credential_lease_schema(db)
    _ensure_cron_runs_schema(db)
    _ensure_hitl_pending_schema(db)
    _ensure_control_blobs_schema(db)
    _ensure_thread_contributed_schema(db)
    _ensure_care_push_reply_schema(db)
    _ensure_care_generation_schema(db)
    _ensure_invite_redemptions_schema(db)
    _ensure_invite_expert_template_schema(db)
    _ensure_tailscale_runtime_schema(db)
    _ensure_sandbox_bindings_schema(db)
    _ensure_usage_log_preserve_history_schema(db)
    _ensure_project_workspaces_schema(db)
    _grant_default_nav_permissions(db)
    _grant_personalization_tab_permissions(db)
    _grant_bridge_permission(db)
    _expand_page_tab_permissions(db)
    _repair_connector_text_credentials(db)
    if db.dialect == "postgresql":
        from octop.infra.db.file_store import ensure_postgres_content_tables_ready

        ensure_postgres_content_tables_ready(db)
