"""Build bounded structural units for both vector search and graph extraction."""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass
from itertools import pairwise
from typing import Literal

# Keep the extraction prompt bounded: the model returns at most 15 entities
# and 20 relations. Never join sections simply to fill the budget.
MAX_GROUP_CHARS = 1200
_HEADING = re.compile(r"#{1,6}(?:\s|$)|第[一二三四五六七八九十百零〇\d]+[章节篇](?:\s|$)")
_FENCE = re.compile(r"(?m)^\s*(?:~{3,}|`{3,})")
_SENTENCE = re.compile(r"""[。！？!?]+[”’"」』]*|\.(?=\s|$)""")


_ITEM = re.compile(r"(?m)^( {0,3})(\d+[.)]|[-*+])[ \t]+(?=\S)")
_LABEL = re.compile(r"^\*\*[^*\n]+\*\*[ \t]+\S")
_LINK = re.compile(r"\[([^\[\]\n]+)\]\(https?://[^()\s]+(?:\([^()\s]*\)[^()\s]*)*\)")
_SENTENCE_END = re.compile(r"[。？！!?]|[.](?=\s|$)")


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
    """Return the original child slices before embedding normalization."""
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
    boundary: Literal["start", "compare", "continue", "item"]
    section: str = ""

    @property
    def embedding_text(self) -> str:
        """Keep citations byte-for-byte in text, but index the visible link labels."""
        if _FENCE.search(self.text):
            return self.text
        title, _, rest = self.text.partition("\n\n")
        tagline, _, prose = rest.partition("\n\n")
        repeated = bool(prose and _repeated_title(title, tagline))
        body = _LINK.sub(r"\1", prose if repeated else self.text)
        body = re.sub(r"(?m)^#{1,6}[ \t]+", "", body)
        body = re.sub(r"\*\*([^*\n]+)\*\*", r"\1", body)
        body = re.sub(r"(?m)  \n\*[^*\n]+\*$", "", body)
        if not repeated and self.section and not body.startswith(self.section):
            body = self.section + " " + body
        return " ".join(body.split()) or self.text


def _repeated_title(title: str, line: str) -> bool:
    """A hero tagline sometimes repeats the page title with different punctuation."""
    if not title.startswith("# ") or not line or len(line) > len(title):
        return False
    words = re.sub(r"\W+", "", line)
    return len(words) >= 6 and re.sub(r"\W+", "", title).endswith(words)


def _heading_only(value: str) -> bool:
    return bool(value and _HEADING.match(value.strip()) and "\n" not in value.strip())


def _item_spans(text: str, left: int, right: int) -> Iterator[tuple[int, int, bool]]:
    """Separate sibling steps, leaving fenced code and nested lists intact."""
    body = text[left:right]
    if _FENCE.match(body.lstrip()):
        yield left, right, False
        return
    markers = list(_ITEM.finditer(body))
    if not markers or (len(markers) == 1 and not markers[0][2][0].isdigit()):
        yield left, right, bool(_LABEL.match(body.lstrip()))
        return
    points = [left + m.start() for m in markers if m[1] == markers[0][1]]
    if points[0] > left:
        yield left, points[0], False
    for i, start in enumerate(points):
        yield start, points[i + 1] if i + 1 < len(points) else right, True


def _operations(body: str) -> Iterator[int]:
    """Start a child at a new linked instruction, never inside a Markdown URL."""
    links = _LINK.finditer(body)
    previous = next(links, None)
    if not previous:
        return
    for link in links:
        cut = 0
        for match in _SENTENCE_END.finditer(body, previous.end(), link.start()):
            cut = match.end()
        if cut:
            yield cut
        previous = link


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
    previous = item = False
    section = ""
    boundary: Literal["start", "compare", "continue", "item"] = "start"

    def flush() -> None:
        body = text[start:end]
        cuts = [0, *_operations(body), len(body)] if item else [0, len(body)]
        for left, right in pairwise(cuts):
            for offset, part in _windows(body[left:right], width, shared):
                if part.strip():
                    result.append(
                        Unit(
                            start + left + offset,
                            part,
                            "continue" if left or offset else boundary,
                            section,
                        )
                    )

    for begin, stop, heading in _blocks(text):
        for left, right, is_item in _item_spans(text, begin, stop):
            while right > left and text[right - 1].isspace():
                right -= 1
            if left >= right:
                continue
            body = text[left:right].strip()
            current = _prose(body)
            # A pending heading belongs to its first item. Later siblings
            # start parents even when their shared vocabulary scores highly.
            titled = heading and left == begin
            split_item = item or (is_item and not _heading_only(text[start:end]))
            if start < end and (
                titled or split_item or (current and previous) or right - start > width
            ):
                flush()
                start = end = left
                if titled:
                    boundary = "start"
                elif split_item:
                    boundary = "item"
                elif current and previous:
                    boundary = "compare"
                else:
                    boundary = "continue"
            if start == end:
                start = left
            if _HEADING.match(body):
                section = body.partition("\n")[0].lstrip("# ").strip()[:120]
            end = right
            previous = current and not _repeated_title(text[start:left].strip(), body)
            item = is_item
    if start < end:
        flush()
    return result
