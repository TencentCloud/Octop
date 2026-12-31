"""Offline transfer of a current Octop SQLite control plane to a fresh PostgreSQL DB."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterator
from contextlib import closing, contextmanager
from graphlib import TopologicalSorter
from pathlib import Path
from typing import Any

import psycopg
from psycopg import sql
from psycopg.pq import TransactionStatus
from psycopg.rows import tuple_row

from octop.infra.db.migrate import _max_discovered_version, run_migrations
from octop.infra.db.pool import _compat_row_factory, _PgConnectionProxy


class MigrationError(Exception):
    """Safe CLI message key. Driver diagnostics can include credentials and row contents."""

    def __init__(self, key: str, *, table: str = "", reason: str = "") -> None:
        super().__init__(key)
        self.key = key
        self.table = table
        self.reason = reason


class _MigrationPool:
    """Run normal schema initialization inside the same transaction as the import."""

    dialect = "postgresql"

    def __init__(self, conn: psycopg.Connection[Any]) -> None:
        self.conn = conn

    @contextmanager
    def connect(self) -> Iterator[_PgConnectionProxy]:
        with self.conn.transaction() as savepoint:
            yield _PgConnectionProxy(self.conn)
            # The initial version probe handles an absent _schema_version internally.
            # Roll back that failed probe without aborting the enclosing transfer.
            if self.conn.info.transaction_status == TransactionStatus.INERROR:
                savepoint.force_rollback = True

    read_connect = connect
    transaction = connect

    def close(self) -> None:
        pass  # The caller owns the connection.


def _check_source(source: sqlite3.Connection) -> None:
    if source.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
        raise MigrationError("integrity")
    if source.execute("SELECT version FROM _schema_version").fetchall() != [
        (_max_discovered_version("sqlite"),)
    ]:
        raise MigrationError("schema")
    # These rows refer to separate local files and indexes. Never import just their catalog.
    if (
        source.execute("SELECT 1 FROM knowledge_bases LIMIT 1").fetchone()
        or source.execute("SELECT 1 FROM skill_packages LIMIT 1").fetchone()
    ):
        raise MigrationError("content")


def _initialize_target(conn: psycopg.Connection[Any]) -> None:
    conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
    if conn.execute(
        """
        SELECT 1 WHERE current_schema() IS DISTINCT FROM 'public'
           OR EXISTS (SELECT FROM pg_namespace WHERE nspname !~ '^pg_'
                      AND nspname NOT IN ('information_schema', 'public'))
           OR EXISTS (SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace)
        """
    ).fetchone():
        raise MigrationError("target")
    run_migrations(_MigrationPool(conn))
    # Clear seeds for tables we copy. Keep the fresh search worker lease.
    conn.execute("DELETE FROM settings")
    conn.execute("DELETE FROM user_role")
    conn.execute("DELETE FROM tailscale_runtime")


def _keep_memory_backend(raw: str | None) -> str:
    """Changing the control plane must not switch existing agents to empty PG memory."""
    raw = raw or "{}"
    config = json.loads(raw)
    if not isinstance(config, dict):
        raise ValueError("invalid agent config")
    if config.get("memory") is None:
        config["memory"] = {}
    memory = config["memory"]
    if not isinstance(memory, dict):
        raise ValueError("invalid memory config")
    if memory.get("backend") is not None:
        return raw
    memory["backend"] = {"type": "sqlite"}
    return json.dumps(config, ensure_ascii=False)


def _copy_table(
    source: sqlite3.Connection,
    conn: psycopg.Connection[Any],
    table: str,
    high_water: int,
) -> int:
    name = sql.Identifier(table)
    rows = source.execute(f"SELECT * FROM {name.as_string(conn)}")
    columns = [column[0] for column in rows.description]
    with conn.cursor(row_factory=tuple_row) as cur:
        schema = cur.execute(
            "SELECT column_name, data_type, is_identity FROM information_schema.columns "
            "WHERE table_schema = 'public' AND table_name = %s",
            (table,),
        ).fetchall()
        if {c for c, _, _ in schema} != set(columns):
            raise MigrationError("schema")
        # The SQLite search sidecar stays behind. Preserve search_user_activation
        # so the worker rebuilds the empty PostgreSQL index from current history.
        if table in {
            "search_index_meta",
            "search_index_outbox",
            "search_thread_state",
            "search_worker_lease",
        }:
            return 0
        binary = {columns.index(c) for c, kind, _ in schema if kind == "bytea"}
        config = columns.index("config_json") if table == "agents" else None
        count = 0
        # Text COPY accepts JSON for users.permissions and streams large history tables.
        query = sql.SQL("COPY {} ({}) FROM STDIN").format(
            name, sql.SQL(", ").join(map(sql.Identifier, columns))
        )
        with cur.copy(query) as copy:
            for row in rows:
                values = list(row)
                if config is not None:
                    values[config] = _keep_memory_backend(values[config])
                for index, value in enumerate(values):
                    # SQLite can store legacy credentials as TEXT in a BLOB column.
                    # Never let COPY render an unexpected BLOB as a hex string in TEXT.
                    if index in binary and isinstance(value, str):
                        values[index] = value.encode("utf-8")
                    elif isinstance(value, bytes) and index not in binary:
                        raise ValueError("unexpected binary value")
                copy.write_row(values)
                count += 1
        check = cur.execute(sql.SQL("SELECT COUNT(*) FROM {}").format(name)).fetchone()
        if check != (count,):
            raise MigrationError("count", table=table)
        # Preserve AUTOINCREMENT even when the highest SQLite id was deleted.
        for column, _, identity in schema:
            if identity == "YES":
                cur.execute(
                    sql.SQL(
                        "SELECT setval(pg_get_serial_sequence(%s, %s), "
                        "GREATEST(MAX({}), %s, 0) + 1, false) FROM {}"
                    ).format(sql.Identifier(column), name),
                    (table, column, high_water),
                )
        return count


def _transfer(source: sqlite3.Connection, conn: psycopg.Connection[Any]) -> dict[str, int]:
    tables = {
        row[0]
        for row in source.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*'"
        )
    }
    target_tables = {
        row[0]
        for row in conn.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")
    }
    # PostgreSQL keeps search docs and v36 knowledge bytes in PG-only tables.
    if (
        target_tables - tables != {"thread_search_docs", "knowledge_blobs"}
        or tables - target_tables
    ):
        raise MigrationError("schema")
    version = conn.execute("SELECT version FROM _schema_version").fetchone()
    # v37 jobs are portable. Search docs and v36 knowledge bytes stay PG-only.
    if (
        "knowledge_jobs" not in tables
        or not version
        or version[0] != _max_discovered_version("sqlite")
    ):
        raise MigrationError("schema")
    order: TopologicalSorter[str] = TopologicalSorter()
    for table in sorted(tables - {"_schema_version"}):
        order.add(table)
    for fk in conn.execute(
        "SELECT conrelid::regclass::text, confrelid::regclass::text FROM pg_constraint "
        "WHERE contype = 'f' AND connamespace = 'public'::regnamespace"
    ):
        if fk[0] in tables:
            order.add(fk[0], fk[1])
    sequences = dict(source.execute("SELECT name, seq FROM sqlite_sequence"))
    counts: dict[str, int] = {}
    for table in order.static_order():
        try:
            counts[table] = _copy_table(source, conn, table, sequences.get(table, 0))
        except (sqlite3.Error, psycopg.Error, ValueError, OverflowError) as exc:
            raise MigrationError("copy", table=table, reason=type(exc).__name__) from exc
    return counts


def migrate_sqlite_to_postgres(
    source_file: Path, conninfo: str, *, dry_run: bool
) -> dict[str, int]:
    """Copy all supported tables or roll back everything, including the PG schema."""
    uri = source_file.resolve().as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as source:
        source.execute("BEGIN")
        _check_source(source)
        with (
            psycopg.connect(conninfo, row_factory=_compat_row_factory) as conn,
            conn.transaction(force_rollback=dry_run),
        ):
            _initialize_target(conn)
            return _transfer(source, conn)
