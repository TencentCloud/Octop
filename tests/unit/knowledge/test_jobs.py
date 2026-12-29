"""Unit tests for in-process document indexing jobs."""

from __future__ import annotations

import asyncio
import threading
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

from octop.infra.db.migrate import run_migrations
from octop.infra.db.pool import SqlitePool
from octop.infra.db.repos.knowledge import KnowledgeRepo
from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.db.repos.users import UserRepo
from octop.infra.knowledge import jobs
from octop.infra.knowledge.files import write_document
from octop.infra.knowledge.index import KnowledgeIndex
from octop.infra.knowledge.service import KnowledgeService


def test_enqueue_index_document_limits_concurrency(monkeypatch: pytest.MonkeyPatch) -> None:
    jobs.reset_index_semaphore_for_tests()

    lock = threading.Lock()
    active = 0
    peak = 0
    entered = threading.Event()
    hold = threading.Event()

    def blocking(_services: object, _kb: str, _doc: str, _loop: object) -> None:
        nonlocal active, peak
        with lock:
            active += 1
            peak = max(peak, active)
        entered.set()
        assert hold.wait(timeout=2)
        with lock:
            active -= 1

    monkeypatch.setattr(jobs, "process_document", blocking)

    async def run() -> None:
        first = jobs.enqueue_index_document(object(), "kb", "d1")
        second = jobs.enqueue_index_document(object(), "kb", "d2")
        for _ in range(100):
            if entered.is_set():
                break
            await asyncio.sleep(0.01)
        await asyncio.sleep(0.05)
        assert peak == 1
        hold.set()
        await asyncio.gather(first, second)

    asyncio.run(run())
    assert peak == 1


@pytest.mark.asyncio
async def test_remote_slots_run_alongside_ocr_but_share_document_lock(monkeypatch) -> None:
    jobs.reset_index_semaphore_for_tests()
    settings = {
        "knowledge_embedding_backend": "remote",
        "knowledge_ocr_enabled": "true",
        "knowledge_ocr_backend": "onnx",
    }
    services = SimpleNamespace(
        settings_repo=settings,
        knowledge_repo=SimpleNamespace(
            get_document=lambda doc: SimpleNamespace(filename=doc),
            get_base=lambda _: SimpleNamespace(config_json=None),
        ),
    )
    remote = SimpleNamespace(settings_repo={"knowledge_embedding_backend": "remote"})
    local_started = threading.Event()
    remote_started = threading.Event()
    release = threading.Event()
    duplicate = threading.Event()
    started = set()
    lock = threading.Lock()

    def work(source, _kb, doc, _loop):
        if source is remote:
            duplicate.set()
            return
        if doc == "scan.pdf":
            local_started.set()
        else:
            with lock:
                started.add(doc)
                if len(started) == 3:
                    remote_started.set()
        assert release.wait(10)

    monkeypatch.setattr(jobs, "process_document", work)
    monkeypatch.setattr(jobs, "mark_document_reindexed", lambda *_: False)
    tasks = [jobs.enqueue_index_document(services, "kb", "scan.pdf")]
    try:
        assert await asyncio.to_thread(local_started.wait, 5)
        assert jobs.index_slot().locked()
        # A duplicate from a different backend still waits before taking a slot.
        tasks.append(jobs.enqueue_index_document(remote, "kb", "scan.pdf"))
        tasks.extend(jobs.enqueue_index_document(services, "kb", f"{i}.txt") for i in range(4))
        assert await asyncio.to_thread(remote_started.wait, 5)
        assert jobs.index_slot(remote=True).locked()
        assert len(started) == 3
        assert not duplicate.is_set()
    finally:
        release.set()
        await asyncio.wait_for(asyncio.gather(*tasks), 5)
    assert duplicate.is_set()
    assert len(started) == 4


