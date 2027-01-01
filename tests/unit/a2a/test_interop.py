"""Exercise the SDK over ASGI with a deterministic Octop gateway."""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock

import httpx
import pytest
from click.testing import CliRunner
from tests.support.a2a import expert

from octop.api.a2a import build_a2a_app
from octop.cli.main import cli
from octop.infra.a2a.client import call, peer_url, send, task
from octop.infra.gateway.process.message_keys import conversation_api_user_id
from octop.infra.gateway.threads import ThreadRegistry

BASE = "https://peer.example"
TOKEN = "fixture-token"


@pytest.fixture
async def peer(monkeypatch):
    executor, gateway, row = expert()
    app = build_a2a_app(
        executor,
        name="test",
        description="private description",
        base_url=BASE,
        token=TOKEN,
    )
    transport = httpx.ASGITransport(app=app)
    original = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: original(transport=transport, **kw))
    async with app.router.lifespan_context(app), httpx.AsyncClient(base_url=BASE) as client:
        yield client, gateway, row


async def rpc(client, method, params):
    response = await client.post(
        "/a2a",
        headers={"Authorization": f"Bearer {TOKEN}", "A2A-Version": "1.0"},
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params},
    )
    return response.json()


async def ask(text, **kw):
    events = [e async for e in send(BASE, TOKEN, text, **kw)]
    assert len(events) == 1
    return events[0]["task"]


async def test_discovery_and_auth(peer):
    client, gateway, _ = peer
    card = await client.get("/.well-known/agent-card.json")
    assert card.json()["supportedInterfaces"] == [
        {"protocolBinding": "JSONRPC", "protocolVersion": "1.0", "url": BASE + "/a2a"},
        {"protocolBinding": "HTTP+JSON", "protocolVersion": "1.0", "url": BASE},
    ]
    assert TOKEN not in card.text
    for auth in ("", "Bearer wrong", f"Basic {TOKEN}"):
        response = await client.post("/a2a", headers={"Authorization": auth}, json={})
        assert response.status_code == 401
        assert response.headers["www-authenticate"] == "Bearer"
    assert not gateway.messages


async def test_round_trip_and_context(peer):
    _, gateway, _ = peer
    result = await ask("world")
    assert result["status"]["state"] == "TASK_STATE_COMPLETED"
    assert "internal detail" not in str(result)
    assert "".join(p["text"] for p in result["artifacts"][0]["parts"]) == "hello world"
    assert (await task(BASE, TOKEN, result["id"]))["artifacts"] == result["artifacts"]
    followup = await ask("again", context_id=result["contextId"])
    await ask("other")
    assert followup["id"] != result["id"]
    a, b, c = gateway.messages
    assert a.metadata["thread_id"] == b.metadata["thread_id"] != c.metadata["thread_id"]
    assert ThreadRegistry.is_virtual_channel(a.channel_type)
    assert conversation_api_user_id(a) is None


async def test_stream(peer):
    events = [event async for event in send(BASE, TOKEN, "流式", stream=True)]
    assert events[0]["task"]["status"]["state"] == "TASK_STATE_SUBMITTED"
    updates = [e["artifactUpdate"] for e in events if "artifactUpdate" in e]
    assert len(updates) == 2
    assert updates[1]["append"] and updates[1]["lastChunk"]
    assert updates[0]["artifact"]["artifactId"] == updates[1]["artifact"]["artifactId"]
    assert events[-1]["statusUpdate"]["status"]["state"] == "TASK_STATE_COMPLETED"


async def test_question_can_only_resume_on_its_task(peer):
    _, gateway, _ = peer
    question = await ask("ask")
    assert question["status"]["state"] == "TASK_STATE_INPUT_REQUIRED"
    wrong = await ask("wrong", context_id=question["contextId"])
    assert wrong["status"]["state"] == "TASK_STATE_REJECTED"
    answer = await ask("yes", task_id=question["id"])
    assert answer["status"]["state"] == "TASK_STATE_COMPLETED"
    assert answer["contextId"] == question["contextId"]
    assert len(gateway.threads) == 1


