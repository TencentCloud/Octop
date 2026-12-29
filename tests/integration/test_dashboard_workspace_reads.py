"""Cold dashboard reads must preserve permissions and leave the event loop free."""

from __future__ import annotations

import asyncio
import threading
from unittest.mock import Mock

import pytest

from octop.infra.agents.file_checkpoints import save_checkpoints
from octop.infra.agents.workspace import reads
from octop.infra.errors import ErrorCode, OctopError
from tests.support.auth import create_user


async def test_skip_bootstrap_preserves_scope_and_shared_redaction(env, monkeypatch):
    c, srv, admin = env
    viewer = await create_user(c, admin, username="roster_reader")
    uid = (await c.get("/api/auth/me", headers=admin)).json()["id"]
    repo = srv.services.agent_repo
    for aid in ("shared", "hidden"):
        repo.create(agent_id=aid, user_id=uid, name=aid, system_prompt="owner only")
        repo.set_state(aid, "running")
    repo.set_shared("shared", True)
    probe = Mock(return_value=True)
    monkeypatch.setattr(srv.app_runtime.agent_registry, "is_bootstrapped", probe)
    for auth, scope in ((viewer, "mine"), (admin, "all")):
        url = f"/api/agents?scope={scope}"
        full = await c.get(url, headers=auth)
        assert full.status_code == 200
        expected = full.json()
        assert probe.called
        for row in expected:
            assert row.pop("bootstrap_pending") is False
        probe.reset_mock()
        light = await c.get(url + "&include_bootstrap=false", headers=auth)
        assert light.status_code == 200
        assert light.json() == expected
        probe.assert_not_called()
        by_id = {row["agent_id"]: row for row in expected}
        if scope == "mine":
            assert "hidden" not in by_id
            assert by_id["shared"]["system_prompt"] == ""
        else:
            assert by_id["hidden"]["system_prompt"] == "owner only"
    forbidden = await c.get("/api/agents?scope=all&include_bootstrap=false", headers=viewer)
    assert forbidden.status_code == 403


async def test_slow_cold_agent_cannot_block_liveness(env_with_main_agent, monkeypatch):
    c, srv, auth, aid = env_with_main_agent
    loop = asyncio.get_running_loop()
    entered = asyncio.Event()
    release = threading.Event()

    def slow_marker(_agent_id):
        loop.call_soon_threadsafe(entered.set)
        assert release.wait(5), "event loop stalled waiting for a workspace probe"
        return True

    monkeypatch.setattr(srv.app_runtime.agent_registry, "is_bootstrapped", slow_marker)
    for path in ("/api/agents", f"/api/agents/{aid}"):
        entered.clear()
        release.clear()
        request = asyncio.create_task(c.get(path, headers=auth))
        try:
            await asyncio.wait_for(entered.wait(), timeout=5)
            assert (await c.get("/api/health")).status_code == 200
            assert not request.done()
        finally:
            release.set()
            response = await request
        assert response.status_code == 200


async def test_team_endpoints_read_one_ordered_manifest_off_loop(env_with_main_agent, monkeypatch):
    c, srv, auth, aid = env_with_main_agent
    registry = srv.app_runtime.agent_registry
    owner = registry.get_row(aid).user_id
    repo = srv.services.agent_repo
    repo.create(agent_id="other", name="Other", user_id=owner)
    repo.create(agent_id="team", name="Team", kind="team", user_id=owner)
    loop_thread = threading.get_ident()
    reads_on = []

    def read_manifest(team_id):
        assert team_id == "team"
        reads_on.append(threading.get_ident())
        return {"members": ["other", "deleted", aid, "team", aid]}

    monkeypatch.setattr(registry.teams, "_read_manifest", read_manifest)
    for path in ("/agents?include_bootstrap=false", "/agents/team", "/teams", "/teams/team"):
        reads_on.clear()
        response = await c.get("/api" + path, headers=auth)
        assert response.status_code == 200, response.text
        data = response.json()
        row = next(r for r in data if r["agent_id"] == "team") if isinstance(data, list) else data
        assert row["member_ids"] == ["other", aid]
        assert [m["agent_id"] for m in row["members"]] == row["member_ids"]
        assert len(reads_on) == 1 and reads_on[0] != loop_thread


async def test_checkpoint_reads_skip_workspace_but_enforce_owner(env_with_main_agent, monkeypatch):
    c, srv, auth, aid = env_with_main_agent
    viewer = await create_user(c, auth, username="checkpoint_viewer")
    registry = srv.app_runtime.agent_registry
    srv.services.agent_repo.set_shared(aid, True)
    workspace = registry.resolve_workspace_dir(aid)
    save_checkpoints(workspace, "th", "msg", [{"path": "x.txt", "before": "a", "after": "b"}])
    remote = Mock(side_effect=AssertionError("checkpoint metadata should only need host files"))
    monkeypatch.setattr(registry, "workspace_for_agent", remote)
    prefix = f"/api/agents/{aid}/threads/th"
    for suffix in (
        "/files/latest-message",
        "/messages/msg/files/summary",
        "/messages/msg/files/diff?path=x.txt",
    ):
        assert (await c.get(prefix + suffix, headers=viewer)).status_code == 403
        result = await c.get(prefix + suffix, headers=auth)
        assert result.status_code == 200, result.text
    remote.assert_not_called()


async def test_slow_roster_is_shared_and_does_not_hold_lists_open(env_with_main_agent, monkeypatch):
    c, srv, auth, aid = env_with_main_agent
    registry = srv.app_runtime.agent_registry
    owner = registry.get_row(aid).user_id
    srv.services.agent_repo.create(agent_id="team", name="Team", kind="team", user_id=owner)
    entered, release = threading.Event(), threading.Event()

    def slow_read(_team_id):
        entered.set()
        assert release.wait(10)
        return {"members": [aid]}

    read = Mock(side_effect=slow_read)
    monkeypatch.setattr(registry.teams, "_read_manifest", read)

    async def listing():
        result = await c.get("/api/agents?include_bootstrap=false", headers=auth)
        assert result.status_code == 200
        return next(row for row in result.json() if row["agent_id"] == "team")

    try:
        pending = asyncio.gather(*(listing() for _ in range(5)))
        assert await asyncio.to_thread(entered.wait, 5)
        rows = await asyncio.wait_for(pending, timeout=5)
        assert all(row["roster_state"] == "unknown" for row in rows)
        assert (await c.get("/api/health")).status_code == 200
    finally:
        release.set()
    row = await listing()
    assert row["roster_state"] == "ready" and row["member_ids"] == [aid]
    read.assert_called_once_with("team")


async def test_cancelled_waiter_does_not_free_a_busy_workspace_worker(monkeypatch):
    slots = threading.BoundedSemaphore(1)
    monkeypatch.setattr(reads, "_SLOTS", slots)
    entered, release = threading.Event(), threading.Event()

    def block():
        entered.set()
        assert release.wait(5)

    task = asyncio.create_task(reads.run_workspace_read(block))
    try:
        assert await asyncio.to_thread(entered.wait, 5)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        with pytest.raises(OctopError) as exc:
            await reads.run_workspace_read(lambda: 1)
        assert exc.value.code == ErrorCode.WORKSPACE_BUSY
        assert exc.value.status == 503
    finally:
        release.set()
    assert await asyncio.to_thread(slots.acquire, timeout=5)
    slots.release()
    assert await reads.run_workspace_read(lambda: 42) == 42
