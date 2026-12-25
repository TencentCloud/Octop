"""SQLite sidecar FTS5 store with read/write split and identity binding."""

from __future__ import annotations

import contextlib
import json
import os
import sqlite3
import threading
import time
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.search_outbox import SearchOutboxRepo
from octop.infra.db.repos.thread_messages import ThreadMessageRepo
from octop.infra.db.repos.threads import ThreadRepo
from octop.infra.search.contracts import (
    SEARCH_APP_OWNER,
    SEARCH_CANDIDATE_BATCH_SIZE,
    SEARCH_TOKENIZER_VERSION,
    sidecar_db_path,
)
from octop.infra.search.text import (
    extract_searchable_message_text,
    stream_token_shards,
    validate_encoded_tokens,
)

SIDECAR_SCHEMA_VERSION = "1"
MESSAGE_INDEX_BATCH = 200
EMPTY_SCOPE_SQL = " AND 1=0"


def sort_candidate_rows(rows: Sequence[Any]) -> list[Any]:
    """Match SQL ORDER BY last_active, thread_id, msg_seq, doc_id DESC."""
    return sorted(
        rows,
        key=lambda row: (
            int(row["last_active"]),
            str(row["thread_id"]),
            int(row["msg_seq"]) if row["msg_seq"] is not None else 0,
            int(row["doc_id"]),
        ),
        reverse=True,
    )


_META_SQL = """
CREATE TABLE IF NOT EXISTS search_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS search_doc_meta (
  doc_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id    TEXT NOT NULL,
  agent_id     TEXT NOT NULL,
  user_id      INTEGER NOT NULL,
  contributed  INTEGER NOT NULL DEFAULT 0,
  kind         TEXT NOT NULL,
  source_key   TEXT NOT NULL,
  chunk_no     INTEGER NOT NULL DEFAULT 0,
  shard_count  INTEGER NOT NULL DEFAULT 1,
  msg_seq      INTEGER,
  generation   INTEGER NOT NULL DEFAULT 1,
  last_active  INTEGER NOT NULL,
  UNIQUE(thread_id, kind, source_key, chunk_no)
);
CREATE INDEX IF NOT EXISTS idx_search_meta_scope
  ON search_doc_meta(agent_id, last_active DESC, doc_id DESC);
CREATE INDEX IF NOT EXISTS idx_search_meta_thread
  ON search_doc_meta(thread_id);
CREATE INDEX IF NOT EXISTS idx_search_meta_user
  ON search_doc_meta(user_id);
CREATE INDEX IF NOT EXISTS idx_search_meta_sharded
  ON search_doc_meta(thread_id, kind, source_key) WHERE shard_count > 1;
"""


class SidecarIdentityError(RuntimeError):
    """Sidecar exists but is not owned by this application."""


class SidecarNeedsRebuild(RuntimeError):
    """Sidecar is missing or stale and this process may not rebuild it."""


def encode_candidate_cursor(
    *,
    last_active: int,
    thread_id: str,
    msg_seq: int,
    doc_id: int,
) -> str:
    return json.dumps(
        {
            "last_active": last_active,
            "thread_id": thread_id,
            "msg_seq": msg_seq,
            "doc_id": doc_id,
        },
        separators=(",", ":"),
        ensure_ascii=False,
    )


_INT64_MIN = -(2**63)
_INT64_MAX = 2**63 - 1


def decode_candidate_cursor(cursor: str | None) -> dict[str, Any] | None:
    if not cursor:
        return None
    payload = json.loads(cursor)
    if not isinstance(payload, dict):
        raise ValueError("candidate cursor must be an object")
    last_active = int(payload["last_active"])
    msg_seq = int(payload["msg_seq"])
    doc_id = int(payload["doc_id"])
    thread_id = str(payload["thread_id"])
    if "\x00" in thread_id:
        raise ValueError("candidate cursor contains NUL byte")
    for value in (last_active, msg_seq, doc_id):
        if not (_INT64_MIN <= value <= _INT64_MAX):
            raise ValueError("candidate cursor integer out of range")
    return {
        "last_active": last_active,
        "thread_id": thread_id,
        "msg_seq": msg_seq,
        "doc_id": doc_id,
    }


