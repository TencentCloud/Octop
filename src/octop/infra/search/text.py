"""Visible-text extraction, NFKC mapping, and hex-encoded search tokens."""

from __future__ import annotations

import json
import re
import unicodedata
from bisect import bisect_right
from collections.abc import Iterator, Mapping, Sequence
from typing import Any

from octop.infra.history.projection import _repair_surrogates
from octop.infra.search.contracts import (
    SEARCH_MAX_QUERY_CHARS,
    SEARCH_MAX_QUERY_TOKENS,
    SEARCH_SHARD_MAX_BYTES,
    SEARCH_SHARD_MAX_TOKENS,
    SEARCH_STREAM_WINDOW_CHARS,
)
from octop.infra.utils.llm_text import strip_thinking


def _clean_surrogates(text: str) -> str:
    """Replace lone UTF-16 surrogates 1:1 with U+FFFD so UTF-8 encoding never fails."""
    if text.isascii():
        return text
    try:
        text.encode("utf-8")
        return text
    except UnicodeEncodeError:
        return _repair_surrogates(text)


ENCODED_TOKEN_RE = re.compile(r"^[0-9a-fx]+$")
_VISIBLE_ROLES = frozenset({"user", "human", "assistant", "ai"})
_SKIP_BLOCK_TYPES = frozenset(
    {
        "thinking",
        "reasoning",
        "tool_use",
        "tool_result",
        "tool_call",
        "data",
        "image",
        "image_url",
        "input_image",
        "file",
        "audio",
        "video",
        "input_audio",
    }
)
_OFFLOAD_PLACEHOLDER_RE = re.compile(
    r"^\s*\[\s*(?:image|audio)\s+offloaded\s*:",
    re.IGNORECASE,
)
_DATA_URI_RE = re.compile(
    r"data:[^;,\s]+;base64,[A-Za-z0-9+/=\s]+",
    re.IGNORECASE,
)
_EMPTY_IMAGE_SENTINELS = frozenset(
    {
        "user sent an image.",
        "用户发送了一张图片。",
        "用户发送了一张图片",
    }
)


class QueryRejected(ValueError):
    """Normalized query exceeds the length or unique-token guard."""


def encode_search_token(tok: str) -> str:
    return "x" + tok.encode("utf-8", errors="replace").hex()


def decode_search_token(encoded: str) -> str:
    if not encoded.startswith("x"):
        raise ValueError(f"encoded token must start with x: {encoded!r}")
    return bytes.fromhex(encoded[1:]).decode("utf-8")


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


def normalize_text(text: str) -> str:
    folded = unicodedata.normalize("NFKC", _clean_surrogates(text)).casefold()
    return " ".join(folded.split())


def _nfkc_origins(text: str, normalized: str) -> Iterator[int]:
    """Align source and NFKC by their common compatibility decomposition.

    Counting decomposed code points handles both contractions (Hangul jamo,
    half-width voiced kana) and expansions (ligatures) in a single pass.
    """
    # Ordinary punctuation width changes also preserve all source positions.
    if text == normalized or (
        len(text) == len(normalized)
        and all(
            a == b or unicodedata.normalize("NFKC", a) == b
            for a, b in zip(text, normalized, strict=True)
        )
    ):
        yield from range(len(text))
        return
    source = (i for i, ch in enumerate(text) for _ in unicodedata.normalize("NFKD", ch))
    for ch in normalized:
        yield next(source)
        for _ in unicodedata.normalize("NFKD", ch)[1:]:
            next(source)


def normalize_with_map(text: str) -> tuple[str, list[int]]:
    """Apply the same whole-string NFKC as indexing and track source offsets."""
    text = _clean_surrogates(text)
    normalized = unicodedata.normalize("NFKC", text)
    pieces: list[str] = []
    offsets: list[int] = []
    for ch, origin in zip(normalized, _nfkc_origins(text, normalized), strict=True):
        if ch.isspace():
            if pieces and pieces[-1] != " ":
                pieces.append(" ")
                offsets.append(origin)
            continue
        # Canonical ordering can move a mark within the source cluster.
        if offsets and unicodedata.combining(ch):
            origin = offsets[-1]
        folded = ch.casefold()
        pieces.append(folded)
        for _ in folded:
            offsets.append(origin)
    if pieces and pieces[-1] == " ":
        pieces.pop()
        offsets.pop()
    return "".join(pieces), offsets


