"""Build a knowledge base's entity graph and use it at retrieval time.

A graph is opt-in per knowledge base: it exists once its owner builds it,
and from then on newly indexed documents are added to it. Building needs
the instance-wide extraction model (see :mod:`graph_extract`); reading an
existing graph does not.
"""

from __future__ import annotations

import asyncio
import logging
import re
import threading
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor, wait
from dataclasses import dataclass, replace
from typing import Any

from octop.infra.db.lease import LEASE_SECONDS, RENEW_SECONDS
from octop.infra.knowledge.graph_extract import GraphExtractor, get_graph_capability, graph_workers
from octop.infra.knowledge.graph_store import (
    STATUS_FAILED,
    STATUS_PENDING,
    STATUS_PROCESSING,
    STATUS_READY,
    ChunkGraph,
    GraphDocumentState,
    GraphRelation,
    KnowledgeGraphStore,
    PgKnowledgeGraphStore,
    SqliteKnowledgeGraphStore,
    entity_key,
    passage_digest,
)
from octop.infra.knowledge.plane import open_knowledge_index, postgres_database, read_graph_passages
from octop.infra.utils.ulid import new_ulid

logger = logging.getLogger(__name__)

# Concurrent documents share a single pool of model calls.
GRAPH_CONCURRENCY = graph_workers("OCTOP_GRAPH_DOC_CONCURRENCY", 2)
_CHUNK_WORKERS = graph_workers("OCTOP_GRAPH_CHUNK_WORKERS", 4)
_graph_semaphore: asyncio.Semaphore | None = None
_chunk_pool: ThreadPoolExecutor | None = None
_chunk_pool_lock = threading.Lock()
# Documents queued in this process, so a second build click does not queue them twice.
_queued: set[tuple[str, str]] = set()
_running: set[tuple[str, str]] = set()

_MAX_SEEDS = 8
_MAX_NEIGHBORS = 20
MAX_FACTS = 8
_MAX_ENTITY_RELATIONS = 50
_MAX_ENTITY_PASSAGES = 10
_MAX_PASSAGE_CHARS = 600
_ASCII_WORD_RE = re.compile(r"[a-z0-9_]")

ChunkExtractor = Callable[..., ChunkGraph]


def reset_graph_semaphore_for_tests() -> None:
    global _graph_semaphore
    _graph_semaphore = None
    _queued.clear()
    _running.clear()


def _get_graph_semaphore() -> asyncio.Semaphore:
    global _graph_semaphore
    if _graph_semaphore is None:
        _graph_semaphore = asyncio.Semaphore(GRAPH_CONCURRENCY)
    return _graph_semaphore


def _get_chunk_pool() -> ThreadPoolExecutor:
    global _chunk_pool
    with _chunk_pool_lock:
        if _chunk_pool is None:
            _chunk_pool = ThreadPoolExecutor(
                max_workers=_CHUNK_WORKERS, thread_name_prefix="kb-graph"
            )
        return _chunk_pool


def open_knowledge_graph(services: Any, kb_id: str) -> KnowledgeGraphStore:
    """SQLite sidecar graph, or PostgreSQL tables on a PostgreSQL control plane."""
    database = postgres_database(services)
    if database is None:
        return SqliteKnowledgeGraphStore(kb_id)
    db = getattr(services, "db", None)
    pool = db if getattr(db, "dialect", None) == "postgresql" else None
    return PgKnowledgeGraphStore(kb_id, database, pool=pool)


def graph_enabled(services: Any) -> bool:
    return bool(get_graph_capability(services.settings_repo.get)["enabled"])


def graph_job_queued(kb_id: str, doc_id: str) -> bool:
    return (kb_id, doc_id) in _queued


# -- building ----------------------------------------------------------------


