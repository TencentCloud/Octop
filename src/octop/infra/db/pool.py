"""Database pools: SQLite (default) and PostgreSQL."""

from __future__ import annotations

import os
import re
import sqlite3
import threading
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager, suppress
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

SQLITE_BUSY_TIMEOUT_MS = 30_000
_SQLITE_MAX_READERS = 4


def qmark_to_pyformat(sql: str) -> str:
    """Rewrite ``?`` placeholders to psycopg ``%s`` (no string-literal awareness)."""
    return sql.replace("?", "%s")


@runtime_checkable
class DatabasePool(Protocol):
    dialect: str

    @contextmanager
    def connect(self) -> Iterator[Any]: ...

    @contextmanager
    def read_connect(self) -> Iterator[Any]: ...

    @contextmanager
    def transaction(self) -> Iterator[Any]: ...

    def close(self) -> None: ...


@runtime_checkable
class ReadinessProbe(Protocol):
    """Bounded readiness checks are a capability of the live server pools."""

    def check_ready(self) -> bool: ...


class SqlitePool:
    """One serialized writer and a bounded set of independent WAL readers."""

    dialect: str = "sqlite"

    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        file_backed = str(self.path) != ":memory:"
        first_create = file_backed and not self.path.exists()
        conn = sqlite3.connect(
            str(self.path),
            check_same_thread=False,
            isolation_level=None,
        )
        conn.row_factory = sqlite3.Row
        conn.execute(f"PRAGMA busy_timeout = {SQLITE_BUSY_TIMEOUT_MS}")
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")
        # WAL + NORMAL avoids a sync per commit. An OS crash can lose recent commits.
        conn.execute("PRAGMA synchronous = NORMAL")
        self._conn: sqlite3.Connection | None = conn
        self._lock = threading.RLock()
        if first_create and os.name == "posix":
            os.chmod(self.path, 0o600)
        self._read_uri = (
            f"{self.path.resolve().as_uri()}?mode=ro"
            if file_backed and self.path.exists()
            else None
        )
        self._read_condition = threading.Condition()
        self._readers: list[sqlite3.Connection] = []
        self._idle_readers: list[sqlite3.Connection] = []

    def _live_connection(self) -> sqlite3.Connection:
        conn = self._conn
        if conn is None:
            raise sqlite3.ProgrammingError("sqlite pool is closed")
        return conn

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            yield self._live_connection()

    @contextmanager
    def read_connect(self) -> Iterator[sqlite3.Connection]:
        """Lease a read-only connection, sharing the writer for in-memory databases."""
        if self._read_uri is None:
            with self.connect() as conn:
                yield conn
            return

        with self._read_condition:
            self._read_condition.wait_for(
                lambda: (
                    self._conn is None
                    or bool(self._idle_readers)
                    or len(self._readers) < _SQLITE_MAX_READERS
                )
            )
            self._live_connection()
            if self._idle_readers:
                conn = self._idle_readers.pop()
            else:
                conn = sqlite3.connect(
                    self._read_uri, uri=True, check_same_thread=False, isolation_level=None
                )
                try:
                    conn.row_factory = sqlite3.Row
                    conn.execute("PRAGMA query_only = ON")
                    conn.execute(f"PRAGMA busy_timeout = {SQLITE_BUSY_TIMEOUT_MS}")
                except sqlite3.Error:
                    conn.close()
                    raise
                self._readers.append(conn)
        try:
            yield conn
        finally:
            with self._read_condition:
                self._idle_readers.append(conn)
                self._read_condition.notify_all()

    @contextmanager
    def transaction(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            # BEGIN IMMEDIATE, not a deferred BEGIN. A transaction that reads first and writes
            # later only takes the write lock at that first write, so another connection — a
            # second worker process (``octop run --workers N``), or a CLI run against a running
            # server — can commit in between. SQLite then rejects our write with
            # SQLITE_BUSY_SNAPSHOT ("database is locked") *immediately*; the 5s busy timeout
            # cannot wait that out. Taking the write lock up front makes the competing writer
            # wait instead of aborting us.
            conn = self._live_connection()
            conn.execute("BEGIN IMMEDIATE")
            try:
                yield conn
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise

    def check_ready(self) -> bool:
        if not self._lock.acquire(timeout=1.0):
            return False
        try:
            return bool(self._live_connection().execute("SELECT 1").fetchone()[0] == 1)
        finally:
            self._lock.release()

    def close(self) -> None:
        # Wait for an in-flight query. Closing the shared connection underneath
        # another thread is an access violation on Windows.
        with self._lock, self._read_condition:
            conn = self._conn
            self._conn = None
            self._read_condition.notify_all()
        if conn is None:
            return
        # Drain readers without holding the writer lock, then checkpoint the WAL.
        with self._read_condition:
            self._read_condition.wait_for(lambda: len(self._idle_readers) == len(self._readers))
            for reader in self._readers:
                reader.close()
            self._idle_readers.clear()
            self._readers.clear()
        if not conn.in_transaction:
            with suppress(sqlite3.Error):
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        conn.close()


class _CompatRow(Mapping[str, Any]):
    """Row that supports both ``row["col"]`` and ``row[0]`` like sqlite3.Row."""

    __slots__ = ("_columns", "_values", "_map")

    def __init__(self, columns: Sequence[str], values: Sequence[Any]) -> None:
        self._columns = tuple(columns)
        self._values = tuple(values)
        self._map = dict(zip(self._columns, self._values, strict=True))

    def __getitem__(self, key: str | int) -> Any:
        if isinstance(key, int):
            return self._values[key]
        return self._map[key]

    def __iter__(self) -> Iterator[str]:
        return iter(self._columns)

    def __len__(self) -> int:
        return len(self._columns)

    def keys(self) -> Any:
        return self._map.keys()


def _compat_row_factory(cursor: Any) -> Any:
    fields = [d.name for d in cursor.description] if cursor.description else []

    def make(values: Sequence[Any]) -> _CompatRow:
        return _CompatRow(fields, values)

    return make


class _PgConnectionProxy:
    """Expose sqlite-like ``execute`` / ``executemany`` / ``executescript`` on a psycopg connection."""

    def __init__(self, conn: Any) -> None:
        self._conn = conn

    def execute(self, sql: str, params: Any = None) -> Any:
        return self._conn.execute(qmark_to_pyformat(sql), params)

    def executemany(self, sql: str, seq_of_params: Any) -> None:
        # psycopg put executemany on the cursor, not the connection; without
        # this shim the attribute lookup falls through ``__getattr__`` and
        # raises AttributeError on SQLite-shaped batch inserts (e.g.
        # care_push records on a PostgreSQL control plane).
        with self._conn.cursor() as cur:
            cur.executemany(qmark_to_pyformat(sql), seq_of_params)

    def executescript(self, sql: str) -> None:
        # Used only if something still calls it; prefer migrate splitter.
        for stmt in _split_sql_statements(sql):
            self._conn.execute(stmt)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._conn, name)


