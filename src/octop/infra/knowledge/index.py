"""Per-knowledge-base SQLite sidecar vector and keyword index."""

from __future__ import annotations

import json
import logging
import math
import re
import sqlite3
import struct
from collections import Counter
from collections.abc import Collection, Iterable, Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from dataclasses import dataclass, replace
from operator import mul
from pathlib import Path
from threading import Condition, Lock

from octop.infra.knowledge.segments import (
    GraphPassages,
    graph_counts,
    graph_passages,
    group_start,
    join_group,
)
from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)
_SEARCH_BATCH = 512
_FTS_BATCH = 200
_MAX_KEYWORD_TERMS = 24
_KEYWORD_RUN = re.compile(
    r"(?P<cjk>[\u4e00-\u9fff]+)|[^\s\x00\u4e00-\u9fff,;:!?，。！？、；：（）]+"
)
_backfills = ThreadPoolExecutor(max_workers=1, thread_name_prefix="knowledge-fts")
_scheduled: set[Path] = set()
_foreground_writers: Counter[Path] = Counter()
_backfill_gate = Condition()
_wal_lock = Lock()

# Mirror group_start, including its rejection of JSON booleans and future ordinals.
_GROUP_SQL = """
    CASE WHEN json_type(meta_json, '$.semantic_group') = 'integer'
          AND json_extract(meta_json, '$.semantic_group') BETWEEN 0 AND ordinal
         THEN json_extract(meta_json, '$.semantic_group') ELSE ordinal END
"""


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


def _keyword_tokens(query: str) -> Iterator[str]:
    """Reserve space for words and identifiers before expanding Chinese runs."""
    cjk_runs: list[str] = []
    for match in _KEYWORD_RUN.finditer(query):
        if run := match["cjk"]:
            cjk_runs.append(run)
        else:
            word = match[0].strip("""'"()[]{}*+-^.“”""")
            if len(word) >= 2 and any(ch.isalnum() for ch in word):
                yield word

    # Interleave bigrams and FTS trigrams. For long runs, sample across the
    # sentence before filling gaps so the opening words don't take every slot.
    for run in cjk_runs:
        ends = range(2, len(run) + 1)
        stride = max(1, math.ceil(2 * len(ends) / _MAX_KEYWORD_TERMS))
        for offset in range(stride):
            for end in ends[offset::stride]:
                yield run[end - 2 : end]
                if end >= 3:
                    yield run[end - 3 : end]


