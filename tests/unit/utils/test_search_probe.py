"""Unit tests for search-provider HTTP probes."""

from __future__ import annotations

import json

import httpx
import pytest

from octop.infra.utils import search_probe


def _patch_client(monkeypatch: pytest.MonkeyPatch, handler: httpx.MockTransport) -> None:
    real = httpx.AsyncClient

    def factory(*args: object, **kwargs: object) -> httpx.AsyncClient:
        kwargs = dict(kwargs)
        kwargs["transport"] = handler
        return real(*args, **kwargs)

    monkeypatch.setattr(search_probe.httpx, "AsyncClient", factory)


@pytest.mark.asyncio
async def test_unknown_provider() -> None:
    result = await search_probe.probe_search_provider("nope", {})
    assert result["success"] is False
    assert result["error_type"] == "invalid_config"
    assert result["provider_id"] == "nope"


@pytest.mark.asyncio
async def test_tavily_missing_key() -> None:
    result = await search_probe.probe_search_provider("tavily", {})
    assert result["success"] is False
    assert result["error_type"] == "invalid_config"
    assert "TAVILY_API_KEY" in (result.get("error") or "")


@pytest.mark.asyncio
async def test_google_missing_cse() -> None:
    result = await search_probe.probe_search_provider("google", {"GOOGLE_API_KEY": "gk"})
    assert result["success"] is False
    assert "GOOGLE_CSE_ID" in (result.get("error") or "")


@pytest.mark.asyncio
async def test_tavily_ok(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.tavily.com"
        assert request.headers.get("Authorization") == "Bearer tvly-test"
        return httpx.Response(200, json={"results": [{"url": "https://example.com"}]})

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "tavily",
        {"TAVILY_API_KEY": "tvly-test"},
    )
    assert result["success"] is True
    assert result["result_count"] == 1
    assert result["provider_id"] == "tavily"


@pytest.mark.asyncio
async def test_tavily_auth_error(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, text="invalid api key")

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "tavily",
        {"TAVILY_API_KEY": "bad"},
    )
    assert result["success"] is False
    assert result["error_type"] == "auth_error"


@pytest.mark.asyncio
async def test_brave_ok(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.search.brave.com"
        assert request.headers.get("X-Subscription-Token") == "brave-key"
        return httpx.Response(
            200,
            json={"web": {"results": [{"url": "https://example.com"}]}},
        )

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "brave",
        {"BRAVE_API_KEY": "brave-key"},
    )
    assert result["success"] is True
    assert result["result_count"] == 1


@pytest.mark.asyncio
async def test_deepseek_ok(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url == "https://api.deepseek.com/v1/tools/search"
        assert request.headers.get("Authorization") == "Bearer deepseek-key"
        assert request.read()
        return httpx.Response(200, json={"results": [{"url": "https://example.com"}]})

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "deepseek",
        {"DEEPSEEK_API_KEY": "deepseek-key"},
    )
    assert result["success"] is True
    assert result["result_count"] == 1
    assert result["provider_id"] == "deepseek"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status", "error_type"),
    [(402, "insufficient_balance"), (429, "rate_limit")],
)
async def test_deepseek_actionable_errors(
    monkeypatch: pytest.MonkeyPatch,
    status: int,
    error_type: str,
) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(status, text="probe failed")

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "deepseek",
        {"DEEPSEEK_API_KEY": "deepseek-key"},
    )
    assert result["success"] is False
    assert result["error_type"] == error_type


@pytest.mark.asyncio
async def test_yuanbao_ok(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.wsa.cloud.tencent.com"
        assert request.url.path == "/SearchPro"
        assert request.headers.get("Authorization") == "Bearer sk-test"
        body = json.loads(request.content)
        assert body["Query"] == "octop connectivity probe"
        assert body["Cnt"] == 10
        return httpx.Response(
            200,
            json={"Response": {"Pages": ['{"title":"a"}', '{"title":"b"}']}},
        )

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "yuanbao",
        {"TENCENTCLOUD_WSA_APIKEY": "sk-test"},
    )
    assert result["success"] is True
    assert result["result_count"] == 2


@pytest.mark.asyncio
async def test_yuanbao_auth_error_in_body(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"Response": {"Error": {"Code": "UnauthorizedOperation", "Message": "bad key"}}},
        )

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "yuanbao",
        {"TENCENTCLOUD_WSA_APIKEY": "sk-bad"},
    )
    assert result["success"] is False
    assert result["error_type"] == "auth_error"


