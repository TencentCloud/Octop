"""Web-page documents: storing, naming and fetching again."""

from __future__ import annotations

import asyncio
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.knowledge import KnowledgeRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.knowledge import jobs
from octop.infra.knowledge import service as service_module
from octop.infra.knowledge.index import KnowledgeIndex
from octop.infra.knowledge.service import KnowledgeService
from octop.infra.knowledge.web import WebPage, WebSourceConflict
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
    monkeypatch.setattr(jobs, "assert_knowledge_usable", lambda *_args: None)
    monkeypatch.setattr(
        jobs, "embed_knowledge_texts", lambda _services, texts: [[1.0, 0.0] for _ in texts]
    )
    return KnowledgeService(services)


def _page(body: str = "# Guide\n\nv1") -> WebPage:
    return WebPage(
        url="https://example.com/guide",
        filename="Guide.md",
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
    assert first.path == "Guide.md"
    assert second.path == "web/Guide.md"
    assert third.path == "Guide (2).md"


@pytest.mark.asyncio
async def test_refresh_publishes_to_same_document_and_rejects_stale_fetch(
    service: KnowledgeService, monkeypatch: pytest.MonkeyPatch
) -> None:
    owner, kb_id = _owner_and_base(service)
    doc = service.create_web_document(kb_id, actor_user_id=owner, page=_page())
    jobs.process_document(service._services, kb_id, doc.id)
    previous = service.web_document(kb_id, doc.id, actor_user_id=owner)
    graphs: list[str] = []
    monkeypatch.setattr(
        jobs, "mark_document_reindexed", lambda _s, _kb, doc_id: graphs.append(doc_id)
    )
    fresh = _page("# Guide\\n\\nversion two")
    current, changed = await service.refresh_web_document(previous, actor_user_id=owner, page=fresh)
    assert changed and current.id == previous.id and current.status == "ready"
    assert current.generation == previous.generation + 1
    assert current.content_hash != previous.content_hash
    assert current.byte_size == len(fresh.content)
    assert service._blobs().read_parsed_text(kb_id, doc.id) is None
    assert (
        service.preview_document(kb_id, doc.id, actor_user_id=owner)["text"]
        == fresh.content.decode()
    )
    assert graphs == [doc.id]
    with pytest.raises(WebSourceConflict):
        await service.refresh_web_document(previous, actor_user_id=owner, page=_page("stale"))
    with service._repo.publish_web_document(
        previous, content_hash="stale", byte_size=0, chunk_count=0, embedding_dim=2
    ) as claimed:
        assert not claimed
    assert (
        service.read_text_document(kb_id, doc.id, actor_user_id=owner)["text"]
        == fresh.content.decode()
    )
    assert "version two" in KnowledgeIndex(kb_id).search([1.0, 0.0], 1)[0].text
    with pytest.raises(PermissionError):
        service.update_text_document(kb_id, doc.id, actor_user_id=owner, content="edit")


@pytest.mark.asyncio
async def test_web_refresh_waits_for_indexing_of_the_same_document(
    service: KnowledgeService, monkeypatch: pytest.MonkeyPatch
) -> None:
    owner, kb_id = _owner_and_base(service)
    doc = service.create_web_document(kb_id, actor_user_id=owner, page=_page())
    jobs.process_document(service._services, kb_id, doc.id)
    ready = service.web_document(kb_id, doc.id, actor_user_id=owner)
    monkeypatch.setattr(jobs, "INDEX_CONCURRENCY", 2)
    jobs.reset_index_semaphore_for_tests()
    entered = threading.Event()
    release = threading.Event()

    def hold(*_: object) -> None:
        entered.set()
        assert release.wait(10)

    monkeypatch.setattr(jobs, "process_document", hold)
    first = jobs.enqueue_index_document(service._services, kb_id, doc.id)
    try:
        assert await asyncio.to_thread(entered.wait, 3)
        refresh = asyncio.create_task(
            service.refresh_web_document(ready, actor_user_id=owner, page=_page("new"))
        )
        await asyncio.sleep(0)  # Let refresh reach the document lock.
        assert not jobs.index_slot().locked()  # The spare slot stays available.
    finally:
        release.set()
        await first
    _, changed = await asyncio.wait_for(refresh, 3)
    assert changed


@pytest.mark.asyncio
async def test_skip_only_unchanged_indexed_snapshots(
    service: KnowledgeService, monkeypatch: pytest.MonkeyPatch
) -> None:
    owner, kb_id = _owner_and_base(service)
    doc = service.create_web_document(kb_id, actor_user_id=owner, page=_page())
    jobs.process_document(service._services, kb_id, doc.id)
    ready = service.web_document(kb_id, doc.id, actor_user_id=owner)
    with monkeypatch.context() as m:
        m.setattr(jobs, "embed_knowledge_texts", lambda *_: pytest.fail("unexpected embedding"))
        m.setattr(
            jobs, "mark_document_reindexed", lambda *_: pytest.fail("unexpected graph refresh")
        )
        assert await service.refresh_web_document(ready, actor_user_id=owner, page=_page()) == (
            ready,
            False,
        )
    service._services.settings_repo.set("knowledge_chunk_size", "600")
    rebuilt, changed = await service.refresh_web_document(ready, actor_user_id=owner, page=_page())
    assert changed and rebuilt.content_hash != ready.content_hash
    KnowledgeIndex(kb_id).delete_doc(doc.id)
    _, changed = await service.refresh_web_document(rebuilt, actor_user_id=owner, page=_page())
    assert changed and KnowledgeIndex(kb_id).list_doc_chunks(doc.id)


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", ["embedding", "index"])
async def test_failed_refresh_preserves_ready_file_and_search(
    service: KnowledgeService, monkeypatch: pytest.MonkeyPatch, failure: str
) -> None:
    owner, kb_id = _owner_and_base(service)
    doc = service.create_web_document(kb_id, actor_user_id=owner, page=_page())
    jobs.process_document(service._services, kb_id, doc.id)
    ready = service.web_document(kb_id, doc.id, actor_user_id=owner)

    def fail(*args: object, **kwargs: object) -> None:
        raise RuntimeError("broken")

    if failure == "embedding":
        monkeypatch.setattr(jobs, "embed_knowledge_texts", fail)
    else:
        monkeypatch.setattr(KnowledgeIndex, "replace_doc_chunks", fail)
    with pytest.raises(RuntimeError, match="broken"):
        await service.refresh_web_document(ready, actor_user_id=owner, page=_page("new"))
    assert service.web_document(kb_id, doc.id, actor_user_id=owner) == ready
    assert (
        service.read_text_document(kb_id, doc.id, actor_user_id=owner)["text"]
        == _page().content.decode()
    )
    assert "v1" in KnowledgeIndex(kb_id).search([1.0, 0.0], 1)[0].text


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
