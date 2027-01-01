"""Role templates supply defaults; users.role stores the template public id."""

from __future__ import annotations

from tests.support.auth import TEST_PASSWORD, bearer, login


async def test_builtin_roles_invite_reads_role_at_redeem(env):
    c, _srv, auth = env
    listed = await c.get("/api/users/roles", headers=auth)
    assert listed.status_code == 200, listed.text
    by_id = {row["user_role_id"]: row for row in listed.json()}
    assert by_id["admin"]["deletable"] is False
    assert by_id["admin"]["immutable"] is True
    assert by_id["admin"]["policies"] == []
    assert by_id["admin"]["system_role"] == "admin"
    assert by_id["user"]["deletable"] is False
    assert "channels" in by_id["user"]["permissions"]
    assert by_id["user"]["policies"] == []

    denied = await c.delete("/api/users/roles/admin", headers=auth)
    assert denied.status_code == 403
    denied_user = await c.delete("/api/users/roles/user", headers=auth)
    assert denied_user.status_code == 403

    created = await c.post(
        "/api/users/roles",
        headers=auth,
        json={
            "user_role_name": "分析师",
            "description": "只读分析工作",
            "permissions": ["browser"],
            "policies": [{"name": "token_quota", "value": "1000"}],
        },
    )
    assert created.status_code == 201, created.text
    role = created.json()
    assert role["description"] == "只读分析工作"
    assert role["policies"] == [{"name": "token_quota", "value": "1000"}]
    assert role["workspace_root_dir"] is None
    assert role["max_agents"] is None

    user = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "carol",
            "password": "TestPass12",
            "role": role["user_role_id"],
            "permissions": ["browser"],
            "role_name": "分析师",
            "token_quota": 1000,
        },
    )
    assert user.status_code == 201, user.text
    assert user.json()["role"] == role["user_role_id"]
    assert user.json()["role_name"] == "分析师"
    assert "user_role_id" not in user.json()
    uid = user.json()["id"]

    renamed = await c.patch(
        f"/api/users/roles/{role['user_role_id']}",
        headers=auth,
        json={
            "user_role_name": "分析",
            "permissions": ["desktop"],
            "policies": [{"name": "token_quota", "value": "5"}],
        },
    )
    assert renamed.status_code == 200, renamed.text
    synced = await c.get(f"/api/users/{uid}", headers=auth)
    assert synced.json()["role_name"] == "分析"
    assert synced.json()["permissions"] == ["desktop"]
    assert synced.json()["token_quota"] == 5

    # Still assigned — delete must be refused.
    blocked = await c.delete(f"/api/users/roles/{role['user_role_id']}", headers=auth)
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "USER_ROLE_IN_USE"

    # Switch to built-in user (clears template policies), then delete template.
    reassigned = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"role": "user"},
    )
    assert reassigned.status_code == 200, reassigned.text
    assert reassigned.json()["role"] == "user"
    assert reassigned.json()["token_quota"] is None

    deleted = await c.delete(f"/api/users/roles/{role['user_role_id']}", headers=auth)
    assert deleted.status_code == 204

    invite = await c.post(
        "/api/users/invites",
        headers=auth,
        json={"role": "user", "note": "later"},
    )
    assert invite.status_code == 201, invite.text
    assert invite.json()["role_name"] == "用户"
    assert invite.json()["role"] == "user"
    assert "user_role_id" not in invite.json()
    assert "system_role" not in invite.json()

    patched = await c.patch(
        "/api/users/roles/user",
        headers=auth,
        json={"user_role_name": "普通用户", "permissions": ["browser"]},
    )
    assert patched.status_code == 200, patched.text

    redeem = await c.post(
        "/api/auth/invite/redeem",
        json={
            "code": invite.json()["code"],
            "username": "invited_one",
            "password": "InvitePass12",
        },
    )
    assert redeem.status_code == 200, redeem.text
    assert redeem.json()["user"]["role"] == "user"
    assert redeem.json()["user"]["permissions"] == ["browser"]

    invited = await c.get("/api/users", headers=auth)
    row = next(item for item in invited.json() if item["username"] == "invited_one")
    assert row["role"] == "user"
    assert row["role_name"] == "普通用户"
    assert row["permissions"] == ["browser"]

    me = await c.get("/api/auth/me", headers=auth)
    admin_id = me.json()["id"]
    admin_row = next(item for item in invited.json() if item["id"] == admin_id)
    assert admin_row["role"] == "admin"
    assert admin_row["role_name"] == "管理员"


