"""Choose knowledge file and vector storage from the control-plane driver."""

from __future__ import annotations

import logging
import sqlite3
from collections.abc import Sequence
from contextlib import closing, suppress
from typing import Any, cast

from octop.config import DatabaseConfig
from octop.infra.db.file_store import KNOWLEDGE_CHUNKS
from octop.infra.knowledge.index import KnowledgeIndex
from octop.infra.knowledge.pg_index import PgVectorKnowledgeIndex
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
    unique_ids = list(dict.fromkeys(doc_id for doc_id in doc_ids if doc_id))
    if not unique_ids:
        return {}
    database = postgres_database(services)
    if database is None:
        return _read_sqlite_first_chunk_texts(kb_id, unique_ids)
    return _read_postgres_first_chunk_texts(services, database, kb_id, unique_ids)


def _read_sqlite_first_chunk_texts(kb_id: str, doc_ids: Sequence[str]) -> dict[str, str]:
    index_path = PathLayout.from_env().knowledge_dir / kb_id / "index.sqlite"
    if not index_path.is_file():
        return {}
    uri = f"{index_path.resolve().as_uri()}?mode=ro"
    found: dict[str, str] = {}
    try:
        with closing(sqlite3.connect(uri, uri=True, timeout=_SQLITE_RO_TIMEOUT_SECONDS)) as conn:
            conn.execute(f"PRAGMA busy_timeout = {_SQLITE_RO_BUSY_TIMEOUT_MS}")
            for offset in range(0, len(doc_ids), _EXCERPT_BATCH_SIZE):
                batch = list(doc_ids[offset : offset + _EXCERPT_BATCH_SIZE])
                batch_set = set(batch)
                placeholders = ", ".join("?" * len(batch))
                pk_rows = conn.execute(
                    f"SELECT chunk_id, doc_id, ordinal, text FROM chunks "
                    f"WHERE chunk_id IN ({placeholders}) AND ordinal = 0",
                    [f"{doc_id}:0" for doc_id in batch],
                ).fetchall()
                for chunk_id, doc_id, ordinal, text in pk_rows:
                    doc_id_str = str(doc_id)
                    if (
                        doc_id_str in batch_set
                        and int(ordinal) == 0
                        and str(chunk_id) == f"{doc_id_str}:0"
                    ):
                        found[doc_id_str] = str(text)
                missing = [doc_id for doc_id in batch if doc_id not in found]
                if not missing:
                    continue
                missing_set = set(missing)
                fallback_placeholders = ", ".join("?" * len(missing))
                fallback_rows = conn.execute(
                    f"SELECT doc_id, ordinal, text FROM chunks "
                    f"WHERE doc_id IN ({fallback_placeholders}) AND ordinal = 0",
                    missing,
                ).fetchall()
                for doc_id, ordinal, text in fallback_rows:
                    doc_id_str = str(doc_id)
                    if doc_id_str in missing_set and int(ordinal) == 0 and doc_id_str not in found:
                        found[doc_id_str] = str(text)
    except sqlite3.Error as exc:
        logger.warning(
            "knowledge SQLite excerpts unavailable for %s: %s",
            kb_id,
            exc,
        )
        return {}
    return found


def _read_postgres_first_chunk_texts(
    services: Any, database: DatabaseConfig, kb_id: str, doc_ids: Sequence[str]
) -> dict[str, str]:
    raw_db = getattr(services, "db", None)
    pool = raw_db if getattr(raw_db, "dialect", None) == "postgresql" else None
    found: dict[str, str] = {}
    try:
        from octop.infra.db.file_store import _pg_raw_connection

        with _pg_raw_connection(database, pool) as conn:
            for offset in range(0, len(doc_ids), _EXCERPT_BATCH_SIZE):
                batch = list(doc_ids[offset : offset + _EXCERPT_BATCH_SIZE])
                batch_set = set(batch)
                try:
                    pk_rows = conn.execute(
                        f"SELECT chunk_id, doc_id, ordinal, text FROM {_PG_CHUNKS_TABLE} "
                        "WHERE kb_id = %s AND chunk_id = ANY(%s) AND ordinal = 0",
                        (kb_id, [f"{doc_id}:0" for doc_id in batch]),
                    ).fetchall()
                except Exception:
                    with suppress(Exception):
                        conn.rollback()
                    raise
                for row in pk_rows:
                    chunk_id, doc_id, ordinal, text = row[0], row[1], row[2], row[3]
                    doc_id_str = str(doc_id)
                    if (
                        doc_id_str in batch_set
                        and int(ordinal) == 0
                        and str(chunk_id) == f"{doc_id_str}:0"
                    ):
                        found[doc_id_str] = str(text)
                missing = [doc_id for doc_id in batch if doc_id not in found]
                if not missing:
                    continue
                missing_set = set(missing)
                try:
                    fallback_rows = conn.execute(
                        f"SELECT doc_id, ordinal, text FROM {_PG_CHUNKS_TABLE} "
                        "WHERE kb_id = %s AND doc_id = ANY(%s) AND ordinal = 0",
                        (kb_id, missing),
                    ).fetchall()
                except Exception:
                    with suppress(Exception):
                        conn.rollback()
                    raise
                for row in fallback_rows:
                    doc_id, ordinal, text = row[0], row[1], row[2]
                    doc_id_str = str(doc_id)
                    if doc_id_str in missing_set and int(ordinal) == 0 and doc_id_str not in found:
                        found[doc_id_str] = str(text)
    except Exception as exc:
        logger.warning(
            "knowledge PostgreSQL excerpts unavailable for %s: %s",
            kb_id,
            exc,
        )
        return {}
    return found
