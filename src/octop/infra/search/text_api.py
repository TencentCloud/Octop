"""Lazy bridge to PR 2 text helpers.

Production always imports ``octop.infra.search.text``. Tests may inject a
double through ``GlobalSearchService``. Import failures other than a missing
``text`` module are not swallowed.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, Protocol


class SearchTextApi(Protocol):
    def extract_searchable_message_text(self, message: Mapping[str, Any]) -> str: ...

    def normalize_with_map(self, text: str) -> tuple[str, list[int]]: ...

    def build_search_tokens(self, text: str) -> list[str]: ...

    def encode_search_token(self, tok: str) -> str: ...


@dataclass(frozen=True)
class LoadedSearchTextApi:
    extract_searchable_message_text: Callable[[Mapping[str, Any]], str]
    normalize_with_map: Callable[[str], tuple[str, list[int]]]
    build_search_tokens: Callable[[str], list[str]]
    encode_search_token: Callable[[str], str]


def load_search_text_api() -> LoadedSearchTextApi:
    """Import the shared tokenizer. A missing module is a hard error at query time."""
    from octop.infra.search.text import (  # noqa: PLC0415
        build_search_tokens,
        encode_search_token,
        extract_searchable_message_text,
        normalize_with_map,
    )

    return LoadedSearchTextApi(
        extract_searchable_message_text=extract_searchable_message_text,
        normalize_with_map=normalize_with_map,
        build_search_tokens=build_search_tokens,
        encode_search_token=encode_search_token,
    )