_SQL_STMT_RE = re.compile(r";\s*\n")


def _split_sql_statements(sql: str) -> list[str]:
    parts = [p.strip() for p in _SQL_STMT_RE.split(sql)]
    out: list[str] = []
    for part in parts:
        if not part:
            continue
        lines = part.splitlines()
        while lines and (not lines[0].strip() or lines[0].lstrip().startswith("--")):
            lines.pop(0)
        cleaned = "\n".join(lines).strip()
        if cleaned:
            out.append(cleaned)
    return out


class PostgresPool:
    dialect: str = "postgresql"

    def __init__(self, conninfo: str, *, min_size: int = 1, max_size: int = 8) -> None:
        from psycopg_pool import ConnectionPool

        self._pool = ConnectionPool(
            conninfo=conninfo,
            min_size=min_size,
            max_size=max_size,
            kwargs={"row_factory": _compat_row_factory},
            open=True,
        )

    @contextmanager
    def connect(self) -> Iterator[_PgConnectionProxy]:
        with self._pool.connection() as conn:
            yield _PgConnectionProxy(conn)

    @contextmanager
    def read_connect(self) -> Iterator[_PgConnectionProxy]:
        with self.connect() as conn:
            yield conn

    @contextmanager
    def transaction(self) -> Iterator[_PgConnectionProxy]:
        with self._pool.connection() as conn, conn.transaction():
            yield _PgConnectionProxy(conn)

    def check_ready(self) -> bool:
        # Use the application pool, including its capacity limit. SET LOCAL
        # expires when the connection context ends the transaction.
        with self._pool.connection(timeout=1.0) as conn:
            conn.execute("SET LOCAL statement_timeout = '1s'")
            row = conn.execute("SELECT 1").fetchone()
            return row is not None and row[0] == 1

    def close(self) -> None:
        self._pool.close()
