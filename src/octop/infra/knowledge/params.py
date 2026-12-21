"""Instance-wide and per-knowledge-base indexing and retrieval parameters."""

from __future__ import annotations

import json
import math
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any

DEFAULT_CHUNK_SIZE = 800
DEFAULT_CHUNK_OVERLAP = 120
DEFAULT_RETRIEVAL_K = 8
DEFAULT_CONTEXT_CHAR_BUDGET = 6000
DEFAULT_PDF_PARSE_MODE = "auto_per_page"
DEFAULT_RETRIEVAL_MODE = "vector"
DEFAULT_SCORE_THRESHOLD = 0.0
DEFAULT_RERANK_SCORE_THRESHOLD = 0.0
DEFAULT_GRAPH_MAX_FACTS = 8

PDF_PARSE_MODES = frozenset({"auto_per_page", "text_only", "force_ocr"})
RETRIEVAL_MODES = frozenset({"vector", "keyword", "hybrid"})
KB_CONFIG_PRESETS = frozenset({"general", "strict_qa", "scanned_docs", "custom"})

KB_PRESET_CONFIGS: dict[str, dict[str, Any]] = {
    "general": {
        "preset": "general",
        "index": {"pdf_parse_mode": "auto_per_page"},
        "query": {
            "retrieval_mode": "vector",
            "score_threshold": 0.0,
            "rerank_score_threshold": 0.0,
        },
    },
    "strict_qa": {
        "preset": "strict_qa",
        "index": {"pdf_parse_mode": "auto_per_page"},
        "query": {
            "retrieval_mode": "vector",
            "score_threshold": 0.35,
            "rerank_enabled": True,
            "rerank_score_threshold": 0.5,
        },
    },
    "scanned_docs": {
        "preset": "scanned_docs",
        "index": {"pdf_parse_mode": "force_ocr"},
        "query": {
            "retrieval_mode": "vector",
            "score_threshold": 0.0,
            "rerank_score_threshold": 0.0,
        },
    },
}

_CHUNK_SIZE_KEY = "knowledge_chunk_size"
_CHUNK_OVERLAP_KEY = "knowledge_chunk_overlap"
_RETRIEVAL_K_KEY = "knowledge_retrieval_k"
_CONTEXT_CHAR_BUDGET_KEY = "knowledge_context_char_budget"

_MIN_CHUNK_SIZE = 100
_MAX_CHUNK_SIZE = 8000
_MIN_RETRIEVAL_K = 1
_MAX_RETRIEVAL_K = 20
_MIN_CONTEXT_CHAR_BUDGET = 500
_MAX_CONTEXT_CHAR_BUDGET = 50_000
_MIN_RERANK_CANDIDATE_K = 1
_MAX_RERANK_CANDIDATE_K = 100
_MIN_GRAPH_MAX_FACTS = 0
_MAX_GRAPH_MAX_FACTS = 32

_TOP_LEVEL_KEYS = frozenset({"preset", "index", "query"})
_INDEX_KEYS = frozenset({"pdf_parse_mode", "chunk_size", "chunk_overlap"})
_QUERY_KEYS = frozenset(
    {
        "retrieval_mode",
        "retrieval_k",
        "context_char_budget",
        "score_threshold",
        "rerank_enabled",
        "rerank_score_threshold",
        "rerank_candidate_k",
        "graph_enabled",
        "graph_max_facts",
    }
)

SettingsGet = Callable[[str], str | None]
SettingsSet = Callable[[str, str], None]


