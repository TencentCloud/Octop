"""Unit tests for building a knowledge graph and using it at retrieval time."""

from __future__ import annotations

import asyncio
import sqlite3
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.knowledge import KnowledgeRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.knowledge import graph, jobs
from octop.infra.knowledge.files import write_document
from octop.infra.knowledge.graph_store import (
    STATUS_FAILED,
    STATUS_PENDING,
    STATUS_READY,
    ChunkEntity,
    ChunkGraph,
    ChunkRelation,
    SqliteKnowledgeGraphStore,
)
from octop.infra.knowledge.index import KnowledgeIndex
from octop.infra.knowledge.service import KnowledgeService


def _graph(ordinal: int, relations: list[tuple[str, str, str, str, float]]) -> ChunkGraph:
    names = dict.fromkeys(end for source, target, *_ in relations for end in (source, target))
    return ChunkGraph(
        ordinal=ordinal,
        entities=tuple(ChunkEntity(name, "concept", f"About {name}.") for name in names),
        relations=tuple(ChunkRelation(*relation) for relation in relations),
    )


@pytest.fixture
def env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    owner = UserRepo(pool).create(username="owner", password_hash="h", role="user")
    base = repo.create_base(owner_user_id=owner, name="Docs")
    services = SimpleNamespace(
        db=pool,
        knowledge_repo=repo,
        settings_repo=SettingsRepo(pool),
        provider_repo=SimpleNamespace(get=lambda _id: None),
    )
    return SimpleNamespace(services=services, repo=repo, kb_id=base.id, owner=owner)


def _document(env: SimpleNamespace, name: str, chunks: list[str], *, status: str = "ready") -> str:
    document = env.repo.create_document(
        kb_id=env.kb_id, filename=name, content_type="text/markdown", byte_size=1, status=status
    )
    KnowledgeIndex(env.kb_id).replace_doc_chunks(document.id, chunks, [[1.0, 0.0] for _ in chunks])
    return str(document.id)


def test_build_extracts_every_chunk_and_marks_the_document_ready(env: SimpleNamespace) -> None:
    doc_id = _document(env, "plan.md", ["Alice leads Apollo.", "Apollo ships in May."])
    calls: list[tuple[str, int, str]] = []

    def extractor(*, filename: str, ordinal: int, text: str) -> ChunkGraph:
        calls.append((filename, ordinal, text))
        return _graph(ordinal, [("Alice", "Apollo", "leads", text, 8)])

    graph.build_document_graph(env.services, env.kb_id, doc_id, extractor=extractor)

    store = SqliteKnowledgeGraphStore(env.kb_id)
    assert sorted(calls) == [
        ("plan.md", 0, "Alice leads Apollo."),
        ("plan.md", 1, "Apollo ships in May."),
    ]
    assert store.counts() == (2, 1)
    assert store.document_states()[doc_id].status == STATUS_READY
    assert store.relations_of(["alice"])[0].weight == 16


def test_build_keeps_what_it_could_extract_and_notes_the_rest(env: SimpleNamespace) -> None:
    doc_id = _document(env, "plan.md", ["good", "bad"])

    def extractor(*, filename: str, ordinal: int, text: str) -> ChunkGraph:
        if text == "bad":
            raise ValueError("knowledge graph extraction returned invalid JSON")
        return _graph(ordinal, [("Alice", "Apollo", "leads", "", 8)])

    graph.build_document_graph(env.services, env.kb_id, doc_id, extractor=extractor)

    state = SqliteKnowledgeGraphStore(env.kb_id).document_states()[doc_id]
    assert state.status == STATUS_READY
    assert state.error == "1 of 2 passages could not be extracted"


def test_build_fails_the_document_when_no_passage_could_be_extracted(
    env: SimpleNamespace,
) -> None:
    doc_id = _document(env, "plan.md", ["one", "two"])

    def extractor(**_kwargs: object) -> ChunkGraph:
        raise RuntimeError("provider is down")

    with pytest.raises(RuntimeError, match="failed for every passage"):
        graph.build_document_graph(env.services, env.kb_id, doc_id, extractor=extractor)

    state = SqliteKnowledgeGraphStore(env.kb_id).document_states()[doc_id]
    assert state.status == STATUS_FAILED
    assert "every passage" in state.error


def _recording_extractor(calls: list[str]) -> graph.ChunkExtractor:
    def extractor(*, filename: str, ordinal: int, text: str) -> ChunkGraph:
        calls.append(text)
        if text.startswith("bad"):
            raise RuntimeError("insufficient balance")
        return _graph(ordinal, [("Alice", text, "mentions", "", 5)])

    return extractor


def test_an_interrupted_build_resumes_after_the_last_stored_passage(
    env: SimpleNamespace,
) -> None:
    doc_id = _document(env, "plan.md", ["one", "two", "three"])
    store = SqliteKnowledgeGraphStore(env.kb_id)
    # The process stopped after the model answered for passage 0.
    store.mark_document(doc_id, "processing")
    store.save_chunk(
        doc_id,
        replace(
            _graph(0, [("Alice", "one", "mentions", "", 5)]),
            digest=graph.passage_digest("one"),
        ),
    )
    calls: list[str] = []

    graph.build_document_graph(
        env.services, env.kb_id, doc_id, extractor=_recording_extractor(calls)
    )

    assert sorted(calls) == ["three", "two"]
    assert store.document_states()[doc_id].status == STATUS_READY
    assert store.counts() == (4, 3)


