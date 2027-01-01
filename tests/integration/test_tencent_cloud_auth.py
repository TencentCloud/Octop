"""Integration tests for unified Tencent Cloud / CAM sign-in, binding, and member visibility."""

from __future__ import annotations

import base64
import json
import time

import pytest

from octop.infra.auth.tencent_cloud import service as tc_service
from octop.infra.cloud import auth as cloud_auth
from octop.infra.cloud.sts_cam import CallerIdentity
from tests.support.auth import create_user


def _encode_ticket(state: str, *, access_token: str = "at-1", open_id: str = "oid-1") -> str:
    payload = {
        "accessToken": access_token,
        "refreshToken": "rt-1",
        "openId": open_id,
        "expiresAt": time.time() + 7200,
        "site": "cn",
        "state": state,
    }
    return base64.b64encode(json.dumps(payload).encode()).decode()


def _install_sts_mocks(monkeypatch: pytest.MonkeyPatch) -> None:
    identities = {
        "AKID_ROOT_OAUTH": CallerIdentity(
            account_id="100012345678",
            user_id="100012345678",
            principal_id="100012345678",
            arn="qcs::cam::uin/100012345678:root",
            identity_type="Root",
        ),
        "AKID_SUB_USER": CallerIdentity(
            account_id="100012345678",
            user_id="100099990001",
            principal_id="100099990001",
            arn="qcs::cam::uin/100012345678:uin/100099990001",
            identity_type="CAMSubUser",
        ),
        "AKID_OTHER_ROOT": CallerIdentity(
            account_id="200099998888",
            user_id="200099998888",
            principal_id="200099998888",
            arn="qcs::cam::uin/200099998888:root",
            identity_type="Root",
        ),
    }

    monkeypatch.setattr(
        cloud_auth,
        "fetch_sts",
        lambda access_token, site="cn": {
            "secret_id": "AKID_ROOT_OAUTH",
            "secret_key": "SK_ROOT_OAUTH",
            "token": "STS_TOK_ROOT",
            "expires_at": time.time() + 7200,
        },
    )
    monkeypatch.setattr(
        cloud_auth,
        "verify_caller_identity",
        lambda sid, skey, tok="": identities[sid],
    )
    monkeypatch.setattr(
        tc_service,
        "verify_caller_identity",
        lambda sid, skey, tok="": identities[sid],
    )