def build_document_graph(
    services: Any,
    kb_id: str,
    doc_id: str,
    *,
    extractor: ChunkExtractor | None = None,
) -> None:
    """Extract one indexed document's chunks and replace its part of the graph.

    A chunk whose text was extracted before (an interrupted build, an earlier
    attempt, a reindex that kept the text, or a copy in another document) is
    taken from the store instead of the model. Each new extraction is stored
    as soon as it arrives, so an interruption loses at most the calls in flight.
    """
    store = open_knowledge_graph(services, kb_id)
    document = services.knowledge_repo.get_document(doc_id)
    if document is None or document.kb_id != kb_id or document.is_dir:
        store.delete_document(doc_id)
        return
    jobs = services.knowledge_repo.jobs
    generation = document.generation
    owner = new_ulid()
    if jobs.enqueue_job(kb_id, doc_id, "graph", generation) is None:
        return
    job = jobs.claim_job(kb_id, doc_id, "graph", owner, LEASE_SECONDS, generation=generation)
    if job is None:
        return
    try:
        with jobs.guard(kb_id, doc_id, generation, job=job) as current:
            if not current:
                return
            if document.status != "ready":
                raise RuntimeError("knowledge document is not indexed yet")
            store.mark_document(doc_id, STATUS_PROCESSING)
            index = open_knowledge_index(services, kb_id)
            passages = index.graph_passages(doc_id)
        chunks = passages.chunks
        digests = {ordinal: passage_digest(text) for ordinal, text in chunks}
        cached = store.cached_chunks(list(digests.values()))
        results: dict[int, ChunkGraph | None] = {}
        missing: list[tuple[int, str]] = []
        for ordinal, text in chunks:
            hit = cached.get(digests[ordinal])
            if hit is not None:
                results[ordinal] = replace(hit, ordinal=ordinal)
            else:
                missing.append((ordinal, text))

        if missing:
            extract = extractor or GraphExtractor(services)

            def run(item: tuple[int, str]) -> ChunkGraph | None:
                ordinal, text = item
                latest = services.knowledge_repo.get_document(doc_id)
                if latest is None or latest.kb_id != kb_id or latest.generation != generation:
                    return None
                try:
                    found = extract(filename=document.filename, ordinal=ordinal, text=text)
                except Exception:
                    logger.warning(
                        "knowledge graph extraction failed for %s chunk %s",
                        doc_id,
                        ordinal,
                        exc_info=True,
                    )
                    return None
                found = replace(found, ordinal=ordinal, digest=digests[ordinal])
                with jobs.guard(kb_id, doc_id, generation, job=job) as current:
                    if not current:
                        return None
                    store.save_chunk(doc_id, found)
                return found

            pool = _get_chunk_pool()
            pending = {pool.submit(run, item): item[0] for item in missing}
            while pending:
                done, _ = wait(pending, timeout=RENEW_SECONDS)
                for future in done:
                    results[pending.pop(future)] = future.result()
                if pending and not jobs.renew_lease(job.job_id, owner, LEASE_SECONDS):
                    for future in pending:
                        future.cancel()
                    return
        extracted = [result for _ordinal, result in sorted(results.items()) if result is not None]
        failed = len(results) - len(extracted)
        with jobs.guard(kb_id, doc_id, generation, job=job) as current:
            if not current:
                return
            if chunks and not extracted:
                raise RuntimeError("knowledge graph extraction failed for every passage")
            note = f"{failed} of {len(results)} passages could not be extracted" if failed else ""
            store.replace_document(
                doc_id, extracted, error=note, source_ordinal=passages.source_ordinal
            )
        jobs.complete_job(job.job_id, owner)
    except Exception as exc:
        with jobs.guard(kb_id, doc_id, generation, job=job) as current:
            if not current:
                return
            store.mark_document(doc_id, STATUS_FAILED, error=str(exc))
        jobs.fail_job(job.job_id, owner, str(exc))
        raise


