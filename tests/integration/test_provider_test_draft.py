"""Integration tests for admin provider test-draft endpoint."""

from __future__ import annotations

import json
from typing import Any
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit

from octop.infra.agents.providers.codex_oauth import PLAN_USAGE_SCOPE, ChatGPTCredentials


async def test_admin_test_draft_requires_api_key(env: Any) -> None:
    client, _srv, auth = env
    r = await client.post(
        "/api/admin/providers/test-draft",
        headers=auth,
        json={
            "name": "draft",
            "kind": "openai",
            "api_key": "",
            "base_url": "https://api.example.com/v1",
            "model_id": "gpt-4o-mini",
        },
    )
    assert r.status_code == 200
    assert r.json()["ok"] is False


async def test_admin_test_draft_requires_model_id(env: Any) -> None:
    client, _srv, auth = env
    r = await client.post(
        "/api/admin/providers/test-draft",
        headers=auth,
        json={
            "name": "draft",
            "kind": "openai",
            "api_key": "sk-test",
            "base_url": "https://api.example.com/v1",
            "model_id": "",
        },
    )
    assert r.status_code == 200
    assert r.json()["ok"] is False


async def test_admin_test_draft_forwards_api_mode_and_fallback(env: Any) -> None:
    client, _srv, auth = env
    with patch(
        "octop.api.routers.providers.probe_provider_row",
        new=AsyncMock(return_value={"ok": True, "latency_ms": 1}),
    ) as probe:
        response = await client.post(
            "/api/admin/providers/test-draft",
            headers=auth,
            json={
                "name": "draft",
                "kind": "openai",
                "api_key": "sk-test",
                "base_url": "https://api.example.com/v1",
                "model_id": "gpt-X",
                "api_mode": "responses",
                "api_fallback": "chat_completions",
            },
        )

    assert response.status_code == 200, response.text
    row = probe.await_args.args[0]
    assert row.get_models()[0]["api_mode"] == "responses"
    assert row.get_models()[0]["api_fallback"] == "chat_completions"
    assert probe.await_args.kwargs["api_mode"] == "responses"
    assert probe.await_args.kwargs["api_fallback"] == "chat_completions"


async def test_admin_test_draft_uses_stored_key(env: Any) -> None:
    client, _srv, auth = env
    created = await client.post(
        "/api/admin/providers",
        headers=auth,
        json={"name": "stored-draft", "kind": "openai", "api_key": "sk-stored"},
    )
    assert created.status_code == 201, created.text
    with patch(
        "octop.api.routers.providers.probe_provider_row",
        new=AsyncMock(return_value={"ok": True, "latency_ms": 1}),
    ) as probe:
        response = await client.post(
            "/api/admin/providers/test-draft",
            headers=auth,
            json={
                "name": "stored-draft",
                "kind": "openai",
                "provider_id": created.json()["id"],
                "base_url": "https://api.example.com/v1",
                "model_id": "gpt-4o-mini",
            },
        )
    assert response.status_code == 200, response.text
    assert "sk-stored" not in response.text
    assert probe.await_args.args[0].api_key == "sk-stored"


