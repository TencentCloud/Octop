"""Entity and relation rows extracted from knowledge-base chunks.

The graph is derived index data, stored next to the vector index: a
``graph.sqlite`` sidecar per knowledge base, or ``public.knowledge_graph_*``
tables when the control plane is PostgreSQL. Per-chunk rows are authoritative.
Each write recomputes only the affected merged entities and edges in the same
transaction, so a read need not merge every mention of a popular entity.

Each chunk's extraction is also kept by the hash of its text as soon as the
model answers. A build that is interrupted, retried or rerun after a reindex
looks there first, so no passage is paid for twice.
"""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import threading
from collections import Counter
from collections.abc import Callable, Iterable, Iterator, Sequence
from contextlib import closing, contextmanager
from dataclasses import dataclass, field, replace
from itertools import batched, groupby
from pathlib import Path
from typing import Any

from octop.config import DatabaseConfig
from octop.infra.db.file_store import _is_undefined_table, _pg_raw_connection
from octop.infra.utils.paths import PathLayout

STATUS_PENDING = "pending"
STATUS_PROCESSING = "processing"
STATUS_READY = "ready"
STATUS_FAILED = "failed"

_IN_BATCH = 400
# Three binds per key. Larger VALUES lists can make SQLite build a transient
# index over the whole relation table instead of probing the persisted index.
_EDGE_BATCH = 100
_EdgeKey = tuple[str, str, str]
_EDGE_COLUMNS = "source_key, target_key, label"


def passage_digest(text: str) -> str:
    """Identity of a passage's text, used to reuse its extraction."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def entity_key(name: str) -> str:
    """Normalized identity of an entity name (case and spacing insensitive)."""
    return " ".join(str(name or "").split()).casefold()


@dataclass(frozen=True)
class ChunkEntity:
    name: str
    type: str = ""
    description: str = ""


@dataclass(frozen=True)
class ChunkRelation:
    source: str
    target: str
    label: str
    description: str = ""
    strength: float = 5.0


@dataclass(frozen=True)
class ChunkGraph:
    """What one chunk contributed."""

    ordinal: int
    entities: tuple[ChunkEntity, ...] = ()
    relations: tuple[ChunkRelation, ...] = ()
    digest: str = ""
    """:func:`passage_digest` of the chunk's text; empty when it is not cached."""


def _encode_chunk(chunk: ChunkGraph) -> str:
    return json.dumps(
        {
            "entities": [[item.name, item.type, item.description] for item in chunk.entities],
            "relations": [
                [item.source, item.target, item.label, item.description, item.strength]
                for item in chunk.relations
            ],
        },
        ensure_ascii=False,
    )


def _decode_chunk(payload: str, digest: str) -> ChunkGraph:
    decoded = json.loads(payload)
    return ChunkGraph(
        ordinal=0,
        entities=tuple(ChunkEntity(*item) for item in decoded["entities"]),
        relations=tuple(ChunkRelation(*item) for item in decoded["relations"]),
        digest=digest,
    )


@dataclass(frozen=True)
class GraphEntity:
    key: str
    name: str
    type: str
    description: str
    mentions: int


@dataclass(frozen=True)
class GraphRelation:
    source: str
    target: str
    label: str
    description: str
    weight: float
    chunks: tuple[tuple[str, int], ...] = field(default=())


@dataclass(frozen=True)
class GraphDocumentState:
    status: str
    error: str = ""