def keyword_terms(query: str) -> list[str]:
    """Bound query work and count each distinct term once in priority order."""
    terms: dict[str, str] = {}
    for token in _keyword_tokens(query or ""):
        terms.setdefault(token.lower(), token)
        if len(terms) == _MAX_KEYWORD_TERMS:
            break
    return list(terms.values())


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
        with closing(self._connect()) as conn, conn:
            # Simultaneous first opens can both try to upgrade the journal
            # and get SQLITE_BUSY even with a busy timeout.
            with _wal_lock:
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
                CREATE TABLE IF NOT EXISTS chunks_fts_backfill (next_rowid INTEGER NOT NULL);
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
            if not conn.execute("SELECT 1 FROM chunks_fts_backfill").fetchone():
                if (
                    conn.execute("SELECT 1 FROM chunks_fts LIMIT 1").fetchone()
                    or not conn.execute("SELECT 1 FROM chunks LIMIT 1").fetchone()
                ):
                    return
                # Serialize the empty-index check with normal document writes.
                conn.execute("BEGIN IMMEDIATE")
                conn.execute(
                    "INSERT INTO chunks_fts_backfill SELECT rowid FROM chunks "
                    "WHERE NOT EXISTS (SELECT 1 FROM chunks_fts_backfill) "
                    "AND NOT EXISTS (SELECT 1 FROM chunks_fts) ORDER BY rowid LIMIT 1"
                )
                if not conn.execute(
                    "SELECT 1 FROM chunks LIMIT 1 OFFSET ?", (_FTS_BATCH,)
                ).fetchone():
                    self._backfill_batch(conn, _FTS_BATCH)
                    return
        self._schedule_backfill()

    def _schedule_backfill(self) -> None:
        with _backfill_gate:
            if self._path in _scheduled:
                return
            _scheduled.add(self._path)
            _backfills.submit(self._run_backfill)

    def _run_backfill(self) -> None:
        try:
            self.backfill_fts()
        except sqlite3.Error:
            logger.warning("FTS backfill interrupted for %s", self._path, exc_info=True)
        finally:
            with _backfill_gate:
                _scheduled.discard(self._path)

    @contextmanager
    def _write(self) -> Iterator[sqlite3.Connection]:
        # SQLite's busy handler can sleep through the gap between two batches.
        # Give waiting imports and deletes precedence over the next batch.
        with _backfill_gate:
            _foreground_writers[self._path] += 1
        try:
            with closing(self._connect()) as conn, conn:
                yield conn
        finally:
            with _backfill_gate:
                _foreground_writers[self._path] -= 1
                if not _foreground_writers[self._path]:
                    del _foreground_writers[self._path]
                    _backfill_gate.notify_all()

    def backfill_fts(self, batch_size: int = _FTS_BATCH) -> None:
        """Resume legacy indexing in short transactions. Never recreate a deleted KB."""
        if not self._fts_enabled:
            return
        if batch_size <= 0:
            raise ValueError("batch_size must be positive")
        uri = f"{self._path.resolve().as_uri()}?mode=rw"
        with closing(sqlite3.connect(uri, uri=True, timeout=30)) as conn:
            while True:
                with _backfill_gate:
                    _backfill_gate.wait_for(lambda: self._path not in _foreground_writers)
                with conn:
                    conn.execute("BEGIN IMMEDIATE")
                    if not self._backfill_batch(conn, batch_size):
                        return

    @staticmethod
    def _backfill_batch(conn: sqlite3.Connection, limit: int) -> bool:
        row = conn.execute("SELECT next_rowid FROM chunks_fts_backfill").fetchone()
        if not row:
            return False
        conn.execute(
            "INSERT INTO chunks_fts(chunk_id, doc_id, text) "
            "SELECT chunk_id, doc_id, text FROM chunks WHERE rowid >= ? ORDER BY rowid LIMIT ?",
            (row[0], limit),
        )
        next_row = conn.execute(
            "SELECT rowid FROM chunks WHERE rowid >= ? ORDER BY rowid LIMIT 1 OFFSET ?",
            (row[0], limit),
        ).fetchone()
        if next_row:
            conn.execute("UPDATE chunks_fts_backfill SET next_rowid = ?", next_row)
        else:
            conn.execute("DELETE FROM chunks_fts_backfill")
        return next_row is not None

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
        with self._write() as conn:
            conn.execute("DELETE FROM chunks WHERE doc_id = ?", (doc_id,))
            conn.executemany(
                "INSERT INTO chunks(chunk_id, doc_id, ordinal, text, embedding, meta_json) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                rows,
            )
            if self._fts_enabled:
                conn.execute("DELETE FROM chunks_fts WHERE doc_id = ?", (doc_id,))
                # The backfill owns everything at or beyond its cursor, including
                # new rows. Lower rowids can be reused after deletes.
                conn.execute(
                    "INSERT INTO chunks_fts(chunk_id, doc_id, text) "
                    "SELECT chunk_id, doc_id, text FROM chunks WHERE doc_id = ? "
                    "AND NOT EXISTS (SELECT 1 FROM chunks_fts_backfill WHERE next_rowid <= chunks.rowid)",
                    (doc_id,),
                )

    def list_doc_chunks(self, doc_id: str) -> list[tuple[int, str]]:
        """Return stored slices for one document, in ordinal order."""
        with closing(self._connect()) as conn:
            rows = conn.execute(
                "SELECT ordinal, text FROM chunks WHERE doc_id = ? ORDER BY ordinal",
                (doc_id,),
            ).fetchall()
        return [(int(ordinal), str(text)) for ordinal, text in rows]

    def graph_passages(self, doc_id: str) -> GraphPassages:
        """Load the indexed groups in a single read, without vectors."""
        with closing(self._connect()) as conn:
            rows = conn.execute(
                "SELECT ordinal, text, meta_json FROM chunks WHERE doc_id = ? ORDER BY ordinal",
                (doc_id,),
            ).fetchall()
        return graph_passages(rows)

    def graph_passage_counts(self) -> dict[str, int]:
        """Graph totals for the dashboard, without loading document text."""
        with closing(self._connect()) as conn:
            rows = conn.execute("SELECT doc_id, meta_json FROM chunks WHERE ordinal = 0").fetchall()
        return graph_counts(rows)

    def first_chunk_texts(self) -> dict[str, str]:
        """Return the first stored slice for every document in this index."""
        with closing(self._connect()) as conn:
            rows = conn.execute("SELECT doc_id, text FROM chunks WHERE ordinal = 0").fetchall()
        return {str(doc_id): str(text) for doc_id, text in rows}

    def read_doc_chunks(self, doc_id: str) -> list[tuple[str, list[float], dict[str, object]]]:
        """Return one document's chunks as ``(text, embedding, metadata)``, in order."""
        with closing(self._connect()) as conn:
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
        with self._write() as conn:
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
        params: dict[str, object] = {
            "k": k,
            "short": json.dumps(short_terms),
            "long": json.dumps(long_terms),
        }
        if doc_ids is not None:
            params["docs"] = json.dumps(list(doc_ids))

        fts_sql = "SELECT NULL, 0 WHERE 0"
        if self._fts_enabled and long_terms:
            params["query"] = " OR ".join(
                '"' + term.replace('"', '""') + '"' for term in long_terms
            )
            # A partial FTS match would suppress the fallback for all remaining rows.
            # Check the cursor in the same snapshot as the search.
            fts_sql = f"""
                SELECT chunk_id, 1.0 - rank FROM chunks_fts
                WHERE chunks_fts MATCH :query {doc_filter}
                  AND NOT EXISTS (SELECT 1 FROM chunks_fts_backfill)
            """

        # Short ASCII words can start a token (PG in pgvector) but cannot
        # match inside it (AI in email). CJK bigrams always compete with FTS.
        group = "COALESCE(json_extract(c.meta_json, '$.semantic_group'), c.ordinal)"
        sql = f"""
            WITH fts(chunk_id, score) AS ({fts_sql}),
            terms AS (
                SELECT value FROM json_each(:short)
                UNION ALL
                SELECT value FROM json_each(:long) WHERE NOT EXISTS (SELECT 1 FROM fts)
            ), scores AS (
                SELECT chunk_id, score FROM fts
                UNION ALL
                SELECT c.chunk_id, COUNT(*)
                FROM terms t CROSS JOIN chunks c
                WHERE CASE
                    WHEN t.value GLOB '[a-zA-Z0-9][a-zA-Z0-9]'
                        THEN (' ' || lower(c.text)) GLOB ('*[^a-z0-9_]' || lower(t.value) || '*')
                    WHEN t.value GLOB '*[a-zA-Z]*' THEN instr(lower(c.text), lower(t.value))
                    ELSE instr(c.text, t.value)
                END {doc_filter}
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
        with closing(self._connect()) as conn:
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
        query = [float(value) for value in query_vec]
        if not query:
            raise ValueError("query vector cannot be empty")
        query_norm = math.sqrt(sum(value * value for value in query))
        # NaN/Inf values, or a norm that overflows, make every score meaningless.
        if not math.isfinite(query_norm):
            raise ValueError("query vector must be finite")
        if query_norm == 0:
            raise ValueError("query vector cannot be zero")
        vector = struct.Struct(f"<{len(query)}f")

        def cosine(blob: bytes) -> float | None:
            if len(blob) != vector.size:
                return None
            embedding = vector.unpack(blob)
            # Keep the same rounded products and summation order as the original
            # scorer. A BLAS dot product can change the winner of a near tie.
            norm = math.sqrt(sum(map(mul, embedding, embedding)))
            if norm == 0:
                return 0.0
            score = sum(map(mul, query, embedding)) / (query_norm * norm)
            return score if math.isfinite(score) else None

        where = ""
        params: tuple[str, ...] = ()
        if doc_ids is not None:
            where = "WHERE doc_id IN (SELECT value FROM json_each(?))"
            params = (json.dumps(list(doc_ids)),)

        with closing(self._connect()) as conn, conn:
            # A concurrent replacement must not change the winning siblings
            # between the score scan and the second, text-bearing read.
            conn.execute("BEGIN")
            cursor = conn.execute(
                f"SELECT doc_id, {_GROUP_SQL}, embedding FROM chunks {where}", params
            )
            best: dict[tuple[str, int], float] = {}
            while batch := cursor.fetchmany(_SEARCH_BATCH):
                for doc_id, first, blob in batch:
                    score = cosine(blob)
                    if score is not None and score > best.get((doc_id, first), -math.inf):
                        best[doc_id, first] = score
                # A discarded group can only re-enter via a better member.
                # Keep at most k + one batch of scores, even for a single huge document.
                if len(best) > k:
                    keys = sorted(best, key=lambda key: (-best[key], key))[:k]
                    best = {key: best[key] for key in keys}
            if not best:
                return []

            rows = conn.execute(
                f"""
                SELECT chunk_id, doc_id, ordinal, text, meta_json, embedding FROM chunks
                WHERE (doc_id, {_GROUP_SQL}) IN (
                    SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)
                )
                """,
                (json.dumps(list(best)),),
            )
            # Re-score only winning groups to recover even an early sibling
            # pruned in a prior batch. Invalid vectors still do not participate.
            return rank_index_rows(
                (
                    (chunk, doc, ordinal, text, meta, score)
                    for chunk, doc, ordinal, text, meta, blob in rows
                    if (score := cosine(blob)) is not None
                ),
                k,
            )
