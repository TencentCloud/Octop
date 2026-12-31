"""Unit tests for the per-knowledge-base entity graph storage."""

from __future__ import annotations

import os
import sqlite3
from collections import Counter, defaultdict
from contextlib import closing, nullcontext
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock

import pytest

from octop.config import DatabaseConfig
from octop.infra.knowledge.graph import open_knowledge_graph
from octop.infra.knowledge.graph_store import (
    STATUS_FAILED,
    STATUS_PENDING,
    STATUS_READY,
    ChunkEntity,
    ChunkGraph,
    ChunkRelation,
    GraphEntity,
    GraphRelation,
    PgKnowledgeGraphStore,
    SqliteKnowledgeGraphStore,
    entity_key,
)


@pytest.fixture
def store(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> SqliteKnowledgeGraphStore:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    return SqliteKnowledgeGraphStore("kb-1")


def _chunk(
    ordinal: int, entities: list[tuple[str, str, str]], relations: list[tuple]
) -> ChunkGraph:
    return ChunkGraph(
        ordinal=ordinal,
        entities=tuple(
            ChunkEntity(name, kind, description) for name, kind, description in entities
        ),
        relations=tuple(ChunkRelation(*relation) for relation in relations),
    )


def test_entity_key_ignores_case_and_spacing() -> None:
    assert entity_key("  Tencent   Cloud ") == entity_key("tencent cloud") == "tencent cloud"


def test_reads_on_a_knowledge_base_without_a_graph_create_nothing(
    store: SqliteKnowledgeGraphStore,
) -> None:
    assert store.exists() is False
    assert store.counts() == (0, 0)
    assert store.match_keys("anything") == []
    store.delete_document("doc-1")
    store.clear()
    assert not store.path.exists()


def test_sqlite_writes_prepare_once_and_readers_work_during_wal_writes(
    store: SqliteKnowledgeGraphStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    store.path.parent.mkdir(parents=True)
    store.path.touch()
    prepare = Mock(wraps=store._prepare)
    monkeypatch.setattr(SqliteKnowledgeGraphStore, "_prepare", prepare)
    assert store.document_states() == {}
    assert store.path.stat().st_size == 0
    prepare.assert_not_called()
    store.mark_document("a", STATUS_READY)
    SqliteKnowledgeGraphStore("kb-1").mark_document("b", STATUS_READY)
    prepare.assert_called_once()

    with closing(sqlite3.connect(store.path)) as writer:
        assert writer.execute("PRAGMA journal_mode").fetchone() == ("wal",)
        writer.execute("DELETE FROM knowledge_graph_documents")
        with store.read_session() as outer, store.read_session() as inner:
            assert outer is inner
            assert set(store.document_states()) == {"a", "b"}
        writer.commit()
    assert store.document_states() == {}
    store.path.unlink()
    store.mark_document("new", STATUS_READY)
    assert prepare.call_count == 2
    assert set(store.document_states()) == {"new"}


def test_pg_graph_borrows_one_connection_per_read_and_prepares_only_on_write(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(PgKnowledgeGraphStore, "_prepared", set())
    database = DatabaseConfig(driver="postgresql", database="graph-test")
    conn = MagicMock()
    conn.execute.return_value.fetchall.return_value = []
    conn.execute.return_value.fetchone.return_value = (
        "entities",
        "relations",
        "documents",
        "chunks",
        "entity_agg",
        "edge_agg",
        "stats",
    )
    pool = SimpleNamespace(
        dialect="postgresql", connect=Mock(return_value=nullcontext(SimpleNamespace(_conn=conn)))
    )
    services = SimpleNamespace(config=SimpleNamespace(database=database), db=pool)
    store = open_knowledge_graph(services, "kb-1")
    other = open_knowledge_graph(services, "kb-2")
    pool.connect.assert_not_called()
    with store.read_session():
        assert store.document_states() == {}
        assert store.counts() == (0, 0)
    pool.connect.assert_called_once()
    conn.commit.assert_not_called()
    assert all(call.args[0].startswith("SELECT") for call in conn.execute.call_args_list)
    store.mark_document("a", STATUS_READY)
    other.mark_document("b", STATUS_PENDING)
    assert pool.connect.call_count == 3
    assert sum("CREATE " in call.args[0] for call in conn.execute.call_args_list) == 15


def test_entities_are_merged_by_name_across_chunks_and_documents(
    store: SqliteKnowledgeGraphStore,
) -> None:
    store.replace_document(
        "doc-1",
        [
            _chunk(0, [("Tencent Cloud", "organization", "A cloud provider.")], []),
            _chunk(1, [("tencent  cloud", "organization", "")], []),
        ],
    )
    store.replace_document(
        "doc-2",
        [_chunk(0, [("Tencent Cloud", "product", "A cloud provider based in Shenzhen.")], [])],
    )

    merged = store.entities(["tencent cloud"])["tencent cloud"]

    assert merged.name == "Tencent Cloud"
    assert merged.type == "organization"
    assert merged.description == "A cloud provider based in Shenzhen."
    assert merged.mentions == 3
    assert store.counts() == (1, 0)
    assert store.entity_chunks("tencent cloud") == [("doc-1", 0), ("doc-1", 1), ("doc-2", 0)]


def test_relations_are_merged_with_summed_weight_and_source_chunks(
    store: SqliteKnowledgeGraphStore,
) -> None:
    entities = [("Alice", "person", ""), ("Apollo", "product", ""), ("Bob", "person", "")]
    store.replace_document(
        "doc-1",
        [
            _chunk(0, entities, [("Alice", "Apollo", "leads", "Alice leads Apollo.", 8)]),
            _chunk(
                1,
                entities,
                [("alice", "apollo", "leads", "", 6), ("Bob", "Apollo", "tests", "", 3)],
            ),
        ],
    )

    relations = store.relations_of(["alice"], include_chunks=True)

    assert len(relations) == 1
    assert (relations[0].source, relations[0].target, relations[0].label) == (
        "alice",
        "apollo",
        "leads",
    )
    assert relations[0].weight == 14
    assert relations[0].description == "Alice leads Apollo."
    assert relations[0].chunks == (("doc-1", 0), ("doc-1", 1))
    assert [item.label for item in store.relations_of(["apollo"])] == ["leads", "tests"]
    assert [item.label for item in store.relations_among(["alice", "apollo"])] == ["leads"]
    assert store.counts() == (3, 2)


def test_self_relations_and_blank_names_are_not_stored(store: SqliteKnowledgeGraphStore) -> None:
    store.replace_document(
        "doc-1",
        [
            _chunk(
                0,
                [("Alice", "person", ""), ("   ", "person", "")],
                [("Alice", "alice", "is", "", 5), ("Alice", "", "knows", "", 5)],
            )
        ],
    )

    assert store.counts() == (1, 0)


def test_top_entity_keys_rank_by_mentions_and_filter_by_fragment(
    store: SqliteKnowledgeGraphStore,
) -> None:
    store.replace_document(
        "doc-1",
        [
            _chunk(0, [("Apollo", "product", ""), ("Zeus", "product", "")], []),
            _chunk(1, [("Apollo", "product", ""), ("100% Cotton", "concept", "")], []),
        ],
    )

    assert store.top_entity_keys(2) == ["apollo", "100% cotton"]
    assert store.top_entity_keys(10, search="ZEU") == ["zeus"]
    # % is a literal character in a search fragment, not a wildcard.
    assert store.top_entity_keys(10, search="%") == ["100% cotton"]
    assert store.top_entity_keys(0) == []


def test_match_keys_finds_names_inside_a_query(store: SqliteKnowledgeGraphStore) -> None:
    store.replace_document(
        "doc-1",
        [
            _chunk(
                0,
                [("阿波罗项目", "product", ""), ("Apollo", "product", ""), ("a_c", "other", "")],
                [],
            )
        ],
    )

    assert store.match_keys("谁负责阿波罗项目的预算？") == ["阿波罗项目"]
    assert store.match_keys("Who leads APOLLO?") == ["apollo"]
    # _ is a literal character in a name, not a single-character wildcard.
    assert store.match_keys("abc") == []
    assert store.match_keys("") == []


def test_replacing_a_document_drops_what_it_contributed_before(
    store: SqliteKnowledgeGraphStore,
) -> None:
    store.replace_document("doc-1", [_chunk(0, [("Old", "concept", "")], [])])
    store.replace_document("doc-1", [_chunk(0, [("New", "concept", "")], [])], error="note")

    assert store.top_entity_keys(10) == ["new"]
    state = store.document_states()["doc-1"]
    assert (state.status, state.error) == (STATUS_READY, "note")


def test_marking_a_document_not_ready_drops_its_rows_but_keeps_the_graph(
    store: SqliteKnowledgeGraphStore,
) -> None:
    store.replace_document("doc-1", [_chunk(0, [("Apollo", "product", "")], [])])

    store.mark_document("doc-1", STATUS_PENDING)

    assert store.counts() == (0, 0)
    assert store.exists() is True
    store.mark_document("doc-1", STATUS_FAILED, error="boom")
    assert store.document_states()["doc-1"].error == "boom"


def test_delete_document_and_clear(store: SqliteKnowledgeGraphStore) -> None:
    store.replace_document("doc-1", [_chunk(0, [("Apollo", "product", "")], [])])
    store.replace_document("doc-2", [_chunk(0, [("Zeus", "product", "")], [])])

    store.delete_document("doc-1")

    assert store.top_entity_keys(10) == ["zeus"]
    assert set(store.document_states()) == {"doc-2"}
    store.clear()
    assert store.exists() is False
    assert store.counts() == (0, 0)


def test_graphs_of_two_knowledge_bases_are_separate(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    first, second = SqliteKnowledgeGraphStore("kb-1"), SqliteKnowledgeGraphStore("kb-2")
    first.replace_document("doc-1", [_chunk(0, [("Apollo", "product", "")], [])])

    assert second.exists() is False
    assert first.path != second.path


def _assert_matches_detail(store: SqliteKnowledgeGraphStore) -> None:
    """Independent, unbounded reference merge over the four legacy tables."""
    by_name = defaultdict(list)
    by_edge = defaultdict(list)
    with closing(sqlite3.connect(store.path)) as conn:
        for key, name, kind, description in conn.execute(
            "SELECT name_key, name, type, description FROM knowledge_graph_entities ORDER BY rowid"
        ):
            by_name[key].append((name, kind, description))
        for source, target, label, desc, strength, doc, ordinal in conn.execute(
            "SELECT source_key, target_key, label, description, strength, doc_id, ordinal "
            "FROM knowledge_graph_relations ORDER BY rowid"
        ):
            by_edge[source, target, label].append((desc, strength, doc, ordinal))
        assert {
            (a, b, c): n
            for a, b, c, n in conn.execute(
                "SELECT source_key, target_key, label, mention_count FROM knowledge_graph_edge_agg"
            )
        } == {key: len(rows) for key, rows in by_edge.items()}

    def common(values: list[str]) -> str:
        counts = Counter(filter(None, values))
        return min(counts, key=lambda value: (-counts[value], value), default="")

    entities = {
        key: GraphEntity(
            key,
            common([r[0] for r in rows]),
            common([r[1] for r in rows]),
            max((r[2] for r in rows), key=len),
            len(rows),
        )
        for key, rows in by_name.items()
    }
    edges = sorted(
        (
            GraphRelation(
                *key,
                max((r[0] for r in rows), key=len),
                sum(r[1] for r in rows),
                tuple((r[2], r[3]) for r in rows),
            )
            for key, rows in by_edge.items()
        ),
        key=lambda item: (-item.weight, item.source, item.target, item.label),
    )
    keys = sorted(entities, key=lambda key: (-entities[key].mentions, key))
    assert store.counts() == (len(keys), len(edges))
    assert store.top_entity_keys(50) == keys
    assert store.top_entity_keys(2, search=" AL ") == [key for key in keys if "al" in key][:2]
    assert store.entities([*keys, "missing"]) == entities
    assert store.relations_of(keys, include_chunks=True) == edges
    assert store.relations_of(keys, limit=1, include_chunks=True) == edges[:1]
    assert store.relations_among(keys[:2]) == [
        replace(item, chunks=())
        for item in edges
        if item.source in keys[:2] and item.target in keys[:2]
    ]


def test_materialization_matches_detail_through_replacement_and_deletion(
    store: SqliteKnowledgeGraphStore,
) -> None:
    main = _chunk(
        0,
        [("Alice", "person", "first"), ("Apollo", "", "")],
        [("Alice", "Apollo", "leads", "first", 2.25)],
    )
    other = _chunk(
        1,
        [("ALICE", "author", "short"), ("Apollo", "project", "")],
        [("ALICE", "Apollo", "leads", "short", 3.5)],
    )
    longest = _chunk(
        2,
        [("Alice", "person", "longest entity"), ("Bob", "", "")],
        [("Alice", "Apollo", "leads", "longest edge", 4.25), ("Bob", "Alice", "knows", "", 10)],
    )
    store.replace_document("z", [main, other])
    _assert_matches_detail(store)
    store.replace_document("a", [longest])
    _assert_matches_detail(store)
    store.replace_document("a", [longest, main], error="partial")
    _assert_matches_detail(store)
    store.replace_document("a", [longest], error="partial")
    _assert_matches_detail(store)
    store.delete_document("a")
    _assert_matches_detail(store)
    assert store.entities(["alice"])["alice"] == GraphEntity("alice", "ALICE", "author", "first", 2)
    assert store.relations_of(["alice"]) == [
        GraphRelation("alice", "apollo", "leads", "first", 5.75)
    ]
    store.replace_document("b", [longest])
    store.mark_document("z", STATUS_FAILED, error="retry")
    _assert_matches_detail(store)
    store.clear()
    _assert_matches_detail(store)


@pytest.mark.parametrize("drop_tables", [True, False])
@pytest.mark.parametrize("readonly", [True, False])
def test_legacy_backfill_on_first_read(
    store: SqliteKnowledgeGraphStore,
    monkeypatch: pytest.MonkeyPatch,
    drop_tables: bool,
    readonly: bool,
) -> None:
    store.replace_document(
        "doc",
        [
            _chunk(0, [("A", "", ""), ("B", "", "")], [("A", "B", "knows", "", 3)]),
            _chunk(1, [("a", "human", "longer")], [("A", "B", "knows", "longer", 4)]),
        ],
    )
    with closing(sqlite3.connect(store.path)) as conn, conn:
        for suffix in ("entity_agg", "edge_agg", "stats"):
            conn.execute(
                ("DROP TABLE " if drop_tables else "DELETE FROM ") + "knowledge_graph_" + suffix
            )

    rebuild = Mock(wraps=store._rebuild_aggregates)
    monkeypatch.setattr(store, "_rebuild_aggregates", rebuild)
    if readonly:

        def deny_write() -> sqlite3.Connection:
            raise sqlite3.OperationalError("attempt to write a readonly database")

        monkeypatch.setattr(store, "_connect", deny_write)
    with store.read_session():
        assert store.counts() == (2, 1)
        assert store.entities(["a"])["a"] == GraphEntity("a", "A", "human", "longer", 2)
        assert store.relations_of(["a"], include_chunks=True) == [
            GraphRelation("a", "b", "knows", "longer", 7, (("doc", 0), ("doc", 1)))
        ]
    if readonly:
        with closing(sqlite3.connect(store.path)) as conn:
            if drop_tables:
                assert (
                    conn.execute(
                        "SELECT 1 FROM sqlite_master WHERE name='knowledge_graph_stats'"
                    ).fetchone()
                    is None
                )
            else:
                assert conn.execute("SELECT * FROM knowledge_graph_stats").fetchall() == []
    else:
        _assert_matches_detail(store)
    rebuild.assert_called_once()


def test_cross_batch_edges_are_returned_once_and_ranked_globally(
    store: SqliteKnowledgeGraphStore,
) -> None:
    store.replace_document(
        "doc",
        [
            _chunk(
                1,
                [("A", "", ""), ("B", "", "")],
                [
                    ("A", "B", "first", "", 1),
                    ("B", "A", "second", "", 9),
                    ("C", "A", "outside", "", 10),
                ],
            )
        ],
    )
    keys = ["a", *(str(i) for i in range(900)), "b", "a"]
    assert [item.label for item in store.relations_among(keys)] == ["second", "first"]
    assert [item.label for item in store.relations_of(keys, limit=2)] == ["outside", "second"]
    assert [item.label for item in store.relations_of(keys)] == ["outside", "second", "first"]
    assert store.relations_of(keys, limit=0) == []


def test_batch_pending_commits_once_and_rolls_back_all_tables_on_failure(
    store: SqliteKnowledgeGraphStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    chunk = _chunk(0, [("A", "", ""), ("B", "", "")], [("A", "B", "knows", "", 3)])
    for doc in ("keep", "retry", "gone"):
        store.replace_document(doc, [replace(chunk, digest=doc)])
    with closing(sqlite3.connect(store.path)) as conn:
        conn.execute(
            "CREATE TRIGGER fail BEFORE INSERT ON knowledge_graph_documents "
            "WHEN NEW.doc_id = 'bad' BEGIN SELECT RAISE(ABORT, 'bad'); END"
        )
    with pytest.raises(sqlite3.IntegrityError, match="bad"):
        store.mark_documents_pending(["retry", "bad"], ["gone"])
    assert store.cached_counts() == {"keep": 1, "retry": 1, "gone": 1}
    assert store.entities(["a"])["a"].mentions == 3
    _assert_matches_detail(store)

    trace: list[str] = []
    connect = store._connect

    def traced() -> sqlite3.Connection:
        conn = connect()
        assert conn.execute("PRAGMA synchronous").fetchone() == (1,)
        conn.set_trace_callback(trace.append)
        return conn

    monkeypatch.setattr(store, "_connect", traced)
    pending = ["retry", *(str(i) for i in range(1000))]
    store.mark_documents_pending(pending, ["gone"])
    assert sum(s.startswith("BEGIN") for s in trace) == trace.count("COMMIT") == 1
    assert store.cached_counts() == {"keep": 1, "retry": 1}
    states = store.document_states()
    assert set(states) == {*pending, "keep"}
    assert all(states[d].status == STATUS_PENDING for d in pending)
    assert store.entities(["a"])["a"].mentions == 1
    _assert_matches_detail(store)


@pytest.mark.skipif(os.name != "posix", reason="requires POSIX directory permissions")
def test_legacy_wal_without_side_files_in_a_read_only_directory(
    store: SqliteKnowledgeGraphStore,
) -> None:
    store.replace_document("doc", [_chunk(0, [("A", "", "")], [("A", "B", "edge", "", 3)])])
    with closing(sqlite3.connect(store.path)) as conn, conn:
        for suffix in ("stats", "entity_agg", "edge_agg"):
            conn.execute(f"DROP TABLE knowledge_graph_{suffix}")
        conn.execute("DROP INDEX idx_knowledge_graph_relation_key")
    store.path.chmod(0o444)
    store.path.parent.chmod(0o555)
    try:
        if os.access(store.path.parent, os.W_OK):
            pytest.skip("privileged user can still create side files")
        with store.read_session():
            assert store.counts() == (1, 1)
            assert store.relations_of(["a"], include_chunks=True)[0].chunks == (("doc", 0),)
        assert list(store.path.parent.iterdir()) == [store.path]
    finally:
        store.path.parent.chmod(0o755)
        store.path.chmod(0o644)
