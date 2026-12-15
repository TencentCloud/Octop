"""tests/integration/test_users_api.py"""

from __future__ import annotations


async def test_create_list_get_delete(env):
    c, srv, auth = env
    r = await c.post(
        "/api/users",
        headers=auth,
        json={"username": "alice", "password": "TestPass12", "role": "user"},
    )
    assert r.status_code == 201
    uid = r.json()["id"]

    r = await c.get("/api/users", headers=auth)
    usernames = [u["username"] for u in r.json()]
    assert "alice" in usernames

    r = await c.get(f"/api/users/{uid}", headers=auth)
    assert r.json()["username"] == "alice"
    assert r.json()["email"] is None
    assert r.json()["has_password"] is True
    assert r.json()["sso_linked"] is False
    assert r.json()["login_locked"] is False
    assert r.json()["login_retry_after_seconds"] == 0
    assert isinstance(r.json()["created_at"], int)
    assert r.json()["created_at"] > 0
    assert r.json()["last_login_at"] is None

    r = await c.delete(f"/api/users/{uid}", headers=auth)
    assert r.status_code == 204
    r = await c.get(f"/api/users/{uid}", headers=auth)
    assert r.status_code == 404


async def test_admin_can_save_own_account_with_empty_permissions(env):
    """Admin accounts store permissions as []. Saving that list must not 403."""
    c, _srv, auth = env
    me = (await c.get("/api/auth/me", headers=auth)).json()
    saved = await c.patch(
        f"/api/users/{me['id']}",
        headers=auth,
        json={
            "display_name": "Root",
            "role": "admin",
            "permissions": [],
        },
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["display_name"] == "Root"
    assert saved.json()["role"] == "admin"


async def test_non_admin_gets_403(env):
    c, srv, _ = env
    admin_auth = env[2]
    await c.post(
        "/api/users",
        headers=admin_auth,
        json={"username": "bob", "password": "TestPass12", "role": "user"},
    )
    tok = (
        await c.post("/api/auth/login", json={"username": "bob", "password": "TestPass12"})
    ).json()["access_token"]
    user_auth = {"Authorization": f"Bearer {tok}"}
    r = await c.get("/api/users", headers=user_auth)
    assert r.status_code == 403


async def test_admin_cannot_delete_self(env):
    c, srv, auth = env
    me = (await c.get("/api/auth/me", headers=auth)).json()
    r = await c.delete(f"/api/users/{me['id']}", headers=auth)
    assert r.status_code == 403


async def test_admin_cannot_demote_self(env):
    c, srv, auth = env
    me = (await c.get("/api/auth/me", headers=auth)).json()
    r = await c.patch(f"/api/users/{me['id']}", headers=auth, json={"role": "user"})
    assert r.status_code == 403


async def test_admin_can_enable_disabled_user(env):
    c, srv, auth = env
    r = await c.post(
        "/api/users",
        headers=auth,
        json={"username": "disabled_user", "password": "TestPass12", "role": "user"},
    )
    assert r.status_code == 201
    uid = r.json()["id"]

    r = await c.patch(f"/api/users/{uid}", headers=auth, json={"disabled": True})
    assert r.status_code == 200
    assert r.json()["disabled"] is True

    r = await c.patch(f"/api/users/{uid}", headers=auth, json={"disabled": False})
    assert r.status_code == 200
    assert r.json()["disabled"] is False


async def test_admin_can_unlock_login(env):
    c, srv, auth = env
    r = await c.post(
        "/api/users",
        headers=auth,
        json={"username": "lock_user", "password": "TestPass12", "role": "user"},
    )
    uid = r.json()["id"]
    max_attempts = srv.services.config.login_max_attempts
    for _ in range(max_attempts):
        await c.post("/api/auth/login", json={"username": "lock_user", "password": "bad"})
    r = await c.get(f"/api/users/{uid}", headers=auth)
    assert r.json()["login_locked"] is True

    r = await c.post(f"/api/users/{uid}/unlock-login", headers=auth)
    assert r.status_code == 204
    r = await c.get(f"/api/users/{uid}", headers=auth)
    assert r.json()["login_locked"] is False

    r = await c.post("/api/auth/login", json={"username": "lock_user", "password": "TestPass12"})
    assert r.status_code == 200


async def test_admin_can_create_user_with_resource_policy(env, tmp_path, monkeypatch):
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    c, _srv, auth = env
    jail = tmp_path / "jail"
    jail.mkdir()

    r = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "policy_create",
            "password": "TestPass12",
            "role": "user",
            "workspace_root_dir": jail.as_posix(),
            "token_quota": 2000,
        },
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["workspace_root_dir"] == jail.resolve().as_posix()
    assert body["token_quota"] == 2000

    listed = (await c.get("/api/users", headers=auth)).json()
    row = next(u for u in listed if u["username"] == "policy_create")
    assert row["workspace_root_dir"] == jail.resolve().as_posix()
    assert row["token_quota"] == 2000


