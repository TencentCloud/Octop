"""Dedicated, opt-in A2A listener. Never mounted on the dashboard."""

from __future__ import annotations

import asyncio
import json
import secrets
import time
from collections import deque
from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Callable
from contextlib import aclosing, asynccontextmanager
from email.utils import formatdate
from typing import Any

import grpc
import httpx
from a2a.server.agent_execution import RequestContext
from a2a.server.agent_execution.simple_request_context_builder import SimpleRequestContextBuilder
from a2a.server.context import ServerCallContext
from a2a.server.events import Event
from a2a.server.request_handlers import DefaultRequestHandler, GrpcHandler
from a2a.server.request_handlers.grpc_handler import DefaultGrpcServerCallContextBuilder
from a2a.server.request_handlers.response_helpers import build_error_response
from a2a.server.routes import create_agent_card_routes, create_rest_routes
from a2a.server.routes.jsonrpc_dispatcher import JsonRpcDispatcher
from a2a.server.tasks import (
    BasePushNotificationSender,
    InMemoryPushNotificationConfigStore,
    InMemoryTaskStore,
)
from a2a.types import (
    AgentCapabilities,
    AgentCard,
    AgentInterface,
    AgentSkill,
    HTTPAuthSecurityScheme,
    SecurityRequirement,
    SecurityScheme,
    SendMessageRequest,
    StreamResponse,
    StringList,
    SubscribeToTaskRequest,
    Task,
    TaskState,
    TaskStatusUpdateEvent,
)
from a2a.types.a2a_pb2_grpc import add_A2AServiceServicer_to_server
from a2a.utils.error_handlers import build_rest_error_payload
from a2a.utils.errors import (
    A2AError,
    ContentTypeNotSupportedError,
    PushNotificationNotSupportedError,
    VersionNotSupportedError,
)
from a2a.utils.push_url_validator import validate_push_notification_url
from google.protobuf.json_format import MessageToDict, ParseDict, ParseError
from starlette.applications import Starlette
from starlette.datastructures import Headers
from starlette.middleware import Middleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route
from starlette.types import ASGIApp, Receive, Scope, Send

from octop import __version__
from octop.infra.a2a import supports_v1
from octop.infra.a2a.executor import ExpertExecutor
from octop.infra.a2a.parts import MEDIA_TYPES, output_modes
from octop.infra.a2a.signing import sign_card


def _authenticated(header: str, token: str) -> bool:
    scheme, _, value = header.partition(" ")
    return scheme.lower() == "bearer" and secrets.compare_digest(value.encode(), token.encode())


def build_webhook_app(
    token: str,
    task_ids: frozenset[str],
    emit: Callable[[str], None],
    notification_token: str | None = None,
) -> Starlette:
    """Receive authenticated notifications for the operator's selected tasks."""
    if not token or not task_ids:
        raise ValueError("Missing webhook credentials or task IDs")
    received: deque[float] = deque()

    async def webhook(request: Request) -> Response:
        if not _authenticated(request.headers.get("authorization", ""), token):
            return Response(status_code=401, headers={"WWW-Authenticate": "Bearer"})
        if notification_token and not secrets.compare_digest(
            request.headers.get("x-a2a-notification-token", "").encode(),
            notification_token.encode(),
        ):
            return Response(status_code=401)
        now = time.monotonic()
        while received and received[0] < now - 1:
            received.popleft()
        if len(received) >= 100:
            return Response(status_code=429, headers={"Retry-After": "1"})
        received.append(now)
        try:
            event = ParseDict(await request.json(), StreamResponse())
        except (ValueError, ParseError, TypeError):
            return Response(status_code=400)
        kind = event.WhichOneof("payload")
        if not kind:
            return Response(status_code=400)
        task_id = event.task.id if kind == "task" else getattr(event, kind).task_id
        if task_id not in task_ids:
            return Response(status_code=404)
        await asyncio.to_thread(emit, json.dumps(MessageToDict(event), ensure_ascii=False))
        return Response(status_code=204)

    return Starlette(routes=[Route("/webhook", webhook, methods=["POST"])])


class _Requests(SimpleRequestContextBuilder):
    def __init__(self, push_enabled: bool) -> None:
        super().__init__()
        self.push_enabled = push_enabled

    async def build(
        self,
        context: ServerCallContext,
        params: SendMessageRequest | None = None,
        task_id: str | None = None,
        context_id: str | None = None,
        task: Task | None = None,
    ) -> RequestContext:
        if params:
            config = params.configuration
            if config.HasField("task_push_notification_config") and not self.push_enabled:
                raise PushNotificationNotSupportedError
            modes = output_modes(config)
            if modes and modes.isdisjoint(MEDIA_TYPES):
                raise ContentTypeNotSupportedError
        return await super().build(context, params, task_id, context_id, task)


