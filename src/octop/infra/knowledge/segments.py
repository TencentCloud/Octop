"""Semantic groups shared by indexing, retrieval and graph extraction."""

from __future__ import annotations

import json
import math
import re
from collections.abc import Sequence
from dataclasses import dataclass

from octop.infra.knowledge.chunk import MAX_GROUP_CHARS, Unit


def _similarity(left: Sequence[float], right: Sequence[float]) -> float:
    if len(left) != len(right):
        raise ValueError("inconsistent embedding dimensions")
    norms = math.hypot(*left) * math.hypot(*right)
    if not math.isfinite(norms):
        raise ValueError("embedding values must be finite")
    # A zero vector supplies no evidence for a topic change.
    return math.sumprod(left, right) / norms if norms else 1.0


def group_metadata(
    text: str, parts: Sequence[Unit], vectors: Sequence[Sequence[float]], model: str
) -> list[dict[str, object]]:
    """Derive groups from the exact vectors written to the index, once per import."""
    if len(parts) != len(vectors):
        raise ValueError("one embedding required per unit")
    threshold = 0.55 if model.lower().endswith("bge-small-zh-v1.5") else 0.25
    rows: list[dict[str, object]] = []
    first = count = 0
    for i, part in enumerate(parts):
        end = part.start + len(part.text)
        reason = ""
        if i == 0:
            reason = "document"
        elif part.boundary in {"start", "item"}:
            reason = "section" if part.boundary == "start" else "item"
        elif end - parts[first].start > MAX_GROUP_CHARS:
            reason = "limit"
        elif part.boundary == "compare" and _similarity(vectors[i - 1], vectors[i]) < threshold:
            reason = "topic"
        meta: dict[str, object] = {"offset": part.start}
        if reason:
            first = i
            count += 1
            meta["reason"] = reason
            if part.section:
                meta["section"] = part.section
        else:
            prev_end = parts[i - 1].start + len(parts[i - 1].text)
            if prev_end > part.start:
                meta["overlap"] = prev_end - part.start
            elif prev_end < part.start:
                meta["gap"] = text[prev_end : part.start]
        meta["semantic_group"] = first
        rows.append(meta)
    if rows:
        rows[0]["group_count"] = count
    return rows


def _metadata(value: object) -> dict[str, object]:
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return {}
    return value if isinstance(value, dict) else {}


def group_start(ordinal: int, metadata: dict[str, object]) -> int:
    """Rows without a semantic plan retain their original chunk identity."""
    first = metadata.get("semantic_group")
    return first if type(first) is int and 0 <= first <= ordinal else ordinal


def graph_counts(rows: Sequence[tuple[str, object]]) -> dict[str, int]:
    counts = {}
    for doc_id, raw in rows:
        count = _metadata(raw).get("group_count")
        if type(count) is int and count > 0:
            counts[doc_id] = count
    return counts


def join_group(rows: Sequence[tuple[int, str, dict[str, object]]]) -> str:
    """Assemble one group in source order, including the original whitespace."""
    parts = []
    for ordinal, text, meta in rows:
        gap = meta.get("gap", "")
        overlap = meta.get("overlap", 0)
        if ordinal == group_start(ordinal, meta):
            parts.append(text)
            continue
        if isinstance(gap, str) and gap.isspace():
            parts.append(gap)
        skip = overlap if type(overlap) is int and 0 <= overlap < len(text) else 0
        parts.append(text[skip:])
    return "".join(parts)


@dataclass(frozen=True)
class GraphPassages:
    chunks: list[tuple[int, str]]
    units: dict[int, str]
    members: dict[int, list[int]]
    starts: dict[int, int]
    headers: dict[int, dict[str, object]]

    def source_ordinal(self, ordinal: int, name: str) -> int:
        """Anchor facts to the base unit mentioning the entity, even after edits."""
        members = self.members[ordinal]
        for i in members:
            if name.casefold() in self.units[i].casefold():
                return i
        return members[0]

    def excerpt(self, ordinal: int, name: str, limit: int) -> str | None:
        text = self.units.get(ordinal)
        if text is None:
            return None
        match = re.search(re.escape(name), text, re.IGNORECASE)
        start = max(0, match.end() - limit) if match else 0
        return text[start : start + limit]


def graph_passages(rows: Sequence[tuple[int, str, object]]) -> GraphPassages:
    """Use only persisted boundaries. No model or current settings are needed."""
    grouped: dict[int, list[tuple[int, str, dict[str, object]]]] = {}
    starts = {}
    for ordinal, text, raw in rows:
        meta = _metadata(raw)
        first = group_start(ordinal, meta)
        starts[ordinal] = first
        grouped.setdefault(first, []).append((ordinal, text, meta))
    chunks = [(first, join_group(group)) for first, group in grouped.items()]
    members = {first: [i for i, _, _ in group] for first, group in grouped.items()}
    headers = {first: group[0][2] for first, group in grouped.items()}
    return GraphPassages(chunks, {i: t for i, t, _ in rows}, members, starts, headers)