def enqueue_document_graph(services: Any, kb_id: str, doc_id: str) -> asyncio.Task[None]:
    """Schedule one document's extraction outside the event loop."""
    loop = asyncio.get_running_loop()
    sem = _get_graph_semaphore()
    job = (kb_id, doc_id)
    _queued.add(job)

    async def _run() -> None:
        async with sem:
            # Leaving the queue before the build starts lets a reindex during it queue a rerun.
            _queued.discard(job)
            _running.add(job)
            try:
                await loop.run_in_executor(None, build_document_graph, services, kb_id, doc_id)
            except Exception:
                logger.warning("knowledge graph build failed for %s", doc_id, exc_info=True)
            finally:
                _running.discard(job)

    return asyncio.create_task(_run())


def mark_document_reindexed(services: Any, kb_id: str, doc_id: str) -> bool:
    """After (re)indexing: return True when the document should be extracted again.

    Knowledge bases without a graph are left alone. Otherwise the document's
    old rows are dropped, since they describe text that was just replaced,
    and it waits as pending until extraction runs (now, or on the next build
    when no extraction model is available).
    """
    store = open_knowledge_graph(services, kb_id)
    if not store.exists():
        return False
    store.mark_document(doc_id, STATUS_PENDING)
    capability = get_graph_capability(
        services.settings_repo.get, getattr(services, "provider_repo", None)
    )
    return bool(capability["usable"])


def needs_extraction(state: GraphDocumentState | None) -> bool:
    """True unless the document is fully in the graph."""
    return state is None or state.status != STATUS_READY or bool(state.error)


def _prepare_base_graph_build(
    services: Any, kb_id: str, doc_ids: Sequence[str], active: set[tuple[str, str]]
) -> tuple[int, list[str]]:
    """Batch the database work off the event loop, preserving fully extracted documents."""
    store = open_knowledge_graph(services, kb_id)
    states = store.document_states()
    candidates = [doc for doc in doc_ids if needs_extraction(states.get(doc))]
    pending = [doc for doc in candidates if (kb_id, doc) not in active]
    store.mark_documents_pending(pending, stale_doc_ids=list(states.keys() - set(doc_ids)))
    return len(candidates), pending


async def enqueue_base_graph(services: Any, kb_id: str, doc_ids: Sequence[str]) -> int:
    """Resume incomplete documents, counting jobs already queued on this loop too."""
    count, pending = await asyncio.to_thread(
        _prepare_base_graph_build, services, kb_id, doc_ids, _queued | _running
    )
    for doc_id in pending:
        job = (kb_id, doc_id)
        if job not in _queued and job not in _running:
            enqueue_document_graph(services, kb_id, doc_id)
    return count


def resume_pending_graph_jobs(services: Any) -> None:
    """Re-queue extraction that a previous process left queued or half done."""
    try:
        capability = get_graph_capability(
            services.settings_repo.get, getattr(services, "provider_repo", None)
        )
        if not capability["usable"]:
            return
        for base in services.knowledge_repo.list_all():
            states = open_knowledge_graph(services, base.id).document_states()
            for doc_id, state in states.items():
                if state.status in (STATUS_PENDING, STATUS_PROCESSING) and (
                    (base.id, doc_id) not in _queued
                ):
                    enqueue_document_graph(services, base.id, doc_id)
    except Exception:
        # The graph is optional; trouble reading it must not stop the server from starting.
        logger.warning("could not resume knowledge graph jobs", exc_info=True)


# -- retrieval ---------------------------------------------------------------


@dataclass(frozen=True)
class GraphExpansion:
    """What the graph adds to one query against one knowledge base."""

    facts: tuple[str, ...] = ()
    chunks: tuple[tuple[str, int], ...] = ()


def _mentions(query: str, key: str) -> bool:
    """True when *key* occurs in *query* and is not just part of a longer ASCII word."""
    start = query.find(key)
    while start >= 0:
        end = start + len(key)
        before = query[start - 1] if start else ""
        after = query[end] if end < len(query) else ""
        inside_word = (_ASCII_WORD_RE.match(key[0]) and _ASCII_WORD_RE.match(before or " ")) or (
            _ASCII_WORD_RE.match(key[-1]) and _ASCII_WORD_RE.match(after or " ")
        )
        if not inside_word:
            return True
        start = query.find(key, start + 1)
    return False


