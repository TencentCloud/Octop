"""Team boards use real ownership, rosters, quotas and usage accounting."""

from __future__ import annotations

import asyncio
import json

import pytest
from langchain_core.messages import AIMessage, HumanMessage

from octop.infra.errors import ErrorCode, OctopError
from tests.support.auth import create_agent, create_user


@pytest.fixture
async def swarm(env_with_provider, monkeypatch):
    c, server, auth = env_with_provider
    members = [await create_agent(c, auth, name=name) for name in ("research", "audit")]
    created = await c.post(
        "/api/teams",
        headers=auth,
        json={"name": "panel", "member_ids": members, "visibility": "all"},
    )
    assert created.status_code in (200, 201), created.text
    team_id = created.json()["agent_id"]
    manager = server.app_runtime.agent_registry
    cleared = set()

    async def clear(_agent, thread, *, reclaim):
        assert not reclaim
        cleared.add(thread)

    monkeypatch.setattr(manager, "delete_thread_checkpoint", clear)
    yield c, auth, manager, team_id, members, f"/api/teams/{team_id}/swarm", cleared


def reply(prompt, text):
    return {
        "messages": [
            HumanMessage(content=prompt),
            AIMessage(
                content=text,
                usage_metadata={"input_tokens": 1000, "output_tokens": 50, "total_tokens": 1050},
            ),
        ]
    }


async def test_swarm_parallel_claims_dependency_handoff_and_review(swarm, monkeypatch):
    c, auth, manager, team, members, path, cleared = swarm
    both_working = asyncio.Event()
    seen = set()
    threads = set()

    async def call(agent, req):
        assert agent in members and req["allowed_tools"] == [] and req["skills"] == []
        assert req["thread_id"] not in threads
        threads.add(req["thread_id"])
        prompt = req["messages"]
        data = json.loads(prompt.split("\n", 1)[1])["data"]
        if "Plan 2" in prompt:
            return reply(
                prompt, '{"steps":[{"title":"a"},{"title":"b"},{"title":"c","depends_on":[1,2]}]}'
            )
        if "Choose the tasks" in prompt:
            return reply(prompt, "[1,2,3]" if agent == members[0] else "[2,1,3]")
        if "Independently audit" in prompt:
            assert data[2].endswith("combined")
            assert data[0] == "#1 · research → audit · a\na done"
            return reply(prompt, "checked")
        if data["assignment"] in ("a", "b") and not data["handoff"]:
            seen.add(agent)
            if len(seen) == 2:
                both_working.set()
            await asyncio.wait_for(both_working.wait(), 3)
            return reply(prompt, "HANDOFF 2\nverify" if agent == members[0] else "b done")
        if data["handoff"]:
            assert agent == members[1] and data["handoff"] == "verify"
            return reply(prompt, "a done")
        assert [item.splitlines()[-1] for item in data["completed"]] == ["a done", "b done"]
        return reply(prompt, "combined")

    monkeypatch.setattr(manager, "call", call)
    started = await c.post(path, headers=auth, json={"goal": "test"})
    assert started.status_code == 202, started.text
    run = next(iter(manager.swarms.runs.values()))
    await asyncio.wait_for(run.job, 8)
    result = (await c.get(path, headers=auth)).json()
    assert result["phase"] == "completed" and result["result"] == "checked"
    first = result["tasks"][0]
    assert first["previous"] == 1 and first["worker"] == 2
    assert result["calls"] == 8 and result["tokens"] == 8400
    assert result["reviewer"] != result["tasks"][-1]["worker"]
    assert cleared == threads
    assert not manager.teams.jobs.busy_member_ids(team)
    assert manager._repos.usage_repo.total_tokens_for_user(run.user_id) >= 8400


async def test_swarm_owner_only_and_cancel(swarm, monkeypatch):
    c, auth, manager, team, members, path, _ = swarm
    other = await create_user(c, auth, username="other_user")
    began = asyncio.Event()

    async def hang(*_):
        began.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(manager, "call", hang)
    assert (await c.get(path, headers=auth)).json() is None
    assert (await c.get(path, headers=other)).status_code == 403
    assert (await c.post(path, headers=other, json={"goal": "no"})).status_code == 403
    started = await c.post(path, headers=auth, json={"goal": "private"})
    run_id = started.json()["run_id"]
    await asyncio.wait_for(began.wait(), 4)
    assert manager.teams.jobs.busy_member_ids(team) == set(members)
    for agent_id in [team, *members]:
        with pytest.raises(OctopError) as blocked:
            await asyncio.to_thread(manager.assert_agents_deletable, [agent_id])
        assert blocked.value.code == ErrorCode.TEAM_MEMBER_BUSY
    assert (await c.post(path, headers=auth, json={"goal": "duplicate"})).status_code == 409
    assert (await c.post(f"{path}/old/stop", headers=auth)).status_code == 404
    stop = f"{path}/{run_id}/stop"
    assert (await c.post(stop, headers=other)).status_code == 403
    assert (await c.post(stop, headers=auth)).json()["phase"] == "cancelled"
    await asyncio.to_thread(manager.assert_agents_deletable, [team, *members])
    assert not manager.teams.jobs.busy_member_ids(team)


