#!/usr/bin/env python3
"""Dual-DB thread-search benchmark and correctness harness (PR 0).

Standalone: does not import Octop runtime modules. Tokenization helpers match
the finalized global-search spec so later PRs can swap in production code.
"""

from __future__ import annotations

import argparse
import json
import os
import random
import re
import sqlite3
import statistics
import sys
import tempfile
import threading
import time
import unicodedata
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

WINDOW_CHARS = 16384
MAX_TOKENS_PER_SHARD = 32768
MAX_BYTES_PER_SHARD = 512 * 1024
MAX_QUERY_CHARS = 256
MAX_QUERY_TOKENS = 128
CANDIDATE_BATCH = 500
PAGE_THREADS = 20
ENCODED_TOKEN_RE = re.compile(r"^[0-9a-fx]+$")
TOKENIZER_VERSION = "2gram-cjk1-hex-v1"

TARGET_P95_MS = 500.0
TARGET_SIZE_RATIO = 2.5
TARGET_WRITE_DEGRADE = 0.20

TOKEN_PROBES = [
    "灰度回滚",
    "HTTP_429",
    ".xlsx",
    "foo()",
    "a[]b",
    "a!=b",
    "中文，标点",
    r"x\y",
    "a*b",
    "C++",
    "🔥🚀",
    "abc",
    "->",
    "!=",
    "[]",
    "a'b",
    "()",
    r"变量\路径",
]


class QueryRejected(ValueError):
    """Normalized query exceeds the length or unique-token guard."""


def normalize_text(text: str) -> str:
    folded = unicodedata.normalize("NFKC", text).casefold()
    return " ".join(folded.split())


def is_cjk_char(ch: str) -> bool:
    if len(ch) != 1:
        return False
    cp = ord(ch)
    return (
        0x4E00 <= cp <= 0x9FFF
        or 0x3400 <= cp <= 0x4DBF
        or 0xF900 <= cp <= 0xFAFF
        or 0x20000 <= cp <= 0x2CEAF
    )


def encode_search_token(tok: str) -> str:
    return "x" + tok.encode("utf-8").hex()


def decode_search_token(encoded: str) -> str:
    if not encoded.startswith("x"):
        raise ValueError(f"encoded token must start with x: {encoded!r}")
    return bytes.fromhex(encoded[1:]).decode("utf-8")


def _is_combining(ch: str) -> bool:
    return unicodedata.combining(ch) != 0


def _window_end(text: str, start: int, window_chars: int) -> int:
    end = min(len(text), start + window_chars)
    while end < len(text) and _is_combining(text[end]):
        end += 1
    return end


def _next_window_start(text: str, end: int) -> int:
    start = max(0, end - 1)
    while start > 0 and _is_combining(text[start]):
        start -= 1
    return start


def iter_windows(text: str, window_chars: int = WINDOW_CHARS) -> Iterator[str]:
    if not text:
        return
    pos = 0
    n = len(text)
    while pos < n:
        end = _window_end(text, pos, window_chars)
        yield text[pos:end]
        if end >= n:
            break
        nxt = _next_window_start(text, end)
        if nxt <= pos:
            nxt = pos + 1
        pos = nxt


def raw_tokens_from_normalized(norm: str) -> list[str]:
    """Deduplicated 2-grams (segment length >= 2) plus CJK 1-grams, first-seen order."""
    seen: set[str] = set()
    out: list[str] = []

    def add(tok: str) -> None:
        if tok not in seen:
            seen.add(tok)
            out.append(tok)

    for ch in norm:
        if is_cjk_char(ch):
            add(ch)
    for segment in norm.split(" "):
        if len(segment) < 2:
            continue
        local: set[str] = set()
        for i in range(len(segment) - 1):
            gram = segment[i : i + 2]
            if gram not in local:
                local.add(gram)
                add(gram)
    return out


def stream_raw_tokens(text: str, window_chars: int = WINDOW_CHARS) -> list[str]:
    norm = normalize_text(text)
    seen: set[str] = set()
    out: list[str] = []
    for window in iter_windows(norm, window_chars):
        for tok in raw_tokens_from_normalized(window):
            if tok not in seen:
                seen.add(tok)
                out.append(tok)
    return out


def _shard_bytes(tokens: Sequence[str]) -> int:
    return sum(len(tok) for tok in tokens)


def _fits_shard(tokens: Sequence[str], max_tokens: int, max_bytes: int) -> bool:
    return len(tokens) <= max_tokens and _shard_bytes(tokens) <= max_bytes


def _pack_tokens(tokens: Sequence[str], max_tokens: int, max_bytes: int) -> list[list[str]]:
    shards: list[list[str]] = []
    current: list[str] = []
    current_bytes = 0
    for tok in tokens:
        tok_bytes = len(tok)
        if current and (len(current) + 1 > max_tokens or current_bytes + tok_bytes > max_bytes):
            shards.append(current)
            current = []
            current_bytes = 0
        current.append(tok)
        current_bytes += tok_bytes
    if current or not shards:
        shards.append(current)
    return shards


def stream_token_shards(
    text: str,
    window_chars: int = WINDOW_CHARS,
    max_tokens_per_shard: int = MAX_TOKENS_PER_SHARD,
    max_bytes_per_shard: int = MAX_BYTES_PER_SHARD,
) -> list[list[str]]:
    raw = stream_raw_tokens(text, window_chars=window_chars)
    encoded = [encode_search_token(tok) for tok in raw]
    if _fits_shard(encoded, max_tokens_per_shard, max_bytes_per_shard):
        return [encoded]

    # Extreme overflow: split the normalized text into sequential regions so a
    # phrase can sit on a shard boundary, then pack any still-oversized region.
    norm = normalize_text(text)
    shards: list[list[str]] = []
    region_chars = max(window_chars, 1)
    pos = 0
    while pos < len(norm):
        end = _window_end(norm, pos, region_chars)
        region_tokens = [
            encode_search_token(tok) for tok in raw_tokens_from_normalized(norm[pos:end])
        ]
        if _fits_shard(region_tokens, max_tokens_per_shard, max_bytes_per_shard):
            shards.append(region_tokens)
        else:
            shards.extend(_pack_tokens(region_tokens, max_tokens_per_shard, max_bytes_per_shard))
        if end >= len(norm):
            break
        nxt = _next_window_start(norm, end)
        if nxt <= pos:
            nxt = pos + 1
        pos = nxt
    return shards or [[]]


def query_segments(norm_query: str) -> list[str]:
    return [seg for seg in norm_query.split(" ") if seg]


def is_single_char_title_only(norm_query: str) -> bool:
    segs = query_segments(norm_query)
    if not segs:
        return False
    return all(len(seg) == 1 and not is_cjk_char(seg) for seg in segs)


def extract_query_tokens(norm_query: str) -> list[str]:
    return [encode_search_token(tok) for tok in raw_tokens_from_normalized(norm_query)]


def prepare_query(query: str) -> dict[str, Any]:
    norm = normalize_text(query)
    if len(norm) > MAX_QUERY_CHARS:
        raise QueryRejected(f"normalized query length {len(norm)} exceeds {MAX_QUERY_CHARS}")
    tokens = extract_query_tokens(norm)
    if len(tokens) > MAX_QUERY_TOKENS:
        raise QueryRejected(f"unique query tokens {len(tokens)} exceeds {MAX_QUERY_TOKENS}")
    for tok in tokens:
        if not ENCODED_TOKEN_RE.fullmatch(tok):
            raise QueryRejected(f"encoded token failed validation: {tok!r}")
    return {
        "raw": query,
        "normalized": norm,
        "segments": query_segments(norm),
        "tokens": tokens,
        "single_char_title_only": is_single_char_title_only(norm),
    }


def verify_text(norm_text: str, plan: dict[str, Any], *, title_only: bool = False) -> bool:
    if not plan["segments"]:
        return False
    if plan["single_char_title_only"] and not title_only:
        return False
    return all(seg in norm_text for seg in plan["segments"])


def is_contiguous_phrase(norm_text: str, plan: dict[str, Any]) -> bool:
    phrase = plan["normalized"]
    return bool(phrase) and phrase in norm_text


@dataclass
class ThreadRec:
    thread_id: str
    agent_id: str
    user_id: int
    contributed: int
    last_active: int
    title: str
    artifacts: list[Any] = field(default_factory=list)


@dataclass
class DocRec:
    thread_id: str
    agent_id: str
    user_id: int
    contributed: int
    kind: str
    source_key: str
    msg_seq: int | None
    generation: int
    last_active: int
    text: str
    title: str


@dataclass
class Hit:
    thread_id: str
    kind: str
    source_key: str
    msg_seq: int | None
    doc_id: int
    last_active: int
    tier: str
    snippet: str = ""

    def key(self) -> tuple[Any, ...]:
        return (self.thread_id, self.kind, self.source_key, self.msg_seq, self.tier)


@dataclass
class PageResult:
    items: list[Hit]
    next_cursor: dict[str, Any] | None
    scan_pending: bool
    single_char_title_only: bool
    processed: int = 0


def _sort_key(doc: DocRec, doc_id: int) -> tuple[Any, ...]:
    seq = doc.msg_seq if doc.msg_seq is not None else 0
    return (-doc.last_active, _desc_text(doc.thread_id), -seq, -doc_id)


def _desc_text(value: str) -> tuple[int, ...]:
    # Invert code points so ascending tuple order matches DESC strings.
    return tuple(-ord(ch) for ch in value)


def naive_rank_hits(docs: Sequence[DocRec], query: str) -> list[Hit]:
    plan = prepare_query(query)
    title_docs: dict[str, tuple[int, DocRec]] = {}
    messages: list[tuple[int, DocRec]] = []
    for idx, doc in enumerate(docs, start=1):
        if doc.kind == "title":
            title_docs[doc.thread_id] = (idx, doc)
        else:
            messages.append((idx, doc))

    title_hits: list[Hit] = []
    phrase_hits: list[Hit] = []
    multi_hits: list[Hit] = []
    title_threads: set[str] = set()

    for thread_id, (doc_id, doc) in title_docs.items():
        norm_title = normalize_text(doc.title or doc.text)
        if verify_text(norm_title, plan, title_only=True):
            title_hits.append(
                Hit(
                    thread_id=thread_id,
                    kind="title",
                    source_key="title",
                    msg_seq=None,
                    doc_id=doc_id,
                    last_active=doc.last_active,
                    tier="title",
                    snippet=doc.title,
                )
            )
            title_threads.add(thread_id)

    if not plan["single_char_title_only"]:
        best_phrase: dict[str, Hit] = {}
        best_multi: dict[str, Hit] = {}
        for doc_id, doc in messages:
            if doc.thread_id in title_threads:
                continue
            norm_body = normalize_text(doc.text)
            if not verify_text(norm_body, plan):
                continue
            hit = Hit(
                thread_id=doc.thread_id,
                kind="message",
                source_key=doc.source_key,
                msg_seq=doc.msg_seq,
                doc_id=doc_id,
                last_active=doc.last_active,
                tier="phrase" if is_contiguous_phrase(norm_body, plan) else "multi",
                snippet=doc.text[:80],
            )
            bucket = best_phrase if hit.tier == "phrase" else best_multi
            prev = bucket.get(doc.thread_id)
            if prev is None or _hit_better(hit, prev):
                bucket[doc.thread_id] = hit
        phrase_threads = set(best_phrase)
        phrase_hits = list(best_phrase.values())
        multi_hits = [h for tid, h in best_multi.items() if tid not in phrase_threads]

    def order(hits: list[Hit]) -> list[Hit]:
        return sorted(
            hits,
            key=lambda h: (
                -h.last_active,
                _desc_text(h.thread_id),
                -(h.msg_seq or 0),
                -h.doc_id,
            ),
        )

    return order(title_hits) + order(phrase_hits) + order(multi_hits)


