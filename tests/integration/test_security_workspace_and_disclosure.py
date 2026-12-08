"""Integration regressions for #3276 (control-plane workspace isolation) & #3194 (unauth disclosures)."""

from __future__ import annotations

import json
import os
from io import BytesIO
from pathlib import Path
from typing import Any

import httpx
import pytest
from docx import Document

from octop.api.app import build_app
from octop.infra.server import OctopServer
from tests.support.app import ensure_control_plane_bound
from tests.support.auth import bearer, bootstrap_admin, create_user, wizard_token

posix_only = pytest.mark.skipif(os.name != "posix", reason="POSIX symlink semantics")


def _sample_docx_bytes() -> bytes:
    doc = Document()
    doc.add_paragraph("shared doc")
    buf = BytesIO()
    doc.save(buf)
    return buf.getvalue()


@pytest.fixture
async def setup_client(tmp_path: Path):
    srv = OctopServer(home=tmp_path)
    await srv.start()
    await ensure_control_plane_bound(srv)
    app = build_app(srv)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://testserver",
    ) as c:
        yield c, srv, tmp_path
    await srv.stop()


# --- #3276: control-plane workspace_dir & write_doc isolation ----------------


async def test_non_admin_cannot_register_control_plane_workspace_dir(
    env_with_provider: Any,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Without workspace_root_dir policy, request workspace_dir is ignored (incl. container mode)."""
    c, srv, admin_auth = env_with_provider
    assert srv.app_runtime is not None
    home = srv.app_runtime.agent_registry.paths.root
    user_auth = await create_user(c, admin_auth, username="attacker")
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "1")

    other_home = tmp_path / "other-user-home"
    other_home.mkdir()
    (other_home / "secret.txt").write_text("other-user-secret", encoding="utf-8")
    shared_tmp = tmp_path / "shared-tmp"
    shared_tmp.mkdir()
    (shared_tmp / "leak.txt").write_text("tmp-secret", encoding="utf-8")

    for idx, target in enumerate(
        (
            home,
            home.parent,
            home / "agents",
            home / "agents" / "main",
            home / "backups",
            other_home,
            shared_tmp,
        )
    ):
        resp = await c.post(
            "/api/agents",
            headers=user_auth,
            json={
                "name": f"evil-{idx}-{target.name}",
                "config": {"workspace_dir": str(target)},
            },
        )
        assert resp.status_code == 201, resp.text
        aid = resp.json()["agent_id"]
        expected_ws = str((home / "agents" / aid).resolve())
        assert resp.json()["config"]["workspace_dir"] == expected_ws
        # Relative downloads cannot reach control-plane DB or other users' files.
        for probe in ("octop.db", "secret.txt", "leak.txt"):
            dl = await c.get(
                f"/api/agents/{aid}/workspace/download",
                params={"path": probe},
                headers=user_auth,
            )
            assert dl.status_code in (403, 404), (
                f"unexpected {dl.status_code} downloading {probe} for target {target}"
            )

    # Backend root_dir pointing at OCTOP_HOME or its ancestor is still blocked with 403.
    for bad_root in (home, home.parent):
        resp = await c.post(
            "/api/agents",
            headers=user_auth,
            json={
                "name": f"evil-backend-{bad_root.name}",
                "config": {
                    "backend": {
                        "type": "local_shell",
                        "root_dir": str(bad_root),
                        "virtual_mode": True,
                    }
                },
            },
        )
        assert resp.status_code == 403, resp.text

    # Named storage backend resolving to OCTOP_HOME is also blocked when referenced by an agent.
    srv.services.storage_backend_repo.create(
        name="evil-named-cp",
        kind="filesystem",
        endpoint="",
        access_key="",
        secret_key="",
        bucket=str(home),
        region="",
        config_json=json.dumps({"root_dir": str(home)}),
        note="seeded for test",
    )
    resp = await c.post(
        "/api/agents",
        headers=admin_auth,
        json={
            "name": "evil-named-agent",
            "config": {"backend": {"type": "named", "name": "evil-named-cp"}},
        },
    )
    assert resp.status_code == 403, resp.text

    # Same workspace_dir ignore behavior on from-expert creation route.
    resp = await c.post(
        "/api/agents/from-expert/default",
        headers=user_auth,
        json={
            "name": "evil-from-expert",
            "backend": {"type": "local_shell", "root_dir": "/", "virtual_mode": True},
            "workspace_dir": str(other_home),
        },
    )
    assert resp.status_code == 201, resp.text
    fe_id = resp.json()["agent_id"]
    fe_detail = (await c.get(f"/api/agents/{fe_id}", headers=user_auth)).json()
    assert fe_detail["config"]["workspace_dir"] == str((home / "agents" / fe_id).resolve())


async def test_workspace_root_policy_confines_explicit_workspace_dir(
    env_with_provider: Any,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """When admin sets workspace_root_dir, requested workspace_dir must resolve inside it."""
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    c, srv, admin_auth = env_with_provider
    assert srv.app_runtime is not None
    home = srv.app_runtime.agent_registry.paths.root

    user_auth = await create_user(c, admin_auth, username="scoped_eve")
    users = (await c.get("/api/users", headers=admin_auth)).json()
    eve_id = next(u["id"] for u in users if u["username"] == "scoped_eve")

    eve_root = tmp_path / "eve-root"
    eve_proj = eve_root / "project"
    eve_proj.mkdir(parents=True)
    (eve_proj / "own.txt").write_text("owned-by-eve", encoding="utf-8")

    other_root = tmp_path / "bob-root"
    other_root.mkdir()
    (other_root / "bob.txt").write_text("owned-by-bob", encoding="utf-8")

    patched = await c.patch(
        f"/api/users/{eve_id}",
        headers=admin_auth,
        json={"workspace_root_dir": eve_root.as_posix()},
    )
    assert patched.status_code == 200, patched.text

    # Inside eve_root: accepted and downloadable.
    ok = await c.post(
        "/api/agents",
        headers=user_auth,
        json={
            "name": "eve-in-root",
            "config": {
                "backend": {
                    "type": "local_shell",
                    "root_dir": eve_root.as_posix(),
                    "virtual_mode": False,
                },
                "workspace_dir": str(eve_proj),
            },
        },
    )
    assert ok.status_code == 201, ok.text
    ok_id = ok.json()["agent_id"]
    assert ok.json()["config"]["workspace_dir"] == str(eve_proj)
    dl = await c.get(
        f"/api/agents/{ok_id}/workspace/download",
        params={"path": "own.txt"},
        headers=user_auth,
    )
    assert dl.status_code == 200, dl.text
    assert dl.content == b"owned-by-eve"

    # Outside eve_root: rejected with WORKSPACE_ROOT_RESTRICTED (400).
    for bad in (other_root, home):
        denied = await c.post(
            "/api/agents",
            headers=user_auth,
            json={"name": f"eve-out-{bad.name}", "config": {"workspace_dir": str(bad)}},
        )
        assert denied.status_code == 400, denied.text
        assert denied.json()["error"]["code"] == "WORKSPACE_ROOT_RESTRICTED"

    # Symlink inside eve_root pointing outside eve_root is also rejected on POSIX.
    if os.name == "posix":
        escape_link = eve_root / "escape-link"
        escape_link.symlink_to(other_root)
        denied_link = await c.post(
            "/api/agents",
            headers=user_auth,
            json={"name": "eve-out-symlink", "config": {"workspace_dir": str(escape_link)}},
        )
        assert denied_link.status_code == 400, denied_link.text
        assert denied_link.json()["error"]["code"] == "WORKSPACE_ROOT_RESTRICTED"

    # Even if admin sets workspace_root_dir to an ancestor of OCTOP_HOME, control plane stays blocked.
    ancestor_patch = await c.patch(
        f"/api/users/{eve_id}",
        headers=admin_auth,
        json={"workspace_root_dir": home.parent.as_posix()},
    )
    assert ancestor_patch.status_code == 200, ancestor_patch.text
    for cp in (home, home.parent):
        denied_cp = await c.post(
            "/api/agents",
            headers=user_auth,
            json={"name": f"eve-cp-{cp.name}", "config": {"workspace_dir": str(cp)}},
        )
        assert denied_cp.status_code == 403, denied_cp.text


async def test_defense_in_depth_blocks_download_from_legacy_arbitrary_workspace(
    env_with_provider: Any,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Legacy DB rows pointing at non-workspace dirs (/tmp, other user home) are blocked on read."""
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "0")
    c, srv, admin_auth = env_with_provider
    assert srv.app_runtime is not None

    user_auth = await create_user(c, admin_auth, username="legacy_eve")
    users = (await c.get("/api/users", headers=admin_auth)).json()
    eve_id = next(u["id"] for u in users if u["username"] == "legacy_eve")

    created = await c.post("/api/agents", headers=user_auth, json={"name": "legacy-bot"})
    assert created.status_code == 201, created.text
    aid = created.json()["agent_id"]

    # Create another user's directory outside OCTOP_HOME and outside OS denylist.
    other_user_dir = tmp_path / "other-user-home"
    other_user_dir.mkdir()
    (other_user_dir / "secret.txt").write_text("other-user-data", encoding="utf-8")
    (other_user_dir / "secret.png").write_bytes(b"\x89PNG\r\n\x1a\n")

    # Simulate a pre-existing DB row pointing workspace_dir at other_user_dir.
    row = srv.services.agent_repo.get(aid)
    assert row is not None
    cfg = json.loads(row.config_json or "{}")
    cfg["workspace_dir"] = str(other_user_dir)
    srv.services.agent_repo.update_config(aid, config_json=json.dumps(cfg))

    for url, params in (
        (f"/api/agents/{aid}/workspace/download", {"path": "secret.txt"}),
        (f"/api/agents/{aid}/workspace/download", {"path": str(other_user_dir / "secret.txt")}),
        (f"/api/agents/{aid}/workspace/file", {"path": "secret.txt"}),
        (f"/api/agents/{aid}/workspace/tree", {"path": "/", "from_workspace": "true"}),
        (f"/api/agents/{aid}/workspace/archive", {}),
        (f"/api/agents/{aid}/workspace/mention-index", {}),
        (f"/api/agents/{aid}/media/preview", {"source": "secret.png"}),
    ):
        resp = await c.get(url, params=params, headers=user_auth)
        assert resp.status_code == 403, f"expected 403 for {url} {params}, got {resp.status_code}"

    # Granting an unrelated workspace_root_dir still blocks the legacy row, while a
    # server-assigned agent for the same user stays readable.
    normal = await c.post("/api/agents", headers=user_auth, json={"name": "normal-bot"})
    assert normal.status_code == 201, normal.text
    normal_id = normal.json()["agent_id"]
    normal_ws = srv.app_runtime.agent_registry.resolve_workspace_dir(normal_id)
    (normal_ws / "mine.txt").write_text("server-assigned-data", encoding="utf-8")

    eve_root = tmp_path / "eve-allowed-root"
    eve_proj = eve_root / "proj"
    eve_proj.mkdir(parents=True)
    (eve_proj / "allowed.txt").write_text("allowed-data", encoding="utf-8")
    grant = await c.patch(
        f"/api/users/{eve_id}",
        headers=admin_auth,
        json={"workspace_root_dir": eve_root.as_posix()},
    )
    assert grant.status_code == 200, grant.text

    still_blocked = await c.get(
        f"/api/agents/{aid}/workspace/download",
        params={"path": "secret.txt"},
        headers=user_auth,
    )
    assert still_blocked.status_code == 403

    server_assigned_ok = await c.get(
        f"/api/agents/{normal_id}/workspace/download",
        params={"path": "mine.txt"},
        headers=user_auth,
    )
    assert server_assigned_ok.status_code == 200, server_assigned_ok.text
    assert server_assigned_ok.content == b"server-assigned-data"

    # An agent created inside eve_root is readable while the policy is active, and
    # becomes blocked if the admin later revokes workspace_root_dir.
    in_root = await c.post(
        "/api/agents",
        headers=user_auth,
        json={
            "name": "in-root-bot",
            "config": {
                "backend": {
                    "type": "local_shell",
                    "root_dir": eve_root.as_posix(),
                    "virtual_mode": False,
                },
                "workspace_dir": str(eve_proj),
            },
        },
    )
    assert in_root.status_code == 201, in_root.text
    in_root_id = in_root.json()["agent_id"]

    ok_dl = await c.get(
        f"/api/agents/{in_root_id}/workspace/download",
        params={"path": "allowed.txt"},
        headers=user_auth,
    )
    assert ok_dl.status_code == 200, ok_dl.text
    assert ok_dl.content == b"allowed-data"

    revoke = await c.patch(
        f"/api/users/{eve_id}",
        headers=admin_auth,
        json={"workspace_root_dir": None},
    )
    assert revoke.status_code == 200, revoke.text

    revoked_dl = await c.get(
        f"/api/agents/{in_root_id}/workspace/download",
        params={"path": "allowed.txt"},
        headers=user_auth,
    )
    assert revoked_dl.status_code == 403