def mapped_span(mapping: Sequence[int], start: int, end: int, display_len: int) -> tuple[int, int]:
    """Map a normalized half-open match back to the original display string."""
    start = max(0, start)
    end = max(start, end)
    if not mapping:
        return min(start, display_len), min(end, display_len)
    first = mapping[start] if start < len(mapping) else display_len
    if start == end:
        return first, first
    # Skip the rest of an expanded character or cluster, e.g. the i of ﬁ.
    if end < len(mapping) and mapping[end] == mapping[end - 1]:
        end = bisect_right(mapping, mapping[end], lo=end)
    return first, mapping[end] if end < len(mapping) else display_len


def _window_end(text: str, start: int, window_chars: int) -> int:
    end = min(len(text), start + window_chars)
    while end < len(text) and unicodedata.combining(text[end]):
        end += 1
    return end


def _next_window_start(text: str, end: int) -> int:
    start = max(0, end - 1)
    while start > 0 and unicodedata.combining(text[start]):
        start -= 1
    return start


def iter_windows(text: str, window_chars: int = SEARCH_STREAM_WINDOW_CHARS) -> Iterator[str]:
    if not text:
        return
    pos = 0
    length = len(text)
    while pos < length:
        end = _window_end(text, pos, window_chars)
        yield text[pos:end]
        if end >= length:
            break
        nxt = _next_window_start(text, end)
        if nxt <= pos:
            nxt = pos + 1
        pos = nxt


def raw_tokens_from_normalized(norm: str) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []

    def add(tok: str) -> None:
        if tok not in seen:
            seen.add(tok)
            out.append(tok)

    for char in norm:
        if is_cjk_char(char):
            add(char)
    for segment in norm.split(" "):
        if len(segment) < 2:
            continue
        for offset in range(len(segment) - 1):
            add(segment[offset : offset + 2])
    return out


def stream_raw_tokens(text: str, window_chars: int = SEARCH_STREAM_WINDOW_CHARS) -> list[str]:
    norm = normalize_text(text)
    seen: set[str] = set()
    out: list[str] = []
    for window in iter_windows(norm, window_chars):
        for tok in raw_tokens_from_normalized(window):
            if tok not in seen:
                seen.add(tok)
                out.append(tok)
    return out


def build_search_tokens(text: str) -> list[str]:
    return [encode_search_token(tok) for tok in stream_raw_tokens(text)]


def _pack_tokens(tokens: Sequence[str], max_tokens: int, max_bytes: int) -> list[list[str]]:
    shards: list[list[str]] = []
    current: list[str] = []
    current_bytes = 0
    for tok in tokens:
        tok_bytes = len(tok)
        if current and (len(current) + 1 > max_tokens or current_bytes + tok_bytes > max_bytes):
            shards.append(current)
            current = []
            current_bytes = 0
        current.append(tok)
        current_bytes += tok_bytes
    if current or not shards:
        shards.append(current)
    return shards


def stream_token_shards(
    text: str,
    window_chars: int = SEARCH_STREAM_WINDOW_CHARS,
    max_tokens_per_shard: int = SEARCH_SHARD_MAX_TOKENS,
    max_bytes_per_shard: int = SEARCH_SHARD_MAX_BYTES,
) -> list[list[str]]:
    encoded = build_search_tokens(text)
    if len(encoded) <= max_tokens_per_shard and sum(map(len, encoded)) <= max_bytes_per_shard:
        return [encoded]

    norm = normalize_text(text)
    shards: list[list[str]] = []
    for region in iter_windows(norm, max(window_chars, 1)):
        region_tokens = [encode_search_token(tok) for tok in raw_tokens_from_normalized(region)]
        shards.extend(_pack_tokens(region_tokens, max_tokens_per_shard, max_bytes_per_shard))
    return shards or [[]]


def query_segments(norm_query: str) -> list[str]:
    return [seg for seg in norm_query.split(" ") if seg]


def is_single_char_title_only(norm_query: str) -> bool:
    segs = query_segments(norm_query)
    if not segs:
        return False
    return all(len(seg) == 1 and not is_cjk_char(seg) for seg in segs)


def prepare_query_tokens(query: str) -> list[str]:
    norm = normalize_text(query)
    if len(norm) > SEARCH_MAX_QUERY_CHARS:
        raise QueryRejected(f"normalized query length {len(norm)} exceeds {SEARCH_MAX_QUERY_CHARS}")
    tokens = [encode_search_token(tok) for tok in raw_tokens_from_normalized(norm)]
    return validate_encoded_tokens(tokens)