class KnowledgeGraphStore:
    """Graph rows of one knowledge base. Subclasses supply the connection."""

    _entities = "knowledge_graph_entities"
    _relations = "knowledge_graph_relations"
    _documents = "knowledge_graph_documents"
    _chunks = "knowledge_graph_chunks"
    _entity_agg = "knowledge_graph_entity_agg"
    _edge_agg = "knowledge_graph_edge_agg"
    _stats = "knowledge_graph_stats"
    _mark = "?"
    _row_order = "rowid"
    # SQLite can otherwise reorder a tiny key set behind a scan of the entire KB.
    _detail_join = "CROSS JOIN"
    _edge_order = "weight DESC, source_key, target_key, label"

    def __init__(self, kb_id: str) -> None:
        self._kb_id = kb_id
        self._read = threading.local()

    # -- connection plumbing -------------------------------------------------

    @contextmanager
    def _session(self, *, write: bool = True) -> Iterator[Any]:
        raise NotImplementedError

    def _present(self) -> bool:
        """False when nothing was ever written, so reads can skip the storage."""
        return True

    def _prepare(self, conn: Any) -> None:
        for statement in (
            f"""
            CREATE TABLE IF NOT EXISTS {self._entities} (
                kb_id TEXT NOT NULL,
                doc_id TEXT NOT NULL,
                ordinal INTEGER NOT NULL,
                name_key TEXT NOT NULL,
                name TEXT NOT NULL,
                type TEXT NOT NULL DEFAULT '',
                description TEXT NOT NULL DEFAULT '',
                PRIMARY KEY (kb_id, doc_id, ordinal, name_key)
            )
            """,
            f"""
            CREATE INDEX IF NOT EXISTS idx_knowledge_graph_entities_key
            ON {self._entities} (kb_id, name_key)
            """,
            f"""
            CREATE TABLE IF NOT EXISTS {self._relations} (
                kb_id TEXT NOT NULL,
                doc_id TEXT NOT NULL,
                ordinal INTEGER NOT NULL,
                source_key TEXT NOT NULL,
                target_key TEXT NOT NULL,
                label TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                strength REAL NOT NULL DEFAULT 5,
                PRIMARY KEY (kb_id, doc_id, ordinal, source_key, target_key, label)
            )
            """,
            f"""
            CREATE INDEX IF NOT EXISTS idx_knowledge_graph_relations_source
            ON {self._relations} (kb_id, source_key)
            """,
            f"""
            CREATE INDEX IF NOT EXISTS idx_knowledge_graph_relations_target
            ON {self._relations} (kb_id, target_key)
            """,
            f"""
            CREATE INDEX IF NOT EXISTS idx_knowledge_graph_relation_key
            ON {self._relations} (kb_id, source_key, target_key, label, doc_id, ordinal)
            """,
            f"""
            CREATE TABLE IF NOT EXISTS {self._documents} (
                kb_id TEXT NOT NULL,
                doc_id TEXT NOT NULL,
                status TEXT NOT NULL,
                error TEXT NOT NULL DEFAULT '',
                PRIMARY KEY (kb_id, doc_id)
            )
            """,
            f"""
            CREATE TABLE IF NOT EXISTS {self._chunks} (
                kb_id TEXT NOT NULL,
                doc_id TEXT NOT NULL,
                ordinal INTEGER NOT NULL,
                digest TEXT NOT NULL,
                payload TEXT NOT NULL,
                PRIMARY KEY (kb_id, doc_id, ordinal)
            )
            """,
            f"""
            CREATE INDEX IF NOT EXISTS idx_knowledge_graph_chunks_digest
            ON {self._chunks} (kb_id, digest)
            """,
        ):
            conn.execute(statement)
        self._prepare_aggregates(conn)

    def _prepare_aggregates(self, conn: Any, *, temporary: bool = False) -> None:
        create = "CREATE TEMP TABLE" if temporary else "CREATE TABLE"
        # PostgreSQL REAL is single precision. Preserve Python's sums of detail strengths.
        weight_type = "REAL" if self._mark == "?" else "DOUBLE PRECISION"
        for statement in (
            f"""
            {create} IF NOT EXISTS {self._entity_agg} (
                kb_id TEXT NOT NULL,
                name_key TEXT NOT NULL,
                name TEXT NOT NULL,
                type TEXT NOT NULL DEFAULT '',
                description TEXT NOT NULL DEFAULT '',
                mentions INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (kb_id, name_key)
            )
            """,
            f"""
            {create} IF NOT EXISTS {self._edge_agg} (
                kb_id TEXT NOT NULL,
                source_key TEXT NOT NULL,
                target_key TEXT NOT NULL,
                label TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                weight {weight_type} NOT NULL DEFAULT 0,
                mention_count INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (kb_id, source_key, target_key, label)
            )
            """,
            f"""
            {create} IF NOT EXISTS {self._stats} (
                kb_id TEXT PRIMARY KEY,
                entity_count INTEGER NOT NULL DEFAULT 0,
                edge_count INTEGER NOT NULL DEFAULT 0
            )
            """,
        ):
            conn.execute(statement)
        if not temporary:
            for name, table, columns in (
                ("entities_rank", self._entity_agg, "mentions DESC, name_key"),
                ("edges_source", self._edge_agg, "source_key, weight DESC"),
                ("edges_target", self._edge_agg, "target_key, weight DESC"),
            ):
                conn.execute(
                    f"CREATE INDEX IF NOT EXISTS idx_knowledge_graph_{name} "
                    f"ON {table} (kb_id, {columns})"
                )

    @contextmanager
    def read_session(self) -> Iterator[Any]:
        """Share a connection across nested synchronous reads on this thread only."""
        if hasattr(self._read, "conn"):
            yield self._read.conn
            return
        if not self._present():
            yield None
            return
        with self._session(write=False) as conn:
            self._read.conn = conn
            try:
                counts = self._read_counts()
                if counts is None and self.exists():
                    self._backfill(conn)
                    counts = self._read_counts()
                self._read.counts = counts or (0, 0)
                yield conn
            finally:
                self._read.__dict__.clear()

    def _sql(self, statement: str) -> str:
        if self._mark == "?":
            return statement
        # psycopg reads a bare % as a placeholder, so literal ones are doubled.
        return statement.replace("%", "%%").replace("?", self._mark)

    def _fetch(self, statement: str, params: Sequence[object] = ()) -> list[tuple[Any, ...]]:
        with self.read_session() as conn:
            if conn is None:
                return []
            try:
                rows = conn.execute(self._sql(statement), tuple(params)).fetchall()
            except Exception as exc:
                # A first build can have created the file but not yet created the tables.
                if isinstance(exc, sqlite3.OperationalError) and str(exc).startswith(
                    "no such table:"
                ):
                    return []
                if _is_undefined_table(exc):
                    conn.rollback()
                    return []
                raise
        # PostgresPool rows iterate over column names, unlike plain psycopg tuples.
        return [tuple(row[i] for i in range(len(row))) for row in rows]

    def _read_counts(self) -> tuple[int, int] | None:
        rows = self._fetch(
            f"SELECT entity_count, edge_count FROM {self._stats} WHERE kb_id = ?",
            (self._kb_id,),
        )
        return (int(rows[0][0]), int(rows[0][1])) if rows else None

    def _fetch_in(self, statement: str, keys: Sequence[str]) -> list[tuple[Any, ...]]:
        """Run *statement* once per batch of keys; ``{keys}`` expands to placeholders."""
        rows: list[tuple[Any, ...]] = []
        for batch in batched(dict.fromkeys(keys), _IN_BATCH):
            marks = ",".join("?" for _ in batch)
            rows.extend(self._fetch(statement.replace("{keys}", marks), (self._kb_id, *batch)))
        return rows

    # -- materialization -----------------------------------------------------

    def _backfill(self, conn: Any) -> None:
        raise NotImplementedError

    def _lock_aggregates(self, conn: Any) -> None:
        """SQLite serializes writers natively. PostgreSQL locks each KB independently."""

    def _ensure_aggregates(self, conn: Any) -> None:
        """The stats row is also the completion marker for a one-time legacy upgrade."""
        self._lock_aggregates(conn)
        result = conn.execute(
            self._sql(f"INSERT INTO {self._stats}(kb_id) VALUES (?) ON CONFLICT DO NOTHING"),
            (self._kb_id,),
        )
        if result.rowcount:
            self._rebuild_aggregates(conn)

    def _rebuild_aggregates(self, conn: Any) -> None:
        for table in (self._entity_agg, self._edge_agg):
            conn.execute(self._sql(f"DELETE FROM {table} WHERE kb_id = ?"), (self._kb_id,))
        self._insert_aggregates(
            conn, entities=self._merge_entities(conn), edges=self._merge_edges(conn)
        )

    def _merge_entities(
        self, conn: Any, keys: Sequence[str] | None = None
    ) -> Iterator[tuple[Any, ...]]:
        sql = f"SELECT name_key, name, type, description FROM {self._entities} WHERE kb_id = ?"
        if keys:
            sql += " AND name_key IN (" + ",".join("?" for _ in keys) + ")"
        rows = conn.execute(
            self._sql(f"{sql} ORDER BY name_key, {self._row_order}"),
            (self._kb_id, *(keys or ())),
        )
        for key, group in groupby(rows, lambda row: row[0]):
            names: Counter[str] = Counter()
            types: Counter[str] = Counter()
            description = ""
            for row in group:
                names[row[1]] += 1
                if row[2]:
                    types[row[2]] += 1
                if len(row[3]) > len(description):
                    description = row[3]
            yield (
                self._kb_id,
                key,
                _most_common(names),
                _most_common(types) if types else "",
                description,
                names.total(),
            )

    def _edge_details(
        self, columns: str, keys: Sequence[_EdgeKey] | None
    ) -> tuple[str, tuple[object, ...]]:
        # Join against exact triples so refreshing one edge never pulls in a whole hub.
        sql = f"SELECT {_EDGE_COLUMNS}, {columns} FROM "
        params: tuple[object, ...] = ()
        if keys:
            marks = ",".join("(?,?,?)" for _ in keys)
            sql = (
                f"WITH wanted({_EDGE_COLUMNS}) AS (VALUES {marks}) "
                f"{sql}wanted {self._detail_join} {self._relations} AS r USING ({_EDGE_COLUMNS})"
            )
            params = tuple(part for key in keys for part in key)
        else:
            sql += f"{self._relations} AS r"
        sql += f" WHERE r.kb_id = ? ORDER BY {_EDGE_COLUMNS}, r.{self._row_order}"
        return sql, (*params, self._kb_id)

    def _merge_edges(
        self, conn: Any, keys: Sequence[_EdgeKey] | None = None
    ) -> Iterator[tuple[Any, ...]]:
        sql, params = self._edge_details("description, strength", keys)
        rows = conn.execute(self._sql(sql), params)
        # The detail PK already deduplicates (doc_id, ordinal) for each triple.
        for key, group in groupby(rows, lambda row: (row[0], row[1], row[2])):
            weight = 0.0
            count = 0
            description = ""
            for row in group:
                weight += float(row[4])
                count += 1
                if len(row[3]) > len(description):
                    description = row[3]
            yield (self._kb_id, *key, description, weight, count)

    def _insert_aggregates(
        self,
        conn: Any,
        *,
        entities: Iterable[tuple[Any, ...]] = (),
        edges: Iterable[tuple[Any, ...]] = (),
        old_entities: int = 0,
        old_edges: int = 0,
    ) -> None:
        # Stream legacy upgrades in bounded batches. Only count rows actually
        # inserted and removed, never approximate metadata from count deltas.
        cursor = conn.cursor()
        entity_delta, edge_delta = -old_entities, -old_edges
        for batch in batched(entities, _IN_BATCH):
            cursor.executemany(
                self._sql(
                    f"INSERT INTO {self._entity_agg} "
                    "(kb_id, name_key, name, type, description, mentions) "
                    "VALUES (?, ?, ?, ?, ?, ?)"
                ),
                batch,
            )
            entity_delta += len(batch)
        for batch in batched(edges, _IN_BATCH):
            cursor.executemany(
                self._sql(
                    f"INSERT INTO {self._edge_agg} "
                    f"(kb_id, {_EDGE_COLUMNS}, description, weight, mention_count) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?)"
                ),
                batch,
            )
            edge_delta += len(batch)
        if entity_delta or edge_delta:
            conn.execute(
                self._sql(
                    f"UPDATE {self._stats} SET entity_count = entity_count + ?, "
                    "edge_count = edge_count + ? WHERE kb_id = ?"
                ),
                (entity_delta, edge_delta, self._kb_id),
            )

    @contextmanager
    def _replace_facts(
        self,
        doc_ids: Sequence[str],
        *,
        new_names: Iterable[str] = (),
        new_edges: Iterable[_EdgeKey] = (),
    ) -> Iterator[Any]:
        """Refresh the union of deleted and incoming keys once, in the caller's transaction."""
        with self._session() as conn:
            self._ensure_aggregates(conn)
            names = set(new_names)
            triples = set(new_edges)
            for batch in batched(doc_ids, _IN_BATCH):
                marks = ",".join("?" for _ in batch)
                where = f"WHERE kb_id = ? AND doc_id IN ({marks})"
                params = (self._kb_id, *batch)
                names.update(
                    row[0]
                    for row in conn.execute(
                        self._sql(f"DELETE FROM {self._entities} {where} RETURNING name_key"),
                        params,
                    )
                )
                triples.update(
                    (row[0], row[1], row[2])
                    for row in conn.execute(
                        self._sql(
                            f"DELETE FROM {self._relations} {where} RETURNING {_EDGE_COLUMNS}"
                        ),
                        params,
                    )
                )
            yield conn

            cursor = conn.cursor()
            for keys in batched(names, _IN_BATCH):
                marks = ",".join("?" for _ in keys)
                cursor.execute(
                    self._sql(
                        f"DELETE FROM {self._entity_agg} WHERE kb_id = ? AND name_key IN ({marks})"
                    ),
                    (self._kb_id, *keys),
                )
                self._insert_aggregates(
                    conn, entities=self._merge_entities(conn, keys), old_entities=cursor.rowcount
                )
            for edge_keys in batched(triples, _EDGE_BATCH):
                cursor.executemany(
                    self._sql(
                        f"DELETE FROM {self._edge_agg} WHERE kb_id = ? "
                        "AND source_key = ? AND target_key = ? AND label = ?"
                    ),
                    [(self._kb_id, *key) for key in edge_keys],
                )
                self._insert_aggregates(
                    conn, edges=self._merge_edges(conn, edge_keys), old_edges=cursor.rowcount
                )

    # -- writes --------------------------------------------------------------

    def _set_state(self, conn: Any, doc_id: str, status: str, error: str) -> None:
        conn.execute(
            self._sql(
                f"INSERT INTO {self._documents}(kb_id, doc_id, status, error) VALUES (?, ?, ?, ?) "
                "ON CONFLICT (kb_id, doc_id) DO UPDATE SET status=excluded.status, error=excluded.error"
            ),
            (self._kb_id, doc_id, status, error),
        )

    def replace_document(
        self,
        doc_id: str,
        chunks: Sequence[ChunkGraph],
        *,
        error: str = "",
        source_ordinal: Callable[[int, str], int] | None = None,
    ) -> None:
        """Keep cache slots per graph passage, but facts keyed to retrieval windows."""
        entity_rows: dict[tuple[int, str], tuple[object, ...]] = {}
        relation_rows: dict[tuple[int, str, str, str], tuple[object, ...]] = {}
        for chunk in chunks:
            for entity in chunk.entities:
                key = entity_key(entity.name)
                if key:
                    ordinal = (
                        source_ordinal(chunk.ordinal, entity.name)
                        if source_ordinal
                        else chunk.ordinal
                    )
                    entity_rows.setdefault(
                        (ordinal, key),
                        (
                            self._kb_id,
                            doc_id,
                            ordinal,
                            key,
                            " ".join(entity.name.split()),
                            entity.type,
                            entity.description,
                        ),
                    )
            for relation in chunk.relations:
                source, target = entity_key(relation.source), entity_key(relation.target)
                if not source or not target or source == target or not relation.label:
                    continue
                ordinal = (
                    source_ordinal(chunk.ordinal, relation.source)
                    if source_ordinal
                    else chunk.ordinal
                )
                relation_rows.setdefault(
                    (ordinal, source, target, relation.label),
                    (
                        self._kb_id,
                        doc_id,
                        ordinal,
                        source,
                        target,
                        relation.label,
                        relation.description,
                        float(relation.strength),
                    ),
                )
        cached_rows = [
            (self._kb_id, doc_id, chunk.ordinal, chunk.digest, _encode_chunk(chunk))
            for chunk in chunks
            if chunk.digest
        ]
        with self._replace_facts(
            [doc_id],
            new_names=(key for _, key in entity_rows),
            new_edges=((source, target, label) for _, source, target, label in relation_rows),
        ) as conn:
            self._delete_cached(conn, doc_id)
            cursor = conn.cursor()
            if cached_rows:
                cursor.executemany(
                    self._sql(
                        f"INSERT INTO {self._chunks}(kb_id, doc_id, ordinal, digest, payload) "
                        "VALUES (?, ?, ?, ?, ?)"
                    ),
                    cached_rows,
                )
            if entity_rows:
                cursor.executemany(
                    self._sql(
                        f"INSERT INTO {self._entities}"
                        "(kb_id, doc_id, ordinal, name_key, name, type, description) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?)"
                    ),
                    list(entity_rows.values()),
                )
            if relation_rows:
                cursor.executemany(
                    self._sql(
                        f"INSERT INTO {self._relations}"
                        "(kb_id, doc_id, ordinal, source_key, target_key, label, "
                        "description, strength) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
                    ),
                    list(relation_rows.values()),
                )
            self._set_state(conn, doc_id, STATUS_READY, error)

    def save_chunk(self, doc_id: str, chunk: ChunkGraph) -> None:
        """Keep one chunk's extraction the moment it arrives, before the document is done."""
        with self._session() as conn:
            conn.execute(
                self._sql(
                    f"DELETE FROM {self._chunks} WHERE kb_id = ? AND doc_id = ? AND ordinal = ?"
                ),
                (self._kb_id, doc_id, chunk.ordinal),
            )
            conn.execute(
                self._sql(
                    f"INSERT INTO {self._chunks}(kb_id, doc_id, ordinal, digest, payload) "
                    "VALUES (?, ?, ?, ?, ?)"
                ),
                (self._kb_id, doc_id, chunk.ordinal, chunk.digest, _encode_chunk(chunk)),
            )

    def _delete_cached(self, conn: Any, doc_id: str) -> None:
        conn.execute(
            self._sql(f"DELETE FROM {self._chunks} WHERE kb_id = ? AND doc_id = ?"),
            (self._kb_id, doc_id),
        )

    def mark_document(self, doc_id: str, status: str, *, error: str = "") -> None:
        """Record a document's graph state; anything but ``ready`` drops its rows.

        Cached chunk extractions stay, so the next build of the document reuses them.
        """
        with self._replace_facts([] if status == STATUS_READY else [doc_id]) as conn:
            self._set_state(conn, doc_id, status, error)

    def mark_documents_pending(
        self, doc_ids: Sequence[str], stale_doc_ids: Sequence[str] = ()
    ) -> None:
        """Queue a build atomically, retaining cached passages only for current documents."""
        if not doc_ids and not stale_doc_ids:
            return
        with self._replace_facts([*doc_ids, *stale_doc_ids]) as conn:
            for batch in batched(stale_doc_ids, _IN_BATCH):
                marks = ",".join("?" for _ in batch)
                for table in (self._documents, self._chunks):
                    conn.execute(
                        self._sql(f"DELETE FROM {table} WHERE kb_id = ? AND doc_id IN ({marks})"),
                        (self._kb_id, *batch),
                    )
            if doc_ids:
                conn.cursor().executemany(
                    self._sql(
                        f"INSERT INTO {self._documents}(kb_id, doc_id, status) VALUES (?, ?, ?) "
                        "ON CONFLICT (kb_id, doc_id) DO UPDATE SET status=excluded.status, error=''"
                    ),
                    [(self._kb_id, doc_id, STATUS_PENDING) for doc_id in doc_ids],
                )

    def delete_document(self, doc_id: str) -> None:
        if self._present():
            self.mark_documents_pending([], [doc_id])

    def clear(self) -> None:
        """Drop the whole graph of this knowledge base."""
        if not self._present():
            return
        with self._session() as conn:
            self._lock_aggregates(conn)
            for table in (
                self._stats,
                self._entity_agg,
                self._edge_agg,
                self._entities,
                self._relations,
                self._documents,
                self._chunks,
            ):
                conn.execute(self._sql(f"DELETE FROM {table} WHERE kb_id = ?"), (self._kb_id,))

    # -- reads ---------------------------------------------------------------

    def document_states(self) -> dict[str, GraphDocumentState]:
        rows = self._fetch(
            f"SELECT doc_id, status, error FROM {self._documents} WHERE kb_id = ?",
            (self._kb_id,),
        )
        return {
            str(doc_id): GraphDocumentState(str(status), str(error or ""))
            for doc_id, status, error in rows
        }

    def cached_chunks(self, digests: Sequence[str]) -> dict[str, ChunkGraph]:
        """Earlier extractions of passages with these texts, from any document."""
        rows = self._fetch_in(
            f"SELECT digest, payload FROM {self._chunks} WHERE kb_id = ? AND digest IN ({{keys}})",
            digests,
        )
        return {str(digest): _decode_chunk(str(payload), str(digest)) for digest, payload in rows}

    def cached_counts(self) -> dict[str, int]:
        """Number of extracted passages kept per document."""
        rows = self._fetch(
            f"SELECT doc_id, COUNT(*) FROM {self._chunks} WHERE kb_id = ? GROUP BY doc_id",
            (self._kb_id,),
        )
        return {str(doc_id): int(count) for doc_id, count in rows}

    def exists(self) -> bool:
        """True once a graph was built here (even if every document later left it)."""
        rows = self._fetch(
            f"SELECT 1 FROM {self._documents} WHERE kb_id = ? LIMIT 1", (self._kb_id,)
        )
        return bool(rows)

    def counts(self) -> tuple[int, int]:
        """Return ``(entities, relations)`` after merging by name."""
        with self.read_session() as conn:
            if conn is None:
                return 0, 0
            entities, edges = self._read.counts
            return entities, edges

    def top_entity_keys(self, limit: int, *, search: str = "") -> list[str]:
        """Most-mentioned entity keys, optionally filtered by a name fragment."""
        if limit <= 0:
            return []
        params: list[object] = [self._kb_id]
        where = ""
        fragment = entity_key(search)
        if fragment:
            escaped = fragment.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            where = " AND name_key LIKE ? ESCAPE '\\'"
            params.append(f"%{escaped}%")
        params.append(limit)
        rows = self._fetch(
            f"SELECT name_key FROM {self._entity_agg} "
            f"WHERE kb_id = ?{where} "
            "ORDER BY mentions DESC, name_key LIMIT ?",
            params,
        )
        return [str(row[0]) for row in rows]

    def match_keys(self, text: str) -> list[str]:
        """Entity keys whose name occurs inside *text* (a user query)."""
        haystack = entity_key(text)
        if not haystack:
            return []
        rows = self._fetch(
            f"SELECT name_key FROM {self._entity_agg} "
            "WHERE kb_id = ? AND ? LIKE '%' || name_key || '%' ORDER BY name_key",
            (self._kb_id, haystack),
        )
        # LIKE treats % and _ inside a name as wildcards; confirm the literal match here.
        return [str(row[0]) for row in rows if str(row[0]) in haystack]

    def entities(self, keys: Sequence[str]) -> dict[str, GraphEntity]:
        """One materialized row per normalized name."""
        rows = self._fetch_in(
            f"SELECT name_key, name, type, description, mentions FROM {self._entity_agg} "
            "WHERE kb_id = ? AND name_key IN ({keys})",
            keys,
        )
        return {row[0]: GraphEntity(*row) for row in rows}

    def relations_among(self, keys: Sequence[str]) -> list[GraphRelation]:
        """Keep both endpoints in SQL, including pairs spanning two batches."""
        batches = list(batched(dict.fromkeys(keys), _IN_BATCH))
        relations: list[GraphRelation] = []
        for sources in batches:
            for targets in batches:
                rows = self._fetch(
                    f"SELECT {_EDGE_COLUMNS}, description, weight FROM {self._edge_agg} "
                    "WHERE kb_id = ? "
                    f"AND source_key IN ({','.join('?' for _ in sources)}) "
                    f"AND target_key IN ({','.join('?' for _ in targets)}) "
                    f"ORDER BY {self._edge_order}",
                    (self._kb_id, *sources, *targets),
                )
                relations.extend(GraphRelation(*row) for row in rows)
        if len(batches) > 1:
            relations.sort(key=_relation_order)
        return relations

    def _incident_sql(self, keys: Sequence[str], *, descriptions: bool) -> tuple[str, list[object]]:
        # Separate branches use the two endpoint indexes even without ANALYZE.
        # Assign edges with both endpoints in the batch to the first branch only.
        marks = ",".join("?" for _ in keys)
        columns = (
            f"{_EDGE_COLUMNS}, description, weight" if descriptions else f"{_EDGE_COLUMNS}, weight"
        )
        select = f"SELECT {columns} FROM {self._edge_agg} WHERE kb_id = ? AND "
        return (
            f"{select}source_key IN ({marks}) UNION ALL "
            f"{select}target_key IN ({marks}) AND source_key NOT IN ({marks})",
            [self._kb_id, *keys, self._kb_id, *keys, *keys],
        )

    def relations_of(
        self, keys: Sequence[str], *, limit: int | None = None, include_chunks: bool = False
    ) -> list[GraphRelation]:
        """Rank merged incident edges first, then fetch only requested citations."""
        if not keys or (limit is not None and limit <= 0):
            return []
        edges: dict[_EdgeKey, GraphRelation] = {}
        batches = list(batched(dict.fromkeys(keys), _EDGE_BATCH))
        for batch in batches:
            incident, params = self._incident_sql(batch, descriptions=True)
            sql = f"SELECT * FROM ({incident}) AS edges ORDER BY {self._edge_order}"
            if limit is not None:
                sql += " LIMIT ?"
                params.append(limit)
            for row in self._fetch(sql, params):
                edges[(row[0], row[1], row[2])] = GraphRelation(*row)
        selected = list(edges.values())
        if len(batches) > 1:
            selected = sorted(selected, key=_relation_order)[:limit]
        return self.with_chunks(selected) if include_chunks else selected

    def with_chunks(self, selected: Sequence[GraphRelation]) -> list[GraphRelation]:
        """Attach detail references to an already ranked, bounded set of edges."""
        refs: dict[_EdgeKey, list[tuple[str, int]]] = {}
        for group in batched(selected, _EDGE_BATCH):
            edge_keys = [(item.source, item.target, item.label) for item in group]
            sql, args = self._edge_details("doc_id, ordinal", edge_keys)
            for source, target, label, doc_id, ordinal in self._fetch(sql, args):
                refs.setdefault((source, target, label), []).append((doc_id, ordinal))
        return [
            replace(item, chunks=tuple(refs.get((item.source, item.target, item.label), ())))
            for item in selected
        ]

    def relation_chunks(self, seeds: Sequence[str]) -> list[tuple[str, int]]:
        """Direct citations for query seeds, including those beyond the fact budget."""
        incident, params = self._incident_sql(seeds, descriptions=False)
        rows = self._fetch(
            f"SELECT r.doc_id, r.ordinal FROM ({incident}) AS edges "
            f"{self._detail_join} {self._relations} r USING ({_EDGE_COLUMNS}) "
            f"WHERE r.kb_id = ? ORDER BY {self._edge_order}, r.{self._row_order}",
            (*params, self._kb_id),
        )
        return [(doc_id, ordinal) for doc_id, ordinal in rows]

    def entity_chunks(self, key: str, *, limit: int = 20) -> list[tuple[str, int]]:
        """Chunks that mention one entity, in document order."""
        rows = self._fetch(
            f"SELECT doc_id, ordinal FROM {self._entities} "
            "WHERE kb_id = ? AND name_key = ? ORDER BY doc_id, ordinal LIMIT ?",
            (self._kb_id, key, limit),
        )
        return [(str(doc_id), int(ordinal)) for doc_id, ordinal in rows]


