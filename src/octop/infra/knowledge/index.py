"""Per-knowledge-base SQLite sidecar vector and keyword index."""

from __future__ import annotations

import json
import math
import sqlite3
import struct
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass, replace
from pathlib import Path

from octop.infra.knowledge.segments import (
    GraphPassages,
    graph_counts,
    graph_passages,
    group_start,
    join_group,
)
from octop.infra.utils.paths import PathLayout


@dataclass(frozen=True)
class Hit:
    chunk_id: str
    doc_id: str
    ordinal: int
    text: str
    score: float
    metadata: dict[str, object]
    matched_text: str = ""


def rank_groups(hits: list[Hit], k: int) -> list[Hit]:
    """Score a group by its best member and return it once with that member's citation."""
    groups: dict[tuple[str, int], list[Hit]] = {}
    for hit in hits:
        key = (hit.doc_id, group_start(hit.ordinal, hit.metadata))
        groups.setdefault(key, []).append(hit)
    winners = [max(members, key=lambda h: (h.score, -h.ordinal)) for members in groups.values()]
    winners.sort(key=lambda h: (-h.score, h.doc_id, group_start(h.ordinal, h.metadata)))
    result = []
    for hit in winners[:k]:
        members = groups[hit.doc_id, group_start(hit.ordinal, hit.metadata)]
        if len(members) > 1:
            members.sort(key=lambda h: h.ordinal)
            text = join_group([(h.ordinal, h.text, h.metadata) for h in members])
            hit = replace(hit, text=text, matched_text=hit.text)
        result.append(hit)
    return result


def keyword_terms(query: str) -> list[str]:
    """Keep identifiers like ERR-9527 intact and ignore punctuation-only tokens."""
    terms = (
        word.strip("""'":()[]{}*+-^.,!?，。！？“”""")
        for word in (query or "").replace("\x00", " ").split()
    )
    return list(dict.fromkeys(term for term in terms if any(ch.isalnum() for ch in term)))


def keyword_patterns(terms: Sequence[str]) -> list[str]:
    """Escape literal substring matches for LIKE and ILIKE with a backslash escape."""
    return [
        "%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        for term in terms
    ]


def rank_index_rows(rows: Iterable[tuple[str, str, int, str, object, float]], k: int) -> list[Hit]:
    """Decode SQLite JSON text or PostgreSQL JSONB before assembling scored groups."""
    hits = []
    for chunk_id, doc_id, ordinal, text, meta_json, score in rows:
        decoded = json.loads(meta_json) if isinstance(meta_json, str) else meta_json
        hits.append(
            Hit(
                chunk_id,
                doc_id,
                ordinal,
                text,
                float(score),
                decoded if isinstance(decoded, dict) else {},
            )
        )
    return rank_groups(hits, k)