@dataclass(frozen=True)
class ResolvedKnowledgeConfig:
    """Effective indexing and retrieval configuration for one knowledge base."""

    preset: str
    pdf_parse_mode: str
    chunk_size: int
    chunk_overlap: int
    retrieval_mode: str
    retrieval_k: int
    context_char_budget: int
    score_threshold: float
    rerank_enabled: bool | None
    rerank_score_threshold: float
    rerank_candidate_k: int | None
    graph_enabled: bool | None
    graph_max_facts: int

    def to_dict(self) -> dict[str, Any]:
        return {
            "preset": self.preset,
            "index": {
                "pdf_parse_mode": self.pdf_parse_mode,
                "chunk_size": self.chunk_size,
                "chunk_overlap": self.chunk_overlap,
            },
            "query": {
                "retrieval_mode": self.retrieval_mode,
                "retrieval_k": self.retrieval_k,
                "context_char_budget": self.context_char_budget,
                "score_threshold": self.score_threshold,
                "rerank_enabled": self.rerank_enabled,
                "rerank_score_threshold": self.rerank_score_threshold,
                "rerank_candidate_k": self.rerank_candidate_k,
                "graph_enabled": self.graph_enabled,
                "graph_max_facts": self.graph_max_facts,
            },
        }


def _as_int(value: str | None, *, default: int, minimum: int, maximum: int) -> int:
    """Parse a stored integer setting; invalid or out-of-range values use *default*."""
    if value is None or not str(value).strip():
        return default
    try:
        parsed = int(str(value).strip())
    except ValueError:
        return default
    if parsed < minimum or parsed > maximum:
        return default
    return parsed


def _validate_chunk_window(size: int, overlap: int) -> None:
    if size < _MIN_CHUNK_SIZE or size > _MAX_CHUNK_SIZE:
        raise ValueError(f"chunk_size must be between {_MIN_CHUNK_SIZE} and {_MAX_CHUNK_SIZE}")
    if overlap < 0 or overlap >= size:
        raise ValueError("chunk_overlap must be non-negative and smaller than chunk_size")


def _validate_optional_int(value: Any, *, name: str, minimum: int, maximum: int) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{name} must be an integer")
    if value < minimum or value > maximum:
        raise ValueError(f"{name} must be between {minimum} and {maximum}")
    return value


def _validate_optional_float(
    value: Any, *, name: str, minimum: float, maximum: float
) -> float | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{name} must be a number")
    parsed = float(value)
    if not math.isfinite(parsed) or parsed < minimum or parsed > maximum:
        raise ValueError(f"{name} must be between {minimum} and {maximum}")
    return round(parsed, 6)


def _validate_optional_bool(value: Any, *, name: str) -> bool | None:
    if value is None:
        return None
    if not isinstance(value, bool):
        raise ValueError(f"{name} must be a boolean")
    return value


def parse_kb_config_json(raw: str | None) -> dict[str, Any]:
    """Safely decode persisted ``knowledge_bases.config_json`` into a dict."""
    if not raw or not str(raw).strip():
        return {}
    try:
        decoded = json.loads(raw)
    except (TypeError, json.JSONDecodeError):
        return {}
    return decoded if isinstance(decoded, dict) else {}


