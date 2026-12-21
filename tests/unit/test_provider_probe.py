"""Unit tests for provider connectivity probe helpers."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from octop.infra.agents.providers.probe import build_probe_chat_model as _build_chat_model
from octop.infra.agents.providers.probe import probe_provider_row


def test_build_chat_model_includes_provider_id_and_model_name() -> None:
    row = SimpleNamespace(
        name="HAI",
        kind="openai",
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        get_models=lambda: [
            {
                "id": "MiniMax-M2.7",
                "name": "MiniMax-M2.7",
                "api_mode": "responses",
            }
        ],
    )

    with patch("octop_harness.llm.factory.build_chat_model") as mock_build:
        mock_build.return_value = object()
        _build_chat_model(row, model_id="MiniMax-M2.7")

    provider, model = mock_build.call_args[0]
    assert provider.id == "HAI"
    assert provider.name == "HAI"
    assert model.id == "MiniMax-M2.7"
    assert model.name == "MiniMax-M2.7"
    assert provider.stream_usage is False
    assert model.api_mode == "responses"


def test_build_codex_probe_uses_stateless_responses() -> None:
    row = SimpleNamespace(
        name="openai-codex",
        kind="openai",
        base_url="https://api.openai.com/v1",
        api_key="test-access-token",
        extra_json='{"auth_mode": "chatgpt_plan"}',
        get_models=lambda: [{"id": "gpt-5.6-luna", "name": "GPT-5.6-LUNA"}],
    )

    chat = _build_chat_model(row, model_id="gpt-5.6-luna")
    payload = chat._get_request_payload([("human", "ping")])

    assert payload["store"] is False
    assert payload["stream"] is True
    assert chat.use_previous_response_id is False


@pytest.mark.asyncio
async def test_fetch_models_supports_chatgpt_plan_catalog() -> None:
    from octop.infra.agents.providers.probe import fetch_openai_compatible_models

    fake_resp = SimpleNamespace(
        status_code=200,
        text="",
        json=lambda: {
            "models": [
                {"slug": "gpt-6.2-sol", "display_name": "GPT-6.2 Sol", "visibility": "list"},
                {"slug": "hidden", "display_name": "Hidden", "visibility": "hide"},
                {"slug": "gpt-5.4", "display_name": "GPT-5.4", "visibility": "list"},
            ]
        },
    )

    class _FakeClient:
        async def __aenter__(self) -> _FakeClient:
            return self

        async def __aexit__(self, *args: object) -> None:
            return None

        async def get(self, url: str, headers: dict[str, str]) -> Any:
            assert url == "https://api.openai.com/v1/models"
            assert headers == {"Authorization": "Bearer oauth-token"}
            return fake_resp

    with patch(
        "octop.infra.agents.providers.model_discovery.httpx.AsyncClient",
        return_value=_FakeClient(),
    ):
        result = await fetch_openai_compatible_models(
            base_url="https://api.openai.com/v1",
            api_key="oauth-token",
            provider_name="openai-codex",
            extra={"auth_mode": "chatgpt_plan"},
        )
    assert result == {
        "ok": True,
        "models": [
            {"id": "gpt-6.2-sol", "name": "GPT-6.2 Sol"},
            {"id": "gpt-5.4", "name": "GPT-5.4"},
        ],
    }


def test_build_chat_model_allows_probe_api_mode_override() -> None:
    row = SimpleNamespace(
        name="relay",
        kind="openai",
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        get_models=lambda: [{"id": "gpt-X", "api_mode": "chat_completions"}],
    )

    with patch("octop_harness.llm.factory.build_chat_model") as mock_build:
        mock_build.return_value = object()
        _build_chat_model(row, model_id="gpt-X", api_mode="responses")

    assert mock_build.call_args.args[1].api_mode == "responses"


def test_build_chat_model_allows_probe_api_fallback_override() -> None:
    row = SimpleNamespace(
        name="relay",
        kind="openai",
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        get_models=lambda: [{"id": "gpt-X", "api_mode": "responses"}],
    )

    with patch("octop_harness.llm.factory.build_chat_model") as mock_build:
        mock_build.return_value = object()
        _build_chat_model(
            row,
            model_id="gpt-X",
            api_mode="responses",
            api_fallback="chat_completions",
        )

    assert mock_build.call_args.args[1].api_fallback == "chat_completions"


def _embedding_row(**overrides: Any) -> SimpleNamespace:
    models = overrides.pop(
        "models",
        [{"id": "text-embedding-3-small", "name": "embed", "embedding": True}],
    )
    data = {
        "name": "openai",
        "kind": "openai",
        "base_url": "https://api.example.com/v1/",
        "api_key": "sk-test",
        "extra_json": None,
        "get_models": lambda: models,
    }
    data.update(overrides)
    return SimpleNamespace(**data)


def _mock_async_client(*, post: AsyncMock) -> AsyncMock:
    mock_client = AsyncMock()
    mock_client.post = post
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)
    return mock_client


def _rerank_row(**overrides: Any) -> SimpleNamespace:
    models = overrides.pop(
        "models",
        [{"id": "bge-reranker-v2-m3", "name": "bge-reranker-v2-m3", "task": "rerank"}],
    )
    data = {
        "name": "bge-reranker",
        "kind": "openai",
        "base_url": "https://api.example.com/v1/",
        "api_key": "sk-test",
        "extra_json": None,
        "get_models": lambda: models,
    }
    data.update(overrides)
    return SimpleNamespace(**data)


@pytest.mark.asyncio
async def test_embedding_probe_posts_embeddings_endpoint() -> None:
    request = httpx.Request("POST", "https://api.example.com/v1/embeddings")
    response = httpx.Response(200, json={"data": [{"embedding": [0.1, 0.2]}]}, request=request)
    post = AsyncMock(return_value=response)
    with (
        patch(
            "octop.infra.agents.providers.probe.httpx.AsyncClient",
            return_value=_mock_async_client(post=post),
        ),
        patch("octop.infra.agents.providers.probe.build_probe_chat_model") as chat,
    ):
        result = await probe_provider_row(_embedding_row(), model_id="text-embedding-3-small")

    assert result["ok"] is True
    assert isinstance(result["latency_ms"], int)
    chat.assert_not_called()
    args, kwargs = post.await_args
    assert args[0] == "https://api.example.com/v1/embeddings"
    assert kwargs["headers"]["Authorization"] == "Bearer sk-test"
    assert kwargs["json"] == {"model": "text-embedding-3-small", "input": ["ping"]}


@pytest.mark.asyncio
async def test_embedding_probe_honors_explicit_flag_without_saved_model() -> None:
    request = httpx.Request("POST", "https://api.openai.com/v1/embeddings")
    response = httpx.Response(200, json={"data": [{"embedding": [1.0]}]}, request=request)
    post = AsyncMock(return_value=response)
    row = SimpleNamespace(
        name="draft",
        kind="openai",
        base_url=None,
        api_key="sk-test",
        extra_json=None,
        get_models=lambda: [{"id": "embed-1", "name": "embed-1"}],
    )
    with patch(
        "octop.infra.agents.providers.probe.httpx.AsyncClient",
        return_value=_mock_async_client(post=post),
    ):
        result = await probe_provider_row(row, model_id="embed-1", embedding=True)

    assert result["ok"] is True
    assert post.await_args.args[0] == "https://api.openai.com/v1/embeddings"


@pytest.mark.asyncio
async def test_embedding_probe_reports_http_error() -> None:
    request = httpx.Request("POST", "https://api.example.com/v1/embeddings")
    response = httpx.Response(401, json={"error": {"message": "bad key"}}, request=request)
    post = AsyncMock(return_value=response)
    with patch(
        "octop.infra.agents.providers.probe.httpx.AsyncClient",
        return_value=_mock_async_client(post=post),
    ):
        result = await probe_provider_row(_embedding_row())

    assert result["ok"] is False
    assert "API key" in result["error"]
    assert "401" not in result["error"]


@pytest.mark.asyncio
async def test_chat_probe_maps_insufficient_balance() -> None:
    row = SimpleNamespace(
        name="HAI",
        kind="openai",
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        extra_json=None,
        get_models=lambda: [{"id": "gpt-4o-mini", "name": "gpt-4o-mini"}],
    )
    fake = AsyncMock()
    fake.ainvoke = AsyncMock(
        side_effect=RuntimeError(
            "Error code: 402 - {'error': {'message': 'Insufficient Balance', "
            "'type': 'unknown_error', 'param': None, 'code': 'invalid_request_error'}}"
        )
    )
    with patch(
        "octop.infra.agents.providers.probe.build_probe_chat_model",
        return_value=fake,
    ):
        result = await probe_provider_row(row, model_id="gpt-4o-mini", locale="zh")

    assert result["ok"] is False
    assert "余额" in result["error"] or "额度" in result["error"]
    assert "402" not in result["error"]
    assert "Insufficient Balance" not in result["error"]


@pytest.mark.asyncio
async def test_embedding_probe_reports_empty_404_with_url() -> None:
    request = httpx.Request("POST", "https://api.model.haihub.cn/v1/embeddings")
    response = httpx.Response(404, text="", request=request)
    post = AsyncMock(return_value=response)
    row = _embedding_row(
        name="HAI",
        base_url="https://api.model.haihub.cn/v1",
        models=[{"id": "bge-large-zh-v1.5", "name": "bge", "embedding": True}],
    )
    with patch(
        "octop.infra.agents.providers.probe.httpx.AsyncClient",
        return_value=_mock_async_client(post=post),
    ):
        result = await probe_provider_row(row, model_id="bge-large-zh-v1.5")

    assert result["ok"] is False
    assert result["error"] == "HTTP 404 POST https://api.model.haihub.cn/v1/embeddings"


@pytest.mark.asyncio
async def test_chat_probe_skips_embeddings_endpoint() -> None:
    row = SimpleNamespace(
        name="HAI",
        kind="openai",
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        extra_json=None,
        get_models=lambda: [{"id": "gpt-4o-mini", "name": "gpt-4o-mini"}],
    )
    fake = AsyncMock()
    fake.ainvoke = AsyncMock(return_value=SimpleNamespace(content="pong"))
    with (
        patch(
            "octop.infra.agents.providers.probe.build_probe_chat_model",
            return_value=fake,
        ),
        patch("octop.infra.agents.providers.probe.httpx.AsyncClient") as client,
    ):
        result = await probe_provider_row(row, model_id="gpt-4o-mini")

    assert result["ok"] is True
    client.assert_not_called()
    fake.ainvoke.assert_awaited_once()


@pytest.mark.asyncio
async def test_chat_probe_reports_when_protocol_fallback_was_used() -> None:
    row = SimpleNamespace(
        name="relay",
        kind="openai",
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        extra_json=None,
        get_models=lambda: [
            {
                "id": "gpt-X",
                "name": "gpt-X",
                "api_mode": "responses",
                "api_fallback": "chat_completions",
            }
        ],
    )
    fake = AsyncMock()
    fake.ainvoke = AsyncMock(
        return_value=SimpleNamespace(
            content="pong",
            response_metadata={"api_fallback": "chat_completions"},
        )
    )
    with patch(
        "octop.infra.agents.providers.probe.build_probe_chat_model",
        return_value=fake,
    ):
        result = await probe_provider_row(row, model_id="gpt-X")

    assert result["ok"] is True
    assert result["fallback_used"] is True
    assert result["api_mode_used"] == "chat_completions"


@pytest.mark.asyncio
async def test_chat_probe_empty_exception_message_returns_type_name(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Bare TimeoutError() has str==''; must not blank the UI / logs (#766)."""
    from octop.infra.agents.providers import probe as probe_mod

    row = SimpleNamespace(
        name="Agnes AI",
        kind="openai",
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        extra_json=None,
        get_models=lambda: [{"id": "gpt-4o-mini", "name": "gpt-4o-mini"}],
    )
    fake = AsyncMock()
    fake.ainvoke = AsyncMock(side_effect=TimeoutError())
    with (
        patch(
            "octop.infra.agents.providers.probe.build_probe_chat_model",
            return_value=fake,
        ),
        caplog.at_level("INFO", logger=probe_mod.__name__),
    ):
        result = await probe_provider_row(row, model_id="gpt-4o-mini", locale="zh")

    assert result["ok"] is False
    assert result["error"] == "TimeoutError"
    assert any(
        "provider probe failed for Agnes AI" in r.message and "TimeoutError" in r.message
        for r in caplog.records
    )


