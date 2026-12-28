"""Unit tests for knowledge retrieval during a chat turn."""

from __future__ import annotations

import asyncio
import threading
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.knowledge import KnowledgeRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.knowledge import retrieve as retrieve_module
from octop.infra.knowledge.citations import CITATIONS_MARKER_PREFIX
from octop.infra.knowledge.graph_store import (
    ChunkEntity,
    ChunkGraph,
    ChunkRelation,
    SqliteKnowledgeGraphStore,
)
from octop.infra.knowledge.index import Hit, KnowledgeIndex
from octop.infra.knowledge.params import dump_kb_config


def test_retrieve_context_filters_unreadable_knowledge_base(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    services = SimpleNamespace(
        knowledge_repo=KnowledgeRepo(pool),
        settings_repo=SettingsRepo(pool),
        user_repo=UserRepo(pool),
    )
    reader = services.user_repo.create(username="reader", password_hash="h", role="user")
    owner = services.user_repo.create(username="owner", password_hash="h", role="user")
    allowed = services.knowledge_repo.create_base(owner_user_id=reader, name="Allowed")
    hidden = services.knowledge_repo.create_base(owner_user_id=owner, name="Hidden")
    allowed_doc = services.knowledge_repo.create_document(
        kb_id=allowed.id,
        filename="allowed.md",
        content_type="text/markdown",
        byte_size=1,
        status="ready",
    )
    hidden_doc = services.knowledge_repo.create_document(
        kb_id=hidden.id,
        filename="hidden.md",
        content_type="text/markdown",
        byte_size=1,
        status="ready",
    )
    KnowledgeIndex(allowed.id).replace_doc_chunks(allowed_doc.id, ["allowed fact"], [[1.0, 0.0]])
    KnowledgeIndex(hidden.id).replace_doc_chunks(hidden_doc.id, ["secret fact"], [[1.0, 0.0]])
    services.settings_repo.set("knowledge_embedding_model", "test-model")
    monkeypatch.setattr(retrieve_module, "assert_knowledge_usable", lambda *_args: None)
    monkeypatch.setattr(
        retrieve_module, "embed_knowledge_texts", lambda _services, _texts: [[1.0, 0.0]]
    )

    context = asyncio.run(
        retrieve_module.retrieve_context(
            services,
            user_id=reader,
            is_admin=False,
            query="What facts are available?",
            knowledge_base_ids=[allowed.id, hidden.id],
        )
    )

    assert "allowed fact" in context
    assert "allowed.md" in context
    assert CITATIONS_MARKER_PREFIX in context
    assert "secret fact" not in context
    assert "hidden.md" not in context


def test_retrieve_context_skips_empty_non_text_turn() -> None:
    context = asyncio.run(
        retrieve_module.retrieve_context(
            SimpleNamespace(),
            user_id=1,
            is_admin=False,
            query=None,  # type: ignore[arg-type]
            knowledge_base_ids=["kb-1"],
        )
    )

    assert context == ""


def test_format_context_cites_only_documents_inside_the_budget() -> None:
    base = SimpleNamespace(id="kb", name="KB")
    doc_a = SimpleNamespace(id="a", filename="a.md", path="a.md")
    doc_b = SimpleNamespace(id="b", filename="b.md", path="b.md")
    hit_a = Hit("a:0", "a", 0, "alpha " * 40, 1.0, {})
    hit_b = Hit("b:0", "b", 0, "beta " * 40, 0.5, {})

    text = retrieve_module._format_context(
        [(base, hit_a, doc_a), (base, hit_b, doc_b)],
        char_budget=80,
        locale="en",
    )

    marker = text.split(CITATIONS_MARKER_PREFIX, 1)[1]
    assert "a.md" in marker
    assert "b.md" not in marker


def _graph_services(tmp_path, monkeypatch):  # type: ignore[no-untyped-def]
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    services = SimpleNamespace(
        knowledge_repo=KnowledgeRepo(pool),
        settings_repo=SettingsRepo(pool),
        user_repo=UserRepo(pool),
    )
    owner = services.user_repo.create(username="owner", password_hash="h", role="user")
    base = services.knowledge_repo.create_base(owner_user_id=owner, name="Docs")
    document = services.knowledge_repo.create_document(
        kb_id=base.id,
        filename="plan.md",
        content_type="text/markdown",
        byte_size=1,
        status="ready",
    )
    # Four passages rank by similarity; the fifth is unrelated by wording.
    texts = ["Apollo overview", "Apollo timeline", "Apollo risks", "Apollo team", "Budget rules"]
    vectors = [[1.0, 0.0], [0.9, 0.1], [0.8, 0.2], [0.7, 0.3], [0.0, 1.0]]
    KnowledgeIndex(base.id).replace_doc_chunks(document.id, texts, vectors)
    SqliteKnowledgeGraphStore(base.id).replace_document(
        document.id,
        [
            ChunkGraph(
                ordinal=4,
                entities=(ChunkEntity("Apollo"), ChunkEntity("Finance Board")),
                relations=(
                    ChunkRelation(
                        "Apollo", "Finance Board", "is funded by", "The board signs off.", 9
                    ),
                ),
            )
        ],
    )
    monkeypatch.setattr(retrieve_module, "assert_knowledge_usable", lambda *_args: None)
    monkeypatch.setattr(
        retrieve_module, "embed_knowledge_texts", lambda _services, _texts: [[1.0, 0.0]]
    )
    return services, owner, base


def _retrieve(services, owner, base, *, query="Who funds Apollo?", **kwargs):  # type: ignore[no-untyped-def]
    return asyncio.run(
        retrieve_module.retrieve_context(
            services,
            user_id=owner,
            is_admin=False,
            query=query,
            knowledge_base_ids=[base.id],
            **kwargs,
        )
    )


@pytest.mark.parametrize("query", ["ERR-9527", "知识库配置", "配置"])
def test_keyword_retrieval_skips_embedding_and_cosine_threshold(
    tmp_path, monkeypatch, query
) -> None:
    services, owner, base = _graph_services(tmp_path, monkeypatch)
    services.knowledge_repo.update_base(
        base.id,
        config_json=dump_kb_config(
            {"query": {"retrieval_mode": "keyword", "score_threshold": 1.0}}
        ),
    )
    doc = services.knowledge_repo.list_documents(base.id)[0]
    index = KnowledgeIndex(base.id)
    index.replace_doc_chunks(doc.id, ["检查知识库配置 ERR-9527", "irrelevant"], [[0, 1], [1, 0]])
    index.replace_doc_chunks("deleted", [query], [[1, 0]])
    embed = Mock(side_effect=AssertionError("keyword search must not embed the query"))
    monkeypatch.setattr(retrieve_module, "embed_knowledge_texts", embed)

    context = _retrieve(services, owner, base, query=query, k=1)

    embed.assert_not_called()
    assert "检查知识库配置 ERR-9527" in context
    assert "plan.md" in context and "irrelevant" not in context


def test_hybrid_recovers_unspaced_chinese_below_vector_threshold(tmp_path, monkeypatch) -> None:
    services, owner, base = _graph_services(tmp_path, monkeypatch)
    doc = services.knowledge_repo.list_documents(base.id)[0]
    KnowledgeIndex(base.id).replace_doc_chunks(doc.id, ["配置知识库分块大小"], [[0, 1]])
    diag = retrieve_module.retrieve_diagnostics_sync(
        services,
        user_id=owner,
        is_admin=False,
        query="怎么配置知识库的分块大小",
        knowledge_base_ids=[base.id],
        config_override={"retrieval_mode": "hybrid", "score_threshold": 0.9},
        include_filtered=False,
    )
    assert [(hit.source, hit.text) for hit in diag.hits] == [("keyword", "配置知识库分块大小")]


def test_hybrid_retrieval_thresholds_vectors_before_fusion_and_reranking(
    tmp_path, monkeypatch
) -> None:
    services, owner, base = _graph_services(tmp_path, monkeypatch)
    services.knowledge_repo.update_base(
        base.id,
        config_json=dump_kb_config(
            {"query": {"retrieval_mode": "hybrid", "score_threshold": 0.9, "rerank_enabled": True}}
        ),
    )
    doc = services.knowledge_repo.list_documents(base.id)[0]
    KnowledgeIndex(base.id).replace_doc_chunks(
        doc.id,
        ["vector only", "ERR-9527", "keyword only ERR-9527", "weak vector"],
        [[1, 0], [0.99, 0.1], [0, 1], [0.6, 0.8]],
    )
    monkeypatch.setattr(retrieve_module, "get_rerank_capability", lambda *_: {"usable": True})
    rerank = Mock(return_value=[0.8, 0.7, 0.9])
    monkeypatch.setattr(retrieve_module, "rerank_scores", rerank)

    context = _retrieve(services, owner, base, query="ERR-9527", k=4)

    # The shared result outranks either single-arm match, even with a lower cosine.
    rerank.assert_called_once_with(
        services, "ERR-9527", ["ERR-9527", "vector only", "keyword only ERR-9527"]
    )
    assert context.index("keyword only ERR-9527") < context.index("vector only")
    assert "weak vector" not in context


@pytest.mark.parametrize("rerank_private", [False, True])
def test_multi_base_rerank_applies_candidate_limit_only_to_enabled_hits(
    tmp_path, monkeypatch, rerank_private
) -> None:
    services, owner, private = _graph_services(tmp_path, monkeypatch)
    repo = services.knowledge_repo
    query_config = {"rerank_candidate_k": 3, "retrieval_k": 3, "rerank_score_threshold": 0.5}
    repo.update_base(
        private.id,
        config_json=dump_kb_config({"query": {**query_config, "rerank_enabled": rerank_private}}),
    )
    private_doc = repo.list_documents(private.id)[0]
    KnowledgeIndex(private.id).replace_doc_chunks(private_doc.id, ["private"], [[0.9, 0.1]])
    other = repo.create_base(
        owner_user_id=owner,
        name="Other",
        config_json=dump_kb_config({"query": {**query_config, "rerank_enabled": True}}),
    )
    doc = repo.create_document(
        kb_id=other.id,
        filename="other.md",
        content_type="text/markdown",
        byte_size=1,
        status="ready",
    )
    KnowledgeIndex(other.id).replace_doc_chunks(
        doc.id, ["first", "second", "third"], [[1, 0], [0.8, 0.2], [0.7, 0.3]]
    )
    monkeypatch.setattr(retrieve_module, "get_rerank_capability", lambda *_: {"usable": True})
    rerank = Mock(return_value=[0.6, 0.1, 0.9])
    monkeypatch.setattr(retrieve_module, "rerank_scores", rerank)

    diag = retrieve_module.retrieve_diagnostics_sync(
        services,
        user_id=owner,
        is_admin=False,
        query="query",
        knowledge_base_ids=[private.id, other.id],
        k=3,
    )

    outcomes = [(hit.text, hit.rerank_score, hit.status) for hit in diag.hits]
    if rerank_private:
        rerank.assert_called_once_with(services, "query", ["first", "private", "second"])
        assert outcomes == [
            ("second", 0.9, "kept"),
            ("first", 0.6, "kept"),
            ("private", 0.1, "filtered_rerank"),
        ]
        return
    rerank.assert_called_once_with(services, "query", ["first", "second", "third"])
    assert outcomes == [
        ("third", 0.9, "kept"),
        ("private", None, "kept"),
        ("first", 0.6, "kept"),
        ("second", 0.1, "filtered_rerank"),
    ]


def test_mixed_retrieval_modes_share_one_query_embedding(tmp_path, monkeypatch) -> None:
    services, owner, vector_base = _graph_services(tmp_path, monkeypatch)
    repo = services.knowledge_repo
    ids = []
    for mode in ("keyword", "hybrid"):
        base = repo.create_base(
            owner_user_id=owner,
            name=mode,
            config_json=dump_kb_config({"query": {"retrieval_mode": mode, "score_threshold": 0.9}}),
        )
        doc = repo.create_document(
            kb_id=base.id,
            filename=f"{mode}.md",
            content_type="text/markdown",
            byte_size=1,
            status="ready",
        )
        KnowledgeIndex(base.id).replace_doc_chunks(
            doc.id, [f"{mode} ERR-9527", f"{mode} synonym"], [[0, 1], [1, 0]]
        )
        ids.append(base.id)

    embed = Mock(return_value=[[1, 0]])
    monkeypatch.setattr(retrieve_module, "embed_knowledge_texts", embed)
    context = asyncio.run(
        retrieve_module.retrieve_context(
            services,
            user_id=owner,
            is_admin=False,
            query=" ERR-9527 ",
            knowledge_base_ids=[*ids, vector_base.id],
            k=10,
        )
    )
    embed.assert_called_once_with(services, ["ERR-9527"])
    assert "Apollo overview" in context
    assert "keyword ERR-9527" in context and "keyword synonym" not in context
    assert "hybrid ERR-9527" in context and "hybrid synonym" in context


@pytest.mark.parametrize("mode", ["hybrid", "vector"])
def test_cross_base_rank_fusion_only_for_different_modes(tmp_path, monkeypatch, mode) -> None:
    services, owner, vector_base = _graph_services(tmp_path, monkeypatch)
    repo = services.knowledge_repo
    doc = repo.list_documents(vector_base.id)[0]
    KnowledgeIndex(vector_base.id).replace_doc_chunks(
        doc.id, ["strong vector", "weak vector"], [[1, 0], [0.2, 0.98]]
    )
    other = repo.create_base(
        owner_user_id=owner,
        name="Other",
        config_json=dump_kb_config({"query": {"retrieval_mode": mode}}),
    )
    other_doc = repo.create_document(
        kb_id=other.id,
        filename="other.md",
        content_type="text/markdown",
        byte_size=1,
        status="ready",
    )
    KnowledgeIndex(other.id).replace_doc_chunks(other_doc.id, ["exact ERR-9527"], [[0.1, 0.99]])

    context = asyncio.run(
        retrieve_module.retrieve_context(
            services,
            user_id=owner,
            is_admin=False,
            query="ERR-9527",
            knowledge_base_ids=[vector_base.id, other.id],
            k=2,
        )
    )

    assert "strong vector" in context
    if mode == "hybrid":
        # Rank 1 from both lists beats the vector list's second result (cosine ~0.2).
        assert "exact ERR-9527" in context and "weak vector" not in context
    else:
        assert "weak vector" in context and "exact ERR-9527" not in context


def test_parallel_bases_merge_in_selection_order_and_reuse_graph_index(
    tmp_path, monkeypatch
) -> None:
    services, owner, first = _graph_services(tmp_path, monkeypatch)
    repo = services.knowledge_repo
    doc = repo.list_documents(first.id)[0]
    second = repo.create_base(
        owner_user_id=owner,
        name="Other",
        config_json=dump_kb_config({"query": {"retrieval_mode": "keyword"}}),
    )
    other = repo.create_document(
        kb_id=second.id,
        filename="other.md",
        content_type="text/markdown",
        byte_size=1,
        status="ready",
    )
    KnowledgeIndex(second.id).replace_doc_chunks(other.id, ["Apollo keyword"], [[0, 1]])
    list_documents = repo.list_documents
    barrier = threading.Barrier(2, timeout=5)
    second_expanded = threading.Event()

    def list_concurrently(kb_id):
        barrier.wait()
        return list_documents(kb_id)

    def expand(_services, kb_id, _query):
        if kb_id == first.id:
            assert second_expanded.wait(5)
            return retrieve_module.GraphExpansion(facts=("first",), chunks=((doc.id, 4),))
        second_expanded.set()
        return retrieve_module.GraphExpansion(facts=("second",))

    opened = Mock(wraps=retrieve_module.open_knowledge_index)
    monkeypatch.setattr(repo, "list_documents", list_concurrently)
    monkeypatch.setattr(retrieve_module, "graph_enabled", lambda _: True)
    monkeypatch.setattr(retrieve_module, "_expand", expand)
    monkeypatch.setattr(retrieve_module, "open_knowledge_index", opened)
    diag = retrieve_module.retrieve_diagnostics_sync(
        services,
        user_id=owner,
        is_admin=False,
        query="Apollo",
        knowledge_base_ids=[first.id, second.id, first.id],
        k=4,
    )
    assert [h.text for h in diag.hits if h.status == "kept"] == [
        "Apollo overview",
        "Apollo keyword",
        "Apollo timeline",
        "Budget rules",
    ]
    assert diag.facts == ["first", "second"]
    assert opened.call_count == 2


def test_rrf_fuses_groups_once_per_arm_and_keeps_bases_distinct() -> None:
    base = SimpleNamespace(id="a")
    other = SimpleNamespace(id="b")
    doc = SimpleNamespace(id="doc")
    first = Hit("doc:0", "doc", 0, "intro answer", 0.95, {"semantic_group": 0}, "intro")
    sibling = Hit("doc:1", "doc", 1, "intro answer", 1.15, {"semantic_group": 0}, "answer")
    second = Hit("doc:2", "doc", 2, "other", 0.99, {})

    fused = retrieve_module._fuse_rrf(
        [(base, second, doc), (base, first, doc)],
        [(base, sibling, doc), (other, sibling, doc), (base, first, doc)],
    )

    assert [(kb.id, hit.chunk_id) for kb, hit, _ in fused] == [
        ("a", "doc:0"),
        ("a", "doc:2"),
        ("b", "doc:1"),
    ]
    assert [hit.score for _, hit, _ in fused] == pytest.approx([1 / 62 + 1 / 61, 1 / 61, 1 / 62])
    assert fused[0][1].matched_text == "intro"
    assert first.score == 0.95


def test_retrieve_context_uses_saved_defaults(tmp_path, monkeypatch) -> None:
    services, owner, base = _graph_services(tmp_path, monkeypatch)
    repository = services.knowledge_repo
    document = repository.list_documents(base.id)[0]
    text = "Apollo " * 100
    KnowledgeIndex(base.id).replace_doc_chunks(
        document.id, [text, "Apollo timeline"], [[1.0, 0.0], [0.9, 0.1]]
    )
    services.settings_repo.set_many(
        {"knowledge_retrieval_k": "1", "knowledge_context_char_budget": "500"}
    )

    assert text.strip() not in _retrieve(services, owner, base)
    assert "Apollo timeline" not in _retrieve(services, owner, base, char_budget=1000)
    assert "Apollo timeline" in _retrieve(services, owner, base, k=2, char_budget=1000)


def test_retrieve_context_adds_graph_passage_and_relations(tmp_path, monkeypatch) -> None:
    services, owner, base = _graph_services(tmp_path, monkeypatch)
    services.settings_repo.set("knowledge_graph_enabled", "true")

    context = _retrieve(services, owner, base, k=4)

    # The linked passage takes the last of four slots; the weakest vector hit gives way.
    assert "Budget rules" in context
    assert "Apollo team" not in context
    assert context.index("Apollo overview") < context.index("Budget rules")
    assert "- Apollo -> is funded by -> Finance Board: The board signs off." in context
    assert context.index("Budget rules") < context.index("- Apollo -> is funded by")
    assert context.rstrip().endswith("-->")


def test_retrieve_context_ignores_the_graph_when_the_feature_is_off(tmp_path, monkeypatch) -> None:
    services, owner, base = _graph_services(tmp_path, monkeypatch)

    context = _retrieve(services, owner, base, k=4)

    assert "Apollo team" in context
    assert "Budget rules" not in context
    assert "is funded by" not in context


def test_retrieve_context_small_k_keeps_vector_passages(tmp_path, monkeypatch) -> None:
    services, owner, base = _graph_services(tmp_path, monkeypatch)
    services.settings_repo.set("knowledge_graph_enabled", "true")

    context = _retrieve(services, owner, base, k=2)

    assert "Apollo overview" in context and "Apollo timeline" in context
    assert "Budget rules" not in context
    assert "is funded by" in context


def test_retrieve_context_survives_a_broken_graph(tmp_path, monkeypatch) -> None:
    services, owner, base = _graph_services(tmp_path, monkeypatch)
    services.settings_repo.set("knowledge_graph_enabled", "true")

    def boom(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("graph storage is unavailable")

    monkeypatch.setattr(retrieve_module, "expand_query", boom)

    context = _retrieve(services, owner, base, k=4)

    assert "Apollo team" in context
    assert "is funded by" not in context


def test_retrieve_context_ignores_higher_scoring_chunks_of_non_ready_documents(
    tmp_path, monkeypatch
) -> None:
    services, owner, base = _graph_services(tmp_path, monkeypatch)
    ready = services.knowledge_repo.list_documents(base.id)[0]
    index = KnowledgeIndex(base.id)
    index.replace_doc_chunks(ready.id, ["ready fact"], [[0.6, 0.4]])
    for status in ("pending", "processing", "failed"):
        stale = services.knowledge_repo.create_document(
            kb_id=base.id,
            filename=f"{status}.md",
            content_type="text/markdown",
            byte_size=1,
            status=status,
        )
        index.replace_doc_chunks(stale.id, [f"{status} chunk"], [[1.0, 0.0]])
    # Residual chunks whose control-plane row is already gone.
    index.replace_doc_chunks("deleted-doc", ["deleted chunk"], [[1.0, 0.0]])

    context = _retrieve(services, owner, base, k=1)

    assert "ready fact" in context
    assert "chunk" not in context


def test_group_neighbors_do_not_crowd_out_the_matched_unit(tmp_path, monkeypatch) -> None:
    services, owner, base = _graph_services(tmp_path, monkeypatch)
    doc = services.knowledge_repo.list_documents(base.id)[0]
    index = KnowledgeIndex(base.id)
    index.replace_doc_chunks(
        doc.id,
        ["intro " * 120, "target-evidence", "another fact"],
        [[0.0, 1.0], [1.0, 0.0], [0.9, 0.1]],
        metadata=[
            {"semantic_group": 0},
            {"semantic_group": 0, "gap": "\n\n"},
            {"semantic_group": 2},
        ],
    )
    short = _retrieve(services, owner, base, k=2, char_budget=200)
    assert "target-evidence" in short and "another fact" in short and "intro" not in short
    long = _retrieve(services, owner, base, k=2, char_budget=1600)
    assert "intro" in long and long.count("target-evidence") == 1 and "another fact" in long
    top = [(base, index.search([1.0, 0.0], k=1)[0], doc)]
    assert retrieve_module._with_graph_passages(services, top, [(base, doc, 0)], k=4) == top
    expanded = retrieve_module._with_graph_passages(services, [], [(base, doc, 1)], k=4)
    assert expanded[0][1].text == top[0][1].text


def test_retrieve_context_applies_kb_thresholds_and_toggles(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    services = SimpleNamespace(
        knowledge_repo=KnowledgeRepo(pool),
        settings_repo=SettingsRepo(pool),
        user_repo=UserRepo(pool),
    )
    user_id = services.user_repo.create(username="u", password_hash="h", role="user")
    kb = services.knowledge_repo.create_base(
        owner_user_id=user_id,
        name="Strict",
        config_json=dump_kb_config(
            {
                "query": {
                    "score_threshold": 0.8,
                    "rerank_enabled": True,
                    "rerank_score_threshold": 0.6,
                    "graph_enabled": False,
                }
            }
        ),
    )
    doc = services.knowledge_repo.create_document(
        kb_id=kb.id,
        filename="guide.md",
        content_type="text/markdown",
        byte_size=10,
        status="ready",
    )
    # Chunk 0: cosine 1.0 -> passes score_threshold(0.8), rerank 0.9 -> kept
    # Chunk 1: cosine 0.9 -> passes score_threshold(0.8), rerank 0.2 -> dropped by rerank threshold
    # Chunk 2: cosine 0.0 -> dropped by score_threshold(0.8) before rerank
    KnowledgeIndex(kb.id).replace_doc_chunks(
        doc.id,
        ["high match passage", "mid vector low rerank", "orthogonal noise"],
        [[1.0, 0.0], [0.9, 0.43589], [0.0, 1.0]],
    )
    services.settings_repo.set("knowledge_embedding_model", "test-model")
    monkeypatch.setattr(retrieve_module, "assert_knowledge_usable", lambda *_a: None)
    monkeypatch.setattr(retrieve_module, "embed_knowledge_texts", lambda _s, _t: [[1.0, 0.0]])
    monkeypatch.setattr(retrieve_module, "get_rerank_capability", lambda *_a: {"usable": True})
    rerank_inputs: list[list[str]] = []

    def _fake_rerank(_services, _query, texts):
        rerank_inputs.append(list(texts))
        return [0.9 if "high match" in t else 0.2 for t in texts]

    monkeypatch.setattr(retrieve_module, "rerank_scores", _fake_rerank)
    graph_called = False
    monkeypatch.setattr(retrieve_module, "graph_enabled", lambda _s: True)
    monkeypatch.setattr(
        retrieve_module,
        "_expand",
        lambda *_a: (_ for _ in ()).throw(AssertionError("graph should be disabled for KB")),
    )

    context = asyncio.run(
        retrieve_module.retrieve_context(
            services,
            user_id=user_id,
            is_admin=False,
            query="high match",
            knowledge_base_ids=[kb.id],
        )
    )

    assert not graph_called
    assert rerank_inputs == [["high match passage", "mid vector low rerank"]]
    assert "high match passage" in context
    assert "mid vector low rerank" not in context
    assert "orthogonal noise" not in context


def _settings_snapshot(pool: SqlitePool) -> list[tuple[str, str]]:
    with pool.connect() as conn:
        rows = conn.execute("SELECT key, value FROM settings ORDER BY key").fetchall()
    return [(str(row["key"]), str(row["value"])) for row in rows]


def test_retrieve_diagnostics_propagates_retrieval_errors(monkeypatch) -> None:
    def boom(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("knowledge feature is disabled")

    monkeypatch.setattr(retrieve_module, "assert_knowledge_usable", boom)
    services = SimpleNamespace(settings_repo=SimpleNamespace(get=lambda _key: None))
    kwargs = {
        "user_id": 1,
        "is_admin": False,
        "query": "hello",
        "knowledge_base_ids": ["kb-1"],
    }

    assert asyncio.run(retrieve_module.retrieve_context(services, **kwargs)) == ""
    with pytest.raises(RuntimeError, match="disabled"):
        asyncio.run(retrieve_module.retrieve_diagnostics(services, **kwargs))


def test_retrieve_diagnostics_matches_context_and_reports_graph(tmp_path, monkeypatch) -> None:
    services, owner, base = _graph_services(tmp_path, monkeypatch)
    services.settings_repo.set("knowledge_graph_enabled", "true")

    def diagnose(**kwargs):  # type: ignore[no-untyped-def]
        return asyncio.run(
            retrieve_module.retrieve_diagnostics(
                services,
                user_id=owner,
                is_admin=False,
                query="Who funds Apollo?",
                knowledge_base_ids=[base.id],
                **kwargs,
            )
        )

    context = _retrieve(services, owner, base, k=4)
    diag = diagnose(k=4, include_filtered=True)

    assert diag.formatted_context == context
    kept = [hit for hit in diag.hits if hit.status == "kept"]
    cursor = 0
    for hit in kept:
        found = diag.formatted_context.find(hit.text.strip(), cursor)
        assert found >= cursor
        cursor = found + len(hit.text.strip())
    graph_hits = [hit for hit in kept if hit.source == "graph"]
    assert len(graph_hits) == 1
    assert graph_hits[0].text == "Budget rules"
    assert graph_hits[0].vector_score is None
    assert graph_hits[0].rerank_score is None
    assert graph_hits[0].keyword_score is None
    assert graph_hits[0].to_dict()["source"] == "graph"
    assert any("is funded by" in fact for fact in diag.facts)
    displaced = [hit for hit in diag.hits if hit.text == "Apollo team"]
    assert [(hit.status, hit.source) for hit in displaced] == [("over_budget", "vector")]
    assert diag.effective_config["graph_enabled"] is True
    assert diag.effective_config["rerank_enabled"] is False
    assert diag.effective_config["rerank_candidate_k"] is None
    assert set(diag.timings_ms.to_dict()) == {
        "embed_ms",
        "search_ms",
        "graph_ms",
        "rerank_ms",
        "total_ms",
    }

    hidden = diagnose(k=4, include_filtered=False)
    assert [hit.chunk_id for hit in hidden.hits] == [hit.chunk_id for hit in kept]
    assert hidden.formatted_context == context

    broad = diagnose(k=8, include_filtered=True)
    assert any(hit.status == "deduplicated" and hit.source == "graph" for hit in broad.hits)
    assert any(
        hit.text == "Budget rules" and hit.status == "kept" and hit.source == "vector"
        for hit in broad.hits
    )


def test_retrieve_diagnostics_reports_filter_reasons(tmp_path, monkeypatch) -> None:
    from octop.infra.knowledge.params import dump_kb_config

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    services = SimpleNamespace(
        knowledge_repo=KnowledgeRepo(pool),
        settings_repo=SettingsRepo(pool),
        user_repo=UserRepo(pool),
    )
    user_id = services.user_repo.create(username="u", password_hash="h", role="user")
    kb = services.knowledge_repo.create_base(
        owner_user_id=user_id,
        name="Strict",
        config_json=dump_kb_config(
            {
                "query": {
                    "score_threshold": 0.8,
                    "rerank_enabled": True,
                    "rerank_score_threshold": 0.6,
                    "graph_enabled": False,
                }
            }
        ),
    )
    doc = services.knowledge_repo.create_document(
        kb_id=kb.id,
        filename="guide.md",
        content_type="text/markdown",
        byte_size=10,
        status="ready",
    )
    KnowledgeIndex(kb.id).replace_doc_chunks(
        doc.id,
        [
            "high match passage",
            "budget loser " * 20,
            "mid vector low rerank",
            "orthogonal noise",
        ],
        [[1.0, 0.0], [0.95, 0.3122498999], [0.9, 0.43589], [0.0, 1.0]],
    )
    monkeypatch.setattr(retrieve_module, "assert_knowledge_usable", lambda *_a: None)
    monkeypatch.setattr(retrieve_module, "embed_knowledge_texts", lambda _s, _t: [[1.0, 0.0]])
    monkeypatch.setattr(retrieve_module, "get_rerank_capability", lambda *_a: {"usable": True})

    def _fake_rerank(_services, _query, texts):  # type: ignore[no-untyped-def]
        scores = []
        for text in texts:
            if "high match" in text:
                scores.append(0.9)
            elif "budget loser" in text:
                scores.append(0.8)
            else:
                scores.append(0.2)
        return scores

    monkeypatch.setattr(retrieve_module, "rerank_scores", _fake_rerank)

    def diagnose(*, include_filtered: bool):  # type: ignore[no-untyped-def]
        return asyncio.run(
            retrieve_module.retrieve_diagnostics(
                services,
                user_id=user_id,
                is_admin=False,
                query="high match",
                knowledge_base_ids=[kb.id],
                char_budget=120,
                include_filtered=include_filtered,
            )
        )

    diag = diagnose(include_filtered=True)
    context = asyncio.run(
        retrieve_module.retrieve_context(
            services,
            user_id=user_id,
            is_admin=False,
            query="high match",
            knowledge_base_ids=[kb.id],
            char_budget=120,
        )
    )

    assert diag.formatted_context == context
    assert [(hit.text.split()[0], hit.status) for hit in diag.hits] == [
        ("high", "kept"),
        ("budget", "over_budget"),
        ("mid", "filtered_rerank"),
        ("orthogonal", "filtered_score"),
    ]
    by_status = {hit.status: hit for hit in diag.hits}
    assert by_status["filtered_score"].vector_score == 0.0
    assert by_status["filtered_score"].rerank_score is None
    assert by_status["filtered_rerank"].rerank_score == 0.2
    assert by_status["filtered_rerank"].vector_score is not None
    assert by_status["kept"].keyword_score is None
    assert "high match passage" in diag.formatted_context
    assert "budget loser" not in diag.formatted_context
    assert "mid vector low rerank" not in diag.formatted_context

    hidden = diagnose(include_filtered=False)
    assert [hit.status for hit in hidden.hits] == ["kept"]
    assert hidden.formatted_context == context


def test_config_override_does_not_persist(tmp_path, monkeypatch) -> None:
    from octop.infra.knowledge.params import dump_kb_config, resolve_kb_config

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    services = SimpleNamespace(
        knowledge_repo=KnowledgeRepo(pool),
        settings_repo=SettingsRepo(pool),
        user_repo=UserRepo(pool),
    )
    user_id = services.user_repo.create(username="u", password_hash="h", role="user")
    stored = dump_kb_config(
        {"query": {"score_threshold": 0.1, "retrieval_k": 4, "graph_enabled": False}}
    )
    kb = services.knowledge_repo.create_base(
        owner_user_id=user_id, name="Local", config_json=stored
    )
    doc = services.knowledge_repo.create_document(
        kb_id=kb.id,
        filename="notes.md",
        content_type="text/markdown",
        byte_size=10,
        status="ready",
    )
    KnowledgeIndex(kb.id).replace_doc_chunks(
        doc.id,
        ["visible passage", "borderline passage"],
        [[1.0, 0.0], [0.5, 0.86602540378]],
    )
    monkeypatch.setattr(retrieve_module, "assert_knowledge_usable", lambda *_a: None)
    monkeypatch.setattr(retrieve_module, "embed_knowledge_texts", lambda _s, _t: [[1.0, 0.0]])
    before = services.knowledge_repo.get_base(kb.id)
    settings_before = _settings_snapshot(pool)
    override = {"score_threshold": 0.95}

    diag = asyncio.run(
        retrieve_module.retrieve_diagnostics(
            services,
            user_id=user_id,
            is_admin=False,
            query="visible",
            knowledge_base_ids=[kb.id],
            config_override=override,
        )
    )

    assert services.knowledge_repo.get_base(kb.id) == before
    assert _settings_snapshot(pool) == settings_before
    expected = resolve_kb_config(
        services.settings_repo.get, stored, overrides={"query": override}
    ).to_dict()["query"]
    expected["rerank_enabled"] = False
    expected["graph_enabled"] = False
    expected["rerank_candidate_k"] = None
    assert diag.effective_config == expected
    assert {hit.text: hit.status for hit in diag.hits} == {
        "visible passage": "kept",
        "borderline passage": "filtered_score",
    }
    plain = asyncio.run(
        retrieve_module.retrieve_diagnostics(
            services,
            user_id=user_id,
            is_admin=False,
            query="visible",
            knowledge_base_ids=[kb.id],
            include_filtered=False,
        )
    )
    assert "borderline passage" in plain.formatted_context
    assert "borderline passage" not in diag.formatted_context


def test_effective_config_reports_runtime_rerank(tmp_path, monkeypatch) -> None:
    from octop.infra.knowledge.params import dump_kb_config

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    services = SimpleNamespace(
        knowledge_repo=KnowledgeRepo(pool),
        settings_repo=SettingsRepo(pool),
        user_repo=UserRepo(pool),
    )
    user_id = services.user_repo.create(username="u", password_hash="h", role="user")
    kb = services.knowledge_repo.create_base(
        owner_user_id=user_id,
        name="Ranked",
        config_json=dump_kb_config({"query": {"retrieval_k": 4, "graph_enabled": False}}),
    )
    doc = services.knowledge_repo.create_document(
        kb_id=kb.id,
        filename="notes.md",
        content_type="text/markdown",
        byte_size=8,
        status="ready",
    )
    KnowledgeIndex(kb.id).replace_doc_chunks(doc.id, ["ranked passage"], [[1.0, 0.0]])
    monkeypatch.setattr(retrieve_module, "assert_knowledge_usable", lambda *_a: None)
    monkeypatch.setattr(retrieve_module, "embed_knowledge_texts", lambda _s, _t: [[1.0, 0.0]])

    def diagnose(**kwargs):  # type: ignore[no-untyped-def]
        return asyncio.run(
            retrieve_module.retrieve_diagnostics(
                services,
                user_id=user_id,
                is_admin=False,
                query="ranked passage",
                knowledge_base_ids=[kb.id],
                **kwargs,
            )
        )

    monkeypatch.setattr(retrieve_module, "get_rerank_capability", lambda *_a: {"usable": False})
    blocked = diagnose(config_override={"rerank_enabled": True, "rerank_candidate_k": 10})
    assert blocked.effective_config["rerank_enabled"] is False
    assert blocked.effective_config["rerank_candidate_k"] is None
    assert blocked.effective_config["graph_enabled"] is False

    seen: list[list[str]] = []

    def scores(_services, _query, texts):  # type: ignore[no-untyped-def]
        seen.append(list(texts))
        return [0.9 for _text in texts]

    monkeypatch.setattr(retrieve_module, "get_rerank_capability", lambda *_a: {"usable": True})
    monkeypatch.setattr(retrieve_module, "rerank_scores", scores)
    running = diagnose(config_override={"rerank_enabled": True, "rerank_candidate_k": 10})
    assert running.effective_config["rerank_enabled"] is True
    assert running.effective_config["rerank_candidate_k"] == 10
    assert seen == [["ranked passage"]]


def test_diagnostics_report_keyword_and_hybrid_sources(tmp_path, monkeypatch) -> None:
    from octop.infra.knowledge.params import dump_kb_config

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    services = SimpleNamespace(
        knowledge_repo=KnowledgeRepo(pool),
        settings_repo=SettingsRepo(pool),
        user_repo=UserRepo(pool),
    )
    user_id = services.user_repo.create(username="u", password_hash="h", role="user")
    kb = services.knowledge_repo.create_base(
        owner_user_id=user_id,
        name="HybridDiag",
        config_json=dump_kb_config(
            {"query": {"retrieval_mode": "hybrid", "score_threshold": 0.5, "graph_enabled": False}}
        ),
    )
    doc = services.knowledge_repo.create_document(
        kb_id=kb.id,
        filename="errors.md",
        content_type="text/markdown",
        byte_size=30,
        status="ready",
    )
    KnowledgeIndex(kb.id).replace_doc_chunks(
        doc.id,
        ["ERR-9527 both vector and keyword", "ERR-9527 keyword only", "semantic vector only"],
        [[1.0, 0.0], [0.0, 1.0], [0.9, 0.43589]],
    )
    monkeypatch.setattr(retrieve_module, "assert_knowledge_usable", lambda *_a: None)
    monkeypatch.setattr(retrieve_module, "get_rerank_capability", lambda *_a: {"usable": False})
    monkeypatch.setattr(retrieve_module, "embed_knowledge_texts", lambda _s, _t: [[1.0, 0.0]])

    hybrid = retrieve_module.retrieve_diagnostics_sync(
        services,
        user_id=user_id,
        is_admin=False,
        query="ERR-9527",
        knowledge_base_ids=[kb.id],
    )
    by_text = {hit.text: hit for hit in hybrid.hits if hit.status == "kept"}
    assert by_text["ERR-9527 both vector and keyword"].source == "hybrid"
    assert by_text["ERR-9527 both vector and keyword"].vector_score is not None
    assert by_text["ERR-9527 both vector and keyword"].keyword_score is not None
    assert by_text["ERR-9527 keyword only"].source == "keyword"
    assert by_text["ERR-9527 keyword only"].vector_score is None
    assert by_text["ERR-9527 keyword only"].keyword_score is not None
    assert by_text["semantic vector only"].source == "vector"
    assert by_text["semantic vector only"].vector_score is not None
    assert by_text["semantic vector only"].keyword_score is None

    monkeypatch.setattr(
        retrieve_module,
        "embed_knowledge_texts",
        lambda *_a: (_ for _ in ()).throw(AssertionError("keyword mode must skip embedding")),
    )
    keyword_only = retrieve_module.retrieve_diagnostics_sync(
        services,
        user_id=user_id,
        is_admin=False,
        query="ERR-9527",
        knowledge_base_ids=[kb.id],
        config_override={"retrieval_mode": "keyword"},
    )
    assert keyword_only.effective_config["retrieval_mode"] == "keyword"
    assert keyword_only.timings_ms.embed_ms == 0
    assert all(hit.source == "keyword" for hit in keyword_only.hits)
    assert all(hit.keyword_score is not None for hit in keyword_only.hits)
