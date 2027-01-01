"""Dashboard access boundaries and outbound chat routing."""

from types import SimpleNamespace
from unittest.mock import Mock

import httpx
import pytest
from a2a.server.context import ServerCallContext
from a2a.types import Task, TaskState
from cryptography.fernet import Fernet
from fastapi import FastAPI
from tests.support.a2a import expert

from octop.api.a2a_publications import Publications
from octop.api.routers import a2a
from octop.infra.a2a import peers
from octop.infra.a2a.access import Policy, charge, issue, meter_thread, redeem, valid_link
from octop.infra.a2a.dashboard_store import DashboardStore
from octop.infra.auth.agent_access import agent_request_allowed
from octop.infra.errors import OctopError
from octop.infra.users.identity import User


@pytest.fixture
def setup_dashboard():
    executor, _, row = expert()
    row.id, row.name, row.description, row.agent_id = 13, "Example", "Private", "local"
    owner = User(7, "owner", "admin", "Owner")
    account = SimpleNamespace(**vars(owner), disabled=False)
    server = executor.server
    repos = server.services
    repos.repos = repos
    repos.agent_repo.list_by_user = lambda uid: [row] if row.user_id == uid else []
    repos.user_repo.get = lambda _: account
    repos.audit_repo = Mock()
    repos.secret_repo = Mock()
    repos.secret_repo.get_or_create.return_value = Fernet.generate_key()
    values = {}

    def save(key, previous, value):
        if values.get(key) != previous:
            return False
        values[key] = value
        return True

    repos.settings_repo = SimpleNamespace(get=values.get, compare_and_set=save)
    publications = Publications(server)
    app = FastAPI(lifespan=publications.lifespan)
    app.state.publications = publications
    app.include_router(a2a.router, prefix="/api/a2a")
    app.include_router(a2a.public)
    app.mount("/a2a/{agent_id}/{key_id}", publications)
    app.dependency_overrides[a2a.experts] = lambda: owner
    app.dependency_overrides[a2a.connectors] = lambda: owner
    app.dependency_overrides[a2a.a2a_network.experts] = lambda: owner
    app.dependency_overrides[a2a.a2a_network.connectors] = lambda: owner
    app.dependency_overrides[a2a.get_server] = lambda: server
    return app, repos, values, row, owner, account


async def test_publication_lifecycle(setup_dashboard):
    app, repos, values, row, owner, account = setup_dashboard
    path = "/api/a2a/experts/local/links"
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="https://host.example"
        ) as client,
    ):
        response = await client.post(path, json={"label": "Customer"})
        first = response.raise_for_status().json()
        assert response.headers["cache-control"] == "no-store"
        second = (await client.post(path, json={"label": "Second"})).raise_for_status().json()
        assert first["token"] not in str(values)
        assert first["token"] not in (await client.get("/api/a2a")).text
        assert first["token"] not in str(repos.audit_repo.write.call_args_list)
        owner.id = 9
        assert (await client.get("/api/a2a")).json()["experts"] == []
        assert await app.state.publications.service("local", first["id"], 9) is None
        owner.id = 7

        def auth(link):
            return {"Authorization": "Bearer " + link["token"], "A2A-Version": "1.0"}

        url = first["url"] + "/tasks"
        assert (await client.get(url, headers=auth(second))).status_code == 401
        result = await client.post(
            first["url"] + "/message:send",
            headers=auth(first),
            json={
                "message": {
                    "role": "ROLE_USER",
                    "messageId": "test",
                    "parts": [{"text": "guard"}],
                }
            },
        )
        task = result.raise_for_status().json()["task"]
        assert task["status"]["state"] == "TASK_STATE_AUTH_REQUIRED"
        assert (await client.get(second["url"] + "/tasks", headers=auth(second))).json().get(
            "tasks", []
        ) == []
        jobs = (await client.get("/api/a2a/tasks")).raise_for_status().json()
        assert len(jobs) == 1 and jobs[0]["key_id"] == first["id"] and jobs[0]["task"]["thread"]
        payload = {"id": task["id"], "key_id": first["id"], "operation": "cancel"}
        canceled = await client.post("/api/a2a/tasks/local", json=payload)
        assert canceled.raise_for_status().json()["status"]["state"] == "TASK_STATE_CANCELED"
        endpoint = path + "/" + first["id"]
        rotated = (await client.post(endpoint + "/rotate")).raise_for_status().json()
        assert (await client.get(url, headers=auth(first))).status_code == 401
        assert (await client.get(url, headers=auth(rotated))).status_code == 200
        assert (await client.delete(endpoint)).status_code == 200
        assert (await client.get(url, headers=auth(rotated))).status_code == 404
        account.disabled = True
        assert (await client.get(second["url"] + "/tasks", headers=auth(second))).status_code == 404
        account.disabled = False
        row.enabled = False
        assert (await client.get(second["url"] + "/tasks", headers=auth(second))).status_code == 404