async def test_create_user_rejects_workspace_root_in_container(env, tmp_path, monkeypatch):
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "1")
    c, _srv, auth = env
    jail = tmp_path / "jail"
    jail.mkdir()

    r = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "policy_container",
            "password": "TestPass12",
            "role": "user",
            "workspace_root_dir": jail.as_posix(),
        },
    )
    assert r.status_code == 400, r.text
    assert r.json()["error"]["code"] == "WORKSPACE_ROOT_CONTAINER_UNSUPPORTED"
    listed = (await c.get("/api/users", headers=auth)).json()
    assert "policy_container" not in [u["username"] for u in listed]


async def test_create_user_rejects_invalid_workspace_root(env, tmp_path, monkeypatch):
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    c, _srv, auth = env
    missing = tmp_path / "no-such-dir"

    r = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "bad_root",
            "password": "TestPass12",
            "role": "user",
            "workspace_root_dir": missing.as_posix(),
        },
    )
    assert r.status_code == 400, r.text
    listed = (await c.get("/api/users", headers=auth)).json()
    assert "bad_root" not in [u["username"] for u in listed]


async def test_admin_can_set_resource_policy(env, tmp_path, monkeypatch):
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    from tests.support.auth import TEST_PASSWORD, create_user

    c, _srv, auth = env
    jail = tmp_path / "jail"
    nested = jail / "ok"
    outside = tmp_path / "outside"
    jail.mkdir()
    nested.mkdir()
    outside.mkdir()

    user_auth = await create_user(c, auth, username="policy_user", password=TEST_PASSWORD)
    listed = (await c.get("/api/users", headers=auth)).json()
    row = next(u for u in listed if u["username"] == "policy_user")
    uid = row["id"]
    assert row["workspace_root_dir"] is None
    assert row["token_quota"] is None

    r = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"workspace_root_dir": jail.as_posix(), "token_quota": 1000},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["workspace_root_dir"] == jail.resolve().as_posix()
    assert body["token_quota"] == 1000

    ok = await c.post(
        "/api/agents",
        headers=user_auth,
        json={
            "name": "inside-root",
            "config": {
                "backend": {
                    "type": "local_shell",
                    "virtual_mode": True,
                    "root_dir": nested.as_posix(),
                }
            },
        },
    )
    assert ok.status_code == 201, ok.text

    denied = await c.post(
        "/api/agents",
        headers=user_auth,
        json={
            "name": "outside-root",
            "config": {
                "backend": {
                    "type": "local_shell",
                    "virtual_mode": True,
                    "root_dir": outside.as_posix(),
                }
            },
        },
    )
    assert denied.status_code == 400, denied.text
    assert denied.json()["error"]["code"] == "WORKSPACE_ROOT_RESTRICTED"

    r = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"workspace_root_dir": None, "token_quota": None},
    )
    assert r.status_code == 200
    assert r.json()["workspace_root_dir"] is None
    assert r.json()["token_quota"] is None


