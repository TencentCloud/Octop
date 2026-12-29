"""Leased document indexing jobs with local concurrency limits."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from collections.abc import Callable
from contextlib import ExitStack
from contextvars import copy_context
from typing import Any, NamedTuple
from weakref import WeakValueDictionary

from octop.infra.db.lease import LEASE_SECONDS, RENEW_SECONDS
from octop.infra.knowledge.blobs import KnowledgeBlobs
from octop.infra.knowledge.chunk import units
from octop.infra.knowledge.embed import embed_knowledge_texts
from octop.infra.knowledge.files import EXT_TO_CONTENT_TYPE, parser_path, parser_suffix
from octop.infra.knowledge.gate import assert_knowledge_usable
from octop.infra.knowledge.graph import (
    enqueue_document_graph,
    graph_job_queued,
    mark_document_reindexed,
)
from octop.infra.knowledge.graph_extract import get_graph_capability
from octop.infra.knowledge.ocr import OCR_IMAGE_SUFFIXES, load_ocr_config, optional_ocr_extractor
from octop.infra.knowledge.params import resolve_kb_config
from octop.infra.knowledge.parse import parse_document
from octop.infra.knowledge.plane import open_knowledge_index
from octop.infra.knowledge.segments import group_metadata
from octop.infra.utils.ulid import new_ulid

logger = logging.getLogger(__name__)

# Isolate memory-heavy local inference from remote provider I/O.
INDEX_CONCURRENCY = 1
REMOTE_INDEX_CONCURRENCY = 3
_index_slots: WeakValueDictionary[tuple[asyncio.AbstractEventLoop, bool], asyncio.Semaphore] = (
    WeakValueDictionary()
)
_document_locks: WeakValueDictionary[tuple[asyncio.AbstractEventLoop, str, str], asyncio.Lock] = (
    WeakValueDictionary()
)


def reset_index_semaphore_for_tests() -> None:
    """Drop cached semaphores so tests can override either concurrency limit."""
    _index_slots.clear()
    _document_locks.clear()


def index_slot(*, remote: bool = False) -> asyncio.Semaphore:
    limit = REMOTE_INDEX_CONCURRENCY if remote else INDEX_CONCURRENCY
    return _index_slots.setdefault((asyncio.get_running_loop(), remote), asyncio.Semaphore(limit))


def _remote_indexing(services: Any, kb_id: str, doc_id: str) -> bool:
    get = services.settings_repo.get
    if (get("knowledge_embedding_backend") or "").strip().lower() != "remote":
        return False
    ocr = load_ocr_config(get)
    if not ocr.enabled or ocr.backend != "onnx":
        return True
    # Enabling OCR globally does not make a plain text upload use it.
    repo = services.knowledge_repo
    document = repo.get_document(doc_id)
    if document is None:
        return False
    suffix = parser_suffix(document.filename, getattr(document, "content_type", ""))
    if suffix == ".pdf":
        base = repo.get_base(kb_id)
        return (
            resolve_kb_config(get, getattr(base, "config_json", None)).pdf_parse_mode == "text_only"
        )
    return suffix not in OCR_IMAGE_SUFFIXES


async def run_index_job[T](
    kb_id: str, doc_id: str, work: Callable[[], T], *, services: Any = None
) -> T:
    """Serialize writes to one document without reserving a slot for waiting duplicates."""
    loop = asyncio.get_running_loop()
    lock = _document_locks.setdefault((loop, kb_id, doc_id), asyncio.Lock())
    with ExitStack() as stack:
        await lock.acquire()
        stack.callback(lock.release)
        remote = False
        if getattr(services, "settings_repo", None) is not None:
            remote = await loop.run_in_executor(None, _remote_indexing, services, kb_id, doc_id)
        slot = index_slot(remote=remote)
        await slot.acquire()
        stack.callback(slot.release)
        future = loop.run_in_executor(None, copy_context().run, work)
        # Before submission, cancellation or a failed submit unwinds the stack.
        # Once submitted, only the actual worker's completion may release it.
        held = stack.pop_all()

    def finished(done: asyncio.Future[T]) -> None:
        held.close()
        if not done.cancelled():
            done.exception()  # Observe errors even if the caller stopped waiting.

    future.add_done_callback(finished)
    return await asyncio.shield(future)


def web_index_hash(services: Any, text: str, kb_config: Any = None) -> str:
    """A web snapshot can skip indexing only under the same embedding and chunk settings."""
    get = services.settings_repo.get
    resolved = resolve_kb_config(get, kb_config)
    recipe = (
        get("knowledge_embedding_backend"),
        get("knowledge_embedding_provider_id"),
        get("knowledge_embedding_model"),
        resolved.chunk_size,
        resolved.chunk_overlap,
    )
    digest = hashlib.sha256(json.dumps(recipe).encode())
    digest.update(text.encode())
    return digest.hexdigest()


async def _renew_index_lease(jobs: Any, job_id: str, owner: str) -> None:
    while True:
        await asyncio.sleep(RENEW_SECONDS)
        if not await asyncio.to_thread(jobs.renew_lease, job_id, owner, LEASE_SECONDS):
            return


def process_document(
    services: Any, kb_id: str, doc_id: str, loop: asyncio.AbstractEventLoop | None = None
) -> int | None:
    """Return the published generation, or None if another worker owns or replaced it."""
    repo = services.knowledge_repo
    document = repo.get_document(doc_id)
    if document is None or document.kb_id != kb_id or document.is_dir:
        return None
    expected_gen = document.generation
    jobs = repo.jobs
    # Queued work is persisted with the document. A synchronous caller can also
    # explicitly rebuild a ready document or retry a failed one.
    if loop is None and jobs.enqueue_job(kb_id, doc_id, "index", expected_gen) is None:
        return None
    owner = new_ulid()
    job = jobs.claim_job(kb_id, doc_id, "index", owner, LEASE_SECONDS, generation=expected_gen)
    if job is None:
        return None
    heartbeat = None
    try:
        if loop is not None:
            heartbeat = asyncio.run_coroutine_threadsafe(
                _renew_index_lease(jobs, job.job_id, owner), loop
            )
        base = repo.get_base(kb_id)
        if base is None:
            return None
        assert_knowledge_usable(
            services.settings_repo.get, getattr(services, "provider_repo", None)
        )
        kb_config = getattr(base, "config_json", None)
        resolved = resolve_kb_config(services.settings_repo.get, kb_config)
        blobs = KnowledgeBlobs.from_services(services)
        with jobs.guard(kb_id, doc_id, expected_gen, job=job) as current:
            if not current:
                return None
            path = blobs.ensure_local(kb_id, doc_id, document.filename, blob_key=document.blob_key)
            before = path.stat()
        with parser_path(path, document.filename, document.content_type) as source:
            text = parse_document(
                source,
                ocr=optional_ocr_extractor(services),
                pdf_parse_mode=resolved.pdf_parse_mode,
            )
        with jobs.guard(kb_id, doc_id, expected_gen, job=job) as current:
            if not current:
                return None
            blobs.cache_parsed_text(kb_id, doc_id, text, path, before)
        fingerprint = web_index_hash(services, text, kb_config) if document.source_url else None
        chunks, embeddings, metadata = PreparedIndex.from_text(services, text, kb_config)
        dimension = len(embeddings[0]) if embeddings else 0
        with jobs.publish_index(job, len(chunks), dimension, fingerprint) as current:
            if not current:
                return None
            open_knowledge_index(services, kb_id).replace_doc_chunks(
                doc_id, chunks, embeddings, metadata=metadata
            )
        return int(expected_gen)
    except Exception as exc:
        if jobs.fail_job(job.job_id, owner, str(exc)):
            raise
        return None
    finally:
        if heartbeat is not None:
            heartbeat.cancel()


class PreparedIndex(NamedTuple):
    """A fully embedded snapshot, ready for atomic publication."""

    chunks: list[str]
    embeddings: list[list[float]]
    metadata: list[dict[str, object]]

    @classmethod
    def from_text(cls, services: Any, text: str, kb_config: Any = None) -> PreparedIndex:
        resolved = resolve_kb_config(services.settings_repo.get, kb_config)
        parts = units(text, size=resolved.chunk_size, overlap=resolved.chunk_overlap)
        if not parts:
            raise ValueError("knowledge document has no extractable text")
        model = (services.settings_repo.get("knowledge_embedding_model") or "").strip()
        chunks = [part.text for part in parts]
        inputs = [part.embedding_text for part in parts]
        unique = list(dict.fromkeys(inputs))
        vectors = dict(zip(unique, embed_knowledge_texts(services, unique), strict=True))
        embeddings = [vectors[value] for value in inputs]
        metadata = group_metadata(text, parts, embeddings, model)
        return cls(chunks, embeddings, metadata)


def enqueue_index_document(services: Any, kb_id: str, doc_id: str) -> asyncio.Task[None]:
    """Schedule CPU- and I/O-bound indexing outside the event loop."""

    async def _run() -> None:
        loop = asyncio.get_running_loop()
        generation = await run_index_job(
            kb_id,
            doc_id,
            lambda: process_document(services, kb_id, doc_id, loop),
            services=services,
        )
        if generation is not None:
            await refresh_document_graph(services, kb_id, doc_id, generation)

    return asyncio.create_task(_run())


async def refresh_document_graph(services: Any, kb_id: str, doc_id: str, generation: int) -> None:
    def refresh() -> bool:
        with services.knowledge_repo.jobs.guard(kb_id, doc_id, generation) as current:
            return bool(current and mark_document_reindexed(services, kb_id, doc_id))

    # The document is searchable now; its graph is refreshed outside the index slot.
    try:
        stale = await asyncio.to_thread(refresh)
    except Exception:
        logger.warning("knowledge graph refresh skipped for %s", doc_id, exc_info=True)
        return
    if stale:
        enqueue_document_graph(services, kb_id, doc_id)


def reindex_all_documents(services: Any, embedding_model: str) -> None:
    """Reset every index to use ``embedding_model`` and schedule fresh work."""
    documents = services.knowledge_repo.reindex_all_documents(embedding_model)
    for document in documents:
        enqueue_index_document(services, document.kb_id, document.id)


async def reindex_ocr_documents(services: Any) -> None:
    """An OCR setting change affects only images and PDFs."""
    suffixes = (".pdf", *sorted(OCR_IMAGE_SUFFIXES))
    documents = await asyncio.to_thread(
        services.knowledge_repo.reindex_by_suffix,
        suffixes,
        content_types=sorted({EXT_TO_CONTENT_TYPE[suffix].lower() for suffix in suffixes}),
    )
    for document in documents:
        enqueue_index_document(services, document.kb_id, document.id)


def resume_pending_index_jobs(services: Any) -> None:
    """Resume pending work and jobs interrupted by a prior process shutdown."""
    documents = services.knowledge_repo.resume_pending_documents()
    for document in documents:
        enqueue_index_document(services, document.kb_id, document.id)


async def reconcile_expired_knowledge_jobs(services: Any) -> None:
    """Requeue only the expired jobs reclaimed by this replica."""
    targets = await asyncio.to_thread(services.knowledge_repo.jobs.reclaim_expired_targets)
    graphs = []
    for job_type, kb_id, doc_id in targets:
        if job_type == "index":
            enqueue_index_document(services, kb_id, doc_id)
        elif job_type == "graph":
            graphs.append((kb_id, doc_id))
    if not graphs:
        return
    capability = await asyncio.to_thread(
        get_graph_capability, services.settings_repo.get, getattr(services, "provider_repo", None)
    )
    if capability["usable"]:
        for kb_id, doc_id in graphs:
            if not graph_job_queued(kb_id, doc_id):
                enqueue_document_graph(services, kb_id, doc_id)