@pytest.mark.asyncio
async def test_chat_probe_empty_exception_with_cause_includes_root_type() -> None:
    row = SimpleNamespace(
        name="HAI",
        kind="openai",
        base_url="https://api.example.com/v1",
        api_key="sk-test",
        extra_json=None,
        get_models=lambda: [{"id": "gpt-4o-mini", "name": "gpt-4o-mini"}],
    )
    wrapped = RuntimeError()
    wrapped.__cause__ = ConnectionError()
    fake = AsyncMock()
    fake.ainvoke = AsyncMock(side_effect=wrapped)
    with patch(
        "octop.infra.agents.providers.probe.build_probe_chat_model",
        return_value=fake,
    ):
        result = await probe_provider_row(row, model_id="gpt-4o-mini")

    assert result["ok"] is False
    assert result["error"] == "RuntimeError <- ConnectionError"


@pytest.mark.asyncio
async def test_embedding_probe_empty_exception_message_returns_type_name() -> None:
    post = AsyncMock(side_effect=OSError())
    with patch(
        "octop.infra.agents.providers.probe.httpx.AsyncClient",
        return_value=_mock_async_client(post=post),
    ):
        result = await probe_provider_row(_embedding_row(), locale="en")

    assert result["ok"] is False
    assert result["error"] == "OSError"


