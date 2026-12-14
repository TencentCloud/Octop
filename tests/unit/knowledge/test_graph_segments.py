"""Graph passage boundaries, recovery from vector windows and original offsets."""

from __future__ import annotations

import json

import pytest

from octop.infra.knowledge.chunk import chunk_text
from octop.infra.knowledge.graph_segments import (
    graph_counts,
    graph_metadata,
    graph_passages,
    segments,
)


def test_sections_pack_paragraphs_and_respect_fenced_examples() -> None:
    first = "# Setup\n\nOne.\n\nTwo.\n\n~~~sh\n# not a title\n\nrun\n~~~"
    second = "## Results\n- first\n- second\n\n| a | b |\n| 1 | 2 |"
    third = "第三章 结论\n结论。"
    text = "\n\n".join([first, second, third])
    assert list(segments(text)) == [(text.index(s), s) for s in (first, second, third)]
    assert list(segments("")) == []


@pytest.mark.parametrize(
    ("unit", "expected"),
    [
        ("甲" * 799 + "。", 800),
        ("x" * 699 + ". ", 700),
        ("| row |" * 100 + "\n", 701),
        ("a" * 801, 1200),
    ],
)
def test_long_passages_prefer_rows_then_sentences_and_bound_unbroken_text(
    unit: str, expected: int
) -> None:
    text = (unit * 4).strip()
    parts = list(segments(text))
    assert len(parts[0][1]) == expected
    assert all(0 < len(part) <= 1200 and text[pos : pos + len(part)] == part for pos, part in parts)
    assert "".join(part for _, part in parts) == text


@pytest.mark.parametrize("overlap", [0, 40, 99])
def test_recover_exact_text_with_repeated_prefixes_and_custom_overlap(overlap: int) -> None:
    text = "   " + "abc" * 160 + " Mercury\n\n## B\nNeptune   "
    windows = chunk_text(text, size=100, overlap=overlap)
    plan = graph_metadata(text, 100 - overlap)
    rows = [(i, window, plan if i == 0 else {}) for i, window in enumerate(windows)]
    passages = graph_passages(rows)
    assert passages.chunks == [(0, "abc" * 160 + " Mercury"), (1, "## B\nNeptune")]
    assert "Mercury" in windows[passages.source_ordinal(0, "MERCURY")]
    ordinal = passages.source_ordinal(1, "Neptune")
    assert "Neptu" in windows[ordinal]
    assert "Neptune" in (passages.excerpt(ordinal, "Neptune", 60) or "")
    assert graph_counts([("pg", plan), ("sqlite", json.dumps(plan)), ("legacy", {})]) == {
        "pg": 2,
        "sqlite": 2,
    }


@pytest.mark.parametrize("meta", [{}, "broken", {"graph_v1": [-1, 1]}, graph_metadata("abc", 2)])
def test_missing_invalid_or_inconsistent_metadata_preserves_original_windows(meta: object) -> None:
    windows = [(0, "abc"), (1, "xyz")]
    passages = graph_passages([(0, "abc", meta), (1, "xyz", {})])
    assert passages.chunks == windows
    assert passages.source_ordinal(1, "xyz") == 1


def test_excerpt_keeps_a_late_mention_in_view() -> None:
    text = "a" * 660 + "中文实体" + "b" * 100
    passages = graph_passages([(0, text, graph_metadata(text, 680))])
    assert passages.excerpt(0, "中文实体", 20) == "a" * 16 + "中文实体"
    assert passages.excerpt(1, "missing", 20) is None


def test_pack_short_subsections_only_inside_a_parent_section() -> None:
    one = "## Access\n\n### Read\nAlice\n\n### Write\nBob"
    two = "## Billing\n\n### Contact\nCarol"
    assert [part for _, part in segments(one + "\n\n" + two)] == [one, two]
    assert len(list(segments("### A\nAlice\n\n### B\nBob"))) == 2


def test_long_line_after_heading_keeps_heading_with_first_sentence() -> None:
    first = "# Heading\n" + "甲" * 900 + "。"
    last = "乙" * 400
    assert [part for _, part in segments(first + last)] == [first, last]
