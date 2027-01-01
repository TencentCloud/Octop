"""Mount one isolated A2A service per owner-issued invitation on the dashboard host."""

from __future__ import annotations

import asyncio
import time
from collections.abc import AsyncIterator
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import dataclass
from typing import Any

from a2a.server.agent_execution import RequestContext
from a2a.server.context import ServerCallContext
from a2a.server.events import EventQueue
from a2a.types import CancelTaskRequest, GetTaskRequest, ListTasksRequest
from fastapi import FastAPI
from google.protobuf.json_format import MessageToDict
from starlette.applications import Starlette
from starlette.responses import Response
from starlette.types import Receive, Scope, Send

from octop.api.a2a import build_a2a_app
from octop.infra.a2a import history, is_remote
from octop.infra.a2a.access import Policy, charge, issue, meter_thread, valid_link
from octop.infra.a2a.dashboard_store import DashboardStore
from octop.infra.a2a.executor import PUBLISHABLE_KINDS, ExpertExecutor
from octop.infra.a2a.peers import load_record, owned, permits, save_record
from octop.infra.a2a.reply import Reply
from octop.infra.errors import ErrorCode, OctopError


class _WebExecutor(ExpertExecutor):
    invitation: str
    revision: str
    policy: Policy
    admission: asyncio.Lock
    preserving = False

    async def close(self) -> None:
        if not self.preserving:
            await super().close()

    async def _chunks(
        self, processor: Any, inbound: Any, thread_id: str, task_id: str
    ) -> AsyncIterator[dict[str, Any]]:
        if self.policy.token_limit or self.policy.budget:
            await asyncio.to_thread(
                meter_thread,
                self.server,
                self.expert_id,
                self.owner_id,
                self.invitation,
                self.revision,
                thread_id,
            )
        async for chunk in super()._chunks(processor, inbound, thread_id, task_id):
            yield chunk

    async def execute(self, context: RequestContext, event_queue: EventQueue) -> None:
        args = (self.server, self.expert_id, self.owner_id, self.invitation, self.revision)
        async with self.admission:
            if not await asyncio.to_thread(charge, *args, admit=True):
                reply = Reply(context, event_queue)
                await reply.start()
                await reply.updater.reject()
                return
            services = self.server.services
            if services:
                await asyncio.to_thread(
                    services.audit_repo.write,
                    actor=str(self.owner_id),
                    action="a2a.receive",
                    target=self.expert_id,
                    payload=self.invitation,
                )
            try:
                await super().execute(context, event_queue)
            finally:
                if self.policy.token_limit or self.policy.budget:
                    await asyncio.to_thread(charge, *args, admit=False)


@dataclass
class Published:
    app: Starlette
    executor: _WebExecutor
    store: DashboardStore
    revision: str
    stack: AsyncExitStack

    async def tasks(self, tid: str | None = None, *, cancel: bool = False) -> list[dict[str, Any]]:
        handler = self.app.state.handler
        context = ServerCallContext()
        if tid:
            if cancel:
                task = await handler.on_cancel_task(CancelTaskRequest(id=tid), context)
            else:
                task = await handler.on_get_task(GetTaskRequest(id=tid), context)
            tasks = [task]
        else:
            result = await handler.on_list_tasks(
                ListTasksRequest(page_size=100, include_artifacts=False), context
            )
            tasks = result.tasks
        return [
            dict(
                MessageToDict(t),
                thread=self.executor.approval_thread(t.id),
                interrupted=self.store.saved.get(t.id, {}).get("interrupted", False),
                paused=self.executor.is_paused(t.id),
                steps=self.store.steps(t.id),
            )
            for t in tasks
            if t
        ]