@pytest.mark.asyncio
async def test_rerank_probe_posts_rerank_endpoint() -> None:
    request = httpx.Request("POST", "https://api.example.com/v1/rerank")
    response = httpx.Response(
        200,
        json={"results": [{"index": 0, "relevance_score": 0.9}]},
        request=request,
    )
    post = AsyncMock(return_value=response)
    with (
        patch(
            "octop.infra.agents.providers.probe.httpx.AsyncClient",
            return_value=_mock_async_client(post=post),
        ),
        patch("octop.infra.agents.providers.probe.build_probe_chat_model") as chat,
    ):
        result = await probe_provider_row(_rerank_row(), model_id="bge-reranker-v2-m3")

    assert result["ok"] is True
    assert isinstance(result["latency_ms"], int)
    chat.assert_not_called()
    args, kwargs = post.await_args
    assert args[0] == "https://api.example.com/v1/rerank"
    assert kwargs["headers"]["Authorization"] == "Bearer sk-test"
    assert kwargs["json"]["model"] == "bge-reranker-v2-m3"
    assert kwargs["json"]["query"]
    assert kwargs["json"]["documents"]


@pytest.mark.asyncio
async def test_rerank_probe_wins_over_explicit_embedding_flag() -> None:
    # Regression: dashboards pass embedding=true for models under an
    # embedding-purpose provider; a rerank model must still be probed via
    # POST /rerank, never POST /embeddings (which rerankers do not serve).
    request = httpx.Request("POST", "https://api.example.com/v1/rerank")
    response = httpx.Response(
        200,
        json={"results": [{"index": 0, "relevance_score": 0.1}]},
        request=request,
    )
    post = AsyncMock(return_value=response)
    with patch(
        "octop.infra.agents.providers.probe.httpx.AsyncClient",
        return_value=_mock_async_client(post=post),
    ):
        result = await probe_provider_row(
            _rerank_row(), model_id="bge-reranker-v2-m3", embedding=True
        )

    assert result["ok"] is True
    assert post.await_args.args[0] == "https://api.example.com/v1/rerank"


