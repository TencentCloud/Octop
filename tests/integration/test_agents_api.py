"""tests/integration/test_agents_api.py"""

from __future__ import annotations

import pytest


@pytest.fixture
async def env(env_with_provider):
    yield env_with_provider


async def test_create_and_list(env):
    c, _, auth = env
    r = await c.post(
        "/api/agents",
        headers=auth,
        json={
            "name": "bot",
            "config": {"providers": ["openai"], "default_model": "openai:gpt-4o"},
        },
    )
    assert r.status_code == 201
    agent_id = r.json()["id"]

    r = await c.get("/api/agents", headers=auth)
    row = next(a for a in r.json() if a["id"] == agent_id)
    assert row["icon_url"] == "/experts/avatars/default.svg"


async def test_list_survives_text_datetime_updated_at(env):
    c, srv, auth = env
    created = await c.post(
        "/api/agents",
        headers=auth,
        json={"name": "dirty-ts"},
    )
    assert created.status_code == 201, created.text
    agent_id = created.json()["agent_id"]
    local = f"/api/agents/{agent_id}/avatar"
    with srv.services.db.transaction() as conn:
        conn.execute(
            "UPDATE agents SET updated_at = ?, icon_url = ? WHERE agent_id = ?",
            ("2026-10-08 17:56:48", local, agent_id),
        )
    listed = await c.get("/api/agents", headers=auth)
    assert listed.status_code == 200, listed.text
    row = next(a for a in listed.json() if a["agent_id"] == agent_id)
    assert row["icon_url"] == local


async def test_agent_runtime_fields_are_first_class_api_fields(env):
    c, _, auth = env
    r = await c.post(
        "/api/agents",
        headers=auth,
        json={
            "name": "runtime-config",
            "max_iters": 17,
            "max_input_length": 64_000,
            "temperature": 0.4,
            "top_p": 0.9,
            "max_tokens": 2048,
        },
    )
    assert r.status_code == 201
    created = r.json()
    agent_id = created["agent_id"]
    assert created["max_iters"] == 17
    assert created["max_input_length"] == 64_000
    assert created["temperature"] == 0.4
    assert created["top_p"] == 0.9
    assert created["max_tokens"] == 2048
    assert "max_iters" not in created["config"]

    r = await c.patch(
        f"/api/agents/{agent_id}",
        headers=auth,
        json={"max_iters": 23, "temperature": None},
    )
    assert r.status_code == 200
    updated = r.json()
    assert updated["max_iters"] == 23
    assert updated["temperature"] is None
    assert "max_iters" not in updated["config"]
    assert "temperature" not in updated["config"]


async def test_agent_call_guard_fields_round_trip(env):
    c, _, auth = env
    r = await c.post(
        "/api/agents",
        headers=auth,
        json={
            "name": "call-guard",
            "tool_call_run_limit": 12,
            "model_retry_max_retries": 4,
            "tool_retry_enabled": False,
        },
    )
    assert r.status_code == 201, r.text
    created = r.json()
    agent_id = created["agent_id"]
    assert created["tool_call_run_limit"] == 12
    assert created["model_retry_max_retries"] == 4
    assert created["tool_retry_enabled"] is False
    assert created["tool_call_limit_enabled"] is None
    assert created["tool_retry_max_retries"] is None
    assert "tool_call_run_limit" not in created["config"]
    assert "tool_retry_enabled" not in created["config"]

    r = await c.patch(
        f"/api/agents/{agent_id}",
        headers=auth,
        json={
            "tool_call_limit_enabled": False,
            "tool_call_run_limit": None,
            "tool_retry_enabled": None,
        },
    )
    assert r.status_code == 200, r.text
    updated = r.json()
    assert updated["tool_call_limit_enabled"] is False
    assert updated["tool_call_run_limit"] is None
    assert updated["tool_retry_enabled"] is None
    assert updated["model_retry_max_retries"] == 4

    r = await c.post(
        "/api/agents",
        headers=auth,
        json={
            "name": "call-guard-invalid",
            "model_retry_initial_delay": 30,
            "model_retry_max_delay": 2,
        },
    )
    assert r.status_code == 422