async def test_role_patch_without_policies_keeps_existing_policies(env):
    c, _srv, auth = env
    created = await c.post(
        "/api/users/roles",
        headers=auth,
        json={
            "user_role_name": "限额",
            "permissions": ["browser"],
            "policies": [
                {"name": "token_quota", "value": "1000"},
                {"name": "max_agents", "value": "3"},
            ],
        },
    )
    assert created.status_code == 201, created.text
    role_id = created.json()["user_role_id"]

    patched = await c.patch(
        f"/api/users/roles/{role_id}",
        headers=auth,
        json={"permissions": ["desktop"]},
    )
    assert patched.status_code == 200, patched.text
    names = {item["name"]: item["value"] for item in patched.json()["policies"]}
    assert names == {"token_quota": "1000", "max_agents": "3"}


async def test_redeem_fails_when_named_role_is_gone(env):
    c, _srv, auth = env
    created = await c.post(
        "/api/users/roles",
        headers=auth,
        json={"user_role_name": "临时", "permissions": ["browser"]},
    )
    assert created.status_code == 201, created.text
    role_id = created.json()["user_role_id"]
    invite = await c.post(
        "/api/users/invites",
        headers=auth,
        json={"role": role_id},
    )
    assert invite.status_code == 201, invite.text
    deleted = await c.delete(f"/api/users/roles/{role_id}", headers=auth)
    assert deleted.status_code == 204, deleted.text

    redeem = await c.post(
        "/api/auth/invite/redeem",
        json={
            "code": invite.json()["code"],
            "username": "missing_role",
            "password": "InvitePass12",
        },
    )
    assert redeem.status_code == 409, redeem.text
    assert redeem.json()["error"]["code"] == "INVITE_ROLE_MISSING"
    listed = await c.get("/api/users", headers=auth)
    assert all(item["username"] != "missing_role" for item in listed.json())


async def test_non_admin_cannot_grant_administrator(env):
    c, srv, auth = env
    created = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "clerk",
            "password": TEST_PASSWORD,
            "role": "user",
            "permissions": ["users"],
        },
    )
    assert created.status_code == 201, created.text
    clerk = bearer(await login(c, username="clerk", password=TEST_PASSWORD))

    denied_user = await c.post(
        "/api/users",
        headers=clerk,
        json={"username": "boss", "password": TEST_PASSWORD, "role": "admin"},
    )
    assert denied_user.status_code == 403, denied_user.text

    denied_invite = await c.post(
        "/api/users/invites",
        headers=clerk,
        json={"role": "admin"},
    )
    assert denied_invite.status_code == 403, denied_invite.text

    role = await c.post(
        "/api/users/roles",
        headers=auth,
        json={"user_role_name": "Browser access", "permissions": ["browser"]},
    )
    assert role.status_code == 201, role.text
    browser_role_id = role.json()["user_role_id"]
    for role_id in ("admin", browser_role_id, None):
        invited = await c.post("/api/users/invites", headers=auth, json={"role": role_id})
        assert invited.status_code == 201, invited.text
        path = f"/api/users/invites/{invited.json()['id']}"
        if role_id == browser_role_id:
            # Legacy invitations stored the role name only.
            with srv.services.db.transaction() as conn:
                conn.execute(
                    "UPDATE user_invites SET role = NULL WHERE id = ?", (invited.json()["id"],)
                )
        disabled = await c.patch(path, headers=clerk, json={"enabled": False})
        assert disabled.status_code == 200, disabled.text
        assert disabled.json()["status"] == "disabled"

        reenabled = await c.patch(path, headers=clerk, json={"enabled": True})
        assert reenabled.status_code == (200 if role_id is None else 403), reenabled.text
        admin_enabled = await c.patch(path, headers=auth, json={"enabled": True})
        assert admin_enabled.status_code == 200, admin_enabled.text
        assert admin_enabled.json()["status"] == "active"

    target = created.json()["id"]
    denied_patch = await c.patch(
        f"/api/users/{target}",
        headers=clerk,
        json={"role": "admin"},
    )
    assert denied_patch.status_code == 403, denied_patch.text


