"""Retrieve readable knowledge-base chunks for one chat turn."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Sequence
from typing import Any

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
from octop.infra.knowledge.index import Hit
from octop.infra.knowledge.params import (
    ResolvedKnowledgeConfig,
    get_advanced_settings,
    resolve_kb_config,
)
from octop.infra.knowledge.plane import open_knowledge_index
from octop.infra.knowledge.rerank import candidate_count, get_rerank_capability, rerank_scores
from octop.infra.knowledge.segments import GraphPassages, group_start

# Share of the returned passages, and of the character budget, the graph may claim.
_GRAPH_PASSAGE_DIVISOR = 4
_GRAPH_FACT_BUDGET_DIVISOR = 5

logger = logging.getLogger(__name__)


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
    global_settings = get_advanced_settings(services.settings_repo.get)
    assert_knowledge_usable(services.settings_repo.get, getattr(services, "provider_repo", None))
    query_vectors = embed_knowledge_texts(services, [(query or "").strip()])
    if not query_vectors:
        return ""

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
        return ""

    kb_configs: dict[str, ResolvedKnowledgeConfig] = {
        base.id: resolve_kb_config(services.settings_repo.get, getattr(base, "config_json", None))
        for base in selected_bases
    }
    if len(selected_bases) == 1:
        single_cfg = kb_configs[selected_bases[0].id]
        effective_k = single_cfg.retrieval_k if k is None else k
        effective_budget = single_cfg.context_char_budget if char_budget is None else char_budget
    else:
        effective_k = global_settings["retrieval_k"] if k is None else k
        effective_budget = (
            global_settings["context_char_budget"] if char_budget is None else char_budget
        )

    global_rerank = get_rerank_capability(
        services.settings_repo.get, getattr(services, "provider_repo", None)
    )["usable"]
    global_graph = graph_enabled(services)

    ranked: list[tuple[Any, Hit, Any]] = []
    facts: list[str] = []
    related: list[tuple[Any, Any, int]] = []
    any_rerank = False
    max_rerank_fetch = effective_k
    max_facts_limit = 0

    for base in selected_bases:
        kb_id = base.id
        kb_cfg = kb_configs[kb_id]
        kb_rerank = (
            global_rerank
            if kb_cfg.rerank_enabled is None
            else (kb_cfg.rerank_enabled and global_rerank)
        )
        kb_fetch_k = effective_k
        if kb_rerank:
            any_rerank = True
            kb_fetch_k = (
                max(kb_cfg.rerank_candidate_k, effective_k)
                if kb_cfg.rerank_candidate_k is not None
                else candidate_count(effective_k)
            )
            max_rerank_fetch = max(max_rerank_fetch, kb_fetch_k)

        ready_documents = {
            document.id: document
            for document in services.knowledge_repo.list_documents(kb_id)
            if document.status == "ready" and not document.is_dir
        }
        if ready_documents:
            # Filter before the top-k cut so stale chunks of non-ready documents
            # cannot take every candidate slot.
            hits = open_knowledge_index(services, kb_id).search(
                query_vectors[0], k=kb_fetch_k, doc_ids=ready_documents.keys()
            )
            for hit in hits:
                if kb_cfg.score_threshold > 0.0 and hit.score < kb_cfg.score_threshold:
                    continue
                ranked.append((base, hit, ready_documents[hit.doc_id]))

        kb_use_graph = (
            global_graph
            if kb_cfg.graph_enabled is None
            else (kb_cfg.graph_enabled and global_graph)
        )
        if kb_use_graph:
            max_facts_limit = max(max_facts_limit, kb_cfg.graph_max_facts)
            expansion = _expand(services, kb_id, query or "")
            if kb_cfg.graph_max_facts > 0:
                facts.extend(expansion.facts[: kb_cfg.graph_max_facts])
            related.extend(
                (base, ready_documents[doc_id], ordinal)
                for doc_id, ordinal in expansion.chunks
                if doc_id in ready_documents
            )

    ranked.sort(key=lambda item: item[1].score, reverse=True)
    if any_rerank and ranked:
        ranked = _rerank(
            services,
            (query or "").strip(),
            ranked[:max_rerank_fetch],
            kb_configs=kb_configs,
        )
    top = _with_graph_passages(services, ranked[:effective_k], related, k=effective_k)
    fact_cap = max_facts_limit if max_facts_limit > 0 else MAX_FACTS
    return _format_context(
        top,
        char_budget=effective_budget,
        locale=locale,
        facts=facts[:fact_cap] if max_facts_limit > 0 else [],
    )


def _expand(services: Any, kb_id: str, query: str) -> GraphExpansion:
    """Graph lookups are an addition; a failure leaves plain vector retrieval."""
    try:
        return expand_query(open_knowledge_graph(services, kb_id), query)
    except Exception:
        logger.warning("knowledge graph lookup skipped for %s", kb_id, exc_info=True)
        return GraphExpansion()


def _with_graph_passages(
    services: Any,
    top: list[tuple[Any, Hit, Any]],
    related: Sequence[tuple[Any, Any, int]],
    *,
    k: int,
) -> list[tuple[Any, Hit, Any]]:
    """Give the last few slots to graph-linked passages the vector search missed.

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
    extra: list[tuple[Any, Hit, Any]] = []
    for base, document, ordinal in related:
        key = (base.id, document.id)
        if key not in texts:
            texts[key] = open_knowledge_index(services, base.id).graph_passages(document.id)
        passages = texts[key]
        first = passages.starts.get(ordinal)
        if first is None or (*key, first) in present:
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
    ranked: list[tuple[Any, Hit, Any]],
    *,
    kb_configs: dict[str, ResolvedKnowledgeConfig] | None = None,
) -> list[tuple[Any, Hit, Any]]:
    """Reorder candidates by reranker relevance; keep the vector order if it fails."""
    try:
        scores = rerank_scores(services, query, [hit.text for _, hit, _ in ranked])
    except Exception:
        logger.warning("knowledge rerank failed; using vector order", exc_info=True)
        return ranked
    if scores is None:
        return ranked
    order = sorted(range(len(ranked)), key=lambda index: scores[index], reverse=True)
    result: list[tuple[Any, Hit, Any]] = []
    for index in order:
        item = ranked[index]
        base = item[0]
        if kb_configs is not None:
            cfg = kb_configs.get(base.id)
            if (
                cfg is not None
                and cfg.rerank_score_threshold > 0.0
                and scores[index] < cfg.rerank_score_threshold
            ):
                continue
        result.append(item)
    return result


def _unique_ids(ids: Sequence[str]) -> list[str]:
    return list(dict.fromkeys(str(kb_id).strip() for kb_id in ids if str(kb_id).strip()))


def _format_context(
    ranked: Sequence[tuple[Any, Hit, Any]],
    *,
    char_budget: int,
    locale: str,
    facts: Sequence[str] = (),
) -> str:
    sections: list[str] = []
    included: list[tuple[Any, Hit, Any]] = []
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
        return ""
    body = tr("knowledge.retrieval.preamble", locale) + "\n\n" + "\n\n".join(sections)
    return append_citations_marker(body + fact_block, citations_from_ranked(included))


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