async def test_create_expert_without_backend_uses_workspace_root(env, tmp_path, monkeypatch):
    """Omitting backend must still jail the new expert under workspace_root_dir."""
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    from pathlib import Path

    from tests.support.auth import TEST_PASSWORD, create_user

    c, _srv, auth = env
    jail = tmp_path / "jail"
    jail.mkdir()
    user_auth = await create_user(c, auth, username="jailed_creator", password=TEST_PASSWORD)
    listed = (await c.get("/api/users", headers=auth)).json()
    uid = next(u["id"] for u in listed if u["username"] == "jailed_creator")
    patched = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"workspace_root_dir": jail.as_posix()},
    )
    assert patched.status_code == 200, patched.text
    allowed = jail.resolve().as_posix()

    async def _assert_jailed(agent_id: str) -> None:
        detail = (await c.get(f"/api/agents/{agent_id}", headers=user_auth)).json()
        backend = detail["config"]["backend"]
        assert backend["type"] == "local_shell"
        assert backend["root_dir"] == allowed
        assert backend["virtual_mode"] is True
        assert detail["config"]["workspace_dir"] == f"/.octop/workspaces/{agent_id}"
        assert (Path(allowed) / ".octop" / "workspaces" / agent_id).is_dir()

    created = await c.post("/api/agents", headers=user_auth, json={"name": "plain"})
    assert created.status_code == 201, created.text
    await _assert_jailed(created.json()["agent_id"])

    from_expert = await c.post(
        "/api/agents/from-expert/default",
        headers=user_auth,
        json={"name": "from-template"},
    )
    assert from_expert.status_code == 201, from_expert.text
    await _assert_jailed(from_expert.json()["agent_id"])

    filesystem = await c.post(
        "/api/agents",
        headers=user_auth,
        json={
            "name": "filesystem-root",
            "config": {
                "backend": {
                    "type": "filesystem",
                    "virtual_mode": True,
                    "root_dir": "/",
                }
            },
        },
    )
    assert filesystem.status_code == 201, filesystem.text
    fs_id = filesystem.json()["agent_id"]
    fs_detail = (await c.get(f"/api/agents/{fs_id}", headers=user_auth)).json()
    assert fs_detail["config"]["backend"]["type"] == "filesystem"
    assert fs_detail["config"]["backend"]["root_dir"] == allowed
    assert fs_detail["config"]["workspace_dir"] == f"/.octop/workspaces/{fs_id}"

    nested = jail / "proj"
    nested.mkdir()
    composite = await c.post(
        "/api/agents",
        headers=user_auth,
        json={
            "name": "composite-root",
            "config": {
                "backend": {
                    "type": "composite",
                    "default": {
                        "type": "local_shell",
                        "virtual_mode": True,
                        "root_dir": "/",
                    },
                    "routes": {
                        "/data": {"type": "filesystem", "virtual_mode": True},
                        "/keep": {
                            "type": "filesystem",
                            "virtual_mode": True,
                            "root_dir": nested.as_posix(),
                        },
                        "/remote": {"type": "docker"},
                    },
                }
            },
        },
    )
    assert composite.status_code == 201, composite.text
    body = (await c.get(f"/api/agents/{composite.json()['agent_id']}", headers=user_auth)).json()
    backend = body["config"]["backend"]
    assert backend["default"]["root_dir"] == allowed
    assert backend["routes"]["/data"]["type"] == "filesystem"
    assert backend["routes"]["/data"]["root_dir"] == allowed
    assert backend["routes"]["/keep"]["root_dir"] == nested.resolve().as_posix()
    assert backend["routes"]["/remote"] == {"type": "docker"}

    outside = tmp_path / "outside"
    outside.mkdir()
    denied = await c.post(
        "/api/agents",
        headers=user_auth,
        json={
            "name": "composite-outside",
            "config": {
                "backend": {
                    "type": "composite",
                    "default": {"type": "local_shell", "root_dir": allowed, "virtual_mode": True},
                    "routes": {
                        "/nope": {
                            "type": "filesystem",
                            "root_dir": outside.as_posix(),
                            "virtual_mode": True,
                        }
                    },
                }
            },
        },
    )
    assert denied.status_code == 400, denied.text
    assert denied.json()["error"]["code"] == "WORKSPACE_ROOT_RESTRICTED"