@pytest.mark.asyncio
async def test_rerank_probe_reports_http_error() -> None:
    request = httpx.Request("POST", "https://api.example.com/v1/rerank")
    response = httpx.Response(404, text='{"detail":"Not Found"}', request=request)
    post = AsyncMock(return_value=response)
    with patch(
        "octop.infra.agents.providers.probe.httpx.AsyncClient",
        return_value=_mock_async_client(post=post),
    ):
        result = await probe_provider_row(_rerank_row(), model_id="bge-reranker-v2-m3")

    assert result["ok"] is False
    assert "404" in result["error"]
    assert "/rerank" in result["error"]


@pytest.mark.asyncio
async def test_rerank_probe_rejects_payload_without_scores() -> None:
    request = httpx.Request("POST", "https://api.example.com/v1/rerank")
    response = httpx.Response(200, json={"results": []}, request=request)
    post = AsyncMock(return_value=response)
    with patch(
        "octop.infra.agents.providers.probe.httpx.AsyncClient",
        return_value=_mock_async_client(post=post),
    ):
        result = await probe_provider_row(_rerank_row(), model_id="bge-reranker-v2-m3")

    assert result["ok"] is False
    assert "Jina" in result["error"]


def test_friendly_probe_error_empty_string_passthrough() -> None:
    from octop.infra.agents.providers.probe import _friendly_probe_error

    assert _friendly_probe_error("", locale="en") == "unknown error"
    assert _friendly_probe_error(TimeoutError(), locale="zh") == "TimeoutError"


def test_probe_model_id_prefers_first_enabled_model() -> None:
    from octop.infra.agents.providers.probe import _probe_model_id

    row = SimpleNamespace(
        get_models=lambda: [
            {"id": "mimo-v2.5", "enabled": False},
            {"id": "mimo-v2.6-pro", "enabled": True},
        ]
    )
    assert _probe_model_id(row, None) == "mimo-v2.6-pro"
    assert _probe_model_id(row, "mimo-v2.5") == "mimo-v2.5"
