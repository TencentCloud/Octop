"""Retrieve readable knowledge-base chunks for one chat turn."""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from typing import Any, Literal

from octop.i18n import tr
from octop.infra.knowledge.citations import append_citations_marker, citations_from_ranked
from octop.infra.knowledge.embed import embed_knowledge_texts
from octop.infra.knowledge.gate import assert_knowledge_usable
from octop.infra.knowledge.graph import (
    MAX_FACTS,
    GraphExpansion,
    expand_query,
    graph_enabled,
    open_knowledge_graph,
)
from octop.infra.knowledge.index import Hit, KnowledgeIndex
from octop.infra.knowledge.params import (
    ResolvedKnowledgeConfig,
    get_advanced_settings,
    resolve_kb_config,
)
from octop.infra.knowledge.pg_index import PgVectorKnowledgeIndex
from octop.infra.knowledge.plane import open_knowledge_index
from octop.infra.knowledge.rerank import candidate_count, get_rerank_capability, rerank_scores
from octop.infra.knowledge.segments import GraphPassages, group_start

# Share of the returned passages, and of the character budget, the graph may claim.
_GRAPH_PASSAGE_DIVISOR = 4
_GRAPH_FACT_BUDGET_DIVISOR = 5
_RRF_K = 60

logger = logging.getLogger(__name__)

HitSource = Literal["vector", "keyword", "hybrid", "graph"]
HitStatus = Literal["kept", "filtered_score", "filtered_rerank", "over_budget", "deduplicated"]
_Ranked = tuple[Any, Hit, Any]
_HitKey = tuple[str, str, int]


@dataclass(frozen=True)
class DiagnosticHit:
    """One candidate and why it was kept or dropped for a single retrieval."""

    kb_id: str
    kb_name: str
    doc_id: str
    filename: str
    chunk_id: str
    ordinal: int
    text: str
    source: HitSource
    vector_score: float | None
    rerank_score: float | None
    status: HitStatus
    keyword_score: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "kb_id": self.kb_id,
            "kb_name": self.kb_name,
            "doc_id": self.doc_id,
            "filename": self.filename,
            "chunk_id": self.chunk_id,
            "ordinal": self.ordinal,
            "text": self.text,
            "source": self.source,
            "vector_score": self.vector_score,
            "keyword_score": self.keyword_score,
            "rerank_score": self.rerank_score,
            "status": self.status,
        }


@dataclass(frozen=True)
class RetrievalTimings:
    """Search and graph times sum per-base work. Total measures wall-clock time."""

    embed_ms: int
    search_ms: int
    graph_ms: int
    rerank_ms: int
    total_ms: int

    def to_dict(self) -> dict[str, int]:
        return {
            "embed_ms": self.embed_ms,
            "search_ms": self.search_ms,
            "graph_ms": self.graph_ms,
            "rerank_ms": self.rerank_ms,
            "total_ms": self.total_ms,
        }


@dataclass(frozen=True)
class RetrievalDiagnostics:
    """Ranked hits, the context string, and the config that produced them."""

    hits: list[DiagnosticHit]
    facts: list[str]
    effective_config: dict[str, Any]
    timings_ms: RetrievalTimings
    formatted_context: str


@dataclass(frozen=True)
class _RerankSplit:
    kept: list[_Ranked]
    dropped: list[tuple[_Ranked, float]]
    scores_by_key: dict[_HitKey, float]


@dataclass(frozen=True)
class _BaseSearchResult:
    ranked: list[_Ranked]
    filtered_score: list[DiagnosticHit]
    sources: dict[_HitKey, HitSource]
    vector_scores: dict[_HitKey, float]
    keyword_scores: dict[_HitKey, float]


@dataclass(frozen=True)
class _BaseRetrieval:
    index: KnowledgeIndex | PgVectorKnowledgeIndex | None
    search: _BaseSearchResult | None
    rerank_k: int | None
    expansion: GraphExpansion | None
    related: list[tuple[Any, Any, int]]
    search_ms: int
    graph_ms: int


def _elapsed_ms(start: float) -> int:
    return round((time.perf_counter() - start) * 1000)


def _hit_key(base: Any, hit: Hit) -> _HitKey:
    """Identity that survives ``dataclasses.replace`` on the same passage."""
    return (str(base.id), str(hit.doc_id), group_start(hit.ordinal, hit.metadata))