@pytest.mark.asyncio
@pytest.mark.parametrize("cancel_first", [False, True])
async def test_same_document_waits_without_blocking_another_base(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, cancel_first: bool
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.setattr(jobs, "INDEX_CONCURRENCY", 2)
    jobs.reset_index_semaphore_for_tests()
    entered = threading.Event()
    release = threading.Event()
    finished = threading.Event()
    started_newer = threading.Event()

    def process(text: str, kb: str, doc: str, _loop: object) -> None:
        if text == "older":
            entered.set()
            assert release.wait(10)
        elif text == "newer":
            started_newer.set()
        KnowledgeIndex(kb).replace_doc_chunks(doc, [text], [[1.0, 0.0]])
        if text == "older":
            finished.set()

    monkeypatch.setattr(jobs, "process_document", process)
    monkeypatch.setattr(jobs, "mark_document_reindexed", lambda *_: False)
    first = jobs.enqueue_index_document("older", "kb", "doc")
    try:
        assert await asyncio.to_thread(entered.wait, 3)
        if cancel_first:
            first.cancel()
            with pytest.raises(asyncio.CancelledError):
                await first
        second = jobs.enqueue_index_document("newer", "kb", "doc")
        other = jobs.enqueue_index_document("other", "another-kb", "doc")
        # The duplicate must not consume the spare slot while waiting.
        await asyncio.wait_for(other, 3)
        overlapped = started_newer.is_set()
    finally:
        release.set()
    if not cancel_first:
        await first
    await asyncio.wait_for(second, 3)
    assert await asyncio.to_thread(finished.wait, 3)
    assert KnowledgeIndex("kb").list_doc_chunks("doc") == [(0, "newer")]
    assert not overlapped


@pytest.mark.asyncio
async def test_cancelled_indexer_keeps_global_slot_until_thread_returns(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    jobs.reset_index_semaphore_for_tests()
    entered = threading.Event()
    release = threading.Event()

    def process(*_: object) -> None:
        entered.set()
        assert release.wait(10)

    monkeypatch.setattr(jobs, "process_document", process)
    monkeypatch.setattr(jobs, "mark_document_reindexed", lambda *_: False)
    first = jobs.enqueue_index_document(None, "kb", "doc")
    try:
        assert await asyncio.to_thread(entered.wait, 3)
        first.cancel()
        with pytest.raises(asyncio.CancelledError):
            await first
        assert jobs.index_slot().locked()
    finally:
        release.set()
    await asyncio.wait_for(jobs.enqueue_index_document(None, "kb", "other"), 3)


@pytest.mark.asyncio
async def test_failed_indexer_releases_document_and_slot_for_retry(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    jobs.reset_index_semaphore_for_tests()

    def process(fail: bool, _kb: str, _doc: str, _loop: object) -> None:
        if fail:
            raise RuntimeError("embedding failed")

    monkeypatch.setattr(jobs, "process_document", process)
    monkeypatch.setattr(jobs, "mark_document_reindexed", lambda *_: False)
    first = jobs.enqueue_index_document(True, "kb", "doc")
    retry = jobs.enqueue_index_document(False, "kb", "doc")
    with pytest.raises(RuntimeError, match="embedding failed"):
        await first
    await asyncio.wait_for(retry, 3)


@pytest.mark.asyncio
async def test_cancelled_waiters_do_not_block_the_next_index_job() -> None:
    jobs.reset_index_semaphore_for_tests()

    def queue() -> asyncio.Task[str]:
        return asyncio.create_task(jobs.run_index_job("kb", "doc", lambda: "done"))

    async with jobs.index_slot():
        slot_waiter, lock_waiter, retry = queue(), queue(), queue()
        await asyncio.sleep(0)  # First task waits for the slot, others for its document.
        for waiter in (lock_waiter, slot_waiter):
            waiter.cancel()
            with pytest.raises(asyncio.CancelledError):
                await waiter
    assert await asyncio.wait_for(retry, 3) == "done"


@pytest.mark.asyncio
async def test_index_submit_failure_releases_slot_and_idle_locks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    jobs.reset_index_semaphore_for_tests()

    def reject(*_: object) -> None:
        raise RuntimeError("executor closed")

    with monkeypatch.context() as patch:
        patch.setattr(asyncio.get_running_loop(), "run_in_executor", reject)
        with pytest.raises(RuntimeError, match="executor closed"):
            await jobs.run_index_job("kb", "0", lambda: None)

    work = (jobs.run_index_job("kb", str(i), lambda: None) for i in range(30))
    await asyncio.wait_for(asyncio.gather(*work), 5)
    assert not jobs._document_locks


def test_process_document_marks_empty_extract_as_failed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    owner_id = UserRepo(pool).create(username="owner", password_hash="h", role="user")
    kb = repo.create_base(
        owner_user_id=owner_id, name="Docs", embedding_model="BAAI/bge-small-zh-v1.5"
    )
    doc = repo.create_document(
        kb_id=kb.id, filename="blank.md", content_type="text/markdown", byte_size=0
    )
    write_document(kb.id, doc.id, doc.filename, b"   \n")
    services = SimpleNamespace(knowledge_repo=repo, settings_repo=SettingsRepo(pool))
    monkeypatch.setattr(jobs, "assert_knowledge_usable", lambda *_args: None)
    monkeypatch.setattr(
        jobs, "embed_knowledge_texts", lambda *_a, **_k: (_ for _ in ()).throw(AssertionError())
    )

    with pytest.raises(ValueError, match="no extractable text"):
        jobs.process_document(services, kb.id, doc.id)

    updated = repo.get_document(doc.id)
    assert updated is not None
    assert updated.status == "failed"
    assert updated.chunk_count == 0


def test_process_document_indexes_chunks_and_marks_ready(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    owner_id = UserRepo(pool).create(username="owner", password_hash="h", role="user")
    kb = repo.create_base(
        owner_user_id=owner_id, name="Docs", embedding_model="BAAI/bge-small-zh-v1.5"
    )
    doc = repo.create_document(
        kb_id=kb.id, filename="notes.md", content_type="text/markdown", byte_size=5
    )
    write_document(kb.id, doc.id, doc.filename, b"hello")
    services = SimpleNamespace(knowledge_repo=repo, settings_repo=SettingsRepo(pool))
    monkeypatch.setattr(jobs, "assert_knowledge_usable", lambda *_args: None)
    monkeypatch.setattr(
        jobs, "embed_knowledge_texts", lambda _services, texts: [[1.0, 0.0] for _ in texts]
    )

    jobs.process_document(services, kb.id, doc.id)

    updated = repo.get_document(doc.id)
    assert updated is not None
    assert updated.status == "ready"
    assert updated.chunk_count == 1
    assert KnowledgeIndex(kb.id).search([1.0, 0.0], 1)[0].doc_id == doc.id


def test_process_document_fails_on_non_finite_embedding_and_keeps_previous_chunks(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    owner_id = UserRepo(pool).create(username="owner", password_hash="h", role="user")
    kb = repo.create_base(owner_user_id=owner_id, name="Docs", embedding_model="model")
    doc = repo.create_document(
        kb_id=kb.id, filename="notes.md", content_type="text/markdown", byte_size=5
    )
    write_document(kb.id, doc.id, doc.filename, b"hello")
    KnowledgeIndex(kb.id).replace_doc_chunks(doc.id, ["previous"], [[1.0, 0.0]])
    services = SimpleNamespace(knowledge_repo=repo, settings_repo=SettingsRepo(pool))
    monkeypatch.setattr(jobs, "assert_knowledge_usable", lambda *_args: None)
    monkeypatch.setattr(
        jobs, "embed_knowledge_texts", lambda _services, texts: [[float("nan"), 0.0] for _ in texts]
    )

    with pytest.raises(ValueError, match="finite"):
        jobs.process_document(services, kb.id, doc.id)

    failed = repo.get_document(doc.id)
    assert failed is not None
    assert failed.status == "failed"
    assert KnowledgeIndex(kb.id).list_doc_chunks(doc.id) == [(0, "previous")]

    monkeypatch.setattr(
        jobs, "embed_knowledge_texts", lambda _services, texts: [[1.0, 0.0] for _ in texts]
    )
    jobs.process_document(services, kb.id, doc.id)

    retried = repo.get_document(doc.id)
    assert retried is not None
    assert retried.status == "ready"
    assert KnowledgeIndex(kb.id).list_doc_chunks(doc.id) == [(0, "hello")]


def test_process_document_skips_a_document_moved_to_another_base(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    owner_id = UserRepo(pool).create(username="owner", password_hash="h", role="user")
    old = repo.create_base(owner_user_id=owner_id, name="Old")
    new = repo.create_base(owner_user_id=owner_id, name="New")
    doc = repo.create_document(
        kb_id=old.id, filename="notes.md", content_type="text/markdown", byte_size=5
    )
    repo.move_to_base(doc, target_kb_id=new.id, target_folder="", max_documents=0)
    services = SimpleNamespace(knowledge_repo=repo, settings_repo=SettingsRepo(pool))
    monkeypatch.setattr(jobs, "assert_knowledge_usable", lambda *_args: None)

    jobs.process_document(services, old.id, doc.id)

    moved = repo.get_document(doc.id)
    assert moved is not None
    assert (moved.kb_id, moved.status) == (new.id, "pending")


def test_process_document_indexes_ocr_text(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    owner_id = UserRepo(pool).create(username="owner", password_hash="h", role="user")
    kb = repo.create_base(owner_user_id=owner_id, name="Scans", embedding_model="model")
    doc = repo.create_document(
        kb_id=kb.id, filename="scan.png", content_type="image/png", byte_size=5
    )
    write_document(kb.id, doc.id, doc.filename, b"image")
    services = SimpleNamespace(knowledge_repo=repo, settings_repo=SettingsRepo(pool))
    monkeypatch.setattr(jobs, "assert_knowledge_usable", lambda *_args: None)
    monkeypatch.setattr(jobs, "optional_ocr_extractor", lambda _services: lambda _path: "发票")
    monkeypatch.setattr(jobs, "embed_knowledge_texts", lambda _services, _texts: [[1.0, 0.0]])

    jobs.process_document(services, kb.id, doc.id)

    updated = repo.get_document(doc.id)
    assert updated is not None
    assert updated.status == "ready"
    assert KnowledgeIndex(kb.id).search([1.0, 0.0], 1)[0].text == "发票"


def test_reindex_all_updates_base_model_marks_documents_pending_and_enqueues(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    owner_id = UserRepo(pool).create(username="owner", password_hash="h", role="user")
    kb = repo.create_base(owner_user_id=owner_id, name="Docs", embedding_model="old-model")
    doc = repo.create_document(
        kb_id=kb.id, filename="notes.md", content_type="text/markdown", byte_size=5
    )
    repo.update_document(doc.id, status="ready", chunk_count=1)
    services = SimpleNamespace(knowledge_repo=repo)
    enqueued: list[tuple[str, str]] = []
    monkeypatch.setattr(
        jobs,
        "enqueue_index_document",
        lambda _services, kb_id, doc_id: enqueued.append((kb_id, doc_id)),
    )

    jobs.reindex_all_documents(services, "new-model")

    assert repo.get_base(kb.id).embedding_model == "new-model"
    assert repo.get_base(kb.id).embedding_dim == 0
    assert repo.get_document(doc.id).status == "pending"
    assert enqueued == [(kb.id, doc.id)]


def test_resume_pending_index_jobs_resets_processing_and_enqueues(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    owner_id = UserRepo(pool).create(username="owner", password_hash="h", role="user")
    kb = repo.create_base(owner_user_id=owner_id, name="Docs")
    doc = repo.create_document(
        kb_id=kb.id, filename="notes.md", content_type="text/markdown", byte_size=5
    )
    repo.update_document(doc.id, status="processing")
    services = SimpleNamespace(knowledge_repo=repo)
    enqueued: list[tuple[str, str]] = []
    monkeypatch.setattr(
        jobs,
        "enqueue_index_document",
        lambda _services, kb_id, doc_id: enqueued.append((kb_id, doc_id)),
    )

    jobs.resume_pending_index_jobs(services)

    assert repo.get_document(doc.id).status == "pending"
    assert enqueued == [(kb.id, doc.id)]


def test_indexing_refreshes_an_existing_graph_after_the_index_slot(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    jobs.reset_index_semaphore_for_tests()
    events: list[str] = []
    monkeypatch.setattr(jobs, "process_document", lambda *_args: events.append("indexed") or 1)
    monkeypatch.setattr(
        jobs, "mark_document_reindexed", lambda _services, _kb, doc_id: doc_id == "with-graph"
    )
    monkeypatch.setattr(
        jobs,
        "enqueue_document_graph",
        lambda _services, _kb, doc_id: events.append(f"graph:{doc_id}"),
    )

    async def run() -> None:
        services = SimpleNamespace(
            knowledge_repo=SimpleNamespace(jobs=SimpleNamespace(guard=lambda *_: nullcontext(True)))
        )
        await jobs.enqueue_index_document(services, "kb", "with-graph")
        await jobs.enqueue_index_document(services, "kb", "without-graph")

    asyncio.run(run())

    assert events == ["indexed", "graph:with-graph", "indexed"]


def test_indexing_succeeds_when_the_graph_cannot_be_checked(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    jobs.reset_index_semaphore_for_tests()

    def boom(*_args: object) -> bool:
        raise RuntimeError("graph storage is unavailable")

    monkeypatch.setattr(jobs, "process_document", lambda *_args: 1)
    monkeypatch.setattr(jobs, "mark_document_reindexed", boom)
    monkeypatch.setattr(
        jobs, "enqueue_document_graph", lambda *_args: pytest.fail("must not be queued")
    )

    async def run() -> None:
        services = SimpleNamespace(
            knowledge_repo=SimpleNamespace(jobs=SimpleNamespace(guard=lambda *_: nullcontext(True)))
        )
        await jobs.enqueue_index_document(services, "kb", "doc")

    asyncio.run(run())


def test_index_search_and_preview_share_parents_without_embedding_them(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    owner = UserRepo(pool).create(username="owner", password_hash="h", role="user")
    kb = repo.create_base(owner_user_id=owner, name="Docs", embedding_model="m")
    body = "1. 打开[通道](https://a.org)。添加[定时任务](https://b.org)。\n2. 完成。"
    doc = repo.create_document(
        kb_id=kb.id, filename="tasks.md", content_type="text/markdown", byte_size=len(body.encode())
    )
    write_document(kb.id, doc.id, doc.filename, body.encode())
    services = SimpleNamespace(knowledge_repo=repo, settings_repo=SettingsRepo(pool))
    monkeypatch.setattr(jobs, "assert_knowledge_usable", lambda *_: None)
    calls = []

    def embed(_services: object, texts: list[str]) -> list[list[float]]:
        calls.append(texts)
        return [[1.0, 0.0] if "任务" in t else [0.0, 1.0] for t in texts]

    monkeypatch.setattr(jobs, "embed_knowledge_texts", embed)
    jobs.process_document(services, kb.id, doc.id)
    index = KnowledgeIndex(kb.id)
    best = index.search([1, 0], 1)[0]
    assert best.ordinal == 1 and best.text == body.splitlines()[0]
    assert index.graph_passages(doc.id).chunks == [(0, best.text), (2, "2. 完成。")]
    preview = KnowledgeService(services).list_document_chunks(kb.id, doc.id, actor_user_id=owner)
    assert preview["groups"] == [
        {"ordinal": 0, "text": best.text, "members": [0, 1], "reason": "document", "section": None},
        {"ordinal": 2, "text": "2. 完成。", "members": [2], "reason": "item", "section": None},
    ]
    assert calls == [["1. 打开通道。", "添加定时任务。", "2. 完成。"]]


def test_ark_embedding_indexes_and_retrieves_text(tmp_path: Path, monkeypatch) -> None:
    from octop.infra.knowledge.retrieve import retrieve_diagnostics_sync

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    owner = UserRepo(pool).create(username="owner", password_hash="h", role="user")
    model = "doubao-embedding-vision-251215"
    base = "https://ark.cn-beijing.volces.com/api/v3"
    provider = SimpleNamespace(
        enabled=True,
        name="ark",
        base_url=base,
        api_key="secret",
        extra_json='{"headers": {"X-Custom": "1"}}',
        get_models=lambda: [{"id": model}],
    )
    services = SimpleNamespace(
        knowledge_repo=repo,
        provider_repo={7: provider},
        settings_repo={
            "knowledge_bases_enabled": "true",
            "knowledge_embedding_backend": "remote",
            "knowledge_embedding_provider_id": "7",
            "knowledge_embedding_model": model,
        },
    )
    kb = repo.create_base(owner_user_id=owner, name="Docs", embedding_model=model)
    body = "1. apple\n2. orange"
    doc = repo.create_document(
        kb_id=kb.id, filename="fruit.md", content_type="text/markdown", byte_size=len(body)
    )
    write_document(kb.id, doc.id, doc.filename, body.encode())

    def post(self, url, *, headers, json):
        assert url == f"{base}/embeddings/multimodal"
        assert headers["Authorization"] == "Bearer secret"
        assert headers["X-Custom"] == "1"
        (item,) = json["input"]
        vector = [1.0, 0.0] if "apple" in item["text"] else [0.0, 1.0]
        return httpx.Response(
            200, json={"data": {"embedding": vector}}, request=httpx.Request("POST", url)
        )

    monkeypatch.setattr(httpx.Client, "post", post)
    jobs.process_document(services, kb.id, doc.id)
    result = retrieve_diagnostics_sync(
        services,
        user_id=owner,
        is_admin=False,
        query="citrus",
        knowledge_base_ids=[kb.id],
        k=1,
    )
    assert result.hits[0].text == "2. orange"


@pytest.fixture
def index_target(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "home"))
    pool = SqlitePool(tmp_path / "octop.db")
    run_migrations(pool)
    repo = KnowledgeRepo(pool)
    owner = UserRepo(pool).create(username="owner", role="user")
    base = repo.create_base(
        owner_user_id=owner, name="Docs", embedding_model="old", embedding_dim=2
    )
    doc = repo.create_document(
        kb_id=base.id, filename="a.txt", byte_size=3, content_type="text/plain"
    )
    path = write_document(base.id, doc.id, doc.filename, b"old")
    services = SimpleNamespace(knowledge_repo=repo, settings_repo=SettingsRepo(pool))
    monkeypatch.setattr(jobs, "assert_knowledge_usable", lambda *_: None)
    monkeypatch.setattr("octop.infra.knowledge.service.assert_knowledge_usable", lambda *_: None)
    monkeypatch.setattr(jobs, "embed_knowledge_texts", lambda *_: [[1.0, 0.0]])
    return SimpleNamespace(
        pool=pool,
        repo=repo,
        owner=owner,
        kb=base.id,
        doc=doc.id,
        directory=path.parent.parent,
        service=KnowledgeService(services),
        services=services,
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "action", ["delete_document", "delete_base", "edit", "reindex", "switch", "cancel"]
)
async def test_stale_indexer_does_not_publish(
    index_target: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, action: str
) -> None:
    target = index_target
    kb, doc, owner = target.kb, target.doc, target.owner
    entered, release = threading.Event(), threading.Event()

    def parse(*_args, **_kwargs):
        entered.set()
        assert release.wait(10)
        return "stale"

    monkeypatch.setattr(jobs, "parse_document", parse)
    monkeypatch.setattr(jobs, "open_knowledge_index", lambda *_: pytest.fail("stale index opened"))
    monkeypatch.setattr(
        jobs, "mark_document_reindexed", lambda *_: pytest.fail("stale graph refreshed")
    )
    task = jobs.enqueue_index_document(target.services, kb, doc)
    try:
        assert await asyncio.to_thread(entered.wait, 5)
        assert target.repo.get_document(doc).status == "processing"
        if action == "delete_document":
            target.service.delete_document(kb, doc, actor_user_id=owner)
        elif action == "delete_base":
            target.service.delete_base(kb, actor_user_id=owner)
        elif action == "edit":
            target.service.update_text_document(kb, doc, actor_user_id=owner, content="new")
        elif action == "reindex":
            target.service.reindex_document(kb, doc, actor_user_id=owner)
        elif action == "switch":
            target.repo.reindex_all_documents("new")
        else:
            target.repo.jobs.cancel_for_document(kb, doc)
    finally:
        release.set()
        await task

    assert not (target.directory / "index.sqlite").exists()
    if action == "delete_base":
        assert not target.directory.exists()
    if action.startswith("delete"):
        assert target.repo.get_document(doc) is None
    elif action != "cancel":
        latest = target.repo.get_document(doc)
        assert (latest.generation, latest.status, latest.chunk_count) == (2, "pending", 0)
        if action == "switch":
            assert target.repo.get_base(kb).embedding_dim == 0
    with target.pool.read_connect() as conn:
        cancelled = conn.execute("SELECT * FROM knowledge_jobs WHERE generation = 1").fetchone()
        assert cancelled["cancel_requested"] == 1 and cancelled["status"] == "cancelled"


@pytest.mark.parametrize("fail", [True, False])
def test_generation_changes_during_embedding_preserve_newer_index(
    index_target: SimpleNamespace, monkeypatch: pytest.MonkeyPatch, fail: bool
) -> None:
    target = index_target
    kb, doc = target.kb, target.doc
    index = KnowledgeIndex(kb)

    def embed(*_):
        # Change only the generation to exercise the CAS independently of cancellation.
        with target.pool.transaction() as conn:
            conn.execute(
                "UPDATE knowledge_documents SET generation = 2, status = 'ready', chunk_count = 2"
            )
        index.replace_doc_chunks(doc, ["new", "text"], [[1.0], [2.0]])
        if fail:
            raise RuntimeError("stale error")
        return [[1.0, 0.0]]

    monkeypatch.setattr(jobs, "embed_knowledge_texts", embed)
    assert jobs.process_document(target.services, kb, doc) is None
    assert index.list_doc_chunks(doc) == [(0, "new"), (1, "text")]
    latest = target.repo.get_document(doc)
    assert (latest.generation, latest.status, latest.chunk_count) == (2, "ready", 2)


def test_prerequisite_error_fails_document_and_job(
    index_target: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(*_):
        raise RuntimeError("embedding provider unavailable")

    target = index_target
    monkeypatch.setattr(jobs, "assert_knowledge_usable", fail)
    with pytest.raises(RuntimeError, match="embedding provider unavailable"):
        jobs.process_document(target.services, target.kb, target.doc)
    doc = target.repo.get_document(target.doc)
    assert (doc.status, doc.error_message) == ("failed", "embedding provider unavailable")
    with target.pool.read_connect() as conn:
        row = conn.execute("SELECT * FROM knowledge_jobs").fetchone()
        assert row["status"] == "failed" and row["error_message"] == doc.error_message
        assert row["lease_until"] == 0


@pytest.mark.asyncio
async def test_scheduled_index_renews_while_parsing_and_publishes_once(
    index_target: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    target = index_target
    renewed = threading.Event()
    job_repo = type(target.repo.jobs)
    renew = job_repo.renew_lease
    refreshes = []

    def observe(*args):
        result = renew(*args)
        if result:
            renewed.set()
        return result

    def parse(*_args, **_kwargs):
        assert renewed.wait(5)
        return "current"

    monkeypatch.setattr(jobs, "RENEW_SECONDS", 0.02)
    monkeypatch.setattr(job_repo, "renew_lease", observe)
    monkeypatch.setattr(jobs, "parse_document", parse)
    monkeypatch.setattr(
        jobs, "mark_document_reindexed", lambda _, kb, doc: refreshes.append((kb, doc))
    )
    await asyncio.gather(
        *(jobs.enqueue_index_document(target.services, target.kb, target.doc) for _ in range(2))
    )
    assert refreshes == [(target.kb, target.doc)]
    assert target.repo.get_document(target.doc).status == "ready"
    assert KnowledgeIndex(target.kb).list_doc_chunks(target.doc) == [(0, "current")]
    with target.pool.read_connect() as conn:
        rows = conn.execute("SELECT status, attempts FROM knowledge_jobs").fetchall()
        assert [tuple(row) for row in rows] == [("completed", 1)]


@pytest.mark.asyncio
async def test_server_recovers_an_index_that_expires_after_boot_and_stops_cleanly(
    index_target: SimpleNamespace, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.infra import server

    target = index_target
    job = target.repo.jobs.claim_next("index", "crashed", 90)
    assert job
    jobs.resume_pending_index_jobs(target.services)
    assert target.repo.get_document(target.doc).status == "processing"

    queued = asyncio.Queue()
    enqueue = jobs.enqueue_index_document

    def schedule(*args):
        queued.put_nowait(enqueue(*args))

    monkeypatch.setattr(jobs, "enqueue_index_document", schedule)
    monkeypatch.setattr(server, "RECONCILE_SECONDS", 0.02)
    srv = server.OctopServer(home=tmp_path)
    target.services.db = target.pool
    srv.services = target.services
    srv._serve_background = False
    srv._start_knowledge_reconcile_loop()
    assert srv._knowledge_reconcile_task is None
    srv._serve_background = True
    srv._start_knowledge_reconcile_loop()
    task = srv._knowledge_reconcile_task
    try:
        with target.pool.transaction() as conn:
            conn.execute(
                "UPDATE knowledge_jobs SET lease_until = 0 WHERE job_id = ?", (job.job_id,)
            )
        indexer = await asyncio.wait_for(queued.get(), 5)
        await asyncio.wait_for(indexer, 5)
        assert target.repo.get_document(target.doc).status == "ready"
        assert queued.empty()
        with target.pool.read_connect() as conn:
            row = conn.execute("SELECT status, attempts FROM knowledge_jobs").fetchone()
            assert tuple(row) == ("completed", 2)
    finally:
        await srv._teardown_runtime()
    assert task.cancelled() and srv._knowledge_reconcile_task is None


@pytest.mark.asyncio
async def test_reconciliation_leaves_live_leases_alone_without_scanning_bases(
    index_target: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    target = index_target
    job = target.repo.jobs.claim_next("index", "peer", 90)

    def unexpected(*_args):
        pytest.fail("idle reconciliation must not inspect graphs or enqueue work")

    monkeypatch.setattr(target.repo, "list_all", unexpected)
    monkeypatch.setattr(jobs, "get_graph_capability", unexpected)
    monkeypatch.setattr(jobs, "enqueue_index_document", unexpected)
    await jobs.reconcile_expired_knowledge_jobs(target.services)
    assert target.repo.get_document(target.doc).status == "processing"
    assert target.repo.jobs.renew_lease(job.job_id, "peer", 90)


@pytest.mark.asyncio
@pytest.mark.parametrize("usable, already_queued", [(True, False), (True, True), (False, False)])
async def test_expired_graph_requeues_only_when_usable_and_not_already_queued(
    index_target: SimpleNamespace,
    monkeypatch: pytest.MonkeyPatch,
    usable: bool,
    already_queued: bool,
) -> None:
    target = index_target
    jobs.process_document(target.services, target.kb, target.doc)
    repo = target.repo.jobs
    repo.enqueue_job(target.kb, target.doc, "graph", 1)
    assert repo.claim_next("graph", "crashed", 0)
    scheduled = []
    monkeypatch.setattr(jobs, "get_graph_capability", lambda *_: {"usable": usable})
    monkeypatch.setattr(jobs, "graph_job_queued", lambda *_: already_queued)
    monkeypatch.setattr(
        jobs, "enqueue_document_graph", lambda _, kb, doc: scheduled.append((kb, doc))
    )
    await jobs.reconcile_expired_knowledge_jobs(target.services)
    await jobs.reconcile_expired_knowledge_jobs(target.services)
    assert scheduled == ([(target.kb, target.doc)] if usable and not already_queued else [])
    assert target.repo.get_document(target.doc).status == "ready"
    with target.pool.read_connect() as conn:
        row = conn.execute(
            "SELECT status, owner_id, lease_until FROM knowledge_jobs WHERE job_type = 'graph'"
        ).fetchone()
        assert tuple(row) == ("pending", "", 0)