def _chmod_sidecar(path: Path) -> None:
    if os.name != "posix":
        return
    for candidate in (path, Path(str(path) + "-wal"), Path(str(path) + "-shm")):
        if candidate.exists():
            os.chmod(candidate, 0o600)


def _configure_write(conn: sqlite3.Connection) -> None:
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.execute("PRAGMA busy_timeout = 5000")
    conn.execute("PRAGMA cache_size = -16000")
    conn.execute("PRAGMA temp_store = MEMORY")
    conn.execute("PRAGMA foreign_keys = ON")


def _configure_read(conn: sqlite3.Connection) -> None:
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA query_only = ON")
    conn.execute("PRAGMA busy_timeout = 3000")
    conn.execute("PRAGMA cache_size = -16000")


def sqlite_supports_fts5(conn: sqlite3.Connection) -> bool:
    try:
        conn.execute("CREATE VIRTUAL TABLE IF NOT EXISTS _probe_fts_plain USING fts5(tokens)")
        conn.execute("DROP TABLE IF EXISTS _probe_fts_plain")
        return True
    except sqlite3.Error:
        return False


def sqlite_supports_contentless_delete(conn: sqlite3.Connection) -> bool:
    try:
        conn.execute(
            "CREATE VIRTUAL TABLE IF NOT EXISTS _probe_fts USING fts5("
            "tokens, content='', contentless_delete=1, detail=none, tokenize='ascii')"
        )
        conn.execute("DROP TABLE IF EXISTS _probe_fts")
        return True
    except sqlite3.Error:
        return False


def detect_fts5_mode(conn: sqlite3.Connection) -> str:
    if sqlite_supports_contentless_delete(conn):
        return "contentless_delete"
    if sqlite_supports_fts5(conn):
        return "fallback"
    return "disabled"


def inspect_sidecar(path: Path) -> dict[str, str] | None:
    """Return search_state if *path* is our sidecar; None if missing.

    Raises SidecarIdentityError when the file exists but is not ours.
    """
    if not path.exists():
        return None
    with path.open("rb") as handle:
        header = handle.read(16)
    if header and not header.startswith(b"SQLite format 3"):
        raise SidecarIdentityError(f"refusing to replace non-sqlite file at {path}")
    try:
        conn = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
    except sqlite3.Error as exc:
        raise SidecarIdentityError(f"sidecar is not a readable sqlite database: {path}") from exc
    try:
        conn.row_factory = sqlite3.Row
        rows = conn.execute("SELECT key, value FROM search_state").fetchall()
        state = {str(row["key"]): str(row["value"]) for row in rows}
    except sqlite3.Error as exc:
        raise SidecarIdentityError(
            f"sidecar owner could not be read; leaving file untouched: {path}"
        ) from exc
    finally:
        conn.close()
    owner = state.get("app_owner")
    if owner == SEARCH_APP_OWNER:
        if not _quick_ok(path):
            owned = dict(state)
            owned["corrupt"] = "1"
            return owned
        return state
    raise SidecarIdentityError(f"refusing to replace non-app file at {path}")


def _quick_ok(path: Path) -> bool:
    try:
        conn = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
    except sqlite3.Error:
        return False
    try:
        row = conn.execute("PRAGMA quick_check").fetchone()
        return bool(row) and str(row[0]).lower() == "ok"
    except sqlite3.Error:
        return False
    finally:
        conn.close()


def detect_runtime_fts5_mode() -> str | None:
    try:
        probe = sqlite3.connect(":memory:")
        try:
            return detect_fts5_mode(probe)
        finally:
            probe.close()
    except sqlite3.Error:
        return None


def sidecar_needs_rebuild(
    state: dict[str, str] | None,
    *,
    primary_db_id: str,
    epoch: int,
) -> bool:
    if state is None:
        return True
    detected_mode = detect_runtime_fts5_mode()
    return (
        state.get("corrupt") == "1"
        or state.get("primary_db_id") != primary_db_id
        or state.get("tokenizer_version") != SEARCH_TOKENIZER_VERSION
        or state.get("schema_version") not in {None, SIDECAR_SCHEMA_VERSION}
        or int(state.get("build_epoch") or "0") != epoch
        or (detected_mode is not None and state.get("fts5_mode") not in {None, detected_mode})
    )