class Publications:
    def __init__(self, server: Any):
        self.server = server
        self.live: dict[tuple[str, str], Published] = {}
        self.lock = asyncio.Lock()

    @asynccontextmanager
    async def lifespan(self, app: FastAPI) -> AsyncIterator[None]:
        runtime = getattr(self.server, "app_runtime", None)
        if runtime and hasattr(runtime.agent_registry, "remote_peers"):
            runtime.agent_registry.remote_peers.local_app = app
        try:
            yield
        finally:
            for service in list(self.live.values()):
                service.executor.preserving = True
                await service.stack.aclose()
            self.live.clear()

    def _lookup(self, agent: str, key: str) -> tuple[Any, dict[str, Any]] | None:
        services = self.server.services
        if not services:
            return None
        row = services.agent_repo.get(agent)
        if (
            not row
            or not row.user_id
            or not row.enabled
            or row.kind not in PUBLISHABLE_KINDS
            or is_remote(agent)
        ):
            return None
        _, record = load_record(services.repos, row)
        link = record["links"].get(key)
        if (
            not link
            or not valid_link(link)
            or not permits(services.user_repo.get(row.user_id), "experts")
        ):
            return None
        if link.get("recipient_id"):
            recipient = services.user_repo.get(link["recipient_id"])
            if not permits(recipient, "experts") or not permits(recipient, "connector_custom"):
                return None
        return row, link

    def _change(
        self,
        agent: str,
        uid: int,
        key: str,
        action: str,
        url: str,
        label: str,
        skills: list[str],
        policy: Policy,
        pair: bool,
    ) -> dict[str, Any]:
        repos = self.server.services.repos
        row = owned(repos, agent, uid)
        old, record = load_record(repos, row)
        links = record["links"]
        if action != "create" and key not in links:
            raise OctopError(ErrorCode.NOT_FOUND, "Unknown invitation")
        if action == "revoke":
            del links[key]
            result: dict[str, Any] = {}
        else:
            if not row.enabled or row.kind not in PUBLISHABLE_KINDS or is_remote(agent):
                raise OctopError(ErrorCode.FORBIDDEN, "Expert unavailable")
            if action == "create":
                recipient = None
                if policy.recipient:
                    target = repos.user_repo.get_by_username(policy.recipient)
                    if (
                        not permits(target, "connector_custom")
                        or not permits(target, "experts")
                        or target.id == uid
                    ):
                        raise OctopError(ErrorCode.NOT_FOUND, "Recipient unavailable")
                    recipient = target.id
                    record.setdefault("requests", {}).pop(str(target.id), None)
                links[key] = {
                    "label": label,
                    "skills": skills,
                    "url": url,
                    "policy": policy.model_dump(),
                    "recipient_id": recipient,
                    "expires_at": int(time.time()) + policy.days * 86400 if policy.days else 0,
                }
            link = links[key]
            if action == "renew":
                days = link.get("policy", {}).get("days") or 7
                link["expires_at"] = int(time.time()) + days * 86400
                link.pop("renewal", None)
                result = {}
            else:
                if not valid_link(link):
                    raise OctopError(ErrorCode.FORBIDDEN, "Invitation expired")
                secret = issue(
                    link, pair=pair or bool(link.get("recipient_id")), now=int(time.time())
                )
                result = {**link, "id": key, **secret}
                if "code" in secret:
                    result.pop("token", None)
        save_record(repos, row, old, record)
        repos.audit_repo.write(actor=str(uid), action="a2a." + action, target=agent, payload=key)
        return result

    async def change(
        self,
        agent: str,
        uid: int,
        key: str,
        action: str,
        *,
        url: str = "",
        label: str = "",
        skills: list[str] | None = None,
        policy: Policy | None = None,
        pair: bool = False,
    ) -> dict[str, Any]:
        async with self.lock:
            result = await asyncio.to_thread(
                self._change,
                agent,
                uid,
                key,
                action,
                url,
                label,
                skills or [],
                policy or Policy(),
                pair,
            )
            if action == "renew":
                return result
            previous = self.live.pop((agent, key), None)
            if previous:
                await previous.stack.aclose()
            if action in {"rotate", "revoke"}:
                repos = self.server.services.repos
                row = await asyncio.to_thread(owned, repos, agent, uid)
                await asyncio.to_thread(history.store, repos, row, key, "", None)
            return result

    async def service(self, agent: str, key: str, uid: int | None = None) -> Published | None:
        async with self.lock:
            found = await asyncio.to_thread(self._lookup, agent, key)
            previous = self.live.get((agent, key))
            if previous and (not found or previous.revision != found[1]["revision"]):
                self.live.pop((agent, key))
                await previous.stack.aclose()
                previous = None
            if not found or (uid is not None and uid != found[0].user_id):
                return None
            if previous:
                return previous
            row, link = found
            executor = _WebExecutor(self.server, agent, row.user_id, kind=row.kind)
            executor.invitation = key
            executor.revision = link["revision"]
            executor.policy = Policy.model_validate(link.get("policy", {}))
            executor.allowed_tools = executor.policy.ceiling()
            executor.chat_only = executor.policy.mode == "chat"
            executor.admission = asyncio.Lock()
            store = DashboardStore(self.server.services.repos, row, key, link["revision"], executor)
            await store.restore()
            try:
                await executor.publish_skills(tuple(link["skills"]))
            except ValueError:
                # A previously selected skill may have been disabled by its owner.
                return None
            app = build_a2a_app(
                executor,
                name=row.name,
                description=row.description or "",
                base_url=link["url"],
                token=link["token"],
                task_store=store,
            )
            stack = AsyncExitStack()
            await stack.enter_async_context(app.router.lifespan_context(app))
            published = Published(app, executor, store, link["revision"], stack)
            self.live[agent, key] = published
            return published

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await send({"type": "websocket.close", "code": 1008})
            return
        agent, key = scope["path_params"]["agent_id"], scope["path_params"]["key_id"]
        try:
            service = await self.service(agent, key)
        except (ValueError, OctopError):
            service = None
        if not service:
            await Response(status_code=404)(scope, receive, send)
            return
        await service.app(scope, receive, send)
