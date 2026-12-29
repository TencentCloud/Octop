"""pgvector chunk index for one knowledge base.

``CREATE EXTENSION vector`` is an operator step (see
``deploy/docker/postgres/init-vector.sql`` and ADR 002). This module only creates
``public.knowledge_chunks`` once the ``vector`` type exists.
"""

from __future__ import annotations

import json
import math
from collections.abc import Collection, Iterator, Sequence
from contextlib import contextmanager
from threading import Lock
from typing import Any
from weakref import WeakValueDictionary

from octop.config import DatabaseConfig
from octop.infra.db.file_store import (
    KNOWLEDGE_CHUNKS,
    _adopt_legacy_content_tables,
    _pg_raw_connection,
)
from octop.infra.knowledge.index import Hit, keyword_terms, rank_index_rows
from octop.infra.knowledge.segments import GraphPassages, graph_counts, graph_passages

_TABLE = f"public.{KNOWLEDGE_CHUNKS}"
_schema_lock = Lock()
# Share setup across KBs without retaining credentials after the config is gone.
_schema_ready: WeakValueDictionary[str, DatabaseConfig] = WeakValueDictionary()


def _vector_literal(values: Sequence[float]) -> str:
    return "[" + ",".join(format(float(value), ".8g") for value in values) + "]"