def test_building_again_only_retries_the_passages_that_failed(env: SimpleNamespace) -> None:
    doc_id = _document(env, "plan.md", ["one", "bad two"])
    store = SqliteKnowledgeGraphStore(env.kb_id)
    calls: list[str] = []
    graph.build_document_graph(
        env.services, env.kb_id, doc_id, extractor=_recording_extractor(calls)
    )
    assert store.document_states()[doc_id].error == "1 of 2 passages could not be extracted"

    calls.clear()
    graph.build_document_graph(
        env.services, env.kb_id, doc_id, extractor=_recording_extractor(calls)
    )

    assert calls == ["bad two"]
    assert store.cached_counts() == {doc_id: 1}


def test_reindexing_unchanged_text_needs_no_model_call(env: SimpleNamespace) -> None:
    doc_id = _document(env, "plan.md", ["one", "two"])
    copy_id = _document(env, "copy.md", ["two"])
    store = SqliteKnowledgeGraphStore(env.kb_id)
    calls: list[str] = []
    graph.build_document_graph(
        env.services, env.kb_id, doc_id, extractor=_recording_extractor(calls)
    )

    assert graph.mark_document_reindexed(env.services, env.kb_id, doc_id) is False
    assert store.counts() == (0, 0)
    calls.clear()
    graph.build_document_graph(
        env.services, env.kb_id, doc_id, extractor=_recording_extractor(calls)
    )
    # A passage with the same text in another document is not sent again either.
    graph.build_document_graph(
        env.services, env.kb_id, copy_id, extractor=_recording_extractor(calls)
    )

    assert calls == []
    assert store.document_states()[copy_id].status == STATUS_READY
    assert store.entity_chunks("two") == sorted([(doc_id, 1), (copy_id, 0)])


def test_deleting_a_document_or_the_graph_drops_stored_passages(env: SimpleNamespace) -> None:
    store = SqliteKnowledgeGraphStore(env.kb_id)
    for doc_id in ("a", "b"):
        store.replace_document(
            doc_id, [replace(_graph(0, [("Alice", "Apollo", "leads", "", 8)]), digest=doc_id)]
        )

    store.delete_document("a")
    assert store.cached_counts() == {"b": 1}
    assert store.cached_chunks(["a"]) == {}

    store.clear()
    assert store.cached_counts() == {}


def test_build_without_an_extraction_model_fails_the_document(env: SimpleNamespace) -> None:
    doc_id = _document(env, "plan.md", ["one"])

    with pytest.raises(RuntimeError, match="knowledge graph extraction is not ready"):
        graph.build_document_graph(env.services, env.kb_id, doc_id)

    assert SqliteKnowledgeGraphStore(env.kb_id).document_states()[doc_id].status == STATUS_FAILED


@pytest.mark.parametrize("action", ["delete_base", "delete_document", "supersede"])
def test_interrupted_graph_build_cannot_publish_stale_results(
    env: SimpleNamespace, action: str
) -> None:
    doc_id = _document(env, "plan.md", ["Apollo"])
    service = KnowledgeService(env.services)
    store = SqliteKnowledgeGraphStore(env.kb_id)

    def extract(**_kwargs: object) -> ChunkGraph:
        if action == "delete_base":
            service.delete_base(env.kb_id, actor_user_id=env.owner)
        elif action == "delete_document":
            service.delete_document(env.kb_id, doc_id, actor_user_id=env.owner)
        else:
            env.repo.reindex_all_documents("other")
            store.mark_document(doc_id, STATUS_PENDING)
        return _graph(0, [("Alice", "Apollo", "leads", "", 8)])

    graph.build_document_graph(env.services, env.kb_id, doc_id, extractor=extract)
    assert store.cached_counts() == {}
    assert store.counts() == (0, 0)
    if action == "delete_base":
        assert not store.path.exists()
        assert env.repo.get_base(env.kb_id) is None
    elif action == "delete_document":
        assert store.document_states() == {}
    else:
        assert store.document_states()[doc_id].status == STATUS_PENDING


def test_clear_graph_fences_running_extraction_but_preserves_index_lease(
    env: SimpleNamespace,
) -> None:
    doc_id = _document(env, "plan.md", ["Apollo"])
    other = _document(env, "other.md", ["other"], status="pending")
    index_job = env.repo.jobs.claim_job(env.kb_id, other, "index", "peer", 90)
    service = KnowledgeService(env.services)
    store = SqliteKnowledgeGraphStore(env.kb_id)

    def extract(**_kwargs: object) -> ChunkGraph:
        service.clear_graph(env.kb_id, actor_user_id=env.owner)
        return _graph(0, [("Alice", "Apollo", "leads", "", 8)])

    graph.build_document_graph(env.services, env.kb_id, doc_id, extractor=extract)
    assert store.cached_counts() == {}
    assert store.document_states() == {}
    assert store.counts() == (0, 0)
    assert env.repo.jobs.renew_lease(index_job.job_id, "peer", 90)