async def test_batch_enable_disable_delete_and_token_quota(env):
    c, _srv, auth = env
    me = (await c.get("/api/auth/me", headers=auth)).json()

    created_ids: list[int] = []
    for name in ("batch_a", "batch_b", "batch_c"):
        r = await c.post(
            "/api/users",
            headers=auth,
            json={"username": name, "password": "TestPass12", "role": "user"},
        )
        assert r.status_code == 201, r.text
        created_ids.append(r.json()["id"])

    r = await c.post(
        "/api/users/batch",
        headers=auth,
        json={"user_ids": created_ids, "action": "disable"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["action"] == "disable"
    assert body["succeeded"] == 3
    assert body["failed"] == 0
    listed = {u["username"]: u for u in (await c.get("/api/users", headers=auth)).json()}
    assert listed["batch_a"]["disabled"] is True
    assert listed["batch_b"]["disabled"] is True

    r = await c.post(
        "/api/users/batch",
        headers=auth,
        json={"user_ids": created_ids[:2], "action": "enable"},
    )
    assert r.status_code == 200
    assert r.json()["succeeded"] == 2
    listed = {u["username"]: u for u in (await c.get("/api/users", headers=auth)).json()}
    assert listed["batch_a"]["disabled"] is False
    assert listed["batch_c"]["disabled"] is True

    r = await c.post(
        "/api/users/batch",
        headers=auth,
        json={
            "user_ids": created_ids,
            "action": "set_token_quota",
            "token_quota": 10_000_000,
        },
    )
    assert r.status_code == 200
    assert r.json()["succeeded"] == 3
    listed = {u["id"]: u for u in (await c.get("/api/users", headers=auth)).json()}
    for uid in created_ids:
        assert listed[uid]["token_quota"] == 10_000_000

    r = await c.post(
        "/api/users/batch",
        headers=auth,
        json={
            "user_ids": [created_ids[0]],
            "action": "set_token_quota",
            "token_quota": None,
        },
    )
    assert r.status_code == 200
    listed = {u["id"]: u for u in (await c.get("/api/users", headers=auth)).json()}
    assert listed[created_ids[0]]["token_quota"] is None

    # Self is skipped for delete; others succeed.
    r = await c.post(
        "/api/users/batch",
        headers=auth,
        json={"user_ids": [me["id"], *created_ids], "action": "delete"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["succeeded"] == 3
    assert body["failed"] == 1
    self_result = next(item for item in body["results"] if item["user_id"] == me["id"])
    assert self_result["ok"] is False
    assert self_result["code"] == "FORBIDDEN"
    listed = (await c.get("/api/users", headers=auth)).json()
    usernames = {u["username"] for u in listed}
    assert "batch_a" not in usernames
    assert me["username"] in usernames


async def test_batch_disable_skips_self(env):
    c, _srv, auth = env
    me = (await c.get("/api/auth/me", headers=auth)).json()
    r = await c.post(
        "/api/users",
        headers=auth,
        json={"username": "batch_other", "password": "TestPass12", "role": "user"},
    )
    other_id = r.json()["id"]

    r = await c.post(
        "/api/users/batch",
        headers=auth,
        json={"user_ids": [me["id"], other_id], "action": "disable"},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["succeeded"] == 1
    assert body["failed"] == 1
    listed = {u["id"]: u for u in (await c.get("/api/users", headers=auth)).json()}
    assert listed[me["id"]]["disabled"] is False
    assert listed[other_id]["disabled"] is True


async def test_admin_can_set_max_agents_and_block_create(env):
    from tests.support.auth import TEST_PASSWORD, create_user

    c, _srv, auth = env
    user_auth = await create_user(c, auth, username="quota_user", password=TEST_PASSWORD)
    listed = (await c.get("/api/users", headers=auth)).json()
    uid = next(u["id"] for u in listed if u["username"] == "quota_user")

    r = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"max_agents": 1},
    )
    assert r.status_code == 200, r.text
    assert r.json()["max_agents"] == 1

    first = await c.post(
        "/api/agents",
        headers=user_auth,
        json={"name": "expert-one"},
    )
    assert first.status_code == 201, first.text

    second = await c.post(
        "/api/agents",
        headers=user_auth,
        json={"name": "expert-two"},
    )
    assert second.status_code == 403, second.text
    assert second.json()["error"]["code"] == "AGENT_QUOTA_EXCEEDED"
    assert second.json()["error"]["details"] == {"used": 1, "quota": 1}

    r = await c.post(
        "/api/users/batch",
        headers=auth,
        json={"user_ids": [uid], "action": "set_max_agents", "max_agents": None},
    )
    assert r.status_code == 200
    assert r.json()["succeeded"] == 1
    listed = {u["id"]: u for u in (await c.get("/api/users", headers=auth)).json()}
    assert listed[uid]["max_agents"] is None

    third = await c.post(
        "/api/agents",
        headers=user_auth,
        json={"name": "expert-three"},
    )
    assert third.status_code == 201, third.text


async def test_sharing_audience_counts_enabled_users_and_groups(env):
    """The who-can-use picker reads this. Disabled accounts do not count."""
    c, _, auth = env
    solo = await c.get("/api/user-groups/audience", headers=auth)
    assert solo.status_code == 200, solo.text
    assert solo.json() == {"user_count": 1, "group_count": 0}

    created = await c.post(
        "/api/users",
        headers=auth,
        json={"username": "carol", "password": "TestPass12", "role": "user"},
    )
    assert created.status_code == 201, created.text
    uid = created.json()["id"]
    assert (await c.get("/api/user-groups/audience", headers=auth)).json()["user_count"] == 2

    tok = (
        await c.post("/api/auth/login", json={"username": "carol", "password": "TestPass12"})
    ).json()["access_token"]
    seen = await c.get("/api/user-groups/audience", headers={"Authorization": f"Bearer {tok}"})
    assert seen.status_code == 200, seen.text
    assert seen.json()["user_count"] == 2

    disabled = await c.patch(f"/api/users/{uid}", headers=auth, json={"disabled": True})
    assert disabled.status_code == 200, disabled.text
    assert (await c.get("/api/user-groups/audience", headers=auth)).json()["user_count"] == 1

    group = await c.post("/api/user-groups", headers=auth, json={"name": "Engineering"})
    assert group.status_code == 201, group.text
    body = (await c.get("/api/user-groups/audience", headers=auth)).json()
    assert body == {"user_count": 1, "group_count": 1}


async def test_admin_can_create_user_with_token_period(env):
    """token_quota + token_period stored and returned on create."""
    c, _srv, auth = env

    r = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "period_create",
            "password": "TestPass12",
            "role": "user",
            "token_quota": 5000,
            "token_period": "daily",
        },
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["token_quota"] == 5000
    assert body["token_period"] == "daily"

    listed = {u["username"]: u for u in (await c.get("/api/users", headers=auth)).json()}
    assert listed["period_create"]["token_quota"] == 5000
    assert listed["period_create"]["token_period"] == "daily"


async def test_patch_token_period_changes_window(env):
    """Patching token_period alone (no token_quota) keeps the existing limit."""
    c, _srv, auth = env

    r = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "period_patch",
            "password": "TestPass12",
            "role": "user",
            "token_quota": 3000,
        },
    )
    assert r.status_code == 201, r.text
    uid = r.json()["id"]
    assert r.json()["token_period"] is None

    r = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"token_period": "monthly"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["token_quota"] == 3000
    assert r.json()["token_period"] == "monthly"

    # Clear back to lifetime.
    r = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"token_period": None},
    )
    assert r.status_code == 200, r.text
    assert r.json()["token_period"] is None
    assert r.json()["token_quota"] == 3000


