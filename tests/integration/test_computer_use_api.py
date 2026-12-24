"""Computer use API: per-expert switch and host status (desktop permission)."""

from __future__ import annotations

from typing import Any

import pytest

from octop.infra.agents.builtin_skills import effective_skills_disabled
from octop.infra.control import computer_use as host
from octop.infra.control import computer_use_session
from tests.support.auth import create_user


async def _create_agent(client: Any, auth: dict[str, str], name: str) -> str:
    created = await client.post("/api/agents", headers=auth, json={"name": name})
    assert created.status_code == 201, created.text
    return str(created.json()["agent_id"])


async def test_switch_enables_skill_and_connector(env_with_provider: Any) -> None:
    client, srv, auth = env_with_provider
    aid = await _create_agent(client, auth, "computer-use")
    registry = srv.app_runtime.agent_registry

    r = await client.get(f"/api/agents/{aid}/computer-use", headers=auth)
    assert r.status_code == 200, r.text
    assert r.json() == {"enabled": False, "skill_enabled": False, "connector": None}

    r = await client.put(f"/api/agents/{aid}/computer-use", headers=auth, json={"enabled": True})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["enabled"] and body["skill_enabled"]
    server_name = body["connector"]
    assert server_name.startswith("open-computer-use__")
    assert server_name in registry.default_mcp_servers(aid)
    assert "open-computer-use" not in effective_skills_disabled(registry.get_config(aid))

    instances = (await client.get("/api/connector-instances", headers=auth)).json()
    rows = instances if isinstance(instances, list) else instances.get("instances", [])
    assert [row["kind"] for row in rows].count("open-computer-use") == 1

    r = await client.put(f"/api/agents/{aid}/computer-use", headers=auth, json={"enabled": False})
    assert r.status_code == 200, r.text
    assert r.json() == {"enabled": False, "skill_enabled": False, "connector": None}
    assert server_name not in registry.default_mcp_servers(aid)


async def test_status_route(env_with_provider: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _srv, auth = env_with_provider
    monkeypatch.setattr(host.shutil, "which", lambda _name: None)
    r = await client.get("/api/computer-use/status", headers=auth)
    assert r.status_code == 200, r.text
    assert r.json()["installed"] is False
    assert r.json()["ready"] is False


async def test_requires_desktop_permission(env_with_provider: Any) -> None:
    client, _srv, auth = env_with_provider
    member = await create_user(client, auth, username="cu-member")
    r = await client.get("/api/computer-use/status", headers=member)
    assert r.status_code == 403, r.text


async def test_target_route(env_with_provider: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _srv, auth = env_with_provider
    monkeypatch.setattr(host.shutil, "which", lambda _name: None)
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


async def test_install_route(env_with_provider: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _srv, auth = env_with_provider
    monkeypatch.setattr(host.shutil, "which", lambda _name: None)
    r = await client.post("/api/computer-use/install", headers=auth)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] is False
    assert body["install_command"] == "npm install -g open-computer-use"
    assert body["status"]["installed"] is False
    assert body["error"]

    member = await create_user(client, auth, username="cu-install-member")
    r = await client.post("/api/computer-use/install", headers=member)
    assert r.status_code == 403, r.text
