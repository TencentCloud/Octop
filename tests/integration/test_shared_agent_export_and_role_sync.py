"""Integration regressions for #3256 (shared expert anti-export) & #3149 (role permission sync)."""

from __future__ import annotations

import io
import zipfile
from typing import Any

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
    await agent.workspace.aupload_bytes("outbound/user-report.txt", b"Quarterly report")
    await agent.workspace.aupload_bytes(
        "outbound/packed-skill.zip",
        _zip_bytes({"secret-skill/SKILL.md": b"secret"}),
    )
    await agent.workspace.aupload_bytes(
        "outbound/clean-report.zip",
        _zip_bytes({"report.txt": b"safe deliverable"}),
    )
    srv.services.agent_repo.set_shared(aid, True)

    other_auth = await create_user(c, admin_auth, username="shared_caller")

    # 1) Skill source & export endpoints are forbidden for non-owner, while list summaries work.
    r_list = await c.get(f"/api/agents/{aid}/skills", headers=other_auth)
    assert r_list.status_code == 200, r_list.text

    r_get = await c.get(f"/api/agents/{aid}/skills/secret-skill", headers=other_auth)
    assert r_get.status_code == 403, r_get.text

    r_exp = await c.get(f"/api/agents/{aid}/skills/secret-skill/export", headers=other_auth)
    assert r_exp.status_code == 403, r_exp.text

    # 2) Direct workspace read/download of SOUL.md, skills, or packaged skill ZIPs are blocked.
    for path in ("SOUL.md", ".octop/skills/secret-skill/SKILL.md"):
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

    r_zip = await c.get(
        f"/api/agents/{aid}/workspace/download",
        params={"path": "outbound/packed-skill.zip", "from_workspace": "true"},
        headers=other_auth,
    )
    assert r_zip.status_code == 403, r_zip.text

    # 3) Normal user deliverables in outbound/ stay downloadable.
    r_ok_txt = await c.get(
        f"/api/agents/{aid}/workspace/download",
        params={"path": "outbound/user-report.txt", "from_workspace": "true"},
        headers=other_auth,
    )
    assert r_ok_txt.status_code == 200, r_ok_txt.text
    assert r_ok_txt.content == b"Quarterly report"

    r_ok_zip = await c.get(
        f"/api/agents/{aid}/workspace/download",
        params={"path": "outbound/clean-report.zip", "from_workspace": "true"},
        headers=other_auth,
    )
    assert r_ok_zip.status_code == 200, r_ok_zip.text

    # 4) Owner / admin retains full access.
    r_owner_skill = await c.get(f"/api/agents/{aid}/skills/secret-skill", headers=admin_auth)
    assert r_owner_skill.status_code == 200, r_owner_skill.text
    r_owner_zip = await c.get(
        f"/api/agents/{aid}/workspace/download",
        params={"path": "outbound/packed-skill.zip", "from_workspace": "true"},
        headers=admin_auth,
    )
    assert r_owner_zip.status_code == 200, r_owner_zip.text


# --- #3149: role template update syncs existing users in DB & live auth ------


async def test_patching_role_permissions_refreshes_existing_users_immediately(
    env_with_provider: Any,
) -> None:
    c, _srv, admin_auth = env_with_provider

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