def _diagnostics(
    *,
    started: float,
    embed_ms: int = 0,
    search_ms: int = 0,
    graph_ms: int = 0,
    rerank_ms: int = 0,
    hits: list[DiagnosticHit] | None = None,
    facts: Sequence[str] = (),
    effective_config: Mapping[str, Any] | None = None,
    formatted_context: str = "",
    include_filtered: bool = True,
) -> RetrievalDiagnostics:
    chosen = list(hits or [])
    if not include_filtered:
        chosen = [hit for hit in chosen if hit.status == "kept"]
    return RetrievalDiagnostics(
        hits=chosen,
        facts=list(facts),
        effective_config=dict(effective_config or {}),
        timings_ms=RetrievalTimings(
            embed_ms=embed_ms,
            search_ms=search_ms,
            graph_ms=graph_ms,
            rerank_ms=rerank_ms,
            total_ms=_elapsed_ms(started),
        ),
        formatted_context=formatted_context,
    )


def _hit_diagnostic(
    base: Any,
    document: Any,
    hit: Hit,
    *,
    source: HitSource,
    status: HitStatus,
    vector_score: float | None,
    rerank_score: float | None,
    keyword_score: float | None = None,
) -> DiagnosticHit:
    return DiagnosticHit(
        kb_id=str(base.id),
        kb_name=str(base.name),
        doc_id=str(document.id),
        filename=str(document.filename),
        chunk_id=hit.chunk_id,
        ordinal=hit.ordinal,
        text=hit.text,
        source=source,
        vector_score=vector_score,
        keyword_score=keyword_score,
        rerank_score=rerank_score,
        status=status,
    )


def _fuse_rrf(
    vector_hits: Sequence[_Ranked],
    keyword_hits: Sequence[_Ranked],
    *,
    rrf_k: int = _RRF_K,
) -> list[_Ranked]:
    """Give each semantic group one reciprocal-rank contribution per search."""
    representatives: dict[_HitKey, _Ranked] = {}
    scores: dict[_HitKey, float] = {}
    for hits in (vector_hits, keyword_hits):
        seen: set[_HitKey] = set()
        for rank, item in enumerate(hits, start=1):
            base, hit, _ = item
            key = _hit_key(base, hit)
            if key in seen:
                continue
            seen.add(key)
            representatives.setdefault(key, item)
            scores[key] = scores.get(key, 0.0) + 1.0 / (rrf_k + rank)

    fused = [
        (base, replace(hit, score=scores[key]), document)
        for key, (base, hit, document) in representatives.items()
    ]
    return sorted(fused, key=lambda item: item[1].score, reverse=True)


def _search_base(
    index: KnowledgeIndex | PgVectorKnowledgeIndex,
    base: Any,
    config: ResolvedKnowledgeConfig,
    ready_documents: dict[str, Any],
    query: str,
    query_vector: Sequence[float] | None,
    k: int,
) -> _BaseSearchResult:
    """Filter before top-k and apply the cosine threshold only to vector hits."""
    doc_ids = ready_documents.keys()
    vector_hits: list[_Ranked] = []
    filtered_score: list[DiagnosticHit] = []
    vector_scores: dict[_HitKey, float] = {}
    if config.retrieval_mode in {"vector", "hybrid"} and query_vector is not None:
        for hit in index.search(query_vector, k=k, doc_ids=doc_ids):
            document = ready_documents[hit.doc_id]
            if config.score_threshold > 0.0 and hit.score < config.score_threshold:
                filtered_score.append(
                    _hit_diagnostic(
                        base,
                        document,
                        hit,
                        source="vector",
                        status="filtered_score",
                        vector_score=hit.score,
                        rerank_score=None,
                    )
                )
                continue
            vector_hits.append((base, hit, document))
            vector_scores[_hit_key(base, hit)] = hit.score
    if config.retrieval_mode == "vector":
        return _BaseSearchResult(
            ranked=vector_hits,
            filtered_score=filtered_score,
            sources=dict.fromkeys(vector_scores, "vector"),
            vector_scores=vector_scores,
            keyword_scores={},
        )

    keyword_hits: list[_Ranked] = []
    keyword_scores: dict[_HitKey, float] = {}
    for hit in index.search_keyword(query, k=k, doc_ids=doc_ids):
        document = ready_documents[hit.doc_id]
        keyword_hits.append((base, hit, document))
        keyword_scores[_hit_key(base, hit)] = hit.score
    if config.retrieval_mode == "keyword":
        return _BaseSearchResult(
            ranked=keyword_hits,
            filtered_score=[],
            sources=dict.fromkeys(keyword_scores, "keyword"),
            vector_scores={},
            keyword_scores=keyword_scores,
        )

    fused = _fuse_rrf(vector_hits, keyword_hits)
    sources: dict[_HitKey, HitSource] = {}
    for item_base, hit, _document in fused:
        key = _hit_key(item_base, hit)
        in_vector = key in vector_scores
        in_keyword = key in keyword_scores
        if in_vector and in_keyword:
            sources[key] = "hybrid"
        elif in_vector:
            sources[key] = "vector"
        else:
            sources[key] = "keyword"
    return _BaseSearchResult(
        ranked=fused,
        filtered_score=filtered_score,
        sources=sources,
        vector_scores=vector_scores,
        keyword_scores=keyword_scores,
    )


