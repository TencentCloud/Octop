"""Query normalization, CJK single-character rules, and original-text checks."""

from __future__ import annotations

from dataclasses import dataclass

from octop.infra.errors import ErrorCode, OctopError
from octop.infra.search.contracts import SEARCH_MAX_QUERY_CHARS, SEARCH_MAX_QUERY_TOKENS
from octop.infra.search.text import is_single_char_title_only, query_segments
from octop.infra.search.text_api import SearchTextApi


@dataclass(frozen=True)
class QueryPlan:
    raw: str
    normalized: str
    segments: tuple[str, ...]
    tokens: tuple[str, ...]
    single_char_title_only: bool


def prepare_query(query: str, text_api: SearchTextApi) -> QueryPlan:
    normalized, _mapping = text_api.normalize_with_map(query or "")
    if len(normalized) > SEARCH_MAX_QUERY_CHARS:
        raise OctopError(
            ErrorCode.FORBIDDEN,
            "search query is too long",
            status=400,
        )
    tokens = tuple(text_api.build_search_tokens(normalized))
    if len(tokens) > SEARCH_MAX_QUERY_TOKENS:
        raise OctopError(
            ErrorCode.FORBIDDEN,
            "search query has too many tokens",
            status=400,
        )
    return QueryPlan(
        raw=query,
        normalized=normalized,
        segments=tuple(query_segments(normalized)),
        tokens=tokens,
        single_char_title_only=is_single_char_title_only(normalized),
    )


def verify_segments(norm_text: str, plan: QueryPlan, *, title_only: bool = False) -> bool:
    if not plan.segments:
        return False
    if plan.single_char_title_only and not title_only:
        return False
    return all(seg in norm_text for seg in plan.segments)


def is_contiguous_phrase(norm_text: str, plan: QueryPlan) -> bool:
    return bool(plan.normalized) and plan.normalized in norm_text