async def test_tencent_oauth_and_cam_unified_login_and_member_grouping(
    env, monkeypatch: pytest.MonkeyPatch
) -> None:
    _install_sts_mocks(monkeypatch)
    client, _, admin = env

    # Disabled by default, with auto_provision defaulting to True.
    status_off = await client.get("/api/auth/tencent/status")
    assert status_off.status_code == 200
    assert status_off.json()["enabled"] is False

    default_cfg = await client.get("/api/auth/tencent/config", headers=admin)
    assert default_cfg.status_code == 200
    assert default_cfg.json()["enabled"] is False
    assert default_cfg.json()["auto_provision"] is True

    # Enable Tencent Cloud / CAM sign-in with UIN allow-list and auto-provision OFF first.
    cfg_resp = await client.put(
        "/api/auth/tencent/config",
        headers=admin,
        json={
            "enabled": True,
            "display_name": "腾讯云账号",
            "allow_oauth": True,
            "allow_cam": True,
            "auto_provision": False,
            "allowed_account_ids": "100012345678",
            "grant_cloud_permission": True,
        },
    )
    assert cfg_resp.status_code == 200, cfg_resp.text
    assert cfg_resp.json()["warnings"] == []

    status_on = await client.get("/api/auth/tencent/status")
    assert status_on.status_code == 200
    assert status_on.json()["enabled"] is True
    assert status_on.json()["allow_oauth"] is True
    assert status_on.json()["allow_cam"] is True

    # Non-whitelisted root UIN is rejected even before provisioning check.
    blocked_uin = await client.post(
        "/api/auth/tencent/cam/login",
        json={"mode": "cam_aksk", "secret_id": "AKID_OTHER_ROOT", "secret_key": "SK"},
    )
    assert blocked_uin.status_code == 403
    assert blocked_uin.json()["error"]["code"] == "TENCENT_CLOUD_ACCOUNT_NOT_ALLOWED"

    # Whitelisted CAM sub-account blocked when auto_provision is off and not pre-linked.
    unprovisioned = await client.post(
        "/api/auth/tencent/cam/login",
        json={"mode": "cam_aksk", "secret_id": "AKID_SUB_USER", "secret_key": "SK"},
    )
    assert unprovisioned.status_code == 403
    assert unprovisioned.json()["error"]["code"] == "TENCENT_CLOUD_USER_NOT_PROVISIONED"

    # Turn on auto_provision.
    enable_prov = await client.put(
        "/api/auth/tencent/config",
        headers=admin,
        json={"auto_provision": True},
    )
    assert enable_prov.status_code == 200

    # 1) Root account signs in via OAuth -> auto-provisions user AND seeds cloud credentials!
    started = await client.post("/api/auth/tencent/oauth/start", json={})
    assert started.status_code == 200
    state = started.json()["state"]
    assert "cloud.tencent.com/open/authorize" in started.json()["auth_url"]

    oauth_login = await client.post(
        "/api/auth/tencent/oauth/complete",
        json={"code": _encode_ticket(state), "state": state},
    )
    assert oauth_login.status_code == 200, oauth_login.text
    root_token = oauth_login.json()["access_token"]
    root_headers = {"Authorization": f"Bearer {root_token}"}
    assert "cloud" in oauth_login.json()["user"]["permissions"]

    # Immediately authorized on both /api/auth/tencent/account and Workbench /api/cloud/status!
    acc_status = await client.get("/api/auth/tencent/account", headers=root_headers)
    assert acc_status.status_code == 200
    assert acc_status.json()["authorized"] is True
    assert acc_status.json()["identity"]["account_id"] == "100012345678"
    assert acc_status.json()["identity"]["identity_type"] == "Root"
    assert acc_status.json()["sso_linked"] is True

    wb_status = await client.get("/api/cloud/status", headers=root_headers)
    assert wb_status.status_code == 200
    assert wb_status.json()["authorized"] is True

    # Passwordless cloud-only user cannot unlink their last sign-in method.
    cannot_unlink = await client.delete(
        "/api/auth/tencent/account?unlink_login=true", headers=root_headers
    )
    assert cannot_unlink.status_code == 400
    assert cannot_unlink.json()["error"]["code"] == "SSO_UNBIND_REQUIRES_PASSWORD"

    # 2) CAM sub-account under the same root UIN signs in via CAM AK/SK -> gets separate Octop user!
    cam_login = await client.post(
        "/api/auth/tencent/cam/login",
        json={"mode": "cam_aksk", "secret_id": "AKID_SUB_USER", "secret_key": "SK_SUB"},
    )
    assert cam_login.status_code == 200, cam_login.text
    sub_user = cam_login.json()["user"]
    assert sub_user["id"] != oauth_login.json()["user"]["id"]
    sub_headers = {"Authorization": f"Bearer {cam_login.json()['access_token']}"}

    # Re-signing in with the same CAM sub-account hits the same Octop user (no duplicate).
    cam_login_again = await client.post(
        "/api/auth/tencent/cam/login",
        json={"mode": "cam_aksk", "secret_id": "AKID_SUB_USER", "secret_key": "SK_SUB"},
    )
    assert cam_login_again.status_code == 200
    assert cam_login_again.json()["user"]["id"] == sub_user["id"]

    # Generate keyless signed GetCallerIdentity proof for future free-CVM claim verification.
    proof_resp = await client.post("/api/auth/tencent/account/identity-proof", headers=sub_headers)
    assert proof_resp.status_code == 200
    proof_body = proof_resp.json()
    assert proof_body["identity"]["account_id"] == "100012345678"
    assert "SK_SUB" not in json.dumps(proof_body)
    assert proof_body["proof"]["headers"]["X-TC-Action"] == "GetCallerIdentity"

    # 3) Admin inspects /api/auth/tencent/members -> sees root + sub-account grouped under 100012345678.
    members_resp = await client.get("/api/auth/tencent/members", headers=admin)
    assert members_resp.status_code == 200
    members = members_resp.json()
    assert members["total"] == 2
    assert len(members["accounts"]) == 1
    assert members["accounts"][0]["account_id"] == "100012345678"
    assert members["accounts"][0]["root_count"] == 1
    assert members["accounts"][0]["sub_user_count"] == 1


