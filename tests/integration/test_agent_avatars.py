"""Expert avatar upload HTTP surface."""

from __future__ import annotations

import hashlib

import pytest

from octop.api.deps import sign_token
from octop.infra.auth.tokens import PURPOSE_ACCESS
from tests.support.auth import bearer

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16


@pytest.fixture
async def env(env_with_agent):
    yield env_with_agent


async def test_upload_get_delete_avatar(env):
    c, srv, auth, agent_id = env
    r = await c.post(
        f"/api/agents/{agent_id}/avatar",
        headers=auth,
        files={"file": ("face.png", PNG, "image/png")},
    )
    assert r.status_code == 201, r.text
    icon_url = r.json()["icon_url"]
    assert icon_url == f"/api/agents/{agent_id}/avatar"

    listed = (await c.get("/api/agents", headers=auth)).json()
    row = next(a for a in listed if a["agent_id"] == agent_id)
    assert row["icon_url"] == icon_url
    assert "avatar" not in (row.get("config") or {})

    got = await c.get(icon_url, headers=auth)
    assert got.status_code == 200
    assert got.content == PNG
    assert got.headers["content-type"].startswith("image/png")
    assert got.headers["cache-control"] == "private, no-cache"
    etag = got.headers["etag"]
    legacy_etag = f'"{hashlib.sha256(PNG).hexdigest()}"'
    legacy_cached = await c.get(icon_url, headers={**auth, "If-None-Match": legacy_etag})
    assert legacy_cached.status_code == 200
    assert legacy_cached.headers["etag"] != legacy_etag
    cached = await c.get(icon_url, headers={**auth, "If-None-Match": etag})
    assert cached.status_code == 304
    assert cached.headers["etag"] == etag

    assert srv.user_manager is not None
    assert srv.services is not None
    user = srv.user_manager.get("admin")
    assert user is not None
    secret = srv.services.secret_repo.get("jwt")
    assert secret is not None
    near_expiry = sign_token(
        secret,
        sub=user.id,
        uname=user.username,
        role=user.role,
        purpose=PURPOSE_ACCESS,
        ttl_seconds=60,
    )
    renewed_window = await c.get(icon_url, headers=bearer(near_expiry))
    assert renewed_window.status_code == 200
    assert "X-Octop-Access-Token" not in renewed_window.headers
    renewed_window_etag = renewed_window.headers["etag"]
    renewed_window_cached = await c.get(
        icon_url,
        headers={**bearer(near_expiry), "If-None-Match": renewed_window_etag},
    )
    assert renewed_window_cached.status_code == 304
    assert "X-Octop-Access-Token" not in renewed_window_cached.headers

    workspace = srv.app_runtime.agent_registry.workspace_for_agent(agent_id)
    assert workspace is not None
    stored = await workspace.adownload_bytes(".octop/avatar.png")
    assert stored == PNG

    deleted = await c.delete(f"/api/agents/{agent_id}/avatar", headers=auth)
    assert deleted.status_code == 204
    missing = await c.get(icon_url, headers=auth)
    assert missing.status_code == 404
    cleared = next(
        a for a in (await c.get("/api/agents", headers=auth)).json() if a["agent_id"] == agent_id
    )
    assert cleared["icon_url"] == "/experts/avatars/default.svg"


async def test_reject_non_image_avatar(env):
    c, _srv, auth, agent_id = env
    r = await c.post(
        f"/api/agents/{agent_id}/avatar",
        headers=auth,
        files={"file": ("notes.txt", b"hello", "text/plain")},
    )
    assert r.status_code == 400
    assert r.json()["error"]["code"] == "AVATAR_INVALID"
