"""Web-page documents: storing, naming and fetching again."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.knowledge import KnowledgeRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.knowledge import service as service_module
from octop.infra.knowledge.service import KnowledgeService
from octop.infra.knowledge.web import WebPage
from octop.infra.utils.paths import PathLayout


@pytest.fixture
def service(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> KnowledgeService:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    services = SimpleNamespace(
        knowledge_repo=KnowledgeRepo(pool),
        settings_repo=SettingsRepo(pool),
        user_repo=UserRepo(pool),
        paths=PathLayout.from_env(),
    )
    monkeypatch.setattr(service_module, "assert_knowledge_usable", lambda *_args: None)
    return KnowledgeService(services)


def _page(body: str = "<title>Guide</title><p>v1</p>") -> WebPage:
    return WebPage(
        url="https://example.com/guide",
        title="Guide",
        filename="Guide.html",
        content_type="text/html",
        content=body.encode("utf-8"),
    )


def _owner_and_base(service: KnowledgeService) -> tuple[int, str]:
    owner = service._services.user_repo.create(username="owner", password_hash="h", role="user")
    return owner, service.create_base(owner_user_id=owner, name="Docs").id


def test_web_document_keeps_its_source_and_gets_a_free_name(service: KnowledgeService) -> None:
    owner, kb_id = _owner_and_base(service)

    first = service.create_web_document(kb_id, actor_user_id=owner, page=_page())
    second = service.create_web_document(kb_id, actor_user_id=owner, page=_page(), folder="web")
    third = service.create_web_document(kb_id, actor_user_id=owner, page=_page())

    assert first.source_url == "https://example.com/guide"
    assert first.path == "Guide.html"
    assert second.path == "web/Guide.html"
    assert third.path == "Guide (2).html"


def test_replace_web_document_overwrites_the_snapshot(service: KnowledgeService) -> None:
    owner, kb_id = _owner_and_base(service)
    document = service.create_web_document(kb_id, actor_user_id=owner, page=_page())
    service._repo.update_document(document.id, status="ready", chunk_count=3)

    fresh = _page("<title>Guide</title><p>version two</p>")
    refreshed = service.replace_web_document(kb_id, document.id, actor_user_id=owner, page=fresh)

    assert refreshed.status == "pending"
    assert refreshed.chunk_count == 0
    assert refreshed.byte_size == len(fresh.content)
    path, _name, _type = service.resolve_document_file(kb_id, document.id, actor_user_id=owner)
    assert path.read_bytes() == fresh.content


def test_only_web_documents_can_be_fetched_again(service: KnowledgeService) -> None:
    owner, kb_id = _owner_and_base(service)
    uploaded = service.upload_document(
        kb_id,
        actor_user_id=owner,
        filename="notes.md",
        content_type="text/markdown",
        content=b"# notes",
    )

    with pytest.raises(ValueError, match="invalid knowledge web url"):
        service.web_document(kb_id, uploaded.id, actor_user_id=owner)


def test_shared_reader_cannot_add_web_pages(service: KnowledgeService) -> None:
    _owner, kb_id = _owner_and_base(service)
    reader = service._services.user_repo.create(username="reader", password_hash="h", role="user")

    with pytest.raises(PermissionError):
        service.create_web_document(kb_id, actor_user_id=reader, page=_page())