def _unlink_owned_sidecar(path: Path) -> None:
    for candidate in (path, Path(str(path) + "-wal"), Path(str(path) + "-shm")):
        attempts = 5 if os.name == "nt" else 1
        for attempt in range(attempts):
            try:
                candidate.unlink(missing_ok=True)
                break
            except PermissionError:
                if attempt + 1 >= attempts:
                    raise
                time.sleep(0.02)


def ensure_sqlite_sidecar(
    *,
    primary_path: Path,
    search_repo: SearchOutboxRepo,
    allow_rebuild: bool = True,
) -> tuple[Path, bool]:
    """Create or rebuild the sidecar. Returns (path, rebuilt)."""
    path = sidecar_db_path(primary_path)
    rebuilt = False
    if path.exists():
        state = inspect_sidecar(path)
        needs_rebuild = sidecar_needs_rebuild(
            state,
            primary_db_id=search_repo.get_or_init_primary_db_id(),
            epoch=search_repo.get_build_epoch(),
        )
        if needs_rebuild:
            if not allow_rebuild:
                raise SidecarNeedsRebuild(f"sidecar rebuild requires the search lease: {path}")
            _unlink_owned_sidecar(path)
            search_repo.bump_build_epoch()
            rebuilt = True
    elif not allow_rebuild:
        raise SidecarNeedsRebuild(
            f"sidecar is missing and rebuild requires the search lease: {path}"
        )
    path.parent.mkdir(parents=True, exist_ok=True)
    return path, rebuilt


def _source_key(message_id: str | None, generation: int, seq: int) -> str:
    if message_id:
        return f"msg:{message_id}"
    return f"seq:{generation}:{seq}"


def _row_mapping(row: sqlite3.Row, *, cursor: str) -> dict[str, Any]:
    msg_seq = row["msg_seq"]
    return {
        "doc_id": int(row["doc_id"]),
        "thread_id": str(row["thread_id"]),
        "agent_id": str(row["agent_id"]),
        "user_id": int(row["user_id"]),
        "contributed": int(row["contributed"]),
        "kind": str(row["kind"]),
        "source_key": str(row["source_key"]),
        "chunk_no": int(row["chunk_no"]),
        "shard_count": int(row["shard_count"]),
        "msg_seq": int(msg_seq) if msg_seq is not None else None,
        "generation": int(row["generation"]),
        "last_active": int(row["last_active"]),
        "cursor": cursor,
    }