async def retrieve_context(
    services: Any,
    *,
    user_id: int,
    is_admin: bool,
    query: str | None,
    knowledge_base_ids: Sequence[str],
    k: int | None = None,
    char_budget: int | None = None,
    locale: str = "en",
    visible_bases: Sequence[Any] | None = None,
) -> str:
    """Return formatted readable context, skipping unavailable or failed retrieval."""
    if not (query or "").strip() or not knowledge_base_ids:
        return ""
    if (k is not None and k <= 0) or (char_budget is not None and char_budget <= 0):
        return ""
    loop = asyncio.get_running_loop()
    try:
        return await loop.run_in_executor(
            None,
            lambda: _retrieve_context_sync(
                services,
                user_id=user_id,
                is_admin=is_admin,
                query=query,
                knowledge_base_ids=knowledge_base_ids,
                k=k,
                char_budget=char_budget,
                locale=locale,
                visible_bases=visible_bases,
            ),
        )
    except Exception:
        logger.warning("knowledge retrieval skipped for user=%s", user_id, exc_info=True)
        return ""


async def retrieve_diagnostics(
    services: Any,
    *,
    user_id: int,
    is_admin: bool,
    query: str | None,
    knowledge_base_ids: Sequence[str],
    k: int | None = None,
    char_budget: int | None = None,
    locale: str = "en",
    visible_bases: Sequence[Any] | None = None,
    config_override: Mapping[str, Any] | None = None,
    include_filtered: bool = True,
) -> RetrievalDiagnostics:
    """Return diagnostic retrieval. Failures propagate so the HTTP layer can map them."""
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(
        None,
        lambda: retrieve_diagnostics_sync(
            services,
            user_id=user_id,
            is_admin=is_admin,
            query=query,
            knowledge_base_ids=knowledge_base_ids,
            k=k,
            char_budget=char_budget,
            locale=locale,
            visible_bases=visible_bases,
            config_override=config_override,
            include_filtered=include_filtered,
        ),
    )


def _retrieve_context_sync(
    services: Any,
    *,
    user_id: int,
    is_admin: bool,
    query: str | None,
    knowledge_base_ids: Sequence[str],
    k: int | None,
    char_budget: int | None,
    locale: str,
    visible_bases: Sequence[Any] | None,
) -> str:
    return retrieve_diagnostics_sync(
        services,
        user_id=user_id,
        is_admin=is_admin,
        query=query,
        knowledge_base_ids=knowledge_base_ids,
        k=k,
        char_budget=char_budget,
        locale=locale,
        visible_bases=visible_bases,
        include_filtered=False,
    ).formatted_context