async def test_approval_and_failure_are_not_relayed(peer):
    _, gateway, _ = peer
    for text in ["fail", "approve"]:
        result = await ask(text)
        assert result["status"]["state"] == "TASK_STATE_FAILED"
        assert "internal detail" not in str(result) and "private" not in str(result)
    gateway.hitl_coordinator.owned_tool_approval.return_value = object()
    blocked = await ask("yes", context_id=result["contextId"])
    assert blocked["status"]["state"] == "TASK_STATE_REJECTED"
    assert len(gateway.messages) == 2


async def test_cancel_and_busy_context(peer):
    _, gateway, _ = peer
    current = await ask("slow", no_wait=True)
    assert current["status"]["state"] in ("TASK_STATE_SUBMITTED", "TASK_STATE_WORKING")
    await asyncio.wait_for(gateway.started.wait(), 3)
    try:
        blocked = await ask("second", context_id=current["contextId"])
        assert blocked["status"]["state"] == "TASK_STATE_REJECTED"
        canceled = await task(BASE, TOKEN, current["id"], cancel=True)
        assert canceled["status"]["state"] == "TASK_STATE_CANCELED"
        assert (await task(BASE, TOKEN, current["id"]))["status"]["state"] == "TASK_STATE_CANCELED"
        gateway.cancel_agent_stream.assert_called_once_with("local", "0")
    finally:
        gateway.release.set()


async def test_reject_untrusted_inputs_and_owner_change(peer):
    client, gateway, row = peer
    for text in ["/approve all", "  ", "x" * 100001]:
        assert (await ask(text))["status"]["state"] == "TASK_STATE_REJECTED"
    data = await rpc(
        client,
        "SendMessage",
        {
            "message": {
                "messageId": "bad",
                "role": "ROLE_USER",
                "parts": [{"url": "file:///etc/hosts"}],
            }
        },
    )
    assert data["result"]["task"]["status"]["state"] == "TASK_STATE_REJECTED"
    row.user_id = 8
    for path in ("/tasks", "/extendedAgentCard", "/tasks/any"):
        response = await client.get(
            path, headers={"Authorization": f"Bearer {TOKEN}", "A2A-Version": "1.0"}
        )
        assert response.status_code == 401
    response = await client.post(
        "/a2a", headers={"Authorization": f"Bearer {TOKEN}", "A2A-Version": "1.0"}, json={}
    )
    assert response.status_code == 401
    assert not gateway.messages


@pytest.mark.parametrize(
    "url",
    [
        "http://remote.example",
        "https://user:secret@peer.example",
        "file:///test",
        "https://peer.example/?token=x",
    ],
)
def test_peer_url(url):
    with pytest.raises(ValueError):
        peer_url(url)


async def test_card_cannot_forward_token_to_another_origin(monkeypatch):
    calls = []

    async def handler(request):
        calls.append(request.url.host)
        return httpx.Response(
            200,
            json={
                "name": "test",
                "version": "1",
                "description": "test",
                "capabilities": {},
                "skills": [],
                "defaultInputModes": ["text/plain"],
                "defaultOutputModes": ["text/plain"],
                "supportedInterfaces": [
                    {
                        "url": "https://other.example/a2a",
                        "protocolBinding": "JSONRPC",
                        "protocolVersion": "1.0",
                    }
                ],
            },
        )

    original = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(handler), **kw)
    )
    with pytest.raises(ValueError, match="origin"):
        await ask("private")
    assert calls == ["peer.example"]


def test_serve_requires_bearer_token(monkeypatch, tmp_path):
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.delenv("OCTOP_A2A_SERVER_TOKEN", raising=False)
    result = CliRunner().invoke(cli, ["a2a", "serve", "--agent", "example"])
    assert result.exit_code != 0
    assert "OCTOP_A2A_SERVER_TOKEN" in result.output


@pytest.mark.parametrize(
    "action,state",
    [
        ("cancel", "TASK_STATE_CANCELED"),
        ("/approve all", "TASK_STATE_REJECTED"),
        ("fail", "TASK_STATE_FAILED"),
    ],
)
async def test_ended_question_detaches_parked_thread(peer, action, state):
    _, gateway, _ = peer
    question = await ask("ask")
    if action == "cancel":
        ended = await task(BASE, TOKEN, question["id"], cancel=True)
    else:
        ended = await ask(action, task_id=question["id"])
    assert ended["status"]["state"] == state
    gateway.hitl_coordinator.expire_pending_for_thread.assert_called_once_with(
        "0", agent_id="local", user_id=7
    )
    fresh = await ask("fresh", context_id=question["contextId"])
    assert fresh["status"]["state"] == "TASK_STATE_COMPLETED"
    assert len(gateway.threads) == 2


