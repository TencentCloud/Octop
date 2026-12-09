"""Delete-time scan of every persisted selection that still names a provider."""

from __future__ import annotations

import json
from types import SimpleNamespace

from octop.infra.agents.providers.references import (
    collect_provider_references,
    provider_in_use_error,
)
from octop.infra.errors import ErrorCode


class _Settings:
    def __init__(self, values: dict[str, str]) -> None:
        self.values = values

    def get(self, key: str) -> str | None:
        return self.values.get(key)

    def get_active_model(self) -> tuple[str, str]:
        raw = self.get("active_model") or ""
        name, _, model = raw.partition("/")
        return name, model


def _agent(
    *,
    name: str,
    agent_id: str,
    default_model: str = "",
    providers: list[str] | None = None,
    memory: dict[str, str] | None = None,
) -> SimpleNamespace:
    config: dict[str, object] = {}
    if providers is not None:
        config["providers"] = providers
    if memory is not None:
        config["memory"] = memory
    return SimpleNamespace(
        name=name,
        agent_id=agent_id,
        default_model=default_model,
        config_json=json.dumps(config),
    )


def test_collects_live_refs_and_ignores_a_disabled_knowledge_slot() -> None:
    agents = [
        _agent(
            name="助手",
            agent_id="agt-1",
            default_model="Acme/Qwen/Qwen3.5-35B-A3B",
            providers=["Acme"],
            memory={"aux_model_mode": "custom", "aux_model": "Acme/helper"},
        ),
        _agent(
            name="旁路",
            agent_id="agt-2",
            default_model="Other/chat",
            memory={"aux_model_mode": "inherit", "aux_model": "Acme/ignored"},
        ),
    ]
    settings = _Settings(
        {
            "active_model": "Acme/Qwen/Qwen3.5-35B-A3B",
            "memory_global_defaults": json.dumps({"aux_model": "Acme/global-helper"}),
            "knowledge_bases_enabled": "true",
            "knowledge_embedding_backend": "remote",
            "knowledge_embedding_provider_id": "4",
            "knowledge_embedding_model": "bge-m3",
            "knowledge_ocr_enabled": "false",
            "knowledge_ocr_backend": "remote",
            "knowledge_ocr_provider_id": "4",
            "knowledge_ocr_model": "ocr-1",
            "knowledge_graph_enabled": "true",
            "knowledge_graph_provider_id": "4",
            "knowledge_graph_model": "Qwen/Qwen3.5-35B-A3B",
            "knowledge_rerank_enabled": "false",
            "knowledge_rerank_provider_id": "4",
            "knowledge_rerank_model": "ranker",
        }
    )
    threads = SimpleNamespace(
        list_persisted_model_refs=lambda: [
            ("th-1", "周会", "Acme/Qwen/Qwen3.5-35B-A3B"),
            ("th-2", None, "Other/chat"),
        ]
    )

    refs = collect_provider_references(
        agent_repo=SimpleNamespace(list_all=lambda: agents),
        settings_repo=settings,
        thread_repo=threads,
        provider_id=4,
        provider_name="Acme",
    )
    kinds = [ref.kind for ref in refs]

    assert kinds == [
        "agent_providers",
        "agent_default_model",
        "aux_model_agent",
        "active_model",
        "aux_model_global",
        "knowledge_embedding",
        "knowledge_graph",
        "thread_model",
    ]
    assert "knowledge_ocr" not in kinds
    assert "knowledge_rerank" not in kinds
    error = provider_in_use_error(refs, locale="zh")
    assert error.code is ErrorCode.PROVIDER_REFERENCED
    texts = [item["text"] for item in error.details["references"]]
    assert any("助手" in text and "默认模型" in text for text in texts)
    assert any("知识库图谱" in text and "Qwen/Qwen3.5-35B-A3B" in text for text in texts)
    assert any("周会" in text for text in texts)
    assert "助手" in error.message


def test_disabled_graph_does_not_block_delete() -> None:
    settings = _Settings(
        {
            "knowledge_graph_enabled": "false",
            "knowledge_graph_provider_id": "4",
            "knowledge_graph_model": "chat-1",
        }
    )
    refs = collect_provider_references(
        agent_repo=SimpleNamespace(list_all=lambda: []),
        settings_repo=settings,
        thread_repo=SimpleNamespace(list_persisted_model_refs=lambda: []),
        provider_id=4,
        provider_name="Acme",
    )
    assert refs == []
