"""Integration tests for /api/workspaces CRUD, /tree grouping, and thread cwd binding."""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any

import pytest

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

    # /tree groups t1 under ws_a and t2 under agent_threads[aid] (never ungrouped_threads)
    r_tree = await client.get("/api/workspaces/tree", headers=auth)
    assert r_tree.status_code == 200, r_tree.text
    tree = r_tree.json()
    ws_map = {item["workspace_id"]: item for item in tree["workspaces"]}
    assert [th["thread_id"] for th in ws_map[ws_a["workspace_id"]]["threads"]] == [t1["thread_id"]]
    assert any(th["thread_id"] == t2["thread_id"] for th in tree["agent_threads"][aid])
    assert all(th["thread_id"] != t2["thread_id"] for th in tree["ungrouped_threads"])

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

    # Soft-delete ws_a: folder & thread stay intact; expert thread moves to agent_threads[aid]
    r_del = await client.delete(f"/api/workspaces/{ws_a['workspace_id']}", headers=auth)
    assert r_del.status_code == 200
    assert proj_a.exists()
    r_tree_after = await client.get("/api/workspaces/tree", headers=auth)
    assert r_tree_after.status_code == 200
    assert all(w["workspace_id"] != ws_a["workspace_id"] for w in r_tree_after.json()["workspaces"])
    assert any(
        th["thread_id"] == t1["thread_id"] for th in r_tree_after.json()["agent_threads"][aid]
    )
    assert all(
        th["thread_id"] != t1["thread_id"] for th in r_tree_after.json()["ungrouped_threads"]
    )


async def test_sandbox_agent_rejected_when_binding_host_workspace(
    env_with_agent: Any,
    tmp_path: Path,
) -> None:
    """Portable experts (including Docker/remote backends) may be pre-selected on a project;
    external_runtime (managed) and env_bound experts are rejected for direct overlay.
    """
    client, srv, auth, _aid = env_with_agent
    proj = tmp_path / "sandbox-test-proj"
    proj.mkdir()

    # Register a Docker-backend expert (still portable for project overlay)
    docker_id = "docker_expert"
    srv.services.agent_repo.create(
        agent_id=docker_id,
        user_id=1,
        name="Docker Expert",
        config_json=json.dumps({"backend": {"type": "docker", "image": "python:3.12"}}),
    )
    # Register an env_bound expert and a managed ACP agent (non-portable)
    env_bound_id = "env_bound_expert"
    srv.services.agent_repo.create(
        agent_id=env_bound_id,
        user_id=1,
        name="Env Bound Expert",
        config_json=json.dumps({"portability": "env_bound"}),
    )
    managed_id = "managed_acp_expert"
    srv.services.agent_repo.create(
        agent_id=managed_id,
        user_id=1,
        name="Managed ACP",
        kind="managed",
        config_json=json.dumps({}),
    )

    r_agents = await client.get("/api/agents", headers=auth)
    assert r_agents.status_code == 200
    by_id = {a["agent_id"]: a for a in r_agents.json()}
    assert by_id[docker_id]["workspace_capability"]["mode"] == "sandbox_isolated"
    assert by_id[docker_id]["workspace_capability"]["supports_host_workspace"] is False
    assert by_id[docker_id]["portability"]["portability"] == "portable"
    assert by_id[docker_id]["portability"]["supports_project_overlay"] is True
    assert by_id[env_bound_id]["portability"]["portability"] == "env_bound"
    assert by_id[managed_id]["portability"]["portability"] == "external_runtime"

    # Portable Docker expert is now allowed as optional pre-selected expert.
    r_ws_ok = await client.post(
        "/api/workspaces",
        json={"path": str(proj), "default_agent_id": docker_id},
        headers=auth,
    )
    assert r_ws_ok.status_code == 200, r_ws_ok.text
    assert r_ws_ok.json()["workspace"]["default_agent_id"] == docker_id

    # Non-portable experts are rejected.
    for blocked_id in (env_bound_id, managed_id):
        r_blocked = await client.post(
            "/api/workspaces",
            json={"path": str(proj), "title": blocked_id, "default_agent_id": blocked_id},
            headers=auth,
        )
        assert r_blocked.status_code == 400, r_blocked.text
        assert r_blocked.json()["error"]["code"] == "WORKSPACE_BACKEND_INCOMPATIBLE"


