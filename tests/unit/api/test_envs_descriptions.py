"""Env var descriptions (#3316): stored next to the values, dropped with the key."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest
from tests.support.app import ensure_control_plane_bound
from tests.support.auth import bearer, bootstrap_admin, login

from octop.api.app import build_app
from octop.infra.server import OctopServer


@pytest.fixture
async def client(tmp_path: Path):
    srv = OctopServer(home=tmp_path)
    await srv.start()
    await ensure_control_plane_bound(srv)
    app = build_app(srv)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as c:
        yield c, tmp_path
    await srv.stop()


def _descriptions(body: list[dict[str, str]]) -> dict[str, str]:
    return {item["key"]: item["description"] for item in body}


async def test_descriptions_survive_a_round_trip(client) -> None:
    c, home = client
    await bootstrap_admin(c, home)
    token = await login(c)
    headers = bearer(token)

    saved = await c.put("/api/envs", headers=headers, json={"DEMO_KEY": "value"})
    assert saved.status_code == 200, saved.text
    assert _descriptions(saved.json()) == {"DEMO_KEY": ""}

    described = await c.put(
        "/api/envs/descriptions",
        headers=headers,
        json={"DEMO_KEY": "  飞书机器人的回调密钥  "},
    )
    assert described.status_code == 200, described.text
    assert _descriptions(described.json()) == {"DEMO_KEY": "飞书机器人的回调密钥"}

    listed = await c.get("/api/envs", headers=headers)
    assert listed.status_code == 200
    assert _descriptions(listed.json()) == {"DEMO_KEY": "飞书机器人的回调密钥"}
    assert [item["value"] for item in listed.json()] == ["value"]


async def test_descriptions_for_unknown_keys_are_ignored(client) -> None:
    c, home = client
    await bootstrap_admin(c, home)
    token = await login(c)
    headers = bearer(token)

    await c.put("/api/envs", headers=headers, json={"KNOWN_KEY": "1"})
    saved = await c.put(
        "/api/envs/descriptions",
        headers=headers,
        json={"KNOWN_KEY": "known", "GHOST_KEY": "never saved"},
    )
    assert saved.status_code == 200, saved.text
    assert _descriptions(saved.json()) == {"KNOWN_KEY": "known"}

    # Adding the key later must not resurrect a description for it.
    await c.put("/api/envs", headers=headers, json={"KNOWN_KEY": "1", "GHOST_KEY": "2"})
    listed = await c.get("/api/envs", headers=headers)
    assert _descriptions(listed.json()) == {"KNOWN_KEY": "known", "GHOST_KEY": ""}


async def test_deleting_a_key_drops_its_description(client) -> None:
    c, home = client
    await bootstrap_admin(c, home)
    token = await login(c)
    headers = bearer(token)

    await c.put("/api/envs", headers=headers, json={"TEMP_KEY": "x"})
    await c.put("/api/envs/descriptions", headers=headers, json={"TEMP_KEY": "temporary"})

    deleted = await c.delete("/api/envs/TEMP_KEY", headers=headers)
    assert deleted.status_code == 200, deleted.text
    assert _descriptions(deleted.json()) == {}

    await c.put("/api/envs", headers=headers, json={"TEMP_KEY": "x"})
    listed = await c.get("/api/envs", headers=headers)
    assert _descriptions(listed.json()) == {"TEMP_KEY": ""}


async def test_replacing_values_keeps_descriptions_of_surviving_keys(client) -> None:
    c, home = client
    await bootstrap_admin(c, home)
    token = await login(c)
    headers = bearer(token)

    await c.put("/api/envs", headers=headers, json={"A_KEY": "1", "B_KEY": "2"})
    await c.put(
        "/api/envs/descriptions",
        headers=headers,
        json={"A_KEY": "kept", "B_KEY": "dropped"},
    )

    replaced = await c.put("/api/envs", headers=headers, json={"A_KEY": "1"})
    assert replaced.status_code == 200, replaced.text
    assert _descriptions(replaced.json()) == {"A_KEY": "kept"}