async def test_agent_compaction_is_per_expert_and_preserved(env):
    c, _, auth = env
    r = await c.post(
        "/api/agents",
        headers=auth,
        json={
            "name": "compaction-config",
            "compaction": {
                "trigger_fraction": 0.7,
                "keep_fraction": 0.2,
                "trim_tokens": 4000,
            },
        },
    )
    assert r.status_code == 201, r.text
    created = r.json()
    agent_id = created["agent_id"]
    assert created["compaction"] == {
        "trigger_fraction": 0.7,
        "keep_fraction": 0.2,
        "trim_tokens": 4000,
    }
    assert "compaction" not in created["config"]

    r = await c.patch(
        f"/api/agents/{agent_id}",
        headers=auth,
        json={"config": {"plugins": {}}},
    )
    assert r.status_code == 200, r.text
    assert r.json()["compaction"]["trigger_fraction"] == 0.7

    r = await c.patch(
        f"/api/agents/{agent_id}",
        headers=auth,
        json={"compaction": {"enabled": False}},
    )
    assert r.status_code == 200, r.text
    assert r.json()["compaction"] == {"enabled": False}

    r = await c.patch(
        f"/api/agents/{agent_id}",
        headers=auth,
        json={"compaction": None},
    )
    assert r.status_code == 200, r.text
    assert r.json()["compaction"] is None

    r = await c.post(
        "/api/agents",
        headers=auth,
        json={"name": "compaction-invalid", "compaction": {"keep_fraction": 0.9}},
    )
    assert r.status_code == 422


async def test_create_keeps_legacy_runtime_values_from_config(env):
    c, _, auth = env
    r = await c.post(
        "/api/agents",
        headers=auth,
        json={"name": "legacy-runtime-config", "config": {"max_iters": 19}},
    )
    assert r.status_code == 201
    created = r.json()
    assert created["max_iters"] == 19
    assert "max_iters" not in created["config"]


async def test_start_stop(env):
    """Stop unloads harness runtime; start brings it back."""
    c, _, auth = env
    r = await c.post(
        "/api/agents",
        headers=auth,
        json={
            "name": "bot",
            "config": {"providers": ["openai"], "default_model": "openai:gpt-4o"},
        },
    )
    body = r.json()
    agent_id = body["agent_id"]

    r = await c.get(f"/api/agents/{agent_id}/status", headers=auth)
    assert r.json()["state"] == "running"

    r = await c.post(f"/api/agents/{agent_id}/stop", headers=auth)
    assert r.status_code == 204

    r = await c.get(f"/api/agents/{agent_id}/status", headers=auth)
    assert r.json()["state"] == "stopped"

    r = await c.post(f"/api/agents/{agent_id}/start", headers=auth)
    assert r.status_code == 204

    r = await c.get(f"/api/agents/{agent_id}/status", headers=auth)
    assert r.json()["state"] == "running"

    rows = (await c.get("/api/agents", headers=auth)).json()
    assert any(a["agent_id"] == agent_id for a in rows)


async def test_status_endpoint(env):
    c, _, auth = env
    r = await c.post(
        "/api/agents",
        headers=auth,
        json={
            "name": "bot",
            "config": {"providers": ["openai"], "default_model": "openai:gpt-4o"},
        },
    )
    agent_id = r.json()["agent_id"]
    r = await c.get(f"/api/agents/{agent_id}/status", headers=auth)
    assert r.status_code == 200
    assert "state" in r.json()


async def test_icon_and_color_round_trip(env):
    """icon_name and color stored as first-class fields must appear in GET /agents."""
    c, _srv, auth = env
    r = await c.post(
        "/api/agents",
        headers=auth,
        json={
            "name": "icon-test",
            "config": {"icon_name": "zap", "color": "#6366f1"},
        },
    )
    assert r.status_code == 201
    agent_id = r.json()["id"]

    rows = (await c.get("/api/agents", headers=auth)).json()
    agent = next(a for a in rows if a["id"] == agent_id)
    assert agent["icon_name"] == "zap"
    assert agent["color"] == "#6366f1"


async def test_regular_user_can_list_storage_backends(env):
    """Regular authenticated users can GET /api/storage-backends."""
    c, _srv, auth = env
    r = await c.get("/api/storage-backends", headers=auth)
    assert r.status_code == 200
    assert isinstance(r.json(), list)