_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01"
    b"\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)


async def test_user_and_role_avatars_roundtrip(env):
    c, _srv, auth = env
    me = await c.get("/api/auth/me", headers=auth)
    user_id = me.json()["id"]
    uploaded = await c.post(
        f"/api/users/{user_id}/avatar",
        headers=auth,
        files={"file": ("avatar.png", _PNG, "image/png")},
    )
    assert uploaded.status_code == 201, uploaded.text
    avatar_url = uploaded.json()["avatar_url"]
    assert avatar_url.startswith(f"/api/users/{user_id}/avatar?v=")
    fetched = await c.get(f"/api/users/{user_id}/avatar", headers=auth)
    assert fetched.status_code == 200
    assert fetched.headers["content-type"].startswith("image/png")
    assert fetched.content == _PNG

    role = await c.post(
        "/api/users/roles",
        headers=auth,
        json={"user_role_name": "带头像", "permissions": ["browser"]},
    )
    assert role.status_code == 201, role.text
    role_id = role.json()["user_role_id"]
    role_upload = await c.post(
        f"/api/users/roles/{role_id}/avatar",
        headers=auth,
        files={"file": ("avatar.png", _PNG, "image/png")},
    )
    assert role_upload.status_code == 201, role_upload.text
    listed = await c.get("/api/users/roles", headers=auth)
    saved = next(item for item in listed.json() if item["user_role_id"] == role_id)
    assert saved["avatar_url"].startswith(f"/api/users/roles/{role_id}/avatar?v=")

    chosen = await c.patch(
        f"/api/users/roles/{role_id}",
        headers=auth,
        json={"avatar_icon": "admin"},
    )
    assert chosen.status_code == 200, chosen.text
    assert chosen.json()["avatar_icon"] == "admin"
    assert chosen.json()["avatar_url"] is None
    cleared = await c.get(f"/api/users/roles/{role_id}/avatar", headers=auth)
    assert cleared.status_code == 404

    user_icon = await c.patch(
        f"/api/users/{user_id}",
        headers=auth,
        json={"avatar_icon": "curly"},
    )
    assert user_icon.status_code == 200, user_icon.text
    assert user_icon.json()["avatar_icon"] == "curly"
    assert user_icon.json()["avatar_url"] is None
    invalid = await c.patch(
        f"/api/users/{user_id}",
        headers=auth,
        json={"avatar_icon": "Not A Icon"},
    )
    assert invalid.status_code == 400

    removed = await c.delete(f"/api/users/roles/{role_id}", headers=auth)
    assert removed.status_code == 204
    gone = await c.get(f"/api/users/roles/{role_id}/avatar", headers=auth)
    assert gone.status_code == 404


async def test_create_role_accepts_caller_role_id(env):
    c, _srv, auth = env
    created = await c.post(
        "/api/users/roles",
        headers=auth,
        json={
            "user_role_id": "data_analyst",
            "user_role_name": "分析师",
            "permissions": ["browser"],
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["user_role_id"] == "data_analyst"

    middle = await c.post(
        "/api/users/roles",
        headers=auth,
        json={"user_role_id": "a__b", "user_role_name": "双下划线", "permissions": []},
    )
    assert middle.status_code == 201, middle.text
    assert middle.json()["user_role_id"] == "a__b"

    for role_id in ("_analyst", "analyst_", "data-analyst", "data1", "分析"):
        rejected = await c.post(
            "/api/users/roles",
            headers=auth,
            json={
                "user_role_id": role_id,
                "user_role_name": f"无效{role_id}",
                "permissions": [],
            },
        )
        assert rejected.status_code == 400, rejected.text
        assert rejected.json()["error"]["code"] == "USER_ROLE_ID_INVALID"

    taken = await c.post(
        "/api/users/roles",
        headers=auth,
        json={
            "user_role_id": "data_analyst",
            "user_role_name": "另一个分析师",
            "permissions": [],
        },
    )
    assert taken.status_code == 409, taken.text
    assert taken.json()["error"]["code"] == "USER_ROLE_ID_TAKEN"

    builtin = await c.post(
        "/api/users/roles",
        headers=auth,
        json={
            "user_role_id": "admin",
            "user_role_name": "另一个管理员",
            "permissions": [],
        },
    )
    assert builtin.status_code == 409, builtin.text
    assert builtin.json()["error"]["code"] == "USER_ROLE_ID_TAKEN"


async def test_create_user_bootstraps_selected_expert(env):
    c, _srv, auth = env
    created = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "with_expert",
            "password": TEST_PASSWORD,
            "role": "user",
            "create_default_expert": True,
            "expert_template_id": "general-assistant",
        },
    )
    assert created.status_code == 201, created.text
    user_id = created.json()["id"]
    agents = await c.get("/api/agents", headers=auth, params={"scope": "all"})
    assert agents.status_code == 200, agents.text
    owned = [row for row in agents.json() if row["user_id"] == user_id]
    assert len(owned) == 1
    assert owned[0]["template_name"] == "general-assistant"


