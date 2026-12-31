"""Tailscale admin API: permission gate, status shape, and the plugin switch hooks."""

from __future__ import annotations

from typing import Any

import pytest

from octop.infra.tailscale import manager as manager_module


class RecordingTailscale:
    """Stands in for TailscaleManager to observe what the plugin routes ask of it."""

    def __init__(self) -> None:
        self.events: list[tuple[Any, ...]] = []

    async def on_plugin_enabled_changed(self, enabled: bool) -> None:
        self.events.append(("enabled", enabled))

    async def disconnect(self) -> dict[str, Any]:
        self.events.append(("disconnect",))
        return {}

    async def shutdown(self) -> None:
        self.events.append(("shutdown",))


def _tailscale_plugin(listing: list[dict[str, Any]]) -> dict[str, Any] | None:
    return next((item for item in listing if item.get("id") == "tailscale"), None)


async def test_built_in_plugin_ships_installed_but_switched_off(env: Any) -> None:
    client, _srv, auth = env

    listing = (await client.get("/api/plugins", headers=auth)).json()

    plugin = _tailscale_plugin(listing)
    assert plugin is not None
    assert plugin["enabled"] is False
    assert plugin["loaded"] is False


async def test_status_describes_a_node_that_was_never_connected(env: Any) -> None:
    client, _srv, auth = env

    response = await client.get("/api/tailscale/status", headers=auth)

    assert response.status_code == 200, response.text
    body = response.json()
    assert isinstance(body["supported"], bool)
    assert body["plugin_enabled"] is False
    assert body["binaries_ready"] is False
    assert body["daemon_running"] is False
    assert body["desired"] is False
    assert body["backend_state"] == "Stopped"
    assert body["online"] is False
    assert body["auth_url"] is None
    assert body["lease"]["held"] is False
    assert body["self"] is None
    assert body["peers"] == []


async def test_status_needs_a_signed_in_user(env: Any) -> None:
    client, _srv, _auth = env

    response = await client.get("/api/tailscale/status")

    assert response.status_code == 401, response.text


async def test_routes_need_the_plugin_management_permission(env_admin_alice: Any) -> None:
    client, _srv, _admin_auth, alice_auth = env_admin_alice

    status = await client.get("/api/tailscale/status", headers=alice_auth)
    connect = await client.post("/api/tailscale/connect", headers=alice_auth)
    disconnect = await client.post("/api/tailscale/disconnect", headers=alice_auth)

    assert status.status_code == 403, status.text
    assert connect.status_code == 403, connect.text
    assert disconnect.status_code == 403, disconnect.text


async def test_connect_is_refused_until_the_plugin_is_enabled(
    env: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, _srv, auth = env
    # CI also runs on Windows, where the real platform check would answer first.
    monkeypatch.setattr(manager_module, "platform_supported", lambda: True)

    response = await client.post("/api/tailscale/connect", headers=auth)

    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "TAILSCALE_PLUGIN_DISABLED"


async def test_connect_reports_an_unsupported_platform(
    env: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, _srv, auth = env
    monkeypatch.setattr(manager_module, "platform_supported", lambda: False)
    monkeypatch.setattr(manager_module, "unsupported_reason", lambda: "Linux only")

    response = await client.post("/api/tailscale/connect", headers=auth)

    assert response.status_code == 400, response.text
    assert response.json()["error"]["code"] == "TAILSCALE_UNSUPPORTED"


async def test_disabling_the_plugin_tells_the_node_to_stop(env: Any) -> None:
    client, srv, auth = env
    recorder = RecordingTailscale()
    srv.tailscale_manager = recorder

    response = await client.patch("/api/plugins/tailscale", headers=auth, json={"enabled": False})

    assert response.status_code == 200, response.text
    assert response.json()["enabled"] is False
    assert recorder.events == [("enabled", False)]


async def test_uninstalling_the_plugin_leaves_the_tailnet(env: Any) -> None:
    client, srv, auth = env
    recorder = RecordingTailscale()
    srv.tailscale_manager = recorder

    response = await client.delete("/api/plugins/tailscale", headers=auth)

    assert response.status_code == 200, response.text
    assert recorder.events == [("disconnect",)]
    listing = (await client.get("/api/plugins", headers=auth)).json()
    assert _tailscale_plugin(listing) is None
    # It is seeded again on the next boot and must come back switched off.
    assert srv.plugin_manager.global_enabled_map()["tailscale"] is False