def expand_query(
    store: KnowledgeGraphStore, query: str, *, max_facts: int = MAX_FACTS
) -> GraphExpansion:
    """Find entities named in *query* and collect their relations and passages.

    Relations of the named entities come first, then relations one more hop
    away, so a question about A can still reach what is said about B when the
    documents only connect them through a shared entity.
    Passages are only taken one hop out: a relation costs a line of context,
    while a passage displaces a vector hit, and two hops away is often off topic.
    """
    with store.read_session():
        return _expand_query(store, query, max_facts)


def _expand_query(store: KnowledgeGraphStore, query: str, max_facts: int) -> GraphExpansion:
    folded = " ".join(query.split()).casefold()
    seeds = [key for key in store.match_keys(folded) if _mentions(folded, key)]
    if not seeds:
        return GraphExpansion()
    seeds = sorted(seeds, key=lambda key: (-len(key), key))[:_MAX_SEEDS]
    # The fact budget does not cap citations. Avoid reading descriptions for
    # further edges of a hub while retaining every direct passage in rank order.
    limit = max_facts if max_facts >= 0 else None
    direct = store.relations_of(seeds, limit=limit + 1 if limit is not None else None)
    if limit is not None and len(direct) > limit:
        chunks = dict.fromkeys(store.relation_chunks(seeds))
        direct = direct[:limit]
    else:
        chunks = dict.fromkeys(ref for item in store.with_chunks(direct) for ref in item.chunks)
    neighbors: dict[str, None] = {}
    for relation in direct:
        for end in (relation.source, relation.target):
            if end not in seeds:
                neighbors.setdefault(end)
    near = list(neighbors)[:_MAX_NEIGHBORS] if limit is None or len(direct) < limit else []
    known = {(item.source, item.target, item.label) for item in direct}
    indirect = [
        relation
        for relation in store.relations_of(near, limit=limit)
        if (relation.source, relation.target, relation.label) not in known
    ]
    # Each list is already sorted by weight.
    stated: list[GraphRelation] = [*direct, *indirect][:max_facts]
    names = store.entities([end for item in stated for end in (item.source, item.target)])
    facts: list[str] = []
    for item in stated:
        source = names[item.source].name if item.source in names else item.source
        target = names[item.target].name if item.target in names else item.target
        line = f"{source} -> {item.label} -> {target}"
        facts.append(f"{line}: {item.description}" if item.description else line)

    for seed in seeds:
        for ref in store.entity_chunks(seed):
            chunks.setdefault(ref)
    return GraphExpansion(facts=tuple(facts), chunks=tuple(chunks))


# -- views -------------------------------------------------------------------


def graph_stats(store: KnowledgeGraphStore, documents: Mapping[str, int]) -> dict[str, Any]:
    """Counts for the dashboard: graph size and how much of the base is in it.

    *documents* maps each indexed document to its number of passages.
    """
    with store.read_session():
        states = store.document_states()
        cached = store.cached_counts() if states else {}
        entities, relations = store.counts() if states else (0, 0)
    return summarize_graph(documents, states, cached, (entities, relations))


def summarize_graph(
    documents: Mapping[str, int],
    states: Mapping[str, GraphDocumentState],
    cached: Mapping[str, int],
    counts: tuple[int, int],
) -> dict[str, Any]:
    """Combine a graph snapshot with the indexed passage totals."""
    entities, relations = counts
    tally = {STATUS_PENDING: 0, STATUS_PROCESSING: 0, STATUS_READY: 0, STATUS_FAILED: 0}
    partial = 0
    extracted = 0
    failed = 0
    for doc_id, passages in documents.items() if states else ():
        state = states.get(doc_id)
        stored = passages
        if needs_extraction(state):
            # Documents built before passages were cached have no cached rows.
            stored = min(cached.get(doc_id, 0), passages)
        extracted += stored
        if state is None:
            continue
        tally[state.status] = tally.get(state.status, 0) + 1
        if state.status == STATUS_READY and state.error:
            partial += 1
        if state.status == STATUS_FAILED or (state.status == STATUS_READY and state.error):
            # The last attempt on this document finished; what it did not store failed.
            failed += passages - stored
    return {
        "built": bool(states),
        "entities": entities,
        "relations": relations,
        "documents_total": len(documents),
        "documents_ready": tally[STATUS_READY],
        "documents_partial": partial,
        "documents_pending": tally[STATUS_PENDING] + tally[STATUS_PROCESSING],
        "documents_failed": tally[STATUS_FAILED],
        "passages_total": sum(documents.values()),
        "passages_extracted": extracted,
        "passages_failed": failed,
    }


