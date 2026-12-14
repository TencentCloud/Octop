"""Structure-aware passages for graph extraction, independent of retrieval windows."""

from __future__ import annotations

import json
import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass

# Keep the extraction prompt bounded: the model returns at most 15 entities
# and 20 relations. Never join sections simply to fill the budget.
_MAX_CHARS = 1200
_PLAN = "graph_v1"
_HEADING = re.compile(r"#{1,6}(?:\s|$)|第[一二三四五六七八九十百零〇\d]+[章节篇](?:\s|$)")
_FENCE = re.compile(r"~{3,}|`{3,}")
_SENTENCE = re.compile(r"""[。！？!?]+[”’"」』]*|\.(?=\s|$)""")


def _blocks(text: str) -> Iterator[tuple[int, int, bool]]:
    """Yield paragraphs, fenced code and headings with their source offsets."""
    start = offset = 0
    fence = ""
    heading = False
    in_section = False
    for line in text.splitlines(keepends=True):
        body = line.strip()
        end = offset + len(line)
        if fence:
            if body.startswith(fence) and not body.strip(fence[0]):
                yield start, end, False
                fence = ""
                start = end
        else:
            marker = _FENCE.match(body)
            title = bool(_HEADING.match(body))
            if not body or marker or title:
                if start < offset:
                    yield start, offset, heading
                start = offset if body else end
                # Keep top-level sections stable. Short subsections under one
                # parent can share a call, but a document using only deeper
                # headings still gets section boundaries.
                major = title and not body.startswith("###")
                heading = major or (title and not in_section)
                in_section = in_section or major
                if marker:
                    fence = marker.group()
        offset = end
    if start < offset:
        yield start, offset, heading


def _split_long(text: str, start: int, end: int) -> Iterator[tuple[int, int]]:
    """Prefer complete rows/lines, then sentences, then a bounded hard split."""
    while end - start > _MAX_CHARS:
        limit = start + _MAX_CHARS
        cut = text.rfind("\n", start, limit) + 1
        # Keep a short heading with the beginning of an overlong line.
        if cut <= start or (cut - start < 100 and text.find("\n", cut, cut + _MAX_CHARS) < 0):
            boundary = cut
            cut = limit
            for match in _SENTENCE.finditer(text, max(start, boundary), limit):
                cut = match.end()
        yield start, cut
        start = cut
    if start < end:
        yield start, end


def segments(text: str) -> Iterator[tuple[int, str]]:
    """Pack short paragraphs within a section. Offsets refer to the stripped input."""
    start = end = 0
    for left, right, heading in _blocks(text):
        while right > left and text[right - 1].isspace():
            right -= 1
        if start < end and (heading or right - start > _MAX_CHARS):
            yield start, text[start:end]
            start = end = left
        if right - left > _MAX_CHARS:
            for a, b in _split_long(text, left, right):
                if text[a:b].strip():
                    yield a, text[a:b]
            start = end = right
        else:
            if start == end:
                start = left
            end = right
    if start < end:
        yield start, text[start:end]


def graph_metadata(text: str, stride: int) -> dict[str, object]:
    """Store only the indexing stride and graph total on the first window."""
    return {_PLAN: [stride, sum(1 for _ in segments(text.strip()))]}


def _plan(metadata: object) -> tuple[int, int] | None:
    # SQLite returns JSON text, pgvector returns decoded JSONB.
    if isinstance(metadata, str):
        try:
            metadata = json.loads(metadata)
        except ValueError:
            return None
    value = metadata.get(_PLAN) if isinstance(metadata, dict) else None
    if isinstance(value, list) and len(value) == 2:
        stride, count = value
        if type(stride) is int and type(count) is int and stride > 0 and count > 0:
            return stride, count
    return None


def graph_counts(rows: Sequence[tuple[str, object]]) -> dict[str, int]:
    """Legacy documents without a plan still use their vector chunk count."""
    return {doc: plan[1] for doc, meta in rows if (plan := _plan(meta))}


@dataclass(frozen=True)
class GraphPassages:
    chunks: list[tuple[int, str]]
    windows: dict[int, str]
    starts: tuple[int, ...] = ()
    stride: int = 0

    def source_ordinal(self, ordinal: int, name: str) -> int:
        """Cite the original vector window containing the mention, even on a cache hit."""
        if not self.stride:
            return ordinal
        passage = self.chunks[ordinal][1]
        position = passage.find(name)
        if position < 0:
            match = re.search(re.escape(name), passage, re.IGNORECASE)
            position = match.start() if match else 0
        return min((self.starts[ordinal] + position) // self.stride, len(self.windows) - 1)

    def excerpt(self, ordinal: int, name: str, limit: int) -> str | None:
        """Show the mention even when it crosses a window or falls beyond the preview."""
        window = self.windows.get(ordinal)
        if window is None:
            return None
        text = window
        if self.stride and ordinal + 1 in self.windows:
            overlap = len(window) - self.stride
            text += self.windows[ordinal + 1][overlap : overlap + len(name) - 1]
        match = re.search(re.escape(name), text, re.IGNORECASE)
        if not match:
            return window[:limit]
        start = max(0, match.end() - limit)
        return text[start : min(start + limit, max(len(window), match.end()))]


def graph_passages(rows: Sequence[tuple[int, str, object]]) -> GraphPassages:
    """Recover the indexed text exactly. Never guess overlap from repeated words."""
    windows = {ordinal: window for ordinal, window, _ in rows}
    plan = _plan(rows[0][2]) if rows else None
    if plan:
        stride, count = plan
        width = len(rows[0][1])
        if all(
            ordinal == i
            and (i == len(rows) - 1 or stride <= width == len(window))
            and (i == 0 or window.startswith(rows[i - 1][1][stride:]))
            for i, (ordinal, window, _) in enumerate(rows)
        ):
            text = "".join(window[:stride] for _, window, _ in rows[:-1]) + rows[-1][1]
            parts = list(segments(text))
            if len(parts) == count:
                return GraphPassages(
                    [(i, part) for i, (_, part) in enumerate(parts)],
                    windows,
                    tuple(start for start, _ in parts),
                    stride,
                )
    return GraphPassages(list(windows.items()), windows)
