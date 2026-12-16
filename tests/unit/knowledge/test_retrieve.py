"""Unit tests for knowledge retrieval during a chat turn."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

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


def _retrieve(services, owner, base, **kwargs):  # type: ignore[no-untyped-def]
    return asyncio.run(
        retrieve_module.retrieve_context(
            services,
            user_id=owner,
            is_admin=False,
            query="Who funds Apollo?",
            knowledge_base_ids=[base.id],
            **kwargs,
        )
    )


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