def graph_view(store: KnowledgeGraphStore, *, limit: int, search: str = "") -> dict[str, Any]:
    """The most-mentioned entities and the relations between them."""
    with store.read_session():
        keys = store.top_entity_keys(limit, search=search)
        entities = store.entities(keys)
        relations = store.relations_among(keys)
    edges: dict[tuple[str, str], dict[str, Any]] = {}
    for relation in relations:
        # One drawn edge per pair, whichever way the relations point.
        pair = (relation.source, relation.target)
        edge = edges.get(pair) or edges.get((pair[1], pair[0]))
        if edge is None:
            edges[pair] = {
                "source": relation.source,
                "target": relation.target,
                "labels": [relation.label],
                "weight": relation.weight,
            }
            continue
        edge["weight"] += relation.weight
        if relation.label not in edge["labels"] and len(edge["labels"]) < 3:
            edge["labels"].append(relation.label)
    degrees: dict[str, int] = {}
    for edge in edges.values():
        for end in (edge["source"], edge["target"]):
            degrees[end] = degrees.get(end, 0) + 1
    return {
        "nodes": [
            {
                "id": key,
                "name": entities[key].name,
                "type": entities[key].type,
                "mentions": entities[key].mentions,
                "degree": degrees.get(key, 0),
            }
            for key in keys
            if key in entities
        ],
        "edges": list(edges.values()),
    }


def entity_view(services: Any, kb_id: str, name: str) -> dict[str, Any]:
    """One entity with its relations and the passages that mention it."""
    store = open_knowledge_graph(services, kb_id)
    key = entity_key(name)
    with store.read_session():
        entity = store.entities([key]).get(key)
        if entity is None:
            raise LookupError("knowledge graph entity not found")
        relations = store.relations_of([key], limit=_MAX_ENTITY_RELATIONS)
        others = store.entities([end for item in relations for end in (item.source, item.target)])
        refs = store.entity_chunks(key, limit=_MAX_ENTITY_PASSAGES)

    def end(other: str) -> dict[str, str]:
        found = others.get(other)
        return {"id": other, "name": found.name if found else other}

    documents = {
        document.id: document
        for document in services.knowledge_repo.get_documents_by_ids(
            kb_id, [doc for doc, _ in refs]
        )
        if document.status == "ready" and not document.is_dir
    }
    texts = read_graph_passages(services, kb_id, [ref for ref in refs if ref[0] in documents])
    passages: list[dict[str, Any]] = []
    for doc_id, ordinal in refs:
        document = documents.get(doc_id)
        if document is None or doc_id not in texts:
            continue
        text = texts[doc_id].excerpt(ordinal, entity.name, _MAX_PASSAGE_CHARS)
        if text is None:
            continue
        passages.append(
            {
                "doc_id": doc_id,
                "filename": document.filename,
                "path": document.path,
                "ordinal": ordinal,
                "text": text,
            }
        )
    return {
        "entity": {
            "id": entity.key,
            "name": entity.name,
            "type": entity.type,
            "description": entity.description,
            "mentions": entity.mentions,
        },
        "relations": [
            {
                "source": end(item.source),
                "target": end(item.target),
                "label": item.label,
                "description": item.description,
                "weight": item.weight,
            }
            for item in relations
        ],
        "passages": passages,
    }