async def test_patch_token_quota_alone_keeps_period(env):
    """Patching token_quota alone preserves the existing period."""
    c, _srv, auth = env

    r = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "period_keep",
            "password": "TestPass12",
            "role": "user",
            "token_quota": 1000,
            "token_period": "daily",
        },
    )
    assert r.status_code == 201, r.text
    uid = r.json()["id"]

    r = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"token_quota": 2000},
    )
    assert r.status_code == 200, r.text
    assert r.json()["token_quota"] == 2000
    assert r.json()["token_period"] == "daily"


async def test_patch_token_period_rejects_invalid_value(env):
    c, _srv, auth = env

    r = await c.post(
        "/api/users",
        headers=auth,
        json={
            "username": "period_invalid",
            "password": "TestPass12",
            "role": "user",
            "token_quota": 1000,
        },
    )
    assert r.status_code == 201, r.text
    uid = r.json()["id"]

    r = await c.patch(
        f"/api/users/{uid}",
        headers=auth,
        json={"token_period": "weekly"},
    )
    assert r.status_code == 400, r.text
    assert r.json()["error"]["code"] == "FORBIDDEN"


async def test_batch_set_token_quota_with_period(env):
    c, _srv, auth = env

    created_ids: list[int] = []
    for name in ("batch_period_a", "batch_period_b"):
        r = await c.post(
            "/api/users",
            headers=auth,
            json={"username": name, "password": "TestPass12", "role": "user"},
        )
        assert r.status_code == 201, r.text
        created_ids.append(r.json()["id"])

    r = await c.post(
        "/api/users/batch",
        headers=auth,
        json={
            "user_ids": created_ids,
            "action": "set_token_quota",
            "token_quota": 8000,
            "token_period": "monthly",
        },
    )
    assert r.status_code == 200, r.text
    assert r.json()["succeeded"] == 2
    listed = {u["id"]: u for u in (await c.get("/api/users", headers=auth)).json()}
    for uid in created_ids:
        assert listed[uid]["token_quota"] == 8000
        assert listed[uid]["token_period"] == "monthly"

    # Clear period back to lifetime via batch.
    r = await c.post(
        "/api/users/batch",
        headers=auth,
        json={
            "user_ids": created_ids,
            "action": "set_token_quota",
            "token_quota": 8000,
            "token_period": None,
        },
    )
    assert r.status_code == 200, r.text
    listed = {u["id"]: u for u in (await c.get("/api/users", headers=auth)).json()}
    for uid in created_ids:
        assert listed[uid]["token_quota"] == 8000
        assert listed[uid]["token_period"] is None