class _StreamingHandler(DefaultRequestHandler):
    async def on_message_send_stream(
        self, params: SendMessageRequest, context: ServerCallContext
    ) -> AsyncGenerator[Event, None]:
        async with aclosing(super().on_message_send_stream(params, context)) as stream:
            async for event in stream:
                if (
                    isinstance(event, TaskStatusUpdateEvent)
                    and event.status.state == TaskState.TASK_STATE_AUTH_REQUIRED
                ):
                    # The SDK ends the request stream when execute() returns. Attach
                    # a task subscription before the caller can respond to the prompt.
                    request = SubscribeToTaskRequest(id=event.task_id)
                    async with aclosing(self.on_subscribe_to_task(request, context)) as updates:
                        await anext(updates)  # The initial task is already on this stream.
                        await stream.aclose()
                        yield event
                        async for update in updates:
                            yield update
                    return
                yield event


class _Bearer:
    def __init__(self, app: ASGIApp, authenticate: Callable[[str], Awaitable[bool]]) -> None:
        self.app = app
        self.authenticate = authenticate

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["path"] == "/.well-known/agent-card.json":
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        if not await self.authenticate(headers.get("authorization", "")):
            await Response(status_code=401, headers={"WWW-Authenticate": "Bearer"})(
                scope, receive, send
            )
            return
        error: A2AError | None = None
        rpc = scope["path"] == "/a2a"
        media = headers.get("content-type", "").split(";", 1)[0].strip().lower()
        accepted = {"application/json"} if rpc else {"application/json", "application/a2a+json"}
        if not supports_v1(headers.get("a2a-version", "")):
            error = VersionNotSupportedError()
        elif scope["method"] == "POST" and (media or rpc) and media not in accepted:
            error = ContentTypeNotSupportedError()
        if not error:
            await self.app(scope, receive, send)
            return
        if rpc:
            try:
                body = await Request(scope, receive).json()
            except ValueError:
                body = None
            request_id = body.get("id") if isinstance(body, dict) else None
            if isinstance(request_id, bool) or not isinstance(request_id, str | int):
                request_id = None
            response = JSONResponse(build_error_response(request_id, error))
        else:
            response = JSONResponse(
                build_rest_error_payload(error), status_code=400, media_type="application/a2a+json"
            )
        await response(scope, receive, send)


class _GrpcBearer(grpc.aio.ServerInterceptor):  # type: ignore[misc]  # grpcio has no stubs
    def __init__(self, authenticate: Callable[[str], Awaitable[bool]]) -> None:
        self.authenticate = authenticate

    async def intercept_service(
        self, continuation: Callable[[Any], Awaitable[Any]], handler_call_details: Any
    ) -> Any:
        metadata = dict(handler_call_details.invocation_metadata)
        if await self.authenticate(metadata.get("authorization", "")):
            return await continuation(handler_call_details)

        async def deny(request: bytes, context: Any) -> bytes:
            # Returning a non-OK status avoids retaining the request and server
            # through an abort traceback on each unauthenticated RPC.
            context.set_code(grpc.StatusCode.UNAUTHENTICATED)
            context.set_details("Bearer token required")
            return b""

        if handler_call_details.method.endswith(("/SendStreamingMessage", "/SubscribeToTask")):
            return grpc.unary_stream_rpc_method_handler(deny)
        return grpc.unary_unary_rpc_method_handler(deny)


class _GrpcContext(DefaultGrpcServerCallContextBuilder):
    def build(self, context: Any) -> ServerCallContext:
        version = dict(context.invocation_metadata()).get("a2a-version", "")
        if not supports_v1(version):
            raise VersionNotSupportedError
        return super().build(context)


async def _allowed_push(url: str, targets: tuple[str, ...]) -> bool:
    return (
        url in targets and url.startswith("https://") and await validate_push_notification_url(url)
    )