def _relation_order(item: GraphRelation) -> tuple[float, str, str, str]:
    return -item.weight, item.source, item.target, item.label


def _most_common(counter: Counter[str]) -> str:
    # Ties resolve by name so the picked spelling does not depend on row order.
    return min(counter.items(), key=lambda item: (-item[1], item[0]))[0]


class SqliteKnowledgeGraphStore(KnowledgeGraphStore):
    """``graph.sqlite`` beside the knowledge base's vector index."""

    _prepared: dict[Path, tuple[int, int]] = {}
    _prepare_lock = threading.Lock()

    def __init__(self, kb_id: str) -> None:
        super().__init__(kb_id)
        self._path = PathLayout.from_env().knowledge_dir / kb_id / "graph.sqlite"

    @property
    def path(self) -> Path:
        return self._path

    def _present(self) -> bool:
        return self._path.is_file()

    @contextmanager
    def _session(self, *, write: bool = True) -> Iterator[Any]:
        if not write:
            uri = f"{self._path.resolve().as_uri()}?mode=ro"
            # Even mode=ro may create WAL side files on its first SELECT. A closed,
            # checkpointed graph on read-only media cannot create those files.
            if (
                not os.access(self._path.parent, os.W_OK)
                and not self._path.with_suffix(".sqlite-wal").exists()
            ):
                uri += "&immutable=1"
            with closing(sqlite3.connect(uri, uri=True, timeout=1.0)) as conn:
                yield conn
            return
        with closing(self._connect()) as conn, conn:
            yield conn

    def _backfill(self, conn: sqlite3.Connection) -> None:
        # Never write to the mode=ro connection. If the sidecar itself is read-only,
        # shadow the missing read model with connection-local TEMP tables instead.
        with self._prepare_lock:
            self._prepared.pop(self._path.resolve(), None)
        try:
            with self._session() as writer:
                self._ensure_aggregates(writer)
        except (PermissionError, sqlite3.OperationalError) as exc:
            if isinstance(exc, sqlite3.OperationalError) and not (
                "readonly" in str(exc) or "unable to open database file" in str(exc)
            ):
                raise
            self._prepare_aggregates(conn, temporary=True)
            self._ensure_aggregates(conn)

    def _connect(self) -> sqlite3.Connection:
        """Open a writable connection with the graph's WAL and busy-timeout settings."""
        self._path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self._path, timeout=30.0)
        try:
            path = self._path.resolve()
            with self._prepare_lock:
                stat = path.stat()
                identity = (stat.st_dev, stat.st_ino)
                if not stat.st_size or self._prepared.get(path) != identity:
                    conn.execute("PRAGMA journal_mode = WAL")
                    self._prepare(conn)
                    self._prepared[path] = identity
            conn.execute("PRAGMA synchronous = NORMAL")
            return conn
        except BaseException:
            conn.close()
            raise