async def test_create_user_keeps_user_when_expert_template_missing(env):
    c, _srv, auth = env
    created = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "no_expert",
            "password": TEST_PASSWORD,
            "role": "user",
            "create_default_expert": True,
            "expert_template_id": "not-a-real-template",
        },
    )
    assert created.status_code == 201, created.text
    listed = await c.get("/api/users", headers=auth)
    assert any(item["username"] == "no_expert" for item in listed.json())
    agents = await c.get("/api/agents", headers=auth, params={"scope": "all"})
    owned = [row for row in agents.json() if row["user_id"] == created.json()["id"]]
    assert owned == []


async def test_allowed_backend_types_limit_expert_create(env):
    c, _srv, auth = env
    created = await c.post(
        "/api/users/roles",
        headers=auth,
        json={
            "user_role_name": "沙箱",
            "permissions": ["browser"],
            "policies": [
                {"name": "allowed_backend_types", "value": "docker,opensandbox,filesystem"},
            ],
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["allowed_backend_types"] == ["filesystem", "docker", "opensandbox"]
    assert created.json()["policies"] == [
        {"name": "allowed_backend_types", "value": "filesystem,docker,opensandbox"},
    ]

    unknown = await c.post(
        "/api/users/roles",
        headers=auth,
        json={
            "user_role_name": "坏类型",
            "permissions": ["browser"],
            "policies": [{"name": "allowed_backend_types", "value": "docker,nope"}],
        },
    )
    assert unknown.status_code == 400, unknown.text

    user = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "boxed",
            "password": TEST_PASSWORD,
            "role": created.json()["user_role_id"],
            "create_default_expert": False,
        },
    )
    assert user.status_code == 201, user.text
    assert user.json()["allowed_backend_types"] == ["filesystem", "docker", "opensandbox"]

    token = await login(c, username="boxed", password=TEST_PASSWORD)
    me = await c.get("/api/auth/me", headers=bearer(token))
    assert me.status_code == 200, me.text
    assert me.json()["allowed_backend_types"] == ["filesystem", "docker", "opensandbox"]
    user_auth = bearer(token)

    denied = await c.post(
        "/api/agents",
        headers=user_auth,
        json={
            "name": "host",
            "config": {"backend": {"type": "local_shell", "root_dir": "/", "virtual_mode": True}},
        },
    )
    assert denied.status_code == 403, denied.text
    assert denied.json()["error"]["code"] == "BACKEND_TYPE_NOT_ALLOWED"

    omitted = await c.post(
        "/api/agents",
        headers=user_auth,
        json={"name": "omitted", "config": {}},
    )
    assert omitted.status_code == 403, omitted.text
    assert omitted.json()["error"]["code"] == "BACKEND_TYPE_NOT_ALLOWED"

    created_agent = await c.post(
        "/api/agents",
        headers=user_auth,
        json={
            "name": "files",
            "config": {"backend": {"type": "filesystem", "root_dir": "/", "virtual_mode": True}},
        },
    )
    assert created_agent.status_code == 201, created_agent.text
    agent_id = created_agent.json()["agent_id"]

    kept = await c.patch(
        f"/api/agents/{agent_id}",
        headers=user_auth,
        json={
            "name": "files-renamed",
            "config": {"backend": {"type": "filesystem", "root_dir": "/", "virtual_mode": True}},
        },
    )
    assert kept.status_code == 200, kept.text

    tightened = await c.patch(
        f"/api/users/{user.json()['id']}",
        headers=auth,
        json={"allowed_backend_types": ["docker"]},
    )
    assert tightened.status_code == 200, tightened.text
    assert tightened.json()["allowed_backend_types"] == ["docker"]

    still_kept = await c.patch(
        f"/api/agents/{agent_id}",
        headers=user_auth,
        json={
            "name": "files-kept",
            "config": {"backend": {"type": "filesystem", "root_dir": "/", "virtual_mode": True}},
        },
    )
    assert still_kept.status_code == 200, still_kept.text

    switched = await c.patch(
        f"/api/agents/{agent_id}",
        headers=user_auth,
        json={
            "config": {"backend": {"type": "local_shell", "root_dir": "/", "virtual_mode": True}},
        },
    )
    assert switched.status_code == 403, switched.text
    assert switched.json()["error"]["code"] == "BACKEND_TYPE_NOT_ALLOWED"

    cleared = await c.patch(
        f"/api/users/{user.json()['id']}",
        headers=auth,
        json={"role": "user"},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["allowed_backend_types"] is None


async def test_patch_stripping_backend_cannot_bypass_allowed_backend_types_or_start(env):
    import json

    c, srv, auth = env
    user = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "strip_attacker",
            "password": TEST_PASSWORD,
            "role": "user",
            "create_default_expert": False,
        },
    )
    assert user.status_code == 201, user.text
    uid = user.json()["id"]

    restricted = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"allowed_backend_types": ["filesystem"]},
    )
    assert restricted.status_code == 200, restricted.text

    user_auth = bearer(await login(c, username="strip_attacker", password=TEST_PASSWORD))
    created = await c.post(
        "/api/agents",
        headers=user_auth,
        json={
            "name": "fs-only",
            "config": {"backend": {"type": "filesystem", "root_dir": "/", "virtual_mode": True}},
        },
    )
    assert created.status_code == 201, created.text
    agent_id = created.json()["agent_id"]

    # Omitting backend key on PATCH preserves the stored backend instead of resetting to default.
    preserved = await c.patch(
        f"/api/agents/{agent_id}",
        headers=user_auth,
        json={"config": {"system_files_path": ".octop"}},
    )
    assert preserved.status_code == 200, preserved.text
    assert preserved.json()["config"]["backend"]["type"] == "filesystem"

    # Explicitly clearing backend on PATCH must be rejected (would fall back to local_shell).
    for config_payload in (
        {"system_files_path": ".octop", "backend": None},
        {"system_files_path": ".octop", "backend": {}},
        {"system_files_path": ".octop", "backend": ""},
    ):
        resp = await c.patch(
            f"/api/agents/{agent_id}",
            headers=user_auth,
            json={"config": config_payload},
        )
        assert resp.status_code == 403, f"payload={config_payload} resp={resp.text}"
        assert resp.json()["error"]["code"] == "BACKEND_TYPE_NOT_ALLOWED"

    detail = await c.get(f"/api/agents/{agent_id}", headers=user_auth)
    assert detail.status_code == 200, detail.text
    assert detail.json()["config"]["backend"]["type"] == "filesystem"

    # Runtime defense: even if a stored row has no backend or policy was later tightened,
    # starting the agent must be rejected with 403 BACKEND_TYPE_NOT_ALLOWED.
    tightened = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"allowed_backend_types": ["docker"]},
    )
    assert tightened.status_code == 200, tightened.text

    start_tightened = await c.post(f"/api/agents/{agent_id}/start", headers=user_auth)
    assert start_tightened.status_code == 403, start_tightened.text
    assert start_tightened.json()["error"]["code"] == "BACKEND_TYPE_NOT_ALLOWED"
    status_tightened = await c.get(f"/api/agents/{agent_id}/status", headers=user_auth)
    assert status_tightened.status_code == 200, status_tightened.text
    assert status_tightened.json()["state"] != "running"

    # Also test a DB row with stripped/missing backend under allowed_backend_types=["filesystem"].
    back_to_fs = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"allowed_backend_types": ["filesystem"]},
    )
    assert back_to_fs.status_code == 200, back_to_fs.text
    row = srv.services.agent_repo.get(agent_id)
    assert row is not None
    raw_cfg = json.loads(row.config_json or "{}")
    raw_cfg.pop("backend", None)
    srv.services.agent_repo.update_config(agent_id, config_json=json.dumps(raw_cfg))

    start_stripped = await c.post(f"/api/agents/{agent_id}/start", headers=user_auth)
    assert start_stripped.status_code == 403, start_stripped.text
    assert start_stripped.json()["error"]["code"] == "BACKEND_TYPE_NOT_ALLOWED"
    status_stripped = await c.get(f"/api/agents/{agent_id}/status", headers=user_auth)
    assert status_stripped.status_code == 200, status_stripped.text
    assert status_stripped.json()["state"] != "running"


