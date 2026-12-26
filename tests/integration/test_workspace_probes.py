"""Slow remote workspaces must not stall unrelated dashboard requests."""

from __future__ import annotations

import asyncio
import threading
from dataclasses import replace
from typing import Any

import pytest

from octop.api.routers.chat import history
from tests.support.auth import create_user


async def test_health_during_slow_agent_list_history_and_file_summary(
    env_with_agent: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, server, auth, agent_id = env_with_agent
    registry = server.app_runtime.agent_registry
    threads = f"/api/agents/{agent_id}/threads"
    created = await client.post(threads, headers=auth)
    created.raise_for_status()
    thread = f"{threads}/{created.json()['thread_id']}"
    base = registry.get_row(agent_id)
    rows = [replace(base, agent_id=f"cold-{i}", last_state="stopped") for i in range(300)]
    rows.append(replace(base, agent_id="team", kind="team"))
    monkeypatch.setattr(registry, "list_agents", lambda _user_id: rows)
    loop = asyncio.get_running_loop()
    loop_thread = threading.get_ident()
    release = threading.Event()
    marker_started = asyncio.Event()
    workspace_started = asyncio.Event()
    history_started = asyncio.Event()
    manifests = []

    def wait_for_docker(started: asyncio.Event) -> None:
        assert threading.get_ident() != loop_thread
        if not release.is_set():
            loop.call_soon_threadsafe(started.set)
            assert release.wait(timeout=10), "health request was blocked"

    def marker(aid: str) -> bool:
        wait_for_docker(marker_started)
        return aid != "cold-0"

    def workspace(aid: str) -> object:
        assert aid == agent_id
        wait_for_docker(workspace_started)
        return object()

    def manifest(aid: str) -> dict[str, Any]:
        assert threading.get_ident() != loop_thread
        manifests.append(aid)
        return {"members": [agent_id]}

    resolve = history._agent_facing_workspace_dir

    def history_workspace(server, aid):
        wait_for_docker(history_started)
        return resolve(server, aid)

    monkeypatch.setattr(history, "_agent_facing_workspace_dir", history_workspace)
    monkeypatch.setattr(registry, "is_bootstrapped", marker)
    monkeypatch.setattr(registry, "workspace_for_agent", workspace)
    monkeypatch.setattr(registry.teams, "_read_manifest", manifest)
    paths = ("/api/agents", f"{thread}/messages/reply/files/summary", f"{thread}/history")
    requests = [asyncio.create_task(client.get(url, headers=auth)) for url in paths]
    try:
        async with asyncio.timeout(5):
            await asyncio.gather(
                marker_started.wait(), workspace_started.wait(), history_started.wait()
            )
            health = await client.get("/api/health")
            assert health.status_code == 200 and health.json()["ok"]
            status = await client.get(f"/api/agents/{agent_id}/status", headers=auth)
            assert status.status_code == 200, status.text
            assert all(not request.done() for request in requests)
    finally:
        release.set()
        listed, files, messages = await asyncio.gather(*requests)
    assert (
        messages.status_code == 200 and messages.json()["thread_id"] == created.json()["thread_id"]
    )
    assert files.status_code == 200 and files.json()["files"] == []
    assert listed.status_code == 200
    agents = {row["agent_id"]: row for row in listed.json()}
    assert len(agents) == len(rows)
    assert agents["cold-0"]["bootstrap_pending"]
    assert not agents["cold-1"]["bootstrap_pending"]
    assert agents["team"]["member_ids"] == [agent_id]
    assert manifests == ["team"]


async def test_workspace_probes_run_only_after_access_checks(
    env_with_agent: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, server, auth, agent_id = env_with_agent
    outsider = await create_user(client, auth, username="outsider", permissions=[])
    registry = server.app_runtime.agent_registry

    def unexpected(*_args: Any) -> None:
        pytest.fail("unauthorized request probed a workspace")

    monkeypatch.setattr(registry, "is_bootstrapped", unexpected)
    monkeypatch.setattr(registry, "workspace_for_agent", unexpected)
    monkeypatch.setattr(registry, "list_rows", unexpected)
    for path in (
        "/api/agents?scope=all",
        f"/api/agents/{agent_id}",
        f"/api/agents/{agent_id}/threads/th/messages/reply/files/summary",
    ):
        denied = await client.get(path, headers=outsider)
        assert denied.status_code == 403, (path, denied.text)
