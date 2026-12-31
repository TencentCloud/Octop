"""Index-time boundaries, persistence and group scoring."""

from __future__ import annotations

import json

import pytest

from octop.infra.knowledge.chunk import units
from octop.infra.knowledge.index import Hit, rank_groups
from octop.infra.knowledge.segments import graph_counts, graph_passages, group_metadata


def test_boundaries_preserve_sections_fences_lists_and_offsets() -> None:
    text = "  # One\n\nFirst\n\n  Second\n\n~~~py\n# title\n~~~\n\n- foo\n\n## Two\n\nLabel:\n\n- item\n\n| a | b |"
    parts = units(text, size=800, overlap=120)
    assert [p.boundary for p in parts] == ["start", "compare", "start"]
    assert all(text[p.start : p.start + len(p.text)] == p.text for p in parts)
    meta = group_metadata(text, parts, [[1.0]] * 3, "m")
    result = graph_passages([(i, p.text, json.dumps(meta[i])) for i, p in enumerate(parts)])
    assert result.chunks == [(0, text[: text.index("\n\n##")]), (2, text[text.index("## Two") :])]
    assert result.source_ordinal(0, "SECOND") == 1
    assert graph_counts([("pg", meta[0]), ("sqlite", json.dumps(meta[0])), ("legacy", {})]) == {
        "pg": 2,
        "sqlite": 2,
    }


@pytest.mark.parametrize("overlap", [0, 40, 99])
def test_recover_exact_text_with_repeated_prefixes_and_custom_overlap(overlap: int) -> None:
    text = "abc" * 160 + " Mercury\n\n## B\nNeptune"
    parts = units(text, size=100, overlap=overlap)
    meta = group_metadata(text, parts, [[1.0]] * len(parts), "m")
    passages = graph_passages([(i, p.text, meta[i]) for i, p in enumerate(parts)])
    assert all(len(p.text) <= 100 for p in parts)
    assert [t for _, t in passages.chunks] == ["abc" * 160 + " Mercury", "## B\nNeptune"]
    assert "Mercury" in parts[passages.source_ordinal(0, "MERCURY")].text
    assert passages.excerpt(len(parts) - 1, "Neptune", 7) == "Neptune"


@pytest.mark.parametrize(
    "meta",
    [{}, "broken", {"semantic_group": -1}, {"graph_v1": [2, 1]}, {"semantic_group": "not-int"}],
)
def test_old_or_invalid_plans_keep_chunk_identity(meta: object) -> None:
    passages = graph_passages([(0, "abc", meta), (1, "xyz", {})])
    assert passages.chunks == [(0, "abc"), (1, "xyz")]
    assert passages.source_ordinal(1, "xyz") == 1
    assert passages.excerpt(2, "none", 40) is None
    assert graph_counts([("old", meta)]) == {}


def test_bge_threshold_and_hard_section_boundaries() -> None:
    text = "First\n\nSecond\n\n第三章 结论\n结论。"
    parts = units(text, size=800, overlap=120)
    vectors = [[1.0, 0.0], [1.0, 2.0], [1.0, 2.0]]
    assert group_metadata(text, parts, vectors, "BAAI/bge-small-zh-v1.5")[0]["group_count"] == 3
    assert group_metadata(text, parts, vectors, "other")[0]["group_count"] == 2
    with pytest.raises(ValueError, match="dimensions"):
        group_metadata(text, parts, [[1.0], [1.0, 2.0], [1.0]], "m")


@pytest.mark.parametrize(
    "unit", ["甲" * 799 + "。", "x" * 699 + ". ", "| row |" * 100 + "\n", "a" * 801]
)
def test_long_passages_keep_all_content_and_obey_limits(unit: str) -> None:
    text = (unit * 4).strip()
    parts = units(text, size=800, overlap=0)
    assert all(
        0 < len(p.text) <= 800 and text[p.start : p.start + len(p.text)] == p.text for p in parts
    )
    meta = group_metadata(text, parts, [[1.0]] * len(parts), "m")
    result = graph_passages([(i, p.text, meta[i]) for i, p in enumerate(parts)])
    assert all(len(t) <= 1200 for _, t in result.chunks)
    assert "".join(t for _, t in result.chunks).split() == text.split()


