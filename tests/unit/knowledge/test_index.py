"""Unit tests for per-knowledge-base sidecar indexes."""

from __future__ import annotations

import math
import sqlite3
import struct
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, nullcontext
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from octop.infra.knowledge import index as index_module
from octop.infra.knowledge.index import Hit, KnowledgeIndex, keyword_terms, rank_groups
from octop.infra.knowledge.pg_index import PgVectorKnowledgeIndex


def test_index_replaces_document_chunks_and_returns_cosine_top_k(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("kb-1")

    index.replace_doc_chunks(
        "doc-1",
        ["first", "second"],
        [[1.0, 0.0], [0.0, 1.0]],
        metadata=[{"page": 1}, {"page": 2}],
    )
    index.replace_doc_chunks("doc-2", ["third"], [[0.8, 0.2]])

    hits = index.search([1.0, 0.0], k=2)

    assert [hit.text for hit in hits] == ["first", "third"]
    assert hits[0].doc_id == "doc-1"
    assert hits[0].ordinal == 0
    assert hits[0].metadata == {"page": 1}

    index.replace_doc_chunks("doc-1", ["replacement"], [[0.0, 1.0]])
    assert [hit.text for hit in index.search([1.0, 0.0], k=5)] == ["third", "replacement"]

    index.delete_doc("doc-2")
    assert [hit.doc_id for hit in index.search([1.0, 0.0], k=5)] == ["doc-1"]
    assert index.list_doc_chunks("doc-1") == [(0, "replacement")]
    assert index.first_chunk_texts() == {"doc-1": "replacement"}


def test_index_search_ranks_only_requested_documents(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("kb-1")
    index.replace_doc_chunks("stale", ["stale best", "stale next"], [[1.0, 0.0], [0.95, 0.05]])
    index.replace_doc_chunks("ready", ["ready match"], [[0.6, 0.4]])

    hits = index.search([1.0, 0.0], k=1, doc_ids={"ready"})

    assert [hit.text for hit in hits] == ["ready match"]
    assert index.search([1.0, 0.0], k=1, doc_ids=set()) == []


@pytest.mark.parametrize("bad", [math.nan, math.inf, -math.inf])
def test_index_rejects_non_finite_embedding_and_keeps_previous_chunks(
    tmp_path, monkeypatch, bad: float
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("kb-1")
    index.replace_doc_chunks("doc-1", ["kept"], [[1.0, 0.0]])

    with pytest.raises(ValueError, match="finite"):
        index.replace_doc_chunks("doc-1", ["ok", "bad"], [[1.0, 0.0], [bad, 0.0]])

    assert index.list_doc_chunks("doc-1") == [(0, "kept")]


@pytest.mark.parametrize("query", [[math.nan, 0.0], [math.inf, 0.0], [1e200, 1e200]])
def test_index_rejects_non_finite_query(tmp_path, monkeypatch, query: list[float]) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("kb-1")
    index.replace_doc_chunks("doc-1", ["kept"], [[1.0, 0.0]])

    with pytest.raises(ValueError, match="finite"):
        index.search(query, k=1)


def test_index_search_skips_stored_non_finite_rows(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("kb-1")
    index.replace_doc_chunks("healthy", ["healthy"], [[0.6, 0.4]])
    # Rows written before non-finite vectors were rejected.
    with sqlite3.connect(index.path) as conn:
        conn.executemany(
            "INSERT INTO chunks(chunk_id, doc_id, ordinal, text, embedding) VALUES (?, ?, ?, ?, ?)",
            [
                (f"legacy-{i}:0", f"legacy-{i}", 0, "legacy", struct.pack("<2f", *vector))
                for i, vector in enumerate([[math.nan, 1.0], [math.inf, 0.0], [-math.inf, 1.0]])
            ],
        )

    assert [hit.text for hit in index.search([1.0, 0.0], k=5)] == ["healthy"]


def test_vector_scan_hydrates_only_winning_groups(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.setattr(index_module, "_SEARCH_BATCH", 3)
    index = KnowledgeIndex("kb")
    index.replace_doc_chunks("excluded", ["excluded"], [[1, 0]])
    index.replace_doc_chunks("z", ["tied"], [[3, 4]])
    index.replace_doc_chunks("b", ["loser"], [[0, 1]])
    # The prefix loses the first cut. Its group wins later, including a
    # score tie between two siblings, one wrong dimension and one legacy NaN.
    index.replace_doc_chunks(
        "a",
        ["noise", "prefix", "noise", "answer", "er!", "wrong width", "bad", "tie"],
        [[0, 0], [-1, 0], [0, 1], [3, 4], [3, 4], [1], [1, 0], [3, 4]],
        metadata=[
            {},
            {"semantic_group": 1},
            {},
            {"semantic_group": 1, "gap": "\n"},
            {"semantic_group": 1, "overlap": 2},
            {"semantic_group": 1},
            {"semantic_group": 1},
            {"semantic_group": True},
        ],
    )
    with sqlite3.connect(index.path) as conn:
        conn.execute(
            "UPDATE chunks SET embedding=? WHERE chunk_id='a:6'", (struct.pack("<2f", math.nan, 0),)
        )

    # Reference implementation, including its float32 storage precision.
    expected = []
    for doc in ("z", "b", "a"):
        for i, (text, vector, meta) in enumerate(index.read_doc_chunks(doc)):
            if len(vector) != 2 or not all(map(math.isfinite, vector)):
                continue
            norm = math.sqrt(sum(x * x for x in vector))
            score = vector[0] / norm if norm else 0.0
            expected.append(Hit(f"{doc}:{i}", doc, i, text, score, meta))

    fetched = []
    connect = index._connect

    def observe(cursor, row):
        if "text" in {column[0] for column in cursor.description}:
            fetched.append(row[0])
        return row

    def observed_connection():
        conn = connect()
        conn.row_factory = observe
        return conn

    monkeypatch.setattr(index, "_connect", observed_connection)
    loads = Mock(wraps=index_module.json.loads)
    monkeypatch.setattr(index_module.json, "loads", loads)
    hits = index.search([1, 0], 2, doc_ids={"a", "b", "z"})
    assert hits == rank_groups(expected, 2)
    assert [h.chunk_id for h in hits] == ["a:3", "a:7"]
    assert hits[0].text == "prefix\nanswer!" and hits[0].matched_text == "answer"
    assert set(fetched) == {"a:1", "a:3", "a:4", "a:5", "a:6", "a:7"}
    assert loads.call_count == 4


def test_index_concurrent_first_open_and_write(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    start = threading.Barrier(3, timeout=5)

    def write(doc):
        start.wait()
        KnowledgeIndex("same").replace_doc_chunks(doc, ["shared"], [[1]])

    with ThreadPoolExecutor(max_workers=3) as executor:
        list(executor.map(write, ["a", "b", "c"]))
    index = KnowledgeIndex("same")
    assert [h.doc_id for h in index.search([1], 3)] == ["a", "b", "c"]
    assert [h.doc_id for h in index.search_keyword("shared", 3)] == ["a", "b", "c"]


def test_index_closes_every_read_connection(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("kb")
    index.replace_doc_chunks("doc", ["知识库"], [[1]])
    closed = Mock()

    class Connection(sqlite3.Connection):
        def close(self):
            closed()
            super().close()

    connect = Mock(side_effect=lambda: Connection(index.path))
    monkeypatch.setattr(index, "_connect", connect)
    index.list_doc_chunks("doc")
    index.graph_passages("doc")
    index.graph_passage_counts()
    index.first_chunk_texts()
    index.read_doc_chunks("doc")
    index.search_keyword("知识库", 1)
    index.search([1], 1)
    assert closed.call_count == connect.call_count == 7


def test_keyword_terms_split_mixed_runs_deduplicate_and_bound_work() -> None:
    assert keyword_terms("AI知识库，ai 知识 ERR-9527") == [
        "AI",
        "ERR-9527",
        "知识",
        "识库",
        "知识库",
    ]
    assert len(keyword_terms(" ".join(f"word{i}" for i in range(100)))) == 24


@pytest.mark.parametrize("suffix", ["", " ERR-9527"])
def test_long_cjk_query_keeps_trigrams_bigrams_and_trailing_identifiers(suffix) -> None:
    query = "请帮我查一下去年第四季度华东大区销售业绩报告里的核心结论"
    terms = keyword_terms(query + suffix)
    assert len(terms) == len(set(terms)) == 24
    if suffix:
        assert terms[0] == "ERR-9527"
    assert {len(term) for term in terms if not term.isascii()} == {2, 3}
    assert any(term in "核心结论" for term in terms)


@pytest.mark.parametrize("fts", [True, False])
def test_keyword_search_scores_cjk_alongside_english_without_infix_noise(
    tmp_path, monkeypatch, fts
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("kb")
    texts = ["大小", "配置知识库分块大小", "pgvector guide", "email storage", "AI assistant"]
    index.replace_doc_chunks("doc", texts, [[1]] * len(texts))
    if not fts:
        monkeypatch.setattr(index, "_fts_enabled", False)
    hits = index.search_keyword("怎么配置知识库的分块大小", 5)
    assert [hit.text for hit in hits] == [texts[1], texts[0]]
    assert hits[0].score > hits[1].score
    assert {hit.ordinal for hit in index.search_keyword("pgvector 知识", 5)} == {1, 2}
    assert [hit.ordinal for hit in index.search_keyword("AI", 5)] == [4]


def test_keyword_search_ranks_terms_codes_and_cjk_substrings(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("kb")
    texts = ["pgvector guide", "pgvector init", "failed ERR-9527", "更新知识库配置指南"]
    index.replace_doc_chunks("doc", texts, [[1.0]] * len(texts))

    hits = index.search_keyword("pgvector init", 2)
    assert [hit.text for hit in hits] == ["pgvector init", "pgvector guide"]
    assert hits[0].score > hits[1].score > 0
    for query in ("err-9527", "知识库配置", "配置"):
        result = index.search_keyword(query, 1)
        assert result[0].text == (texts[2] if query == "err-9527" else texts[3])
        assert result[0].score > 0
    assert {hit.text for hit in index.search_keyword("PG", 5)} == set(texts[:2])
    assert index.search_keyword("pgvector", 0) == []
    assert index.search_keyword("pg", 1, doc_ids=set()) == []


def test_keyword_search_keeps_short_terms_alongside_long_matches(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("kb")
    index.replace_doc_chunks("short", ["pg 调优指南"], [[1]])
    index.replace_doc_chunks("long", ["如何进行知识库配置说明"], [[1]])
    query = "pg 知识库配置"

    assert {hit.doc_id for hit in index.search_keyword(query, 2)} == {"short", "long"}
    assert [hit.doc_id for hit in index.search_keyword(query, 2, doc_ids={"short"})] == ["short"]

    # One unit matching both paths must contribute its text only once.
    index.replace_doc_chunks(
        "both",
        ["intro", "pg 知识库配置"],
        [[1], [1]],
        metadata=[{"semantic_group": 0}, {"semantic_group": 0, "gap": "\n"}],
    )
    (combined,) = index.search_keyword(query, 3, doc_ids={"both"})
    assert combined.text == "intro\npg 知识库配置"
    assert combined.matched_text == "pg 知识库配置"
    assert combined.score == pytest.approx(
        sum(index.search_keyword(term, 1, doc_ids={"both"})[0].score for term in query.split())
    )


def test_keyword_search_quotes_fts_operators_and_matches_literal_symbols(
    tmp_path, monkeypatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("kb")
    texts = ['foo:bar baz qux test a"b', "AND OR NOT NEAR", "x% y_ z\\", "xy yz za"]
    index.replace_doc_chunks("doc", texts, [[1.0]] * len(texts))

    for query in ("", " \n\t", """ " ' : ( ) * - + ^ """, "% _ \\"):
        assert index.search_keyword(query, 3) == []
    for query in ('foo:bar (baz)* -qux "test"', 'a"b', "foo\x00baz", """'+test^'"""):
        assert index.search_keyword(query, 1)[0].text == texts[0]
    for query in ("AND", "OR", "NOT", "NEAR", "AND OR NOT NEAR"):
        assert index.search_keyword(query, 1)[0].text == texts[1]
    for query in ("x%", "y_", "z\\"):
        assert [h.text for h in index.search_keyword(query, 3)] == [texts[2]]
    # An overlong literal must not break the other terms in the fallback.
    assert index.search_keyword("a" + "%" * 50_000 + " x%", 1)[0].text == texts[2]


def test_keyword_search_backfills_once_and_tracks_replace_delete(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("legacy")
    index.replace_doc_chunks("doc", ["original", "obsolete"], [[1.0], [1.0]])
    index.replace_doc_chunks("other", ["retained"], [[1.0]])
    with sqlite3.connect(index.path) as conn:
        conn.execute("DROP TABLE chunks_fts")

    for _ in range(2):
        index = KnowledgeIndex("legacy")
        assert index.search_keyword("original", 1)[0].doc_id == "doc"
        with sqlite3.connect(index.path) as conn:
            assert conn.execute("SELECT COUNT(*) FROM chunks_fts").fetchone() == (3,)

    index.replace_doc_chunks("doc", ["replacement"], [[1.0]])
    assert index.search_keyword("original obsolete", 2) == []
    assert index.search_keyword("replacement", 1)[0].chunk_id == "doc:0"
    index.delete_doc("doc")
    assert index.search_keyword("replacement", 1) == []
    with sqlite3.connect(index.path) as conn:
        assert conn.execute("SELECT text FROM chunks_fts").fetchall() == [("retained",)]


def test_legacy_backfill_is_async_and_partial_fts_never_hides_hits(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("large")
    n = index_module._FTS_BATCH + 1
    index.replace_doc_chunks("early", ["needle early"], [[1]])
    index.replace_doc_chunks("bulk", ["padding"] * n, [[1]] * n)
    index.replace_doc_chunks("late", ["needle late"], [[1]])
    with sqlite3.connect(index.path) as conn:
        conn.execute("DROP TABLE chunks_fts")

    started = threading.Event()
    release = threading.Event()
    finished = threading.Event()
    backfill = KnowledgeIndex.backfill_fts

    def delayed(self):
        started.set()
        try:
            assert release.wait(10)
            backfill(self, batch_size=17)
        finally:
            finished.set()

    monkeypatch.setattr(KnowledgeIndex, "backfill_fts", delayed)
    try:
        index = KnowledgeIndex("large")
        assert started.wait(5)
        with sqlite3.connect(index.path) as conn:
            assert conn.execute("SELECT COUNT(*) FROM chunks_fts").fetchone() == (0,)
            assert index._backfill_batch(conn, 1)
        # Reopening during a partially committed backfill still uses literal matches.
        index = KnowledgeIndex("large")
        assert {h.doc_id for h in index.search_keyword("needle", 5)} == {"early", "late"}
        index.replace_doc_chunks("early", ["needle updated"], [[1]])
        index.replace_doc_chunks("new", ["needle new"], [[1]])
        index.delete_doc("late")
        assert {h.doc_id for h in index.search_keyword("needle", 5)} == {"early", "new"}
        # An announced writer has priority even before it gets the SQLite lock.
        paused = threading.Event()
        wait = index_module._backfill_gate.wait

        def observe_wait(timeout=None):
            paused.set()
            return wait(timeout)

        monkeypatch.setattr(index_module._backfill_gate, "wait", observe_wait)
        with index._write():
            release.set()
            assert paused.wait(5)
    finally:
        release.set()
    assert finished.wait(5)
    assert {h.text for h in index.search_keyword("needle", 5)} == {"needle updated", "needle new"}
    with sqlite3.connect(index.path) as conn:
        assert conn.execute(
            "SELECT COUNT(*), COUNT(DISTINCT chunk_id) FROM chunks_fts"
        ).fetchone() == (n + 2, n + 2)
        assert not conn.execute("SELECT 1 FROM chunks_fts_backfill").fetchone()


def test_keyword_search_filters_before_limiting_complete_groups(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    index = KnowledgeIndex("kb")
    index.replace_doc_chunks("stale", ["target"], [[1.0]])
    index.replace_doc_chunks(
        "ready",
        ["intro", "target target", "target", "another target with more detail", "unrelated"],
        [[1.0]] * 5,
        metadata=[
            {"semantic_group": 0},
            {"semantic_group": 0, "gap": "\n\n"},
            {"semantic_group": 0, "gap": " "},
            {},
            {},
        ],
    )
    hits = index.search_keyword("target", 2, doc_ids={"ready"})
    assert len(hits) == 2
    assert hits[0].doc_id == "ready"
    assert hits[0].text == "intro\n\ntarget target target"
    assert hits[0].matched_text == "target target"
    assert hits[0].ordinal == 1
    assert hits[1].text == "another target with more detail"
    assert hits[1].matched_text == ""
    assert index.search_keyword("ta", 1, doc_ids={"ready"})[0].text == hits[0].text


def test_keyword_search_uses_unicode61_when_trigram_unavailable(tmp_path, monkeypatch) -> None:
    class OlderSQLite(sqlite3.Connection):
        def execute(self, sql, *args):
            if "tokenize='trigram'" in sql:
                raise sqlite3.OperationalError("no such tokenizer: trigram")
            return super().execute(sql, *args)

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.setattr(KnowledgeIndex, "_connect", lambda self: OlderSQLite(self.path))
    index = KnowledgeIndex("kb")
    index.replace_doc_chunks("doc", ["pgvector init", "更新知识库配置指南"], [[1.0], [1.0]])
    with sqlite3.connect(index.path) as conn:
        assert (
            "unicode61"
            in conn.execute("SELECT sql FROM sqlite_master WHERE name = 'chunks_fts'").fetchone()[0]
        )
    assert index.search_keyword("pgvector", 1)[0].ordinal == 0
    assert index.search_keyword("知识库配置", 1)[0].ordinal == 1
    assert {hit.ordinal for hit in index.search_keyword("pg 知识库配置", 2)} == {0, 1}


def test_read_first_chunk_texts_sqlite_ro_never_creates_or_backfills_fts(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.infra.knowledge import plane

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))

    # 1. Empty doc_ids must perform zero reads and never create index files.
    assert plane.read_first_chunk_texts(None, "kb-empty", []) == {}
    assert not (tmp_path / "knowledge" / "kb-empty").exists()

    # 2. Missing index file must stay nonexistent.
    assert plane.read_first_chunk_texts(None, "kb-missing", ["doc-1"]) == {}
    assert not (tmp_path / "knowledge" / "kb-missing" / "index.sqlite").exists()

    # 3. Existing index with empty chunks_fts, legacy chunk_id, and corrupt PK mismatch.
    kb_dir = tmp_path / "knowledge" / "kb-ro"
    kb_dir.mkdir(parents=True)
    db_path = kb_dir / "index.sqlite"
    with sqlite3.connect(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE chunks (
                chunk_id TEXT PRIMARY KEY,
                doc_id TEXT NOT NULL,
                ordinal INTEGER NOT NULL,
                text TEXT NOT NULL,
                embedding BLOB NOT NULL,
                meta_json TEXT NOT NULL DEFAULT '{}'
            );
            CREATE INDEX idx_chunks_doc ON chunks(doc_id);
            CREATE VIRTUAL TABLE chunks_fts USING fts5(chunk_id UNINDEXED, doc_id UNINDEXED, text);
            """
        )
        conn.executemany(
            "INSERT INTO chunks(chunk_id, doc_id, ordinal, text, embedding) VALUES (?, ?, ?, ?, ?)",
            [
                ("d1:0", "d1", 0, "first doc slice", struct.pack("<1f", 1.0)),
                ("d1:1", "d1", 1, "second slice", struct.pack("<1f", 1.0)),
                ("legacy-pk", "d2", 0, "legacy format slice", struct.pack("<1f", 1.0)),
                # Mismatched doc_id on d3:0 must be rejected and fall back to doc_id lookup.
                ("d3:0", "wrong-doc", 0, "poisoned", struct.pack("<1f", 1.0)),
                ("d3:real0", "d3", 0, "real d3 slice", struct.pack("<1f", 1.0)),
                ("d4:1", "d4", 1, "non-zero ordinal only", struct.pack("<1f", 1.0)),
            ],
        )
        conn.commit()

    def _forbid_init(*_args, **_kwargs):
        raise AssertionError("KnowledgeIndex.__init__ must not be called on read-only excerpt path")

    monkeypatch.setattr(KnowledgeIndex, "__init__", _forbid_init)
    before_stat = db_path.stat()

    got = plane.read_first_chunk_texts(None, "kb-ro", ["d1", "d2", "d3", "d4", "d5"])
    assert got == {
        "d1": "first doc slice",
        "d2": "legacy format slice",
        "d3": "real d3 slice",
    }
    after_stat = db_path.stat()
    assert after_stat.st_size == before_stat.st_size
    assert after_stat.st_mtime_ns == before_stat.st_mtime_ns
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM chunks_fts").fetchone() == (0,)


def test_read_first_chunk_texts_sqlite_handles_corrupt_index_gracefully(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.infra.knowledge import plane

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    kb_dir = tmp_path / "knowledge" / "kb-corrupt"
    kb_dir.mkdir(parents=True)
    (kb_dir / "index.sqlite").write_bytes(b"not a sqlite database")

    assert plane.read_first_chunk_texts(None, "kb-corrupt", ["d1"]) == {}


@pytest.fixture
def pg_index_connection(monkeypatch):
    index = PgVectorKnowledgeIndex.__new__(PgVectorKnowledgeIndex)
    index._kb_id = "kb"
    conn = Mock()
    monkeypatch.setattr(index, "_connect", lambda: nullcontext(conn))
    return index, conn


def test_pg_keyword_search_combines_or_query_with_distinct_literal_hits(
    pg_index_connection,
) -> None:
    index, conn = pg_index_connection
    conn.execute.return_value.fetchall.return_value = [("c", "doc", 0, "配置知识库分块大小", {}, 7)]
    hits = index.search_keyword(
        "how to configure AI 怎么配置知识库的分块大小 知识", 3, doc_ids={"doc"}
    )

    assert [hit.text for hit in hits] == ["配置知识库分块大小"]
    conn.execute.assert_called_once()
    sql, params = conn.execute.call_args.args
    assert "to_tsquery('simple'," in sql and "plainto_tsquery" not in sql
    assert "strpos(" in sql and "COUNT(*)" in sql and "ILIKE" not in sql
    literals, words, *filters = params
    assert words == "how | to | configure | AI"
    assert {"配置", "知识", "识库", "分块", "块大", "大小"} <= set(literals)
    assert len(literals) == len(set(literals)) and "ai" not in literals
    assert filters == ["kb", ["doc"], 3, "kb"]


def test_pg_search_filters_both_vector_scans_and_discards_nonfinite_scores(
    pg_index_connection,
) -> None:
    index, conn = pg_index_connection
    conn.execute.return_value.fetchall.return_value = [
        (f"doc:{i}", "doc", i, "text", {}, score)
        for i, score in enumerate([math.nan, 0.8, math.inf, -math.inf])
    ]
    assert [h.score for h in index.search([1, 0], 3, doc_ids={"doc"})] == [0.8]
    sql, params = conn.execute.call_args.args
    assert "vector_dims(embedding) = %s" in sql and "vector_norm" not in sql
    assert "HAVING MIN(distance) <= 2.0" in sql
    assert sql.count("FROM eligible") == 2
    assert params == ["[1,0]", "kb", 2, ["doc"], 3]


@pytest.mark.parametrize("vector", [[0, 0], [math.nan], [math.inf], [1e200]])
def test_pg_rejects_invalid_norms_before_search_or_replacement(pg_index_connection, vector) -> None:
    index, conn = pg_index_connection
    assert index.search(vector, 1) == []
    with pytest.raises(ValueError, match="finite"):
        index.replace_doc_chunks("doc", ["bad"], [vector])
    conn.execute.assert_not_called()


@pytest.mark.parametrize("pooled", [True, False])
def test_pg_index_reuses_connection_source_and_initializes_schema_once(monkeypatch, pooled) -> None:
    import psycopg
    from psycopg.rows import tuple_row

    from octop.config import DatabaseConfig
    from octop.infra.knowledge import pg_index, plane

    database = DatabaseConfig(driver="postgresql", database=f"test_index_{pooled}")
    factory = object() if pooled else tuple_row
    conn = Mock(row_factory=factory)
    statements = []

    def execute(sql, params=None):
        assert conn.row_factory is tuple_row
        statements.append(sql)
        return SimpleNamespace(fetchone=lambda: (1,), fetchall=lambda: [(0, params[0])])

    conn.execute.side_effect = execute

    @contextmanager
    def connect(*args):
        yield SimpleNamespace(_conn=conn) if pooled else conn
        assert conn.row_factory is factory

    pool = SimpleNamespace(dialect="postgresql", connect=Mock(side_effect=connect))
    direct = Mock(side_effect=connect)
    monkeypatch.setattr(psycopg, "connect", direct)
    adopt = Mock()
    monkeypatch.setattr(pg_index, "_adopt_legacy_content_tables", adopt)
    services = SimpleNamespace(config=SimpleNamespace(database=database), db=pool)

    def open_index(kb):
        return plane.open_knowledge_index(services if pooled else database, kb)

    with ThreadPoolExecutor(max_workers=2) as executor:
        a, b = executor.map(open_index, ["a", "b"])
    assert a.list_doc_chunks("doc") == [(0, "a")]
    assert b.list_doc_chunks("doc") == [(0, "b")]
    assert sum("FROM pg_type" in sql for sql in statements) == 1
    assert sum("CREATE TABLE" in sql for sql in statements) == 1
    assert sum("CREATE INDEX" in sql for sql in statements) == 1
    adopt.assert_called_once_with(conn)
    assert pool.connect.call_count == (3 if pooled else 0)
    assert direct.call_count == (0 if pooled else 3)


def test_read_first_chunk_texts_postgres_scopes_kb_and_falls_back_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.config import DatabaseConfig
    from octop.infra.knowledge import pg_index, plane

    monkeypatch.setattr(
        pg_index.PgVectorKnowledgeIndex,
        "__init__",
        lambda *_a, **_k: (_ for _ in ()).throw(
            AssertionError("PgVectorKnowledgeIndex must not be initialized for excerpts")
        ),
    )

    executed: list[tuple[str, object]] = []

    class _FakeConn:
        def __init__(self, *, missing_table: bool = False) -> None:
            self._missing_table = missing_table
            self.rolled_back = False

        def execute(self, sql: str, params=None):
            executed.append((sql, params))
            if self._missing_table:
                err = RuntimeError("relation public.knowledge_chunks does not exist")
                err.sqlstate = "42P01"  # type: ignore[attr-defined]
                raise err
            if "chunk_id = ANY(%s)" in sql:
                return SimpleNamespace(fetchall=lambda: [("d1:0", "d1", 0, "pg primary")])
            if "doc_id = ANY(%s)" in sql:
                return SimpleNamespace(fetchall=lambda: [("d2", 0, "pg legacy")])
            raise AssertionError(f"unexpected SQL: {sql}")

        def rollback(self) -> None:
            self.rolled_back = True

    class _FakePool:
        dialect = "postgresql"

        def __init__(self, conn: _FakeConn) -> None:
            self._conn = conn

        @contextmanager
        def connect(self):
            yield SimpleNamespace(_conn=self._conn)

    db_cfg = DatabaseConfig(driver="postgresql", host="localhost", database="octop")
    services = SimpleNamespace(config=SimpleNamespace(database=db_cfg), db=_FakePool(_FakeConn()))

    got = plane.read_first_chunk_texts(services, "kb-pg", ["d1", "d2"])
    assert got == {"d1": "pg primary", "d2": "pg legacy"}
    assert len(executed) == 2
    assert "kb_id = %s" in executed[0][0]
    assert executed[0][1] == ("kb-pg", ["d1:0", "d2:0"])
    assert "kb_id = %s" in executed[1][0]
    assert executed[1][1] == ("kb-pg", ["d2"])

    # Missing table rolls back cleanly and returns empty dict.
    missing_conn = _FakeConn(missing_table=True)
    missing_services = SimpleNamespace(
        config=SimpleNamespace(database=db_cfg), db=_FakePool(missing_conn)
    )
    assert plane.read_first_chunk_texts(missing_services, "kb-pg", ["d1"]) == {}
    assert missing_conn.rolled_back is True