async def test_local_user_bind_conflict_and_unlink(env, monkeypatch: pytest.MonkeyPatch) -> None:
    _install_sts_mocks(monkeypatch)
    client, _, admin = env

    alice = await create_user(client, admin, username="alice-tc", permissions=[])
    bob = await create_user(client, admin, username="bob-tc", permissions=[])

    # Local user WITHOUT workbench `cloud` permission can still bind in account settings.
    bind_alice = await client.post(
        "/api/auth/tencent/bind/cam",
        headers=alice,
        json={"mode": "cam_aksk", "secret_id": "AKID_SUB_USER", "secret_key": "SK_SUB"},
    )
    assert bind_alice.status_code == 200, bind_alice.text
    assert bind_alice.json()["authorized"] is True
    assert bind_alice.json()["can_unbind_sso"] is True

    # Bob cannot hijack the same CAM identity.
    bind_bob = await client.post(
        "/api/auth/tencent/bind/cam",
        headers=bob,
        json={"mode": "cam_aksk", "secret_id": "AKID_SUB_USER", "secret_key": "SK_SUB"},
    )
    assert bind_bob.status_code == 409
    assert bind_bob.json()["error"]["code"] == "SSO_IDENTITY_TAKEN"

    # Alice has a local password, so she can unlink cleanly.
    unlink = await client.delete("/api/auth/tencent/account?unlink_login=true", headers=alice)
    assert unlink.status_code == 200
    assert unlink.json()["cleared"] is True
    assert unlink.json()["sso_linked"] is False


async def test_standard_oauth_callback_mode(env, monkeypatch: pytest.MonkeyPatch) -> None:
    _install_sts_mocks(monkeypatch)
    client, _, admin = env

    # Configure standard callback OAuth mode (no copy-paste flow).
    cfg = await client.put(
        "/api/auth/tencent/config",
        headers=admin,
        json={
            "enabled": True,
            "allow_oauth": True,
            "allow_cam": False,
            "oauth_flow": "callback",
            "oauth_app_id": "100099999",
            "oauth_client_secret": "test-client-secret",
            "oauth_token_url": "https://broker.example.com/oauth/token",
            "auto_provision": True,
            "allowed_account_ids": "100012345678",
        },
    )
    assert cfg.status_code == 200, cfg.text
    assert cfg.json()["oauth_flow"] == "callback"
    assert cfg.json()["redirect_uri"].endswith("/api/auth/tencent/oauth/callback")

    # Mock token exchange to return STS directly.
    monkeypatch.setattr(
        tc_service.TencentCloudAuthService,
        "_exchange_callback_code",
        lambda self, **kw: cloud_auth.CloudCredential(
            secret_id="AKID_ROOT_OAUTH",
            secret_key="SK_ROOT_OAUTH",
            token="STS_TOK_ROOT",
            expires_at=time.time() + 7200,
            auth_mode="oauth",
            identity=CallerIdentity(
                account_id="100012345678",
                user_id="100012345678",
                principal_id="100012345678",
                arn="qcs::cam::uin/100012345678:root",
                identity_type="Root",
            ),
            last_verified_at=time.time(),
        ),
    )

    started = await client.post("/api/auth/tencent/oauth/start", json={"redirect_after": "/chat"})
    assert started.status_code == 200
    assert started.json()["flow"] == "callback"
    state = started.json()["state"]

    cb = await client.get(
        f"/api/auth/tencent/oauth/callback?code=auth-code-1&state={state}",
        follow_redirects=False,
    )
    assert cb.status_code == 302
    loc = cb.headers["location"]
    assert "/login/oidc/complete#" in loc
    fragment = loc.split("#", 1)[1]
    from urllib.parse import parse_qs

    login_code = parse_qs(fragment)["code"][0]
    exchanged = await client.post("/api/auth/oauth/exchange", json={"code": login_code})
    assert exchanged.status_code == 200, exchanged.text
    headers = {"Authorization": f"Bearer {exchanged.json()['access_token']}"}
    account = await client.get("/api/auth/tencent/account", headers=headers)
    assert account.status_code == 200
    assert account.json()["authorized"] is True
    assert account.json()["identity"]["account_id"] == "100012345678"


