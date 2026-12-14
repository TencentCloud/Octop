"""Retrieval test and question answering over one knowledge base."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.knowledge import KnowledgeRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.errors import OctopError
from octop.infra.knowledge import qa
from octop.infra.knowledge import retrieve as retrieve_module
from octop.infra.knowledge.index import KnowledgeIndex


@pytest.fixture
def fixture(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Any, Any]:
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
    near = services.knowledge_repo.create_document(
        kb_id=base.id, filename="near.md", content_type="text/markdown", byte_size=1, status="ready"
    )
    far = services.knowledge_repo.create_document(
        kb_id=base.id,
        filename="far.html",
        content_type="text/html",
        byte_size=1,
        status="ready",
        source_url="https://example.com/far",
    )
    KnowledgeIndex(base.id).replace_doc_chunks(near.id, ["Octop runs cron jobs."], [[1.0, 0.0]])
    KnowledgeIndex(base.id).replace_doc_chunks(far.id, ["Unrelated."], [[0.0, 1.0]])
    monkeypatch.setattr(retrieve_module, "assert_knowledge_usable", lambda *_args: None)
    monkeypatch.setattr(
        retrieve_module, "embed_knowledge_texts", lambda _services, _texts: [[1.0, 0.1]]
    )
    return services, base


def test_search_returns_scored_passages_best_first(fixture: tuple[Any, Any]) -> None:
    services, base = fixture

    result = asyncio.run(
        qa.search_knowledge_base(
            services, base, user_id=base.owner_user_id, is_admin=False, query="cron", k=2
        )
    )

    passages = result["passages"]
    assert [p["filename"] for p in passages] == ["near.md", "far.html"]
    assert [p["index"] for p in passages] == [1, 2]
    assert passages[0]["score"] > passages[1]["score"]
    assert passages[1]["source_url"] == "https://example.com/far"
    assert result["reranked"] is False


class _Access:
    model_ref = "provider/chat"

    def __init__(self, reply: str = "Octop runs cron jobs [1].") -> None:
        self.reply = reply
        self.prompts: list[tuple[str, str | None]] = []

    async def ainvoke_text(self, prompt: str, *, system: str | None = None, **_kw: Any) -> str:
        self.prompts.append((prompt, system))
        return self.reply


def test_answer_numbers_passages_and_returns_the_model(fixture: tuple[Any, Any]) -> None:
    services, base = fixture
    access = _Access("<think>hmm</think>Octop runs cron jobs [1].")
    models = SimpleNamespace(get=lambda _ref: access)

    result = asyncio.run(
        qa.answer_from_knowledge_base(
            services,
            base,
            models=models,
            model_ref=None,
            user_id=base.owner_user_id,
            is_admin=False,
            question="What runs on a schedule?",
            k=1,
            locale="en",
        )
    )

    assert result["answer"] == "Octop runs cron jobs [1]."
    assert result["model"] == "provider/chat"
    prompt, system = access.prompts[0]
    assert "[1] near.md\nOctop runs cron jobs." in prompt
    assert "What runs on a schedule?" in prompt
    assert system and "[1]" in system


def test_answer_without_matches_does_not_call_the_model(
    fixture: tuple[Any, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    services, base = fixture
    monkeypatch.setattr(retrieve_module, "embed_knowledge_texts", lambda *_a: [[0.0, 0.0, 1.0]])

    def no_model(_ref: object) -> None:
        raise AssertionError("the model must not be asked")

    result = asyncio.run(
        qa.answer_from_knowledge_base(
            services,
            base,
            models=SimpleNamespace(get=no_model),
            model_ref=None,
            user_id=base.owner_user_id,
            is_admin=False,
            question="anything",
            locale="zh",
        )
    )

    assert result["passages"] == []
    assert result["model"] == ""
    assert "没有" in result["answer"]


def test_answer_reports_a_failing_model(fixture: tuple[Any, Any]) -> None:
    services, base = fixture

    class Broken(_Access):
        async def ainvoke_text(self, prompt: str, **_kw: Any) -> str:
            raise RuntimeError("upstream 500")

    with pytest.raises(OctopError):
        asyncio.run(
            qa.answer_from_knowledge_base(
                services,
                base,
                models=SimpleNamespace(get=lambda _ref: Broken()),
                model_ref=None,
                user_id=base.owner_user_id,
                is_admin=False,
                question="cron?",
            )
        )


def test_rank_passages_reports_rerank_scores(
    fixture: tuple[Any, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    services, base = fixture
    monkeypatch.setattr(retrieve_module, "get_rerank_capability", lambda *_a: {"usable": True})
    monkeypatch.setattr(retrieve_module, "rerank_scores", lambda _s, _q, texts: [0.1, 0.9])

    ranked = retrieve_module.rank_passages(
        services,
        user_id=base.owner_user_id,
        is_admin=False,
        query="cron",
        knowledge_base_ids=[base.id],
        k=2,
    )

    assert ranked.reranked is True
    assert [doc.filename for _, _, doc in ranked.passages] == ["far.html", "near.md"]
    assert ranked.scores == [0.9, 0.1]