async def test_patch_stripping_backend_cannot_bypass_workspace_root_dir(env, tmp_path, monkeypatch):
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    c, _srv, auth = env
    jail = tmp_path / "jail"
    jail.mkdir()

    user = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "jail_stripper",
            "password": TEST_PASSWORD,
            "role": "user",
            "create_default_expert": False,
        },
    )
    assert user.status_code == 201, user.text
    uid = user.json()["id"]

    jailed = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"workspace_root_dir": jail.as_posix()},
    )
    assert jailed.status_code == 200, jailed.text

    user_auth = bearer(await login(c, username="jail_stripper", password=TEST_PASSWORD))
    created = await c.post(
        "/api/agents",
        headers=user_auth,
        json={"name": "jailed-agent"},
    )
    assert created.status_code == 201, created.text
    agent_id = created.json()["agent_id"]

    preserved = await c.patch(
        f"/api/agents/{agent_id}",
        headers=user_auth,
        json={"config": {"system_files_path": ".octop"}},
    )
    assert preserved.status_code == 200, preserved.text
    assert preserved.json()["config"]["backend"]["root_dir"] == jail.resolve().as_posix()

    for config_payload in (
        {"system_files_path": ".octop", "backend": None},
        {"system_files_path": ".octop", "backend": {}},
        {"system_files_path": ".octop", "backend": ""},
    ):
        cleared = await c.patch(
            f"/api/agents/{agent_id}",
            headers=user_auth,
            json={"config": config_payload},
        )
        assert cleared.status_code == 400, f"payload={config_payload} resp={cleared.text}"
        assert cleared.json()["error"]["code"] == "WORKSPACE_ROOT_RESTRICTED"