async def test_decoupled_project_threads_expert_switch_and_isolated_uploads(
    env_with_agent: Any,
    tmp_path: Path,
) -> None:
    client, srv, auth, _aid = env_with_agent
    proj = tmp_path / "decoupled-proj"
    proj.mkdir()

    docker_id = "portable_docker"
    srv.services.agent_repo.create(
        agent_id=docker_id,
        user_id=1,
        name="Portable Docker Expert",
        config_json=json.dumps({"backend": {"type": "docker", "image": "python:3.12"}}),
    )
    env_bound_id = "non_portable_env"
    srv.services.agent_repo.create(
        agent_id=env_bound_id,
        user_id=1,
        name="Env Bound",
        config_json=json.dumps({"portability": "env_bound"}),
    )

    r_ws = await client.post("/api/workspaces", json={"path": str(proj)}, headers=auth)
    assert r_ws.status_code == 200
    ws_id = r_ws.json()["workspace"]["workspace_id"]
    assert ws_id.startswith("ws_")

    # 1. Create a decoupled project thread with NO expert attached.
    r_create = await client.post(f"/api/workspaces/{ws_id}/threads", headers=auth)
    assert r_create.status_code == 201, r_create.text
    tid = r_create.json()["thread_id"]

    r_list = await client.get(f"/api/workspaces/{ws_id}/threads", headers=auth)
    assert r_list.status_code == 200, r_list.text
    items = r_list.json()
    assert len(items) == 1
    assert items[0]["thread_id"] == tid
    assert items[0]["workspace_id"] == ws_id
    assert items[0]["expert_id"] is None

    r_hist = await client.get(f"/api/workspaces/{ws_id}/threads/{tid}/history", headers=auth)
    assert r_hist.status_code == 200, r_hist.text

    # 2. Experts cannot be associated with project workspace threads; detach (None) remains allowed.
    for blocked_expert in (docker_id, env_bound_id):
        r_reject = await client.patch(
            f"/api/threads/{tid}/expert",
            json={"expert_id": blocked_expert},
            headers=auth,
        )
        assert r_reject.status_code == 400
        assert r_reject.json()["error"]["code"] == "WORKSPACE_OP_UNSUPPORTED"

    r_detach = await client.patch(
        f"/api/threads/{tid}/expert",
        json={"expert_id": None},
        headers=auth,
    )
    assert r_detach.status_code == 200, r_detach.text
    assert r_detach.json()["expert_id"] is None

    # 3. Upload chat attachment into isolated project-data dir (never touches repo or agent home).
    payload = b"hello isolated project attachment"
    r_up = await client.post(
        f"/api/workspaces/{ws_id}/chat/upload",
        files={"file": ("note.txt", payload, "text/plain")},
        headers=auth,
    )
    assert r_up.status_code == 200, r_up.text
    up = r_up.json()
    assert up["workspace_path"].startswith("inbound/")
    assert not list(proj.iterdir())  # project repository stays untouched

    r_media = await client.get(
        f"/api/workspaces/{ws_id}/chat/media",
        params={"path": up["workspace_path"]},
        headers=auth,
    )
    assert r_media.status_code == 200, r_media.text
    assert r_media.content == payload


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