async def test_list_pagination(peer):
    client, _, _ = peer
    ids = {(await ask(f"sample-{i}"))["id"] for i in range(3)}
    first = (await rpc(client, "ListTasks", {"pageSize": 2}))["result"]
    assert first["nextPageToken"] and first["totalSize"] == 3
    last = (await rpc(client, "ListTasks", {"pageSize": 2, "pageToken": first["nextPageToken"]}))[
        "result"
    ]
    assert last["nextPageToken"] == ""
    assert {t["id"] for t in first["tasks"] + last["tasks"]} == ids


def message(*parts, **kwargs):
    return {
        "message": {"role": "ROLE_USER", "messageId": "fixture", "parts": list(parts)},
        **kwargs,
    }


async def invoke(method, params, **options):
    return [e async for e in call(BASE, TOKEN, method, params, **options)]


@pytest.mark.parametrize("binding", ["JSONRPC", "HTTP+JSON"])
async def test_modes_and_discovery(peer, binding):
    client, _, _ = peer
    card = await client.get("/.well-known/agent-card.json")
    assert "private description" not in card.text
    assert "max-age" in card.headers["cache-control"]
    cached = await client.get(
        "/.well-known/agent-card.json", headers={"If-None-Match": card.headers["etag"]}
    )
    assert cached.status_code == 304
    (extended,) = await invoke("GetExtendedAgentCard", {}, binding=binding)
    assert extended["description"] == "private description"
    for name in ["SendMessage", "SendStreamingMessage"]:
        (direct,) = await invoke(
            name,
            message({"text": "world"}, metadata={"octop.responseMode": "message"}),
            binding=binding,
        )
        assert direct["message"]["role"] == "ROLE_AGENT"
        assert "taskId" not in direct["message"]
        assert direct["message"]["parts"] == [{"text": "hello world"}]
    (data,) = await invoke(
        "SendMessage",
        message({"text": "object"}, configuration={"acceptedOutputModes": ["application/json"]}),
        binding=binding,
    )
    assert data["task"]["artifacts"][0]["parts"] == [
        {"data": {"answer": 42}, "mediaType": "application/json"}
    ]
    other = "JSONRPC" if binding == "HTTP+JSON" else "HTTP+JSON"
    (saved,) = await invoke("GetTask", {"id": data["task"]["id"]}, binding=other)
    assert saved["artifacts"] == data["task"]["artifacts"]


async def test_multipart_and_workspace(peer):
    client, gateway, _ = peer
    result = await rpc(
        client,
        "SendMessage",
        message(
            {"text": "read"},
            {"data": {"value": 42}},
            {"url": "https://example.org/file"},
            {"raw": "eA==", "filename": "../user.txt", "mediaType": "text/plain"},
            {"raw": "eQ==", "filename": "image.png", "mediaType": "image/png"},
        ),
    )
    assert result["result"]["task"]["status"]["state"] == "TASK_STATE_COMPLETED"
    (inbound,) = gateway.messages
    assert inbound.text.startswith("read\n{") and inbound.text.endswith("https://example.org/file")
    assert len(inbound.content) == 5
    for part in inbound.content[-2:]:
        assert part.local_path.startswith("inbound/") and ".." not in part.local_path.split("/")
    assert [c.args[1] for c in gateway.workspace.aupload_bytes.await_args_list] == [b"x", b"y"]
    result = await ask("files")
    parts = [a["parts"][0] for a in result["artifacts"]]
    assert parts[0]["raw"] == "eA==" and parts[1]["url"] == "https://files.example/report"
    assert parts[2]["raw"] == "b3V0cHV0"
    assert (await ask("traversal"))["status"]["state"] == "TASK_STATE_FAILED"
    gateway.workspace.adownload_bytes.assert_awaited_once_with("outbound/result.txt")


