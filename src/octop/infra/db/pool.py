"""Database pools: SQLite (default) and PostgreSQL."""

from __future__ import annotations

import math
import os
import re
import sqlite3
import threading
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager, suppress
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

SQLITE_BUSY_TIMEOUT_MS = 30_000


def qmark_to_pyformat(sql: str) -> str:
    """Rewrite ``?`` placeholders to psycopg ``%s`` (no string-literal awareness)."""
    return sql.replace("?", "%s")


@runtime_checkable
class DatabasePool(Protocol):
    dialect: str

    @contextmanager
    def connect(self) -> Iterator[Any]: ...

    @contextmanager
    def transaction(self) -> Iterator[Any]: ...

    def close(self) -> None: ...


class SqlitePool:
    """Single shared SQLite connection guarded by an RLock."""

    dialect: str = "sqlite"

    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        first_create = not self.path.exists()
        conn = sqlite3.connect(
            str(self.path),
            check_same_thread=False,
            isolation_level=None,
        )
        conn.row_factory = sqlite3.Row
        conn.execute(f"PRAGMA busy_timeout = {SQLITE_BUSY_TIMEOUT_MS}")
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")
        # WAL + FULL fsyncs every autocommit statement. On Windows that is
        # FlushFileBuffers and dominates pytest (and the app), so only Windows
        # drops to NORMAL (SQLite's recommended WAL setting): an OS crash can
        # drop the last transaction, an application crash cannot corrupt the
        # file. Other platforms keep the default FULL.
        if os.name == "nt":
            conn.execute("PRAGMA synchronous = NORMAL")
        self._conn: sqlite3.Connection | None = conn
        self._lock = threading.RLock()
        if first_create and os.name == "posix":
            os.chmod(self.path, 0o600)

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

    def ping(self, timeout: float = 2.0) -> bool:
        """Return True when the SQLite connection answers ``SELECT 1``."""
        acquired = self._lock.acquire(timeout=max(0.1, min(timeout, 0.5)))
        if not acquired:
            return False
        try:
            self._live_connection().execute("SELECT 1")
            return True
        except sqlite3.Error:
            return False
        finally:
            self._lock.release()

    def close(self) -> None:
        # Wait for an in-flight query. Closing the shared connection underneath
        # another thread is an access violation on Windows.
        with self._lock:
            conn = self._conn
            self._conn = None
            if conn is not None:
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

        self._conninfo = conninfo
        self._ping_lock = threading.Lock()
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
    def transaction(self) -> Iterator[_PgConnectionProxy]:
        with self._pool.connection() as conn, conn.transaction():
            yield _PgConnectionProxy(conn)

    def ping(self, timeout: float = 2.0) -> bool:
        """Return True when PostgreSQL answers ``SELECT 1``.

        Uses a short borrow from the main pool first; if the pool is full
        (busy-but-healthy pod), falls back to a short-lived direct connection
        so traffic saturation alone does not mark the pod unready. A
        non-blocking guard prevents stalled probes from exhausting executor
        threads while the database socket is blackholed.
        """
        if not self._ping_lock.acquire(blocking=False):
            return False
        try:
            return self._ping_once(timeout)
        finally:
            self._ping_lock.release()

    def _ping_once(self, timeout: float) -> bool:
        import psycopg
        from psycopg_pool import PoolTimeout

        pool_timeout = max(0.1, min(timeout, 0.5))
        timeout_ms = max(100, int(timeout * 1000))
        try:
            with (
                self._pool.connection(timeout=pool_timeout) as conn,
                conn.transaction(),
            ):
                conn.execute(f"SET LOCAL statement_timeout = {timeout_ms}")
                conn.execute("SELECT 1")
            return True
        except PoolTimeout:
            return self._ping_direct(timeout, timeout_ms)
        except (psycopg.Error, OSError):
            return False

    def _ping_direct(self, timeout: float, timeout_ms: int) -> bool:
        import psycopg

        connect_timeout = max(1, math.ceil(timeout))
        try:
            with (
                psycopg.connect(self._conninfo, connect_timeout=connect_timeout) as conn,
                conn.transaction(),
            ):
                conn.execute(f"SET LOCAL statement_timeout = {timeout_ms}")
                conn.execute("SELECT 1")
            return True
        except (psycopg.Error, OSError):
            return False

    def close(self) -> None:
        self._pool.close()
