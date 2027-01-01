"""A2A v1 binding equivalence, trust and authorization on real loopback transports."""

from __future__ import annotations

import asyncio
import ssl
import uuid
from contextlib import aclosing
from types import SimpleNamespace
from unittest.mock import AsyncMock

import grpc
import httpx
import pytest
import uvicorn
from a2a.client.errors import AgentCardResolutionError
from a2a.types import a2a_pb2 as pb
from a2a.types.a2a_pb2_grpc import A2AServiceStub
from cryptography.hazmat.primitives.asymmetric import ec
from sse_starlette.sse import AppStatus
from tests.support.a2a import certificate, expert, private_pem

from octop.api.a2a import build_a2a_app
from octop.infra.a2a.client import BINDINGS, METHODS, call

TOKEN = "test-only"
TARGET = "https://receiver.example/webhook"
AUTH = {"Authorization": f"Bearer {TOKEN}", "A2A-Version": "1.0"}
HOST = "127.0.0.1"


def message(text, **fields):
    return {
        "message": {
            "role": "ROLE_USER",
            "messageId": str(uuid.uuid4()),
            "parts": [{"text": text}],
            **fields,
        }
    }


@pytest.fixture
async def listener(tmp_path, unused_tcp_port_factory, monkeypatch, request):
    # Each listener has its own lifetime, but sse-starlette tracks shutdown
    # process-wide if its watcher sees Uvicorn exit during fixture teardown.
    monkeypatch.setattr(AppStatus, "should_exit", False)
    port, rpc_port = unused_tcp_port_factory(), unused_tcp_port_factory()
    base = f"https://{HOST}:{port}"
    key = ec.generate_private_key(ec.SECP256R1())
    cert, pem = certificate(key), private_pem(key)
    crt_path, key_path = tmp_path / "test.crt", tmp_path / "test.key"
    await asyncio.to_thread(crt_path.write_bytes, cert)
    await asyncio.to_thread(key_path.write_bytes, pem)
    executor, gateway, row = expert(kind=getattr(request, "param", "expert"))
    # Only register on a completed task. No notification leaves this process.
    monkeypatch.setattr(
        "octop.api.a2a.validate_push_notification_url", AsyncMock(return_value=True)
    )
    app = build_a2a_app(
        executor,
        name="test",
        description="private",
        base_url=base,
        token=TOKEN,
        grpc_port=rpc_port,
        grpc_tls=(pem, cert),
        push_urls=(TARGET,),
    )
    server = uvicorn.Server(
        uvicorn.Config(
            app,
            host=HOST,
            port=port,
            ssl_certfile=str(crt_path),
            ssl_keyfile=str(key_path),
            log_level="error",
            access_log=False,
            ws="none",
            log_config=None,
            lifespan="on",
            timeout_graceful_shutdown=2,
        )
    )
    serving = asyncio.create_task(server.serve())

    def invoke(binding, method, params):
        return call(base, TOKEN, method, params, binding=binding, grpc_port=rpc_port, ca_cert=cert)

    try:
        async with asyncio.timeout(10):
            while not server.started:
                if serving.done():
                    await serving
                    pytest.fail("listener failed to start")
                await asyncio.sleep(0.01)
        ctx = await asyncio.to_thread(ssl.create_default_context, cadata=cert.decode())
        async with (
            httpx.AsyncClient(verify=ctx, base_url=base, trust_env=False) as http,
            grpc.aio.secure_channel(
                f"{HOST}:{rpc_port}", grpc.ssl_channel_credentials(cert)
            ) as channel,
        ):
            peer = SimpleNamespace(
                base=base,
                http=http,
                grpc=A2AServiceStub(channel),
                port=port,
                rpc_port=rpc_port,
                cert=cert,
                gateway=gateway,
                row=row,
                request=invoke,
            )
            try:
                yield peer
            finally:
                # pytest can retain the fixture result after the event loop closes.
                # Release the stub's references to the native channel before then.
                peer.grpc = None
    finally:
        gateway.release.set()
        server.should_exit = True
        await asyncio.wait_for(serving, 8)


