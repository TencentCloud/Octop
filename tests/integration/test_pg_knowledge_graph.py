"""Knowledge-graph rows on a live PostgreSQL.

Uses ``OCTOP_TEST_DATABASE_URL``. Drops only the ``public.knowledge_graph_*``
tables. Does not reset the rest of ``public``.
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from dataclasses import replace
from types import SimpleNamespace

import pytest

from octop.config import DatabaseConfig
from octop.infra.db.pool import PostgresPool
from octop.infra.knowledge import plane
from octop.infra.knowledge.graph import expand_query, graph_view, open_knowledge_graph
from octop.infra.knowledge.graph_store import (
    STATUS_PENDING,
    STATUS_READY,
    ChunkEntity,
    ChunkGraph,
    ChunkRelation,
    PgKnowledgeGraphStore,
)
from tests.support.postgresql import requires_postgresql

pytestmark = requires_postgresql

_TABLES = (
    "public.knowledge_graph_entities",
    "public.knowledge_graph_relations",
    "public.knowledge_graph_documents",
    "public.knowledge_graph_chunks",
    "public.knowledge_graph_entity_agg",
    "public.knowledge_graph_edge_agg",
    "public.knowledge_graph_stats",
)


def _drop_tables(database: DatabaseConfig) -> None:
    import psycopg

    with psycopg.connect(database.postgresql_conninfo()) as conn:
        for table in _TABLES:
            conn.execute(f"DROP TABLE IF EXISTS {table}")
        conn.commit()


@pytest.fixture
def database() -> Iterator[DatabaseConfig]:
    from octop.config import _parse_database_url

    parsed = _parse_database_url(os.environ["OCTOP_TEST_DATABASE_URL"])
    config = DatabaseConfig(
        driver="postgresql",
        host=str(parsed["host"]),
        port=int(parsed["port"]),
        database=str(parsed["database"]),
        user=str(parsed.get("user") or "postgres"),
        password=parsed.get("password"),
        url=str(parsed["url"]),
    )
    _drop_tables(config)
    yield config
    _drop_tables(config)


def _chunk(ordinal: int, relations: list[tuple[str, str, str, str, float]]) -> ChunkGraph:
    names = dict.fromkeys(end for source, target, *_ in relations for end in (source, target))
    return ChunkGraph(
        ordinal=ordinal,
        entities=tuple(ChunkEntity(name, "concept", f"About {name}.") for name in names),
        relations=tuple(ChunkRelation(*relation) for relation in relations),
    )


def test_graph_round_trip_and_isolation_between_knowledge_bases(
    database: DatabaseConfig,
) -> None:
    services = SimpleNamespace(config=SimpleNamespace(database=database))
    store = open_knowledge_graph(services, "kb-1")
    assert isinstance(store, PgKnowledgeGraphStore)
    other = PgKnowledgeGraphStore("kb-2", database)

    assert store.exists() is False
    store.replace_document(
        "doc-1",
        [
            _chunk(0, [("Apollo", "Alice", "is led by", "Alice leads Apollo.", 9)]),
            _chunk(1, [("apollo", "alice", "is led by", "", 6)]),
            _chunk(2, [("Alice", "Finance Board", "reports budgets to", "", 7)]),
        ],
    )
    store.replace_document("doc-2", [_chunk(0, [("100% Cotton", "a_c", "contains", "", 5)])])
    other.replace_document("doc-9", [_chunk(0, [("Zeus", "Bob", "is led by", "", 9)])])

    assert store.exists() is True
    assert store.counts() == (5, 3)
    assert other.counts() == (2, 1)
    assert store.entities(["apollo"])["apollo"].mentions == 2
    led = next(
        item
        for item in store.relations_of(["apollo"], include_chunks=True)
        if item.label == "is led by"
    )
    assert led.weight == 15
    assert led.chunks == (("doc-1", 0), ("doc-1", 1))
    assert store.top_entity_keys(1) == ["alice"]
    # % and _ in names and search fragments are literal characters on PostgreSQL too.
    assert store.top_entity_keys(10, search="%") == ["100% cotton"]
    assert store.match_keys("is 100% cotton soft?") == ["100% cotton"]
    assert store.match_keys("abc") == []

    expansion = expand_query(store, "Who approves the budget of Apollo?")
    assert expansion.facts == (
        "Apollo -> is led by -> Alice: Alice leads Apollo.",
        "Alice -> reports budgets to -> Finance Board",
    )
    assert expansion.chunks == (("doc-1", 0), ("doc-1", 1))
    assert len(graph_view(store, limit=10)["edges"]) == 3

    store.mark_document("doc-1", STATUS_PENDING)
    assert store.counts() == (2, 1)
    assert store.document_states()["doc-1"].status == STATUS_PENDING
    assert store.document_states()["doc-2"].status == STATUS_READY
    store.delete_document("doc-2")
    assert store.counts() == (0, 0)
    store.clear()
    assert store.exists() is False
    assert other.counts() == (2, 1)


def test_stored_passages_outlive_a_reset_and_go_with_their_document(
    database: DatabaseConfig,
) -> None:
    store = PgKnowledgeGraphStore("kb-1", database)
    passage = replace(_chunk(0, [("Apollo", "Alice", "is led by", "", 9)]), digest="d1")

    store.save_chunk("doc-1", passage)
    store.save_chunk("doc-1", passage)
    store.mark_document("doc-1", STATUS_PENDING)

    assert store.cached_counts() == {"doc-1": 1}
    assert store.cached_chunks(["d1", "other"])["d1"].relations == passage.relations
    store.replace_document("doc-1", [passage, replace(passage, ordinal=1, digest="d2")])
    assert store.cached_counts() == {"doc-1": 2}
    store.delete_document("doc-1")
    assert store.cached_chunks(["d1", "d2"]) == {}


def test_pooled_reads_decode_rows_and_recover_after_schema_reset(
    database: DatabaseConfig, monkeypatch: pytest.MonkeyPatch
) -> None:
    pool = PostgresPool(database.postgresql_conninfo(), max_size=1)
    services = SimpleNamespace(config=SimpleNamespace(database=database), db=pool)
    try:
        store = open_knowledge_graph(services, "kb")
        assert store.document_states() == {}
        with pool.connect() as conn:
            row = conn.execute("SELECT to_regclass('public.knowledge_graph_documents')").fetchone()
            assert row[0] is None
            conn.execute(
                "CREATE TEMP TABLE chunks (kb_id TEXT, chunk_id TEXT, doc_id TEXT, ordinal INT, "
                "text TEXT, meta_json JSONB, PRIMARY KEY (kb_id, chunk_id))"
            )
            conn.execute(
                """
                INSERT INTO chunks VALUES
                    ('other', 'a:0', 'a', 0, 'hidden', '{"group_count":99}'),
                    ('kb', 'a:0', 'a', 0, 'Intro', '{"group_count":2}'),
                    ('kb', 'legacy', 'b', 0, 'Bob', '{"group_count":1}'),
                    ('kb', 'a:1', 'a', 1, 'Alice', '{}')
                """
            )
        monkeypatch.setattr(plane, "_PG_CHUNKS_TABLE", "pg_temp.chunks")
        assert plane.read_graph_passage_counts(services, "kb", ["a", "b"]) == {"a": 2, "b": 1}
        units = plane.read_graph_passages(services, "kb", [("a", 1), ("b", 0)])
        assert units["a"].units == {1: "Alice"}
        assert units["b"].units == {0: "Bob"}
        store.replace_document("a", [_chunk(1, [("Alice", "Bob", "knows", "", 5)])])
        with store.read_session():
            assert store.document_states()["a"].status == STATUS_READY
            assert store.counts() == (2, 1)
            assert graph_view(store, limit=10)["edges"] == [
                {"source": "alice", "target": "bob", "labels": ["knows"], "weight": 5}
            ]
        _drop_tables(database)
        reopened = open_knowledge_graph(services, "kb")
        assert reopened.document_states() == {}
        reopened.mark_document("b", STATUS_PENDING)
        assert reopened.document_states()["b"].status == STATUS_PENDING
    finally:
        pool.close()


def test_legacy_graph_backfills_using_one_pool_slot_and_preserves_citations(
    database: DatabaseConfig,
) -> None:
    pool = PostgresPool(database.postgresql_conninfo(), max_size=1)
    try:
        store = PgKnowledgeGraphStore("kb", database, pool=pool)
        store.replace_document(
            "first",
            [
                _chunk(0, [("Alice", "Apollo", "leads", "", 2.5)]),
                _chunk(1, [("Bob", "Alice", "knows", "", 8)]),
            ],
        )
        store.replace_document(
            "second", [_chunk(0, [("Alice", "Apollo", "leads", "longer", 3.75)])]
        )
        with pool.connect() as conn:
            for table in _TABLES[4:]:
                conn.execute(f"DROP TABLE {table}")
        assert store.counts() == (3, 2)
        expanded = expand_query(store, "Alice", max_facts=1)
        assert expanded.facts == ("Bob -> knows -> Alice",)
        assert expanded.chunks == (("first", 1), ("first", 0), ("second", 0))
        store.mark_documents_pending(["second", "new"], ["first"])
        assert store.counts() == (0, 0)
        assert set(store.document_states()) == {"new", "second"}
    finally:
        pool.close()


def test_concurrent_documents_refresh_shared_keys_without_lost_updates(
    database: DatabaseConfig,
) -> None:
    from concurrent.futures import ThreadPoolExecutor

    pool = PostgresPool(database.postgresql_conninfo(), max_size=4)
    try:
        store = PgKnowledgeGraphStore("kb", database, pool=pool)
        store.mark_documents_pending([str(i) for i in range(16)])

        def build(i: int) -> None:
            other = PgKnowledgeGraphStore("kb", database, pool=pool)
            other.replace_document(
                str(i), [_chunk(0, [("A", "B", "mentions", "x" * (i + 1), i + 1)])]
            )

        with ThreadPoolExecutor(max_workers=4) as workers:
            list(workers.map(build, range(16)))
        assert store.counts() == (2, 1)
        assert store.entities(["a"])["a"].mentions == 16
        (edge,) = store.relations_of(["a"], include_chunks=True)
        assert edge.description == "x" * 16
        assert edge.weight == 136
        assert sorted(edge.chunks) == sorted((str(i), 0) for i in range(16))
    finally:
        pool.close()