async def test_private_chat_continuation(setup_dashboard, monkeypatch):
    _, repos, values, row, _, account = setup_dashboard
    row.agent_id = "a2a-0123456789abcdef"
    row.kind = "managed"
    old, data = peers.load_record(repos, row)
    data["peer"] = {"url": "https://peer.example", "token": "sensitive"}
    peers.save_record(repos, row, old, data)
    assert "sensitive" not in str(values)
    with pytest.raises(OctopError):
        peers.save_record(repos, row, old, data)
    runtime = peers.RemotePeers(repos)
    sent = []

    async def send(url, token, text, **kwargs):
        assert kwargs["guarded"]
        sent.append((text, kwargs["task_id"], kwargs["context_id"]))
        yield {
            "task": {
                "id": "one",
                "contextId": "context",
                "status": {
                    "state": "TASK_STATE_INPUT_REQUIRED"
                    if len(sent) == 1
                    else "TASK_STATE_COMPLETED"
                },
                "artifacts": [{"parts": [{"text": "reply"}]}],
            }
        }

    monkeypatch.setattr(peers, "send", send)
    request = {
        "user": "7",
        "thread_id": "thread",
        "messages": [{"role": "system", "content": "hidden"}, {"role": "user", "content": "hello"}],
    }
    assert await runtime.turn(row.agent_id, request) == "reply"
    runtime = peers.RemotePeers(repos)
    request["messages"][-1]["content"] = "answer"
    assert await runtime.turn(row.agent_id, request) == "reply"
    assert sent == [("hello", None, None), ("answer", "one", "context")]
    with pytest.raises(OctopError):
        await runtime.query(row.agent_id, 7, "foreign")
    with pytest.raises(OctopError):
        await runtime.submit(row.agent_id, 8, "no")
    account.disabled = True
    with pytest.raises(OctopError):
        await runtime.submit(row.agent_id, 7, "no")
    row.user_id = 8
    assert "peer" not in peers.load_record(repos, row)[1]
    runtime.forget(row.agent_id)
    assert not runtime.threads and not runtime.tasks


async def test_web_connections_require_safe_address(monkeypatch):
    monkeypatch.delenv("OCTOP_SSRF_ALLOWLIST", raising=False)
    assert peers.endpoint("peer.example/.well-known/agent-card.json") == "https://peer.example"
    with pytest.raises(ValueError):
        await peers.discover("https://127.0.0.1", None)
    with pytest.raises(ValueError):
        peers.endpoint("https://example.org?key=secret")
    assert not agent_request_allowed("POST", "/api/a2a/experts/local/links")
    assert not agent_request_allowed("GET", "/api/a2a")


