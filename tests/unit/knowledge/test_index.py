"""Unit tests for per-knowledge-base sidecar indexes."""

from __future__ import annotations

import math
import sqlite3
import struct

import pytest

from octop.infra.knowledge.index import KnowledgeIndex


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


def test_keyword_search_quotes_fts_operators_and_escapes_like(tmp_path, monkeypatch) -> None:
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
    # One overlong escaped pattern must not break other terms in the LIKE fallback.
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
