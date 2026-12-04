"""Integration tests for the expert model allowlist write guard."""

from __future__ import annotations

import pytest


@pytest.fixture
async def env(env_with_provider):
    yield env_with_provider


async def _create(c, auth, name: str, *, models: list[str], default: str):
    response = await c.post(
        "/api/agents",
        headers=auth,
        json={
            "name": name,
            "config": {"models": models},
            "default_model": default,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


async def _patch_config(c, auth, agent_id: str, models: list[str]) -> dict:
    current = (await c.get(f"/api/agents/{agent_id}", headers=auth)).json()
    config = dict(current.get("config") or {})
    config["models"] = models
    response = await c.patch(
        f"/api/agents/{agent_id}",
        headers=auth,
        json={"config": config},
    )
    assert response.status_code == 200, response.text
    return response.json()


async def test_create_cleans_list_and_clears_default_outside_it(env) -> None:
    c, _, auth = env
    body = await _create(
        c,
        auth,
        "private-model-create",
        models=["openai/gpt-4o-mini", " openai/gpt-4o-mini ", "bad"],
        default="openai/gpt-4o",
    )
    assert body["config"]["models"] == ["openai/gpt-4o-mini"]
    assert body["default_model"] is None


async def test_update_clears_default_when_list_excludes_it(env) -> None:
    c, _, auth = env
    created = await _create(
        c,
        auth,
        "private-model-update",
        models=["openai/gpt-4o"],
        default="openai/gpt-4o",
    )
    body = await _patch_config(c, auth, created["agent_id"], ["openai/gpt-4o-mini"])
    assert body["config"]["models"] == ["openai/gpt-4o-mini"]
    assert body["default_model"] is None


async def test_empty_list_keeps_default(env) -> None:
    c, _, auth = env
    created = await _create(
        c,
        auth,
        "private-model-empty",
        models=["openai/gpt-4o"],
        default="openai/gpt-4o",
    )
    body = await _patch_config(c, auth, created["agent_id"], [])
    assert "models" not in body["config"]
    assert body["default_model"] == "openai/gpt-4o"
