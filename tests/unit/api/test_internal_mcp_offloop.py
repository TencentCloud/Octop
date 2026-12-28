"""Verify internal MCP connector lookups and token verification run off the event loop."""

from __future__ import annotations

import threading
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from octop.api.routers.internal_mcp import internal_mcp_post


@pytest.mark.asyncio
async def test_internal_mcp_post_offloads_connector_lookup_and_token_verify(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    event_loop_thread = threading.get_ident()
    lookup_threads: list[int] = []
    verify_threads: list[int] = []

    def _get(instance_id: str) -> Any:
        lookup_threads.append(threading.get_ident())
        return SimpleNamespace(instance_id=instance_id, kind="custom-kind", status="active")

    class _FakeService:
        def __init__(self, **_kwargs: Any) -> None:
            pass

        def verify_internal_token(self, _instance_id: str, _token: str) -> dict[str, Any]:
            verify_threads.append(threading.get_ident())
            return {"internal_token": "tok"}

    monkeypatch.setattr("octop.api.routers.internal_mcp.ConnectorService", _FakeService)
    monkeypatch.setattr(
        "octop.api.routers.internal_mcp.handle_mcp_request",
        lambda **_kwargs: {"jsonrpc": "2.0", "id": 1, "result": {}},
    )

    connector_repo = MagicMock()
    connector_repo.get.side_effect = _get
    server = SimpleNamespace(
        services=SimpleNamespace(
            repos=SimpleNamespace(connector_repo=connector_repo),
            secret_repo=MagicMock(),
            settings_repo=MagicMock(),
            config=MagicMock(),
        )
    )
    request = MagicMock()
    request.headers = {}

    async def _json() -> dict[str, Any]:
        return {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}

    request.json = _json

    resp = await internal_mcp_post(
        kind="custom-kind",
        instance_id="inst-1",
        request=request,
        token="tok",
        server=server,
    )

    assert resp.status_code == 200
    assert lookup_threads and all(tid != event_loop_thread for tid in lookup_threads)
    assert verify_threads and all(tid != event_loop_thread for tid in verify_threads)
