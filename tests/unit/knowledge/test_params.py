"""Unit tests for knowledge advanced indexing/retrieval settings."""

from __future__ import annotations

import pytest

from octop.infra.knowledge import params


def test_advanced_settings_use_defaults_when_unset() -> None:
    assert params.get_advanced_settings(lambda _key: None) == {
        "chunk_size": params.DEFAULT_CHUNK_SIZE,
        "chunk_overlap": params.DEFAULT_CHUNK_OVERLAP,
        "retrieval_k": params.DEFAULT_RETRIEVAL_K,
        "context_char_budget": params.DEFAULT_CONTEXT_CHAR_BUDGET,
    }


def test_advanced_settings_persist_and_reject_invalid_overlap() -> None:
    values: dict[str, str] = {}

    params.set_advanced_settings(
        values.get,
        values.__setitem__,
        chunk_size=1000,
        chunk_overlap=200,
        retrieval_k=5,
        context_char_budget=4000,
    )
    assert params.get_advanced_settings(values.get) == {
        "chunk_size": 1000,
        "chunk_overlap": 200,
        "retrieval_k": 5,
        "context_char_budget": 4000,
    }

    with pytest.raises(ValueError, match="chunk_overlap"):
        params.set_advanced_settings(
            values.get, values.__setitem__, chunk_size=100, chunk_overlap=100
        )


def test_capability_includes_advanced_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.infra.knowledge import gate

    monkeypatch.setattr(gate, "local_embedding_deps_available", lambda: True)
    monkeypatch.setattr(gate, "is_model_downloaded", lambda _model: False)

    capability = gate.get_capability(lambda _key: None)

    assert capability["chunk_size"] == params.DEFAULT_CHUNK_SIZE
    assert capability["chunk_overlap"] == params.DEFAULT_CHUNK_OVERLAP
    assert capability["retrieval_k"] == params.DEFAULT_RETRIEVAL_K
    assert capability["context_char_budget"] == params.DEFAULT_CONTEXT_CHAR_BUDGET


def test_validate_kb_config_accepts_layered_fields_and_rejects_invalid() -> None:
    normalized = params.validate_kb_config(
        {
            "preset": "strict_qa",
            "index": {
                "pdf_parse_mode": "force_ocr",
                "chunk_size": 1200,
                "chunk_overlap": 150,
            },
            "query": {
                "retrieval_mode": "vector",
                "retrieval_k": 5,
                "context_char_budget": 8000,
                "score_threshold": 0.35,
                "rerank_enabled": True,
                "rerank_score_threshold": 0.5,
                "rerank_candidate_k": 25,
                "graph_enabled": False,
                "graph_max_facts": 4,
            },
        }
    )
    assert normalized["preset"] == "strict_qa"
    assert normalized["index"]["pdf_parse_mode"] == "force_ocr"
    assert normalized["query"]["score_threshold"] == 0.35
    assert normalized["query"]["graph_enabled"] is False

    # Unknown keys rejected
    with pytest.raises(ValueError, match="unknown config keys"):
        params.validate_kb_config({"bogus": 1})
    with pytest.raises(ValueError, match="unknown config.query keys"):
        params.validate_kb_config({"query": {"unknown_knob": 1}})
    # Invalid pdf_parse_mode
    with pytest.raises(ValueError, match="pdf_parse_mode"):
        params.validate_kb_config({"index": {"pdf_parse_mode": "magic"}})
    # Overlap >= chunk_size
    with pytest.raises(ValueError, match="chunk_overlap"):
        params.validate_kb_config({"index": {"chunk_size": 200, "chunk_overlap": 200}})
    # Bool rejected for int/float
    with pytest.raises(ValueError, match="retrieval_k"):
        params.validate_kb_config({"query": {"retrieval_k": True}})
    with pytest.raises(ValueError, match="score_threshold"):
        params.validate_kb_config({"query": {"score_threshold": 1.5}})
    # rerank_candidate_k < retrieval_k
    with pytest.raises(ValueError, match="rerank_candidate_k"):
        params.validate_kb_config({"query": {"retrieval_k": 10, "rerank_candidate_k": 5}})


@pytest.mark.parametrize("mode", ["vector", "keyword", "hybrid"])
def test_retrieval_mode_survives_validation_storage_and_overrides(mode: str) -> None:
    config = {"query": {"retrieval_mode": mode}}
    assert params.validate_kb_config(config) == config
    assert params.resolve_kb_config({}.get, params.dump_kb_config(config)).retrieval_mode == mode
    assert params.resolve_kb_config({}.get, overrides=config).retrieval_mode == mode


def test_retrieval_mode_defaults_to_vector_and_rejects_unknown_modes() -> None:
    assert params.resolve_kb_config({}.get).retrieval_mode == "vector"
    with pytest.raises(ValueError, match="retrieval_mode"):
        params.validate_kb_config({"query": {"retrieval_mode": "unknown"}})


def test_resolve_kb_config_merges_global_kb_and_overrides() -> None:
    global_settings = {
        "knowledge_chunk_size": "1000",
        "knowledge_chunk_overlap": "100",
        "knowledge_retrieval_k": "6",
        "knowledge_context_char_budget": "5000",
    }
    kb_json = params.dump_kb_config(
        {
            "preset": "strict_qa",
            "index": {"pdf_parse_mode": "text_only", "chunk_size": 600},
            "query": {"score_threshold": 0.4, "rerank_enabled": False},
        }
    )
    resolved = params.resolve_kb_config(
        global_settings.get,
        kb_json,
        overrides={"query": {"score_threshold": 0.6, "retrieval_k": 3}},
    )
    assert resolved.preset == "strict_qa"
    assert resolved.pdf_parse_mode == "text_only"
    assert resolved.chunk_size == 600
    assert resolved.chunk_overlap == 100
    assert resolved.retrieval_k == 3
    assert resolved.context_char_budget == 5000
    assert resolved.score_threshold == 0.6
    assert resolved.rerank_enabled is False
    assert resolved.graph_max_facts == params.DEFAULT_GRAPH_MAX_FACTS
