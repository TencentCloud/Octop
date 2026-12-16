"""Build bounded structural units for both vector search and graph extraction."""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Literal

# Keep the extraction prompt bounded: the model returns at most 15 entities
# and 20 relations. Never join sections simply to fill the budget.
MAX_GROUP_CHARS = 1200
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


def chunk_text(text: str, *, size: int = 800, overlap: int = 120) -> list[str]:
    """Return the base texts used for embedding."""
    return [unit.text for unit in units(text, size=size, overlap=overlap)]


def _windows(content: str, size: int, overlap: int) -> Iterator[tuple[int, str]]:
    start = 0
    while len(content) - start > size:
        limit = start + size
        # Prefer natural boundaries. Avoid tiny fragments on either side.
        lower = start + size // 2
        cut = content.rfind("\n", lower, limit) + 1
        if not cut:
            for match in _SENTENCE.finditer(content, lower, limit):
                cut = match.end()
        if cut:
            yield start, content[start:cut]
            start = cut
        else:
            yield start, content[start:limit]
            start = limit - overlap
    if start < len(content):
        yield start, content[start:]


@dataclass(frozen=True)
class Unit:
    start: int
    text: str
    # The first unit in a section always starts a group. Only prose boundaries
    # are scored. Windows inside the same long block stay together if they fit.
    boundary: Literal["start", "compare", "continue"]


def _prose(body: str) -> bool:
    if _HEADING.match(body):
        body = body.partition("\n")[2].strip()
    return bool(
        body
        and not _FENCE.match(body)
        and not body.startswith(("|", "![", "- ", "* ", "+ ", "> "))
        and not body.endswith(("：", ":"))
        and not (body.startswith("**") and body.endswith("**"))
        and any(ch.isalnum() for ch in body)
        and not re.match(r"\d+[.)]\s", body)
    )


def units(text: str, *, size: int, overlap: int) -> list[Unit]:
    """Split at section boundaries, topic candidates and the configured size."""
    if size <= 0 or not 0 <= overlap < size:
        raise ValueError("invalid chunk size or overlap")
    width = min(size, MAX_GROUP_CHARS)
    shared = overlap * width // size
    result: list[Unit] = []
    start = end = 0
    previous = False
    boundary: Literal["start", "compare", "continue"] = "start"

    def flush() -> None:
        for offset, part in _windows(text[start:end], width, shared):
            if part.strip():
                result.append(Unit(start + offset, part, "continue" if offset else boundary))

    for left, right, heading in _blocks(text):
        while right > left and text[right - 1].isspace():
            right -= 1
        if left >= right:
            continue
        current = _prose(text[left:right].strip())
        if start < end and (heading or (current and previous) or right - start > width):
            flush()
            start = end = left
            boundary = "start" if heading else ("compare" if current and previous else "continue")
        if start == end:
            start = left
        end = right
        previous = current
    if start < end:
        flush()
    return result
