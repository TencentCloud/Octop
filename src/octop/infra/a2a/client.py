"""A2A v1 client scoped to one explicitly configured peer."""

from __future__ import annotations

import asyncio
import ssl
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import grpc
import httpx
from a2a.client import A2ACardResolver, Client, ClientCallContext, ClientConfig, ClientFactory
from a2a.helpers.proto_helpers import new_text_message
from a2a.types import Role
from a2a.types import a2a_pb2 as pb
from google.protobuf.json_format import MessageToDict, ParseDict

from octop.infra.a2a import supports_v1
from octop.infra.a2a.signing import verify_card
from octop.infra.utils.ssrf_guard import PinnedIPTransport, _resolve_validated_ip

BINDINGS = ("JSONRPC", "HTTP+JSON", "GRPC")
# Only named protocol methods are callable, never arbitrary SDK attributes.
_OPERATIONS = {
    "SendMessage": (pb.SendMessageRequest, "send_message"),
    "SendStreamingMessage": (pb.SendMessageRequest, "send_message"),
    "GetTask": (pb.GetTaskRequest, "get_task"),
    "ListTasks": (pb.ListTasksRequest, "list_tasks"),
    "CancelTask": (pb.CancelTaskRequest, "cancel_task"),
    "SubscribeToTask": (pb.SubscribeToTaskRequest, "subscribe"),
    "CreateTaskPushNotificationConfig": (
        pb.TaskPushNotificationConfig,
        "create_task_push_notification_config",
    ),
    "GetTaskPushNotificationConfig": (
        pb.GetTaskPushNotificationConfigRequest,
        "get_task_push_notification_config",
    ),
    "ListTaskPushNotificationConfigs": (
        pb.ListTaskPushNotificationConfigsRequest,
        "list_task_push_notification_configs",
    ),
    "DeleteTaskPushNotificationConfig": (
        pb.DeleteTaskPushNotificationConfigRequest,
        "delete_task_push_notification_config",
    ),
    "GetExtendedAgentCard": (pb.GetExtendedAgentCardRequest, "get_extended_agent_card"),
}
METHODS = ("GetAgentCard", *_OPERATIONS)


def peer_url(value: str) -> httpx.URL:
    url = httpx.URL(value)
    local = url.host in {"127.0.0.1", "localhost", "::1"}
    if (
        not url.host
        or url.userinfo
        or url.query
        or url.fragment
        or not (url.scheme == "https" or (url.scheme == "http" and local))
    ):
        raise ValueError("A2A URL")
    return url