def test_build_forgets_a_document_that_no_longer_exists(env: SimpleNamespace) -> None:
    store = SqliteKnowledgeGraphStore(env.kb_id)
    store.replace_document("gone", [_graph(0, [("Alice", "Apollo", "leads", "", 8)])])

    graph.build_document_graph(env.services, env.kb_id, "gone", extractor=lambda **_: None)

    assert store.document_states() == {}
    assert store.counts() == (0, 0)


def test_reindexing_leaves_knowledge_bases_without_a_graph_alone(env: SimpleNamespace) -> None:
    doc_id = _document(env, "plan.md", ["one"])

    assert graph.mark_document_reindexed(env.services, env.kb_id, doc_id) is False
    assert not SqliteKnowledgeGraphStore(env.kb_id).path.exists()


def test_reindexing_drops_stale_rows_and_waits_when_extraction_is_unavailable(
    env: SimpleNamespace,
) -> None:
    doc_id = _document(env, "plan.md", ["one"])
    store = SqliteKnowledgeGraphStore(env.kb_id)
    store.replace_document(doc_id, [_graph(0, [("Alice", "Apollo", "leads", "", 8)])])

    assert graph.mark_document_reindexed(env.services, env.kb_id, doc_id) is False

    assert store.counts() == (0, 0)
    assert store.document_states()[doc_id].status == STATUS_PENDING