async def test_tls_and_trust(listener):
    for port in (listener.port, listener.rpc_port):
        context = await asyncio.to_thread(ssl.create_default_context, cadata=listener.cert.decode())
        if port == listener.rpc_port:
            context.set_alpn_protocols(["h2"])
        _, writer = await asyncio.open_connection(HOST, port, ssl=context, server_hostname=HOST)
        try:
            tls = writer.get_extra_info("ssl_object")
            assert tls.version() in {"TLSv1.2", "TLSv1.3"}
            assert tls.cipher()[2] >= 128
            assert any(mode in tls.cipher()[0] for mode in ("GCM", "CHACHA20"))
            if port == listener.rpc_port:
                assert tls.selected_alpn_protocol() == "h2"
        finally:
            # Stop the handshake-only probe before gRPC sends HTTP/2 settings.
            writer.transport.abort()
    with pytest.raises(AgentCardResolutionError) as caught:
        await anext(call(listener.base, None, "GetAgentCard", {}))
    assert isinstance(caught.value.__cause__, httpx.ConnectError)
    async with grpc.aio.secure_channel(
        f"{HOST}:{listener.rpc_port}",
        grpc.ssl_channel_credentials(listener.cert),
        options=[("grpc.ssl_target_name_override", "untrusted.example")],
    ) as channel:
        with pytest.raises(grpc.aio.AioRpcError) as error:
            await A2AServiceStub(channel).ListTasks(
                pb.ListTasksRequest(),
                metadata=metadata(AUTH),
                timeout=5,
            )
        assert error.value.code() == grpc.StatusCode.UNAVAILABLE


@pytest.mark.parametrize("binding", BINDINGS)
@pytest.mark.parametrize("listener", ["expert", "managed", "team"], indirect=True)
async def test_binding_operations(listener, binding):
    seen = set()

    def stream(method, params):
        seen.add(method)
        return listener.request(binding, method, params)

    async def one(method, params):
        (result,) = [event async for event in stream(method, params)]
        return result

    public = await one("GetAgentCard", {})
    extended = await one("GetExtendedAgentCard", {})
    assert public["description"] == "test" and extended["description"] == "private"
    for card in (public, extended):
        assert card["skills"][0]["tags"] == ["chat", f"octop/{listener.row.kind}"]
        assert card["capabilities"] == {
            "streaming": True,
            "pushNotifications": True,
            "extendedAgentCard": True,
        }
        assert card["securityRequirements"] == [{"schemes": {"bearer": {}}}]
        assert card["securitySchemes"]["bearer"]["httpAuthSecurityScheme"]["scheme"] == "Bearer"
        assert {i["protocolBinding"] for i in card["supportedInterfaces"]} == {
            "JSONRPC",
            "HTTP+JSON",
            "GRPC",
        }
        assert all(
            i["url"].startswith("https://") and i["protocolVersion"] == "1.0"
            for i in card["supportedInterfaces"]
        )
    task = (await one("SendMessage", message("world")))["task"]
    assert task["status"]["state"] == "TASK_STATE_COMPLETED"
    assert "".join(p["text"] for a in task["artifacts"] for p in a["parts"]) == "hello world"
    tid = task["id"]
    assert (await one("GetTask", {"id": tid}))["artifacts"] == task["artifacts"]
    page = await one("ListTasks", {"contextId": task["contextId"]})
    assert [t["id"] for t in page["tasks"]] == [tid] and page["nextPageToken"] == ""
    ref = {"taskId": tid, "id": "cfg"}
    config = {**ref, "url": TARGET}
    assert (await one("CreateTaskPushNotificationConfig", config))["url"] == TARGET
    assert (await one("GetTaskPushNotificationConfig", ref))["url"] == TARGET
    assert (await one("ListTaskPushNotificationConfigs", {"taskId": tid}))["configs"][0][
        "id"
    ] == "cfg"
    await one("DeleteTaskPushNotificationConfig", ref)
    assert not (await one("ListTaskPushNotificationConfigs", {"taskId": tid})).get("configs")
    async with (
        asyncio.timeout(10),
        aclosing(stream("SendStreamingMessage", message("slow"))) as events,
    ):
        ref = {"id": (await anext(events))["task"]["id"]}
        await listener.gateway.started.wait()
        async with aclosing(stream("SubscribeToTask", ref)) as updates:
            assert (await anext(updates))["task"]["id"] == ref["id"]
            assert (await one("CancelTask", ref))["status"]["state"] == "TASK_STATE_CANCELED"
            for source in (events, updates):
                last = [event async for event in source][-1]["statusUpdate"]
                assert (
                    last["taskId"] == ref["id"] and last["status"]["state"] == "TASK_STATE_CANCELED"
                )
    assert seen == set(METHODS)