def retrieve_diagnostics_sync(
    services: Any,
    *,
    user_id: int,
    is_admin: bool,
    query: str | None,
    knowledge_base_ids: Sequence[str],
    k: int | None = None,
    char_budget: int | None = None,
    locale: str = "en",
    visible_bases: Sequence[Any] | None = None,
    config_override: Mapping[str, Any] | None = None,
    include_filtered: bool = True,
) -> RetrievalDiagnostics:
    """Run one retrieval and record every candidate's outcome.

    ``config_override`` is a flat query-config dict applied only to this call.
    """
    started = time.perf_counter()
    embed_ms = 0
    search_ms = 0
    graph_ms = 0
    rerank_ms = 0
    global_settings = get_advanced_settings(services.settings_repo.get)
    assert_knowledge_usable(services.settings_repo.get, getattr(services, "provider_repo", None))

    visible = visible_bases
    if visible is None:
        visible = (
            services.knowledge_repo.list_all()
            if is_admin
            else services.knowledge_repo.list_visible(user_id)
        )
    visible_by_id = {base.id: base for base in visible}
    selected_ids = _unique_ids(knowledge_base_ids)
    selected_bases = [visible_by_id[kb_id] for kb_id in selected_ids if kb_id in visible_by_id]
    if not selected_bases:
        return _diagnostics(started=started, include_filtered=include_filtered)

    overrides = {"query": config_override} if config_override else None
    kb_configs: dict[str, ResolvedKnowledgeConfig] = {
        base.id: resolve_kb_config(
            services.settings_repo.get,
            getattr(base, "config_json", None),
            overrides=overrides,
        )
        for base in selected_bases
    }
    query_text = (query or "").strip()
    query_vector: Sequence[float] | None = None
    modes = {cfg.retrieval_mode for cfg in kb_configs.values()}
    if modes & {"vector", "hybrid"}:
        embed_started = time.perf_counter()
        query_vectors = embed_knowledge_texts(services, [query_text])
        embed_ms = _elapsed_ms(embed_started)
        if not query_vectors:
            return _diagnostics(
                started=started, embed_ms=embed_ms, include_filtered=include_filtered
            )
        query_vector = query_vectors[0]

    if len(selected_bases) == 1:
        single_cfg = kb_configs[selected_bases[0].id]
        effective_k = single_cfg.retrieval_k if k is None else k
        effective_budget = single_cfg.context_char_budget if char_budget is None else char_budget
    else:
        effective_k = global_settings["retrieval_k"] if k is None else k
        effective_budget = (
            global_settings["context_char_budget"] if char_budget is None else char_budget
        )
    anchor_id = selected_bases[0].id
    effective_config = dict(kb_configs[anchor_id].to_dict()["query"])
    effective_config["retrieval_k"] = effective_k
    effective_config["context_char_budget"] = effective_budget

    global_rerank = get_rerank_capability(
        services.settings_repo.get, getattr(services, "provider_repo", None)
    )["usable"]
    global_graph = graph_enabled(services)

    ranked: list[_Ranked] = []
    facts: list[str] = []
    related: list[tuple[Any, Any, int]] = []
    filtered_score: list[DiagnosticHit] = []
    hit_sources: dict[_HitKey, HitSource] = {}
    vector_scores_by_key: dict[_HitKey, float] = {}
    keyword_scores_by_key: dict[_HitKey, float] = {}
    rerank_ids: set[str] = set()
    max_rerank_fetch = effective_k
    max_facts_limit = 0

    def retrieve_base(base: Any) -> _BaseRetrieval:
        kb_id = base.id
        kb_cfg = kb_configs[kb_id]
        rerank_k = None
        if global_rerank and kb_cfg.rerank_enabled is not False:
            rerank_k = (
                max(kb_cfg.rerank_candidate_k, effective_k)
                if kb_cfg.rerank_candidate_k is not None
                else candidate_count(effective_k)
            )

        ready_documents = {
            document.id: document
            for document in services.knowledge_repo.list_documents(kb_id)
            if document.status == "ready" and not document.is_dir
        }
        index = None
        search = None
        search_time = graph_time = 0
        if ready_documents:
            search_started = time.perf_counter()
            index = open_knowledge_index(services, kb_id)
            search = _search_base(
                index,
                base,
                kb_cfg,
                ready_documents,
                query_text,
                query_vector,
                rerank_k or effective_k,
            )
            search_time = _elapsed_ms(search_started)

        expansion = None
        links = []
        if global_graph and kb_cfg.graph_enabled is not False:
            graph_started = time.perf_counter()
            expansion = _expand(services, kb_id, query or "")
            graph_time = _elapsed_ms(graph_started)
            links = [
                (base, ready_documents[doc_id], ordinal)
                for doc_id, ordinal in expansion.chunks
                if doc_id in ready_documents
            ]
        return _BaseRetrieval(index, search, rerank_k, expansion, links, search_time, graph_time)

    if len(selected_bases) == 1:
        results = [retrieve_base(selected_bases[0])]
    else:
        # map yields in selection order, independent of which KB finished first.
        with ThreadPoolExecutor(max_workers=min(4, len(selected_bases))) as executor:
            results = list(executor.map(retrieve_base, selected_bases))

    indexes = {}
    for base, result in zip(selected_bases, results, strict=True):
        kb_cfg = kb_configs[base.id]
        search_ms += result.search_ms
        graph_ms += result.graph_ms
        if result.rerank_k is not None:
            rerank_ids.add(base.id)
            max_rerank_fetch = max(max_rerank_fetch, result.rerank_k)
        if result.index is not None:
            indexes[base.id] = result.index
        base_result = result.search
        if base_result is not None:
            filtered_score.extend(base_result.filtered_score)
            hit_sources.update(base_result.sources)
            vector_scores_by_key.update(base_result.vector_scores)
            keyword_scores_by_key.update(base_result.keyword_scores)
            base_hits = base_result.ranked
            if len(modes) > 1:
                # A group belongs to exactly one KB. Cross-base RRF therefore
                # contributes one term per group, with ties in selection order.
                base_hits = [
                    (base, replace(hit, score=1.0 / (_RRF_K + rank)), document)
                    for rank, (_, hit, document) in enumerate(base_hits, start=1)
                ]
            ranked.extend(base_hits)

        if result.expansion is not None:
            max_facts_limit = max(max_facts_limit, kb_cfg.graph_max_facts)
            if kb_cfg.graph_max_facts > 0:
                facts.extend(result.expansion.facts[: kb_cfg.graph_max_facts])
            related.extend(result.related)

    effective_config["rerank_enabled"] = results[0].rerank_k is not None
    effective_config["rerank_candidate_k"] = results[0].rerank_k
    effective_config["graph_enabled"] = results[0].expansion is not None

    ranked.sort(key=lambda item: item[1].score, reverse=True)
    filtered_rerank: list[DiagnosticHit] = []
    scores_by_key: dict[_HitKey, float] = {}
    candidates = [item for item in ranked if item[0].id in rerank_ids]
    if candidates:
        rerank_started = time.perf_counter()
        split = _rerank_split(
            services,
            query_text,
            candidates[:max_rerank_fetch],
            kb_configs=kb_configs,
        )
        rerank_ms = _elapsed_ms(rerank_started)
        # Reorder only eligible slots. Opted-out passages keep their search
        # order without comparing search scores to reranker scores.
        reordered = iter(split.kept)
        merged: list[_Ranked] = []
        for item in ranked:
            if item[0].id not in rerank_ids:
                merged.append(item)
            elif (replacement := next(reordered, None)) is not None:
                merged.append(replacement)
        ranked = merged
        scores_by_key = split.scores_by_key
        for (base, hit, document), score in split.dropped:
            key = _hit_key(base, hit)
            filtered_rerank.append(
                _hit_diagnostic(
                    base,
                    document,
                    hit,
                    source=hit_sources.get(key, "vector"),
                    status="filtered_rerank",
                    vector_score=vector_scores_by_key.get(key),
                    keyword_score=keyword_scores_by_key.get(key),
                    rerank_score=score,
                )
            )

    search_slice = ranked[:effective_k]
    duplicates: list[tuple[Any, Any, int, str]] = []
    top = _with_graph_passages(
        services, search_slice, related, k=effective_k, duplicates=duplicates, indexes=indexes
    )
    search_keys = {_hit_key(base, hit) for base, hit, _document in search_slice}
    fact_cap = max_facts_limit if max_facts_limit > 0 else MAX_FACTS
    shown_facts = facts[:fact_cap] if max_facts_limit > 0 else []
    formatted, included = _format_context_parts(
        top,
        char_budget=effective_budget,
        locale=locale,
        facts=shown_facts,
    )
    included_keys = {_hit_key(base, hit) for base, hit, _document in included}
    kept: list[DiagnosticHit] = []
    over_budget: list[DiagnosticHit] = []
    for base, hit, document in top:
        key = _hit_key(base, hit)
        is_graph = key not in search_keys
        status: HitStatus = "kept" if key in included_keys else "over_budget"
        diagnostic = _hit_diagnostic(
            base,
            document,
            hit,
            source="graph" if is_graph else hit_sources.get(key, "vector"),
            status=status,
            vector_score=None if is_graph else vector_scores_by_key.get(key),
            keyword_score=None if is_graph else keyword_scores_by_key.get(key),
            rerank_score=None if is_graph else scores_by_key.get(key),
        )
        if status == "kept":
            kept.append(diagnostic)
        else:
            over_budget.append(diagnostic)
    # Graph passages take the tail slots of ``search_slice``. Those hits are no
    # longer in ``top``, but they were selected before the graph pass.
    top_keys = {_hit_key(base, hit) for base, hit, _document in top}
    for base, hit, document in search_slice:
        key = _hit_key(base, hit)
        if key in top_keys:
            continue
        over_budget.append(
            _hit_diagnostic(
                base,
                document,
                hit,
                source=hit_sources.get(key, "vector"),
                status="over_budget",
                vector_score=vector_scores_by_key.get(key),
                keyword_score=keyword_scores_by_key.get(key),
                rerank_score=scores_by_key.get(key),
            )
        )
    deduplicated = [
        DiagnosticHit(
            kb_id=str(base.id),
            kb_name=str(base.name),
            doc_id=str(document.id),
            filename=str(document.filename),
            chunk_id=f"{document.id}:{ordinal}",
            ordinal=ordinal,
            text=text,
            source="graph",
            vector_score=None,
            rerank_score=None,
            status="deduplicated",
        )
        for base, document, ordinal, text in duplicates
    ]
    return _diagnostics(
        started=started,
        embed_ms=embed_ms,
        search_ms=search_ms,
        graph_ms=graph_ms,
        rerank_ms=rerank_ms,
        hits=[*kept, *over_budget, *filtered_rerank, *filtered_score, *deduplicated],
        facts=shown_facts,
        effective_config=effective_config,
        formatted_context=formatted,
        include_filtered=include_filtered,
    )