async def test_pair_then_restore_without_replay(setup_dashboard):
    app, repos, values, row, _, _ = setup_dashboard
    server = app.state.publications.server
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="https://example.org"
        ) as client,
    ):
        invite = (
            (
                await client.post(
                    "/api/a2a/experts/local/links",
                    json={
                        "label": "Private",
                        "pair": True,
                        "policy": {"daily_calls": 1, "mode": "chat", "days": 7},
                    },
                )
            )
            .raise_for_status()
            .json()
        )
        base = invite["url"]
        code = invite["code"]
        assert not invite.get("token") and code not in str(values)
        assert code not in (await client.get("/api/a2a")).text
        preview = (
            await client.post(base + "/pair", json={"code": code, "preview": True})
        ).raise_for_status()
        assert not preview.json().get("token")
        pair = (
            await client.post(base + "/pair", json={"code": code, "preview": False})
        ).raise_for_status()
        assert pair.headers["cache-control"] == "no-store"
        with pytest.raises(OctopError):
            redeem(repos, row, invite["id"], code)
        headers = {"Authorization": "Bearer " + pair.json()["token"], "A2A-Version": "1.0"}
        for i, expected in enumerate(["COMPLETED", "REJECTED"]):
            result = (
                (
                    await client.post(
                        base + "/message:send",
                        headers=headers,
                        json={
                            "message": {
                                "messageId": str(i),
                                "role": "ROLE_USER",
                                "parts": [{"text": "private input"}],
                            }
                        },
                    )
                )
                .raise_for_status()
                .json()["task"]
            )
            assert result["status"]["state"] == "TASK_STATE_" + expected
            if not i:
                tid = result["id"]
        assert "private input" not in str(values)
        gateway = server.app_runtime.gateway
        assert len(gateway.messages) == 1 and gateway.messages[0].allowed_tools == []
    app.state.publications = Publications(server)
    async with app.state.publications.lifespan(app):
        service = await app.state.publications.service("local", invite["id"], 7)
        (restored,) = await service.tasks(tid)
        assert "private input" in str(restored["artifacts"])
        assert len(gateway.messages) == 1


def test_invitation_identity_and_expiration(setup_dashboard, monkeypatch):
    _, repos, _, row, _, _ = setup_dashboard
    monkeypatch.setattr("octop.infra.a2a.access.time.time", lambda: 1234)
    old, data = peers.load_record(repos, row)
    link = {"skills": [], "expires_at": 1300, "recipient_id": 8}
    issued = issue(link, pair=True, now=1200)
    assert issued["claim_until"] == 1300 and not valid_link(link, 1300)
    data["links"]["key"] = link
    peers.save_record(repos, row, old, data)
    for uid in (None, 7, 9):
        with pytest.raises(OctopError):
            redeem(repos, row, "key", issued["code"], uid=uid)
    assert redeem(repos, row, "key", issued["code"], uid=8, preview=True)["verified"]
    monkeypatch.setattr("octop.infra.a2a.access.time.time", lambda: 1300)
    with pytest.raises(OctopError):
        redeem(repos, row, "key", issued["code"], uid=8)


@pytest.mark.parametrize("tokens,allowed", [(0, False), (9, True), (10, False)])
def test_meter_requires_report_and_honors_budget(setup_dashboard, tokens, allowed):
    app, repos, _, row, _, _ = setup_dashboard
    old, data = peers.load_record(repos, row)
    data["links"]["key"] = {"revision": "r", "policy": {"budget": 1, "price_per_million": 100000}}
    peers.save_record(repos, row, old, data)
    args = (app.state.publications.server, "local", 7, "key", "r")
    repos.usage_repo = Mock()
    assert charge(*args, admit=True)
    meter_thread(*args, "thread")
    repos.usage_repo.thread_totals.return_value = {"total_tokens": tokens}
    assert charge(*args, admit=False)
    assert charge(*args, admit=True) is allowed
    repos.usage_repo.thread_totals.assert_called_with(agent_id="local", thread_id="thread")


def test_reject_unsupported_policy():
    for policy in [
        Policy(mode="chat"),
        Policy(token_limit=3),
        Policy(budget=2, price_per_million=4),
    ]:
        for kind in ["managed", "team"]:
            with pytest.raises(ValueError):
                policy.validate_scope(kind, [])
    for policy, skills in [
        (Policy(mode="skills"), []),
        (Policy(mode="chat"), ["demo"]),
        (Policy(budget=3), []),
    ]:
        with pytest.raises(ValueError):
            policy.validate_scope("expert", skills)


