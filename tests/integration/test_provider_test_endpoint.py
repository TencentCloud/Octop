"""tests/integration/test_provider_test_endpoint.py — provider probe."""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest


async def test_provider_test_ok(env_with_provider_record: Any) -> None:
    c, _srv, auth, pid = env_with_provider_record

    fake_model = MagicMock()
    fake_model.ainvoke = AsyncMock(return_value=MagicMock(content="pong"))

    with patch(
        "octop.infra.agents.providers.probe.build_probe_chat_model", return_value=fake_model
    ):
        r = await c.post(f"/api/admin/providers/{pid}/test", headers=auth)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] is True
    assert isinstance(body["latency_ms"], int)


async def test_provider_test_failure(env_with_provider_record: Any) -> None:
    c, _srv, auth, pid = env_with_provider_record

    def boom(*_a: Any, **_kw: Any) -> Any:
        raise RuntimeError("auth failed")

    with patch("octop.infra.agents.providers.probe.build_probe_chat_model", side_effect=boom):
        r = await c.post(f"/api/admin/providers/{pid}/test", headers=auth)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] is False
    assert "auth failed" in body["error"]


async def test_provider_test_missing_provider(env_with_provider_record: Any) -> None:
    c, _srv, auth, _pid = env_with_provider_record
    r = await c.post("/api/admin/providers/99999/test", headers=auth)
    assert r.status_code == 404


async def test_provider_test_embedding_skips_chat_probe(
    env_with_provider_record: Any,
) -> None:
    c, _srv, auth, pid = env_with_provider_record

    async def fake_probe(
        row: Any,
        *,
        model_id: str | None = None,
        api_mode: str | None = None,
        api_fallback: str | None = None,
        embedding: bool | None = None,
        rerank: bool | None = None,
        locale: str = "en",
    ) -> dict[str, Any]:
        assert embedding is True
        assert rerank is False
        assert model_id == "text-embedding-3-small"
        assert api_mode is None
        assert api_fallback is None
        _ = row, locale
        return {"ok": True, "latency_ms": 12}

    with patch(
        "octop.api.routers.providers.probe_provider_row",
        new=AsyncMock(side_effect=fake_probe),
    ):
        r = await c.post(
            f"/api/admin/providers/{pid}/test",
            headers=auth,
            json={"model_id": "text-embedding-3-small", "embedding": True},
        )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] is True
    assert body["latency_ms"] == 12


@pytest.mark.parametrize("entrypoint", ["saved", "draft-with-task", "draft-with-name"])
async def test_provider_test_routes_rerank_request(env: Any, entrypoint: str) -> None:
    client, _srv, auth = env
    model_id = "bge-reranker-v2-m3" if entrypoint == "draft-with-name" else "cross-encoder"
    provider = {
        "name": "xinference",
        "kind": "openai",
        "api_key": "fixture-key",
        "base_url": "https://models.example/v1/",
    }
    if entrypoint == "saved":
        r = await client.post(
            "/api/admin/providers",
            headers=auth,
            json={
                **provider,
                "models": [
                    {"id": "bge-m3", "task": "embedding"},
                    {"id": model_id, "task": "rerank"},
                ],
            },
        )
        assert r.status_code == 201, r.text
        url = f"/api/admin/providers/{r.json()['id']}/test"
        payload = {"model_id": model_id}
    else:
        url = "/api/admin/providers/test-draft"
        payload = {**provider, "model_id": model_id}
        if entrypoint == "draft-with-task":
            payload["rerank"] = True

    requests: list[httpx.Request] = []

    def fake_provider(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, json={"results": [{"index": 0, "relevance_score": 0.75}]})

    async_client = httpx.AsyncClient
    with (
        patch(
            "octop.infra.agents.providers.probe.httpx.AsyncClient",
            side_effect=lambda **kwargs: async_client(
                transport=httpx.MockTransport(fake_provider), **kwargs
            ),
        ),
        patch(
            "octop.infra.agents.providers.probe.build_probe_chat_model",
            side_effect=RuntimeError("rerank model does not implement chat"),
        ),
    ):
        r = await client.post(url, headers=auth, json=payload)

    assert r.status_code == 200, r.text
    assert r.json()["ok"] is True, r.text
    [request] = requests
    assert request.method == "POST"
    assert str(request.url) == "https://models.example/v1/rerank"
    assert request.headers["authorization"] == "Bearer fixture-key"
    assert json.loads(request.content) == {
        "model": model_id,
        "query": "ping",
        "documents": ["ping"],
        "top_n": 1,
    }