def _expand(services: Any, kb_id: str, query: str) -> GraphExpansion:
    """Graph lookups are optional. A failure leaves the search results intact."""
    try:
        return expand_query(open_knowledge_graph(services, kb_id), query)
    except Exception:
        logger.warning("knowledge graph lookup skipped for %s", kb_id, exc_info=True)
        return GraphExpansion()


def _with_graph_passages(
    services: Any,
    top: list[_Ranked],
    related: Sequence[tuple[Any, Any, int]],
    *,
    k: int,
    duplicates: list[tuple[Any, Any, int, str]] | None = None,
    indexes: dict[str, KnowledgeIndex | PgVectorKnowledgeIndex] | None = None,
) -> list[_Ranked]:
    """Give the last few slots to graph-linked passages the search missed.

    These passages are connected to the question through an entity rather
    than by wording, so they would never win on similarity; they take at
    most a quarter of the result instead of competing on score.
    """
    slots = k // _GRAPH_PASSAGE_DIVISOR
    if slots <= 0 or not related:
        return top
    present = {
        (base.id, hit.doc_id, group_start(hit.ordinal, hit.metadata)) for base, hit, _ in top
    }
    texts: dict[tuple[str, str], GraphPassages] = {}
    if indexes is None:
        indexes = {}
    extra: list[_Ranked] = []
    for base, document, ordinal in related:
        key = (base.id, document.id)
        if key not in texts:
            if base.id not in indexes:
                indexes[base.id] = open_knowledge_index(services, base.id)
            texts[key] = indexes[base.id].graph_passages(document.id)
        passages = texts[key]
        first = passages.starts.get(ordinal)
        if first is None or (*key, first) in present:
            if duplicates is not None and first is not None and (*key, first) in present:
                duplicates.append((base, document, ordinal, dict(passages.chunks)[first]))
            continue
        text = dict(passages.chunks)[first]
        present.add((*key, first))
        chunk_id = f"{document.id}:{ordinal}"
        extra.append(
            (
                base,
                Hit(
                    chunk_id,
                    document.id,
                    ordinal,
                    text,
                    0.0,
                    {"semantic_group": first},
                    passages.units[ordinal],
                ),
                document,
            )
        )
        if len(extra) == slots:
            break
    return top[: max(k - len(extra), 0)] + extra


