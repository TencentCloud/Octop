"""Retrieval test and one-shot question answering over a single knowledge base."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from octop.i18n import tr
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.knowledge.params import get_advanced_settings
from octop.infra.knowledge.retrieve import RankedPassages, rank_passages
from octop.infra.utils.llm_text import strip_thinking

logger = logging.getLogger(__name__)

_ANSWER_TIMEOUT_SECONDS = 90.0


def _passage_payload(index: int, ranked: RankedPassages) -> dict[str, Any]:
    base, hit, document = ranked.passages[index]
    return {
        "index": index + 1,
        "kb_id": str(base.id),
        "doc_id": str(document.id),
        "filename": str(document.filename),
        "path": str(document.path),
        "source_url": str(getattr(document, "source_url", "") or ""),
        "ordinal": int(hit.ordinal) + 1,
        "text": hit.text,
        "score": ranked.scores[index],
    }


async def search_knowledge_base(
    services: Any,
    base: Any,
    *,
    user_id: int,
    is_admin: bool,
    query: str,
    k: int | None = None,
) -> dict[str, Any]:
    """Rank one base's passages for *query*, the same way a chat turn would."""
    limit = k if k is not None else get_advanced_settings(services.settings_repo.get)["retrieval_k"]
    loop = asyncio.get_running_loop()
    ranked = await loop.run_in_executor(
        None,
        lambda: rank_passages(
            services,
            user_id=user_id,
            is_admin=is_admin,
            query=query,
            knowledge_base_ids=[base.id],
            k=limit,
            visible_bases=[base],
        ),
    )
    return {
        "passages": [_passage_payload(index, ranked) for index in range(len(ranked.passages))],
        "facts": list(ranked.facts),
        "reranked": ranked.reranked,
    }


def _context_block(passages: list[dict[str, Any]], *, char_budget: int) -> str:
    sections: list[str] = []
    remaining = char_budget
    for passage in passages:
        header = f"[{passage['index']}] {passage['filename']}\n"
        if remaining <= len(header):
            break
        text = str(passage["text"]).strip()[: remaining - len(header)]
        sections.append(header + text)
        remaining -= len(header) + len(text)
    return "\n\n".join(sections)


async def answer_from_knowledge_base(
    services: Any,
    base: Any,
    *,
    models: Any,
    model_ref: str | None,
    user_id: int,
    is_admin: bool,
    question: str,
    k: int | None = None,
    locale: str = "en",
) -> dict[str, Any]:
    """Answer *question* from the base's best passages, citing them as ``[n]``.

    Nothing is sent to the chat model when no passage matches: the reply then
    says so, which keeps the model from answering out of its own memory.
    """
    result = await search_knowledge_base(
        services, base, user_id=user_id, is_admin=is_admin, query=question, k=k
    )
    passages: list[dict[str, Any]] = result["passages"]
    if not passages:
        return {**result, "answer": tr("knowledge.qa.no_passages", locale), "model": ""}
    budget = get_advanced_settings(services.settings_repo.get)["context_char_budget"]
    context = _context_block(passages, char_budget=budget)
    if result["facts"]:
        context += "\n\n" + tr("knowledge.retrieval.graph_preamble", locale) + "\n"
        context += "\n".join(f"- {fact}" for fact in result["facts"])
    access = models.get(model_ref)
    system = tr("knowledge.qa.system", locale)
    prompt = tr("knowledge.qa.user", locale, context=context, question=question.strip())
    try:
        raw = await asyncio.wait_for(
            access.ainvoke_text(prompt, system=system, timeout_s=_ANSWER_TIMEOUT_SECONDS),
            timeout=_ANSWER_TIMEOUT_SECONDS,
        )
    except TimeoutError:
        raise OctopError(ErrorCode.INTERNAL_ERROR, "knowledge answer timed out") from None
    except Exception:
        logger.exception("knowledge answer failed model=%s", getattr(access, "model_ref", ""))
        raise OctopError(ErrorCode.INTERNAL_ERROR, "knowledge answer failed") from None
    answer = strip_thinking(raw or "").strip()
    if not answer:
        raise OctopError(ErrorCode.INTERNAL_ERROR, "model returned an empty answer")
    return {**result, "answer": answer, "model": str(getattr(access, "model_ref", "") or "")}
