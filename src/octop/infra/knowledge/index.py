"""Per-knowledge-base SQLite sidecar vector index."""

from __future__ import annotations

import json
import math
import sqlite3
import struct
from collections.abc import Collection, Sequence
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


class KnowledgeIndex:
    """Store chunk embeddings in one local SQLite database per knowledge base."""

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