def _rerank(
    services: Any,
    query: str,
    ranked: list[_Ranked],
    *,
    kb_configs: dict[str, ResolvedKnowledgeConfig] | None = None,
) -> list[_Ranked]:
    """Reorder candidates by reranker relevance and retain search order on failure."""
    return _rerank_split(services, query, ranked, kb_configs=kb_configs).kept


def _rerank_split(
    services: Any,
    query: str,
    ranked: list[_Ranked],
    *,
    kb_configs: dict[str, ResolvedKnowledgeConfig] | None = None,
) -> _RerankSplit:
    """Same ordering as ``_rerank``, plus the hits a rerank threshold removed."""
    try:
        scores = rerank_scores(services, query, [hit.text for _, hit, _ in ranked])
    except Exception:
        logger.warning("knowledge rerank failed; using search order", exc_info=True)
        return _RerankSplit(kept=ranked, dropped=[], scores_by_key={})
    if scores is None:
        return _RerankSplit(kept=ranked, dropped=[], scores_by_key={})
    ranked_scores = scores
    order = sorted(range(len(ranked)), key=lambda index: ranked_scores[index], reverse=True)
    kept: list[_Ranked] = []
    dropped: list[tuple[_Ranked, float]] = []
    scores_by_key = {
        _hit_key(item[0], item[1]): float(ranked_scores[index]) for index, item in enumerate(ranked)
    }
    for index in order:
        item = ranked[index]
        score = float(ranked_scores[index])
        base = item[0]
        if kb_configs is not None:
            cfg = kb_configs.get(base.id)
            if (
                cfg is not None
                and cfg.rerank_score_threshold > 0.0
                and score < cfg.rerank_score_threshold
            ):
                dropped.append((item, score))
                continue
        kept.append(item)
    return _RerankSplit(kept=kept, dropped=dropped, scores_by_key=scores_by_key)