async def test_phase2_policy_managed_local_and_cluster_remote_storage(
    env_with_agent: Any,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, srv, auth, _aid = env_with_agent

    # 1. Default single-node policy exposes host_dir & managed_local.
    r_pol = await client.get("/api/workspaces/policy", headers=auth)
    assert r_pol.status_code == 200, r_pol.text
    pol = r_pol.json()["policy"]
    assert pol["deployment_mode"] == "single_node"
    assert pol["allow_host_dir"] is True

    # 2. Create managed_local project without supplying path.
    r_managed = await client.post(
        "/api/workspaces",
        json={"storage_kind": "managed_local", "title": "Managed Proj"},
        headers=auth,
    )
    assert r_managed.status_code == 200, r_managed.text
    ws_m = r_managed.json()["workspace"]
    assert ws_m["storage_kind"] == "managed_local"
    assert Path(ws_m["location"]).is_dir()
    assert ws_m["capabilities"]["can_browse_files"] is True
    assert ws_m["capabilities"]["can_git"] is True

    # File write / read / tree work on managed_local.
    r_put = await client.put(
        f"/api/workspaces/{ws_m['workspace_id']}/file",
        params={"path": "/README.md"},
        json={"content": "# managed"},
        headers=auth,
    )
    assert r_put.status_code == 200
    r_get = await client.get(
        f"/api/workspaces/{ws_m['workspace_id']}/file",
        params={"path": "/README.md"},
        headers=auth,
    )
    assert r_get.status_code == 200
    assert r_get.json()["content"] == "# managed"

    # 3. Cluster mode blocks host_dir and serves remote_storage via BackendWorkspace.
    remote_root = tmp_path / "remote-store"
    remote_root.mkdir()
    srv.services.storage_backend_repo.create(
        name="cluster-fs",
        kind="filesystem",
        config_json=json.dumps({"root_dir": str(remote_root)}),
    )
    monkeypatch.setenv("OCTOP_DEPLOYMENT_MODE", "cluster")

    host_proj = tmp_path / "forbidden-host"
    host_proj.mkdir()
    r_block = await client.post(
        "/api/workspaces",
        json={"storage_kind": "host_dir", "path": str(host_proj)},
        headers=auth,
    )
    assert r_block.status_code == 400
    assert r_block.json()["error"]["code"] == "WORKSPACE_OP_UNSUPPORTED"

    r_remote = await client.post(
        "/api/workspaces",
        json={
            "storage_kind": "remote_storage",
            "storage_backend_name": "cluster-fs",
            "title": "Cluster Docs",
        },
        headers=auth,
    )
    assert r_remote.status_code == 200, r_remote.text
    ws_r = r_remote.json()["workspace"]
    assert ws_r["capabilities"]["can_git"] is False
    assert ws_r["capabilities"]["can_terminal"] is False
    assert ws_r["capabilities"]["is_cluster_shared"] is True

    # Remote storage file write / read / tree go through BackendWorkspace.
    r_rput = await client.put(
        f"/api/workspaces/{ws_r['workspace_id']}/file",
        params={"path": "/doc.txt"},
        json={"content": "hello cluster"},
        headers=auth,
    )
    assert r_rput.status_code == 200, r_rput.text
    r_rget = await client.get(
        f"/api/workspaces/{ws_r['workspace_id']}/file",
        params={"path": "/doc.txt"},
        headers=auth,
    )
    assert r_rget.status_code == 200, r_rget.text
    assert r_rget.json()["content"] == "hello cluster"

    # Git and terminal reject gracefully on remote_storage.
    r_git = await client.get(f"/api/workspaces/{ws_r['workspace_id']}/git/status", headers=auth)
    assert r_git.status_code == 400
    assert r_git.json()["error"]["code"] == "WORKSPACE_OP_UNSUPPORTED"
    r_term = await client.get(
        f"/api/workspaces/{ws_r['workspace_id']}/terminal/context", headers=auth
    )
    assert r_term.status_code == 200
    assert r_term.json()["terminal_supported"] is False

    # Phase 3: persistence summary & shared cluster chat attachments.
    assert ws_r["persistence"]["workspace_shared"] is True
    assert ws_r["persistence"]["attachments_shared"] is True
    assert ws_r["persistence"]["turn_lease_enabled"] is True

    att_bytes = b"cluster-shared-attachment"
    r_att = await client.post(
        f"/api/workspaces/{ws_r['workspace_id']}/chat/upload",
        files={"file": ("shared.txt", att_bytes, "text/plain")},
        headers=auth,
    )
    assert r_att.status_code == 200, r_att.text
    att_rel = r_att.json()["workspace_path"]
    # Stored directly inside the shared remote backend root, not just node-local project-data.
    stored_shared = remote_root / f"projects/{ws_r['workspace_id']}" / att_rel
    assert stored_shared.is_file()
    assert stored_shared.read_bytes() == att_bytes

    r_att_get = await client.get(
        f"/api/workspaces/{ws_r['workspace_id']}/chat/media",
        params={"path": att_rel},
        headers=auth,
    )
    assert r_att_get.status_code == 200, r_att_get.text
    assert r_att_get.content == att_bytes


async def test_workspace_mention_index_lists_files_and_skips_ignored_dirs(
    env_with_agent: Any,
    tmp_path: Path,
) -> None:
    client, _srv, auth, _aid = env_with_agent
    proj = tmp_path / "mention-proj"
    (proj / "src").mkdir(parents=True)
    (proj / "README.md").write_text("# demo\n", encoding="utf-8")
    (proj / "src" / "main.py").write_text("print('hi')\n", encoding="utf-8")
    (proj / ".git").mkdir()
    (proj / ".git" / "config").write_text("ignored", encoding="utf-8")
    (proj / "node_modules" / "pkg").mkdir(parents=True)
    (proj / "node_modules" / "pkg" / "index.js").write_text("ignored", encoding="utf-8")

    r_ws = await client.post("/api/workspaces", json={"path": str(proj)}, headers=auth)
    assert r_ws.status_code == 200, r_ws.text
    ws_id = r_ws.json()["workspace"]["workspace_id"]

    r_idx = await client.get(f"/api/workspaces/{ws_id}/mention-index", headers=auth)
    assert r_idx.status_code == 200, r_idx.text
    body = r_idx.json()
    assert body["truncated"] is False
    assert "README.md" in body["paths"]
    assert "src/main.py" in body["paths"]
    assert all(
        not p.startswith(".git/") and not p.startswith("node_modules/") for p in body["paths"]
    )


async def test_archive_bot_and_project_threads_and_auto_unarchive(
    env_with_agent: Any,
    tmp_path: Path,
) -> None:
    client, srv, auth, aid = env_with_agent
    proj = tmp_path / "archive-proj"
    proj.mkdir()

    r_ws = await client.post("/api/workspaces", json={"path": str(proj)}, headers=auth)
    assert r_ws.status_code == 200, r_ws.text
    ws_id = r_ws.json()["workspace"]["workspace_id"]

    # Create a bot thread and a decoupled project thread.
    r_bot = await client.post(f"/api/agents/{aid}/threads", headers=auth)
    assert r_bot.status_code == 201, r_bot.text
    bot_tid = r_bot.json()["thread_id"]
    srv.services.thread_repo.set_title_if_null(bot_tid, "Bot archive test")
    srv.services.thread_repo.touch_last_active(bot_tid)
    srv.services.thread_repo.set_pinned(bot_tid, True)
    srv.services.session_repo.increment_unread(r_bot.json()["session_key"], delta=2)
    srv.services.thread_message_repo.append_if_ready(
        bot_tid,
        [
            ThreadMessageInput(
                message_id="mb1",
                role="user",
                message_json='{"role":"user","content":"hello"}',
                created_at=1,
            )
        ],
    )

    r_proj = await client.post(f"/api/workspaces/{ws_id}/threads", headers=auth)
    assert r_proj.status_code == 201, r_proj.text
    proj_tid = r_proj.json()["thread_id"]
    srv.services.thread_repo.set_title_if_null(proj_tid, "Project archive test")
    srv.services.thread_repo.touch_last_active(proj_tid)
    srv.services.thread_message_repo.append_if_ready(
        proj_tid,
        [
            ThreadMessageInput(
                message_id="mp1",
                role="user",
                message_json='{"role":"user","content":"world"}',
                created_at=2,
            )
        ],
    )

    # Archive bot thread while passing pinned=True -> archive wins and clears pin.
    r_arch_bot = await client.patch(
        f"/api/agents/{aid}/threads/{bot_tid}",
        json={"archived": True, "pinned": True},
        headers=auth,
    )
    assert r_arch_bot.status_code == 200, r_arch_bot.text
    arch_bot_body = r_arch_bot.json()
    assert arch_bot_body["archived"] is True
    assert isinstance(arch_bot_body["archived_at"], int)
    assert arch_bot_body["pinned"] is False
    # Virtual dashboard session unbound & unread cleared.
    assert srv.services.session_repo.get(r_bot.json()["session_key"]) is None

    # Pinning an already-archived thread without unarchiving is rejected.
    r_pin_archived = await client.patch(
        f"/api/agents/{aid}/threads/{bot_tid}",
        json={"pinned": True},
        headers=auth,
    )
    assert r_pin_archived.status_code == 400
    assert r_pin_archived.json()["error"]["code"] == "WORKSPACE_OP_UNSUPPORTED"

    # Active turn blocks archiving.
    hub = srv.app_runtime.gateway.ws_hub
    orig_is_active = hub.is_turn_active
    hub.is_turn_active = lambda tid: tid == proj_tid  # type: ignore[method-assign]
    try:
        r_busy = await client.patch(
            f"/api/workspaces/{ws_id}/threads/{proj_tid}",
            json={"archived": True},
            headers=auth,
        )
        assert r_busy.status_code == 409, r_busy.text
        assert r_busy.json()["error"]["code"] == "THREAD_TURN_ACTIVE"
    finally:
        hub.is_turn_active = orig_is_active  # type: ignore[method-assign]

    # Archive project thread via symmetric /workspaces route.
    r_arch_proj = await client.patch(
        f"/api/workspaces/{ws_id}/threads/{proj_tid}",
        json={"archived": True},
        headers=auth,
    )
    assert r_arch_proj.status_code == 200, r_arch_proj.text
    assert r_arch_proj.json()["archived"] is True

    # /workspaces/tree hides archived threads by default and exposes accurate counts.
    r_tree = await client.get("/api/workspaces/tree", headers=auth)
    assert r_tree.status_code == 200, r_tree.text
    tree = r_tree.json()
    assert tree["archived_total"] == 2
    assert tree["agent_archived_counts"][aid] == 1
    ws_entry = next(w for w in tree["workspaces"] if w["workspace_id"] == ws_id)
    assert ws_entry["archived_thread_count"] == 1
    assert ws_entry["threads"] == []
    assert all(th["thread_id"] != bot_tid for th in tree["agent_threads"].get(aid, []))

    # ?archived=archived shows them in /tree.
    r_tree_arch = await client.get("/api/workspaces/tree?archived=archived", headers=auth)
    assert r_tree_arch.status_code == 200
    tree_arch = r_tree_arch.json()
    ws_entry_arch = next(w for w in tree_arch["workspaces"] if w["workspace_id"] == ws_id)
    assert [th["thread_id"] for th in ws_entry_arch["threads"]] == [proj_tid]
    assert [th["thread_id"] for th in tree_arch["agent_threads"][aid]] == [bot_tid]

    # /threads/archived supports scope and keyword filtering.
    r_list_all = await client.get("/api/threads/archived", headers=auth)
    assert r_list_all.status_code == 200, r_list_all.text
    assert r_list_all.json()["total"] == 2

    r_list_ws = await client.get(
        f"/api/threads/archived?scope=workspace&workspace_id={ws_id}", headers=auth
    )
    assert r_list_ws.status_code == 200
    assert [it["thread_id"] for it in r_list_ws.json()["items"]] == [proj_tid]

    r_list_bot = await client.get(
        f"/api/threads/archived?scope=bot&agent_id={aid}&q=archive", headers=auth
    )
    assert r_list_bot.status_code == 200
    assert [it["thread_id"] for it in r_list_bot.json()["items"]] == [bot_tid]

    # Viewing history returns archived metadata and does NOT unarchive.
    r_hist = await client.get(f"/api/workspaces/{ws_id}/threads/{proj_tid}/history", headers=auth)
    assert r_hist.status_code == 200, r_hist.text
    assert r_hist.json()["archived"] is True
    assert isinstance(r_hist.json()["archived_at"], int)
    assert srv.services.thread_repo.get(proj_tid).archived is True

    # Sending without thread_id creates a new thread instead of reviving the archived bot thread.
    user_obj = srv.services.user_repo.get(1)
    prepared_new = await prepare_dashboard_turn(
        srv,
        agent_id=aid,
        user=user_obj,
        turn=ChatTurnBody(text="fresh chat"),
    )
    assert prepared_new.thread_id != bot_tid
    assert srv.services.thread_repo.get(bot_tid).archived is True

    # Sending explicitly to the archived project thread auto-unarchives it.
    prepared_revive = await prepare_dashboard_turn(
        srv,
        agent_id=ws_id,
        user=user_obj,
        turn=ChatTurnBody(thread_id=proj_tid, text="continue"),
    )
    assert prepared_revive.thread_id == proj_tid
    assert srv.services.thread_repo.get(proj_tid).archived is False

    # Explicit unarchive on bot thread restores it.
    r_unarch = await client.patch(
        f"/api/agents/{aid}/threads/{bot_tid}",
        json={"archived": False},
        headers=auth,
    )
    assert r_unarch.status_code == 200, r_unarch.text
    assert r_unarch.json()["archived"] is False
    assert r_unarch.json()["archived_at"] is None


async def test_ungrouped_neutral_runtime_decoupled_and_user_isolated(
    env_with_agent: Any,
) -> None:
    """``ws_ungrouped_<uid>`` supports decoupled ungrouped chats isolated per user."""
    from octop.infra.agents.project_runtime import ungrouped_runtime_id
    from octop.infra.errors import ErrorCode, OctopError

    client, srv, auth, _aid = env_with_agent
    runtime_id = ungrouped_runtime_id(1)

    # Create a second user to verify owner isolation.
    r_bob = await client.post(
        "/api/users",
        headers=auth,
        json={"username": "bob_ungrouped", "password": "TestPass12", "role": "user"},
    )
    assert r_bob.status_code in (200, 201), r_bob.text
    bob_tok = (
        await client.post(
            "/api/auth/login",
            json={"username": "bob_ungrouped", "password": "TestPass12"},
        )
    ).json()["access_token"]
    bob_auth = {"Authorization": f"Bearer {bob_tok}"}

    # 1. Create a thread on ws_ungrouped_<uid> -> workspace_id=None, cwd=None.
    r_t = await client.post(f"/api/agents/{runtime_id}/threads", headers=auth)
    assert r_t.status_code == 201, r_t.text
    body = r_t.json()
    tid = body["thread_id"]
    assert body["workspace_id"] is None
    assert body["cwd"] is None

    # Record a message so /tree includes the thread.
    srv.services.thread_repo.set_title_if_null(tid, "Ungrouped note")
    srv.services.thread_repo.touch_last_active(tid)
    srv.services.thread_message_repo.append_if_ready(
        tid,
        [
            ThreadMessageInput(
                message_id="m-ungrouped-1",
                role="user",
                message_json='{"role":"user","content":"hi"}',
                created_at=10,
            )
        ],
    )

    # 2. /tree places it under ungrouped_threads (never agent_threads).
    r_tree = await client.get("/api/workspaces/tree", headers=auth)
    assert r_tree.status_code == 200, r_tree.text
    tree = r_tree.json()
    assert any(th["thread_id"] == tid for th in tree["ungrouped_threads"])
    assert all(th["thread_id"] != tid for items in tree["agent_threads"].values() for th in items)

    # 3. prepare_dashboard_turn allows expert_id=None and rejects non-empty expert_id.
    user_obj = srv.services.user_repo.get(1)
    prepared = await prepare_dashboard_turn(
        srv,
        agent_id=runtime_id,
        user=user_obj,
        turn=ChatTurnBody(thread_id=tid, text="hello neutral"),
    )
    assert prepared.thread_id == tid
    assert prepared.workspace_id is None
    assert prepared.workspace_cwd is None
    assert prepared.expert_id is None

    with pytest.raises(OctopError) as exc_info:
        await prepare_dashboard_turn(
            srv,
            agent_id=runtime_id,
            user=user_obj,
            turn=ChatTurnBody(thread_id=tid, text="hello", expert_id="general-assistant"),
        )
    assert exc_info.value.code == ErrorCode.WORKSPACE_OP_UNSUPPORTED

    # 4. Upload and media succeed for owner and reject another user (403).
    payload = b"ungrouped neutral attachment"
    r_up = await client.post(
        f"/api/workspaces/{runtime_id}/chat/upload",
        files={"file": ("u.txt", payload, "text/plain")},
        headers=auth,
    )
    assert r_up.status_code == 200, r_up.text
    rel_path = r_up.json()["workspace_path"]
    assert rel_path.startswith("inbound/")

    r_media = await client.get(
        f"/api/workspaces/{runtime_id}/chat/media",
        params={"path": rel_path},
        headers=auth,
    )
    assert r_media.status_code == 200, r_media.text
    assert r_media.content == payload

    r_up_forbidden = await client.post(
        f"/api/workspaces/{runtime_id}/chat/upload",
        files={"file": ("bad.txt", b"x", "text/plain")},
        headers=bob_auth,
    )
    assert r_up_forbidden.status_code == 403

    r_media_forbidden = await client.get(
        f"/api/workspaces/{runtime_id}/chat/media",
        params={"path": rel_path},
        headers=bob_auth,
    )
    assert r_media_forbidden.status_code == 403

    # 5. workspace_for_agent and resolve_workspace_dir point under project-data/<runtime_id>.
    registry = srv.app_runtime.agent_registry
    expected_dir = srv.services.paths.project_data_dir(runtime_id).resolve()
    resolved_dir = registry.resolve_workspace_dir(runtime_id, persist_if_missing=False).resolve()
    assert resolved_dir == expected_dir
    assert "agents" not in resolved_dir.relative_to(srv.services.paths.root.resolve()).parts
    ws = registry.workspace_for_agent(runtime_id)
    assert ws is not None
    assert Path(ws.workspace_dir).resolve() == expected_dir


async def test_create_workspace_rejects_cross_drive_dir_at_creation_time(
    env_with_agent: Any,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Windows cross-drive host_dir projects fail at POST /workspaces, not on first message."""
    client, srv, auth, _aid = env_with_agent
    proj = tmp_path / "cross-drive-proj"
    proj.mkdir()

    monkeypatch.setattr(
        "octop.api.common.project_workspace.host_covering_root",
        lambda _paths: (_ for _ in ()).throw(ValueError("paths span drives (C:, D:)")),
    )

    resp = await client.post("/api/workspaces", json={"path": str(proj)}, headers=auth)
    assert resp.status_code == 400, resp.text
    body = resp.json()
    assert body["error"]["code"] == "WORKSPACE_DRIVE_UNSUPPORTED"
    assert srv.services.workspace_repo.list_for_user(1) == []
