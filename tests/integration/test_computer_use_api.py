"""Computer use API: host status, Linux target, and connector desktop gating."""

from __future__ import annotations

from typing import Any

import pytest

from octop.api.routers import computer_use as computer_use_routes
from octop.infra.control import computer_use as host
from octop.infra.control import computer_use_session
from tests.support.auth import create_user


async def test_status_route(env_with_provider: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _srv, auth = env_with_provider
    monkeypatch.setattr(host, "locate_connector_binary", lambda _kind: None)
    r = await client.get("/api/computer-use/status", headers=auth)
    assert r.status_code == 200, r.text
    assert r.json()["installed"] is False
    assert r.json()["ready"] is False


async def test_requires_desktop_permission(env_with_provider: Any) -> None:
    client, _srv, auth = env_with_provider
    member = await create_user(client, auth, username="cu-member")
    r = await client.get("/api/computer-use/status", headers=member)
    assert r.status_code == 403, r.text


async def test_screen_route(env_with_provider: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _srv, auth = env_with_provider
    widths: list[int] = []

    def capture(width: int) -> bytes | None:
        widths.append(width)
        return b"jpeg" if width == 640 else None

    monkeypatch.setattr(computer_use_routes, "capture_screen", capture)
    r = await client.get("/api/computer-use/screen?width=640", headers=auth)
    assert (r.status_code, r.content) == (200, b"jpeg")
    assert r.headers["content-type"] == "image/jpeg"
    r = await client.get("/api/computer-use/screen", headers=auth)
    assert r.status_code == 503, r.text
    assert r.json()["error"]["code"] == "DESKTOP_CAPTURE_FAILED"
    member = await create_user(client, auth, username="cu-screen-member")
    r = await client.get("/api/computer-use/screen", headers=member)
    assert r.status_code == 403, r.text
    assert widths == [640, 960]


async def test_target_route(env_with_provider: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _srv, auth = env_with_provider
    monkeypatch.setattr(host, "locate_connector_binary", lambda _kind: None)
    monkeypatch.setattr(host, "_platform", lambda: "linux")
    closed: list[bool] = []

    async def close_all() -> None:
        closed.append(True)

    monkeypatch.setattr(computer_use_session, "close_all", close_all)
    r = await client.put("/api/computer-use/target", headers=auth, json={"target": "remote"})
    assert r.status_code == 200, r.text
    assert r.json()["target"] == "remote"
    # Runtimes bound to the old desktop stop right away.
    assert closed == [True]
    r = await client.put("/api/computer-use/target", headers=auth, json={"target": "nope"})
    assert r.status_code == 422, r.text
    member = await create_user(client, auth, username="cu-target-member")
    r = await client.put("/api/computer-use/target", headers=member, json={"target": "local"})
    assert r.status_code == 403, r.text


async def test_connector_routes_gate_desktop_permission(env_with_provider: Any) -> None:
    client, _srv, auth = env_with_provider
    member = await create_user(client, auth, username="cu-conn-member")

    admin_catalog = await client.get("/api/connectors/catalog", headers=auth)
    assert admin_catalog.status_code == 200, admin_catalog.text
    assert any(item["kind"] == "open-computer-use" for item in admin_catalog.json())

    member_catalog = await client.get("/api/connectors/catalog", headers=member)
    assert member_catalog.status_code == 200, member_catalog.text
    assert all(item["kind"] != "open-computer-use" for item in member_catalog.json())

    r = await client.post(
        "/api/connector-instances",
        headers=member,
        json={"kind": "open-computer-use", "display_name": "Denied OCU", "credentials": {}},
    )
    assert r.status_code == 403, r.text

    r = await client.post(
        "/api/connector-instances",
        headers=auth,
        json={"kind": "open-computer-use", "display_name": "Admin OCU", "credentials": {}},
    )
    assert r.status_code == 201, r.text

    r = await client.get("/api/connectors/open-computer-use/cli-status", headers=member)
    assert r.status_code == 403, r.text

    r = await client.post("/api/connectors/open-computer-use/install-cli", headers=member)
    assert r.status_code == 403, r.text