def _unique_ids(ids: Sequence[str]) -> list[str]:
    return list(dict.fromkeys(str(kb_id).strip() for kb_id in ids if str(kb_id).strip()))


def _format_context(
    ranked: Sequence[_Ranked],
    *,
    char_budget: int,
    locale: str,
    facts: Sequence[str] = (),
) -> str:
    text, _included = _format_context_parts(
        ranked, char_budget=char_budget, locale=locale, facts=facts
    )
    return text


def _format_context_parts(
    ranked: Sequence[_Ranked],
    *,
    char_budget: int,
    locale: str,
    facts: Sequence[str] = (),
) -> tuple[str, list[_Ranked]]:
    sections: list[str] = []
    included: list[_Ranked] = []
    fact_block = _format_facts(
        facts, limit=char_budget // _GRAPH_FACT_BUDGET_DIVISOR, locale=locale
    )
    remaining = char_budget - len(fact_block)
    # Reserve the actual matched text before spending remaining space on
    # neighbors. Do not let a long group push another hit out of context.
    citations = [
        tr(
            "knowledge.retrieval.citation",
            locale,
            name=base.name,
            filename=document.filename,
            ordinal=hit.ordinal + 1,
        )
        for base, hit, document in ranked
    ]
    reserve = sum(
        len(citation) + len((hit.matched_text or hit.text).strip())
        for citation, (_, hit, _) in zip(citations, ranked, strict=True)
    )
    for citation, (base, hit, document) in zip(citations, ranked, strict=True):
        if remaining <= len(citation):
            break
        core = (hit.matched_text or hit.text).strip()
        reserve -= len(citation) + len(core)
        budget = remaining - len(citation)
        text = hit.text.strip()
        if hit.matched_text and len(text) > budget - reserve:
            text = core
        text = text[:budget]
        if not text:
            continue
        section = f"{citation}{text}"
        sections.append(section)
        included.append((base, hit, document))
        remaining -= len(section)
    if not sections:
        return "", []
    body = tr("knowledge.retrieval.preamble", locale) + "\n\n" + "\n\n".join(sections)
    return append_citations_marker(body + fact_block, citations_from_ranked(included)), included


def _format_facts(facts: Sequence[str], *, limit: int, locale: str) -> str:
    """Relations from the knowledge graph as a short list after the passages."""
    lines: list[str] = []
    used = 0
    for fact in dict.fromkeys(facts):
        line = f"- {fact}"
        if used + len(line) > limit:
            break
        lines.append(line)
        used += len(line) + 1
    if not lines:
        return ""
    return "\n\n" + tr("knowledge.retrieval.graph_preamble", locale) + "\n" + "\n".join(lines)