async def test_admin_codex_oauth_start_and_manual_callback(env: Any) -> None:
    client, _srv, auth = env
    r = await client.post(
        "/api/admin/providers/codex-oauth/start",
        headers=auth,
        json={"new_account": True},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["state_id"]
    assert body["is_registration"] is True
    assert body["redirect_uri"].startswith("http://127.0.0.1:")
    assert body["redirect_uri"].endswith("/auth/callback")
    parsed = urlsplit(body["authorize_url"])
    assert parsed.hostname == "auth.openai.com"
    q = {k: v[0] for k, v in parse_qs(parsed.query).items()}
    assert q["client_id"] == "dynamic_agent_client"
    assert q["resource"] == "https://api.openai.com/v1"

    fake_cred = ChatGPTCredentials(
        email="alice@example.com",
        subject="sub-1",
        client_id="oaiapp_test",
        access_token="at-live",
        refresh_token="rt-live",
        scopes=[PLAN_USAGE_SCOPE],
    )
    with (
        patch(
            "octop.api.routers.providers.complete_authorization",
            return_value=fake_cred,
        ),
        patch(
            "octop.infra.agents.providers.model_discovery._get_json",
            new=AsyncMock(
                return_value={
                    "models": [
                        {"slug": "new", "display_name": "New"},
                        {"slug": "hidden", "visibility": "hide"},
                    ]
                }
            ),
        ) as discover,
    ):
        cb = await client.post(
            "/api/admin/providers/codex-oauth/callback",
            headers=auth,
            json={
                "state_id": body["state_id"],
                "callback_url": f"{body['redirect_uri']}?code=ok&state={q['state']}&client_id=oaiapp_test",
            },
        )
    assert cb.status_code == 200, cb.text
    cb_body = cb.json()
    assert cb_body["status"] == "ok"
    assert cb_body["provider_name"] == "openai-codex"
    assert cb_body["email"] == "alice@example.com"
    assert cb_body["catalog"]["added"] == ["new"]
    discover.assert_awaited_once()
    pool = await client.get("/api/providers/resolved", headers=auth)
    assert [m["model"] for m in pool.json() if m["provider_name"] == "openai-codex"] == ["new"]

    status = await client.get("/api/admin/providers/codex-oauth/status", headers=auth)
    assert status.status_code == 200, status.text
    st_body = status.json()
    assert st_body["connected"] is True
    assert st_body["plan_usage_enabled"] is True
    assert st_body["email"] == "alice@example.com"

    with patch("octop.api.routers.providers.revoke_and_sign_out", return_value=True):
        sign_out = await client.delete("/api/admin/providers/codex-oauth", headers=auth)
    assert sign_out.status_code == 200, sign_out.text
    assert sign_out.json() == {"revocation_confirmed": True}


async def test_admin_codex_oauth_start_reports_bind_failure(env: Any) -> None:
    client, _srv, auth = env
    with patch(
        "octop.api.routers.providers.LoopbackCallbackServer.start",
        new=AsyncMock(side_effect=OSError("address unavailable")),
    ):
        response = await client.post(
            "/api/admin/providers/codex-oauth/start",
            headers=auth,
        )

    assert response.status_code == 502, response.text
    error = response.json()["error"]
    assert error["code"] == "CODEX_OAUTH_START_FAILED"
    assert error["details"] == {"reason": "loopback_bind_failed"}


async def test_codex_catalog_sync_replaces_stale_models_and_refreshes_resolved(env: Any) -> None:
    from octop.infra.agents.providers.codex_apply import apply_codex_credentials

    client, server, auth = env
    services = server.services
    repo = services.provider_repo
    cred = ChatGPTCredentials(
        access_token="test-access",
        client_id="test-client",
        scopes=[PLAN_USAGE_SCOPE],
        expires_at=4102444800000,
    )
    pid = repo.create(
        name="openai-codex",
        kind="openai",
        api_key="old",
        models_json=json.dumps(
            [
                {"id": "old", "enabled": True},
                {"id": "kept", "enabled": False, "context_window": 64000},
            ]
        ),
        extra_json=json.dumps(
            {"default_model": "old", "display_name": "My ChatGPT", "headers": {"old": "remove"}}
        ),
    )
    assert apply_codex_credentials(services, services.paths, cred) == pid
    services.settings_repo.set_active_model("openai-codex", "old")
    path = "/api/admin/providers/codex-oauth/sync-models"
    with patch(
        "octop.infra.agents.providers.model_discovery._get_json",
        new=AsyncMock(
            return_value={
                "models": [
                    {"slug": "new"},
                    {"slug": "kept", "display_name": "Kept"},
                    {"slug": "new"},
                    {"slug": "old", "visibility": "hide"},
                ]
            }
        ),
    ):
        response = await client.post(path, headers=auth)
        assert response.json() == {
            "ok": True,
            "total": 2,
            "enabled": 1,
            "added": ["new"],
            "removed": ["old"],
            "changed": True,
        }
        assert (await client.post(path, headers=auth)).json()["changed"] is False
    saved = repo.get(pid)
    assert saved.get_models()[1]["enabled"] is False
    assert saved.get_models()[1]["context_window"] == 64000
    assert saved.get_models()[0]["api_mode"] == "responses"
    extra = json.loads(saved.extra_json)
    assert extra["display_name"] == "My ChatGPT"
    assert "headers" not in extra and "default_model" not in extra
    assert services.settings_repo.get_active_model() != ("openai-codex", "old")
    pool = await client.get("/api/providers/resolved", headers=auth)
    assert [m["model"] for m in pool.json() if m["provider_name"] == "openai-codex"] == ["new"]
    for payload in ({"models": []}, {"data": []}, TimeoutError()):
        fetch = (
            AsyncMock(side_effect=payload)
            if isinstance(payload, Exception)
            else AsyncMock(return_value=payload)
        )
        with patch("octop.infra.agents.providers.model_discovery._get_json", new=fetch):
            assert (await client.post(path, headers=auth)).json()["ok"] is False
        assert repo.get(pid).models_json == saved.models_json

    async def logout_during_fetch(*args: Any) -> dict[str, Any]:
        repo.update(pid, api_key=None)
        return {"models": [{"slug": "late"}]}

    with patch("octop.infra.agents.providers.model_discovery._get_json", new=logout_during_fetch):
        assert (await client.post(path, headers=auth)).json()["reason"] == "changed"
    assert repo.get(pid).api_key is None
    assert repo.get(pid).models_json == saved.models_json
    assert (await client.post(path, headers=auth)).json()["reason"] == "authorization"
