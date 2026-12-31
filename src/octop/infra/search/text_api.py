"""Text operations shared by the search service and its test doubles."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Protocol

from octop.infra.search import text


class SearchTextApi(Protocol):
    def extract_searchable_message_text(self, message: Mapping[str, Any]) -> str: ...

    def normalize_with_map(self, text: str) -> tuple[str, list[int]]: ...

    def build_search_tokens(self, text: str) -> list[str]: ...

    def encode_search_token(self, tok: str) -> str: ...


def load_search_text_api() -> SearchTextApi:
    return text
