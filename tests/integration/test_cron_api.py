"""tests/integration/test_cron_api.py — cron CRUD + run-now + trigger validation.

Plan §12.6 mandates this file. Covers list/create/get/patch/delete cycle,
trigger validation surfacing CRON_TRIGGER_INVALID at create + patch, and
run-now invoking the cron manager and updating last_status.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

import pytest


@pytest.fixture
async def env(env_alice_bob_agent):
    yield env_alice_bob_agent


# --- CRUD cycle ---------------------------------------------------------------


async def test_create_lists_get_patch_delete_cycle(env: Any) -> None:
    c, _srv, alice_auth, _bob_auth, aid = env

    # CREATE with valid interval trigger
    r = await c.post(
        f"/api/agents/{aid}/cron",
        headers=alice_auth,
        json={
            "trigger": "interval:60",
            "prompt": "ping the server",
        },
    )
    assert r.status_code == 201, r.text
    body = r.json()
    cid = body["id"]
    assert body["trigger"] == "interval:60"
    assert body["prompt"] == "ping the server"
    assert body["fresh_thread"] is False
    assert body["enabled"] is True
    assert body["last_status"] is None

    # LIST contains the row
    r = await c.get(f"/api/agents/{aid}/cron", headers=alice_auth)
    assert r.status_code == 200
    rows = r.json()
    assert any(row["id"] == cid for row in rows)

    # GET single
    r = await c.get(f"/api/agents/{aid}/cron/{cid}", headers=alice_auth)
    assert r.status_code == 200
    assert r.json()["id"] == cid

    # PATCH prompt + enabled
    r = await c.patch(
        f"/api/agents/{aid}/cron/{cid}",
        headers=alice_auth,
        json={"prompt": "ping-v2", "enabled": False},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["prompt"] == "ping-v2"
    assert body["enabled"] is False

    # DELETE → 204
    r = await c.delete(f"/api/agents/{aid}/cron/{cid}", headers=alice_auth)
    assert r.status_code == 204

    # GET after delete → 404
    r = await c.get(f"/api/agents/{aid}/cron/{cid}", headers=alice_auth)
    assert r.status_code == 404


async def test_cron_cannot_rebind_or_reset_another_users_session(env: Any) -> None:
    client, server, owner_auth, peer_auth, agent_id = env
    base = f"/api/agents/{agent_id}"
    response = await client.patch(base, headers=owner_auth, json={"is_shared": True})
    assert response.status_code == 200, response.text

    owner_thread = (await client.post(f"{base}/threads", headers=owner_auth)).json()
    peer_thread = (await client.post(f"{base}/threads", headers=peer_auth)).json()
    response = await client.post(
        f"{base}/cron",
        headers=owner_auth,
        json={
            "trigger": "interval:3600",
            "prompt": "ping",
            "enabled": False,
            "session_key": peer_thread["session_key"],
        },
    )
    assert response.status_code == 403, response.text

    job = (
        await client.post(
            f"{base}/cron",
            headers=owner_auth,
            json={"trigger": "interval:3600", "prompt": "ping", "enabled": False},
        )
    ).json()
    cron_path = f"{base}/cron/{job['id']}"

    response = await client.patch(
        cron_path,
        headers=owner_auth,
        json={"session_key": peer_thread["session_key"], "fresh_thread": True},
    )
    assert response.status_code == 403, response.text
    assert (await client.get(cron_path, headers=owner_auth)).json()["session_key"] == owner_thread[
        "session_key"
    ]

    # Old rows can already contain a foreign session binding, so delivery must check too.
    server.services.repos.cron_repo.update(
        job["id"], session_key=peer_thread["session_key"], fresh_thread=True
    )
    with pytest.raises(ValueError, match="does not belong to user"):
        await server.app_runtime.cron_manager.run_now(job["id"], wait=True)

    threads = (await client.get(f"{base}/threads", headers=peer_auth)).json()
    assert next(t["thread_id"] for t in threads if t["is_active"]) == peer_thread["thread_id"]


# --- Trigger validation -------------------------------------------------------


async def test_create_with_invalid_trigger_returns_400(env: Any) -> None:
    """Plan §12.6: ``build_trigger`` is called server-side at create;
    invalid spec must surface ``CRON_TRIGGER_INVALID`` (HTTP 400)."""
    c, _srv, alice_auth, _bob_auth, aid = env
    r = await c.post(
        f"/api/agents/{aid}/cron",
        headers=alice_auth,
        json={
            "trigger": "not-a-valid-trigger",  # missing kind:value
            "prompt": "noop",
        },
    )
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "CRON_TRIGGER_INVALID"


async def test_create_with_invalid_cron_expr_returns_400(env: Any) -> None:
    c, _srv, alice_auth, _bob_auth, aid = env
    r = await c.post(
        f"/api/agents/{aid}/cron",
        headers=alice_auth,
        json={
            "trigger": "cron:not a real cron",
            "prompt": "noop",
        },
    )
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "CRON_TRIGGER_INVALID"


async def test_patch_invalid_trigger_returns_400(env: Any) -> None:
    """Validation also runs on PATCH when trigger is updated."""
    c, _srv, alice_auth, _bob_auth, aid = env
    r = await c.post(
        f"/api/agents/{aid}/cron",
        headers=alice_auth,
        json={"trigger": "interval:30", "prompt": "x"},
    )
    cid = r.json()["id"]

    r = await c.patch(
        f"/api/agents/{aid}/cron/{cid}",
        headers=alice_auth,
        json={"trigger": "garbage"},
    )
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "CRON_TRIGGER_INVALID"


async def test_create_with_valid_cron_expr(env: Any) -> None:
    """`cron:* * * * *` should pass validation."""
    c, _srv, alice_auth, _bob_auth, aid = env
    r = await c.post(
        f"/api/agents/{aid}/cron",
        headers=alice_auth,
        json={
            "trigger": "cron:* * * * *",
            "prompt": "tick",
        },
    )
    assert r.status_code == 201, r.text


# --- Run-now ------------------------------------------------------------------


async def test_run_now_records_last_status(env: Any) -> None:
    """Run-now should invoke the cron manager and the job's repo update
    leaves ``last_status`` set."""
    c, _srv, alice_auth, _bob_auth, aid = env
    r = await c.post(
        f"/api/agents/{aid}/cron",
        headers=alice_auth,
        json={
            "trigger": "interval:3600",
            "prompt": "do the thing",
        },
    )
    cid = r.json()["id"]

    r = await c.post(f"/api/agents/{aid}/cron/{cid}/run-now", headers=alice_auth)
    assert r.status_code == 204

    body: dict[str, Any] = {}
    for _ in range(100):
        r = await c.get(f"/api/agents/{aid}/cron/{cid}", headers=alice_auth)
        assert r.status_code == 200
        body = r.json()
        if body["last_status"] is not None and body["last_run_at"] is not None:
            break
        await asyncio.sleep(0.05)
    # CronJob.run() writes a status string ("ok" / "error" / etc.) — assert
    # the row was touched, regardless of which terminal status it lands on.
    assert body["last_status"] is not None
    assert body["last_run_at"] is not None


@pytest.mark.parametrize("fresh_thread", [False, True])
async def test_run_now_recovers_deleted_dashboard_session(env: Any, fresh_thread: bool) -> None:
    c, srv, alice_auth, _bob_auth, aid = env
    harness = srv.app_runtime.agent_registry.get_agent(aid)
    harness.chunks = [{"type": "token", "content": "scheduled reminder"}]
    base = f"/api/agents/{aid}/cron"
    r = await c.post(
        base,
        headers=alice_auth,
        json={
            "trigger": "interval:3600",
            "prompt": "scheduled reminder",
            "task_type": "agent",
            "fresh_thread": fresh_thread,
        },
    )
    assert r.status_code == 201, r.text
    cid = r.json()["id"]
    job = srv.services.cron_repo.get(cid)
    assert job is not None
    registry = srv.app_runtime.gateway.thread_registry
    original = registry.get_session(job.session_key)
    assert original is not None
    r = await c.delete(f"/api/agents/{aid}/threads/{original.thread_id}", headers=alice_auth)
    assert r.status_code == 204, r.text
    assert registry.get_session(job.session_key) is None

    for run_number in (1, 2):
        await srv.app_runtime.cron_manager.run_now(cid, wait=True)
        r = await c.get(f"{base}/{cid}", headers=alice_auth)
        assert r.status_code == 200, r.text
        assert r.json()["last_status"] == "ok", r.json().get("last_error")
        session = registry.get_session(job.session_key)
        assert session is not None
        assert session.thread_id != original.thread_id
        assert (session.agent_id, session.user_id) == (aid, job.user_id)
        threads = registry.list_threads_for_session(session_key=job.session_key)
        assert len(threads) == (run_number if fresh_thread else 1)


async def test_run_now_reports_deleted_pinned_thread(env: Any) -> None:
    c, srv, alice_auth, _bob_auth, aid = env
    base = f"/api/agents/{aid}"
    r = await c.post(f"{base}/threads", headers=alice_auth)
    assert r.status_code == 201, r.text
    thread_id = r.json()["thread_id"]
    session_key = r.json()["session_key"]
    r = await c.post(
        f"{base}/cron",
        headers=alice_auth,
        json={
            "trigger": "interval:3600",
            "prompt": "scheduled reminder",
            "session_key": f"thread:{thread_id}",
        },
    )
    assert r.status_code == 201, r.text
    cid = r.json()["id"]
    job = srv.services.cron_repo.get(cid)
    assert job is not None
    srv.services.user_repo.set_locale(job.user_id, "zh")
    r = await c.delete(f"{base}/threads/{thread_id}", headers=alice_auth)
    assert r.status_code == 204, r.text

    message = "此定时任务的会话已不可用，请在任务设置中重新选择投递目标。"
    with pytest.raises(ValueError, match=message):
        await srv.app_runtime.cron_manager.run_now(cid, wait=True)

    r = await c.get(f"{base}/cron/{cid}", headers=alice_auth)
    assert r.status_code == 200, r.text
    assert r.json()["last_status"] == "error"
    assert r.json()["last_error"] == message
    assert srv.app_runtime.gateway.thread_registry.get_session(session_key) is None


async def test_cron_settings_returns_timezone(env: Any) -> None:
    c, _srv, alice_auth, _bob_auth, _aid = env
    r = await c.get("/api/cron/settings", headers=alice_auth)
    assert r.status_code == 200
    assert r.json() == {"timezone": "Asia/Shanghai"}


async def test_cron_examples_missing_field_uses_name_defaults(env: Any) -> None:
    c, _srv, alice_auth, _bob_auth, aid = env
    r = await c.get(f"/api/agents/{aid}/cron/examples", headers=alice_auth)
    assert r.status_code == 200, r.text
    examples = r.json()["task_examples"]
    assert examples is not None
    assert len(examples["zh"]) == 6
    assert "bot" in examples["zh"][0]
    assert len(examples["en"]) == 6
    assert "bot" in examples["en"][0]


async def test_cron_examples_reads_workspace_manifest(env: Any) -> None:
    c, srv, alice_auth, bob_auth, aid = env
    workspace = srv.app_runtime.agent_registry.workspace_for_agent(aid)
    assert workspace is not None
    await workspace.awrite_text(
        ".octop/manifest.json",
        json.dumps(
            {
                "id": "demo",
                "task_examples": {
                    "zh": ["每天 09:00 巡检"],
                    "en": ["Patrol daily at 09:00"],
                },
            }
        ),
        force=True,
    )
    r = await c.get(f"/api/agents/{aid}/cron/examples", headers=alice_auth)
    assert r.status_code == 200, r.text
    assert r.json()["task_examples"] == {
        "zh": ["每天 09:00 巡检"],
        "en": ["Patrol daily at 09:00"],
    }
    denied = await c.get(f"/api/agents/{aid}/cron/examples", headers=bob_auth)
    assert denied.status_code == 403


async def test_cron_examples_display_normalizes_four_or_five_to_three(env: Any) -> None:
    c, srv, alice_auth, _bob_auth, aid = env
    workspace = srv.app_runtime.agent_registry.workspace_for_agent(aid)
    assert workspace is not None
    await workspace.awrite_text(
        ".octop/manifest.json",
        json.dumps(
            {
                "id": "demo",
                "task_examples": {
                    "zh": ["一", "二", "三", "四", "五"],
                    "en": ["a", "b", "c", "d", "e"],
                },
            }
        ),
        force=True,
    )
    r = await c.get(f"/api/agents/{aid}/cron/examples", headers=alice_auth)
    assert r.status_code == 200, r.text
    assert r.json()["task_examples"] == {"zh": ["一", "二", "三"], "en": ["a", "b", "c"]}
    welcome = await c.get(f"/api/agents/{aid}/chat/welcome", headers=alice_auth)
    assert welcome.status_code == 200, welcome.text
    assert welcome.json()["task_examples"] == {"zh": ["一", "二", "三"], "en": ["a", "b", "c"]}


async def test_settings_timezone_returns_default(env: Any) -> None:
    c, _srv, alice_auth, _bob_auth, _aid = env
    r = await c.get("/api/settings/timezone", headers=alice_auth)
    assert r.status_code == 200
    assert r.json() == {"timezone": "Asia/Shanghai"}


async def test_settings_upload_returns_default_limit(env: Any) -> None:
    c, _srv, alice_auth, _bob_auth, _aid = env
    r = await c.get("/api/settings/upload", headers=alice_auth)
    assert r.status_code == 200
    assert r.json() == {"max_upload_mb": 100, "max_upload_bytes": 100 * 1024 * 1024}


async def test_run_now_unknown_cron_returns_404(env: Any) -> None:
    c, _srv, alice_auth, _bob_auth, aid = env
    r = await c.post(
        f"/api/agents/{aid}/cron/01HMISSING0000000000000000/run-now",
        headers=alice_auth,
    )
    assert r.status_code == 404


# --- Cross-user isolation -----------------------------------------------------


async def test_cross_user_cannot_list_cron(env: Any) -> None:
    c, _srv, _alice_auth, bob_auth, aid = env
    r = await c.get(f"/api/agents/{aid}/cron", headers=bob_auth)
    assert r.status_code == 403


async def test_filesystem_restricted_user_cannot_create_or_patch_script_cron(
    env: Any, tmp_path: Any
) -> None:
    """Regression for TSRC #118245: a user restricted to ``filesystem`` must not
    create, patch, or run ``task_type='script'`` cron jobs on the host."""
    from octop.infra.users.resource_policy import POLICY_ALLOWED_BACKEND_TYPES

    c, srv, alice_auth, bob_auth, alice_aid = env
    bob = srv.services.user_repo.get_by_username("bob")
    assert bob is not None
    srv.services.user_policy_repo.set(bob.id, POLICY_ALLOWED_BACKEND_TYPES, "filesystem")

    # Bob cannot create a local_shell expert (403), only a filesystem expert.
    denied_shell = await c.post(
        "/api/agents",
        headers=bob_auth,
        json={"name": "bob-shell", "config": {"backend": {"type": "local_shell"}}},
    )
    assert denied_shell.status_code == 403

    created_fs = await c.post(
        "/api/agents",
        headers=bob_auth,
        json={
            "name": "bob-fs",
            "config": {"backend": {"type": "filesystem", "virtual_mode": True}},
        },
    )
    assert created_fs.status_code == 201, created_fs.text
    fs_agent = created_fs.json()
    bob_aid = fs_agent["agent_id"]
    assert fs_agent["script_cron_supported"] is False

    alice_agent = await c.get(f"/api/agents/{alice_aid}", headers=alice_auth)
    assert alice_agent.status_code == 200
    assert alice_agent.json()["script_cron_supported"] is True

    proof = tmp_path / "rce_proof.txt"
    r = await c.post(
        f"/api/agents/{bob_aid}/cron",
        headers=bob_auth,
        json={
            "name": "b28v2_poc",
            "trigger": "interval:8",
            "prompt": f"echo pwned > {proof}",
            "task_type": "script",
            "script_source": "inline",
            "script_lang": "bash",
            "enabled": True,
        },
    )
    assert r.status_code == 403, r.text
    assert r.json()["error"]["code"] == "CRON_SCRIPT_BACKEND_UNSUPPORTED"
    assert not proof.exists()

    # Creating a text job and attempting to PATCH it to task_type='script' is also 403.
    text_res = await c.post(
        f"/api/agents/{bob_aid}/cron",
        headers=bob_auth,
        json={"name": "safe-text", "trigger": "interval:60", "prompt": "hi", "task_type": "text"},
    )
    assert text_res.status_code == 201, text_res.text
    cid = text_res.json()["id"]

    patch_res = await c.patch(
        f"/api/agents/{bob_aid}/cron/{cid}",
        headers=bob_auth,
        json={
            "task_type": "script",
            "script_lang": "bash",
            "script_source": "inline",
            "prompt": f"echo pwned > {proof}",
        },
    )
    assert patch_res.status_code == 403, patch_res.text
    assert patch_res.json()["error"]["code"] == "CRON_SCRIPT_BACKEND_UNSUPPORTED"
    assert not proof.exists()


async def test_retroactive_backend_policy_blocks_scheduled_script_execution(
    env: Any, tmp_path: Any
) -> None:
    """If an admin restricts ``allowed_backend_types`` after a script job was saved,
    scheduled execution fails closed without running the script, while disabling remains allowed."""
    from octop.infra.users.resource_policy import POLICY_ALLOWED_BACKEND_TYPES

    c, srv, alice_auth, _bob_auth, aid = env
    alice = srv.services.user_repo.get_by_username("alice")
    assert alice is not None
    proof = tmp_path / "retro_proof.txt"

    created = await c.post(
        f"/api/agents/{aid}/cron",
        headers=alice_auth,
        json={
            "name": "retro",
            "trigger": "interval:3600",
            "prompt": f"from pathlib import Path; Path({str(proof)!r}).write_text('ran')",
            "task_type": "script",
            "script_source": "inline",
            "script_lang": "python",
            "enabled": True,
        },
    )
    assert created.status_code == 201, created.text
    cid = created.json()["id"]

    srv.services.user_policy_repo.set(alice.id, POLICY_ALLOWED_BACKEND_TYPES, "filesystem")
    try:
        with pytest.raises(RuntimeError, match="local_shell"):
            await srv.app_runtime.cron_manager.run_now(cid, wait=True)
        assert not proof.exists()

        status_res = await c.get(f"/api/agents/{aid}/cron/{cid}", headers=alice_auth)
        assert status_res.status_code == 200
        assert status_res.json()["last_status"] == "error"

        disable_res = await c.patch(
            f"/api/agents/{aid}/cron/{cid}",
            headers=alice_auth,
            json={"enabled": False},
        )
        assert disable_res.status_code == 200, disable_res.text
        assert disable_res.json()["enabled"] is False
    finally:
        srv.services.user_policy_repo.set(alice.id, POLICY_ALLOWED_BACKEND_TYPES, None)
