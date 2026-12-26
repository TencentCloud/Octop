"""Tests for Octop's prompt-caching import guard and Windows SDK preload."""

from __future__ import annotations

import importlib
import sys
import types
from types import SimpleNamespace
from typing import Any

import deepagents.graph as deepagents_graph
import deepagents.middleware._prompt_caching as prompt_caching
import pytest
from langchain.agents.middleware.types import AgentMiddleware

from octop.infra.agents.manager import _preload_windows_provider_sdks
from octop.infra.agents.middleware.lazy_prompt_caching import install_lazy_prompt_caching


@pytest.fixture(autouse=True)
def _restore_prompt_caching_factories():
    saved_bedrock = prompt_caching._create_bedrock_prompt_caching_middleware
    saved_fireworks = prompt_caching._create_fireworks_prompt_caching_middleware
    prompt_caching._create_bedrock_prompt_caching_middleware = getattr(
        saved_bedrock, "_octop_original", saved_bedrock
    )
    prompt_caching._create_fireworks_prompt_caching_middleware = getattr(
        saved_fireworks, "_octop_original", saved_fireworks
    )
    try:
        yield
    finally:
        prompt_caching._create_bedrock_prompt_caching_middleware = saved_bedrock
        prompt_caching._create_fireworks_prompt_caching_middleware = saved_fireworks


def test_install_lazy_prompt_caching_is_idempotent():
    orig_bedrock = getattr(
        prompt_caching._create_bedrock_prompt_caching_middleware,
        "_octop_original",
        prompt_caching._create_bedrock_prompt_caching_middleware,
    )
    orig_fireworks = getattr(
        prompt_caching._create_fireworks_prompt_caching_middleware,
        "_octop_original",
        prompt_caching._create_fireworks_prompt_caching_middleware,
    )
    prompt_caching._create_bedrock_prompt_caching_middleware = orig_bedrock
    prompt_caching._create_fireworks_prompt_caching_middleware = orig_fireworks

    install_lazy_prompt_caching()
    first_bedrock = prompt_caching._create_bedrock_prompt_caching_middleware
    first_fireworks = prompt_caching._create_fireworks_prompt_caching_middleware

    install_lazy_prompt_caching()
    assert prompt_caching._create_bedrock_prompt_caching_middleware is first_bedrock
    assert prompt_caching._create_fireworks_prompt_caching_middleware is first_fireworks
    assert getattr(first_bedrock, "_octop_lazy_prompt_caching", False) is True
    assert getattr(first_fireworks, "_octop_lazy_prompt_caching", False) is True
    assert first_bedrock._octop_original is orig_bedrock  # type: ignore[attr-defined]
    assert first_fireworks._octop_original is orig_fireworks  # type: ignore[attr-defined]


def test_append_prompt_caching_middleware_skips_unloaded_providers(monkeypatch):
    calls: list[str] = []
    real_import_module = importlib.import_module

    def spy_import_module(name: str, package: str | None = None) -> Any:
        calls.append(name)
        if name.startswith(("langchain_aws", "langchain_fireworks")):
            raise AssertionError(f"unexpected eager import: {name}")
        return real_import_module(name, package)

    monkeypatch.setattr(importlib, "import_module", spy_import_module)
    monkeypatch.delitem(sys.modules, "langchain_aws", raising=False)
    monkeypatch.delitem(sys.modules, "langchain_aws.chat_models", raising=False)
    monkeypatch.delitem(sys.modules, "langchain_fireworks", raising=False)
    monkeypatch.delitem(sys.modules, "langchain_fireworks.chat_models", raising=False)

    install_lazy_prompt_caching()
    middlewares: list[AgentMiddleware[Any, Any]] = []
    deepagents_graph.append_prompt_caching_middleware(middlewares)

    assert [m.name for m in middlewares] == ["AnthropicPromptCachingMiddleware"]
    assert not any(name.startswith(("langchain_aws", "langchain_fireworks")) for name in calls)
    assert "langchain_aws" not in sys.modules
    assert "langchain_fireworks" not in sys.modules


def test_bedrock_factory_delegates_when_chat_models_loaded(monkeypatch):
    class FakeBedrockMiddleware(AgentMiddleware[Any, Any]):
        @property
        def name(self) -> str:
            return "BedrockPromptCachingMiddleware"

    sentinel = FakeBedrockMiddleware()
    calls: list[bool] = []

    def fake_original() -> AgentMiddleware[Any, Any]:
        calls.append(True)
        return sentinel

    prompt_caching._create_bedrock_prompt_caching_middleware = fake_original
    monkeypatch.setitem(
        sys.modules,
        "langchain_aws.chat_models",
        types.ModuleType("langchain_aws.chat_models"),
    )
    monkeypatch.delitem(sys.modules, "langchain_fireworks.chat_models", raising=False)

    install_lazy_prompt_caching()
    middlewares: list[AgentMiddleware[Any, Any]] = []
    deepagents_graph.append_prompt_caching_middleware(middlewares)

    assert calls == [True]
    assert [m.name for m in middlewares] == [
        "AnthropicPromptCachingMiddleware",
        "BedrockPromptCachingMiddleware",
    ]
    assert middlewares[1] is sentinel


@pytest.mark.parametrize("platform", ["darwin", "linux"])
def test_preload_windows_provider_sdks_noop_outside_windows(monkeypatch, platform: str) -> None:
    def fail_import(name: str, package: str | None = None) -> Any:
        raise AssertionError(f"unexpected import {name} on {platform}")

    monkeypatch.setattr(importlib, "import_module", fail_import)
    providers = [SimpleNamespace(protocol="openai"), SimpleNamespace(protocol="anthropic")]

    assert _preload_windows_provider_sdks(providers, platform=platform) == []


def test_preload_windows_provider_sdks_dedups_and_handles_errors(monkeypatch) -> None:
    calls: list[str] = []

    def fake_import(name: str, package: str | None = None) -> Any:
        calls.append(name)
        if name == "langchain_anthropic":
            raise ImportError("missing anthropic")
        return object()

    monkeypatch.setattr(importlib, "import_module", fake_import)
    monkeypatch.delitem(sys.modules, "langchain_openai", raising=False)
    monkeypatch.delitem(sys.modules, "langchain_anthropic", raising=False)

    providers = [
        SimpleNamespace(protocol="openai"),
        SimpleNamespace(protocol="OPENAI_RESPONSES"),
        SimpleNamespace(protocol="unknown"),
        SimpleNamespace(protocol=123),
        SimpleNamespace(protocol="anthropic"),
    ]
    loaded = _preload_windows_provider_sdks(providers, platform="win32")

    assert calls == ["langchain_openai", "langchain_anthropic"]
    assert loaded == ["langchain_openai"]


def test_preload_windows_provider_sdks_skips_loaded_and_non_iterable(monkeypatch) -> None:
    calls: list[str] = []
    monkeypatch.setattr(
        importlib,
        "import_module",
        lambda name, package=None: calls.append(name) or object(),
    )
    monkeypatch.setitem(sys.modules, "langchain_openai", object())  # type: ignore[arg-type]

    assert _preload_windows_provider_sdks(object(), platform="win32") == []
    assert (
        _preload_windows_provider_sdks(
            [SimpleNamespace(protocol="openai")],
            platform="win32",
        )
        == []
    )
    assert calls == []