def validate_kb_config(raw: Mapping[str, Any] | None) -> dict[str, Any]:
    """Validate and normalize a per-knowledge-base configuration payload."""
    if raw is None:
        return {}
    if not isinstance(raw, Mapping):
        raise ValueError("config must be a JSON object")
    unknown_top = set(raw.keys()) - _TOP_LEVEL_KEYS
    if unknown_top:
        raise ValueError(f"unknown config keys: {', '.join(sorted(str(k) for k in unknown_top))}")

    normalized: dict[str, Any] = {}
    if "preset" in raw and raw["preset"] is not None:
        preset = raw["preset"]
        if not isinstance(preset, str) or preset not in KB_CONFIG_PRESETS:
            raise ValueError(f"preset must be one of {sorted(KB_CONFIG_PRESETS)}")
        normalized["preset"] = preset

    if "index" in raw and raw["index"] is not None:
        index_raw = raw["index"]
        if not isinstance(index_raw, Mapping):
            raise ValueError("config.index must be an object")
        unknown_index = set(index_raw.keys()) - _INDEX_KEYS
        if unknown_index:
            raise ValueError(
                f"unknown config.index keys: {', '.join(sorted(str(k) for k in unknown_index))}"
            )
        index_out: dict[str, Any] = {}
        if "pdf_parse_mode" in index_raw and index_raw["pdf_parse_mode"] is not None:
            mode = index_raw["pdf_parse_mode"]
            if not isinstance(mode, str) or mode not in PDF_PARSE_MODES:
                raise ValueError(f"pdf_parse_mode must be one of {sorted(PDF_PARSE_MODES)}")
            index_out["pdf_parse_mode"] = mode
        chunk_size = _validate_optional_int(
            index_raw.get("chunk_size"),
            name="chunk_size",
            minimum=_MIN_CHUNK_SIZE,
            maximum=_MAX_CHUNK_SIZE,
        )
        if chunk_size is not None:
            index_out["chunk_size"] = chunk_size
        chunk_overlap = _validate_optional_int(
            index_raw.get("chunk_overlap"),
            name="chunk_overlap",
            minimum=0,
            maximum=_MAX_CHUNK_SIZE - 1,
        )
        if chunk_overlap is not None:
            index_out["chunk_overlap"] = chunk_overlap
        if chunk_size is not None and chunk_overlap is not None:
            _validate_chunk_window(chunk_size, chunk_overlap)
        if index_out:
            normalized["index"] = index_out

    if "query" in raw and raw["query"] is not None:
        query_raw = raw["query"]
        if not isinstance(query_raw, Mapping):
            raise ValueError("config.query must be an object")
        unknown_query = set(query_raw.keys()) - _QUERY_KEYS
        if unknown_query:
            raise ValueError(
                f"unknown config.query keys: {', '.join(sorted(str(k) for k in unknown_query))}"
            )
        query_out: dict[str, Any] = {}
        if "retrieval_mode" in query_raw and query_raw["retrieval_mode"] is not None:
            mode = query_raw["retrieval_mode"]
            if not isinstance(mode, str) or mode not in RETRIEVAL_MODES:
                raise ValueError(f"retrieval_mode must be one of {sorted(RETRIEVAL_MODES)}")
            query_out["retrieval_mode"] = mode
        retrieval_k = _validate_optional_int(
            query_raw.get("retrieval_k"),
            name="retrieval_k",
            minimum=_MIN_RETRIEVAL_K,
            maximum=_MAX_RETRIEVAL_K,
        )
        if retrieval_k is not None:
            query_out["retrieval_k"] = retrieval_k
        budget = _validate_optional_int(
            query_raw.get("context_char_budget"),
            name="context_char_budget",
            minimum=_MIN_CONTEXT_CHAR_BUDGET,
            maximum=_MAX_CONTEXT_CHAR_BUDGET,
        )
        if budget is not None:
            query_out["context_char_budget"] = budget
        score_threshold = _validate_optional_float(
            query_raw.get("score_threshold"),
            name="score_threshold",
            minimum=0.0,
            maximum=1.0,
        )
        if score_threshold is not None:
            query_out["score_threshold"] = score_threshold
        rerank_enabled = _validate_optional_bool(
            query_raw.get("rerank_enabled"), name="rerank_enabled"
        )
        if rerank_enabled is not None:
            query_out["rerank_enabled"] = rerank_enabled
        rerank_threshold = _validate_optional_float(
            query_raw.get("rerank_score_threshold"),
            name="rerank_score_threshold",
            minimum=0.0,
            maximum=1.0,
        )
        if rerank_threshold is not None:
            query_out["rerank_score_threshold"] = rerank_threshold
        candidate_k = _validate_optional_int(
            query_raw.get("rerank_candidate_k"),
            name="rerank_candidate_k",
            minimum=_MIN_RERANK_CANDIDATE_K,
            maximum=_MAX_RERANK_CANDIDATE_K,
        )
        if candidate_k is not None:
            if retrieval_k is not None and candidate_k < retrieval_k:
                raise ValueError("rerank_candidate_k must be greater than or equal to retrieval_k")
            query_out["rerank_candidate_k"] = candidate_k
        graph_enabled = _validate_optional_bool(
            query_raw.get("graph_enabled"), name="graph_enabled"
        )
        if graph_enabled is not None:
            query_out["graph_enabled"] = graph_enabled
        graph_max_facts = _validate_optional_int(
            query_raw.get("graph_max_facts"),
            name="graph_max_facts",
            minimum=_MIN_GRAPH_MAX_FACTS,
            maximum=_MAX_GRAPH_MAX_FACTS,
        )
        if graph_max_facts is not None:
            query_out["graph_max_facts"] = graph_max_facts
        if query_out:
            normalized["query"] = query_out

    return normalized