def test_reindexing_asks_for_extraction_when_a_model_is_ready(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    doc_id = _document(env, "plan.md", ["one"])
    SqliteKnowledgeGraphStore(env.kb_id).mark_document(doc_id, STATUS_READY)
    monkeypatch.setattr(graph, "get_graph_capability", lambda *_args: {"usable": True})

    assert graph.mark_document_reindexed(env.services, env.kb_id, doc_id) is True


def test_enqueue_base_graph_queues_documents_and_forgets_deleted_ones(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    graph.reset_graph_semaphore_for_tests()
    kept = _document(env, "plan.md", ["one"])
    store = SqliteKnowledgeGraphStore(env.kb_id)
    store.replace_document("gone", [_graph(0, [("Alice", "Apollo", "leads", "", 8)])])
    built: list[str] = []
    monkeypatch.setattr(
        graph, "build_document_graph", lambda _services, _kb, doc_id: built.append(doc_id)
    )

    async def run() -> int:
        count = await graph.enqueue_base_graph(env.services, env.kb_id, [kept])
        await asyncio.sleep(0)
        await asyncio.gather(
            *(task for task in asyncio.all_tasks() if task is not asyncio.current_task())
        )
        return count

    assert asyncio.run(run()) == 1
    assert built == [kept]
    assert set(store.document_states()) == {kept}
    assert store.document_states()[kept].status == STATUS_PENDING


def test_building_again_skips_documents_already_in_the_graph(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    graph.reset_graph_semaphore_for_tests()
    done = _document(env, "done.md", ["one"])
    partial = _document(env, "partial.md", ["two"])
    failed = _document(env, "failed.md", ["three"])
    new = _document(env, "new.md", ["four"])
    store = SqliteKnowledgeGraphStore(env.kb_id)
    store.replace_document(done, [_graph(0, [("Alice", "Apollo", "leads", "", 8)])])
    store.replace_document(partial, [], error="1 of 1 passages could not be extracted")
    store.mark_document(failed, STATUS_FAILED, error="boom")
    built: list[str] = []
    monkeypatch.setattr(
        graph, "build_document_graph", lambda _services, _kb, doc_id: built.append(doc_id)
    )

    async def run() -> tuple[int, int]:
        first = await graph.enqueue_base_graph(
            env.services, env.kb_id, [done, partial, failed, new]
        )
        # A second click while the first is still queued does not queue anything twice.
        second = await graph.enqueue_base_graph(
            env.services, env.kb_id, [done, partial, failed, new]
        )
        await asyncio.sleep(0)
        await asyncio.gather(
            *(task for task in asyncio.all_tasks() if task is not asyncio.current_task())
        )
        return first, second

    assert asyncio.run(run()) == (3, 3)
    assert sorted(built) == sorted([partial, failed, new])
    assert store.document_states()[done].status == STATUS_READY
    assert store.counts() == (2, 1)


def test_a_failed_background_build_does_not_raise(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    graph.reset_graph_semaphore_for_tests()

    def boom(*_args: object) -> None:
        raise RuntimeError("provider is down")

    monkeypatch.setattr(graph, "build_document_graph", boom)

    async def run() -> None:
        await graph.enqueue_document_graph(env.services, env.kb_id, "doc-1")

    asyncio.run(run())


def test_startup_requeues_documents_left_pending_or_processing(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    graph.reset_graph_semaphore_for_tests()
    store = SqliteKnowledgeGraphStore(env.kb_id)
    store.replace_document("done", [_graph(0, [("Alice", "Apollo", "leads", "", 8)])])
    store.mark_document("queued", STATUS_PENDING)
    store.mark_document("interrupted", "processing")
    store.mark_document("failed", STATUS_FAILED, error="boom")
    built: list[str] = []
    monkeypatch.setattr(
        graph, "build_document_graph", lambda _services, _kb, doc_id: built.append(doc_id)
    )
    usable = {"usable": False}
    monkeypatch.setattr(graph, "get_graph_capability", lambda *_args: usable)

    async def run() -> None:
        graph.resume_pending_graph_jobs(env.services)
        await asyncio.sleep(0)
        await asyncio.gather(
            *(task for task in asyncio.all_tasks() if task is not asyncio.current_task())
        )

    asyncio.run(run())
    assert built == []

    usable["usable"] = True
    asyncio.run(run())
    assert sorted(built) == ["interrupted", "queued"]


def test_startup_survives_unreadable_graph_storage(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    def boom(*_args: object) -> None:
        raise RuntimeError("graph storage is unavailable")

    monkeypatch.setattr(graph, "get_graph_capability", lambda *_args: {"usable": True})
    monkeypatch.setattr(graph, "open_knowledge_graph", boom)

    graph.resume_pending_graph_jobs(env.services)


def _seed(env: SimpleNamespace) -> SqliteKnowledgeGraphStore:
    store = SqliteKnowledgeGraphStore(env.kb_id)
    store.replace_document(
        "doc-1",
        [
            _graph(0, [("Apollo", "Alice", "is led by", "Alice leads Apollo.", 9)]),
            _graph(1, [("Alice", "Finance Board", "reports budgets to", "", 7)]),
            _graph(2, [("Zeus", "Bob", "is led by", "", 9)]),
        ],
    )
    return store


def test_expand_query_returns_direct_then_indirect_relations(env: SimpleNamespace) -> None:
    expansion = graph.expand_query(_seed(env), "Who approves the budget of Apollo?")

    assert expansion.facts == (
        "Apollo -> is led by -> Alice: Alice leads Apollo.",
        "Alice -> reports budgets to -> Finance Board",
    )
    # The passage a second hop away adds its relation, but is not pulled in itself.
    assert expansion.chunks == (("doc-1", 0),)


def test_expand_query_ignores_names_inside_longer_ascii_words(env: SimpleNamespace) -> None:
    store = SqliteKnowledgeGraphStore(env.kb_id)
    store.replace_document("doc-1", [_graph(0, [("AI", "Zeus", "powers", "", 9)])])

    assert graph.expand_query(store, "How do we maintain it?") == graph.GraphExpansion()
    assert graph.expand_query(store, "What does AI power?").facts == ("AI -> powers -> Zeus",)
    assert graph.expand_query(store, "AI是什么").facts == ("AI -> powers -> Zeus",)


def test_expand_query_without_a_named_entity_adds_nothing(env: SimpleNamespace) -> None:
    assert graph.expand_query(_seed(env), "What is the weather?") == graph.GraphExpansion()
    assert (
        graph.expand_query(SqliteKnowledgeGraphStore("empty"), "Apollo") == graph.GraphExpansion()
    )


def test_expand_query_includes_passages_that_only_mention_the_entity(
    env: SimpleNamespace,
) -> None:
    store = SqliteKnowledgeGraphStore(env.kb_id)
    store.replace_document(
        "doc-1", [ChunkGraph(ordinal=4, entities=(ChunkEntity("Apollo", "product"),))]
    )

    expansion = graph.expand_query(store, "Tell me about Apollo")

    assert expansion.facts == ()
    assert expansion.chunks == (("doc-1", 4),)


def test_graph_view_merges_relations_between_a_pair_into_one_edge(env: SimpleNamespace) -> None:
    store = SqliteKnowledgeGraphStore(env.kb_id)
    store.replace_document(
        "doc-1",
        [
            _graph(
                0,
                [
                    ("Alice", "Apollo", "leads", "", 8),
                    ("Apollo", "Alice", "is owned by", "", 4),
                    ("Bob", "Apollo", "tests", "", 2),
                ],
            )
        ],
    )

    view = graph.graph_view(store, limit=10)

    assert [(node["id"], node["degree"]) for node in view["nodes"]] == [
        ("alice", 1),
        ("apollo", 2),
        ("bob", 1),
    ]
    assert view["edges"] == [
        {"source": "alice", "target": "apollo", "labels": ["leads", "is owned by"], "weight": 12.0},
        {"source": "bob", "target": "apollo", "labels": ["tests"], "weight": 2.0},
    ]
    assert [node["id"] for node in graph.graph_view(store, limit=10, search="bo")["nodes"]] == [
        "bob"
    ]
    assert graph.graph_view(store, limit=1)["edges"] == []


def test_graph_stats_count_document_states(env: SimpleNamespace) -> None:
    store = SqliteKnowledgeGraphStore(env.kb_id)
    assert graph.graph_stats(store, {"a": 1, "b": 2})["built"] is False
    store.replace_document("a", [_graph(0, [("Alice", "Apollo", "leads", "", 8)])])
    cached = replace(_graph(1, [("Bob", "Apollo", "joins", "", 5)]), digest="b1")
    store.replace_document("b", [cached], error="1 of 2 passages could not be extracted")
    store.mark_document("c", STATUS_PENDING)
    store.save_chunk("c", replace(cached, ordinal=0))
    store.mark_document("d", STATUS_FAILED, error="boom")
    store.mark_document("deleted", STATUS_READY)

    assert graph.graph_stats(store, {"a": 1, "b": 2, "c": 3, "d": 4, "new": 5}) == {
        "built": True,
        "entities": 3,
        "relations": 2,
        "documents_total": 5,
        "documents_ready": 2,
        "documents_partial": 1,
        "documents_pending": 1,
        "documents_failed": 1,
        "passages_total": 15,
        # a is complete (1), b and c have one stored passage each, d and new none.
        "passages_extracted": 3,
        # b finished with one of two missing and d failed outright; c is still running.
        "passages_failed": 5,
    }


def test_graph_reads_legacy_index_without_backfill_and_reuses_connections(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    service = KnowledgeService(env.services)
    document = env.repo.create_document(
        kb_id=env.kb_id, filename="plan.md", content_type="text/plain", byte_size=1, status="ready"
    )
    doc = document.id
    env.repo.update_document(doc, chunk_count=2)
    store = SqliteKnowledgeGraphStore(env.kb_id)
    store.replace_document(doc, [_graph(1, [("Alice", "Apollo", "leads", "Why.", 8)])])
    index = store.path.with_name("index.sqlite")
    with closing(sqlite3.connect(index)) as conn:
        conn.executescript(
            """
            CREATE TABLE chunks (chunk_id TEXT PRIMARY KEY, doc_id TEXT, ordinal INTEGER,
                                 text TEXT, embedding BLOB, meta_json TEXT);
            CREATE INDEX idx_chunks_doc ON chunks(doc_id);
            """
        )
        conn.executemany(
            "INSERT INTO chunks VALUES (?, ?, ?, ?, zeroblob(4096), ?)",
            [
                (f"{doc}:0", doc, 0, "Intro", '{"group_count":1}'),
                ("legacy-id", doc, 1, "Alice leads Apollo.", '{"semantic_group":0}'),
            ],
        )
        conn.commit()
    before = index.read_bytes(), index.stat().st_mtime_ns
    connect = sqlite3.connect
    opened: list[str] = []
    statements: list[str] = []

    def trace(path: str, **kwargs: object) -> sqlite3.Connection:
        opened.append(str(path))
        conn = connect(path, **kwargs)
        conn.set_trace_callback(statements.append)
        return conn

    monkeypatch.setattr(sqlite3, "connect", trace)
    view = service.get_graph(env.kb_id, actor_user_id=env.owner)
    assert view["stats"]["passages_total"] == view["stats"]["passages_extracted"] == 1
    assert [node["id"] for node in view["nodes"]] == ["alice", "apollo"]
    assert view["edges"] == [
        {"source": "alice", "target": "apollo", "labels": ["leads"], "weight": 8}
    ]
    graph_uri = store.path.resolve().as_uri() + "?mode=ro"
    index_uri = index.resolve().as_uri() + "?mode=ro"
    assert opened == [graph_uri, index_uri]
    assert [s for s in statements if "FROM chunks " in s] == [
        f"SELECT chunk_id, doc_id, ordinal, meta_json FROM chunks WHERE chunk_id IN ('{doc}:0') AND ordinal = 0"
    ]
    opened.clear()
    entity = service.get_graph_entity(env.kb_id, "Alice", actor_user_id=env.owner)
    assert entity["passages"] == [
        {
            "doc_id": doc,
            "filename": "plan.md",
            "path": "plan.md",
            "ordinal": 1,
            "text": "Alice leads Apollo.",
        }
    ]
    assert opened == [graph_uri, index_uri]
    assert all(s.startswith(("SELECT", "PRAGMA busy_timeout")) for s in statements)
    assert (index.read_bytes(), index.stat().st_mtime_ns) == before
    with closing(connect(index_uri, uri=True)) as conn:
        assert (
            conn.execute("SELECT 1 FROM sqlite_master WHERE name='chunks_fts'").fetchone() is None
        )


def test_unbuilt_graph_skips_aggregates_but_keeps_document_totals(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    service = KnowledgeService(env.services)
    store = SqliteKnowledgeGraphStore(env.kb_id)

    def unexpected(*_args: object, **_kwargs: object) -> None:
        pytest.fail("unbuilt graphs must not query cached passages, entities or relations")

    for name in ("cached_counts", "counts", "top_entity_keys", "entities", "relations_among"):
        monkeypatch.setattr(SqliteKnowledgeGraphStore, name, unexpected)
    with monkeypatch.context() as patch:
        patch.setattr("octop.infra.knowledge.service.read_graph_passage_counts", unexpected)
        assert not service.get_graph(env.kb_id, actor_user_id=env.owner)["stats"]["built"]
    assert not store.path.parent.exists()
    document = env.repo.create_document(
        kb_id=env.kb_id, filename="plan.md", content_type="text/plain", byte_size=1, status="ready"
    )
    env.repo.update_document(document.id, chunk_count=3)
    view = service.get_graph(env.kb_id, actor_user_id=env.owner)
    assert not store.path.parent.exists()
    assert view["nodes"] == view["edges"] == []
    assert view["stats"]["built"] is False
    assert view["stats"]["documents_total"] == 1
    assert view["stats"]["passages_total"] == 3
    store.mark_document(document.id, STATUS_PENDING)
    store.clear()
    assert service.get_graph(env.kb_id, actor_user_id=env.owner) == view


def test_entity_view_lists_relations_and_source_passages(env: SimpleNamespace) -> None:
    doc_id = _document(env, "plan.md", ["Alice leads Apollo.", "Unrelated."])
    hidden = _document(env, "draft.md", ["Alice drafts."], status="pending")
    store = SqliteKnowledgeGraphStore(env.kb_id)
    store.replace_document(doc_id, [_graph(0, [("Alice", "Apollo", "leads", "Why.", 8)])])
    store.replace_document(hidden, [_graph(0, [("Alice", "Draft", "writes", "", 3)])])

    view = graph.entity_view(env.services, env.kb_id, " ALICE ")

    assert view["entity"] == {
        "id": "alice",
        "name": "Alice",
        "type": "concept",
        "description": "About Alice.",
        "mentions": 2,
    }
    assert view["relations"][0] == {
        "source": {"id": "alice", "name": "Alice"},
        "target": {"id": "apollo", "name": "Apollo"},
        "label": "leads",
        "description": "Why.",
        "weight": 8.0,
    }
    # Passages of documents that are not searchable are left out.
    assert view["passages"] == [
        {
            "doc_id": doc_id,
            "filename": "plan.md",
            "path": "plan.md",
            "ordinal": 0,
            "text": "Alice leads Apollo.",
        }
    ]
    with pytest.raises(LookupError, match="knowledge graph entity not found"):
        graph.entity_view(env.services, env.kb_id, "nobody")


def test_graph_reuses_unchanged_sections_and_reanchors_evidence_after_edits(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    doc_id = _document(env, "plan.md", ["old"])
    index = KnowledgeIndex(env.kb_id)
    service = KnowledgeService(env.services)
    calls: list[str] = []
    monkeypatch.setattr(jobs, "assert_knowledge_usable", lambda *_: None)
    monkeypatch.setattr(jobs, "embed_knowledge_texts", lambda _, texts: [[1.0] for _ in texts])

    def reindex(text: str) -> None:
        write_document(env.kb_id, doc_id, "plan.md", text.encode())
        jobs.process_document(env.services, env.kb_id, doc_id)
        graph.mark_document_reindexed(env.services, env.kb_id, doc_id)

    def extract(*, filename: str, ordinal: int, text: str) -> ChunkGraph:
        calls.append(text)
        if "Alice" in text:
            return _graph(ordinal, [("Alice", "Apollo", "leads", "", 8)])
        return ChunkGraph(ordinal)

    def stats() -> dict[str, int]:
        return service.get_graph(env.kb_id, actor_user_id=env.owner)["stats"]

    first = "# Summary\n" + "甲" * 700
    second = "# Details\n" + "乙" * 950 + " Alice leads Apollo."
    text = first + "\n\n" + second
    reindex(text)
    assert len(index.list_doc_chunks(doc_id)) == 3
    assert stats()["passages_total"] == 2
    graph.build_document_graph(env.services, env.kb_id, doc_id, extractor=extract)
    assert sorted(calls) == sorted([first, second])
    assert stats()["passages_extracted"] == 2
    store = SqliteKnowledgeGraphStore(env.kb_id)
    assert store.entity_chunks("alice") == [(doc_id, 2)]
    assert store.relations_of(["alice"], include_chunks=True)[0].chunks == ((doc_id, 2),)

    calls.clear()
    intro = "# Preface\n" + "丙" * 680
    reindex(intro + "\n\n" + text)
    # A subsequent settings change must not change the boundaries of existing documents.
    env.services.settings_repo.set("knowledge_chunk_overlap", "0")
    graph.build_document_graph(env.services, env.kb_id, doc_id, extractor=extract)
    assert calls == [intro]
    assert stats()["passages_total"] == stats()["passages_extracted"] == 3
    assert store.relations_of(["alice"], include_chunks=True)[0].chunks == ((doc_id, 3),)
    source = graph.entity_view(env.services, env.kb_id, "alice")["passages"][0]
    assert source["ordinal"] == 3
    assert "Alice leads Apollo." in source["text"]


def test_ingestion_groups_vectors_and_graph_retries_without_embedding(
    env: SimpleNamespace,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    doc_id = _document(env, "mixed.md", ["old"])
    text = "Alice 负责登录。\n\n登录需要密码。\n\n火星有两颗卫星。"
    write_document(env.kb_id, doc_id, "mixed.md", text.encode())
    env.services.settings_repo.set("knowledge_embedding_model", "local-model")
    embedded: list[list[str]] = []

    def embed(_services: object, texts: list[str]) -> list[list[float]]:
        embedded.append(texts)
        return [[0.0, 7.0] if t.startswith("火星") else [3.0, 0.0] for t in texts]

    monkeypatch.setattr(jobs, "assert_knowledge_usable", lambda *_: None)
    monkeypatch.setattr(jobs, "embed_knowledge_texts", embed)
    jobs.process_document(env.services, env.kb_id, doc_id)
    assert embedded == [text.split("\n\n")]
    index = KnowledgeIndex(env.kb_id)
    original = index.read_doc_chunks(doc_id)
    assert [row[2]["semantic_group"] for row in original] == [0, 0, 2]
    assert index.graph_passage_counts() == {doc_id: 2}
    expected = [(0, "Alice 负责登录。\n\n登录需要密码。"), (2, "火星有两颗卫星。")]
    assert index.graph_passages(doc_id).chunks == expected
    assert [(h.ordinal, h.text) for h in index.search([1, 0], 2)] == expected
    calls: list[str] = []

    def extract(*, filename: str, ordinal: int, text: str) -> ChunkGraph:
        calls.append(text)
        if ordinal == 2 and calls.count(text) == 1:
            raise RuntimeError("provider busy")
        return ChunkGraph(ordinal, (ChunkEntity("火星" if ordinal else "密码"),))

    # Building on another worker with different settings cannot change the plan.
    env.services.settings_repo.set("knowledge_embedding_model", "other")
    graph.build_document_graph(env.services, env.kb_id, doc_id, extractor=extract)
    store = SqliteKnowledgeGraphStore(env.kb_id)
    assert graph.graph_stats(store, index.graph_passage_counts())["passages_extracted"] == 1
    graph.build_document_graph(env.services, env.kb_id, doc_id, extractor=extract)
    assert calls.count("火星有两颗卫星。") == 2
    assert len(calls) == 3
    assert index.read_doc_chunks(doc_id) == original
    assert graph.entity_view(env.services, env.kb_id, "火星")["passages"][0]["ordinal"] == 2
    assert graph.entity_view(env.services, env.kb_id, "密码")["passages"][0]["ordinal"] == 1
    assert len(embedded) == 1


def test_identical_paragraphs_share_a_vector_but_retain_all_offsets(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    doc_id = _document(env, "dup.md", ["old"])
    text = "One.\n\nTwo.\n\nOne."
    write_document(env.kb_id, doc_id, "dup.md", text.encode())
    monkeypatch.setattr(jobs, "assert_knowledge_usable", lambda *_: None)
    batches = []

    def embed(_services: object, texts: list[str]) -> list[list[float]]:
        batches.append(texts)
        return [[1.0, 0.0], [0.0, 1.0]]

    monkeypatch.setattr(jobs, "embed_knowledge_texts", embed)
    jobs.process_document(env.services, env.kb_id, doc_id)
    rows = KnowledgeIndex(env.kb_id).read_doc_chunks(doc_id)
    assert batches == [["One.", "Two."]]
    assert [meta["offset"] for _, _, meta in rows] == [0, 6, 12]
    assert rows[0][1] == rows[2][1]
    assert [meta["semantic_group"] for _, _, meta in rows] == [0, 1, 2]


def test_duplicate_index_windows_only_embed_once(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    doc_id = _document(env, "same.md", ["old"])
    text = "a" * 1480
    write_document(env.kb_id, doc_id, "same.md", text.encode())
    calls: list[list[str]] = []
    monkeypatch.setattr(jobs, "assert_knowledge_usable", lambda *_: None)

    def embed(_services: object, texts: list[str]) -> list[list[float]]:
        calls.append(texts)
        return [[1.0] for _ in texts]

    monkeypatch.setattr(jobs, "embed_knowledge_texts", embed)
    jobs.process_document(env.services, env.kb_id, doc_id)
    assert calls == [["a" * 800]]
    assert KnowledgeIndex(env.kb_id).list_doc_chunks(doc_id) == [(0, "a" * 800), (1, "a" * 800)]


def test_hub_reads_rank_in_sql_and_keep_all_direct_citations(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = SqliteKnowledgeGraphStore(env.kb_id)
    store.replace_document(
        "hub",
        [_graph(i, [("Alice", f"Node{i:02}", "owns", f"edge {i}", i + 1)]) for i in range(60)],
    )
    store.replace_document(
        "other",
        [
            _graph(0, [("Bob", "Alice", "knows", "", 80)]),
            _graph(1, [("Alice", "Node59", "owns", "", 1)]),
            _graph(2, [("Node59", "Bob", "links", "", 90)]),
        ],
    )
    opened: list[str] = []
    statements: list[str] = []
    connect = sqlite3.connect

    def trace(path: str, **kwargs: object) -> sqlite3.Connection:
        opened.append(str(path))
        conn = connect(path, **kwargs)
        conn.set_trace_callback(statements.append)
        return conn

    monkeypatch.setattr(sqlite3, "connect", trace)
    assert graph.graph_view(store, limit=2) == {
        "nodes": [
            {"id": "alice", "name": "Alice", "type": "concept", "mentions": 62, "degree": 1},
            {"id": "node59", "name": "Node59", "type": "concept", "mentions": 3, "degree": 1},
        ],
        "edges": [{"source": "alice", "target": "node59", "labels": ["owns"], "weight": 61.0}],
    }
    assert not any(
        "knowledge_graph_relations " in sql or "knowledge_graph_entities " in sql
        for sql in statements
    )
    assert any("source_key IN (" in sql and "AND target_key IN (" in sql for sql in statements)
    statements.clear()
    view = graph.entity_view(env.services, env.kb_id, "Alice")
    assert len(view["relations"]) == 50
    assert view["relations"][0]["source"] == {"id": "bob", "name": "Bob"}
    assert view["relations"][-1]["target"] == {"id": "node11", "name": "Node11"}
    assert any("knowledge_graph_edge_agg" in sql and "LIMIT 50" in sql for sql in statements)
    assert not any("knowledge_graph_relations " in sql for sql in statements)

    opened.clear()
    statements.clear()
    expansion = graph.expand_query(store, "Alice", max_facts=2)
    assert expansion.facts == ("Bob -> knows -> Alice", "Alice -> owns -> Node59: edge 59")
    assert expansion.chunks == (
        ("other", 0),
        ("hub", 59),
        ("other", 1),
        *(("hub", i) for i in reversed(range(59))),
    )
    assert opened == [store.path.resolve().as_uri() + "?mode=ro"]
    assert all("strength" not in sql for sql in statements)
    assert graph.expand_query(store, "Alice", max_facts=0) == graph.GraphExpansion(
        chunks=expansion.chunks
    )


def test_graph_stats_only_resolve_missing_passage_totals(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    service = KnowledgeService(env.services)
    store = SqliteKnowledgeGraphStore(env.kb_id)
    docs = [_document(env, f"{i}.md", ["a", "b", "c"]) for i in range(5)]
    for doc in docs:
        env.repo.update_document(doc, chunk_count=3)
    _document(env, "draft.md", [], status="pending")
    env.repo.ensure_folder(env.kb_id, "folder")
    cached = replace(_graph(0, [("Alice", "Bob", "knows", "", 1)]), digest="x")
    store.replace_document(docs[0], [cached, replace(cached, ordinal=1, digest="y")])
    store.replace_document(docs[1], [cached], error="partial")
    store.mark_document(docs[2], STATUS_PENDING)
    store.save_chunk(docs[2], cached)
    store.mark_document(docs[3], STATUS_FAILED, error="down")
    requested: list[str] = []

    def counts(_services: object, _kb_id: str, ids: list[str]) -> dict[str, int]:
        requested.extend(ids)
        return dict.fromkeys(ids, 2)

    monkeypatch.setattr("octop.infra.knowledge.service.read_graph_passage_counts", counts)
    monkeypatch.setattr(env.repo, "list_documents", lambda *_: pytest.fail("full document scan"))
    stats = service.get_graph(env.kb_id, actor_user_id=env.owner, search="Bob")["stats"]
    assert set(requested) == set(docs[1:])
    assert stats == {
        "built": True,
        "entities": 2,
        "relations": 1,
        "documents_total": 5,
        "documents_ready": 2,
        "documents_partial": 1,
        "documents_pending": 1,
        "documents_failed": 1,
        "passages_total": 10,
        "passages_extracted": 4,
        "passages_failed": 3,
    }
    requested.clear()
    for doc in docs[1:]:
        store.replace_document(doc, [cached, replace(cached, ordinal=1, digest="y")])
    stats = service.get_graph(env.kb_id, actor_user_id=env.owner, search="Bob")["stats"]
    assert stats["passages_total"] == stats["passages_extracted"] == 10
    assert requested == []


def test_unbuilt_summary_counts_only_ready_files_and_reads_only_ambiguous_totals(
    env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    service = KnowledgeService(env.services)
    _document(env, "draft.md", [], status="pending")
    env.repo.ensure_folder(env.kb_id, "folder")
    single = _document(env, "single.md", ["single"])
    env.repo.update_document(single, chunk_count=1)
    requested = []

    def counts(_services: object, _kb: str, docs: list[str]) -> dict[str, int]:
        requested.extend(docs)
        return dict.fromkeys(docs, 2)

    monkeypatch.setattr("octop.infra.knowledge.service.read_graph_passage_counts", counts)
    monkeypatch.setattr(env.repo, "list_documents", lambda *_: pytest.fail("full document scan"))
    monkeypatch.setattr(service, "_graph_documents", lambda *_: pytest.fail("built graph path"))
    stats = service.get_graph(env.kb_id, actor_user_id=env.owner)["stats"]
    assert not stats["built"]
    assert stats["documents_total"] == stats["passages_total"] == 1
    assert not requested

    grouped = _document(env, "multi.md", ["one", "two", "three"])
    env.repo.update_document(grouped, chunk_count=3)
    stats = service.get_graph(env.kb_id, actor_user_id=env.owner)["stats"]
    assert stats["documents_total"] == 2
    assert stats["passages_total"] == 3
    assert stats["passages_extracted"] == stats["passages_failed"] == 0
    assert requested == [grouped]