@pytest.mark.parametrize("binding", BINDINGS)
@pytest.mark.parametrize("listener", ["expert", "managed", "team"], indirect=True)
async def test_authorization_stream(listener, binding):
    def request(method, params):
        return listener.request(binding, method, params)

    async def follow(text):
        params = message(text, taskId=tid, contextId=task["contextId"])
        (response,) = [e async for e in request("SendMessage", params)]
        assert response["task"]["id"] == tid
        return response["task"]["status"]["state"]

    async with (
        asyncio.timeout(12),
        aclosing(request("SendStreamingMessage", message("guard"))) as events,
    ):
        task = (await anext(events))["task"]
        tid = task["id"]
        async for event in events:
            update = event.get("statusUpdate")
            if update and update["status"]["state"] == "TASK_STATE_AUTH_REQUIRED":
                assert update["taskId"] == tid
                assert "Octop" in update["status"]["message"]["parts"][0]["text"]
                assert "private" not in str(update)
                break
        else:
            pytest.fail("missing authorization request")
        assert await follow("yes") == "TASK_STATE_AUTH_REQUIRED"
        assert len(listener.gateway.messages) == 1
        # Only the owner's separate approval channel can release the tool.
        listener.gateway.hitl_coordinator.owned_tool_approval.return_value = None
        assert await follow("continue") == "TASK_STATE_COMPLETED"
        rest = [e async for e in events]
        assert any("artifactUpdate" in e for e in rest)
        assert rest[-1]["statusUpdate"]["taskId"] == tid
        assert rest[-1]["statusUpdate"]["status"]["state"] == "TASK_STATE_COMPLETED"


async def rpc(http, method, params, headers=AUTH):
    return await http.post(
        "/a2a",
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params},
        headers=headers,
    )


def metadata(headers):
    return tuple((k.lower(), v) for k, v in headers.items())


@pytest.mark.parametrize("listener", ["expert", "managed", "team"], indirect=True)
async def test_authentication_and_owner_on_every_operation(listener):
    endpoints = {
        "SendMessage": ("POST", "/message:send"),
        "SendStreamingMessage": ("POST", "/message:stream"),
        "ListTasks": ("GET", "/tasks"),
        "GetTask": ("GET", "/tasks/example"),
        "CancelTask": ("POST", "/tasks/example:cancel"),
        "SubscribeToTask": ("GET", "/tasks/example:subscribe"),
        "CreateTaskPushNotificationConfig": ("POST", "/tasks/example/pushNotificationConfigs"),
        "GetTaskPushNotificationConfig": ("GET", "/tasks/example/pushNotificationConfigs/cfg"),
        "ListTaskPushNotificationConfigs": ("GET", "/tasks/example/pushNotificationConfigs"),
        "DeleteTaskPushNotificationConfig": (
            "DELETE",
            "/tasks/example/pushNotificationConfigs/cfg",
        ),
        "GetExtendedAgentCard": ("GET", "/extendedAgentCard"),
    }
    ops = pb.DESCRIPTOR.services_by_name["A2AService"].methods
    assert {op.name for op in ops} == set(endpoints) == set(METHODS) - {"GetAgentCard"}
    for authorization in ("", "Bearer invalid", AUTH["Authorization"]):
        if authorization == AUTH["Authorization"]:
            listener.row.user_id += 1  # Valid credential, revoked expert ownership.
        headers = {"A2A-Version": "1.0"}
        if authorization:
            headers["Authorization"] = authorization
        for op in ops:
            verb, path = endpoints[op.name]
            rest = await listener.http.request(verb, path, headers=headers)
            jsonrpc = await rpc(listener.http, op.name, {}, headers)
            for response in (rest, jsonrpc):
                assert response.status_code == 401 and response.content == b""
                assert response.headers["www-authenticate"] == "Bearer"
            with pytest.raises(grpc.aio.AioRpcError) as error:
                operation = getattr(listener.grpc, op.name)
                result = operation(
                    getattr(pb, op.input_type.name)(), metadata=metadata(headers), timeout=5
                )
                if op.server_streaming:
                    await result.read()
                else:
                    await result
            assert error.value.code() == grpc.StatusCode.UNAUTHENTICATED
    assert not listener.gateway.messages


async def test_version_and_error_equivalence(listener):
    for version, supported in (
        ("1.0", True),
        ("1.0.9", True),
        ("1.1", False),
        ("2.0", False),
        ("1.0.x", False),
        (None, False),
    ):
        headers = {"Authorization": AUTH["Authorization"]}
        if version:
            headers["A2A-Version"] = version
        # An unknown resource distinguishes successful negotiation from rejection.
        rest = await listener.http.get("/tasks/unknown", headers=headers)
        jsonrpc = await rpc(listener.http, "GetTask", {"id": "unknown"}, headers)
        assert rest.status_code == (404 if supported else 400)
        assert ("TASK_NOT_FOUND" if supported else "VERSION_NOT_SUPPORTED") in rest.text
        assert jsonrpc.json()["error"]["code"] == (-32001 if supported else -32009)
        with pytest.raises(grpc.aio.AioRpcError) as error:
            await listener.grpc.GetTask(
                pb.GetTaskRequest(id="unknown"), metadata=metadata(headers), timeout=5
            )
        assert error.value.code() == (
            grpc.StatusCode.NOT_FOUND if supported else grpc.StatusCode.FAILED_PRECONDITION
        )