def validate_kb_query_override(raw: Mapping[str, Any] | None) -> dict[str, Any]:
    """Validate a flat hit-test query override and return the normalized query fields.

    Unknown keys and out-of-range values raise ``ValueError``, the same rules as
    ``validate_kb_config`` for the ``query`` section.
    """
    if raw is None:
        return {}
    normalized = validate_kb_config({"query": raw})
    query = normalized.get("query")
    return dict(query) if isinstance(query, dict) else {}


def dump_kb_config(raw: Mapping[str, Any] | None) -> str:
    """Validate and serialize a per-KB config into compact JSON."""
    normalized = validate_kb_config(raw)
    return json.dumps(normalized, ensure_ascii=False, separators=(",", ":"))


def _merge_config_layers(
    base: Mapping[str, Any] | None, overrides: Mapping[str, Any] | None
) -> dict[str, Any]:
    merged: dict[str, Any] = {}
    base_dict = dict(base) if isinstance(base, Mapping) else {}
    override_dict = dict(overrides) if isinstance(overrides, Mapping) else {}
    if "preset" in base_dict:
        merged["preset"] = base_dict["preset"]
    if "preset" in override_dict and override_dict["preset"] is not None:
        merged["preset"] = override_dict["preset"]

    for section in ("index", "query"):
        section_merged: dict[str, Any] = {}
        base_sec = base_dict.get(section)
        if isinstance(base_sec, Mapping):
            section_merged.update({k: v for k, v in base_sec.items() if v is not None})
        override_sec = override_dict.get(section)
        if isinstance(override_sec, Mapping):
            section_merged.update({k: v for k, v in override_sec.items() if v is not None})
        if section_merged:
            merged[section] = section_merged
    return merged


def resolve_kb_config(
    settings_get: SettingsGet,
    kb_config: Mapping[str, Any] | str | None = None,
    overrides: Mapping[str, Any] | None = None,
) -> ResolvedKnowledgeConfig:
    """Resolve effective config across global defaults -> KB config -> request overrides."""
    defaults = get_advanced_settings(settings_get)
    kb_dict = parse_kb_config_json(kb_config) if isinstance(kb_config, str) else kb_config
    # Validate explicit overrides strictly; tolerate legacy/partial persisted KB JSON gracefully.
    validated_overrides = validate_kb_config(overrides) if overrides is not None else {}
    try:
        validated_kb = validate_kb_config(kb_dict) if kb_dict is not None else {}
    except ValueError:
        validated_kb = {}
    merged = _merge_config_layers(validated_kb, validated_overrides)
    index_cfg = merged.get("index", {})
    query_cfg = merged.get("query", {})

    chunk_size = int(index_cfg.get("chunk_size", defaults["chunk_size"]))
    raw_overlap = index_cfg.get("chunk_overlap")
    if raw_overlap is None:
        chunk_overlap = min(defaults["chunk_overlap"], chunk_size - 1) if chunk_size > 1 else 0
    else:
        chunk_overlap = int(raw_overlap)
        if chunk_overlap >= chunk_size:
            chunk_overlap = max(chunk_size - 1, 0)

    retrieval_k = int(query_cfg.get("retrieval_k", defaults["retrieval_k"]))
    raw_candidate_k = query_cfg.get("rerank_candidate_k")
    candidate_k = max(int(raw_candidate_k), retrieval_k) if raw_candidate_k is not None else None

    return ResolvedKnowledgeConfig(
        preset=str(merged.get("preset", "general")),
        pdf_parse_mode=str(index_cfg.get("pdf_parse_mode", DEFAULT_PDF_PARSE_MODE)),
        chunk_size=chunk_size,
        chunk_overlap=chunk_overlap,
        retrieval_mode=str(query_cfg.get("retrieval_mode", DEFAULT_RETRIEVAL_MODE)),
        retrieval_k=retrieval_k,
        context_char_budget=int(
            query_cfg.get("context_char_budget", defaults["context_char_budget"])
        ),
        score_threshold=float(query_cfg.get("score_threshold", DEFAULT_SCORE_THRESHOLD)),
        rerank_enabled=query_cfg.get("rerank_enabled"),
        rerank_score_threshold=float(
            query_cfg.get("rerank_score_threshold", DEFAULT_RERANK_SCORE_THRESHOLD)
        ),
        rerank_candidate_k=candidate_k,
        graph_enabled=query_cfg.get("graph_enabled"),
        graph_max_facts=int(query_cfg.get("graph_max_facts", DEFAULT_GRAPH_MAX_FACTS)),
    )