def _hit_better(candidate: Hit, current: Hit) -> bool:
    cand = (-(candidate.msg_seq or 0), -candidate.doc_id)
    cur = (-(current.msg_seq or 0), -current.doc_id)
    return cand < cur


def paginate_hits(hits: Sequence[Hit], *, limit: int = PAGE_THREADS) -> list[list[Hit]]:
    pages: list[list[Hit]] = []
    for i in range(0, len(hits), limit):
        pages.append(list(hits[i : i + limit]))
    return pages


def naive_search_pages(
    docs: Sequence[DocRec], query: str, *, limit: int = PAGE_THREADS
) -> list[list[Hit]]:
    return paginate_hits(naive_rank_hits(docs, query), limit=limit)


SQLITE_META_SQL = """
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
CREATE INDEX IF NOT EXISTS idx_search_meta_kind_order
  ON search_doc_meta(kind, last_active DESC, thread_id DESC, msg_seq DESC, doc_id DESC);
"""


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


class SqliteSearchIndex:
    def __init__(self, path: Path, *, fts_mode: str) -> None:
        self.path = path
        self.fts_mode = fts_mode
        self.conn = sqlite3.connect(str(path))
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA synchronous=NORMAL")
        self.conn.execute("PRAGMA busy_timeout=5000")
        self.conn.execute("PRAGMA cache_size=-16000")
        self.conn.execute("PRAGMA temp_store=MEMORY")
        self._init_schema()

    def _init_schema(self) -> None:
        self.conn.executescript(SQLITE_META_SQL)
        if self.fts_mode == "contentless_delete":
            self.conn.execute(
                "CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5("
                "tokens, content='', contentless_delete=1, detail=none, tokenize='ascii')"
            )
        elif self.fts_mode == "fallback":
            self.conn.execute(
                "CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5("
                "tokens, detail=none, tokenize='ascii')"
            )
        else:
            raise ValueError(f"unknown fts_mode {self.fts_mode}")
        self.conn.execute(
            "INSERT OR REPLACE INTO search_state(key, value) VALUES (?, ?)",
            ("tokenizer_version", TOKENIZER_VERSION),
        )
        self.conn.execute(
            "INSERT OR REPLACE INTO search_state(key, value) VALUES (?, ?)",
            ("fts5_mode", self.fts_mode),
        )
        self.conn.commit()

    def close(self) -> None:
        self.conn.close()

    def index_docs(self, docs: Sequence[DocRec]) -> dict[str, Any]:
        t0 = time.perf_counter()
        raw_bytes = 0
        cur = self.conn.cursor()
        cur.execute("BEGIN")
        logical_doc_ids: dict[tuple[str, str, str], int] = {}
        for doc in docs:
            raw_bytes += len(doc.text.encode("utf-8"))
            shards = stream_token_shards(doc.text)
            shard_count = len(shards)
            first_id: int | None = None
            for chunk_no, tokens in enumerate(shards):
                cur.execute(
                    """
                    INSERT INTO search_doc_meta(
                      thread_id, agent_id, user_id, contributed, kind, source_key,
                      chunk_no, shard_count, msg_seq, generation, last_active
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        doc.thread_id,
                        doc.agent_id,
                        doc.user_id,
                        doc.contributed,
                        doc.kind,
                        doc.source_key,
                        chunk_no,
                        shard_count,
                        doc.msg_seq,
                        doc.generation,
                        doc.last_active,
                    ),
                )
                doc_id = int(cur.lastrowid)
                if first_id is None:
                    first_id = doc_id
                cur.execute(
                    "INSERT INTO search_fts(rowid, tokens) VALUES (?, ?)",
                    (doc_id, " ".join(tokens)),
                )
            if first_id is not None:
                logical_doc_ids[(doc.thread_id, doc.kind, doc.source_key)] = first_id
        self.conn.commit()
        self.checkpoint()
        elapsed = time.perf_counter() - t0
        return {
            "build_s": elapsed,
            "raw_bytes": raw_bytes,
            "logical_docs": len(docs),
            "index_bytes": _sqlite_db_size(self.path),
        }

    def checkpoint(self) -> None:
        self.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")

    def has_sharded_rows(self) -> bool:
        row = self.conn.execute(
            "SELECT 1 FROM search_doc_meta WHERE shard_count > 1 LIMIT 1"
        ).fetchone()
        return row is not None

    def fetch_unsharded_batch(
        self,
        *,
        kind: str,
        tokens: Sequence[str],
        title_scan: bool,
        keyset: dict[str, Any] | None,
        limit: int = CANDIDATE_BATCH,
    ) -> list[sqlite3.Row]:
        params: list[Any] = []
        if title_scan:
            sql = "SELECT m.* FROM search_doc_meta m WHERE m.kind = ? AND m.shard_count = 1"
            params.append(kind)
        else:
            sql = (
                "SELECT m.* FROM search_fts f "
                "JOIN search_doc_meta m ON m.doc_id = f.rowid "
                "WHERE search_fts MATCH ? AND m.shard_count = 1 AND m.kind = ?"
            )
            params.extend([" ".join(tokens), kind])
        if keyset:
            sql += (
                " AND (m.last_active < ? OR (m.last_active = ? AND m.thread_id < ?) "
                "OR (m.last_active = ? AND m.thread_id = ? AND COALESCE(m.msg_seq, 0) < ?) "
                "OR (m.last_active = ? AND m.thread_id = ? AND COALESCE(m.msg_seq, 0) = ? "
                "AND m.doc_id < ?))"
            )
            last_active = int(keyset["last_active"])
            thread_id = str(keyset["thread_id"])
            msg_seq = int(keyset["msg_seq"])
            doc_id = int(keyset["doc_id"])
            params.extend(
                [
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
            )
        sql += (
            " ORDER BY m.last_active DESC, m.thread_id DESC, "
            "COALESCE(m.msg_seq, 0) DESC, m.doc_id DESC LIMIT ?"
        )
        params.append(limit)
        return list(self.conn.execute(sql, params).fetchall())

    def token_hits_for_sharded(self, tokens: Sequence[str]) -> dict[tuple[str, str, str], set[str]]:
        found: dict[tuple[str, str, str], set[str]] = {}
        if not tokens or not self.has_sharded_rows():
            return found
        for tok in tokens:
            rows = self.conn.execute(
                """
                SELECT m.thread_id, m.kind, m.source_key
                FROM search_fts f
                JOIN search_doc_meta m ON m.doc_id = f.rowid
                WHERE m.shard_count > 1 AND search_fts MATCH ?
                """,
                (tok,),
            ).fetchall()
            for row in rows:
                key = (str(row["thread_id"]), str(row["kind"]), str(row["source_key"]))
                found.setdefault(key, set()).add(tok)
        return found

    def canonical_sharded_ids(self) -> dict[tuple[str, str, str], sqlite3.Row]:
        rows = self.conn.execute(
            "SELECT * FROM search_doc_meta WHERE shard_count > 1 AND chunk_no = 0"
        ).fetchall()
        return {(r["thread_id"], r["kind"], r["source_key"]): r for r in rows}

    def sharded_candidate_rows(self, tokens: Sequence[str]) -> list[sqlite3.Row]:
        if not tokens or not self.has_sharded_rows():
            return []
        needed = set(tokens)
        canonical = self.canonical_sharded_ids()
        rows: list[sqlite3.Row] = []
        for key, found in self.token_hits_for_sharded(tokens).items():
            if needed <= found and key in canonical:
                rows.append(canonical[key])
        rows.sort(key=_meta_sort_key)
        return rows


def pg_tsvector_has_lexeme(tsv_text: str, token: str) -> bool:
    """Exact lexeme membership; substring checks would treat x6162 as a hit in x616263."""
    if not ENCODED_TOKEN_RE.fullmatch(token):
        return False
    lexemes = re.findall(r"'((?:\\'|[^'])*)'", tsv_text)
    if not lexemes:
        lexemes = [part.split(":", 1)[0] for part in tsv_text.split() if part]
    return token in lexemes


def _sqlite_db_size(path: Path) -> int:
    total = 0
    for suffix in ("", "-wal", "-shm"):
        p = Path(str(path) + suffix) if suffix else path
        if p.exists():
            total += p.stat().st_size
    return total


class PrimaryStore:
    """Minimal primary DB used by files search and concurrent-write timing."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._lock = threading.RLock()
        self.conn = sqlite3.connect(str(path), check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA synchronous=NORMAL")
        self.conn.executescript(
            """
            CREATE TABLE threads (
              thread_id TEXT PRIMARY KEY,
              agent_id TEXT NOT NULL,
              user_id INTEGER NOT NULL,
              contributed INTEGER NOT NULL DEFAULT 0,
              last_active INTEGER NOT NULL,
              title TEXT NOT NULL,
              artifacts TEXT NOT NULL DEFAULT '[]'
            );
            CREATE TABLE thread_messages (
              thread_id TEXT NOT NULL,
              seq INTEGER NOT NULL,
              body TEXT NOT NULL,
              PRIMARY KEY(thread_id, seq)
            );
            CREATE INDEX IF NOT EXISTS idx_threads_active
              ON threads(last_active DESC, thread_id DESC);
            """
        )
        self.conn.commit()
        self.lock_hold_s = 0.0

    def close(self) -> None:
        with self._lock:
            self.conn.close()

    def load_corpus(self, threads: Sequence[ThreadRec], docs: Sequence[DocRec]) -> None:
        with self._lock:
            self.conn.execute("BEGIN")
            self.conn.executemany(
                "INSERT INTO threads(thread_id, agent_id, user_id, contributed, last_active, title, artifacts) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                [
                    (
                        t.thread_id,
                        t.agent_id,
                        t.user_id,
                        t.contributed,
                        t.last_active,
                        t.title,
                        json.dumps(t.artifacts, ensure_ascii=False),
                    )
                    for t in threads
                ],
            )
            self.conn.executemany(
                "INSERT INTO thread_messages(thread_id, seq, body) VALUES (?, ?, ?)",
                [(d.thread_id, int(d.msg_seq or 0), d.text) for d in docs if d.kind == "message"],
            )
            self.conn.commit()

    def fetch_message(self, thread_id: str, seq: int) -> str | None:
        with self._lock:
            row = self.conn.execute(
                "SELECT body FROM thread_messages WHERE thread_id = ? AND seq = ?",
                (thread_id, seq),
            ).fetchone()
            return None if row is None else str(row["body"])

    def fetch_title(self, thread_id: str) -> str | None:
        with self._lock:
            row = self.conn.execute(
                "SELECT title FROM threads WHERE thread_id = ?", (thread_id,)
            ).fetchone()
            return None if row is None else str(row["title"])

    def hydrate_batch(
        self, rows: Sequence[sqlite3.Row]
    ) -> dict[tuple[str, str, str], tuple[str, str]]:
        titles: dict[str, str] = {}
        messages: dict[tuple[str, int], str] = {}
        thread_ids = sorted({str(r["thread_id"]) for r in rows})
        msg_keys = [
            (str(r["thread_id"]), int(r["msg_seq"] or 0))
            for r in rows
            if str(r["kind"]) == "message"
        ]
        with self._lock:
            for i in range(0, len(thread_ids), 400):
                chunk = thread_ids[i : i + 400]
                placeholders = ",".join("?" * len(chunk))
                for row in self.conn.execute(
                    f"SELECT thread_id, title FROM threads WHERE thread_id IN ({placeholders})",
                    chunk,
                ):
                    titles[str(row["thread_id"])] = str(row["title"])
            for thread_id, seq in msg_keys:
                row = self.conn.execute(
                    "SELECT body FROM thread_messages WHERE thread_id = ? AND seq = ?",
                    (thread_id, seq),
                ).fetchone()
                if row is not None:
                    messages[(thread_id, seq)] = str(row["body"])
        out: dict[tuple[str, str, str], tuple[str, str]] = {}
        for row in rows:
            thread_id = str(row["thread_id"])
            kind = str(row["kind"])
            source_key = str(row["source_key"])
            title = titles.get(thread_id, "")
            if kind == "title":
                out[(thread_id, kind, source_key)] = (title, title)
            else:
                body = messages.get((thread_id, int(row["msg_seq"] or 0)))
                if body is None:
                    continue
                out[(thread_id, kind, source_key)] = (body, title)
        return out

    def read_message_batch(
        self, *, limit: int = 100, after: tuple[str, int] | None = None
    ) -> list[sqlite3.Row]:
        with self._lock:
            if after is None:
                return list(
                    self.conn.execute(
                        "SELECT thread_id, seq, body FROM thread_messages "
                        "ORDER BY thread_id, seq LIMIT ?",
                        (limit,),
                    ).fetchall()
                )
            return list(
                self.conn.execute(
                    "SELECT thread_id, seq, body FROM thread_messages "
                    "WHERE thread_id > ? OR (thread_id = ? AND seq > ?) "
                    "ORDER BY thread_id, seq LIMIT ?",
                    (after[0], after[0], after[1], limit),
                ).fetchall()
            )

    def iter_artifact_rows(self, *, batch_size: int = 200) -> Iterator[sqlite3.Row]:
        last_active: int | None = None
        last_tid: str | None = None
        while True:
            t0 = time.perf_counter()
            with self._lock:
                if last_active is None or last_tid is None:
                    rows = self.conn.execute(
                        "SELECT thread_id, agent_id, last_active, artifacts FROM threads "
                        "WHERE artifacts != '[]' "
                        "ORDER BY last_active DESC, thread_id DESC LIMIT ?",
                        (batch_size,),
                    ).fetchall()
                else:
                    rows = self.conn.execute(
                        "SELECT thread_id, agent_id, last_active, artifacts FROM threads "
                        "WHERE artifacts != '[]' AND (last_active < ? OR "
                        "(last_active = ? AND thread_id < ?)) "
                        "ORDER BY last_active DESC, thread_id DESC LIMIT ?",
                        (last_active, last_active, last_tid, batch_size),
                    ).fetchall()
            self.lock_hold_s += time.perf_counter() - t0
            if not rows:
                break
            yield from rows
            if len(rows) < batch_size:
                break
            last_active = int(rows[-1]["last_active"])
            last_tid = str(rows[-1]["thread_id"])

    def write_touch(self, thread_id: str, last_active: int) -> None:
        with self._lock:
            self.conn.execute("BEGIN IMMEDIATE")
            self.conn.execute(
                "UPDATE threads SET last_active = ? WHERE thread_id = ?",
                (last_active, thread_id),
            )
            self.conn.commit()


def parse_artifacts(raw: object) -> list[tuple[str, str]]:
    if raw is None:
        return []
    parsed: object
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except (TypeError, ValueError):
            return []
    else:
        parsed = raw
    if not isinstance(parsed, list):
        return []
    out: list[tuple[str, str]] = []
    seen: set[str] = set()
    for item in parsed:
        path = ""
        agent_id = ""
        if isinstance(item, str):
            path = item.strip()
        elif isinstance(item, dict):
            raw_path = item.get("path")
            if isinstance(raw_path, str):
                path = raw_path.strip()
            raw_agent = item.get("agent_id")
            if isinstance(raw_agent, str):
                agent_id = raw_agent.strip()
        if not path:
            continue
        key = f"{agent_id}\0{path}"
        if key in seen:
            continue
        seen.add(key)
        out.append((path, agent_id))
    return out


def _file_tier(path: str, plan: dict[str, Any]) -> str | None:
    segs = plan["segments"]
    if not segs:
        return None
    norm_path = normalize_text(path.replace("\\", "/"))
    name = normalize_text(Path(path).name)
    suffix = Path(path).suffix
    norm_ext = normalize_text(suffix[1:] if suffix.startswith(".") else suffix)
    query = plan["normalized"]

    def term_hits(seg: str) -> bool:
        bare = seg[1:] if seg.startswith(".") else seg
        return seg in name or seg in norm_path or bare == norm_ext or bare in name

    if not all(term_hits(seg) for seg in segs):
        return None
    if query == name:
        return "filename"
    query_ext = query[1:] if query.startswith(".") else query
    if query_ext == norm_ext or query == f".{norm_ext}":
        return "extension"
    if all((seg in name) or (seg.lstrip(".") == norm_ext) for seg in segs):
        return "filename_substr"
    if all(seg in norm_path or seg.lstrip(".") == norm_ext for seg in segs):
        return "path_substr"
    return None


def files_search_pages(
    store: PrimaryStore, query: str, *, limit: int = PAGE_THREADS
) -> tuple[list[list[dict[str, Any]]], dict[str, float]]:
    plan = prepare_query(query)
    t0 = time.perf_counter()
    store.lock_hold_s = 0.0
    rows = list(store.iter_artifact_rows())
    hold_s = store.lock_hold_s
    tier_rank = {"filename": 0, "extension": 1, "filename_substr": 2, "path_substr": 3}
    ranked: list[tuple[Any, ...]] = []
    for row in rows:
        for path, agent_id in parse_artifacts(row["artifacts"]):
            tier = _file_tier(path, plan)
            if tier is None:
                continue
            ranked.append(
                (
                    tier_rank[tier],
                    -int(row["last_active"]),
                    _desc_text(str(row["thread_id"])),
                    agent_id or str(row["agent_id"]),
                    path,
                    {
                        "thread_id": row["thread_id"],
                        "path": path,
                        "name": Path(path).name,
                        "tier": tier,
                    },
                )
            )
    ranked.sort(key=lambda item: item[:5])
    hits = [item[5] for item in ranked]
    first_page = hits[:limit]
    first_page_s = time.perf_counter() - t0
    pages = [hits[i : i + limit] for i in range(0, len(hits), limit)] or [[]]
    full_s = time.perf_counter() - t0
    del first_page
    return pages, {
        "first_page_s": first_page_s,
        "full_s": full_s,
        "rlock_hold_s": hold_s,
        "hits": float(len(hits)),
    }


def _meta_sort_key(row: sqlite3.Row) -> tuple[Any, ...]:
    seq = int(row["msg_seq"]) if row["msg_seq"] is not None else 0
    return (
        -int(row["last_active"]),
        _desc_text(str(row["thread_id"])),
        -seq,
        -int(row["doc_id"]),
    )


def _row_keyset(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "last_active": int(row["last_active"]),
        "thread_id": str(row["thread_id"]),
        "msg_seq": int(row["msg_seq"]) if row["msg_seq"] is not None else 0,
        "doc_id": int(row["doc_id"]),
    }


def _keyset_order(keyset: dict[str, Any]) -> tuple[Any, ...]:
    return (
        -int(keyset["last_active"]),
        _desc_text(str(keyset["thread_id"])),
        -int(keyset["msg_seq"]),
        -int(keyset["doc_id"]),
    )


class SearchEngine:
    def __init__(
        self,
        index: SqliteSearchIndex,
        store: PrimaryStore,
    ) -> None:
        self.index = index
        self.store = store
        self._cache_query: str | None = None
        self._title_hit_threads: set[str] = set()
        self._phrase_hit_threads: set[str] = set()
        self._phrase_ready = False
        self._sharded_rows: list[sqlite3.Row] = []

    def _prepare_query_cache(self, query: str, plan: dict[str, Any]) -> None:
        if self._cache_query == query:
            return
        self._cache_query = query
        self._title_hit_threads = set()
        self._phrase_hit_threads = set()
        self._phrase_ready = False
        title_scan = bool(plan["single_char_title_only"] or not plan["tokens"])
        self._sharded_rows = [] if title_scan else self.index.sharded_candidate_rows(plan["tokens"])
        keyset: dict[str, Any] | None = None
        while True:
            batch = self.index.fetch_unsharded_batch(
                kind="title",
                tokens=plan["tokens"],
                title_scan=title_scan,
                keyset=keyset,
            )
            sharded = [r for r in self._sharded_rows if str(r["kind"]) == "title"]
            rows = self._merge_batch(batch, sharded, keyset)
            if not rows:
                break
            hydrated = self.store.hydrate_batch(rows)
            for row in rows:
                hit = self._verify_row(row, plan, hydrated)
                if hit is not None:
                    self._title_hit_threads.add(hit.thread_id)
            keyset = _row_keyset(rows[-1])
            if len(batch) < CANDIDATE_BATCH and not any(
                _meta_sort_key(r) > _keyset_order(keyset) for r in sharded
            ):
                break

    def _merge_batch(
        self,
        unsharded: Sequence[sqlite3.Row],
        sharded: Sequence[sqlite3.Row],
        keyset: dict[str, Any] | None,
    ) -> list[sqlite3.Row]:
        extra = [
            row for row in sharded if keyset is None or _meta_sort_key(row) > _keyset_order(keyset)
        ]
        merged = list(unsharded) + extra
        merged.sort(key=_meta_sort_key)
        if unsharded:
            last_unsharded = _meta_sort_key(unsharded[-1])
            merged = [row for row in merged if _meta_sort_key(row) <= last_unsharded]
        return merged[:CANDIDATE_BATCH] if merged else []

    def _verify_row(
        self,
        row: sqlite3.Row,
        plan: dict[str, Any],
        hydrated: dict[tuple[str, str, str], tuple[str, str]],
    ) -> Hit | None:
        kind = str(row["kind"])
        thread_id = str(row["thread_id"])
        source_key = str(row["source_key"])
        payload = hydrated.get((thread_id, kind, source_key))
        if payload is None:
            return None
        text, title = payload
        if kind == "title":
            if not verify_text(normalize_text(title or text), plan, title_only=True):
                return None
            tier = "title"
            snippet = title or text
        else:
            if plan["single_char_title_only"]:
                return None
            norm_body = normalize_text(text)
            if not verify_text(norm_body, plan):
                return None
            tier = "phrase" if is_contiguous_phrase(norm_body, plan) else "multi"
            snippet = text[:80]
        return Hit(
            thread_id=thread_id,
            kind=kind,
            source_key=source_key,
            msg_seq=int(row["msg_seq"]) if row["msg_seq"] is not None else None,
            doc_id=int(row["doc_id"]),
            last_active=int(row["last_active"]),
            tier=tier,
            snippet=snippet,
        )

    def _ensure_phrase_threads(self, plan: dict[str, Any]) -> None:
        if self._phrase_ready or plan["single_char_title_only"]:
            return
        keyset: dict[str, Any] | None = None
        found: set[str] = set()
        while True:
            batch = self.index.fetch_unsharded_batch(
                kind="message",
                tokens=plan["tokens"],
                title_scan=False,
                keyset=keyset,
            )
            sharded = [r for r in self._sharded_rows if str(r["kind"]) == "message"]
            rows = self._merge_batch(batch, sharded, keyset)
            if not rows:
                break
            hydrated = self.store.hydrate_batch(rows)
            for row in rows:
                hit = self._verify_row(row, plan, hydrated)
                if hit is not None and hit.tier == "phrase":
                    found.add(hit.thread_id)
            keyset = _row_keyset(rows[-1])
            if len(batch) < CANDIDATE_BATCH:
                break
        self._phrase_hit_threads = found
        self._phrase_ready = True

    def search_page(
        self,
        query: str,
        *,
        limit: int = PAGE_THREADS,
        cursor: dict[str, Any] | None = None,
    ) -> PageResult:
        plan = prepare_query(query)
        self._prepare_query_cache(query, plan)
        state = dict(cursor or {})
        tier = str(state.get("tier") or "title")
        keyset = state.get("keyset")
        last_emitted = state.get("last_emitted_thread")
        page: list[Hit] = []
        processed = 0
        title_scan = bool(plan["single_char_title_only"] or not plan["tokens"])

        def scan_kind(kind: str, want: str) -> bool:
            nonlocal keyset, last_emitted, processed
            sharded = [r for r in self._sharded_rows if str(r["kind"]) == kind]
            while len(page) < limit:
                batch = self.index.fetch_unsharded_batch(
                    kind=kind,
                    tokens=plan["tokens"],
                    title_scan=title_scan and kind == "title",
                    keyset=keyset,
                )
                rows = self._merge_batch(batch, sharded, keyset)
                if not rows:
                    return True
                hydrated = self.store.hydrate_batch(rows)
                for row in rows:
                    processed += 1
                    keyset = _row_keyset(row)
                    hit = self._verify_row(row, plan, hydrated)
                    if hit is None:
                        if len(page) >= limit:
                            break
                        continue
                    thread_id = hit.thread_id
                    if want == "title":
                        if hit.tier != "title":
                            continue
                    elif want == "phrase":
                        if thread_id in self._title_hit_threads or hit.tier != "phrase":
                            continue
                    else:
                        if (
                            thread_id in self._title_hit_threads
                            or thread_id in self._phrase_hit_threads
                            or hit.tier != "multi"
                        ):
                            continue
                    if thread_id == last_emitted or any(h.thread_id == thread_id for h in page):
                        continue
                    page.append(hit)
                    last_emitted = thread_id
                    if len(page) >= limit:
                        break
                if len(page) >= limit:
                    return False
                if len(batch) < CANDIDATE_BATCH and not any(
                    keyset is not None and _meta_sort_key(r) > _keyset_order(keyset)
                    for r in sharded
                ):
                    return True
            return False

        exhausted = False
        while len(page) < limit and not exhausted:
            if tier == "title":
                done = scan_kind("title", "title")
                if not done:
                    break
                if plan["single_char_title_only"]:
                    exhausted = True
                    break
                tier = "phrase"
                keyset = None
                last_emitted = None
            elif tier == "phrase":
                done = scan_kind("message", "phrase")
                if not done:
                    break
                tier = "multi"
                keyset = None
                last_emitted = None
            elif tier == "multi":
                self._ensure_phrase_threads(plan)
                done = scan_kind("message", "multi")
                if not done:
                    break
                exhausted = True
            else:
                exhausted = True

        next_cursor = None
        if not exhausted:
            next_cursor = {
                "tier": tier,
                "keyset": keyset,
                "last_emitted_thread": last_emitted,
            }
        return PageResult(
            items=page,
            next_cursor=next_cursor,
            scan_pending=False,
            single_char_title_only=bool(plan["single_char_title_only"]),
            processed=processed,
        )

    def search_all(self, query: str) -> list[Hit]:
        pages: list[Hit] = []
        cursor = None
        guard = 0
        while True:
            guard += 1
            if guard > 100000:
                raise RuntimeError("pagination did not terminate")
            page = self.search_page(query, cursor=cursor)
            pages.extend(page.items)
            if not page.next_cursor:
                break
            if (
                cursor
                and page.next_cursor.get("keyset") == cursor.get("keyset")
                and page.next_cursor.get("tier") == cursor.get("tier")
                and not page.items
            ):
                break
            cursor = page.next_cursor
        return pages

    def search_pages(self, query: str, *, limit: int = PAGE_THREADS) -> list[list[Hit]]:
        pages: list[list[Hit]] = []
        cursor = None
        guard = 0
        while True:
            guard += 1
            if guard > 100000:
                raise RuntimeError("pagination did not terminate")
            page = self.search_page(query, limit=limit, cursor=cursor)
            if page.items:
                pages.append(page.items)
            if not page.next_cursor:
                break
            cursor = page.next_cursor
        return pages


def _hit_sort(hit: Hit) -> tuple[Any, ...]:
    return (-hit.last_active, _desc_text(hit.thread_id), -(hit.msg_seq or 0), -hit.doc_id)


def percentile(values: Sequence[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    k = (len(ordered) - 1) * (p / 100.0)
    lo = int(k)
    hi = min(lo + 1, len(ordered) - 1)
    frac = k - lo
    return ordered[lo] * (1.0 - frac) + ordered[hi] * frac


def _docs_from_threads(
    threads: Sequence[ThreadRec], messages: dict[str, list[str]]
) -> list[DocRec]:
    docs: list[DocRec] = []
    for thread in threads:
        docs.append(
            DocRec(
                thread_id=thread.thread_id,
                agent_id=thread.agent_id,
                user_id=thread.user_id,
                contributed=thread.contributed,
                kind="title",
                source_key="title",
                msg_seq=None,
                generation=1,
                last_active=thread.last_active,
                text=thread.title,
                title=thread.title,
            )
        )
        for seq, body in enumerate(messages.get(thread.thread_id, []), start=1):
            docs.append(
                DocRec(
                    thread_id=thread.thread_id,
                    agent_id=thread.agent_id,
                    user_id=thread.user_id,
                    contributed=thread.contributed,
                    kind="message",
                    source_key=f"seq:1:{seq}",
                    msg_seq=seq,
                    generation=1,
                    last_active=thread.last_active,
                    text=body,
                    title=thread.title,
                )
            )
    return docs


def _tid(n: int) -> str:
    return f"t{n:06d}"


def build_probe_corpus() -> tuple[list[ThreadRec], list[DocRec]]:
    threads: list[ThreadRec] = []
    messages: dict[str, list[str]] = {}
    for i, probe in enumerate(TOKEN_PROBES, start=1):
        thread = ThreadRec(
            thread_id=_tid(i),
            agent_id="agent01",
            user_id=1,
            contributed=0,
            last_active=10_000 - i,
            title=f"probe title {i}",
            artifacts=[],
        )
        threads.append(thread)
        messages[thread.thread_id] = [f"prefix {probe} suffix"]
    # Scattered-bigram false positive for 灰度回滚.
    scatter = ThreadRec(
        thread_id=_tid(100),
        agent_id="agent01",
        user_id=1,
        contributed=0,
        last_active=1,
        title="scatter",
        artifacts=[],
    )
    threads.append(scatter)
    messages[scatter.thread_id] = ["灰度 xx 度回 yy 回滚"]
    # Negative distractor.
    distractor = ThreadRec(
        thread_id=_tid(101),
        agent_id="agent01",
        user_id=1,
        contributed=0,
        last_active=2,
        title="other",
        artifacts=[],
    )
    threads.append(distractor)
    messages[distractor.thread_id] = ["completely unrelated english log line"]
    return threads, _docs_from_threads(threads, messages)


def _repeat_to_len(seed: str, n: int) -> str:
    if n <= 0:
        return ""
    return (seed * (n // len(seed) + 1))[:n]


def build_pagination_corpora() -> dict[str, tuple[list[ThreadRec], list[DocRec], str]]:
    cases: dict[str, tuple[list[ThreadRec], list[DocRec], str]] = {}

    # 501st hit: first 500 candidates are scattered bigrams.
    threads: list[ThreadRec] = []
    messages: dict[str, list[str]] = {}
    for i in range(500):
        th = ThreadRec(_tid(i + 1), "agent01", 1, 0, 20_000 - i, f"fp {i}")
        threads.append(th)
        messages[th.thread_id] = ["灰度 xx 度回 yy 回滚"]
    real = ThreadRec(_tid(501), "agent01", 1, 0, 1, "real hit")
    threads.append(real)
    messages[real.thread_id] = ["please 灰度回滚 now"]
    cases["hit_501"] = (threads, _docs_from_threads(threads, messages), "灰度回滚")

    # 3+ empty batches (1500 FPs) then a hit.
    threads = []
    messages = {}
    for i in range(1500):
        th = ThreadRec(_tid(i + 1), "agent01", 1, 0, 30_000 - i, f"fp {i}")
        threads.append(th)
        messages[th.thread_id] = ["灰度 xx 度回 yy 回滚"]
    real = ThreadRec(_tid(1501), "agent01", 1, 0, 1, "late hit")
    threads.append(real)
    messages[real.thread_id] = ["body 灰度回滚"]
    cases["empty_batches"] = (threads, _docs_from_threads(threads, messages), "灰度回滚")

    # One thread with 1001 matching messages + older thread hit.
    threads = []
    messages = {}
    hot = ThreadRec(_tid(1), "agent01", 1, 0, 5000, "hot thread")
    threads.append(hot)
    messages[hot.thread_id] = [f"match 灰度回滚 #{i}" for i in range(1001)]
    old = ThreadRec(_tid(2), "agent01", 1, 0, 10, "old thread")
    threads.append(old)
    messages[old.thread_id] = ["older 灰度回滚 hit"]
    cases["thread_1001"] = (threads, _docs_from_threads(threads, messages), "灰度回滚")

    # 41 distinct threads in one batch.
    threads = []
    messages = {}
    for i in range(41):
        th = ThreadRec(_tid(i + 1), "agent01", 1, 0, 1000 - i, f"thread {i}")
        threads.append(th)
        messages[th.thread_id] = [f"payload 灰度回滚 {i}"]
    cases["forty_one"] = (threads, _docs_from_threads(threads, messages), "灰度回滚")

    # Old title hit ranks ahead of newer body hits; cross-tier dedup.
    threads = []
    messages = {}
    newer = ThreadRec(_tid(1), "agent01", 1, 0, 9000, "newer body only")
    threads.append(newer)
    messages[newer.thread_id] = ["contains 灰度回滚 in body"]
    older = ThreadRec(_tid(2), "agent01", 1, 0, 100, "灰度回滚 title")
    threads.append(older)
    messages[older.thread_id] = ["also 灰度回滚 in body"]
    cases["title_rank"] = (threads, _docs_from_threads(threads, messages), "灰度回滚")

    # Zero hits across >1000 false-positive candidates.
    threads = []
    messages = {}
    for i in range(1200):
        th = ThreadRec(_tid(i + 1), "agent01", 1, 0, 5000 - i, f"fp {i}")
        threads.append(th)
        messages[th.thread_id] = ["灰度 xx 度回 yy 回滚"]
    cases["zero_hits"] = (threads, _docs_from_threads(threads, messages), "灰度回滚")
    return cases


def build_long_message_corpus() -> tuple[list[ThreadRec], list[DocRec]]:
    threads: list[ThreadRec] = []
    messages: dict[str, list[str]] = {}

    # Unique keyword after char 24577 in a 30KB+ log, still 1 shard.
    pad = _repeat_to_len("INFO worker heartbeat status=ok 处理完成\n", 26000)
    body = pad + "UNIQUE_TAIL_KEYWORD_ZX9"
    assert len(body) > 24576
    th = ThreadRec(_tid(1), "agent01", 1, 0, 300, "long log")
    threads.append(th)
    messages[th.thread_id] = [body]

    # Phrase crossing the 16384 window boundary.
    left = _repeat_to_len("a", WINDOW_CHARS - 2)
    body2 = left + "跨窗短语" + _repeat_to_len("b", 100)
    th = ThreadRec(_tid(2), "agent01", 1, 0, 200, "window phrase")
    threads.append(th)
    messages[th.thread_id] = [body2]

    # Forced overflow: high-entropy unique CJK chars so unique tokens exceed budget.
    # Keep a smaller overflow by using stream_token_shards limits at index time?
    # Production limits are large; generate enough unique 2-grams to overflow.
    overflow_chars = [chr(0x4E00 + i) for i in range(34000)]
    overflow = "".join(overflow_chars)
    # Two query words in different shards + phrase spanning a shard boundary.
    # Place markers near the start and far into the overflow body.
    overflow = "STARTWORD " + overflow[:20000] + " 边界短语 " + overflow[20000:] + " ENDWORD"
    th = ThreadRec(_tid(3), "agent01", 1, 0, 100, "overflow")
    threads.append(th)
    messages[th.thread_id] = [overflow]
    return threads, _docs_from_threads(threads, messages)


def build_cjk_corpus() -> tuple[list[ThreadRec], list[DocRec]]:
    threads = [
        ThreadRec(_tid(1), "agent01", 1, 0, 50, "plain title"),
        ThreadRec(_tid(2), "agent01", 1, 0, 40, "another"),
        ThreadRec(_tid(3), "agent01", 1, 0, 30, "title with a"),
        ThreadRec(_tid(4), "agent01", 1, 0, 20, "numeric 1 title"),
        ThreadRec(_tid(5), "agent01", 1, 0, 10, "mixed"),
    ]
    messages = {
        _tid(1): ["今日灰度回滚完成"],
        _tid(2): ["薄雾与滚动发布"],
        _tid(3): ["body has letter a inside"],
        _tid(4): ["body has digit 1 inside"],
        _tid(5): ["灰度 a 混合 滚 查询"],
    }
    return threads, _docs_from_threads(threads, messages)


def _artifact_list(kind: str, thread_no: int) -> list[Any]:
    if kind == "zero":
        return []
    if kind == "few":
        return [
            f"reports/thread{thread_no}/summary.xlsx",
            {"path": f"src/app_{thread_no}.py", "agent_id": "agent01"},
            f"notes/readme{thread_no}.md",
        ]
    out: list[Any] = []
    for i in range(200):
        out.append(f"bulk/t{thread_no}/file_{i:03d}.txt")
    out[0] = f"bulk/t{thread_no}/report.xlsx"
    out[1] = f"nested/path/special_name_{thread_no}.log"
    return out


def build_bench_corpus(
    n_docs: int, *, seed: int = 20261221
) -> tuple[list[ThreadRec], list[DocRec]]:
    rng = random.Random(seed)
    n_docs = max(1, n_docs)
    msgs_per_thread = 10
    n_threads = max(1, (n_docs + msgs_per_thread - 1) // msgs_per_thread)
    long_every = 20  # 5%
    threads: list[ThreadRec] = []
    messages: dict[str, list[str]] = {}
    produced = 0
    cjk_fill = "会议纪要讨论搜索方案与回滚计划的细节"
    en_fill = "INFO request handled status=200 path=/api/threads latency_ms=12"
    for t_i in range(n_threads):
        if produced >= n_docs:
            break
        kind = ("zero", "few", "many")[t_i % 3]
        title = f"会话 {t_i} 灰度发布"
        if t_i % 17 == 0:
            title = f"title HTTP_429 handler {t_i}"
        thread = ThreadRec(
            thread_id=_tid(t_i + 1),
            agent_id="agent01",
            user_id=1,
            contributed=0,
            last_active=1_000_000 - t_i,
            title=title,
            artifacts=_artifact_list(
                "few" if kind == "few" else ("zero" if kind == "zero" else "many"), t_i
            ),
        )
        if kind == "many":
            thread.artifacts = _artifact_list("many", t_i)
        threads.append(thread)
        bodies: list[str] = []
        for _m_i in range(msgs_per_thread):
            if produced >= n_docs:
                break
            produced += 1
            if produced % long_every == 0:
                size = rng.randint(30 * 1024, 200 * 1024)
                line = "2026-12-21 INFO worker heartbeat status=ok 处理完成 code=HTTP_429\n"
                body = _repeat_to_len(line, size)
                if produced % 200 == 0:
                    body += "\nLONG_TAIL_HIT_QWERTY"
            else:
                body = f"{cjk_fill} {en_fill} msg={produced} thread={t_i} {'的' * (produced % 5)} "
                if produced % 11 == 0:
                    body += " 灰度回滚 "
                if produced % 29 == 0:
                    body += " 薄 "
                if produced % 13 == 0:
                    body += " 滚 "
                if produced % 41 == 0:
                    body += " HTTP_429 foo() C++ "
            bodies.append(body)
        messages[thread.thread_id] = bodies

    # Forced overflow document on the last thread.
    overflow_chars = "".join(chr(0x4E00 + i) for i in range(34000))
    overflow = (
        "STARTWORD " + overflow_chars[:20000] + " 边界短语 " + overflow_chars[20000:] + " ENDWORD"
    )
    last = threads[-1]
    messages[last.thread_id].append(overflow)

    # Dedicated 500-candidate spillover: 600 scattered-bigram false positives
    # ranked ahead of one true contiguous hit.
    scatter = "跨批 xx 批复 yy 复核 zz 核测 ww 测试"
    for i in range(600):
        thread = ThreadRec(
            thread_id=_tid(90_000 + i),
            agent_id="agent01",
            user_id=1,
            contributed=0,
            last_active=2_000_000 - i,
            title=f"spillover fp {i}",
            artifacts=[],
        )
        threads.append(thread)
        messages[thread.thread_id] = [scatter]
    hit = ThreadRec(
        thread_id=_tid(90_600),
        agent_id="agent01",
        user_id=1,
        contributed=0,
        last_active=1,
        title="spillover true hit",
        artifacts=[],
    )
    threads.append(hit)
    messages[hit.thread_id] = ["请执行跨批复核测试"]
    return threads, _docs_from_threads(threads, messages)


def _hit_ids(hits: Sequence[Hit]) -> list[tuple[Any, ...]]:
    return [(h.thread_id, h.tier, h.kind, h.source_key) for h in hits]


def _page_ids(pages: Sequence[Sequence[Hit]]) -> list[list[tuple[Any, ...]]]:
    return [_hit_ids(page) for page in pages]


class Harness:
    def __init__(self, workdir: Path, fts_mode: str = "contentless_delete") -> None:
        self.workdir = workdir
        self.fts_mode = fts_mode
        self.primary_path = workdir / "octop.db"
        self.search_path = workdir / "octop.db.search.db"

    def build(
        self, threads: Sequence[ThreadRec], docs: Sequence[DocRec]
    ) -> tuple[PrimaryStore, SqliteSearchIndex, SearchEngine, dict[str, Any]]:
        self.workdir.mkdir(parents=True, exist_ok=True)
        if self.primary_path.exists():
            self.primary_path.unlink()
        if self.search_path.exists():
            self.search_path.unlink()
        store = PrimaryStore(self.primary_path)
        store.load_corpus(threads, docs)
        index = SqliteSearchIndex(self.search_path, fts_mode=self.fts_mode)
        stats = index.index_docs(docs)
        engine = SearchEngine(index, store)
        return store, index, engine, stats


def _compare_query(engine: SearchEngine, docs: Sequence[DocRec], query: str) -> dict[str, Any]:
    naive_pages = naive_search_pages(docs, query)
    indexed_pages = engine.search_pages(query)
    naive_flat = [h for page in naive_pages for h in page]
    indexed_flat = [h for page in indexed_pages for h in page]
    ok = _page_ids(naive_pages) == _page_ids(indexed_pages)
    return {
        "query": query,
        "ok": ok,
        "naive": _hit_ids(naive_flat),
        "indexed": _hit_ids(indexed_flat),
        "naive_pages": [len(p) for p in naive_pages],
        "indexed_pages": [len(p) for p in indexed_pages],
        "single_char_title_only": prepare_query(query)["single_char_title_only"]
        if not _query_rejected(query)
        else False,
    }


def _query_rejected(query: str) -> bool:
    try:
        prepare_query(query)
        return False
    except QueryRejected:
        return True


def run_correctness_sqlite(workdir: Path, fts_mode: str) -> dict[str, Any]:
    results: list[dict[str, Any]] = []
    failures: list[str] = []

    def record(name: str, payload: dict[str, Any]) -> None:
        payload = {"name": name, **payload}
        results.append(payload)
        if not payload.get("ok", False):
            failures.append(name)

    # Token probes.
    threads, docs = build_probe_corpus()
    h = Harness(workdir / "probes", fts_mode)
    _store, index, engine, _stats = h.build(threads, docs)
    try:
        for probe in TOKEN_PROBES:
            cmp = _compare_query(engine, docs, probe)
            record(f"probe_positive:{probe}", cmp)
            negative = probe + "___nohit___"
            # Negative: mutated query should not return the original probe thread
            # unless the mutation still matches. Compare against naive oracle.
            try:
                cmp_neg = _compare_query(engine, docs, negative)
                record(f"probe_negative:{probe}", cmp_neg)
            except QueryRejected:
                record(f"probe_negative:{probe}", {"ok": True, "rejected": True})
        scatter = _compare_query(engine, docs, "灰度回滚")
        scatter_ok = scatter["ok"] and all(item[0] != _tid(100) for item in scatter["indexed"])
        record("scattered_bigram_rejection", {**scatter, "ok": scatter_ok})
        rejected = False
        try:
            prepare_query("汉" * 300)
        except QueryRejected:
            rejected = True
        record("query_length_guard_chars", {"ok": rejected})
        rejected_toks = False
        long_tok_query = " ".join(f"tok{i:03d}xx" for i in range(80))
        try:
            prepare_query(long_tok_query)
        except QueryRejected:
            rejected_toks = True
        # 80 unique words produce well over 128 2-grams.
        record("query_length_guard_tokens", {"ok": rejected_toks, "query": long_tok_query})
    finally:
        index.close()
        _store.close()

    for name, (threads, docs, query) in build_pagination_corpora().items():
        h = Harness(workdir / name, fts_mode)
        store, index, engine, _stats = h.build(threads, docs)
        try:
            cmp = _compare_query(engine, docs, query)
            extra_ok = True
            if name == "hit_501":
                extra_ok = bool(cmp["indexed"]) and cmp["indexed_pages"][0] >= 1
            elif name == "empty_batches":
                extra_ok = bool(cmp["indexed"]) and cmp["indexed"][0][0] == _tid(1501)
            elif name == "thread_1001":
                ids = [item[0] for item in cmp["indexed"]]
                extra_ok = _tid(1) in ids and _tid(2) in ids
            elif name == "forty_one":
                extra_ok = cmp["indexed_pages"] == [20, 20, 1] and cmp["naive_pages"] == [
                    20,
                    20,
                    1,
                ]
            elif name == "title_rank":
                extra_ok = bool(cmp["indexed"]) and cmp["indexed"][0][0] == _tid(2)
                extra_ok = extra_ok and cmp["indexed"][0][1] == "title"
                extra_ok = extra_ok and len({item[0] for item in cmp["indexed"]}) == len(
                    cmp["indexed"]
                )
            elif name == "zero_hits":
                extra_ok = cmp["indexed"] == []
            record(name, {**cmp, "ok": cmp["ok"] and extra_ok})
        finally:
            index.close()
            store.close()

    threads, docs = build_long_message_corpus()
    h = Harness(workdir / "long", fts_mode)
    store, index, engine, _stats = h.build(threads, docs)
    try:
        shards_long = stream_token_shards(docs[1].text)
        record(
            "long_tail_single_shard",
            {
                **_compare_query(engine, docs, "UNIQUE_TAIL_KEYWORD_ZX9"),
                "shard_count": len(shards_long),
                "ok": len(shards_long) == 1
                and _compare_query(engine, docs, "UNIQUE_TAIL_KEYWORD_ZX9")["ok"],
            },
        )
        record("window_boundary_phrase", _compare_query(engine, docs, "跨窗短语"))
        overflow_text = [d.text for d in docs if d.thread_id == _tid(3) and d.kind == "message"][0]
        overflow_shards = stream_token_shards(overflow_text)
        cmp_words = _compare_query(engine, docs, "STARTWORD ENDWORD")
        cmp_phrase = _compare_query(engine, docs, "边界短语")
        record(
            "forced_multishard",
            {
                "ok": len(overflow_shards) > 1 and cmp_words["ok"] and cmp_phrase["ok"],
                "shard_count": len(overflow_shards),
                "words": cmp_words,
                "phrase": cmp_phrase,
            },
        )
    finally:
        index.close()
        store.close()

    threads, docs = build_cjk_corpus()
    h = Harness(workdir / "cjk", fts_mode)
    store, index, engine, _stats = h.build(threads, docs)
    try:
        for q in ("滚", "薄", "的"):
            record(f"cjk_single:{q}", _compare_query(engine, docs, q))
        record("mixed_灰度_a", _compare_query(engine, docs, "灰度 a"))
        record("mixed_灰度_滚", _compare_query(engine, docs, "灰度 滚"))
        for q in ("a", "1"):
            cmp = _compare_query(engine, docs, q)
            page = engine.search_page(q)
            record(
                f"non_cjk_title_only:{q}",
                {
                    **cmp,
                    "ok": cmp["ok"] and page.single_char_title_only,
                    "single_char_title_only": page.single_char_title_only,
                },
            )
    finally:
        index.close()
        store.close()

    return {
        "ok": not failures,
        "failures": failures,
        "passed": sum(1 for r in results if r.get("ok")),
        "total": len(results),
        "results": results,
        "fts_mode": fts_mode,
    }


def _time_query(engine: SearchEngine, query: str, rounds: int) -> list[float]:
    samples: list[float] = []
    for _ in range(rounds):
        t0 = time.perf_counter()
        engine.search_page(query)
        samples.append((time.perf_counter() - t0) * 1000.0)
    return samples


def _latency_block(cold_ms: float, warm: Sequence[float]) -> dict[str, float]:
    return {
        "cold_ms": cold_ms,
        "warm_p50_ms": percentile(warm, 50),
        "warm_p95_ms": percentile(warm, 95),
        "warm_avg_ms": statistics.fmean(warm) if warm else 0.0,
    }


def _measure_writes(store: PrimaryStore, thread_id: str, n: int = 200) -> list[float]:
    samples: list[float] = []
    for i in range(n):
        t0 = time.perf_counter()
        store.write_touch(thread_id, 2_000_000 + i)
        samples.append((time.perf_counter() - t0) * 1000.0)
    return samples


def run_bench_sqlite(workdir: Path, n_docs: int, fts_mode: str, rounds: int = 8) -> dict[str, Any]:
    threads, docs = build_bench_corpus(n_docs)
    h = Harness(workdir / f"bench-{fts_mode}", fts_mode)
    t_build0 = time.perf_counter()
    store, index, engine, stats = h.build(threads, docs)
    build_s = time.perf_counter() - t_build0
    raw_bytes = stats["raw_bytes"] or 1
    index_bytes = stats["index_bytes"]
    ratio = index_bytes / raw_bytes

    queries = {
        "phrase": "灰度回滚",
        "multiword": "灰度 发布",
        "rare_cjk": "薄",
        "rare_cjk_gun": "滚",
        "highfreq_cjk": "的",
        "spillover": "跨批复核测试",
        "long_tail": "LONG_TAIL_HIT_QWERTY",
        "overflow_words": "STARTWORD ENDWORD",
        "overflow_phrase": "边界短语",
    }
    latency: dict[str, Any] = {}
    try:
        for name, query in queries.items():
            t0 = time.perf_counter()
            engine.search_page(query)
            cold = (time.perf_counter() - t0) * 1000.0
            warm = _time_query(engine, query, rounds)
            latency[name] = _latency_block(cold, warm)

        t0 = time.perf_counter()
        pages = engine.search_pages("灰度回滚")
        full_ms = (time.perf_counter() - t0) * 1000.0
        latency["full_pagination"] = {
            "cold_ms": full_ms,
            "pages": len(pages),
            "threads": sum(len(p) for p in pages),
        }

        file_metrics: dict[str, Any] = {}
        for label, query in (
            ("all_hit", "xlsx"),
            ("files_hit", "report.xlsx"),
            ("files_ext", ".xlsx"),
            ("files_substr", "summary"),
            ("files_path", "nested/path"),
            ("files_nohit", "zzz_no_such_file_zzz"),
        ):
            pages_f, metrics = files_search_pages(store, query)
            file_metrics[label] = {
                **metrics,
                "pages": len(pages_f),
                "first_page_hits": len(pages_f[0]) if pages_f else 0,
            }

        baseline = _measure_writes(store, threads[0].thread_id)
        # Concurrent backfill: reindex on a background thread while measuring writes.
        stop = threading.Event()

        def _backfill() -> None:
            conn = sqlite3.connect(str(h.search_path))
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA synchronous=NORMAL")
            after: tuple[str, int] | None = None
            while not stop.is_set():
                batch = store.read_message_batch(limit=100, after=after)
                if not batch:
                    after = None
                    time.sleep(0.02)
                    continue
                for row in batch:
                    source_key = f"seq:1:{int(row['seq'])}"
                    meta = conn.execute(
                        "SELECT doc_id FROM search_doc_meta "
                        "WHERE thread_id = ? AND kind = 'message' AND source_key = ? "
                        "AND chunk_no = 0",
                        (str(row["thread_id"]), source_key),
                    ).fetchone()
                    if meta is None:
                        continue
                    shards = stream_token_shards(str(row["body"]))
                    tokens = shards[0] if shards else []
                    doc_id = int(meta["doc_id"])
                    conn.execute("DELETE FROM search_fts WHERE rowid = ?", (doc_id,))
                    conn.execute(
                        "INSERT INTO search_fts(rowid, tokens) VALUES (?, ?)",
                        (doc_id, " ".join(tokens)),
                    )
                    conn.execute(
                        "UPDATE search_doc_meta SET generation = generation WHERE doc_id = ?",
                        (doc_id,),
                    )
                conn.commit()
                last = batch[-1]
                after = (str(last["thread_id"]), int(last["seq"]))
                time.sleep(0.02)
            conn.close()

        worker = threading.Thread(target=_backfill, daemon=True)
        worker.start()
        during = _measure_writes(store, threads[0].thread_id)
        stop.set()
        worker.join(timeout=5)
        base_p95 = percentile(baseline, 95)
        during_p95 = percentile(during, 95)
        degrade = 0.0 if base_p95 == 0 else (during_p95 - base_p95) / base_p95
        return {
            "db": "sqlite",
            "fts_mode": fts_mode,
            "docs": n_docs,
            "threads": len(threads),
            "logical_docs": len(docs),
            "build_s": build_s,
            "index_s": stats["build_s"],
            "raw_bytes": raw_bytes,
            "index_bytes": index_bytes,
            "size_ratio": ratio,
            "latency": latency,
            "files": file_metrics,
            "write_p95_baseline_ms": base_p95,
            "write_p95_during_backfill_ms": during_p95,
            "write_p95_degrade": degrade,
            "targets": {
                "p95_ms": TARGET_P95_MS,
                "size_ratio": TARGET_SIZE_RATIO,
                "write_degrade": TARGET_WRITE_DEGRADE,
            },
        }
    finally:
        index.close()
        store.close()


def try_import_psycopg() -> Any:
    try:
        import psycopg

        return psycopg
    except ImportError:
        return None


def resolve_pg_dsn(cli_dsn: str | None) -> str | None:
    return cli_dsn or os.environ.get("OCTOP_BENCH_PG_DSN") or None


def probe_pg(dsn: str) -> tuple[bool, str]:
    psycopg = try_import_psycopg()
    if psycopg is None:
        return False, "psycopg is not installed"
    try:
        with psycopg.connect(dsn, connect_timeout=3) as conn:
            conn.execute("SELECT 1")
        return True, "ok"
    except Exception as exc:  # noqa: BLE001 - probe must never crash SQLite runs
        return False, str(exc)


PG_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS thread_search_docs (
  doc_id       BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  thread_id    TEXT NOT NULL,
  agent_id     TEXT NOT NULL,
  user_id      BIGINT NOT NULL,
  contributed  SMALLINT NOT NULL DEFAULT 0,
  kind         TEXT NOT NULL,
  source_key   TEXT NOT NULL,
  chunk_no     INTEGER NOT NULL DEFAULT 0,
  shard_count  INTEGER NOT NULL DEFAULT 1,
  msg_seq      BIGINT,
  generation   INTEGER NOT NULL DEFAULT 1,
  last_active  BIGINT NOT NULL,
  body         TEXT NOT NULL,
  title        TEXT NOT NULL,
  search_tsv   TSVECTOR NOT NULL,
  UNIQUE(thread_id, kind, source_key, chunk_no)
);
"""


class PostgresSearchIndex:
    def __init__(self, dsn: str, schema: str) -> None:
        psycopg = try_import_psycopg()
        if psycopg is None:
            raise RuntimeError("psycopg is required for PostgreSQL benchmarks")
        self.psycopg = psycopg
        self.dsn = dsn
        self.schema = schema
        self.conn = psycopg.connect(dsn)
        self.conn.execute(f"CREATE SCHEMA IF NOT EXISTS {schema}")
        self.conn.execute(f"SET search_path TO {schema}")
        self.conn.execute(PG_SCHEMA_SQL)
        self.conn.commit()

    def close(self) -> None:
        try:
            self.conn.execute(f"DROP SCHEMA IF EXISTS {self.schema} CASCADE")
            self.conn.commit()
        finally:
            self.conn.close()

    def index_docs(self, docs: Sequence[DocRec], *, fastupdate: bool) -> dict[str, Any]:
        t0 = time.perf_counter()
        raw_bytes = 0
        with self.conn.cursor() as cur:
            cur.execute("TRUNCATE thread_search_docs")
            for doc in docs:
                raw_bytes += len(doc.text.encode("utf-8"))
                shards = stream_token_shards(doc.text)
                shard_count = len(shards)
                for chunk_no, tokens in enumerate(shards):
                    for tok in tokens:
                        if not ENCODED_TOKEN_RE.fullmatch(tok):
                            raise ValueError(tok)
                    cur.execute(
                        """
                        INSERT INTO thread_search_docs(
                          thread_id, agent_id, user_id, contributed, kind, source_key,
                          chunk_no, shard_count, msg_seq, generation, last_active,
                          body, title, search_tsv
                        ) VALUES (
                          %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                          array_to_tsvector(%s::text[])
                        )
                        """,
                        (
                            doc.thread_id,
                            doc.agent_id,
                            doc.user_id,
                            doc.contributed,
                            doc.kind,
                            doc.source_key,
                            chunk_no,
                            shard_count,
                            doc.msg_seq,
                            doc.generation,
                            doc.last_active,
                            doc.text,
                            doc.title,
                            tokens,
                        ),
                    )
            cur.execute("DROP INDEX IF EXISTS idx_thread_search_docs_tsv")
            flag = "on" if fastupdate else "off"
            cur.execute(
                "CREATE INDEX idx_thread_search_docs_tsv ON thread_search_docs "
                f"USING GIN (search_tsv) WITH (fastupdate={flag})"
            )
            cur.execute(
                "CREATE INDEX IF NOT EXISTS idx_thread_search_docs_scope "
                "ON thread_search_docs (agent_id, last_active DESC, doc_id DESC)"
            )
            cur.execute(
                "CREATE INDEX IF NOT EXISTS idx_thread_search_docs_sharded "
                "ON thread_search_docs (thread_id, kind, source_key) WHERE shard_count > 1"
            )
        self.conn.commit()
        self.conn.execute("ANALYZE thread_search_docs")
        self.conn.commit()
        size = self.conn.execute("SELECT pg_total_relation_size('thread_search_docs')").fetchone()[
            0
        ]
        return {
            "build_s": time.perf_counter() - t0,
            "raw_bytes": raw_bytes,
            "index_bytes": int(size),
            "fastupdate": fastupdate,
        }

    def search_page(self, query: str) -> list[tuple[Any, ...]]:
        plan = prepare_query(query)
        tokens = plan["tokens"]
        for tok in tokens:
            if not ENCODED_TOKEN_RE.fullmatch(tok):
                raise QueryRejected(tok)
        with self.conn.transaction():
            self.conn.execute("SET LOCAL statement_timeout = '2000ms'")
            if plan["single_char_title_only"] or not tokens:
                rows = self.conn.execute(
                    "SELECT thread_id, kind, source_key, msg_seq, doc_id, last_active, body, title "
                    "FROM thread_search_docs WHERE kind = 'title' AND chunk_no = 0 "
                    "ORDER BY last_active DESC, thread_id DESC, doc_id DESC"
                ).fetchall()
            else:
                rows = self.conn.execute(
                    """
                    SELECT thread_id, kind, source_key, msg_seq, doc_id, last_active, body, title,
                           shard_count, chunk_no
                    FROM thread_search_docs
                    WHERE search_tsv @@ (
                      SELECT string_agg(t, ' & ')::tsquery FROM unnest(%s::text[]) AS t
                    )
                    ORDER BY last_active DESC, thread_id DESC, msg_seq DESC NULLS LAST, doc_id DESC
                    """,
                    (tokens,),
                ).fetchall()
        # Verification + thread dedup, same tiers as SQLite.
        hits: list[Hit] = []
        for row in rows:
            kind = row[1]
            text = row[7] if kind == "title" else row[6]
            dummy = sqlite3.Row  # placate type checkers; unused
            del dummy
            plan_title = kind == "title"
            norm = normalize_text(text)
            if not verify_text(norm, plan, title_only=plan_title):
                continue
            if kind == "title":
                tier = "title"
            elif is_contiguous_phrase(norm, plan):
                tier = "phrase"
            else:
                tier = "multi"
            hits.append(
                Hit(
                    thread_id=row[0],
                    kind=kind,
                    source_key=row[2],
                    msg_seq=row[3],
                    doc_id=int(row[4]),
                    last_active=int(row[5]),
                    tier=tier,
                    snippet=text[:80],
                )
            )
        # Cross-shard: if MATCH missed split docs, scan sharded groups.
        has_sharded = self.conn.execute(
            "SELECT 1 FROM thread_search_docs WHERE shard_count > 1 LIMIT 1"
        ).fetchone()
        if has_sharded and tokens and not plan["single_char_title_only"]:
            needed = set(tokens)
            found_map: dict[tuple[str, str, str], set[str]] = {}
            for tok in tokens:
                rows_tok = self.conn.execute(
                    """
                    SELECT thread_id, kind, source_key
                    FROM thread_search_docs
                    WHERE shard_count > 1 AND search_tsv @@ to_tsquery('simple', %s)
                    """,
                    (tok,),
                ).fetchall()
                for thread_id, kind, source_key in rows_tok:
                    found_map.setdefault((thread_id, kind, source_key), set()).add(tok)
            for (thread_id, kind, source_key), found in found_map.items():
                if needed <= found:
                    shard_rows = self.conn.execute(
                        "SELECT body, title, msg_seq, last_active, doc_id, chunk_no "
                        "FROM thread_search_docs WHERE thread_id=%s AND kind=%s AND source_key=%s",
                        (thread_id, kind, source_key),
                    ).fetchall()
                    canonical = None
                    body = ""
                    title = ""
                    msg_seq = None
                    last_active = 0
                    for srow in shard_rows:
                        body = srow[0]
                        title = srow[1]
                        msg_seq = srow[2]
                        last_active = int(srow[3])
                        if int(srow[5]) == 0:
                            canonical = int(srow[4])
                    if canonical is None:
                        continue
                    text = title if kind == "title" else body
                    norm = normalize_text(text)
                    if verify_text(norm, plan, title_only=(kind == "title")):
                        hits.append(
                            Hit(
                                thread_id=thread_id,
                                kind=kind,
                                source_key=source_key,
                                msg_seq=msg_seq,
                                doc_id=canonical,
                                last_active=last_active,
                                tier="title"
                                if kind == "title"
                                else ("phrase" if is_contiguous_phrase(norm, plan) else "multi"),
                            )
                        )
        # Dedup by thread / tier like the naive oracle.
        title_best: dict[str, Hit] = {}
        phrase_best: dict[str, Hit] = {}
        multi_best: dict[str, Hit] = {}
        for hit in hits:
            bucket = (
                title_best
                if hit.tier == "title"
                else phrase_best
                if hit.tier == "phrase"
                else multi_best
            )
            prev = bucket.get(hit.thread_id)
            if prev is None or _hit_better(hit, prev):
                bucket[hit.thread_id] = hit
        title_threads = set(title_best)
        phrase_best = {k: v for k, v in phrase_best.items() if k not in title_threads}
        phrase_threads = set(phrase_best)
        multi_best = {
            k: v
            for k, v in multi_best.items()
            if k not in title_threads and k not in phrase_threads
        }
        ordered = (
            sorted(title_best.values(), key=_hit_sort)
            + sorted(phrase_best.values(), key=_hit_sort)
            + sorted(multi_best.values(), key=_hit_sort)
        )
        return [(h.thread_id, h.tier, h.kind, h.source_key) for h in ordered[:PAGE_THREADS]]


def run_correctness_pg(dsn: str, workdir: Path) -> dict[str, Any]:
    del workdir
    schema = f"bench_search_{os.getpid()}_{int(time.time())}"
    index = PostgresSearchIndex(dsn, schema)
    failures: list[str] = []
    results: list[dict[str, Any]] = []
    try:
        threads, docs = build_probe_corpus()
        index.index_docs(docs, fastupdate=False)
        for probe in TOKEN_PROBES:
            naive = _hit_ids(naive_rank_hits(docs, probe)[:PAGE_THREADS])
            indexed = index.search_page(probe)
            ok = naive == indexed
            results.append({"name": f"pg_probe:{probe}", "ok": ok})
            if not ok:
                failures.append(f"pg_probe:{probe}")
        threads, docs = build_cjk_corpus()
        index.index_docs(docs, fastupdate=False)
        for q in ("滚", "薄", "的", "灰度 a", "灰度 滚", "a", "1"):
            naive = _hit_ids(naive_rank_hits(docs, q)[:PAGE_THREADS])
            indexed = index.search_page(q)
            ok = naive == indexed
            results.append({"name": f"pg_cjk:{q}", "ok": ok, "naive": naive, "indexed": indexed})
            if not ok:
                failures.append(f"pg_cjk:{q}")
    finally:
        index.close()
    return {
        "ok": not failures,
        "failures": failures,
        "passed": sum(1 for r in results if r.get("ok")),
        "total": len(results),
        "results": results,
    }


def run_bench_pg(dsn: str, n_docs: int, rounds: int = 6) -> dict[str, Any]:
    threads, docs = build_bench_corpus(n_docs)
    del threads
    out: dict[str, Any] = {"db": "postgres", "docs": n_docs, "modes": {}}
    for fastupdate in (False, True):
        schema = f"bench_search_{os.getpid()}_{int(time.time())}_{int(fastupdate)}"
        index = PostgresSearchIndex(dsn, schema)
        try:
            stats = index.index_docs(docs, fastupdate=fastupdate)
            latency: dict[str, Any] = {}
            for name, query in (
                ("phrase", "灰度回滚"),
                ("multiword", "灰度 发布"),
                ("rare_cjk", "薄"),
                ("highfreq_cjk", "的"),
            ):
                t0 = time.perf_counter()
                index.search_page(query)
                cold = (time.perf_counter() - t0) * 1000.0
                warm: list[float] = []
                for _ in range(rounds):
                    t1 = time.perf_counter()
                    index.search_page(query)
                    warm.append((time.perf_counter() - t1) * 1000.0)
                latency[name] = _latency_block(cold, warm)
            raw = stats["raw_bytes"] or 1
            out["modes"]["fastupdate_on" if fastupdate else "fastupdate_off"] = {
                **stats,
                "size_ratio": stats["index_bytes"] / raw,
                "latency": latency,
            }
        finally:
            index.close()
    return out


def print_correctness(report: dict[str, Any]) -> None:
    status = "PASS" if report["ok"] else "FAIL"
    print(
        f"Correctness [{report.get('fts_mode', report.get('db', ''))}]: "
        f"{status} {report['passed']}/{report['total']}"
    )
    if report["failures"]:
        print("Failures:")
        for name in report["failures"]:
            print(f"  - {name}")
            for item in report["results"]:
                if item.get("name") == name:
                    print(f"    {json.dumps(item, ensure_ascii=False)[:500]}")


def print_bench_table(reports: Sequence[dict[str, Any]]) -> None:
    print()
    print("=== Thread search benchmark ===")
    print(
        f"Targets: P95 <= {TARGET_P95_MS:.0f} ms, primary size <= {TARGET_SIZE_RATIO:.1f}x, "
        f"write P95 degradation <= {TARGET_WRITE_DEGRADE:.0%}"
    )
    for report in reports:
        if report.get("db") == "sqlite":
            print()
            print(
                f"SQLite fts_mode={report['fts_mode']} docs={report['docs']} "
                f"threads={report['threads']}"
            )
            raw_mb = report["raw_bytes"] / (1024 * 1024)
            index_mb = report["index_bytes"] / (1024 * 1024)
            print(
                f"  build={report['build_s']:.2f}s index={report['index_s']:.2f}s "
                f"raw_mb={raw_mb:.2f} index_mb={index_mb:.2f} "
                f"ratio={report['size_ratio']:.3f}x "
                f"(target <= {TARGET_SIZE_RATIO}x)"
            )
            print(
                f"  write P95 baseline={report['write_p95_baseline_ms']:.3f} ms "
                f"during_backfill={report['write_p95_during_backfill_ms']:.3f} ms "
                f"degrade={report['write_p95_degrade']:.1%} "
                f"(target <= {TARGET_WRITE_DEGRADE:.0%})"
            )
            print(
                f"  {'query':<18} {'cold_ms':>10} {'warm_p50':>10} {'warm_p95':>10} {'p95_ok':>8}"
            )
            for name, block in report["latency"].items():
                if "warm_p95_ms" not in block:
                    print(
                        f"  {name:<18} {block.get('cold_ms', 0):>10.2f} "
                        f"{'':>10} {'':>10} pages={block.get('pages')}"
                    )
                    continue
                ok = "yes" if block["warm_p95_ms"] <= TARGET_P95_MS else "NO"
                print(
                    f"  {name:<18} {block['cold_ms']:10.2f} {block['warm_p50_ms']:10.2f} "
                    f"{block['warm_p95_ms']:10.2f} {ok:>8}"
                )
            print("  files:")
            for name, block in report["files"].items():
                print(
                    f"    {name:<16} first={block['first_page_s'] * 1000:.2f} ms "
                    f"full={block['full_s'] * 1000:.2f} ms "
                    f"rlock={block['rlock_hold_s'] * 1000:.2f} ms hits={int(block['hits'])}"
                )
        elif report.get("db") == "postgres":
            print()
            print(f"PostgreSQL docs={report['docs']}")
            for mode, block in report["modes"].items():
                print(
                    f"  {mode}: build={block['build_s']:.2f}s "
                    f"index_bytes={block['index_bytes']} ratio={block['size_ratio']:.3f}x"
                )
                for name, lat in block["latency"].items():
                    ok = "yes" if lat["warm_p95_ms"] <= TARGET_P95_MS else "NO"
                    print(
                        f"    {name:<16} cold={lat['cold_ms']:.2f} "
                        f"p50={lat['warm_p50_ms']:.2f} p95={lat['warm_p95_ms']:.2f} {ok}"
                    )
        elif report.get("skipped"):
            print()
            print(f"PostgreSQL skipped: {report.get('reason')}")


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Octop dual-DB thread search PR0 harness")
    p.add_argument("--mode", choices=("correctness", "bench", "all"), default="all")
    p.add_argument("--db", choices=("sqlite", "postgres", "both"), default="sqlite")
    p.add_argument("--docs", type=int, default=100000)
    p.add_argument("--pg-dsn", default=None)
    p.add_argument("--json-out", default=None)
    p.add_argument("--workdir", default=None)
    p.add_argument(
        "--fts-mode",
        choices=("contentless_delete", "fallback", "both"),
        default="both",
    )
    p.add_argument("--rounds", type=int, default=8)
    return p.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    workdir = (
        Path(args.workdir) if args.workdir else Path(tempfile.mkdtemp(prefix="octop-search-bench-"))
    )
    workdir.mkdir(parents=True, exist_ok=True)
    payload: dict[str, Any] = {
        "sqlite_version": sqlite3.sqlite_version,
        "workdir": str(workdir),
        "mode": args.mode,
        "db": args.db,
        "docs": args.docs,
    }
    exit_code = 0

    probe = sqlite3.connect(":memory:")
    has_primary = sqlite_supports_contentless_delete(probe)
    probe.close()
    fts_modes: list[str]
    if args.fts_mode == "both":
        fts_modes = (["contentless_delete"] if has_primary else []) + ["fallback"]
    else:
        fts_modes = [args.fts_mode]
        if args.fts_mode == "contentless_delete" and not has_primary:
            print("SQLite contentless_delete unavailable; falling back to detail=none")
            fts_modes = ["fallback"]

    if args.db in ("sqlite", "both"):
        if args.mode in ("correctness", "all"):
            sqlite_corr = []
            for mode in fts_modes:
                report = run_correctness_sqlite(workdir / f"corr-{mode}", mode)
                print_correctness(report)
                sqlite_corr.append(report)
                if not report["ok"]:
                    exit_code = 1
            payload["sqlite_correctness"] = sqlite_corr
        if args.mode in ("bench", "all"):
            sqlite_bench = []
            for mode in fts_modes:
                print(
                    f"Building SQLite bench corpus docs={args.docs} mode={mode} ...",
                    flush=True,
                )
                report = run_bench_sqlite(workdir, args.docs, mode, rounds=args.rounds)
                sqlite_bench.append(report)
            payload["sqlite_bench"] = sqlite_bench
            print_bench_table(sqlite_bench)

    if args.db in ("postgres", "both"):
        dsn = resolve_pg_dsn(args.pg_dsn)
        if not dsn:
            # Last-chance local probe so a developer laptop with PG still reports numbers
            # when --db both/postgres is requested without an explicit DSN.
            local = "postgresql://127.0.0.1:5432/postgres"
            ok, reason = probe_pg(local)
            if ok:
                dsn = local
            else:
                skip = {
                    "skipped": True,
                    "reason": "no --pg-dsn / OCTOP_BENCH_PG_DSN and local PG probe failed: "
                    + reason,
                }
                payload["postgres"] = skip
                print_bench_table([skip])
                dsn = None
        if dsn:
            ok, reason = probe_pg(dsn)
            if not ok:
                skip = {"skipped": True, "reason": f"PG unreachable: {reason}"}
                payload["postgres"] = skip
                print_bench_table([skip])
            else:
                if args.mode in ("correctness", "all"):
                    pg_corr = run_correctness_pg(dsn, workdir / "pg-corr")
                    print_correctness({**pg_corr, "fts_mode": "postgres"})
                    payload["postgres_correctness"] = pg_corr
                    if not pg_corr["ok"]:
                        exit_code = 1
                if args.mode in ("bench", "all"):
                    print(
                        f"Building PostgreSQL bench corpus docs={args.docs} ...",
                        flush=True,
                    )
                    pg_bench = run_bench_pg(dsn, args.docs, rounds=max(4, args.rounds // 2))
                    payload["postgres_bench"] = pg_bench
                    print_bench_table([pg_bench])

    if args.json_out:
        Path(args.json_out).write_text(
            json.dumps(payload, ensure_ascii=False, indent=2, default=str),
            encoding="utf-8",
        )
        print(f"Wrote JSON report to {args.json_out}")
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
