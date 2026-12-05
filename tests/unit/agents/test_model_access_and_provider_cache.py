"""Targeted tests for PR 5B: #2938 (AUTO/multimodal model group access) and #1950/#1900 (stale _thread_models)."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from octop.infra.agents.manager import AgentManager
from octop.infra.agents.providers.store import AutoRouteCandidate, ProviderStore
from octop.infra.agents.providers.turn_access import (
    canonicalize_model_ref_for_grants,
    filter_auto_route_candidates,
    turn_model_access,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.process.processor import GlobalProcessor


def test_resolve_fallback_model_ref_skips_disallowed_candidates_for_user() -> None:
    """#2938: resolve_fallback_model_ref must skip models forbidden by user-group grants."""
    mgr = AgentManager.__new__(AgentManager)
    mgr._repos = MagicMock()
    mgr._repos.settings_repo.get_active_model.return_value = ("OpenAI", "gpt-4o")
    mgr._model_health = MagicMock()
    mgr._model_health.is_routable.return_value = True
    mgr._providers = MagicMock()
    mgr._providers.is_model_ref_usable.return_value = True
    mgr._providers.list_auto_route_candidates.return_value = [
        AutoRouteCandidate(ref="OpenAI/gpt-4o", max_input_tokens=128_000),
        AutoRouteCandidate(ref="DeepSeek/deepseek-chat", max_input_tokens=64_000),
    ]
    mgr.model_ref_allowed_for_user = (  # type: ignore[method-assign]
        lambda uid, ref: ref == "DeepSeek/deepseek-chat"
    )

    assert mgr.resolve_fallback_model_ref(user_id=7) == "DeepSeek/deepseek-chat"


def test_canonicalize_model_ref_and_zero_uid_in_turn_access() -> None:
    """#2938: Provider casing mismatch canonicalizes to stored ProviderRow.name; uid<=0 non-admin denied."""
    repos = SimpleNamespace(
        provider_repo=SimpleNamespace(
            get_by_name=lambda n: None,
            list_all=lambda: [SimpleNamespace(name="OpenAI")],
        )
    )
    assert canonicalize_model_ref_for_grants(repos, "openai/gpt-4o") == "OpenAI/gpt-4o"

    candidates = [AutoRouteCandidate(ref="OpenAI/gpt-4o", max_input_tokens=128_000)]
    with turn_model_access(0, is_admin=False):
        assert filter_auto_route_candidates(candidates, repos=repos) == []


def test_processor_multimodal_upgrade_and_zero_access_denial() -> None:
    """#2938: Multimodal upgrade respects user grants; zero allowed models raises FORBIDDEN."""
    row_restricted = SimpleNamespace(
        name="OpenAI",
        api_key="sk-1",
        get_models=lambda: [{"id": "gpt-4o", "input": ["text", "image"]}],
    )
    row_allowed = SimpleNamespace(
        name="Anthropic",
        api_key="sk-2",
        get_models=lambda: [{"id": "claude-3-5", "input": ["text", "image"]}],
    )
    row_text = SimpleNamespace(
        name="DeepSeek",
        api_key="sk-3",
        get_models=lambda: [{"id": "deepseek-chat", "input": ["text"]}],
    )

    provider_repo = MagicMock()
    provider_repo.get_by_name.side_effect = lambda name: {
        "OpenAI": row_restricted,
        "Anthropic": row_allowed,
        "DeepSeek": row_text,
    }.get(name)

    store = ProviderStore(provider_repo)
    store.iter_usable_rows = lambda: [row_restricted, row_allowed, row_text]  # type: ignore[method-assign]

    upgraded = store.resolve_model_for_multimodal_turn(
        "DeepSeek/deepseek-chat",
        needs_multimodal=True,
        allowed=lambda ref: not ref.startswith("OpenAI/"),
    )
    assert upgraded == "Anthropic/claude-3-5"

    # GlobalProcessor raises FORBIDDEN when catalog has models but user has access to none.
    proc = GlobalProcessor.__new__(GlobalProcessor)
    proc._agent_manager = MagicMock()
    proc._agent_manager.providers = store
    proc._agent_manager.get_thread_model.return_value = None
    proc._agent_manager.resolve_fallback_model_ref.return_value = None
    proc._agent_manager.model_ref_allowed_for_user.return_value = False
    proc._agent_manager.is_auto_route_model_available.return_value = True
    proc._thread_registry = MagicMock()
    proc._thread_registry.get_thread.return_value = None
    proc._agent_repo = MagicMock()
    proc._agent_repo.get.return_value = None
    proc._user_repo = MagicMock()
    proc._user_repo.get.return_value = None

    with pytest.raises(OctopError) as exc_info:
        proc._resolve_harness_model_route(
            "agent_1",
            "thr_1",
            meta=None,
            needs_multimodal=False,
            user_id=7,
        )
    assert exc_info.value.code == ErrorCode.FORBIDDEN


@pytest.mark.asyncio
async def test_on_provider_changed_prunes_stale_thread_models_and_get_thread_model_validates(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """#1950/#1900: Disabling/deleting a provider clears _thread_models on all live agents."""
    live_agent = SimpleNamespace(
        _thread_models={
            "thr_stale": "DisabledProv/m1",
            "thr_valid": "KeepProv/m2",
        }
    )
    entry = SimpleNamespace(agent_id="unrelated_agent", agent=live_agent)

    harness_mgr = MagicMock()
    harness_mgr.shared_factory = MagicMock()
    harness_mgr.list_agents.return_value = [entry]
    harness_mgr.get_thread_model.side_effect = lambda aid, tid: live_agent._thread_models.get(tid)
    harness_mgr.clear_thread_model.side_effect = lambda aid, tid: live_agent._thread_models.pop(
        tid, None
    )

    mgr = AgentManager.__new__(AgentManager)
    mgr._harness_manager = harness_mgr
    mgr._host_models = MagicMock()
    mgr._providers = MagicMock()
    mgr._providers.build_harness_configs.return_value = {}
    mgr._providers.is_model_ref_usable.side_effect = lambda ref: ref == "KeepProv/m2"
    mgr._provider_reload_impact_ids = MagicMock(return_value=[])  # type: ignore[method-assign]
    mgr._reload_agents = AsyncMock()  # type: ignore[method-assign]

    monkeypatch.setattr(
        "octop.infra.agents.manager.sync_providers_to_harness",
        lambda *a, **kw: None,
    )

    await mgr.on_provider_changed(provider_name="DisabledProv")
    assert "thr_stale" not in live_agent._thread_models
    assert live_agent._thread_models["thr_valid"] == "KeepProv/m2"

    # Also test lazy eviction inside get_thread_model if a stale entry remained.
    live_agent._thread_models["thr_ghost"] = "DeletedProv/old"
    assert mgr.get_thread_model("unrelated_agent", "thr_ghost") is None
    assert "thr_ghost" not in live_agent._thread_models
    assert mgr.get_thread_model("unrelated_agent", "thr_valid") == "KeepProv/m2"
