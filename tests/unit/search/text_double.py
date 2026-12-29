"""Test double for PR 2 text helpers. Not used by production code."""

from __future__ import annotations

import unicodedata
from collections.abc import Mapping
from typing import Any


def is_cjk_char(ch: str) -> bool:
    if len(ch) != 1:
        return False
    cp = ord(ch)
    return (
        0x4E00 <= cp <= 0x9FFF
        or 0x3400 <= cp <= 0x4DBF
        or 0xF900 <= cp <= 0xFAFF
        or 0x20000 <= cp <= 0x2CEAF
    )


def encode_search_token(tok: str) -> str:
    return "x" + tok.encode("utf-8").hex()


def normalize_with_map(text: str) -> tuple[str, list[int]]:
    pieces: list[str] = []
    mapping: list[int] = []
    for index, ch in enumerate(text):
        folded = unicodedata.normalize("NFKC", ch).casefold()
        for out_ch in folded:
            pieces.append(out_ch)
            mapping.append(index)
    collapsed: list[str] = []
    collapsed_map: list[int] = []
    pending_space: int | None = None
    for ch, src in zip(pieces, mapping, strict=True):
        if ch.isspace():
            if collapsed and pending_space is None:
                pending_space = src
            continue
        if pending_space is not None:
            collapsed.append(" ")
            collapsed_map.append(pending_space)
            pending_space = None
        collapsed.append(ch)
        collapsed_map.append(src)
    return "".join(collapsed), collapsed_map


def raw_tokens_from_normalized(norm: str) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []

    def add(tok: str) -> None:
        if tok not in seen:
            seen.add(tok)
            out.append(tok)

    for ch in norm:
        if is_cjk_char(ch):
            add(ch)
    for segment in norm.split(" "):
        if len(segment) < 2:
            continue
        for i in range(len(segment) - 1):
            add(segment[i : i + 2])
    return out


def build_search_tokens(text: str) -> list[str]:
    norm, _mapping = normalize_with_map(text)
    return [encode_search_token(tok) for tok in raw_tokens_from_normalized(norm)]


def extract_searchable_message_text(message: Mapping[str, Any]) -> str:
    data = message.get("data")
    if isinstance(data, Mapping):
        nested = extract_searchable_message_text(data)
        if nested:
            return nested
    content = message.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, Mapping) and block.get("type") == "text":
                parts.append(str(block.get("text") or ""))
        return "\n".join(part for part in parts if part)
    text = message.get("text")
    if isinstance(text, str):
        return text
    return ""


class TextDouble:
    extract_searchable_message_text = staticmethod(extract_searchable_message_text)
    normalize_with_map = staticmethod(normalize_with_map)
    build_search_tokens = staticmethod(build_search_tokens)
    encode_search_token = staticmethod(encode_search_token)