def validate_encoded_tokens(tokens: Sequence[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for tok in tokens:
        if not ENCODED_TOKEN_RE.fullmatch(tok):
            raise QueryRejected(f"encoded token failed validation: {tok!r}")
        if tok not in seen:
            seen.add(tok)
            cleaned.append(tok)
    if len(cleaned) > SEARCH_MAX_QUERY_TOKENS:
        raise QueryRejected(f"unique query tokens {len(cleaned)} exceeds {SEARCH_MAX_QUERY_TOKENS}")
    return cleaned


def _unwrap_message(message: Mapping[str, Any]) -> tuple[str, Any, dict[str, Any]]:
    data = message.get("data")
    payload: Mapping[str, Any] = data if isinstance(data, Mapping) else message
    role = str(message.get("role") or payload.get("role") or message.get("type") or "")
    role = role.lower()
    if role in {"human", "user"}:
        role = "user"
    elif role in {"ai", "assistant"}:
        role = "assistant"
    extra = payload.get("additional_kwargs")
    kwargs = dict(extra) if isinstance(extra, Mapping) else {}
    content = payload.get("content", message.get("content", ""))
    return role, content, kwargs


def _is_attachment_path_hint_text(text: str) -> bool:
    stripped = text.strip()
    if not stripped:
        return False
    first = stripped.split("\n", 1)[0].strip()
    return first.startswith("[Attachment] ") or first.startswith("[附件] ")


def _strip_attachment_hints_from_text(text: str) -> str:
    parts = re.split(r"\n\n+", text)
    kept = [part for part in parts if part.strip() and not _is_attachment_path_hint_text(part)]
    return "\n\n".join(kept).strip()


def _parse_image_ref_json_text(text: str) -> bool:
    stripped = text.strip()
    if not stripped.startswith("{") or "image_url" not in stripped:
        return False
    try:
        parsed = json.loads(stripped)
    except json.JSONDecodeError:
        return False
    if not isinstance(parsed, dict):
        return False
    if str(parsed.get("type") or "").lower() != "image_url":
        return False
    if str(parsed.get("workspace_path") or "").strip():
        return True
    url_field = parsed.get("image_url")
    url = ""
    if isinstance(url_field, dict):
        url = str(url_field.get("url") or "")
    elif isinstance(url_field, str):
        url = url_field
    return url.startswith("data:") or url.startswith("workspace://")


def _clean_visible_text(text: str) -> str:
    cleaned = strip_thinking(_clean_surrogates(text))
    cleaned = _DATA_URI_RE.sub(" ", cleaned)
    if "image_url" in cleaned:
        kept: list[str] = []
        dropped = False
        for part in cleaned.split("\n"):
            if _parse_image_ref_json_text(part):
                dropped = True
                continue
            kept.append(part)
        if dropped:
            cleaned = re.sub(r"\n{3,}", "\n\n", "\n".join(kept)).strip()
    cleaned = _strip_attachment_hints_from_text(cleaned)
    if cleaned.strip().lower() in _EMPTY_IMAGE_SENTINELS:
        return ""
    if _OFFLOAD_PLACEHOLDER_RE.match(cleaned):
        return ""
    return cleaned.strip()


def _texts_from_content(content: Any) -> list[str]:
    if isinstance(content, str):
        text = _clean_visible_text(content)
        return [text] if text else []
    if not isinstance(content, list):
        return []
    parts: list[str] = []
    for block in content:
        if isinstance(block, str):
            text = _clean_visible_text(block)
            if text:
                parts.append(text)
            continue
        if not isinstance(block, Mapping):
            continue
        btype = str(block.get("type") or "").lower()
        if btype in _SKIP_BLOCK_TYPES:
            continue
        if btype in {"", "text"}:
            raw = str(block.get("text") or "")
            if _OFFLOAD_PLACEHOLDER_RE.match(raw):
                continue
            text = _clean_visible_text(raw)
            if text:
                parts.append(text)
    return parts


def extract_searchable_message_text(message: Mapping[str, Any]) -> str:
    """Return public user/assistant text, excluding hidden and synthetic noise."""
    extra = message.get("additional_kwargs")
    if isinstance(extra, Mapping) and extra.get("lc_source") == "read_file_media":
        return ""
    data = message.get("data")
    if isinstance(data, Mapping):
        nested = data.get("additional_kwargs")
        if isinstance(nested, Mapping) and nested.get("lc_source") == "read_file_media":
            return ""
    role, content, _kwargs = _unwrap_message(message)
    if role not in _VISIBLE_ROLES:
        return ""
    return "\n".join(_texts_from_content(content)).strip()