def get_advanced_settings(settings_get: SettingsGet) -> dict[str, int]:
    """Return resolved indexing/retrieval knobs (missing values use defaults)."""
    size = _as_int(
        settings_get(_CHUNK_SIZE_KEY),
        default=DEFAULT_CHUNK_SIZE,
        minimum=_MIN_CHUNK_SIZE,
        maximum=_MAX_CHUNK_SIZE,
    )
    overlap = _as_int(
        settings_get(_CHUNK_OVERLAP_KEY),
        default=DEFAULT_CHUNK_OVERLAP,
        minimum=0,
        maximum=max(size - 1, 0),
    )
    if overlap >= size:
        overlap = min(DEFAULT_CHUNK_OVERLAP, size - 1) if size > 1 else 0
    return {
        "chunk_size": size,
        "chunk_overlap": overlap,
        "retrieval_k": _as_int(
            settings_get(_RETRIEVAL_K_KEY),
            default=DEFAULT_RETRIEVAL_K,
            minimum=_MIN_RETRIEVAL_K,
            maximum=_MAX_RETRIEVAL_K,
        ),
        "context_char_budget": _as_int(
            settings_get(_CONTEXT_CHAR_BUDGET_KEY),
            default=DEFAULT_CONTEXT_CHAR_BUDGET,
            minimum=_MIN_CONTEXT_CHAR_BUDGET,
            maximum=_MAX_CONTEXT_CHAR_BUDGET,
        ),
    }


def set_advanced_settings(
    settings_get: SettingsGet,
    settings_set: SettingsSet,
    *,
    chunk_size: int | None = None,
    chunk_overlap: int | None = None,
    retrieval_k: int | None = None,
    context_char_budget: int | None = None,
) -> None:
    """Persist provided advanced settings; omitted fields stay unchanged."""
    current = get_advanced_settings(settings_get)
    next_size = current["chunk_size"] if chunk_size is None else int(chunk_size)
    next_overlap = current["chunk_overlap"] if chunk_overlap is None else int(chunk_overlap)
    if chunk_size is not None or chunk_overlap is not None:
        _validate_chunk_window(next_size, next_overlap)
        if chunk_size is not None:
            settings_set(_CHUNK_SIZE_KEY, str(next_size))
        if chunk_overlap is not None:
            settings_set(_CHUNK_OVERLAP_KEY, str(next_overlap))
    if retrieval_k is not None:
        value = int(retrieval_k)
        if value < _MIN_RETRIEVAL_K or value > _MAX_RETRIEVAL_K:
            raise ValueError(
                f"retrieval_k must be between {_MIN_RETRIEVAL_K} and {_MAX_RETRIEVAL_K}"
            )
        settings_set(_RETRIEVAL_K_KEY, str(value))
    if context_char_budget is not None:
        value = int(context_char_budget)
        if value < _MIN_CONTEXT_CHAR_BUDGET or value > _MAX_CONTEXT_CHAR_BUDGET:
            raise ValueError(
                "context_char_budget must be between "
                f"{_MIN_CONTEXT_CHAR_BUDGET} and {_MAX_CONTEXT_CHAR_BUDGET}"
            )
        settings_set(_CONTEXT_CHAR_BUDGET_KEY, str(value))