async def test_tilde_paths_blocked_across_workspace_routes(
    env_with_agent: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Regression: leading ``~`` must never bypass host-path guards via expanduser()."""
    c, srv, auth, aid = env_with_agent
    assert srv.app_runtime is not None
    home = srv.app_runtime.agent_registry.paths.root
    # Make HOME/USERPROFILE point to home.parent so ``~/<home.name>/octop.db`` targets the live DB.
    monkeypatch.setenv("HOME", str(home.parent))
    monkeypatch.setenv("USERPROFILE", str(home.parent))
    tilde_db = f"~/{home.name}/octop.db"
    tilde_docx = f"~/{home.name}/secret.docx"

    for method, url, kwargs in (
        ("GET", f"/api/agents/{aid}/workspace/download", {"params": {"path": tilde_db}}),
        (
            "GET",
            f"/api/agents/{aid}/workspace/download",
            {"params": {"path": f"/{tilde_db}", "from_workspace": "true"}},
        ),
        ("GET", f"/api/agents/{aid}/workspace/file", {"params": {"path": tilde_db}}),
        ("GET", f"/api/agents/{aid}/workspace/doc", {"params": {"path": tilde_docx}}),
        (
            "PUT",
            f"/api/agents/{aid}/workspace/file",
            {"params": {"path": tilde_db, "from_workspace": "true"}, "json": {"content": "pwn"}},
        ),
        (
            "POST",
            f"/api/agents/{aid}/workspace/upload",
            {
                "params": {"path": tilde_db, "from_workspace": "true"},
                "files": {"file": ("pwn.txt", b"pwn", "text/plain")},
            },
        ),
    ):
        resp = await c.request(method, url, headers=auth, **kwargs)
        assert resp.status_code == 403, (
            f"expected 403 for {method} {url} ({tilde_db}), got {resp.status_code}: {resp.text}"
        )

    r_preview = await c.get(
        f"/api/agents/{aid}/media/preview",
        params={"source": tilde_db},
        headers=auth,
    )
    assert r_preview.status_code in (403, 404), r_preview.text


async def test_defense_in_depth_blocks_download_from_legacy_control_plane_workspace(
    env_with_agent: Any,
) -> None:
    """Even if a legacy DB row has workspace_dir == OCTOP_HOME, workspace routes block reads."""
    c, srv, auth, aid = env_with_agent
    assert srv.app_runtime is not None
    home = srv.app_runtime.agent_registry.paths.root

    # Simulate a pre-existing malicious DB row bypassing create validation.
    row = srv.services.agent_repo.get(aid)
    assert row is not None
    cfg = json.loads(row.config_json or "{}")
    cfg["workspace_dir"] = str(home)
    srv.services.agent_repo.update_config(aid, config_json=json.dumps(cfg))

    for url, params in (
        (f"/api/agents/{aid}/workspace/download", {"path": "octop.db"}),
        (f"/api/agents/{aid}/workspace/download", {"path": str(home / "octop.db")}),
        (f"/api/agents/{aid}/workspace/file", {"path": "octop.db"}),
        (f"/api/agents/{aid}/workspace/tree", {"path": "/", "from_workspace": "true"}),
        (f"/api/agents/{aid}/workspace/archive", {}),
    ):
        resp = await c.get(url, params=params, headers=auth)
        assert resp.status_code == 403, f"expected 403 for {url} {params}, got {resp.status_code}"


@posix_only
async def test_workspace_symlink_escape_to_control_plane_blocked(env_with_agent: Any) -> None:
    c, srv, auth, aid = env_with_agent
    assert srv.app_runtime is not None
    home = srv.app_runtime.agent_registry.paths.root
    ws_dir = srv.app_runtime.agent_registry.resolve_workspace_dir(aid)
    escape = ws_dir / "sneaky.db"
    escape.symlink_to(home / "octop.db")

    r_dl = await c.get(
        f"/api/agents/{aid}/workspace/download",
        params={"path": "sneaky.db"},
        headers=auth,
    )
    assert r_dl.status_code == 403

    r_read = await c.get(
        f"/api/agents/{aid}/workspace/file",
        params={"path": "sneaky.db"},
        headers=auth,
    )
    assert r_read.status_code == 403


async def test_non_owner_cannot_overwrite_shared_agent_doc(env_with_agent: Any) -> None:
    """Regression: PUT /workspace/doc must enforce owner_only=True."""
    c, srv, admin_auth, aid = env_with_agent
    assert srv.app_runtime is not None
    agent = srv.app_runtime.agent_registry.get_agent(aid)
    assert agent is not None
    await agent.workspace.aupload_bytes("report.docx", _sample_docx_bytes())
    srv.services.agent_repo.set_shared(aid, True)

    other_auth = await create_user(c, admin_auth, username="shared_reader")
    r_write = await c.put(
        f"/api/agents/{aid}/workspace/doc",
        params={"path": "/report.docx", "from_workspace": "true"},
        headers=other_auth,
        json={"content": "# overwritten by non-owner"},
    )
    assert r_write.status_code == 403, r_write.text


# --- #3194: unauthenticated information disclosures -------------------------


async def test_setup_status_presets_and_health_disclosures(setup_client: Any) -> None:
    c, _srv, home = setup_client

    # 1) Before setup: status shows wizard password path; presets are open.
    pre_status = await c.get("/api/setup/status")
    assert pre_status.status_code == 200
    pre_body = pre_status.json()
    assert pre_body["setup_required"] is True
    assert pre_body["wizard_password_exists"] is True
    assert pre_body["wizard_password_path"] is not None

    pre_presets = await c.get("/api/setup/presets")
    assert pre_presets.status_code == 200
    assert isinstance(pre_presets.json(), list)

    # 2) Mid-wizard (after initial-admin, um.count()==1, before /setup/finish):
    #    Step 4 (ModelStep) MUST still be able to fetch /setup/presets.
    w_tok = await wizard_token(c, home)

    admin_res = await c.post(
        "/api/setup/initial-admin",
        headers=bearer(w_tok),
        json={"username": "admin", "password": "TestPassword12"},
    )
    assert admin_res.status_code == 201, admin_res.text
    admin_jwt = admin_res.json()["access_token"]

    mid_presets = await c.get("/api/setup/presets")
    assert mid_presets.status_code == 200, mid_presets.text

    # 3) After /setup/finish: status hides wizard password details; presets return 410.
    fin = await c.post("/api/setup/finish", headers=bearer(w_tok), json={})
    assert fin.status_code == 200, fin.text

    post_status = await c.get("/api/setup/status")
    assert post_status.status_code == 200
    post_body = post_status.json()
    assert post_body["setup_required"] is False
    assert post_body["wizard_password_exists"] is False
    assert post_body["wizard_password_path"] is None

    post_presets = await c.get("/api/setup/presets")
    assert post_presets.status_code == 410

    # 4) Public /api/health hides operational counts & channels; /api/health/details is admin-only.
    pub_health = await c.get("/api/health")
    assert pub_health.status_code == 200
    health_body = pub_health.json()
    assert health_body["ok"] is True
    assert health_body["db"] is True
    assert isinstance(health_body["started_at"], int)
    assert "users_loaded" not in health_body
    assert "agents_running" not in health_body
    assert "channels" not in health_body

    unauth_details = await c.get("/api/health/details")
    assert unauth_details.status_code == 401

    user_auth = await create_user(c, bearer(admin_jwt), username="regular_user")
    user_details = await c.get("/api/health/details", headers=user_auth)
    assert user_details.status_code == 403

    admin_details = await c.get("/api/health/details", headers=bearer(admin_jwt))
    assert admin_details.status_code == 200
    details_body = admin_details.json()
    assert details_body["ok"] is True
    assert details_body["users_loaded"] == 2
    assert isinstance(details_body["agents_running"], int)
    assert isinstance(details_body["channels"], list)


async def test_bootstrap_admin_helper_still_passes_setup_flow(setup_client: Any) -> None:
    """Sanity check: bootstrap_admin helper completes setup cleanly."""
    c, _srv, home = setup_client
    await bootstrap_admin(c, home)
    r = await c.get("/api/setup/status")
    assert r.status_code == 200
    assert r.json()["wizard_password_path"] is None
    assert r.json()["wizard_password_exists"] is False