async def test_create_role_with_daily_quota_via_policy_item(env):
    c, _srv, auth = env
    resp = await c.post(
        "/api/users/roles",
        headers=auth,
        json={
            "user_role_name": "Daily Quota Role",
            "permissions": ["browser"],
            "policies": [{"name": "token_quota", "value": "1000000:daily"}],
        },
    )
    assert resp.status_code == 201, resp.text
    role = resp.json()
    assert role["token_quota"] == 1000000
    assert role["token_period"] == "daily"
    assert {"name": "token_quota", "value": "1000000:daily"} in role["policies"]


async def test_role_rejects_invalid_token_quota_policy(env):
    c, _srv, auth = env
    resp = await c.post(
        "/api/users/roles",
        headers=auth,
        json={
            "user_role_name": "Bad Quota Role",
            "permissions": ["browser"],
            "policies": [{"name": "token_quota", "value": "1000:weekly"}],
        },
    )
    assert resp.status_code == 400, resp.text


async def test_role_patch_keeps_period_when_other_fields_change(env):
    c, _srv, auth = env
    created = await c.post(
        "/api/users/roles",
        headers=auth,
        json={
            "user_role_name": "Period Role",
            "permissions": ["browser"],
            "policies": [{"name": "token_quota", "value": "2000:monthly"}],
        },
    )
    role_id = created.json()["user_role_id"]
    patched = await c.patch(
        f"/api/users/roles/{role_id}",
        headers=auth,
        json={"user_role_name": "Period Role Renamed"},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["token_quota"] == 2000
    assert patched.json()["token_period"] == "monthly"
