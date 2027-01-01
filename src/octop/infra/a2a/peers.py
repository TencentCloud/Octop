"""Owner-scoped A2A connections and outbound turns for chat and team dispatch."""

from __future__ import annotations

import asyncio
import json
import time
from collections import OrderedDict
from typing import TYPE_CHECKING, Any

from octop.infra.a2a import history
from octop.infra.a2a.client import call, peer_url, send, task
from octop.infra.crypto.fernet import PURPOSE_CONNECTOR, decrypt_json, encrypt_json
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.identity import User
from octop.infra.users.permissions import user_has_permission

if TYPE_CHECKING:
    from octop.infra.db.services import RepoBundle

ACTIVE = {"TASK_STATE_SUBMITTED", "TASK_STATE_WORKING"}
PAUSED = {"TASK_STATE_INPUT_REQUIRED", "TASK_STATE_AUTH_REQUIRED"}


def settings_key(row_id: int) -> str:
    return f"a2a.{row_id}"


def load_record(repos: RepoBundle, row: Any) -> tuple[str | None, dict[str, Any]]:
    raw = repos.settings_repo.get(settings_key(row.id))
    if raw:
        data = decrypt_json(repos.secret_repo, PURPOSE_CONNECTOR, raw.encode("ascii"))
        if (
            data["owner"] == row.user_id
            and data["agent"] == row.agent_id
            and data["kind"] == row.kind
        ):
            return raw, data
    return raw, {"owner": row.user_id, "agent": row.agent_id, "kind": row.kind, "links": {}}


def save_record(repos: RepoBundle, row: Any, old: str | None, data: dict[str, Any]) -> None:
    sealed = encrypt_json(repos.secret_repo, PURPOSE_CONNECTOR, data).decode("ascii")
    if not repos.settings_repo.compare_and_set(settings_key(row.id), old, sealed):
        raise OctopError(ErrorCode.FORBIDDEN, "Concurrent update", status=409)


def owned(repos: RepoBundle, agent_id: str, uid: int) -> Any:
    row = repos.agent_repo.get(agent_id)
    if not row or row.user_id != uid:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, "Expert not found")
    return row


def permits(user: Any, permission: str) -> bool:
    if not user or user.disabled:
        return False
    identity = User(
        user.id, user.username, user.role, user.display_name, permissions=user.permissions
    )
    return user_has_permission(identity, permission)


def peer_config(repos: RepoBundle, agent_id: str, uid: int) -> dict[str, Any]:
    row = owned(repos, agent_id, uid)
    user = repos.user_repo.get(uid)
    _, data = load_record(repos, row)
    if not (
        row.enabled
        and permits(user, "experts")
        and permits(user, "connector_custom")
        and data.get("peer")
    ):
        raise OctopError(ErrorCode.FORBIDDEN, "Peer unavailable")
    return dict(data["peer"])


def endpoint(address: str) -> str:
    url = address.strip().rstrip("/").removesuffix("/.well-known/agent-card.json").rstrip("/")
    if "://" not in url:
        url = "https://" + url
    return str(peer_url(url)).rstrip("/")


async def discover(url: str, token: str | None, *, local_app: Any = None) -> dict[str, Any]:
    async with asyncio.timeout(15):
        (card,) = [
            r async for r in call(url, token, "GetAgentCard", {}, guarded=True, local_app=local_app)
        ]
        if card.get("securityRequirements") and not token:
            raise PermissionError
        if token and card.get("capabilities", {}).get("extendedAgentCard"):
            (card,) = [
                r
                async for r in call(
                    url, token, "GetExtendedAgentCard", {}, guarded=True, local_app=local_app
                )
            ]
    if not str(card.get("name", "")).strip():
        raise ValueError("Missing peer name")
    return {
        "name": card["name"][:80],
        "description": card.get("description", "")[:500],
        "skills": [
            {"name": s.get("name", "")[:120], "id": s.get("id", "")[:200]}
            for s in card.get("skills", [])[:60]
        ],
        "verified": bool(token and card.get("capabilities", {}).get("extendedAgentCard")),
    }


