"""Integration tests for /api/workspaces CRUD, /tree grouping, and thread cwd binding."""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any

from octop.api.routers.chat.models import ChatTurnBody
from octop.api.routers.chat.turn import prepare_dashboard_turn
from octop.infra.db.repos.thread_messages import ThreadMessageInput


async def test_workspace_crud_optional_expert_and_tree_grouping(
    env_with_agent: Any,
    tmp_path: Path,
) -> None:
    client, srv, auth, aid = env_with_agent
    proj_a = tmp_path / "proj-alpha"
    proj_b = tmp_path / "proj-beta"
    proj_a.mkdir()
    proj_b.mkdir()
    (proj_a / ".git").mkdir()

    # Create workspace WITHOUT default_agent_id (optional)
    r_create_a = await client.post(
        "/api/workspaces",
        json={"path": str(proj_a)},
        headers=auth,
    )
    assert r_create_a.status_code == 200, r_create_a.text
    body_a = r_create_a.json()
    assert body_a["created"] is True
    ws_a = body_a["workspace"]
    assert ws_a["title"] == "proj-alpha"
    assert ws_a["default_agent_id"] is None
    assert ws_a["is_git_repo"] is True
    assert ws_a["path_status"] == "ok"

    # Idempotent create on same path
    r_dup = await client.post(
        "/api/workspaces",
        json={"path": str(proj_a)},
        headers=auth,
    )
    assert r_dup.status_code == 200
    assert r_dup.json()["created"] is False
    assert r_dup.json()["workspace"]["workspace_id"] == ws_a["workspace_id"]

    # Create second workspace WITH default_agent_id
    r_create_b = await client.post(
        "/api/workspaces",
        json={"path": str(proj_b), "title": "Beta", "default_agent_id": aid, "pinned": True},
        headers=auth,
    )
    assert r_create_b.status_code == 200, r_create_b.text
    ws_b = r_create_b.json()["workspace"]
    assert ws_b["default_agent_id"] == aid
    assert ws_b["pinned"] is True

    # Create a thread bound to ws_a and an ungrouped thread
    r_t1 = await client.post(
        f"/api/agents/{aid}/threads?workspace_id={ws_a['workspace_id']}",
        headers=auth,
    )
    assert r_t1.status_code == 201, r_t1.text
    t1 = r_t1.json()
    assert t1["workspace_id"] == ws_a["workspace_id"]
    assert Path(t1["cwd"]).resolve() == proj_a.resolve()
    srv.services.thread_repo.set_title_if_null(t1["thread_id"], "Fix auth")
    srv.services.thread_repo.touch_last_active(t1["thread_id"])
    srv.services.thread_message_repo.append_if_ready(
        t1["thread_id"],
        [
            ThreadMessageInput(
                message_id="m1",
                role="user",
                message_json='{"role":"user","content":"hi"}',
                created_at=1,
            )
        ],
    )

    r_t2 = await client.post(
        f"/api/agents/{aid}/threads?rebind=false",
        headers=auth,
    )
    assert r_t2.status_code == 201
    t2 = r_t2.json()
    srv.services.thread_repo.set_title_if_null(t2["thread_id"], "Legacy chat")
    srv.services.thread_repo.touch_last_active(t2["thread_id"])
    srv.services.thread_message_repo.append_if_ready(
        t2["thread_id"],
        [
            ThreadMessageInput(
                message_id="m2",
                role="user",
                message_json='{"role":"user","content":"old"}',
                created_at=2,
            )
        ],
    )

    # /tree groups t1 under ws_a and t2 under ungrouped_threads
    r_tree = await client.get("/api/workspaces/tree", headers=auth)
    assert r_tree.status_code == 200, r_tree.text
    tree = r_tree.json()
    ws_map = {item["workspace_id"]: item for item in tree["workspaces"]}
    assert [th["thread_id"] for th in ws_map[ws_a["workspace_id"]]["threads"]] == [t1["thread_id"]]
    assert any(th["thread_id"] == t2["thread_id"] for th in tree["ungrouped_threads"])

    # Remove directory from disk -> missing_dir status in /tree without mutating DB
    shutil.rmtree(proj_b)
    r_tree_missing = await client.get("/api/workspaces/tree", headers=auth)
    assert r_tree_missing.status_code == 200
    ws_b_view = next(
        item
        for item in r_tree_missing.json()["workspaces"]
        if item["workspace_id"] == ws_b["workspace_id"]
    )
    assert ws_b_view["path_status"] == "missing_dir"

    # Soft-delete ws_a: folder & thread stay intact; thread moves to ungrouped
    r_del = await client.delete(f"/api/workspaces/{ws_a['workspace_id']}", headers=auth)
    assert r_del.status_code == 200
    assert proj_a.exists()
    r_tree_after = await client.get("/api/workspaces/tree", headers=auth)
    assert r_tree_after.status_code == 200
    assert all(w["workspace_id"] != ws_a["workspace_id"] for w in r_tree_after.json()["workspaces"])
    assert any(
        th["thread_id"] == t1["thread_id"] for th in r_tree_after.json()["ungrouped_threads"]
    )


async def test_sandbox_agent_rejected_when_binding_host_workspace(
    env_with_agent: Any,
    tmp_path: Path,
) -> None:
    client, srv, auth, _aid = env_with_agent
    proj = tmp_path / "sandbox-test-proj"
    proj.mkdir()

    # Register a Docker-backend agent row in DB + registry cache
    docker_id = "docker_expert"
    srv.services.agent_repo.create(
        agent_id=docker_id,
        user_id=1,
        name="Docker Expert",
        config_json=json.dumps({"backend": {"type": "docker", "image": "python:3.12"}}),
    )

    r_agents = await client.get("/api/agents", headers=auth)
    assert r_agents.status_code == 200
    by_id = {a["agent_id"]: a for a in r_agents.json()}
    assert by_id[docker_id]["workspace_capability"]["mode"] == "sandbox_isolated"
    assert by_id[docker_id]["workspace_capability"]["supports_host_workspace"] is False

    r_ws = await client.post(
        "/api/workspaces",
        json={"path": str(proj), "default_agent_id": docker_id},
        headers=auth,
    )
    assert r_ws.status_code == 400, r_ws.text
    assert r_ws.json()["error"]["code"] == "WORKSPACE_BACKEND_INCOMPATIBLE"


async def test_prepare_dashboard_turn_binds_and_validates_workspace_cwd(
    env_with_agent: Any,
    tmp_path: Path,
) -> None:
    client, srv, auth, aid = env_with_agent
    proj = tmp_path / "turn-proj"
    proj.mkdir()

    r_ws = await client.post("/api/workspaces", json={"path": str(proj)}, headers=auth)
    assert r_ws.status_code == 200
    ws_id = r_ws.json()["workspace"]["workspace_id"]
    user = srv.services.user_repo.get(1)
    assert user is not None

    turn = ChatTurnBody(text="hello project", workspace_id=ws_id)
    prepared = await prepare_dashboard_turn(srv, agent_id=aid, user=user, turn=turn)
    assert prepared.workspace_id == ws_id
    assert prepared.workspace_cwd is not None
    assert Path(prepared.workspace_cwd).resolve() == proj.resolve()
    thread_row = srv.services.thread_repo.get(prepared.thread_id)
    assert thread_row is not None
    assert thread_row.workspace_id == ws_id
    assert Path(thread_row.cwd or "").resolve() == proj.resolve()