async def test_owner_isolation(listener):
    # One expert / principal per listener. The same context label must never
    # grant visibility into another expert's thread, task, or callback.
    other, gateway, _ = expert(owner_id=8)
    base = "https://other.example"
    app = build_a2a_app(
        other, name="other", description="other", base_url=base, token="other", push_urls=(TARGET,)
    )
    headers = {**AUTH, "Authorization": "Bearer other"}
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=base) as client,
    ):

        async def other_call(method, params):
            return (await rpc(client, method, params, headers)).raise_for_status().json()

        first = (
            await rpc(listener.http, "SendMessage", message("private value", contextId="shared"))
        ).json()["result"]["task"]
        tid = first["id"]
        config = {"id": "cfg", "taskId": tid, "url": TARGET}
        assert (
            "result"
            in (await rpc(listener.http, "CreateTaskPushNotificationConfig", config)).json()
        )
        assert (await rpc(client, "GetTask", {"id": tid})).status_code == 401
        second = (await other_call("SendMessage", message("other", contextId="shared")))["result"][
            "task"
        ]
        page = (await other_call("ListTasks", {"contextId": "shared"}))["result"]
        assert [t["id"] for t in page["tasks"]] == [second["id"]]
        assert set(gateway.threads).isdisjoint(listener.gateway.threads)
        for method in (
            "GetTask",
            "CancelTask",
            "SubscribeToTask",
            "GetTaskPushNotificationConfig",
            "ListTaskPushNotificationConfigs",
            "DeleteTaskPushNotificationConfig",
        ):

            async def probe(task_id, method=method):
                params = {"id": task_id}
                if "PushNotification" in method:
                    params = {"taskId": task_id}
                    if not method.startswith("List"):
                        params["id"] = "cfg"
                return await other_call(method, params)

            response = await probe(tid)
            assert response == await probe(str(uuid.uuid4()))
            assert "private value" not in str(response) and TARGET not in str(response)
            if "PushNotification" not in method:
                assert response["error"]["code"] == -32001
        assert (
            await rpc(listener.http, "GetTaskPushNotificationConfig", {"taskId": tid, "id": "cfg"})
        ).json()["result"]["url"] == TARGET


@pytest.mark.parametrize("binding", BINDINGS)
@pytest.mark.parametrize("tenant", ["", "tenant-a"])
async def test_tenant_and_version_from_selected_interface(monkeypatch, binding, tenant):
    """Observe every outbound operation before the server can normalize it."""
    import json

    from a2a.types import a2a_pb2_grpc
    from google.protobuf.json_format import MessageToDict

    class Captured(Exception):
        pass

    base = "https://peer.example"
    card = {
        "name": "peer",
        "description": "peer",
        "version": "1",
        "capabilities": {"streaming": True, "pushNotifications": True, "extendedAgentCard": True},
        "defaultInputModes": ["text/plain"],
        "defaultOutputModes": ["text/plain"],
        "skills": [],
        "supportedInterfaces": [
            {
                "url": base,
                "protocolBinding": "JSONRPC",
                "protocolVersion": "2.0",
                "tenant": "irrelevant",
            },
            {
                "url": base + (":443" if binding == "GRPC" else ""),
                "protocolBinding": binding,
                "protocolVersion": "1.0.7",
                "tenant": tenant,
            },
        ],
    }

    def capture_grpc(request, *, metadata, **kwargs):
        assert dict(metadata)["a2a-version"] == "1.0"
        assert MessageToDict(request).get("tenant") == (tenant or None)
        raise Captured

    async def capture_http(request):
        assert request.headers["A2A-Version"] == "1.0"
        if request.url.path == "/.well-known/agent-card.json":
            return httpx.Response(200, json=card)
        if binding == "JSONRPC":
            assert json.loads(request.content)["params"].get("tenant") == (tenant or None)
        else:
            assert binding == "HTTP+JSON"
            assert request.url.path.startswith("/tenant-a/") == bool(tenant)
            assert "other" not in str(request.url)
            if request.content:
                assert json.loads(request.content).get("tenant") in (None, tenant)
        raise Captured

    original = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda **kwargs: original(transport=httpx.MockTransport(capture_http), **kwargs),
    )
    stub = SimpleNamespace(**dict.fromkeys(METHODS[1:], capture_grpc))
    monkeypatch.setattr(a2a_pb2_grpc, "A2AServiceStub", lambda channel: stub)
    for method in METHODS[1:]:
        params = {"tenant": "other"}
        if method.startswith("Send"):
            params.update(message("hello"))
        elif method == "CreateTaskPushNotificationConfig":
            params.update(taskId="task", id="cfg", url=TARGET)
        elif "PushNotification" in method:
            params.update(taskId="task")
            if not method.startswith("List"):
                params.update(id="cfg")
        elif method not in {"ListTasks", "GetExtendedAgentCard"}:
            params.update(id="task")
        with pytest.raises(Captured):
            await anext(call(base, TOKEN, method, params, binding=binding))