def message_text(messages: Any) -> str:
    """Pass only the latest user text. Never serialize history or tool arguments."""
    if isinstance(messages, str):
        return messages
    if not messages:
        raise ValueError("Empty request")
    msg = messages[-1]
    if isinstance(msg, dict):
        if msg.get("role") not in {"user", "human"}:
            raise ValueError("Expected user text")
        content = msg.get("content")
    else:
        if getattr(msg, "type", None) != "human":
            raise ValueError("Expected user text")
        content = msg.content
    if isinstance(content, list) and all(
        isinstance(p, dict) and p.get("type") == "text" for p in content
    ):
        content = "\n".join(p["text"] for p in content)
    if not isinstance(content, str) or not content.strip():
        raise ValueError("Text required")
    return content


def output_text(doc: dict[str, Any]) -> str:
    groups = (
        [doc.get("message", {})]
        + doc.get("artifacts", [])
        + [doc.get("status", {}).get("message", {})]
    )
    parts = [p for group in groups for p in group.get("parts", [])]
    return "\n".join(
        p.get("text") or json.dumps(p["data"], ensure_ascii=False)
        for p in parts
        if p.get("text") or "data" in p
    )


class RemotePeers:
    """Remember task and context handles only within the original connection."""

    def __init__(self, repos: RepoBundle):
        self.repos = repos
        self.tasks: dict[str, OrderedDict[str, dict[str, Any]]] = {}
        self.threads: dict[tuple[str, str], tuple[str | None, str | None]] = {}
        self.running: dict[tuple[str, str], asyncio.Task[Any]] = {}

        self.local_app: Any = None
        self._restored: dict[str, tuple[Any, str]] = {}
        self._lock = asyncio.Lock()

    async def restore(self, agent: str, uid: int) -> None:
        async with self._lock:
            prior = self._restored.get(agent)
            if prior and prior[0].user_id == uid:
                return
            row = await asyncio.to_thread(owned, self.repos, agent, uid)
            _, data = await asyncio.to_thread(load_record, self.repos, row)
            if "peer" not in data:
                raise OctopError(ErrorCode.NOT_FOUND, "Unknown connection")
            revision = data["peer"].get("revision", "legacy")
            doc = await asyncio.to_thread(history.snapshot, self.repos, row, "remote", revision)
            self.tasks[agent] = OrderedDict((job["id"], job) for job in doc.get("tasks", []))
            for thread, ctx, tid in doc.get("threads", []):
                self.threads[agent, thread] = (ctx, tid)
            self._restored[agent] = (row, revision)

    async def persist(self, agent: str) -> None:
        async with self._lock:
            if agent not in self._restored:
                return
            row, revision = self._restored[agent]
            data = {
                "tasks": list(self.tasks.get(agent, {}).values()),
                "threads": [[t, *v] for (a, t), v in self.threads.items() if a == agent][-100:],
            }
            await asyncio.to_thread(history.store, self.repos, row, "remote", revision, data)

    def _mark_use(self, agent: str, uid: int) -> None:
        row = owned(self.repos, agent, uid)
        old, data = load_record(self.repos, row)
        if "peer" in data:
            data["peer"].update(last_used=int(time.time()), status="online")
            save_record(self.repos, row, old, data)

    def transport(self, peer: dict[str, Any]) -> Any:
        if not peer.get("local"):
            return None
        if self.local_app is None:
            raise ValueError("Local routing unavailable")
        return self.local_app

    def forget(self, agent: str) -> None:
        self._restored.pop(agent, None)
        self.tasks.pop(agent, None)
        for key in list(self.threads):
            if key[0] == agent:
                self.threads.pop(key, None)
        for key, worker in list(self.running.items()):
            if key[0] == agent:
                worker.cancel()

    def _remember(self, agent: str, doc: dict[str, Any]) -> None:
        items = self.tasks.setdefault(agent, OrderedDict())
        tid = doc["id"]
        if tid in items and items[tid]["status"]["state"] not in ACTIVE | PAUSED:
            return
        if tid in items:
            doc.setdefault("input", items[tid].get("input", ""))
        meta = doc.get("metadata", {})
        if isinstance(meta, dict):
            doc["interrupted"] = meta.get("octop.interrupted") is True
            doc["paused"] = meta.get("octop.paused") is True
            steps = meta.get("octop.steps", [])
            if isinstance(steps, list):
                doc["steps"] = [
                    {
                        "name": str(step.get("name", ""))[:80],
                        "state": str(step.get("state", ""))[:32],
                        "remote": bool(step.get("remote")),
                    }
                    for step in steps[:100]
                    if isinstance(step, dict)
                ]
        items[tid] = doc
        items.move_to_end(tid)
        if len(items) > 100:
            items.popitem(last=False)
        for key, (ctx, existing) in list(self.threads.items()):
            if (
                key[0] == agent
                and existing == tid
                and doc["status"]["state"] not in ACTIVE | PAUSED
            ):
                self.threads[key] = (ctx, None)

    async def query(
        self, agent: str, uid: int, tid: str, *, cancel: bool = False
    ) -> dict[str, Any]:
        peer = await asyncio.to_thread(peer_config, self.repos, agent, uid)
        await self.restore(agent, uid)
        if tid not in self.tasks.get(agent, {}):
            raise OctopError(ErrorCode.NOT_FOUND, "Unknown task")
        saved = self.tasks[agent][tid]
        if not cancel and saved["status"]["state"] not in ACTIVE | PAUSED:
            return saved
        doc = await task(
            peer["url"],
            peer["token"],
            tid,
            guarded=True,
            cancel=cancel,
            local_app=self.transport(peer),
        )
        if doc.get("id") != tid:
            raise ValueError("Mismatched task")
        self._remember(agent, doc)
        await self.persist(agent)
        return doc

    async def submit(
        self,
        agent: str,
        uid: int,
        text: str,
        *,
        context_id: str | None = None,
        task_id: str | None = None,
        skill: str | None = None,
    ) -> dict[str, Any]:
        peer = await asyncio.to_thread(peer_config, self.repos, agent, uid)
        await self.restore(agent, uid)
        if task_id:
            current = self.tasks[agent].get(task_id) if agent in self.tasks else None
            if not current or current["status"]["state"] not in PAUSED:
                raise OctopError(ErrorCode.NOT_FOUND, "Unknown task")
            context_id = current.get("contextId")
        (result,) = [
            r
            async for r in send(
                peer["url"],
                peer["token"],
                text,
                context_id=context_id,
                task_id=task_id,
                skill=skill,
                guarded=True,
                no_wait=True,
                local_app=self.transport(peer),
            )
        ]
        if "task" in result:
            doc = dict(result["task"])
            if task_id and doc.get("id") != task_id:
                raise ValueError("Mismatched task")
            doc["input"] = text
            self._remember(agent, doc)
            await self.persist(agent)
        else:
            doc = result
        from contextlib import suppress

        with suppress(OctopError):
            await asyncio.to_thread(self._mark_use, agent, uid)
        await asyncio.to_thread(
            self.repos.audit_repo.write, actor=str(uid), action="a2a.send", target=agent
        )
        return doc

    async def turn(self, agent: str, request: dict[str, Any]) -> str:
        key = (agent, str(request.get("thread_id") or ""))
        uid = int(request["user"])
        await self.restore(agent, uid)
        context_id, tid = self.threads.get(key, (None, None))
        # The previous worker may have exited before seeing the final update.
        if tid and self.tasks[agent].get(tid, {}).get("status", {}).get("state") in ACTIVE:
            await self.query(agent, uid, tid)
            context_id, tid = self.threads.get(key, (None, None))
        worker = asyncio.current_task()
        if worker and key[1]:
            self.running[key] = worker
        try:
            doc = await self.submit(
                agent, uid, message_text(request["messages"]), context_id=context_id, task_id=tid
            )
            tid = doc.get("id")
            if tid and key[1]:
                self.threads[key] = (doc.get("contextId"), tid)
                await self.persist(agent)
            async with asyncio.timeout(600):
                while tid and doc["status"]["state"] in ACTIVE:
                    await asyncio.sleep(1)
                    doc = await self.query(agent, uid, tid)
            state = doc.get("status", {}).get("state")
            if key[1]:
                self.threads[key] = (
                    doc.get("contextId") or doc.get("message", {}).get("contextId"),
                    tid if state in PAUSED else None,
                )
                await self.persist(agent)
            if state and state not in PAUSED | {"TASK_STATE_COMPLETED"}:
                raise ValueError("Peer task failed")
            return output_text(doc) or str(state or "")
        except (asyncio.CancelledError, TimeoutError):
            if tid and tid in self.tasks.get(agent, {}):
                from contextlib import suppress

                with suppress(Exception):
                    await asyncio.wait_for(self.query(agent, uid, tid, cancel=True), 5)
            raise
        finally:
            if self.running.get(key) is worker:
                self.running.pop(key, None)
