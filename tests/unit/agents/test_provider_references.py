"""Delete-time scan of every persisted selection that still names a provider."""

from __future__ import annotations

import json
from types import SimpleNamespace

from octop.infra.agents.providers.references import (
    clear_preferred_models_for_provider,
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


def test_enabled_care_model_blocks_delete_and_a_disabled_one_does_not() -> None:
    care = SimpleNamespace(
        list_pinned_model_refs=lambda: [
            ("agt-1", True, "Acme/care"),
            ("agt-2", False, "Acme/off"),
        ]
    )
    refs = collect_provider_references(
        agent_repo=SimpleNamespace(
            list_all=lambda: [
                _agent(name="助手", agent_id="agt-1"),
                _agent(name="停用", agent_id="agt-2"),
            ]
        ),
        settings_repo=_Settings({}),
        thread_repo=SimpleNamespace(list_persisted_model_refs=lambda: []),
        care_repo=care,
        provider_id=4,
        provider_name="Acme",
    )
    assert [ref.kind for ref in refs] == ["care_model"]
    assert refs[0].name == "助手"
    text = provider_in_use_error(refs, locale="zh").details["references"][0]["text"]
    assert "主动关心" in text
    assert "Acme/care" in text


def test_delete_clears_a_preferred_model_and_leaves_other_preferences() -> None:
    kept = json.dumps({"preferred_model": "Other/chat", "timezone": "Asia/Shanghai"})
    matching = json.dumps({"preferred_model": "Acme/Qwen/Qwen3", "timezone": "Asia/Shanghai"})
    rows = [
        SimpleNamespace(id=1, preferences_json=matching, disabled=1),
        SimpleNamespace(id=2, preferences_json=kept, disabled=0),
    ]
    saved: list[tuple[int, str]] = []

    def list_users(*, include_disabled: bool = False) -> list[SimpleNamespace]:
        assert include_disabled is True
        return rows

    clear_preferred_models_for_provider(
        SimpleNamespace(
            list=list_users,
            set_preferences_json=lambda user_id, raw: saved.append((user_id, raw)),
        ),
        "Acme",
    )

    assert [user_id for user_id, _raw in saved] == [1]
    stored = json.loads(saved[0][1])
    assert "preferred_model" not in stored
    assert stored["timezone"] == "Asia/Shanghai"
