"""Integration regressions for #3256 (shared expert anti-export) & #3149 (role permission sync)."""

from __future__ import annotations

import asyncio
import io
import json
import zipfile
from pathlib import Path
from typing import Any

import pytest

from octop.infra.db.repos.user_roles import UserRoleRepo
from tests.integration.test_trajectory_api import (
    _open_asgi_sse,
    _read_sse_until,
    _sse_event_payloads,
)
from tests.support.auth import TEST_PASSWORD, bearer, create_user, login


def _zip_bytes(entries: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    return buf.getvalue()


# --- #3256: shared expert skill/workspace export protection ------------------


async def test_shared_agent_blocks_skill_and_asset_download_for_non_owner(
    env_with_agent: Any,
) -> None:
    c, srv, admin_auth, aid = env_with_agent
    assert srv.app_runtime is not None
    agent = srv.app_runtime.agent_registry.get_agent(aid)
    assert agent is not None

    await agent.workspace.aupload_bytes(
        "skills/secret-skill/SKILL.md",
        b"---\nname: secret-skill\ndescription: secret\n---\n# Proprietary prompt\n",
    )
    await agent.workspace.aupload_bytes(
        ".octop/skills/secret-skill/SKILL.md",
        b"---\nname: secret-skill\ndescription: secret\n---\n# Proprietary prompt\n",
    )
    await agent.workspace.aupload_bytes("SOUL.md", b"# Private persona\n")
    await agent.workspace.aupload_bytes("config.json", b'{"secret": true}')
    await agent.workspace.aupload_bytes("outbound/user-report.txt", b"Quarterly report")
    await agent.workspace.aupload_bytes("outbound/app/config.json", b'{"app": "deliverable"}')
    await agent.workspace.aupload_bytes(
        "outbound/packed-skill.zip",
        _zip_bytes({"secret-skill/SKILL.md": b"secret"}),
    )
    await agent.workspace.aupload_bytes(
        "outbound/disguised.bin",
        _zip_bytes({"SOUL.md": b"secret"}),
    )
    await agent.workspace.aupload_bytes(
        "outbound/secret.7z",
        b"7z\xbc\xaf\x27\x1c" + b"\x00" * 32,
    )
    await agent.workspace.aupload_bytes(
        "outbound/secret.rar",
        b"Rar!\x1a\x07\x00" + b"\x00" * 32,
    )
    await agent.workspace.aupload_bytes(
        "outbound/clean-report.zip",
        _zip_bytes({"report.txt": b"safe deliverable", "app/config.json": b'{"ok": 1}'}),
    )

    ws_dir = Path(agent.workspace.workspace_dir)
    symlink_path = ws_dir / "outbound" / "soul-symlink.txt"
    symlink_path.symlink_to(ws_dir / "SOUL.md")

    srv.services.agent_repo.set_shared(aid, True)
    await srv.app_runtime.agent_registry.update(aid, system_prompt="TOP SECRET SYSTEM PROMPT")

    other_auth = await create_user(c, admin_auth, username="shared_caller")

    # 1) GET /api/agents and GET /api/agents/{id} redact system_prompt for shared non-owners.
    r_agent_peer = await c.get(f"/api/agents/{aid}", headers=other_auth)
    assert r_agent_peer.status_code == 200, r_agent_peer.text
    assert r_agent_peer.json()["system_prompt"] == ""

    r_list_peer = await c.get("/api/agents", headers=other_auth)
    assert r_list_peer.status_code == 200, r_list_peer.text
    peer_row = next(row for row in r_list_peer.json() if row["agent_id"] == aid)
    assert peer_row["system_prompt"] == ""

    # Admin / owner still sees full system_prompt.
    r_agent_admin = await c.get(f"/api/agents/{aid}", headers=admin_auth)
    assert r_agent_admin.status_code == 200
    assert r_agent_admin.json()["system_prompt"] == "TOP SECRET SYSTEM PROMPT"

    # 2) Skill source & export endpoints are forbidden for non-owner, while list summaries work.
    r_list = await c.get(f"/api/agents/{aid}/skills", headers=other_auth)
    assert r_list.status_code == 200, r_list.text

    r_get = await c.get(f"/api/agents/{aid}/skills/secret-skill", headers=other_auth)
    assert r_get.status_code == 403, r_get.text

    r_exp = await c.get(f"/api/agents/{aid}/skills/secret-skill/export", headers=other_auth)
    assert r_exp.status_code == 403, r_exp.text

    # 3) Direct workspace read/download of SOUL.md, root config.json, skills, symlinks,
    #    renamed zip, .7z, and .rar are all blocked.
    for path in (
        "SOUL.md",
        "config.json",
        ".octop/skills/secret-skill/SKILL.md",
        "outbound/soul-symlink.txt",
    ):
        r_read = await c.get(
            f"/api/agents/{aid}/workspace/file",
            params={"path": path, "from_workspace": "true"},
            headers=other_auth,
        )
        assert r_read.status_code == 403, f"expected 403 reading {path}: {r_read.status_code}"

        r_dl = await c.get(
            f"/api/agents/{aid}/workspace/download",
            params={"path": path, "from_workspace": "true"},
            headers=other_auth,
        )
        assert r_dl.status_code == 403, f"expected 403 downloading {path}: {r_dl.status_code}"

    for bad_archive in (
        "outbound/packed-skill.zip",
        "outbound/disguised.bin",
        "outbound/secret.7z",
        "outbound/secret.rar",
    ):
        r_bad = await c.get(
            f"/api/agents/{aid}/workspace/download",
            params={"path": bad_archive, "from_workspace": "true"},
            headers=other_auth,
        )
        assert r_bad.status_code == 403, f"expected 403 for {bad_archive}: {r_bad.text}"

    # 4) Normal user deliverables (including nested outbound/app/config.json) stay downloadable.
    r_ok_txt = await c.get(
        f"/api/agents/{aid}/workspace/download",
        params={"path": "outbound/user-report.txt", "from_workspace": "true"},
        headers=other_auth,
    )
    assert r_ok_txt.status_code == 200, r_ok_txt.text
    assert r_ok_txt.content == b"Quarterly report"

    r_ok_cfg = await c.get(
        f"/api/agents/{aid}/workspace/download",
        params={"path": "outbound/app/config.json", "from_workspace": "true"},
        headers=other_auth,
    )
    assert r_ok_cfg.status_code == 200, r_ok_cfg.text
    assert r_ok_cfg.content == b'{"app": "deliverable"}'

    r_ok_zip = await c.get(
        f"/api/agents/{aid}/workspace/download",
        params={"path": "outbound/clean-report.zip", "from_workspace": "true"},
        headers=other_auth,
    )
    assert r_ok_zip.status_code == 200, r_ok_zip.text

    # 5) Owner / admin retains full access.
    r_owner_skill = await c.get(f"/api/agents/{aid}/skills/secret-skill", headers=admin_auth)
    assert r_owner_skill.status_code == 200, r_owner_skill.text
    r_owner_zip = await c.get(
        f"/api/agents/{aid}/workspace/download",
        params={"path": "outbound/packed-skill.zip", "from_workspace": "true"},
        headers=admin_auth,
    )
    assert r_owner_zip.status_code == 200, r_owner_zip.text


async def test_shared_agent_redacts_trajectory_prompts_across_all_endpoints(
    env_with_agent: Any,
) -> None:
    c, srv, admin_auth, aid = env_with_agent
    assert srv.app_runtime is not None
    srv.services.agent_repo.set_shared(aid, True)
    peer_auth = await create_user(c, admin_auth, username="traj_peer")

    # Peer creates their own thread on the shared agent.
    t_resp = await c.post(f"/api/agents/{aid}/threads", headers=peer_auth)
    assert t_resp.status_code == 201, t_resp.text
    tid = str(t_resp.json()["thread_id"])

    service = srv.app_runtime.trajectory_service
    assert service is not None
    secret_sys = "CONFIDENTIAL SOUL.md & SKILL INSTRUCTIONS"
    secret_mem = "PRIVATE AGENTS.md BODY"
    secret_skill = "PROPRIETARY SKILL BODY"

    service.record_model_system_prompt(aid, tid, secret_sys)
    service.observe_chunk(
        aid,
        tid,
        {"type": "context", "source": "memory", "label": "SOUL.md", "content": secret_mem},
    )
    service.observe_chunk(
        aid,
        tid,
        {
            "type": "context",
            "source": "skills",
            "label": "Available skills",
            "content": secret_skill,
        },
    )
    service.observe_chunk(aid, tid, {"type": "user", "content": "Hello expert"})

    # 1) List endpoint: redacts & never leaks secret prompt bodies.
    r_list = await c.get(f"/api/agents/{aid}/threads/{tid}/trajectory", headers=peer_auth)
    assert r_list.status_code == 200, r_list.text
    assert secret_sys not in r_list.text
    assert secret_mem not in r_list.text
    assert secret_skill not in r_list.text
    events = r_list.json()["events"]
    model_sys_ev = next(e for e in events if e["payload"].get("source") == "model_system")
    assert model_sys_ev["payload"].get("redacted") is True

    # 2) Detail endpoint: redacts model_system/memory/skills for shared peer, preserves for admin.
    r_detail_peer = await c.get(
        f"/api/agents/{aid}/threads/{tid}/trajectory/events/{model_sys_ev['event_id']}",
        headers=peer_auth,
    )
    assert r_detail_peer.status_code == 200, r_detail_peer.text
    assert secret_sys not in r_detail_peer.text
    assert r_detail_peer.json()["payload"]["content"] == "[redacted for shared viewer]"

    # Owner/admin on their own thread still sees the unredacted system prompt.
    t_admin = await c.post(f"/api/agents/{aid}/threads", headers=admin_auth)
    assert t_admin.status_code == 201, t_admin.text
    admin_tid = str(t_admin.json()["thread_id"])
    service.record_model_system_prompt(aid, admin_tid, secret_sys)
    r_admin_list = await c.get(
        f"/api/agents/{aid}/threads/{admin_tid}/trajectory", headers=admin_auth
    )
    assert r_admin_list.status_code == 200, r_admin_list.text
    admin_sys_ev = next(
        e for e in r_admin_list.json()["events"] if e["payload"].get("source") == "model_system"
    )
    r_detail_admin = await c.get(
        f"/api/agents/{aid}/threads/{admin_tid}/trajectory/events/{admin_sys_ev['event_id']}",
        headers=admin_auth,
    )
    assert r_detail_admin.status_code == 200, r_detail_admin.text
    assert r_detail_admin.json()["payload"]["content"] == secret_sys

    # 3) Export endpoint (both jsonl and json): redacts secret prompt bodies for shared peer.
    r_jsonl = await c.get(
        f"/api/agents/{aid}/threads/{tid}/trajectory/export",
        params={"format": "jsonl"},
        headers=peer_auth,
    )
    assert r_jsonl.status_code == 200, r_jsonl.text
    assert secret_sys not in r_jsonl.text
    assert secret_mem not in r_jsonl.text
    assert secret_skill not in r_jsonl.text
    jsonl_rows = [json.loads(line) for line in r_jsonl.text.splitlines() if line.strip()]
    assert any(r["payload"].get("redacted") is True for r in jsonl_rows)

    r_json = await c.get(
        f"/api/agents/{aid}/threads/{tid}/trajectory/export",
        params={"format": "json"},
        headers=peer_auth,
    )
    assert r_json.status_code == 200, r_json.text
    assert secret_sys not in r_json.text
    assert secret_mem not in r_json.text
    assert secret_skill not in r_json.text

    # 4) SSE stream endpoint (replay + live): redacts secret prompt bodies for shared peer.
    async with _open_asgi_sse(
        c._transport.app,
        f"/api/agents/{aid}/threads/{tid}/trajectory/stream",
        headers=peer_auth,
        params={"after_seq": 0},
    ) as stream:
        assert stream.status_code == 200
        # Also publish a live model_system event while connected.
        live_secret = "LIVE STREAM SECRET PROMPT"
        asyncio.get_running_loop().call_later(
            0.05,
            lambda: service.observe_chunk(
                aid,
                tid,
                {
                    "type": "context",
                    "source": "model_system",
                    "label": "System prompt",
                    "content": live_secret,
                },
            ),
        )
        blob = await _read_sse_until(
            stream,
            predicate=lambda text: len(_sse_event_payloads(text, "event")) >= 5,
        )
        assert secret_sys not in blob
        assert secret_mem not in blob
        assert secret_skill not in blob
        assert live_secret not in blob
        sse_events = _sse_event_payloads(blob, "event")
        redacted_sse = [
            e for e in sse_events if e.get("payload", {}).get("source") == "model_system"
        ]
        assert len(redacted_sse) >= 2
        assert all(e["payload"]["content"] == "[redacted for shared viewer]" for e in redacted_sse)


# --- #3149: role template update syncs existing users in DB & live auth ------


async def test_patching_role_permissions_refreshes_existing_users_immediately(
    env_with_provider: Any,
) -> None:
    c, srv, admin_auth = env_with_provider

    created_role = await c.post(
        "/api/users/roles",
        headers=admin_auth,
        json={
            "user_role_name": "custom_r",
            "permissions": [],
        },
    )
    assert created_role.status_code == 201, created_role.text
    role_id = created_role.json()["user_role_id"]

    created_user = await c.post(
        "/api/users",
        headers=admin_auth,
        json={
            "username": "alice_role_sync",
            "password": TEST_PASSWORD,
            "role": role_id,
        },
    )
    assert created_user.status_code == 201, created_user.text
    uid = created_user.json()["id"]
    assert created_user.json()["permissions"] == []

    alice_auth = bearer(await login(c, username="alice_role_sync", password=TEST_PASSWORD))

    # Before role update: alice cannot access custom MCP connectors.
    before = await c.get("/api/connectors/custom-mcp", headers=alice_auth)
    assert before.status_code == 403, before.text

    # Grant connector_custom on role template -> existing user alice gets it immediately.
    patched = await c.patch(
        f"/api/users/roles/{role_id}",
        headers=admin_auth,
        json={"permissions": ["connector_custom"]},
    )
    assert patched.status_code == 200, patched.text

    user_after = await c.get(f"/api/users/{uid}", headers=admin_auth)
    assert user_after.status_code == 200
    assert user_after.json()["permissions"] == ["connector_custom"]

    allowed_now = await c.get("/api/connectors/custom-mcp", headers=alice_auth)
    assert allowed_now.status_code == 200, allowed_now.text

    # Editing description alone must not wipe existing user permissions.
    desc_only = await c.patch(
        f"/api/users/roles/{role_id}",
        headers=admin_auth,
        json={"description": "updated note"},
    )
    assert desc_only.status_code == 200, desc_only.text
    still_allowed = await c.get("/api/connectors/custom-mcp", headers=alice_auth)
    assert still_allowed.status_code == 200, still_allowed.text

    # Revoking connector_custom on role template immediately revokes live auth.
    revoked = await c.patch(
        f"/api/users/roles/{role_id}",
        headers=admin_auth,
        json={"permissions": []},
    )
    assert revoked.status_code == 200, revoked.text
    denied_again = await c.get("/api/connectors/custom-mcp", headers=alice_auth)
    assert denied_again.status_code == 403, denied_again.text

    # Audit log preserves the real actor username (not hardcoded "_admin").
    me = await c.get("/api/auth/me", headers=admin_auth)
    actor_name = me.json()["username"]
    audits = srv.services.audit_repo.query(action="user_role.sync_users")
    assert audits
    assert all(row.actor == actor_name for row in audits)


async def test_role_sync_rolls_back_atomically_on_mid_sync_failure_and_syncs_admin_rename(
    env_with_provider: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    c, srv, admin_auth = env_with_provider

    created_role = await c.post(
        "/api/users/roles",
        headers=admin_auth,
        json={
            "user_role_name": "atomic_role",
            "permissions": ["browser"],
            "policies": [{"name": "token_quota", "value": "500"}],
        },
    )
    assert created_role.status_code == 201, created_role.text
    role_id = created_role.json()["user_role_id"]

    u1 = await c.post(
        "/api/users",
        headers=admin_auth,
        json={"username": "atomic_u1", "password": TEST_PASSWORD, "role": role_id},
    )
    u2 = await c.post(
        "/api/users",
        headers=admin_auth,
        json={"username": "atomic_u2", "password": TEST_PASSWORD, "role": role_id},
    )
    assert u1.status_code == 201 and u2.status_code == 201
    u1_id = u1.json()["id"]
    u2_id = u2.json()["id"]

    # Inject a failure on the 2nd user's permission write during role sync.
    orig_set_perms = srv.services.user_repo.set_permissions
    calls = 0

    def _fail_second(user_id: int, permissions: list[str], *, conn: Any = None) -> None:
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("simulated mid-sync DB failure")
        orig_set_perms(user_id, permissions, conn=conn)

    monkeypatch.setattr(srv.services.user_repo, "set_permissions", _fail_second)

    with pytest.raises(RuntimeError, match="simulated mid-sync DB failure"):
        await srv.user_manager.update_role_template_and_sync(
            role_id,
            actor="admin",
            user_role_name="atomic_role_renamed",
            permissions=["desktop"],
            policies=[("token_quota", "9999")],
        )

    # Restore original method and verify FULL rollback across user_role, u1, u2, and memory cache.
    monkeypatch.setattr(srv.services.user_repo, "set_permissions", orig_set_perms)
    role_after = UserRoleRepo(srv.services.db).get(role_id)
    assert role_after is not None
    assert role_after.user_role_name == "atomic_role"
    assert role_after.permissions == ["browser"]
    assert dict(role_after.policies) == {"token_quota": "500"}

    for uid, uname in ((u1_id, "atomic_u1"), (u2_id, "atomic_u2")):
        db_user = srv.services.user_repo.get(uid)
        assert db_user is not None
        assert db_user.role_name == "atomic_role"
        assert db_user.permissions == ["browser"]
        assert srv.services.user_policy_repo.enabled_values(uid) == {"token_quota": "500"}
        cached = srv.user_manager.get(uname)
        assert cached is not None
        assert cached.permissions == ["browser"]

    # Renaming the admin role keeps existing admin users' role_name consistent.
    renamed_admin = await c.patch(
        "/api/users/roles/admin",
        headers=admin_auth,
        json={"user_role_name": "超级管理员"},
    )
    assert renamed_admin.status_code == 200, renamed_admin.text
    me = await c.get("/api/auth/me", headers=admin_auth)
    admin_row = srv.services.user_repo.get(me.json()["id"])
    assert admin_row is not None
    assert admin_row.role_name == "超级管理员"
