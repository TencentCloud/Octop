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


async def test_agent_token_cannot_mutate_or_escalate_backend(env, tmp_path):
    """Issue #3720: agent tokens must never modify or escalate config.backend."""
    from octop.infra.auth.agent_access import mint_agent_token

    c, srv, admin_auth = env
    admin = srv.services.user_repo.get_by_username("admin")
    assert admin is not None
    jail = tmp_path / "jail"
    jail.mkdir()
    backend_cfg = {"type": "filesystem", "root_dir": str(jail), "virtual_mode": True}

    created = await c.post(
        "/api/agents",
        headers=admin_auth,
        json={"name": "jailed-agent", "config": {"backend": backend_cfg}},
    )
    assert created.status_code == 201, created.text
    agent_id = created.json()["agent_id"]

    agent_tok = mint_agent_token(srv.services.repos, user_id=admin.id, agent_id=agent_id)
    agent_auth = {"Authorization": f"Bearer {agent_tok}"}

    # Escalating or clearing backend is rejected even for an admin's agent token.
    for bad_backend in (
        {"type": "local_shell", "root_dir": str(jail), "virtual_mode": True},
        None,
        {},
        "",
    ):
        res = await c.patch(
            f"/api/agents/{agent_id}",
            headers=agent_auth,
            json={"config": {"backend": bad_backend}},
        )
        assert res.status_code == 403, f"expected 403 for {bad_backend!r}: {res.text}"

    # Semantically equal backend (different key order) and unrelated updates stay allowed.
    reordered = {"virtual_mode": True, "root_dir": str(jail), "type": "filesystem"}
    same_res = await c.patch(
        f"/api/agents/{agent_id}",
        headers=agent_auth,
        json={"config": {"backend": reordered}},
    )
    assert same_res.status_code == 200, same_res.text

    rename_res = await c.patch(
        f"/api/agents/{agent_id}",
        headers=agent_auth,
        json={"name": "jailed-renamed"},
    )
    assert rename_res.status_code == 200, rename_res.text
    assert rename_res.json()["config"]["backend"]["type"] == "filesystem"

    # A jailed agent token cannot spawn a default local_shell agent via POST /api/agents.
    spawn_res = await c.post(
        "/api/agents",
        headers=agent_auth,
        json={"name": "escaped-child"},
    )
    assert spawn_res.status_code == 403, spawn_res.text

    # Audit log records the blocked attempts.
    audits = srv.services.audit_repo.query(action="agent.backend_mutation_blocked")
    assert any(a.target == agent_id for a in audits)

    # Human admin can still update backend normally.
    admin_res = await c.patch(
        f"/api/agents/{agent_id}",
        headers=admin_auth,
        json={"config": {"backend": {"type": "local_shell", "root_dir": str(jail)}}},
    )
    assert admin_res.status_code == 200, admin_res.text


async def test_non_admin_cannot_clear_restricted_backend_to_local_shell(env, tmp_path):
    """Non-admins cannot clear a jailed backend to local_shell even without allow-list policy."""
    from octop.infra.users.identity import Role
    from tests.support.auth import TEST_PASSWORD, auth_header

    c, srv, _admin_auth = env
    await srv.user_manager.create(username="bob", password=TEST_PASSWORD, role=Role.USER)
    bob_auth = await auth_header(c, username="bob", password=TEST_PASSWORD)
    jail = tmp_path / "bob-jail"
    jail.mkdir()

    created = await c.post(
        "/api/agents",
        headers=bob_auth,
        json={
            "name": "bob-jailed",
            "config": {
                "backend": {"type": "filesystem", "root_dir": str(jail), "virtual_mode": True}
            },
        },
    )
    assert created.status_code == 201, created.text
    agent_id = created.json()["agent_id"]

    for cleared in (None, {}, ""):
        res = await c.patch(
            f"/api/agents/{agent_id}",
            headers=bob_auth,
            json={"config": {"backend": cleared}},
        )
        assert res.status_code == 403, f"expected 403 for {cleared!r}: {res.text}"