@pytest.mark.asyncio
@pytest.mark.parametrize("env_vars", [{}, {"MOONSHOT_API_KEY": "   "}])
async def test_kimi_missing_key(env_vars: dict[str, str]) -> None:
    result = await search_probe.probe_search_provider("kimi", env_vars)
    assert result["success"] is False
    assert result["error_type"] == "invalid_config"
    assert "MOONSHOT_API_KEY" in (result.get("error") or "")


@pytest.mark.asyncio
async def test_kimi_ok(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        assert request.url == "https://api.moonshot.cn/v1/tools/search"
        assert request.headers.get("Authorization") == "Bearer kimi-key"
        assert request.headers.get("Content-Type") == "application/json"
        assert json.loads(request.content) == {
            "text_query": "octop connectivity probe",
            "limit": 1,
            "include_content": False,
        }
        return httpx.Response(200, json={"search_results": [{"url": "https://example.com"}]})

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "kimi",
        {"MOONSHOT_API_KEY": " kimi-key "},
    )
    assert seen == ["https://api.moonshot.cn/v1/tools/search"]
    assert result["success"] is True
    assert result["result_count"] == 1
    assert result["provider_id"] == "kimi"
    assert result["message"] == "Kimi search test successful"


@pytest.mark.asyncio
async def test_kimi_empty_results_ok(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"search_results": []})

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "kimi",
        {"MOONSHOT_API_KEY": "kimi-key"},
    )
    assert result["success"] is True
    assert result["result_count"] == 0


@pytest.mark.asyncio
async def test_kimi_falls_back_to_intl_on_401(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        if request.url.host == "api.moonshot.cn":
            return httpx.Response(401, text="invalid auth")
        assert request.url == "https://api.moonshot.ai/v1/tools/search"
        assert request.headers.get("Authorization") == "Bearer intl-key"
        return httpx.Response(200, json={"search_results": [{"url": "https://example.com"}]})

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "kimi",
        {"MOONSHOT_API_KEY": "intl-key"},
    )
    assert seen == [
        "https://api.moonshot.cn/v1/tools/search",
        "https://api.moonshot.ai/v1/tools/search",
    ]
    assert result["success"] is True
    assert result["result_count"] == 1


@pytest.mark.asyncio
async def test_kimi_intl_fallback_surfaces_non_401_error(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.moonshot.cn":
            return httpx.Response(401, text="invalid auth")
        return httpx.Response(402, text="insufficient balance")

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "kimi",
        {"MOONSHOT_API_KEY": "intl-key"},
    )
    assert result["success"] is False
    assert result["error_type"] == "insufficient_balance"


@pytest.mark.asyncio
async def test_kimi_both_regions_401_returns_auth_error(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        return httpx.Response(401, text="invalid auth")

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "kimi",
        {"MOONSHOT_API_KEY": "bad-key"},
    )
    assert seen == [
        "https://api.moonshot.cn/v1/tools/search",
        "https://api.moonshot.ai/v1/tools/search",
    ]
    assert result["success"] is False
    assert result["error_type"] == "auth_error"


@pytest.mark.asyncio
async def test_kimi_intl_fallback_network_error_preserves_cn_auth_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.moonshot.cn":
            return httpx.Response(401, text="invalid auth")
        raise httpx.ConnectError("network down", request=request)

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "kimi",
        {"MOONSHOT_API_KEY": "cn-key"},
    )
    assert result["success"] is False
    assert result["error_type"] == "auth_error"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status", "error_type"),
    [(402, "insufficient_balance"), (403, "auth_error"), (429, "rate_limit")],
)
async def test_kimi_actionable_errors(
    monkeypatch: pytest.MonkeyPatch,
    status: int,
    error_type: str,
) -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        return httpx.Response(status, text="probe failed")

    _patch_client(monkeypatch, httpx.MockTransport(handler))
    result = await search_probe.probe_search_provider(
        "kimi",
        {"MOONSHOT_API_KEY": "kimi-key"},
    )
    assert seen == ["https://api.moonshot.cn/v1/tools/search"]
    assert result["success"] is False
    assert result["error_type"] == error_type