@asynccontextmanager
async def _connect(
    url: str,
    token: str | None,
    *,
    stream: bool,
    binding: str | None,
    grpc_port: int | None,
    verify_key: bytes | Path | None,
    ca_cert: bytes | None,
    guarded: bool,
    local_app: Any = None,
) -> AsyncIterator[tuple[Client, pb.AgentCard]]:
    base = peer_url(url)
    # Dashboard addresses are supplied by users of a shared server. Keep the
    # validated address fixed for discovery and all subsequent operations.
    pin = await _resolve_validated_ip(str(base)) if guarded and local_app is None else None

    async def check_endpoint(request: httpx.Request) -> None:
        target = request.url
        if target.userinfo or (target.scheme, target.host, target.port) != (
            base.scheme,
            base.host,
            base.port,
        ):
            raise ValueError("A2A origin")

    def channel(target: str) -> grpc.aio.Channel:
        # The peer card cannot grant itself access to a different local port.
        port = grpc_port or base.port or (443 if base.scheme == "https" else 80)
        host = f"[{base.host}]" if ":" in base.host else base.host
        address = f"{host}:{port}"
        if target not in (address, f"dns:///{address}", f"{base.scheme}://{address}"):
            raise ValueError("A2A gRPC origin")
        options = []
        if pin:
            address = f"[{pin}]:{port}" if ":" in pin else f"{pin}:{port}"
            options = [
                ("grpc.ssl_target_name_override", base.host),
                ("grpc.default_authority", base.host),
            ]
        if base.scheme == "https":
            return grpc.aio.secure_channel(
                address, grpc.ssl_channel_credentials(root_certificates=ca_cert), options=options
            )
        return grpc.aio.insecure_channel(address)

    headers = {"A2A-Version": "1.0"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    verify = (
        await asyncio.to_thread(ssl.create_default_context, cadata=ca_cert.decode("ascii"))
        if ca_cert
        else True
    )
    transport: dict[str, Any] = {}
    if local_app is not None:
        transport["transport"] = httpx.ASGITransport(app=local_app)
    elif pin:
        transport["transport"] = PinnedIPTransport(base.raw_host.decode("ascii"), pin)
    async with httpx.AsyncClient(
        verify=verify,
        headers=headers,
        timeout=120,
        follow_redirects=False,
        trust_env=False,
        event_hooks={"request": [check_endpoint]},
        **transport,
    ) as http:
        card = await A2ACardResolver(http, str(base)).get_agent_card()
        if verify_key is not None:
            await verify_card(card, verify_key)
        compatible = [
            i.protocol_binding
            for i in card.supported_interfaces
            if i.protocol_binding in BINDINGS
            and (local_app is None or i.protocol_binding != "GRPC")
            and (not binding or i.protocol_binding == binding)
            and supports_v1(i.protocol_version)
        ]
        if not compatible:
            raise ValueError("No compatible A2A 1.0 interface")
        config = ClientConfig(
            httpx_client=http,
            streaming=stream,
            supported_protocol_bindings=compatible,
            grpc_channel_factory=channel,
        )
        async with ClientFactory(config).create(card) as client:
            yield client, card


async def call(
    url: str,
    token: str | None,
    method: str,
    params: dict[str, Any],
    *,
    binding: str | None = None,
    grpc_port: int | None = None,
    verify_key: bytes | Path | None = None,
    ca_cert: bytes | None = None,
    guarded: bool = False,
    local_app: Any = None,
) -> AsyncIterator[dict[str, Any]]:
    """Run a named A2A operation, taking and returning protobuf JSON objects."""
    if method not in METHODS:
        raise ValueError("Unknown A2A method")
    stream = method in ("SendStreamingMessage", "SubscribeToTask")
    async with _connect(
        url,
        token,
        stream=stream,
        binding=binding,
        grpc_port=grpc_port,
        verify_key=verify_key,
        ca_cert=ca_cert,
        guarded=guarded,
        local_app=local_app,
    ) as (client, card):
        if method == "GetAgentCard":
            yield MessageToDict(card)
            return
        if stream and not card.capabilities.streaming:
            raise ValueError("Streaming not advertised")
        request_type, operation = _OPERATIONS[method]
        request = ParseDict(params, request_type())
        # Tenant belongs to the selected interface. The SDK populates it from
        # the card, but otherwise allows an arbitrary override in the payload.
        request.ClearField("tenant")
        context = ClientCallContext(
            timeout=120, service_parameters={"authorization": f"Bearer {token}"} if token else {}
        )
        invoke = getattr(client, operation)
        if operation in ("send_message", "subscribe"):
            async for event in invoke(request, context=context):
                yield MessageToDict(event)
        else:
            response = await invoke(request, context=context)
            if verify_key is not None and method == "GetExtendedAgentCard":
                await verify_card(response, verify_key)
            result = MessageToDict(response) if response is not None else {}
            if method.startswith("List"):
                result.setdefault("nextPageToken", "")
            yield result


async def send(
    url: str,
    token: str | None,
    text: str,
    *,
    context_id: str | None = None,
    task_id: str | None = None,
    stream: bool = False,
    no_wait: bool = False,
    skill: str | None = None,
    **options: Any,
) -> AsyncIterator[dict[str, Any]]:
    message = new_text_message(text, context_id=context_id, task_id=task_id, role=Role.ROLE_USER)
    method = "SendStreamingMessage" if stream else "SendMessage"
    params: dict[str, Any] = {
        "message": MessageToDict(message),
        "configuration": {"returnImmediately": no_wait},
    }
    if skill is not None:
        params["metadata"] = {"octop.skill": skill}
    async for event in call(url, token, method, params, **options):
        yield event


async def task(
    url: str, token: str | None, task_id: str, *, cancel: bool = False, **options: Any
) -> dict[str, Any]:
    method = "CancelTask" if cancel else "GetTask"
    return [result async for result in call(url, token, method, {"id": task_id}, **options)][0]