async def test_interrupted_turn_is_not_resubmitted(setup_dashboard):
    _, repos, _, row, _, _ = setup_dashboard
    executor, gateway, _ = expert()
    args = (repos, row, "link", "v1", executor)
    task = Task(id="running", context_id="context")
    task.status.state = TaskState.TASK_STATE_WORKING
    ctx = ServerCallContext()
    await DashboardStore(*args).save(task, ctx)
    recovered = DashboardStore(*args)
    await recovered.restore()
    result = await recovered.get("running", ctx)
    assert result.status.state == TaskState.TASK_STATE_FAILED
    assert result.metadata["octop.interrupted"]
    assert not gateway.messages
    other = DashboardStore(repos, row, "link", "v2", executor)
    await other.restore()
    assert await other.get("running", ctx) is None


async def test_restart_rechecks_active_task_before_next_message(setup_dashboard, monkeypatch):
    _, repos, _, row, _, _ = setup_dashboard
    row.agent_id = "a2a-0123456789abcdef"
    row.kind = "managed"
    old, data = peers.load_record(repos, row)
    data["peer"] = {"url": "https://peer.example", "token": "sensitive"}
    peers.save_record(repos, row, old, data)
    runtime = peers.RemotePeers(repos)
    await runtime.restore(row.agent_id, 7)
    runtime.threads[row.agent_id, "thread"] = ("context", "active")
    runtime.tasks[row.agent_id]["active"] = {
        "id": "active",
        "status": {"state": "TASK_STATE_WORKING"},
    }
    await runtime.persist(row.agent_id)

    async def query(url, token, tid, **kwargs):
        assert tid == "active"
        return {"id": tid, "status": {"state": "TASK_STATE_COMPLETED"}}

    async def send(url, token, text, **kwargs):
        assert text == "next" and kwargs["context_id"] == "context" and not kwargs["task_id"]
        yield {
            "task": {
                "id": "new",
                "contextId": "context",
                "status": {"state": "TASK_STATE_COMPLETED"},
                "artifacts": [{"parts": [{"text": "ok"}]}],
            }
        }

    monkeypatch.setattr(peers, "task", query)
    monkeypatch.setattr(peers, "send", send)
    request = {"user": "7", "thread_id": "thread", "messages": "next"}
    assert await peers.RemotePeers(repos).turn(row.agent_id, request) == "ok"


def test_dashboard_day_rollover_keeps_total_meter(setup_dashboard, monkeypatch):
    app, repos, _, row, owner, _ = setup_dashboard
    old, data = peers.load_record(repos, row)
    data["links"]["key"] = {
        "label": "example",
        "url": "https://example.org",
        "usage": {"day": "yesterday", "calls": 4, "tokens": 60},
    }
    peers.save_record(repos, row, old, data)
    monkeypatch.setattr(a2a, "usage_day", lambda _: "today")
    (profile,) = a2a._directory(app.state.publications.server, owner).experts
    assert profile.links[0].usage == {"day": "today", "calls": 0, "tokens": 60}


async def test_duplicate_invite_requires_explicit_reconnect(setup_dashboard):
    app, repos, _, row, _, _ = setup_dashboard
    row.agent_id, row.kind = "a2a-0123456789abcdef", "managed"
    old, data = peers.load_record(repos, row)
    url = "https://host.example/a2a/agent/" + "a" * 32
    data["peer"] = {"url": url, "token": "previous"}
    peers.save_record(repos, row, old, data)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="https://host.example"
    ) as client:
        body = {"name": "Second", "url": url, "code": "b" * 43}
        response = await client.post("/api/a2a/peers", json=body)
        assert response.status_code == 409 and response.json()["detail"] == "a2a_reconnect"
        assert peers.load_record(repos, row)[1]["peer"]["token"] == "previous"
        body["url"] = "https://host.example?token=bad"
        assert (await client.post("/api/a2a/peers", json=body)).status_code == 400
