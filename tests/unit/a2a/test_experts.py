"""Expert publication and asynchronous team handoffs through the real inbox."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from langchain_core.messages import AIMessage
from octop_harness.teams.inbox import HarnessAgentInboxManager
from tests.support.a2a import expert

from octop.api.a2a import build_a2a_app
from octop.infra.a2a.client import send, task
from octop.launch import serve_a2a

BASE = "https://test.example"
TOKEN = "test-token"


@pytest.mark.parametrize("kind", ["expert", "managed", "team"])
async def test_publish_and_revoke(monkeypatch, kind):
    executor, _, row = expert(kind=kind)
    row.name, row.description = "Example", "For authenticated users"
    row.config = {"managed_runner": "private-runner", "workspace_dir": "private-path"}
    run = AsyncMock()
    monkeypatch.setattr("octop.launch._serve", run)

    async def publish():
        await serve_a2a(
            executor.server, expert_id="local", owner_id=7, port=9001, base_url=BASE, token=TOKEN
        )

    await publish()
    app = run.call_args.args[0].config.app
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url=BASE,
            headers={"Authorization": f"Bearer {TOKEN}", "A2A-Version": "1.0"},
        ) as client,
    ):
        public = (await client.get("/.well-known/agent-card.json")).json()
        assert f"octop/{kind}" in public["skills"][0]["tags"]
        assert "For authenticated users" not in str(public)
        extended = (await client.get("/extendedAgentCard")).raise_for_status().json()
        assert "For authenticated users" in str(extended) and "private-" not in str(extended)
        assert (await client.get("/tasks")).status_code == 200
        for field, value in (
            ("kind", "team" if kind != "team" else "expert"),
            ("enabled", False),
            ("user_id", 8),
            ("kind", "unknown"),
        ):
            setattr(row, field, value)
            assert (await client.get("/tasks")).status_code == 401
            if field != "kind" or value == "unknown":
                with pytest.raises(ValueError, match="expert"):
                    await publish()
            row.kind, row.enabled, row.user_id = kind, True, 7
    run.assert_awaited_once()


async def test_owner_dashboard_uses_same_runtime_on_separate_loopback(monkeypatch):
    executor, _, row = expert(kind="managed")
    row.name, row.description = "Example", ""
    dashboard = object()
    listeners = {}

    def build(server):
        assert server is executor.server
        return dashboard

    async def serve(listener):
        assert listener.config.host == "127.0.0.1"
        listeners[listener.config.port] = listener

    monkeypatch.setattr("octop.api.app.build_app", build)
    monkeypatch.setattr("octop.launch._serve", serve)

    async def publish(port):
        await serve_a2a(
            executor.server,
            expert_id="local",
            owner_id=7,
            port=9001,
            grpc_port=9003,
            dashboard_port=port,
            base_url=BASE,
            token=TOKEN,
        )

    for conflict in (9001, 9003):
        with pytest.raises(ValueError, match="separate port"):
            await publish(conflict)
    assert not listeners
    await publish(9002)
    assert listeners[9002].config.app is dashboard
    assert listeners[9001].config.app is not dashboard
    assert all(listener.should_exit for listener in listeners.values())


@pytest.fixture
async def room(monkeypatch):
    executor, gateway, row = expert(kind="team")
    teams = gateway.teams
    delegates = []
    wrapped = []

    async def member(job):
        delegates.append(job)
        gateway.started.set()
        if job.message == "guard":
            action = {"name": "shell", "args": {"cmd": "private"}}
            record = SimpleNamespace(action_requests=[action], pending_id="owner-only")
            gateway.hitl_coordinator.owned_tool_approval.return_value = record
            gateway.hitl_coordinator.register_from_request.return_value = record
            gateway.get_thread = lambda _: SimpleNamespace(
                agent_id="local", user_id=7, session_key="session"
            )
            await teams._open_member_hitl(
                {"request": {"action_requests": [action]}},
                speaker_id=job.target_agent_id,
                member_thread_id="member",
                room_thread_id=job.source_thread_id,
                payload={},
            )
        await gateway.release.wait()
        if job.message == "failure":
            raise RuntimeError("private runner error")
        return {"messages": [AIMessage(content="internal member result")]}

    async def wrap(host, request):
        wrapped.append(host)
        return {"messages": [AIMessage(content="host summary")]}

    # Keep actual enqueue, scheduling, synthesis and on_reply delivery. Stub the
    # model and dashboard publication, neither of which is part of this transport.
    monkeypatch.setattr(teams, "compose_followup", lambda *args, **kw: "summarize")
    monkeypatch.setattr(teams, "_publish_reply", AsyncMock())
    inbox = HarnessAgentInboxManager(call_agent=wrap, processor=teams, invoke_target=member)
    gateway.agent_registry.harness_manager = SimpleNamespace(team=SimpleNamespace(inbox=inbox))

    async def dispatch(msg):
        gateway.messages.append(msg)
        for target in ("first", "second") if msg.text == "parallel" else ("first",):
            inbox.enqueue(
                target_agent_id=target,
                source_agent_id=msg.tenant_id,
                source_thread_id=msg.metadata["thread_id"],
                message=msg.text,
                user_id=7,
            )
        yield {"type": "token", "content": "assigned"}
        yield {"type": "done"}

    monkeypatch.setattr(gateway, "iter_turn_chunks", dispatch)
    app = build_a2a_app(executor, name="Host", description="Team", base_url=BASE, token=TOKEN)
    original = httpx.AsyncClient
    transport = httpx.ASGITransport(app=app)
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: original(transport=transport, **kw))
    try:
        async with app.router.lifespan_context(app):
            yield SimpleNamespace(
                gateway=gateway,
                row=row,
                delegates=delegates,
                wrapped=wrapped,
                inbox=inbox,
                executor=executor,
            )
    finally:
        gateway.release.set()
        await inbox.shutdown()


async def start(room, text):
    (result,) = [e async for e in send(BASE, TOKEN, text, no_wait=True)]
    await asyncio.wait_for(room.gateway.started.wait(), 5)
    tid = result["task"]["id"]
    assert (await task(BASE, TOKEN, tid))["status"]["state"] == "TASK_STATE_WORKING"
    return tid


async def test_team_waits_for_all_summaries(room):
    tid = await start(room, "parallel")
    room.gateway.release.set()
    async with asyncio.timeout(5):
        while (result := await task(BASE, TOKEN, tid))["status"]["state"] == "TASK_STATE_WORKING":
            await asyncio.sleep(0.01)
    assert result["status"]["state"] == "TASK_STATE_COMPLETED"
    assert [a["text"] for a in result["artifacts"][0]["parts"]].count("host summary") == 2
    assert len(room.wrapped) == 2 and "internal member result" not in str(result)
    assert {step["name"]: step["state"] for step in room.executor.progress(tid)} == {
        "first": "done",
        "second": "done",
    }
    assert not room.executor._rooms


async def test_team_cancel_does_not_cancel_another_room(room):
    tid = await start(room, "cancel")
    other = room.inbox.enqueue(
        target_agent_id="other",
        source_agent_id="local",
        source_thread_id="other-room",
        user_id=7,
        message="other",
    )
    canceled = await task(BASE, TOKEN, tid, cancel=True)
    assert canceled["status"]["state"] == "TASK_STATE_CANCELED"
    assert room.delegates[0].status == "cancelled"
    assert room.inbox.get(other).status != "cancelled"
    room.gateway.agent_registry.cancel_stream.assert_called_once()
    assert not room.executor._rooms
    room.gateway.release.set()
    await room.inbox.shutdown()
    assert (await task(BASE, TOKEN, tid))["status"]["state"] == "TASK_STATE_CANCELED"


async def test_team_failure_redacts_internal_details(room):
    room.gateway.release.set()
    (result,) = [e async for e in send(BASE, TOKEN, "failure")]
    assert result["task"]["status"]["state"] == "TASK_STATE_FAILED"
    assert "private runner error" not in str(result)
    assert not room.executor._rooms


async def test_team_member_approval_does_not_dispatch_twice(room):
    async def ask(text, **kwargs):
        (result,) = [e async for e in send(BASE, TOKEN, text, **kwargs)]
        return result["task"]

    async with asyncio.timeout(8):
        pending = await ask("guard")
        assert pending["status"]["state"] == "TASK_STATE_AUTH_REQUIRED"
        assert "private" not in str(pending) and "owner-only" not in str(pending)
        again = await ask("yes", task_id=pending["id"])
        assert again["status"]["state"] == "TASK_STATE_AUTH_REQUIRED"
        room.gateway.hitl_coordinator.owned_tool_approval.return_value = None
        room.gateway.release.set()
        result = await ask("continue", task_id=pending["id"])
        assert result["status"]["state"] == "TASK_STATE_COMPLETED"
        assert "host summary" in str(result)
        assert len(room.delegates) == len(room.gateway.messages) == 1
        assert not room.executor._rooms


async def test_team_revoked_before_summary(room):
    tid = await start(room, "check")
    room.row.enabled = False
    room.gateway.release.set()
    async with asyncio.timeout(5):
        while room.executor._rooms:
            await asyncio.sleep(0.01)
    room.row.enabled = True
    result = await task(BASE, TOKEN, tid)
    assert result["status"]["state"] == "TASK_STATE_FAILED"
    assert "host summary" not in str(result)


async def test_selected_skills_signed_and_scoped(monkeypatch):
    from cryptography.hazmat.primitives.asymmetric import ec
    from tests.support.a2a import certificate, private_pem

    from octop.infra.a2a.client import call

    executor, gateway, _ = expert()
    catalog = [
        {
            "name": "Write report",
            "slug": "report",
            "description": "Write a summary",
            "enabled": True,
            "path": "secret",
        },
        {"name": "Browse", "slug": "browse", "enabled": True},
        {"name": "Local only", "slug": "internal", "enabled": True},
        {"name": "Disabled", "slug": "disabled", "enabled": False},
    ]
    gateway.agent_registry.list_skill_summaries = AsyncMock(return_value=catalog)
    with pytest.raises(ValueError):
        await executor.publish_skills(("disabled",))
    await executor.publish_skills(("report", "browse"))
    key = ec.generate_private_key(ec.SECP256R1())
    app = build_a2a_app(
        executor,
        name="Example",
        description="Extended",
        base_url=BASE,
        token=TOKEN,
        signing_key=private_pem(key),
    )
    original = httpx.AsyncClient
    transport = httpx.ASGITransport(app=app)
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: original(transport=transport, **kw))
    async with app.router.lifespan_context(app):

        async def card(method):
            (doc,) = [e async for e in call(BASE, TOKEN, method, {}, verify_key=certificate(key))]
            return doc

        assert "report" not in str(await card("GetAgentCard"))
        extended = await card("GetExtendedAgentCard")
        assert [s["id"] for s in extended["skills"]] == [
            "chat",
            "octop/skill/report",
            "octop/skill/browse",
        ]
        assert "secret" not in str(extended) and "internal" not in str(extended)

        async def request(skill):
            (result,) = [e async for e in send(BASE, TOKEN, "test", skill=skill)]
            return result["task"]["status"]["state"]

        assert await request(None) == "TASK_STATE_COMPLETED"
        assert gateway.messages[-1].metadata["skills"] == ["report", "browse"]
        assert await request("report") == "TASK_STATE_COMPLETED"
        assert gateway.messages[-1].metadata["skills"] == ["report"]
        for slug in ("internal", "disabled", "unknown", ""):
            assert await request(slug) == "TASK_STATE_REJECTED"
        catalog[0]["enabled"] = False
        assert await request("report") == "TASK_STATE_REJECTED"
        assert len(gateway.messages) == 2


@pytest.mark.parametrize("kind", ["managed", "team"])
async def test_remote_cannot_override_expert_configuration(kind):
    executor, gateway, _ = expert(kind=kind)
    with pytest.raises(ValueError):
        await executor.publish_skills(("private",))
    app = build_a2a_app(
        executor, name="Example", description="Extended", base_url=BASE, token=TOKEN
    )
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url=BASE,
            headers={"Authorization": f"Bearer {TOKEN}", "A2A-Version": "1.0"},
        ) as http,
    ):
        params = {
            "message": {"role": "ROLE_USER", "messageId": "opaque", "parts": [{"text": "hello"}]},
            "metadata": {
                "skills": ["hidden"],
                "mcp_servers": ["other"],
                "knowledge_base_ids": ["private"],
                "acp_permission_mode": "yolo",
                "agent_id": "other",
                "user_is_admin": True,
                "session_key": "external",
                "thread_id": "external",
                "workspace_dir": "elsewhere",
            },
        }
        result = (await http.post("/message:send", json=params)).raise_for_status().json()
        assert result["task"]["status"]["state"] == "TASK_STATE_COMPLETED"
        msg = gateway.messages[0]
        assert msg.tenant_id == "local" and set(msg.metadata) == {"thread_id", "session_key"}
        assert "external" not in str(msg.metadata)
