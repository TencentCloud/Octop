"""Integration tests for /api/search/{provider_id}/settings and /test."""

from __future__ import annotations

import json
import os
from typing import Any
from unittest.mock import AsyncMock, patch

import httpx

from octop.infra.utils import search_probe


async def test_search_test_requires_auth(env: Any) -> None:
    c, _srv, _auth = env
    r = await c.post("/api/search/tavily/test", json={"env_vars": {}})
    assert r.status_code == 401


async def test_search_test_unknown_provider(env: Any) -> None:
    c, _srv, auth = env
    r = await c.post(
        "/api/search/nope/test",
        headers=auth,
        json={"env_vars": {}},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["success"] is False
    assert body["provider_id"] == "nope"
    assert body["error_type"] == "invalid_config"


async def test_search_test_tavily_ok(env: Any) -> None:
    c, _srv, auth = env
    with patch(
        "octop.infra.utils.search_probe._tavily",
        new=AsyncMock(
            return_value={
                "success": True,
                "result_count": 1,
                "message": "ok",
            }
        ),
    ):
        r = await c.post(
            "/api/search/tavily/test",
            headers=auth,
            json={"env_vars": {"TAVILY_API_KEY": "tvly-x"}},
        )
    assert r.status_code == 200
    body = r.json()
    assert body["success"] is True
    assert body["provider_id"] == "tavily"
    assert body["result_count"] == 1
    assert isinstance(body["response_time_ms"], int)


async def test_search_settings_kimi_persisted_in_settings_repo(env: Any) -> None:
    c, srv, auth = env
    r = await c.get("/api/search/kimi/settings", headers=auth)
    assert r.status_code == 200
    assert r.json() == {"region": "cn"}

    r = await c.put("/api/search/kimi/settings", headers=auth, json={"region": "intl"})
    assert r.status_code == 200
    assert r.json() == {"region": "intl"}
    assert json.loads(srv.services.settings_repo.get("search.kimi") or "{}") == {"region": "intl"}
    assert os.environ.get("MOONSHOT_SEARCH_REGION") == "intl"

    r = await c.get("/api/search/kimi/settings", headers=auth)
    assert r.status_code == 200
    assert r.json() == {"region": "intl"}

    r = await c.delete("/api/search/kimi/settings", headers=auth)
    assert r.status_code == 200
    assert r.json() == {"region": "cn"}
    assert srv.services.settings_repo.get("search.kimi") is None
    assert "MOONSHOT_SEARCH_REGION" not in os.environ


async def test_search_settings_unknown_provider_returns_404(env: Any) -> None:
    c, _srv, auth = env
    r = await c.get("/api/search/tavily/settings", headers=auth)
    assert r.status_code == 404


async def test_search_test_kimi_ok(env: Any, monkeypatch: Any) -> None:
    c, _srv, auth = env
    seen: list[str] = []
    real_client = httpx.AsyncClient

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        assert request.url == "https://api.moonshot.cn/v1/tools/search"
        assert request.headers.get("Authorization") == "Bearer sk-kimi-test"
        assert json.loads(request.content) == {
            "text_query": "octop connectivity probe",
            "limit": 1,
            "include_content": False,
        }
        return httpx.Response(
            200,
            json={"search_results": [{"title": "Octop", "url": "https://example.com"}]},
        )

    transport = httpx.MockTransport(handler)

    def client_factory(*args: object, **kwargs: object) -> httpx.AsyncClient:
        kwargs = dict(kwargs)
        kwargs["transport"] = transport
        return real_client(*args, **kwargs)

    monkeypatch.setattr(search_probe.httpx, "AsyncClient", client_factory)
    r = await c.post(
        "/api/search/kimi/test",
        headers=auth,
        json={"env_vars": {"MOONSHOT_API_KEY": "sk-kimi-test"}},
    )
    assert r.status_code == 200
    body = r.json()
    assert seen == ["https://api.moonshot.cn/v1/tools/search"]
    assert body["success"] is True
    assert body["provider_id"] == "kimi"
    assert body["result_count"] == 1
    assert body["message"] == "Kimi search test successful"
    assert isinstance(body["response_time_ms"], int)


async def test_search_test_kimi_reads_persisted_region_and_allows_override(
    env: Any, monkeypatch: Any
) -> None:
    c, _srv, auth = env
    seen: list[str] = []
    real_client = httpx.AsyncClient

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        assert request.headers.get("Authorization") == "Bearer sk-kimi-intl"
        return httpx.Response(
            200,
            json={"search_results": [{"title": "Octop Intl", "url": "https://example.com"}]},
        )

    transport = httpx.MockTransport(handler)

    def client_factory(*args: object, **kwargs: object) -> httpx.AsyncClient:
        kwargs = dict(kwargs)
        kwargs["transport"] = transport
        return real_client(*args, **kwargs)

    monkeypatch.setattr(search_probe.httpx, "AsyncClient", client_factory)

    # Persist region="intl" in SettingsRepo and test without explicit body.settings
    r = await c.put("/api/search/kimi/settings", headers=auth, json={"region": "intl"})
    assert r.status_code == 200
    r = await c.post(
        "/api/search/kimi/test",
        headers=auth,
        json={"env_vars": {"MOONSHOT_API_KEY": "sk-kimi-intl"}},
    )
    assert r.status_code == 200
    assert r.json()["success"] is True
    assert seen == ["https://api.moonshot.ai/v1/tools/search"]

    # Explicit override in body.settings probes China without mutating stored settings
    r = await c.post(
        "/api/search/kimi/test",
        headers=auth,
        json={
            "env_vars": {"MOONSHOT_API_KEY": "sk-kimi-intl"},
            "settings": {"region": "cn"},
        },
    )
    assert r.status_code == 200
    assert seen == [
        "https://api.moonshot.ai/v1/tools/search",
        "https://api.moonshot.cn/v1/tools/search",
    ]
    assert (await c.get("/api/search/kimi/settings", headers=auth)).json() == {"region": "intl"}