class SqliteSearchStore:
    """Derived FTS5 index stored beside the primary SQLite file."""

    def __init__(
        self,
        *,
        primary: SqlitePool,
        search_repo: SearchOutboxRepo,
        thread_repo: ThreadRepo,
        message_repo: ThreadMessageRepo,
        fts_mode: str | None = None,
        allow_rebuild: bool = True,
    ) -> None:
        self._primary = primary
        self._search = search_repo
        self._threads = thread_repo
        self._messages = message_repo
        self.path = sidecar_db_path(primary.path)
        self.fts_mode = fts_mode or "disabled"
        self._allow_rebuild = allow_rebuild
        self._write: sqlite3.Connection | None = None
        self._write_lock = threading.RLock()
        self._open()

    def _open(self) -> None:
        _path, rebuilt = ensure_sqlite_sidecar(
            primary_path=self._primary.path,
            search_repo=self._search,
            allow_rebuild=self._allow_rebuild,
        )
        conn = sqlite3.connect(str(self.path), check_same_thread=False, isolation_level=None)
        try:
            _configure_write(conn)
            self.fts_mode = detect_fts5_mode(conn)
            initialized = False
            try:
                row = conn.execute(
                    "SELECT value FROM search_state WHERE key = 'app_owner'"
                ).fetchone()
                initialized = row is not None and str(row[0]) == SEARCH_APP_OWNER
            except sqlite3.Error:
                initialized = False
            if rebuilt or not initialized:
                if not self._allow_rebuild:
                    raise SidecarNeedsRebuild(f"sidecar is not initialized: {self.path}")
                conn.executescript(_META_SQL)
                if self.fts_mode == "contentless_delete":
                    conn.execute(
                        "CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5("
                        "tokens, content='', contentless_delete=1, detail=none, tokenize='ascii')"
                    )
                elif self.fts_mode == "fallback":
                    conn.execute(
                        "CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5("
                        "tokens, detail=none, tokenize='ascii')"
                    )
                self._write_state(conn)
                conn.commit()
        except Exception:
            conn.close()
            raise
        self._write = conn
        _chmod_sidecar(self.path)

    def _write_state(self, conn: sqlite3.Connection) -> None:
        values = {
            "app_owner": SEARCH_APP_OWNER,
            "schema_version": SIDECAR_SCHEMA_VERSION,
            "tokenizer_version": SEARCH_TOKENIZER_VERSION,
            "primary_db_id": self._search.get_or_init_primary_db_id(),
            "build_epoch": str(self._search.get_build_epoch()),
            "fts5_mode": self.fts_mode,
        }
        for key, value in values.items():
            conn.execute(
                "INSERT OR REPLACE INTO search_state(key, value) VALUES (?, ?)",
                (key, value),
            )

    def _write_conn(self) -> sqlite3.Connection:
        conn = self._write
        if conn is None:
            raise sqlite3.ProgrammingError("sqlite search store is closed")
        return conn

    def _read_conn(self) -> sqlite3.Connection:
        conn = sqlite3.connect(
            f"{self.path.resolve().as_uri()}?mode=ro",
            uri=True,
            check_same_thread=False,
        )
        _configure_read(conn)
        return conn

    def file_identity(self) -> tuple[int, int] | None:
        try:
            stat = self.path.stat()
        except OSError:
            return None
        return (int(stat.st_dev), int(stat.st_ino))

    def is_live(self) -> bool:
        return self._write is not None and self.path.exists()

    def close(self) -> None:
        with self._write_lock:
            conn = self._write
            self._write = None
            if conn is None:
                return
            with contextlib.suppress(sqlite3.Error):
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            conn.close()
            _chmod_sidecar(self.path)

    def _delete_logical(
        self, conn: sqlite3.Connection, thread_id: str, kind: str, source_key: str
    ) -> None:
        rows = conn.execute(
            "SELECT doc_id FROM search_doc_meta WHERE thread_id = ? AND kind = ? AND source_key = ?",
            (thread_id, kind, source_key),
        ).fetchall()
        for row in rows:
            doc_id = int(row["doc_id"])
            if self.fts_mode != "disabled":
                conn.execute("DELETE FROM search_fts WHERE rowid = ?", (doc_id,))
            conn.execute("DELETE FROM search_doc_meta WHERE doc_id = ?", (doc_id,))

    def _delete_thread_docs(self, conn: sqlite3.Connection, thread_id: str) -> None:
        rows = conn.execute(
            "SELECT doc_id FROM search_doc_meta WHERE thread_id = ?",
            (thread_id,),
        ).fetchall()
        for row in rows:
            doc_id = int(row["doc_id"])
            if self.fts_mode != "disabled":
                conn.execute("DELETE FROM search_fts WHERE rowid = ?", (doc_id,))
        conn.execute("DELETE FROM search_doc_meta WHERE thread_id = ?", (thread_id,))

    def _insert_document(
        self,
        conn: sqlite3.Connection,
        *,
        thread_id: str,
        agent_id: str,
        user_id: int,
        contributed: bool,
        kind: str,
        source_key: str,
        msg_seq: int | None,
        generation: int,
        last_active: int,
        text: str,
    ) -> None:
        self._delete_logical(conn, thread_id, kind, source_key)
        shards = stream_token_shards(text) if text else [[]]
        shard_count = len(shards)
        for chunk_no, tokens in enumerate(shards):
            cur = conn.execute(
                "INSERT INTO search_doc_meta("
                "thread_id, agent_id, user_id, contributed, kind, source_key, "
                "chunk_no, shard_count, msg_seq, generation, last_active"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    thread_id,
                    agent_id,
                    user_id,
                    1 if contributed else 0,
                    kind,
                    source_key,
                    chunk_no,
                    shard_count,
                    msg_seq,
                    generation,
                    last_active,
                ),
            )
            doc_id = int(cur.lastrowid or 0)
            if self.fts_mode != "disabled" and tokens:
                conn.execute(
                    "INSERT INTO search_fts(rowid, tokens) VALUES (?, ?)",
                    (doc_id, " ".join(tokens)),
                )

    def upsert_title(
        self,
        *,
        thread_id: str,
        agent_id: str,
        user_id: int,
        title: str,
        last_active: int,
        contributed: bool,
        generation: int,
    ) -> None:
        with self._write_lock:
            conn = self._write_conn()
            conn.execute("BEGIN IMMEDIATE")
            try:
                self._insert_document(
                    conn,
                    thread_id=thread_id,
                    agent_id=agent_id,
                    user_id=user_id,
                    contributed=contributed,
                    kind="title",
                    source_key="title",
                    msg_seq=None,
                    generation=generation,
                    last_active=last_active,
                    text=title,
                )
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise
            _chmod_sidecar(self.path)

    def _index_message_rows(
        self,
        thread_id: str,
        generation: int,
        rows: Sequence[Any],
    ) -> None:
        thread = self._threads.get(thread_id)
        if thread is None:
            return
        with self._write_lock:
            conn = self._write_conn()
            conn.execute("BEGIN IMMEDIATE")
            try:
                for row in rows:
                    try:
                        wire = json.loads(row.message_json)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(wire, dict):
                        continue
                    text = extract_searchable_message_text(wire)
                    self._insert_document(
                        conn,
                        thread_id=thread_id,
                        agent_id=thread.agent_id,
                        user_id=thread.user_id,
                        contributed=thread.contributed,
                        kind="message",
                        source_key=_source_key(row.message_id, generation, row.seq),
                        msg_seq=row.seq,
                        generation=generation,
                        last_active=thread.last_active,
                        text=text,
                    )
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise
            _chmod_sidecar(self.path)

    def upsert_messages(
        self,
        *,
        thread_id: str,
        generation: int,
        seq_start: int,
        seq_end: int,
        should_continue: Any | None = None,
    ) -> int:
        status, current_gen, _wv = self._messages.get_projection_state(thread_id)
        if status != "ready" or current_gen != generation:
            return 0
        indexed_max = 0
        start = max(1, int(seq_start))
        end = int(seq_end)
        while start <= end:
            if should_continue is not None and not should_continue():
                return indexed_max
            status, current_gen, _wv = self._messages.get_projection_state(thread_id)
            if status != "ready" or current_gen != generation:
                return indexed_max
            batch_end = min(end, start + MESSAGE_INDEX_BATCH - 1)
            seqs = list(range(start, batch_end + 1))
            rows = self._messages.read_rows_if_ready(
                thread_id, seqs, expected_generation=generation
            )
            if rows:
                self._index_message_rows(thread_id, generation, rows)
                indexed_max = max(indexed_max, max(int(row.seq) for row in rows))
            start = batch_end + 1
        return indexed_max

    def rebuild_thread(
        self, *, thread_id: str, generation: int, should_continue: Any | None = None
    ) -> int:
        status, current_gen, _wv = self._messages.get_projection_state(thread_id)
        if current_gen != generation:
            return 0
        thread = self._threads.get(thread_id)
        if thread is None:
            self.delete_thread(thread_id)
            return 0
        with self._write_lock:
            conn = self._write_conn()
            conn.execute("BEGIN IMMEDIATE")
            try:
                self._delete_thread_docs(conn, thread_id)
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise
        if thread.title:
            self.upsert_title(
                thread_id=thread_id,
                agent_id=thread.agent_id,
                user_id=thread.user_id,
                title=thread.title,
                last_active=thread.last_active,
                contributed=thread.contributed,
                generation=generation,
            )
        if status != "ready":
            return 0
        indexed_max = 0
        cursor = 0
        while True:
            status, current_gen, _wv = self._messages.get_projection_state(thread_id)
            if status != "ready" or current_gen != generation:
                return indexed_max
            if should_continue is not None and not should_continue():
                return indexed_max
            rows = self._messages.range_rows(thread_id, cursor, cursor + MESSAGE_INDEX_BATCH)
            if not rows:
                break
            ready_rows = self._messages.read_rows_if_ready(
                thread_id,
                [row.seq for row in rows],
                expected_generation=generation,
            )
            if not ready_rows:
                return indexed_max
            self._index_message_rows(thread_id, generation, ready_rows)
            indexed_max = max(indexed_max, max(int(row.seq) for row in ready_rows))
            cursor = int(rows[-1].seq)
            if len(rows) < MESSAGE_INDEX_BATCH:
                break
        return indexed_max

    def sync_thread_meta(self, *, thread_id: str) -> None:
        thread = self._threads.get(thread_id)
        if thread is None:
            self.delete_thread(thread_id)
            return
        with self._write_lock:
            conn = self._write_conn()
            conn.execute("BEGIN IMMEDIATE")
            try:
                conn.execute(
                    "UPDATE search_doc_meta SET agent_id = ?, user_id = ?, contributed = ?, "
                    "last_active = ? WHERE thread_id = ?",
                    (
                        thread.agent_id,
                        thread.user_id,
                        1 if thread.contributed else 0,
                        thread.last_active,
                        thread_id,
                    ),
                )
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise

    def delete_thread(self, thread_id: str) -> None:
        with self._write_lock:
            conn = self._write_conn()
            conn.execute("BEGIN IMMEDIATE")
            try:
                self._delete_thread_docs(conn, thread_id)
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise

    def delete_agent(self, agent_id: str) -> None:
        with self._write_lock:
            conn = self._write_conn()
            rows = conn.execute(
                "SELECT DISTINCT thread_id FROM search_doc_meta WHERE agent_id = ?",
                (agent_id,),
            ).fetchall()
        for row in rows:
            self.delete_thread(str(row["thread_id"]))

    def delete_user(self, user_id: int) -> None:
        with self._write_lock:
            conn = self._write_conn()
            rows = conn.execute(
                "SELECT DISTINCT thread_id FROM search_doc_meta WHERE user_id = ?",
                (user_id,),
            ).fetchall()
        for row in rows:
            self.delete_thread(str(row["thread_id"]))

    def _scope_sql(
        self,
        *,
        agent_ids: Sequence[str] | None,
        thread_id: str | None,
        effective_user_id: int | None,
        kind: str | None,
    ) -> tuple[str, list[Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if agent_ids is not None:
            if not agent_ids:
                return EMPTY_SCOPE_SQL, []
            placeholders = ",".join("?" for _ in agent_ids)
            clauses.append(f"m.agent_id IN ({placeholders})")
            params.extend(list(agent_ids))
        if thread_id:
            clauses.append("m.thread_id = ?")
            params.append(thread_id)
        if effective_user_id is not None:
            clauses.append("(m.user_id = ? OR m.contributed = 1)")
            params.append(int(effective_user_id))
        if kind:
            clauses.append("m.kind = ?")
            params.append(kind)
        extra = (" AND " + " AND ".join(clauses)) if clauses else ""
        return extra, params

    def _keyset_sql(self, cursor: dict[str, Any] | None) -> tuple[str, list[Any]]:
        if cursor is None:
            return "", []
        sql = (
            " AND (m.last_active < ? OR (m.last_active = ? AND m.thread_id < ?) "
            "OR (m.last_active = ? AND m.thread_id = ? AND COALESCE(m.msg_seq, 0) < ?) "
            "OR (m.last_active = ? AND m.thread_id = ? AND COALESCE(m.msg_seq, 0) = ? "
            "AND m.doc_id < ?))"
        )
        last_active = int(cursor["last_active"])
        thread_id = str(cursor["thread_id"])
        msg_seq = int(cursor["msg_seq"])
        doc_id = int(cursor["doc_id"])
        params: list[Any] = [
            last_active,
            last_active,
            thread_id,
            last_active,
            thread_id,
            msg_seq,
            last_active,
            thread_id,
            msg_seq,
            doc_id,
        ]
        return sql, params

    def search_candidates(
        self,
        *,
        tokens: Sequence[str],
        agent_ids: Sequence[str] | None,
        thread_id: str | None,
        limit: int,
        cursor: str | None,
        effective_user_id: int | None = None,
        kind: str | None = None,
    ) -> Sequence[Mapping[str, Any]]:
        if agent_ids is not None and len(agent_ids) == 0:
            return []
        cleaned = validate_encoded_tokens(tokens)
        if not cleaned:
            return []
        batch = max(1, min(int(limit), SEARCH_CANDIDATE_BATCH_SIZE))
        keyset = decode_candidate_cursor(cursor)
        extra, extra_params = self._scope_sql(
            agent_ids=agent_ids,
            thread_id=thread_id,
            effective_user_id=effective_user_id,
            kind=kind,
        )
        keyset_sql, keyset_params = self._keyset_sql(keyset)
        conn = self._read_conn()
        try:
            rows: list[sqlite3.Row] = []
            if self.fts_mode == "disabled":
                if kind == "message":
                    return []
                sql = (
                    "SELECT m.* FROM search_doc_meta m WHERE m.kind = 'title' "
                    "AND m.shard_count = 1" + extra + keyset_sql + " ORDER BY m.last_active DESC, "
                    "m.thread_id DESC, COALESCE(m.msg_seq, 0) DESC, m.doc_id DESC LIMIT ?"
                )
                rows = list(conn.execute(sql, [*extra_params, *keyset_params, batch]).fetchall())
            else:
                match = " ".join(cleaned)
                sql = (
                    "SELECT m.* FROM search_fts f "
                    "JOIN search_doc_meta m ON m.doc_id = f.rowid "
                    "WHERE search_fts MATCH ? AND m.shard_count = 1"
                    + extra
                    + keyset_sql
                    + " ORDER BY m.last_active DESC, m.thread_id DESC, "
                    "COALESCE(m.msg_seq, 0) DESC, m.doc_id DESC LIMIT ?"
                )
                rows = list(
                    conn.execute(sql, [match, *extra_params, *keyset_params, batch]).fetchall()
                )
                sharded = self._sharded_rows(
                    conn,
                    tokens=cleaned,
                    extra=extra,
                    extra_params=extra_params,
                    keyset_sql=keyset_sql,
                    keyset_params=keyset_params,
                    limit=batch,
                )
                merged = {int(row["doc_id"]): row for row in rows}
                for row in sharded:
                    merged[int(row["doc_id"])] = row
                rows = sort_candidate_rows(list(merged.values()))[:batch]
        finally:
            conn.close()
        out: list[dict[str, Any]] = []
        for row in rows:
            msg_seq = int(row["msg_seq"]) if row["msg_seq"] is not None else 0
            cursor_value = encode_candidate_cursor(
                last_active=int(row["last_active"]),
                thread_id=str(row["thread_id"]),
                msg_seq=msg_seq,
                doc_id=int(row["doc_id"]),
            )
            out.append(_row_mapping(row, cursor=cursor_value))
        return out

    def _sharded_rows(
        self,
        conn: sqlite3.Connection,
        *,
        tokens: Sequence[str],
        extra: str,
        extra_params: Sequence[Any],
        keyset_sql: str,
        keyset_params: Sequence[Any],
        limit: int,
    ) -> list[sqlite3.Row]:
        probe = conn.execute(
            "SELECT 1 FROM search_doc_meta WHERE shard_count > 1 LIMIT 1"
        ).fetchone()
        if probe is None:
            return []
        found: dict[tuple[str, str, str], set[str]] = {}
        for tok in tokens:
            hits = conn.execute(
                "SELECT m.thread_id, m.kind, m.source_key FROM search_fts f "
                "JOIN search_doc_meta m ON m.doc_id = f.rowid "
                "WHERE m.shard_count > 1 AND search_fts MATCH ?" + extra,
                [tok, *extra_params],
            ).fetchall()
            for row in hits:
                key = (str(row["thread_id"]), str(row["kind"]), str(row["source_key"]))
                found.setdefault(key, set()).add(tok)
        needed = set(tokens)
        keys = [key for key, toks in found.items() if needed <= toks]
        if not keys:
            return []
        rows: list[sqlite3.Row] = []
        for thread_id, kind, source_key in keys:
            sql = (
                "SELECT m.* FROM search_doc_meta m WHERE m.thread_id = ? AND m.kind = ? "
                "AND m.source_key = ? AND m.chunk_no = 0" + extra + keyset_sql
            )
            row = conn.execute(
                sql, [thread_id, kind, source_key, *extra_params, *keyset_params]
            ).fetchone()
            if row is not None:
                rows.append(row)
        return sort_candidate_rows(rows)[:limit]