class KnowledgeIndex:
    """Store chunks in one local SQLite database per knowledge base."""

    def __init__(self, kb_id: str) -> None:
        self._path = PathLayout.from_env().knowledge_dir / kb_id / "index.sqlite"
        self._initialize()

    @property
    def path(self) -> Path:
        return self._path

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._path)
        conn.execute("PRAGMA busy_timeout = 30000")
        return conn

    def _initialize(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS chunks (
                    chunk_id TEXT PRIMARY KEY,
                    doc_id TEXT NOT NULL,
                    ordinal INTEGER NOT NULL,
                    text TEXT NOT NULL,
                    embedding BLOB NOT NULL,
                    meta_json TEXT NOT NULL DEFAULT '{}'
                );
                CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_id);
                """
            )
            try:
                conn.execute(
                    "CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING "
                    "fts5(chunk_id UNINDEXED, doc_id UNINDEXED, text, tokenize='trigram')"
                )
            except sqlite3.OperationalError as exc:
                if "no such module: fts5" in str(exc):
                    # Keep vector search and literal matching usable on minimal builds.
                    self._fts_enabled = False
                    return
                if "tokenizer" not in str(exc):
                    raise
                conn.execute(
                    "CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING "
                    "fts5(chunk_id UNINDEXED, doc_id UNINDEXED, text, tokenize='unicode61')"
                )
            self._fts_enabled = True
            if (
                conn.execute("SELECT 1 FROM chunks LIMIT 1").fetchone()
                and not conn.execute("SELECT 1 FROM chunks_fts LIMIT 1").fetchone()
            ):
                # Recheck under the write lock in case another opener just backfilled.
                conn.execute(
                    "INSERT INTO chunks_fts(chunk_id, doc_id, text) "
                    "SELECT chunk_id, doc_id, text FROM chunks "
                    "WHERE NOT EXISTS (SELECT 1 FROM chunks_fts LIMIT 1)"
                )

    def replace_doc_chunks(
        self,
        doc_id: str,
        texts: Sequence[str],
        embeddings: Sequence[Sequence[float]],
        *,
        metadata: Sequence[dict[str, object]] | None = None,
    ) -> None:
        """Atomically replace all chunks belonging to one document."""
        if len(texts) != len(embeddings):
            raise ValueError("texts and embeddings must have the same length")
        if metadata is not None and len(metadata) != len(texts):
            raise ValueError("metadata and texts must have the same length")
        rows: list[tuple[str, str, int, str, bytes, str]] = []
        for ordinal, (text, embedding) in enumerate(zip(texts, embeddings, strict=True)):
            vector = [float(value) for value in embedding]
            if not vector:
                raise ValueError("embedding cannot be empty")
            if not all(math.isfinite(value) for value in vector):
                raise ValueError("embedding values must be finite")
            meta = metadata[ordinal] if metadata is not None else {}
            rows.append(
                (
                    f"{doc_id}:{ordinal}",
                    doc_id,
                    ordinal,
                    text,
                    struct.pack(f"<{len(vector)}f", *vector),
                    json.dumps(meta, ensure_ascii=False, separators=(",", ":")),
                )
            )
        with self._connect() as conn:
            conn.execute("DELETE FROM chunks WHERE doc_id = ?", (doc_id,))
            conn.executemany(
                "INSERT INTO chunks(chunk_id, doc_id, ordinal, text, embedding, meta_json) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                rows,
            )
            if self._fts_enabled:
                conn.execute("DELETE FROM chunks_fts WHERE doc_id = ?", (doc_id,))
                conn.execute(
                    "INSERT INTO chunks_fts(chunk_id, doc_id, text) "
                    "SELECT chunk_id, doc_id, text FROM chunks WHERE doc_id = ?",
                    (doc_id,),
                )

    def list_doc_chunks(self, doc_id: str) -> list[tuple[int, str]]:
        """Return stored slices for one document, in ordinal order."""
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT ordinal, text FROM chunks WHERE doc_id = ? ORDER BY ordinal",
                (doc_id,),
            ).fetchall()
        return [(int(ordinal), str(text)) for ordinal, text in rows]

    def graph_passages(self, doc_id: str) -> GraphPassages:
        """Load the indexed groups in a single read, without vectors."""
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT ordinal, text, meta_json FROM chunks WHERE doc_id = ? ORDER BY ordinal",
                (doc_id,),
            ).fetchall()
        return graph_passages(rows)

    def graph_passage_counts(self) -> dict[str, int]:
        """Graph totals for the dashboard, without loading document text."""
        with self._connect() as conn:
            rows = conn.execute("SELECT doc_id, meta_json FROM chunks WHERE ordinal = 0").fetchall()
        return graph_counts(rows)

    def first_chunk_texts(self) -> dict[str, str]:
        """Return the first stored slice for every document in this index."""
        with self._connect() as conn:
            rows = conn.execute("SELECT doc_id, text FROM chunks WHERE ordinal = 0").fetchall()
        return {str(doc_id): str(text) for doc_id, text in rows}

    def read_doc_chunks(self, doc_id: str) -> list[tuple[str, list[float], dict[str, object]]]:
        """Return one document's chunks as ``(text, embedding, metadata)``, in order."""
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT text, embedding, meta_json FROM chunks WHERE doc_id = ? ORDER BY ordinal",
                (doc_id,),
            ).fetchall()
        chunks: list[tuple[str, list[float], dict[str, object]]] = []
        for text, blob, meta_json in rows:
            decoded = json.loads(meta_json)
            chunks.append(
                (
                    str(text),
                    list(struct.unpack(f"<{len(blob) // 4}f", blob)),
                    decoded if isinstance(decoded, dict) else {},
                )
            )
        return chunks

    def delete_doc(self, doc_id: str) -> None:
        with self._connect() as conn:
            conn.execute("DELETE FROM chunks WHERE doc_id = ?", (doc_id,))
            if self._fts_enabled:
                conn.execute("DELETE FROM chunks_fts WHERE doc_id = ?", (doc_id,))

    def search_keyword(
        self, query: str, k: int, *, doc_ids: Collection[str] | None = None
    ) -> list[Hit]:
        """Combine BM25 matches with literal matches for terms shorter than a trigram."""
        if k <= 0 or (doc_ids is not None and not doc_ids):
            return []
        terms = keyword_terms(query)
        if not terms:
            return []
        long_terms = [term for term in terms if len(term) >= 3]
        short_terms = [term for term in terms if len(term) < 3]
        doc_filter = "" if doc_ids is None else "AND doc_id IN (SELECT value FROM json_each(:docs))"
        params: dict[str, object] = {"k": k}
        if doc_ids is not None:
            params["docs"] = json.dumps(list(doc_ids))

        fts_sql = "SELECT NULL, 0 WHERE 0"
        if self._fts_enabled and long_terms:
            params["query"] = " OR ".join(
                '"' + term.replace('"', '""') + '"' for term in long_terms
            )
            # FTS5's rank column defaults to bm25(), with lower values better.
            fts_sql = f"""
                SELECT chunk_id, 1.0 - rank FROM chunks_fts
                WHERE chunks_fts MATCH :query {doc_filter}
            """

        # Always match short terms literally. Retry long terms only on an FTS
        # miss (e.g. unicode61 with unsegmented CJK). Combine scores per unit
        # before choosing groups so a double match never duplicates a sibling.
        group = "COALESCE(json_extract(c.meta_json, '$.semantic_group'), c.ordinal)"
        sql = f"""
            WITH fts(chunk_id, score) AS ({fts_sql}),
            patterns AS (
                SELECT value FROM json_each(:short)
                UNION ALL
                SELECT value FROM json_each(:long) WHERE NOT EXISTS (SELECT 1 FROM fts)
            ), scores AS (
                SELECT chunk_id, score FROM fts
                UNION ALL
                SELECT c.chunk_id, COUNT(*) * 1.0 / MAX(1, length(c.text))
                FROM patterns p CROSS JOIN chunks c
                WHERE c.text LIKE p.value ESCAPE '\\' {doc_filter}
                GROUP BY c.chunk_id
            ), matches AS (
                SELECT c.chunk_id, c.doc_id, {group} AS grp, SUM(s.score) AS score
                FROM scores s JOIN chunks c ON c.chunk_id = s.chunk_id
                GROUP BY c.chunk_id
            ), winners AS (
                SELECT doc_id, grp FROM matches
                GROUP BY doc_id, grp ORDER BY MAX(score) DESC, doc_id, grp LIMIT :k
            )
            SELECT c.chunk_id, c.doc_id, c.ordinal, c.text, c.meta_json, COALESCE(m.score, 0)
            FROM winners w JOIN chunks c ON c.doc_id = w.doc_id AND {group} = w.grp
            LEFT JOIN matches m ON m.chunk_id = c.chunk_id
        """
        with self._connect() as conn:
            # SQLite limits LIKE patterns in bytes, including escapes and wildcards.
            limit = conn.getlimit(sqlite3.SQLITE_LIMIT_LIKE_PATTERN_LENGTH)
            for name, subset in (("short", short_terms), ("long", long_terms)):
                params[name] = json.dumps(
                    [p for p in keyword_patterns(subset) if len(p.encode()) <= limit]
                )
            rows = conn.execute(sql, params).fetchall()
        return rank_index_rows(rows, k)

    def search(
        self, query_vec: Sequence[float], k: int, *, doc_ids: Collection[str] | None = None
    ) -> list[Hit]:
        """Return the ``k`` best semantic groups using in-process cosine similarity.

        When ``doc_ids`` is given, only chunks of those documents compete for the top ``k``.
        """
        if k <= 0 or (doc_ids is not None and not doc_ids):
            return []
        allowed = None if doc_ids is None else set(doc_ids)
        query = [float(value) for value in query_vec]
        if not query:
            raise ValueError("query vector cannot be empty")
        query_norm = math.sqrt(sum(value * value for value in query))
        # NaN/Inf values, or a norm that overflows, make every score meaningless.
        if not math.isfinite(query_norm):
            raise ValueError("query vector must be finite")
        if query_norm == 0:
            raise ValueError("query vector cannot be zero")
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT chunk_id, doc_id, ordinal, text, embedding, meta_json FROM chunks"
            ).fetchall()
        hits: list[Hit] = []
        for chunk_id, doc_id, ordinal, text, blob, meta_json in rows:
            if allowed is not None and doc_id not in allowed:
                continue
            embedding = struct.unpack(f"<{len(blob) // 4}f", blob)
            if len(embedding) != len(query):
                continue
            norm = math.sqrt(sum(value * value for value in embedding))
            score = (
                0.0
                if norm == 0
                else sum(a * b for a, b in zip(query, embedding, strict=True)) / (query_norm * norm)
            )
            if not math.isfinite(score):
                # A legacy row with non-finite values must not poison the ranking.
                continue
            decoded = json.loads(meta_json)
            hits.append(
                Hit(
                    chunk_id=chunk_id,
                    doc_id=doc_id,
                    ordinal=ordinal,
                    text=text,
                    score=score,
                    metadata=decoded if isinstance(decoded, dict) else {},
                )
            )
        return rank_groups(hits, k)