class PgVectorKnowledgeIndex:
    """Cosine and native text search over one knowledge base."""

    def __init__(self, kb_id: str, database: DatabaseConfig, *, pool: Any = None) -> None:
        self._kb_id = kb_id
        self._database = database
        self._pool = pool
        conninfo = database.postgresql_conninfo()
        with _schema_lock:
            if conninfo not in _schema_ready:
                self._ensure_schema()
                _schema_ready[conninfo] = database

    @contextmanager
    def _connect(self) -> Iterator[Any]:
        from psycopg.rows import tuple_row

        with _pg_raw_connection(self._database, self._pool) as conn:
            # PostgresPool's mapping rows iterate over names, while this
            # index unpacks tuples. Restore the factory before check-in.
            factory = getattr(conn, "row_factory", tuple_row)
            if factory is tuple_row:
                yield conn
                return
            conn.row_factory = tuple_row
            try:
                yield conn
            finally:
                conn.row_factory = factory

    def _ensure_schema(self) -> None:
        with self._connect() as conn:
            present = conn.execute("SELECT 1 FROM pg_type WHERE typname = 'vector'").fetchone()
            if present is None:
                raise RuntimeError(
                    "pgvector is not installed on this PostgreSQL. "
                    "Run CREATE EXTENSION vector (deploy/docker/postgres/init-vector.sql) "
                    "before using knowledge search with database.driver=postgresql."
                )
            _adopt_legacy_content_tables(conn)
            conn.execute(
                f"""
                CREATE TABLE IF NOT EXISTS {_TABLE} (
                    kb_id TEXT NOT NULL,
                    chunk_id TEXT NOT NULL,
                    doc_id TEXT NOT NULL,
                    ordinal INTEGER NOT NULL,
                    text TEXT NOT NULL,
                    embedding vector NOT NULL,
                    meta_json JSONB NOT NULL DEFAULT '{{}}'::jsonb,
                    PRIMARY KEY (kb_id, chunk_id)
                )
                """
            )
            conn.execute(
                f"""
                CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_doc
                ON {_TABLE} (kb_id, doc_id)
                """
            )
            conn.commit()

    def replace_doc_chunks(
        self,
        doc_id: str,
        texts: Sequence[str],
        embeddings: Sequence[Sequence[float]],
        *,
        metadata: Sequence[dict[str, object]] | None = None,
    ) -> None:
        if len(texts) != len(embeddings):
            raise ValueError("texts and embeddings must have the same length")
        if metadata is not None and len(metadata) != len(texts):
            raise ValueError("metadata and texts must have the same length")
        from psycopg.types.json import Jsonb

        rows: list[tuple[object, ...]] = []
        for ordinal, (text, embedding) in enumerate(zip(texts, embeddings, strict=True)):
            vector = [float(value) for value in embedding]
            if not vector:
                raise ValueError("embedding cannot be empty")
            norm_squared = sum(value * value for value in vector)
            if not math.isfinite(norm_squared) or norm_squared == 0:
                raise ValueError("embedding norm must be finite and non-zero")
            meta = metadata[ordinal] if metadata is not None else {}
            rows.append(
                (
                    self._kb_id,
                    f"{doc_id}:{ordinal}",
                    doc_id,
                    ordinal,
                    text,
                    _vector_literal(vector),
                    Jsonb(meta),
                )
            )
        with self._connect() as conn:
            conn.execute(
                f"DELETE FROM {_TABLE} WHERE kb_id = %s AND doc_id = %s",
                (self._kb_id, doc_id),
            )
            if rows:
                with conn.cursor() as cur:
                    cur.executemany(
                        f"""
                        INSERT INTO {_TABLE}
                            (kb_id, chunk_id, doc_id, ordinal, text, embedding, meta_json)
                        VALUES (%s, %s, %s, %s, %s, %s::vector, %s)
                        """,
                        rows,
                    )
            conn.commit()

    def list_doc_chunks(self, doc_id: str) -> list[tuple[int, str]]:
        """Return stored slices for one document, in ordinal order."""
        with self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT ordinal, text FROM {_TABLE}
                WHERE kb_id = %s AND doc_id = %s
                ORDER BY ordinal
                """,
                (self._kb_id, doc_id),
            ).fetchall()
        return [(int(ordinal), str(text)) for ordinal, text in rows]

    def graph_passages(self, doc_id: str) -> GraphPassages:
        """Load the indexed groups in a single read, without vectors."""
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT ordinal, text, meta_json FROM {_TABLE} "
                "WHERE kb_id = %s AND doc_id = %s ORDER BY ordinal",
                (self._kb_id, doc_id),
            ).fetchall()
        return graph_passages(rows)

    def graph_passage_counts(self) -> dict[str, int]:
        """Graph totals for the dashboard, without loading document text."""
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT doc_id, meta_json FROM {_TABLE} WHERE kb_id = %s AND ordinal = 0",
                (self._kb_id,),
            ).fetchall()
        return graph_counts(rows)

    def first_chunk_texts(self) -> dict[str, str]:
        """Return the first stored slice for every document in this knowledge base."""
        with self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT doc_id, text FROM {_TABLE}
                WHERE kb_id = %s AND ordinal = 0
                """,
                (self._kb_id,),
            ).fetchall()
        return {str(doc_id): str(text) for doc_id, text in rows}

    def read_doc_chunks(self, doc_id: str) -> list[tuple[str, list[float], dict[str, object]]]:
        """Return one document's chunks as ``(text, embedding, metadata)``, in order."""
        with self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT text, embedding::text, meta_json FROM {_TABLE}
                WHERE kb_id = %s AND doc_id = %s
                ORDER BY ordinal
                """,
                (self._kb_id, doc_id),
            ).fetchall()
        chunks: list[tuple[str, list[float], dict[str, object]]] = []
        for text, embedding, meta_json in rows:
            decoded = json.loads(meta_json) if isinstance(meta_json, str) else meta_json
            chunks.append(
                (
                    str(text),
                    [float(value) for value in json.loads(embedding)],
                    decoded if isinstance(decoded, dict) else {},
                )
            )
        return chunks

    def delete_doc(self, doc_id: str) -> None:
        with self._connect() as conn:
            conn.execute(
                f"DELETE FROM {_TABLE} WHERE kb_id = %s AND doc_id = %s",
                (self._kb_id, doc_id),
            )
            conn.commit()

    def delete_kb(self) -> None:
        with self._connect() as conn:
            conn.execute(
                f"DELETE FROM {_TABLE} WHERE kb_id = %s",
                (self._kb_id,),
            )
            conn.commit()

    def search_keyword(
        self, query: str, k: int, *, doc_ids: Collection[str] | None = None
    ) -> list[Hit]:
        """Combine an OR query for words with literal CJK and identifier matches."""
        if k <= 0 or (doc_ids is not None and not doc_ids):
            return []
        terms = keyword_terms(query)
        if not terms:
            return []
        # Only alphanumeric words enter the tsquery grammar. Keep punctuation
        # in identifiers literal and count CJK terms even when English matches.
        words = []
        literals = []
        for term in terms:
            if term.isascii() and term.isalnum():
                words.append(term)
            else:
                literals.append(term.lower())
        doc_filter = "" if doc_ids is None else "AND c.doc_id = ANY(%s)"
        params: list[object] = [literals, " | ".join(words) or None, self._kb_id]
        if doc_ids is not None:
            params.append(list(doc_ids))
        params.extend([k, self._kb_id])

        group = "COALESCE(c.meta_json->>'semantic_group', c.ordinal::text)"
        sql = f"""
            WITH matches AS (
                SELECT c.chunk_id, c.doc_id, c.ordinal, {group} AS grp,
                       literal.hits + CASE WHEN q.words IS NULL THEN 0
                           ELSE ts_rank_cd(to_tsvector('simple', c.text), q.words) END AS score
                FROM {_TABLE} c
                CROSS JOIN LATERAL (
                    SELECT COUNT(*) AS hits FROM unnest(%s::text[]) AS t(term)
                    WHERE strpos(lower(c.text), t.term) > 0
                ) literal
                CROSS JOIN to_tsquery('simple', %s) AS q(words)
                WHERE c.kb_id = %s {doc_filter}
                  AND (literal.hits > 0 OR
                       (q.words IS NOT NULL AND to_tsvector('simple', c.text) @@ q.words))
            ), winners AS (
                SELECT doc_id, grp FROM matches
                GROUP BY doc_id, grp ORDER BY MAX(score) DESC, doc_id, MIN(ordinal) LIMIT %s
            )
            SELECT c.chunk_id, c.doc_id, c.ordinal, c.text, c.meta_json, COALESCE(m.score, 0)
            FROM winners w JOIN {_TABLE} c ON c.doc_id = w.doc_id AND {group} = w.grp
            LEFT JOIN matches m ON m.chunk_id = c.chunk_id
            WHERE c.kb_id = %s
        """
        with self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return rank_index_rows(rows, k)

    def search(
        self, query_vec: Sequence[float], k: int, *, doc_ids: Collection[str] | None = None
    ) -> list[Hit]:
        if k <= 0 or (doc_ids is not None and not doc_ids):
            return []
        query = [float(value) for value in query_vec]
        norm_squared = sum(value * value for value in query)
        if not math.isfinite(norm_squared) or norm_squared == 0:
            return []
        literal = _vector_literal(query)
        doc_filter = "" if doc_ids is None else "AND doc_id = ANY(%s)"
        params: list[object] = [literal, self._kb_id, len(query)]
        if doc_ids is not None:
            params.append(list(doc_ids))
        params.append(k)
        # Apply LIMIT to groups, not individual chunks. Read all winning members
        # in one snapshot and never transfer vectors to the application.
        # Zero vectors yield NaN, which sorts above every valid cosine distance.
        with self._connect() as conn:
            rows = conn.execute(
                f"""
                WITH eligible AS NOT MATERIALIZED (
                    SELECT *, embedding <=> %s::vector AS distance FROM {_TABLE}
                    WHERE kb_id = %s AND vector_dims(embedding) = %s {doc_filter}
                ), nearest AS (
                    SELECT doc_id, COALESCE(meta_json->>'semantic_group', ordinal::text) AS grp,
                           MIN(distance) AS best_distance
                    FROM eligible
                    GROUP BY doc_id, grp
                    HAVING MIN(distance) <= 2.0
                    ORDER BY best_distance, doc_id, MIN(ordinal)
                    LIMIT %s
                )
                SELECT c.chunk_id, c.doc_id, c.ordinal, c.text, c.meta_json,
                       1 - c.distance AS score
                FROM eligible c JOIN nearest n
                  ON c.doc_id = n.doc_id
                 AND COALESCE(c.meta_json->>'semantic_group', c.ordinal::text) = n.grp
                """,
                params,
            ).fetchall()
        return rank_index_rows((row for row in rows if math.isfinite(row[-1])), k)