async def test_swarm_reset_cancels_parallel_turns_and_drops_private_board(swarm, monkeypatch):
    c, auth, manager, team, members, path, cleared = swarm
    threads = set()
    bidding = asyncio.Event()

    async def bid(_agent, req):
        threads.add(req["thread_id"])
        if len(threads) == len(members):
            bidding.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(manager, "call", bid)
    response = await c.post(
        path, headers=auth, json={"goal": "check", "workflow": {"steps": [{"title": "verify"}]}}
    )
    assert response.status_code == 202
    await asyncio.wait_for(bidding.wait(), 5)
    jobs = manager.swarms.reset()
    assert len(jobs) == 1
    await asyncio.gather(*jobs, return_exceptions=True)
    assert jobs[0].cancelled()
    assert cleared == threads
    assert not manager.teams.jobs.busy_member_ids(team)
    assert (await c.get(path, headers=auth)).json() is None


@pytest.mark.parametrize(
    ("options", "reason"), [({"call_limit": 1}, "calls"), ({"token_limit": 1000}, "tokens")]
)
async def test_swarm_turn_limit(swarm, monkeypatch, options, reason):
    c, auth, manager, _, _, path, _ = swarm

    async def bid(_agent, req):
        return reply(req["messages"], "[1]")

    monkeypatch.setattr(manager, "call", bid)
    started = await c.post(
        path,
        headers=auth,
        json={
            "goal": "bounded",
            "workflow": {"steps": [{"title": "step"}]},
            "concurrency": 1,
            **options,
        },
    )
    assert started.status_code == 202
    await next(iter(manager.swarms.runs.values())).job
    result = (await c.get(path, headers=auth)).json()
    assert result["phase"] == "limited" and result["reason"] == reason
    assert result["calls"] == 1 and result["tasks"][0]["state"] == "cancelled"


@pytest.mark.parametrize(
    ("error", "reason"),
    [
        (TimeoutError("timed out"), "network"),
        (RuntimeError("insufficient balance"), "balance"),
        (OctopError(ErrorCode.TOKEN_QUOTA_EXCEEDED, "exhausted"), "quota"),
        (OctopError(ErrorCode.AGENT_NOT_RUNNING, "stopped"), "member"),
        (OctopError(ErrorCode.FORBIDDEN, "member removed"), "access"),
        (RuntimeError("invalid_api_key"), "auth"),
        (RuntimeError("unknown model"), "model"),
        (RuntimeError("context_length_exceeded"), "context"),
    ],
)
async def test_swarm_classifies_failure_without_exposing_detail(swarm, monkeypatch, error, reason):
    c, auth, manager, team, _, path, cleared = swarm

    async def fail(*_):
        raise error

    monkeypatch.setattr(manager, "call", fail)
    assert (await c.post(path, headers=auth, json={"goal": "test"})).status_code == 202
    await next(iter(manager.swarms.runs.values())).job
    response = await c.get(path, headers=auth)
    assert response.json()["phase"] == "failed" and response.json()["reason"] == reason
    assert str(error) not in response.text
    assert len(cleared) == 1 and not manager.teams.jobs.busy_member_ids(team)


async def test_swarm_marks_truncated_answers_and_handoffs(swarm, monkeypatch):
    c, auth, manager, _, members, path, _ = swarm

    async def work(agent, req):
        prompt = req["messages"]
        if "Choose the tasks" in prompt:
            return reply(prompt, "[1]")
        if agent == members[0]:
            return reply(prompt, "HANDOFF 2\n" + "a" * 2100)
        assert json.loads(prompt.split("\n", 1)[1])["data"]["handoff"] == "a" * 1999 + "…"
        return reply(prompt, "b" * 12345)

    monkeypatch.setattr(manager, "call", work)
    await c.post(
        path,
        headers=auth,
        json={"goal": "test", "review": False, "workflow": {"steps": [{"title": "check"}]}},
    )
    await next(iter(manager.swarms.runs.values())).job
    result = (await c.get(path, headers=auth)).json()
    assert result["phase"] == "completed" and result["truncated"]
    assert result["tasks"][0]["answer"] == "b" * 11999 + "…"