def test_pack_short_subsections_only_inside_a_parent_section() -> None:
    one = "## Access\n\n### Read\nAlice\n\n### Write\nBob"
    two = "## Billing\n\n### Contact\nCarol"
    text = one + "\n\n" + two
    parts = units(text, size=800, overlap=120)
    assert [p.boundary for p in parts] == ["start", "compare", "start"]
    meta = group_metadata(text, parts, [[1.0]] * len(parts), "m")
    groups = graph_passages([(i, p.text, meta[i]) for i, p in enumerate(parts)])
    assert [body for _, body in groups.chunks] == [one, two]
    assert len(units("### A\nAlice\n\n### B\nBob", size=800, overlap=120)) == 2


def test_rank_by_best_member_before_top_k_keep_source_and_never_mix_documents() -> None:
    hits = [
        Hit("a:1", "a", 1, "answer", 0.9, {"semantic_group": 0, "gap": "\n\n"}),
        Hit("b:0", "b", 0, "elsewhere", 0.2, {"semantic_group": 0}),
        Hit("a:0", "a", 0, "intro", 0.8, {"semantic_group": 0}),
    ]
    assert [(h.chunk_id, h.text, h.score) for h in rank_groups(hits, 2)] == [
        ("a:1", "intro\n\nanswer", 0.9),
        ("b:0", "elsewhere", 0.2),
    ]


def test_complete_cards_list_operations_and_original_offsets() -> None:
    text = (
        "## Setup\n\n**[Start](https://a.org/start)** Try the app\n\n"
        "**[Configure](https://a.org/config)** Choose a model\n\n"
        "## Usage\n\n1. Open the app.\n"
        "2. Bind [Chat](https://a.org/chat). Schedule [reminders](https://a.org/jobs). "
        "See [Teams](https://a.org/team) and [roles](https://a.org/role).\n"
        "3. Done."
    )
    parts = units(text, size=800, overlap=120)
    assert [p.embedding_text for p in parts] == [
        "Setup Start Try the app",
        "Setup Configure Choose a model",
        "Usage 1. Open the app.",
        "Usage 2. Bind Chat.",
        "Usage Schedule reminders.",
        "Usage See Teams and roles.",
        "Usage 3. Done.",
    ]
    assert all(text[p.start : p.start + len(p.text)] == p.text for p in parts)
    meta = group_metadata(text, parts, [[1.0]] * len(parts), "m")
    plan = graph_passages([(i, p.text, meta[i]) for i, p in enumerate(parts)])
    assert list(plan.members.values()) == [[0], [1], [2], [3, 4, 5], [6]]
    assert plan.chunks[3][1] == text.splitlines()[-2]
    assert plan.headers[3]["reason"] == "item"
    assert plan.headers[3]["section"] == "Usage"
    assert plan.source_ordinal(3, "reminders") == 4


def test_repeated_title_and_caption_stay_in_the_source_only() -> None:
    text = "# Guide: Work together\n\nWork, together\n\nRead this.  \n*Screenshot*"
    parts = units(text, size=800, overlap=120)
    assert [(p.text, p.embedding_text) for p in parts] == [(text, "Read this.")]
    assert (
        units("# Visa\n\nPay\n\nVisa accepted", size=800, overlap=120)[0].embedding_text
        == "Visa Pay"
    )


def test_nested_bullets_and_fenced_code_do_not_create_sibling_items() -> None:
    code = "```md\n1. A\n2. B [test](https://example.org)\n```"
    text = "- Parent\n  - Nested\n- Sibling\n\n" + code
    parts = units(text, size=800, overlap=120)
    assert [p.text for p in parts] == ["- Parent\n  - Nested", "- Sibling", code]
    assert parts[-1].embedding_text == code
