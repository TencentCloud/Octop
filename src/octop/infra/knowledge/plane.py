"""Choose knowledge file and vector storage from the control-plane driver."""

from __future__ import annotations

import logging
import sqlite3
from collections.abc import Sequence
from contextlib import closing, suppress
from typing import Any, Literal, cast

from octop.config import DatabaseConfig
from octop.infra.db.file_store import KNOWLEDGE_CHUNKS
from octop.infra.knowledge.index import KnowledgeIndex
from octop.infra.knowledge.pg_index import PgVectorKnowledgeIndex
from octop.infra.knowledge.segments import GraphPassages, graph_counts, graph_passages
from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)

_EXCERPT_BATCH_SIZE = 200
_SQLITE_RO_TIMEOUT_SECONDS = 1.0
_SQLITE_RO_BUSY_TIMEOUT_MS = 1000
_PG_CHUNKS_TABLE = f"public.{KNOWLEDGE_CHUNKS}"


def postgres_database(source: Any) -> DatabaseConfig | None:
    """Return the PostgreSQL config when *source* is a PG control plane.

    *source* may be an ``OctopConfig``, a services object, or a server.
    SQLite (and missing config) returns ``None`` so callers keep local files.
    """
    config = getattr(source, "config", None)
    if config is None:
        services = getattr(source, "services", None)
        config = getattr(services, "config", None) if services is not None else None
    if config is None:
        config = getattr(source, "_config", None)
    database = getattr(config, "database", None) if config is not None else None
    if database is None and getattr(source, "is_postgresql", False):
        database = source
    if database is None or not getattr(database, "is_postgresql", False):
        return None
    return cast(DatabaseConfig, database)


def open_knowledge_index(services: Any, kb_id: str) -> KnowledgeIndex | PgVectorKnowledgeIndex:
    """SQLite sidecar index, or pgvector when the control plane is PostgreSQL."""
    database = postgres_database(services)
    if database is None:
        return KnowledgeIndex(kb_id)
    raw_db = getattr(services, "db", None)
    pool = raw_db if getattr(raw_db, "dialect", None) == "postgresql" else None
    return PgVectorKnowledgeIndex(kb_id, database, pool=pool)


def read_first_chunk_texts(services: Any, kb_id: str, doc_ids: Sequence[str]) -> dict[str, str]:
    """Read ordinal-0 chunk text for *doc_ids* without initializing or writing the index."""
    rows = _read_chunks(services, kb_id, [(doc_id, 0) for doc_id in doc_ids], "text")
    return {doc_id: str(row[0]) for (doc_id, _), row in rows.items()}


def read_graph_passage_counts(services: Any, kb_id: str, doc_ids: Sequence[str]) -> dict[str, int]:
    """Only the first chunk carries the persisted number of semantic groups."""
    rows = _read_chunks(services, kb_id, [(doc_id, 0) for doc_id in doc_ids], "meta_json")
    return graph_counts([(doc_id, row[0]) for (doc_id, _), row in rows.items()])


def read_graph_passages(
    services: Any, kb_id: str, refs: Sequence[tuple[str, int]]
) -> dict[str, GraphPassages]:
    """Load just the source units referenced by an entity, for excerpt display."""
    rows = _read_chunks(services, kb_id, refs, "text, meta_json")
    grouped: dict[str, list[tuple[int, str, object]]] = {}
    for (doc_id, ordinal), (text, meta) in sorted(rows.items()):
        grouped.setdefault(doc_id, []).append((ordinal, str(text), meta))
    return {doc_id: graph_passages(units) for doc_id, units in grouped.items()}


def _read_chunks(
    services: Any,
    kb_id: str,
    refs: Sequence[tuple[str, int]],
    columns: Literal["text", "meta_json", "text, meta_json"],
) -> dict[tuple[str, int], tuple[Any, ...]]:
    """Share the read-only, primary-key-first path across excerpts and graph views."""
    keys = list(dict.fromkeys((doc, ordinal) for doc, ordinal in refs if doc))
    if not keys:
        return {}
    database = postgres_database(services)
    if database is None:
        index_path = PathLayout.from_env().knowledge_dir / kb_id / "index.sqlite"
        if not index_path.is_file():
            return {}
        uri = f"{index_path.resolve().as_uri()}?mode=ro"
        try:
            with closing(
                sqlite3.connect(uri, uri=True, timeout=_SQLITE_RO_TIMEOUT_SECONDS)
            ) as conn:
                conn.execute(f"PRAGMA busy_timeout = {_SQLITE_RO_BUSY_TIMEOUT_MS}")
                return _query_chunks(conn, keys, columns)
        except sqlite3.Error as exc:
            logger.warning("knowledge SQLite chunks unavailable for %s: %s", kb_id, exc)
            return {}

    from octop.infra.db.file_store import _pg_raw_connection

    try:
        with _pg_raw_connection(database, getattr(services, "db", None)) as pg_conn:
            try:
                return _query_chunks(pg_conn, keys, columns, kb_id=kb_id)
            except Exception:
                with suppress(Exception):
                    pg_conn.rollback()
                raise
    except Exception as exc:
        logger.warning("knowledge PostgreSQL chunks unavailable for %s: %s", kb_id, exc)
        return {}


def _query_chunks(
    conn: Any,
    keys: Sequence[tuple[str, int]],
    columns: Literal["text", "meta_json", "text, meta_json"],
    *,
    kb_id: str | None = None,
) -> dict[tuple[str, int], tuple[Any, ...]]:
    def select(ids: list[str], *, primary: bool, ordinal: int | None) -> Any:
        field = "chunk_id" if primary else "doc_id"
        prefix = "chunk_id, " if primary else ""
        if kb_id is None:
            marks = ", ".join("?" * len(ids))
            source = f"chunks WHERE {field} IN ({marks})"
            params: tuple[object, ...] = tuple(ids)
        else:
            source = f"{_PG_CHUNKS_TABLE} WHERE kb_id = %s AND {field} = ANY(%s)"
            params = (kb_id, ids)
        if ordinal is not None:
            source += f" AND ordinal = {int(ordinal)}"
        return conn.execute(
            f"SELECT {prefix}doc_id, ordinal, {columns} FROM {source}", params
        ).fetchall()

    found: dict[tuple[str, int], tuple[Any, ...]] = {}
    for offset in range(0, len(keys), _EXCERPT_BATCH_SIZE):
        batch = keys[offset : offset + _EXCERPT_BATCH_SIZE]
        expected = {f"{doc}:{ordinal}": (doc, ordinal) for doc, ordinal in batch}
        first_only = all(ordinal == 0 for _, ordinal in batch)
        for row in select(list(expected), primary=True, ordinal=0 if first_only else None):
            key = (str(row[1]), int(row[2]))
            if expected.get(str(row[0])) == key:
                # The PostgreSQL pool returns mapping rows whose iterator yields column names.
                found[key] = tuple(row[i] for i in range(3, len(row)))
        # Legacy chunk ids need the document index. Restrict that slower lookup to misses.
        missing: dict[int, list[str]] = {}
        for doc, ordinal in batch:
            if (doc, ordinal) not in found:
                missing.setdefault(ordinal, []).append(doc)
        for ordinal, docs in missing.items():
            for row in select(docs, primary=False, ordinal=ordinal):
                key = (str(row[0]), int(row[1]))
                if key[0] in docs and key[1] == ordinal:
                    found.setdefault(key, tuple(row[i] for i in range(2, len(row))))
    return found