async def test_swarm_rejects_invalid_plans(swarm, monkeypatch):
    c, auth, manager, _, _, path, _ = swarm
    for invalid in [
        {"goal": "  "},
        {"goal": "x", "concurrency": 5},
        {"goal": "x", "workflow": {"steps": [{"title": "cycle", "depends_on": [1]}]}},
    ]:
        assert (await c.post(path, headers=auth, json=invalid)).status_code == 422

    async def invalid_plan(_agent, req):
        return reply(req["messages"], '{"steps":[{"title":"a","depends_on":[2]},{"title":"b"}]}')

    monkeypatch.setattr(manager, "call", invalid_plan)
    assert (await c.post(path, headers=auth, json={"goal": "bad plan"})).status_code == 202
    await next(iter(manager.swarms.runs.values())).job
    result = (await c.get(path, headers=auth)).json()
    assert result["reason"] == "plan" and result["calls"] == 2 and not result["tasks"]


async def test_workflow_reassign_waiting_step_and_block_stale_updates(swarm, monkeypatch):
    c, auth, manager, _, members, path, cleared = swarm
    started, release = asyncio.Event(), asyncio.Event()

    async def work(agent, req):
        prompt = req["messages"]
        if "Choose the tasks" in prompt:
            return reply(prompt, "[1,2]")
        data = json.loads(prompt.split("\n", 1)[1])["data"]
        if data["assignment"] == "first":
            started.set()
            await release.wait()
        else:
            assert agent == members[0] and data["completed"][0].endswith("ok")
        return reply(prompt, "ok")

    monkeypatch.setattr(manager, "call", work)
    response = await c.post(
        path,
        headers=auth,
        json={
            "goal": "workflow",
            "workflow": {"steps": [{"title": "first"}, {"title": "second", "depends_on": [1]}]},
            "review": False,
        },
    )
    await asyncio.wait_for(started.wait(), 5)
    endpoint = f"{path}/{response.json()['run_id']}"
    try:
        assert (
            await c.patch(endpoint, headers=auth, json={"step": 1, "worker": 2})
        ).status_code == 409
        assert (
            await c.patch(endpoint, headers=auth, json={"step": 2, "worker": 3})
        ).status_code == 400
        patch = await c.patch(endpoint, headers=auth, json={"step": 2, "worker": 1})
        assert patch.json()["tasks"][1]["worker"] == 1
    finally:
        release.set()
    await next(iter(manager.swarms.runs.values())).job
    result = (await c.get(path, headers=auth)).json()
    assert result["phase"] == "completed" and result["reviewer"] is None
    assert result["tasks"][1]["worker"] == 1
    assert len(cleared) == 4
    assert (
        await c.patch(endpoint, headers=auth, json={"step": 2, "worker": None})
    ).status_code == 409


async def test_swarm_rejects_a_repeated_handoff(swarm, monkeypatch):
    c, auth, manager, _, members, path, _ = swarm

    async def work(agent, req):
        prompt = req["messages"]
        if "Choose the tasks" in prompt:
            return reply(prompt, "[1]")
        return reply(prompt, "HANDOFF 2\nplease" if agent == members[0] else "HANDOFF 1\nagain")

    monkeypatch.setattr(manager, "call", work)
    await c.post(
        path, headers=auth, json={"goal": "test", "workflow": {"steps": [{"title": "verify"}]}}
    )
    await next(iter(manager.swarms.runs.values())).job
    result = (await c.get(path, headers=auth)).json()
    assert result["phase"] == "failed" and result["reason"] == "handoff"
    assert result["tasks"][0]["state"] == "failed" and result["calls"] == 4