def build_a2a_app(
    executor: ExpertExecutor,
    *,
    name: str,
    description: str,
    base_url: str,
    token: str,
    task_store: InMemoryTaskStore | None = None,
    grpc_port: int | None = None,
    push_urls: tuple[str, ...] = (),
    signing_key: bytes | None = None,
    grpc_tls: tuple[bytes, bytes] | None = None,
) -> Starlette:
    """Publish one expert with a shared task store across all enabled bindings."""
    if not token or not token.isascii() or not token.isprintable() or " " in token:
        raise ValueError("OCTOP_A2A_SERVER_TOKEN")

    async def authenticate(header: str) -> bool:
        return _authenticated(header, token) and await executor.authorized()

    base = httpx.URL(base_url)
    interfaces = [
        AgentInterface(url=f"{base_url}/a2a", protocol_binding="JSONRPC", protocol_version="1.0"),
        AgentInterface(url=base_url, protocol_binding="HTTP+JSON", protocol_version="1.0"),
    ]
    if grpc_port:
        host = f"[{base.host}]" if ":" in base.host else base.host
        # Production cards use absolute HTTPS URLs. Loopback development
        # uses a native channel target, as in the official Go SDK example.
        target = f"{host}:{grpc_port}"
        if base.scheme == "https":
            target = f"https://{target}"
        interfaces.append(
            AgentInterface(url=target, protocol_binding="GRPC", protocol_version="1.0")
        )
    card = AgentCard(
        name=name,
        description=name,
        version=__version__,
        supported_interfaces=interfaces,
        security_schemes={
            "bearer": SecurityScheme(
                http_auth_security_scheme=HTTPAuthSecurityScheme(scheme="Bearer")
            )
        },
        security_requirements=[SecurityRequirement(schemes={"bearer": StringList()})],
        capabilities=AgentCapabilities(
            streaming=True, push_notifications=bool(push_urls), extended_agent_card=True
        ),
        default_input_modes=MEDIA_TYPES,
        default_output_modes=MEDIA_TYPES,
        skills=[
            AgentSkill(
                id="chat", name=name, description=name, tags=["chat", f"octop/{executor.kind}"]
            )
        ],
    )
    extended = AgentCard()
    extended.CopyFrom(card)
    extended.skills.extend(executor.skills.values())
    extended.description = extended.skills[0].description = description or name
    if signing_key:
        sign_card(card, signing_key)
        sign_card(extended, signing_key)

    async def allowed(url: str) -> bool:
        return await _allowed_push(url, push_urls)

    store = InMemoryPushNotificationConfigStore() if push_urls else None
    http = (
        httpx.AsyncClient(
            trust_env=False,
            follow_redirects=False,
            timeout=10,
            transport=httpx.AsyncHTTPTransport(retries=2, trust_env=False),
            headers={"Content-Type": "application/a2a+json"},
        )
        if store
        else None
    )
    sender = (
        BasePushNotificationSender(http, store, push_url_validator=allowed)
        if http and store
        else None
    )
    handler = _StreamingHandler(
        agent_executor=executor,
        task_store=task_store or InMemoryTaskStore(),
        agent_card=card,
        extended_agent_card=extended,
        request_context_builder=_Requests(bool(push_urls)),
        push_config_store=store,
        push_sender=sender,
        push_url_validator=allowed,
        validate_input_modes=True,
        validate_required_extensions=True,
    )
    dispatcher = JsonRpcDispatcher(handler)

    @asynccontextmanager
    async def lifespan(app: Starlette) -> AsyncIterator[None]:
        rpc = None
        try:
            if grpc_port:
                rpc = grpc.aio.server(
                    interceptors=[_GrpcBearer(authenticate)], options=[("grpc.so_reuseport", 0)]
                )
                add_A2AServiceServicer_to_server(  # type: ignore[no-untyped-call]
                    GrpcHandler(handler, context_builder=_GrpcContext()), rpc
                )
                address = f"127.0.0.1:{grpc_port}"
                if grpc_tls:
                    rpc.add_secure_port(address, grpc.ssl_server_credentials([grpc_tls]))
                else:
                    rpc.add_insecure_port(address)
                await rpc.start()
            yield
        finally:
            if rpc:
                await rpc.stop(1)
            await handler.aclose()
            await executor.close()
            if http:
                await http.aclose()

    modified = formatdate(usegmt=True)
    discovery = create_agent_card_routes(card, cache_control="public, max-age=300")[0]

    async def discover(request: Request) -> Response:
        response: Response = await discovery.endpoint(request)
        response.headers["Last-Modified"] = modified
        return response

    app = Starlette(
        routes=[
            Route(discovery.path, discover, methods=["GET"]),
            Route("/a2a", dispatcher.handle_requests, methods=["POST"]),
            *(r for r in create_rest_routes(handler) if isinstance(r, Route)),
        ],
        middleware=[Middleware(_Bearer, authenticate=authenticate)],
        lifespan=lifespan,
    )
    app.state.handler = handler
    return app