async def test_validate_all_parts_before_upload(peer):
    client, gateway, _ = peer
    for bad in ({"raw": "eHh4" * 400}, {"url": "http://localhost/a"}, {"text": "/approve all"}):
        result = await rpc(
            client, "SendMessage", message({"raw": "eA==", "filename": "input.txt"}, bad)
        )
        assert result["result"]["task"]["status"]["state"] == "TASK_STATE_REJECTED"
    gateway.workspace.aupload_bytes.assert_not_awaited()
    assert not gateway.messages


async def test_out_of_band_approval(peer):
    _, gateway, _ = peer
    pending = await ask("guard")
    assert pending["status"]["state"] == "TASK_STATE_AUTH_REQUIRED"
    assert "Octop" in pending["status"]["message"]["parts"][0]["text"]
    assert "private" not in str(pending)
    still_pending = await ask("yes", task_id=pending["id"])
    assert still_pending["status"]["state"] == "TASK_STATE_AUTH_REQUIRED"
    assert len(gateway.messages) == 1
    gateway.hitl_coordinator.owned_tool_approval.return_value = None
    resumed = await ask("continue", task_id=pending["id"])
    assert resumed["status"]["state"] == "TASK_STATE_COMPLETED"


async def test_versions_media_and_push_disabled(peer):
    client, gateway, _ = peer
    for path in (
        "/tasks",
        "/extendedAgentCard",
        "/tasks/unknown",
        "/tasks/unknown/pushNotificationConfigs",
    ):
        assert (await client.get(path)).status_code == 401
    for version in ("", "1.1", "99.0"):
        headers = {"Authorization": f"Bearer {TOKEN}", "A2A-Version": version}
        response = await client.post("/a2a", json={"id": 31}, headers=headers)
        assert response.json()["error"]["code"] == -32009 and response.json()["id"] == 31
        assert (await client.get("/tasks", headers=headers)).status_code == 400
    result = await rpc(
        client,
        "SendMessage",
        message(
            {"text": "work"},
            configuration={"taskPushNotificationConfig": {"url": "https://example.org"}},
        ),
    )
    assert result["error"]["code"] == -32003
    result = await rpc(
        client,
        "SendMessage",
        message({"text": "work"}, configuration={"acceptedOutputModes": ["example/unsupported"]}),
    )
    assert result["error"]["code"] == -32005
    assert not gateway.messages


async def test_verify_signed_cards_and_detect_modification(monkeypatch):
    from a2a.utils.signing import SignatureVerificationError
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    private = ec.generate_private_key(ec.SECP256R1())
    key = private.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    )
    public = private.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    app = build_a2a_app(
        expert()[0],
        name="signed",
        description="authorized",
        base_url=BASE,
        token=TOKEN,
        signing_key=key,
    )
    transport = httpx.ASGITransport(app=app)
    original = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: original(transport=transport, **kw))
    async with app.router.lifespan_context(app):
        (card,) = await invoke("GetAgentCard", {}, verify_key=public)
        (extended,) = await invoke("GetExtendedAgentCard", {}, verify_key=public)
        assert card["signatures"] and extended["description"] == "authorized"
    card["name"] = "changed"
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json=card))
    with pytest.raises(SignatureVerificationError):
        await invoke("GetAgentCard", {}, verify_key=public)


async def test_webhook_authentication_and_task_scope():
    import json

    from octop.api.a2a import build_webhook_app

    received = []
    app = build_webhook_app(TOKEN, frozenset(["expected"]), received.append, "nonce")
    event = {
        "statusUpdate": {
            "taskId": "expected",
            "contextId": "c",
            "status": {"state": "TASK_STATE_COMPLETED"},
        }
    }
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=BASE) as client:
        assert (await client.post("/webhook", json=event)).status_code == 401
        client.headers["Authorization"] = f"Bearer {TOKEN}"
        assert (await client.post("/webhook", json=event)).status_code == 401
        client.headers["X-A2A-Notification-Token"] = "nonce"
        assert (await client.post("/webhook", json={"task": {"id": "other"}})).status_code == 404
        assert (await client.post("/webhook", json={})).status_code == 400
        assert (await client.post("/webhook", json=event)).status_code == 204
    assert [json.loads(line) for line in received] == [event]


