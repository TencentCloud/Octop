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