async def test_login_settings_local_login_toggle_and_lockout_guards(
    env, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.infra.auth.login_settings import set_local_login_enabled_offline
    from octop.infra.users.identity import Role, User

    client, server, admin = env
    await create_user(client, admin, username="local_tester", password="LocalPass123!")

    # Defaults: local login ON, Tencent Cloud OFF, no alternatives active.
    setup_status = await client.get("/api/setup/status")
    assert setup_status.status_code == 200
    assert setup_status.json()["local_login_enabled"] is True

    settings_resp = await client.get("/api/auth/login-settings", headers=admin)
    assert settings_resp.status_code == 200
    assert settings_resp.json()["local_login_enabled"] is True
    assert settings_resp.json()["enabled_alternatives"] == []
    assert settings_resp.json()["can_manage_local_login"] is True
    assert settings_resp.json()["can_manage_tencent_cloud"] is True
    methods_by_kind = {m["kind"]: m for m in settings_resp.json()["methods"]}
    assert set(methods_by_kind) == {
        "local",
        "tencent_cloud",
        "feishu",
        "wecom",
        "dingtalk",
        "oidc",
        "ldap",
        "passkey",
    }
    assert methods_by_kind["local"]["enabled"] is True
    assert methods_by_kind["tencent_cloud"]["enabled"] is False
    assert methods_by_kind["tencent_cloud"]["configured"] is True
    assert methods_by_kind["feishu"]["configured"] is False

    # Lockout guard #1: cannot disable built-in login with zero alternatives enabled.
    blocked = await client.put(
        "/api/auth/login-settings",
        headers=admin,
        json={"local_login_enabled": False},
    )
    assert blocked.status_code == 400
    assert blocked.json()["error"]["code"] == "LOCAL_LOGIN_REQUIRES_ALTERNATIVE"

    # Enable Tencent Cloud login, then built-in login can be disabled cleanly.
    enable_tc = await client.put(
        "/api/auth/tencent/config",
        headers=admin,
        json={"enabled": True, "allow_oauth": True, "allow_cam": True},
    )
    assert enable_tc.status_code == 200, enable_tc.text

    disable_local = await client.put(
        "/api/auth/login-settings",
        headers=admin,
        json={"local_login_enabled": False},
    )
    assert disable_local.status_code == 200, disable_local.text
    assert disable_local.json()["local_login_enabled"] is False
    assert [m["kind"] for m in disable_local.json()["enabled_alternatives"]] == ["tencent_cloud"]

    setup_after = await client.get("/api/setup/status")
    assert setup_after.status_code == 200
    assert setup_after.json()["local_login_enabled"] is False

    # Built-in password login is rejected with 403 LOCAL_LOGIN_DISABLED.
    local_attempt = await client.post(
        "/api/auth/login",
        json={"username": "local_tester", "password": "LocalPass123!"},
    )
    assert local_attempt.status_code == 403
    assert local_attempt.json()["error"]["code"] == "LOCAL_LOGIN_DISABLED"

    # Lockout guard #2: cannot disable the last remaining alternative while local login is off.
    disable_last = await client.put(
        "/api/auth/tencent/config",
        headers=admin,
        json={"enabled": False},
    )
    assert disable_last.status_code == 400
    assert disable_last.json()["error"]["code"] == "LOCAL_LOGIN_REQUIRES_ALTERNATIVE"

    # LDAP compatibility: when local login is off and LDAP is active, local password user
    # still gets LOCAL_LOGIN_DISABLED while an LDAP user can authenticate via LDAP.
    monkeypatch.setattr(server.ldap_service, "is_enabled", lambda: True)
    monkeypatch.setattr(
        server.ldap_service,
        "status",
        lambda: {"enabled": True, "display_name": "Corp LDAP"},
    )
    ldap_user = User(id=999, username="ldap_alice", role=Role.USER, display_name="Alice")
    monkeypatch.setattr(
        server.ldap_service,
        "directory_authenticate",
        lambda u, p: (
            {"subject": "uid=ldap_alice"} if u == "ldap_alice" and p == "LdapPass123!" else None
        ),
    )

    async def _fake_resolve(_identity, *, login_name: str):
        assert login_name == "ldap_alice"
        return ldap_user

    monkeypatch.setattr(server.ldap_service, "resolve_user", _fake_resolve)

    local_blocked_with_ldap = await client.post(
        "/api/auth/login",
        json={"username": "local_tester", "password": "LocalPass123!"},
    )
    assert local_blocked_with_ldap.status_code == 403
    assert local_blocked_with_ldap.json()["error"]["code"] == "LOCAL_LOGIN_DISABLED"

    ldap_ok = await client.post(
        "/api/auth/login",
        json={"username": "ldap_alice", "password": "LdapPass123!"},
    )
    assert ldap_ok.status_code == 200, ldap_ok.text
    assert ldap_ok.json()["user"]["username"] == "ldap_alice"

    # Offline CLI escape hatch restores built-in login immediately.
    set_local_login_enabled_offline(server.services.settings_repo, True)
    login_restored = await client.post(
        "/api/auth/login",
        json={"username": "local_tester", "password": "LocalPass123!"},
    )
    assert login_restored.status_code == 200, login_restored.text

    # With built-in login restored, disabling Tencent Cloud succeeds cleanly.
    disable_tc = await client.put(
        "/api/auth/tencent/config",
        headers=admin,
        json={"enabled": False},
    )
    assert disable_tc.status_code == 200
    assert disable_tc.json()["enabled"] is False