class PgKnowledgeGraphStore(KnowledgeGraphStore):
    """``public.knowledge_graph_*`` tables shared by every knowledge base."""

    _entities = "public.knowledge_graph_entities"
    _relations = "public.knowledge_graph_relations"
    _documents = "public.knowledge_graph_documents"
    _chunks = "public.knowledge_graph_chunks"
    _entity_agg = "public.knowledge_graph_entity_agg"
    _edge_agg = "public.knowledge_graph_edge_agg"
    _stats = "public.knowledge_graph_stats"
    _mark = "%s"
    _row_order = "ctid"
    _detail_join = "JOIN"
    _edge_order = 'weight DESC, source_key COLLATE "C", target_key COLLATE "C", label COLLATE "C"'
    _prepared: set[bytes] = set()
    _prepare_lock = threading.Lock()

    def __init__(self, kb_id: str, database: DatabaseConfig, pool: Any = None) -> None:
        super().__init__(kb_id)
        self._database = database
        self._pool = pool
        self._checked = False

    @contextmanager
    def _session(self, *, write: bool = True) -> Iterator[Any]:
        with _pg_raw_connection(self._database, self._pool) as conn:
            if write:
                self._ensure_schema(conn)
            yield conn

    def _backfill(self, conn: Any) -> None:
        # Reuse the borrowed connection even when the pool has a single slot.
        self._checked = False
        self._ensure_schema(conn)
        self._ensure_aggregates(conn)

    def _lock_aggregates(self, conn: Any) -> None:
        # Serialize fact replacements, first backfill and clear for one KB, including
        # when its stats row does not exist yet. Chunk-cache writes need no lock.
        conn.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
            ("knowledge_graph:" + self._kb_id,),
        )

    def _ensure_schema(self, conn: Any) -> None:
        if self._checked:
            return
        # Do not retain the connection string (which can include a password).
        target = hashlib.sha256(self._database.postgresql_conninfo().encode()).digest()
        with self._prepare_lock:
            if target not in self._prepared or not self._tables_present(conn):
                self._prepare(conn)
                # Publish the schema before letting another writer use it.
                conn.commit()
                self._prepared.add(target)
            self._checked = True

    def _tables_present(self, conn: Any) -> bool:
        # A database can be recreated under the same URL between builds.
        tables = (
            self._entities,
            self._relations,
            self._documents,
            self._chunks,
            self._entity_agg,
            self._edge_agg,
            self._stats,
        )
        row = conn.execute(
            "SELECT " + ", ".join("to_regclass(%s)" for _ in tables), tables
        ).fetchone()
        return all(row[i] is not None for i in range(len(tables)))