async def test_swarm_chat_writes_to_origin_and_survives_rerun(swarm, monkeypatch):
    c, auth, manager, team, _, path, _ = swarm
    threads = f"/api/agents/{team}/threads"
    tid = (await c.post(threads, headers=auth)).json()["thread_id"]
    other = (await c.post(threads, headers=auth)).json()["thread_id"]
    params = {"thread_id": tid}
    blocked = asyncio.Event()

    async def work(_agent, req):
        await blocked.wait()
        prompt = req["messages"]
        if "Choose the tasks" in prompt:
            return reply(prompt, "[1]")
        if "Independently audit" in prompt:
            return reply(prompt, "Checked total 136")
        return reply(prompt, "Private scratch work")

    monkeypatch.setattr(manager, "call", work)
    body = {"goal": "Check sales", "workflow": {"steps": [{"title": "Count"}]}}
    started = await c.post(path, headers=auth, params=params, json=body)
    assert started.status_code == 202, started.text
    first = started.json()["run_id"]

    async def history(thread):
        return (await c.get(f"{threads}/{thread}/history", headers=auth)).json()["messages"]

    assert [m["id"] for m in await history(tid)] == [f"swarm:{first}:human"]
    blocked.set()
    await next(iter(manager.swarms.runs.values())).job
    result = await history(tid)
    assert [m["role"] for m in result] == ["user", "assistant"]
    assert "Checked total 136" in json.dumps(result) and "Private scratch" not in json.dumps(result)
    assert result[1]["swarm"] == {"phase": "completed", "done": 1, "total": 1}
    assert not await history(other)
    host_messages = await manager.get_agent(team).aget_history(tid)
    assert [m.content for m in host_messages] == ["Check sales", "Checked total 136"]
    rerun = await c.post(path, headers=auth, params=params, json={**body, "review": False})
    assert rerun.status_code == 202
    await next(iter(manager.swarms.runs.values())).job
    second = rerun.json()["run_id"]
    manager.swarms.reset()
    assert [m["id"] for m in await history(tid)] == [
        f"swarm:{run}:{role}" for run in (first, second) for role in ("human", "assistant")
    ]
    detail = f"{path}/{first}"
    assert (await c.get(detail, headers=auth, params=params)).json()[
        "result"
    ] == "Checked total 136"
    assert (await c.get(detail, headers=auth, params={"thread_id": other})).status_code == 404
    assert (
        "Private scratch"
        in (await c.get(f"{path}/{second}", headers=auth, params=params)).json()["result"]
    )
    peer = await create_user(c, auth, username="team_peer")
    assert (await c.get(detail, headers=peer, params=params)).status_code == 403
    foreign = (await c.post(threads, headers=peer)).json()["thread_id"]
    assert (
        await c.post(path, headers=auth, params={"thread_id": foreign}, json=body)
    ).status_code == 404


async def test_swarm_chat_stop_failure_and_interrupted_snapshot(swarm, monkeypatch):
    c, auth, manager, team, _, path, _ = swarm
    threads = f"/api/agents/{team}/threads"
    tid = (await c.post(threads, headers=auth)).json()["thread_id"]
    params = {"thread_id": tid}
    body = {"goal": "Reconcile expenses", "workflow": {"steps": [{"title": "Check invoices"}]}}
    repo = manager._repos.thread_repo
    await asyncio.to_thread(repo.set_contributed, tid, True)
    assert (await c.post(path, headers=auth, params=params, json=body)).status_code == 403
    await asyncio.to_thread(repo.set_contributed, tid, False)
    active = asyncio.Event()

    async def hang(*args):
        active.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(manager, "call", hang)
    first = (await c.post(path, headers=auth, params=params, json=body)).json()["run_id"]
    await asyncio.wait_for(active.wait(), 5)
    before = await asyncio.to_thread(repo.get_swarm, tid, first)
    assert json.loads(before)["phase"] == "claiming"
    stop = f"{path}/{first}/stop"
    for _ in range(2):
        assert (await c.post(stop, headers=auth)).json()["phase"] == "cancelled"
    manager.swarms.reset()
    assert (await c.get(f"{path}/{first}", headers=auth, params=params)).json()[
        "phase"
    ] == "cancelled"

    async def fail(*args):
        raise ConnectionError("private provider details")

    monkeypatch.setattr(manager, "call", fail)
    second = (await c.post(path, headers=auth, params=params, json=body)).json()["run_id"]
    await next(iter(manager.swarms.runs.values())).job
    manager.swarms.reset()
    failed = (await c.get(f"{path}/{second}", headers=auth, params=params)).json()
    assert failed["phase"] == "failed" and failed["reason"] == "network"
    messages = (await c.get(f"{threads}/{tid}/history", headers=auth)).json()["messages"]
    assert len(messages) == 4 and "private provider details" not in json.dumps(messages)
    # Reopen a snapshot taken before a worker disappeared without a final write.
    await asyncio.to_thread(repo.save_swarm, tid, first, before)
    interrupted = (await c.get(f"{path}/{first}", headers=auth, params=params)).json()
    assert (
        interrupted["reason"] == "interrupted" and interrupted["tasks"][0]["state"] == "cancelled"
    )
    last = await c.post(path, headers=auth, params=params, json=body)
    await next(iter(manager.swarms.runs.values())).job
    assert last.status_code == 202
    await asyncio.to_thread(repo.delete, tid)
    assert (await c.get(path, headers=auth)).json() is None
    assert await asyncio.to_thread(repo.get_swarm, tid, first) is None