async def test_webhook_allowlist_rejects_private_networks():
    from octop.api.a2a import _allowed_push

    for target in (
        "http://example.org/hook",
        "https://127.0.0.1/hook",
        "https://[::1]/hook",
        "https://169.254.169.254/hook",
    ):
        assert not await _allowed_push(target, (target,))
    assert not await _allowed_push("https://example.org/hook2", ("https://example.org/hook",))


async def test_cross_binding_lifecycle(monkeypatch, unused_tcp_port):
    """Create over JSON-RPC, subscribe via gRPC, cancel via REST and verify webhooks."""
    import json

    from octop.api import a2a

    executor, gateway, _ = expert()
    target = "https://receiver.example/webhook"
    events = []

    def notify(request):
        assert str(request.url) == target
        assert request.headers["Authorization"] == "Bearer callback"
        assert request.headers["X-A2A-Notification-Token"] == "nonce"
        events.append(json.loads(request.content))
        return httpx.Response(204)

    monkeypatch.setattr(httpx, "AsyncHTTPTransport", lambda **kw: httpx.MockTransport(notify))
    monkeypatch.setattr(a2a, "validate_push_notification_url", AsyncMock(return_value=True))
    base = "http://127.0.0.1"
    app = build_a2a_app(
        executor,
        name="a",
        description="a",
        base_url=base,
        token=TOKEN,
        grpc_port=unused_tcp_port,
        push_urls=(target,),
    )
    original = httpx.AsyncClient
    transport = httpx.ASGITransport(app=app)
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: original(transport=transport, **kw))

    async def run(method, params, binding="JSONRPC"):
        return [
            e
            async for e in call(
                base, TOKEN, method, params, binding=binding, grpc_port=unused_tcp_port
            )
        ]

    async with app.router.lifespan_context(app):
        (response,) = await run(
            "SendMessage", message({"text": "slow"}, configuration={"returnImmediately": True})
        )
        await asyncio.wait_for(gateway.started.wait(), 5)
        task_id = response["task"]["id"]
        ref = {"taskId": task_id, "id": "test"}
        config = {
            **ref,
            "url": target,
            "token": "nonce",
            "authentication": {"scheme": "Bearer", "credentials": "callback"},
        }
        await run("CreateTaskPushNotificationConfig", config, "HTTP+JSON")
        (saved,) = await run("GetTaskPushNotificationConfig", ref, "GRPC")
        assert saved["url"] == target
        (configs,) = await run("ListTaskPushNotificationConfigs", {"taskId": task_id})
        assert configs["configs"][0]["id"] == ref["id"]
        try:
            async with asyncio.timeout(10):
                async for event in call(
                    base,
                    TOKEN,
                    "SubscribeToTask",
                    {"id": task_id},
                    binding="GRPC",
                    grpc_port=unused_tcp_port,
                ):
                    if "task" in event:
                        assert event["task"]["id"] == task_id
                        await run("CancelTask", {"id": task_id}, "HTTP+JSON")
                assert event["statusUpdate"]["status"]["state"] == "TASK_STATE_CANCELED"
        finally:
            gateway.release.set()
        assert events and events[-1]["statusUpdate"]["taskId"] == task_id
        await run("DeleteTaskPushNotificationConfig", ref, "GRPC")
        (empty,) = await run("ListTaskPushNotificationConfigs", {"taskId": task_id})
        assert not empty.get("configs")


async def test_output_modes_only_expose_requested_formats(peer):
    for text in ("files", "world"):
        (event,) = await invoke(
            "SendMessage",
            message({"text": text}, configuration={"acceptedOutputModes": ["image/png"]}),
        )
        assert "artifacts" not in event["task"]
        assert event["task"]["status"]["state"] == "TASK_STATE_FAILED"
    (event,) = await invoke(
        "SendMessage",
        message(
            {"text": "object"},
            configuration={"acceptedOutputModes": ["Application/JSON; charset=utf-8"]},
        ),
    )
    assert event["task"]["artifacts"][0]["parts"][0]["data"]["answer"] == 42
