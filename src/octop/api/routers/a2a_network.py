"""Opt-in discovery, access requests, and owner-controlled peer maintenance."""

from __future__ import annotations

import asyncio
import re
import secrets
import time
from typing import Any, Literal
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from octop.api.deps import get_server, require_permission
from octop.infra.a2a import is_remote
from octop.infra.a2a.access import valid_link
from octop.infra.a2a.executor import PUBLISHABLE_KINDS
from octop.infra.a2a.peers import discover, load_record, owned, peer_config, permits, save_record
from octop.infra.utils.ssrf_guard import safe_request

experts = require_permission("experts")
connectors = require_permission("connector_custom")
router = APIRouter(dependencies=[Depends(experts)])
public = APIRouter()


class Listing(BaseModel):
    listed: bool
    description: str = Field("", max_length=350)


class Entry(BaseModel):
    agent_id: str
    name: str
    description: str
    owner: str
    requested: bool


def _catalog(repos: Any, uid: int) -> list[Entry]:
    result = []
    for row in repos.agent_repo.list_all(include_disabled=False):
        if (
            row.user_id == uid
            or not row.user_id
            or row.kind not in PUBLISHABLE_KINDS
            or is_remote(row.agent_id)
        ):
            continue
        _, record = load_record(repos, row)
        if record.get("listed"):
            owner = repos.user_repo.get(row.user_id)
            if permits(owner, "experts"):
                result.append(
                    Entry(
                        agent_id=row.agent_id,
                        name=row.name,
                        description=record.get("summary", ""),
                        owner=owner.display_name or owner.username,
                        requested=str(uid) in record.get("requests", {}),
                    )
                )
    return result


@router.get("/catalog", summary="Browse experts explicitly listed by colleagues")
async def catalog(
    user: Any = Depends(connectors), server: Any = Depends(get_server)
) -> list[Entry]:
    return await asyncio.to_thread(_catalog, server.services.repos, user.id)


def _listing(repos: Any, agent: str, user: Any, listing: Listing | None) -> None:
    row = owned(repos, agent, user.id) if listing else repos.agent_repo.get(agent)
    if not row or row.kind not in PUBLISHABLE_KINDS or is_remote(agent):
        raise HTTPException(404)
    old, data = load_record(repos, row)
    if listing:
        data.update(listed=listing.listed, summary=listing.description.strip())
    else:
        if (
            not data.get("listed")
            or not row.enabled
            or row.user_id == user.id
            or not permits(repos.user_repo.get(row.user_id), "experts")
        ):
            raise HTTPException(404)
        data.setdefault("requests", {})[str(user.id)] = user.username
    save_record(repos, row, old, data)
    repos.audit_repo.write(
        actor=str(user.id), action="a2a.listing" if listing else "a2a.request", target=agent
    )


@router.put("/catalog/{agent}", summary="Opt in to the local expert directory")
async def publish_entry(
    agent: str, body: Listing, user: Any = Depends(experts), server: Any = Depends(get_server)
) -> dict[str, bool]:
    await asyncio.to_thread(_listing, server.services.repos, agent, user, body)
    return {"ok": True}


@router.post("/catalog/{agent}/access", summary="Request access from the expert owner")
async def ask(
    agent: str, user: Any = Depends(connectors), server: Any = Depends(get_server)
) -> dict[str, bool]:
    await asyncio.to_thread(_listing, server.services.repos, agent, user, None)
    return {"ok": True}


@router.delete("/catalog/{agent}/access/{username}", summary="Dismiss an access request")
async def dismiss(
    agent: str, username: str, user: Any = Depends(experts), server: Any = Depends(get_server)
) -> dict[str, bool]:
    def remove() -> None:
        repos = server.services.repos
        row = owned(repos, agent, user.id)
        old, data = load_record(repos, row)
        data["requests"] = {k: v for k, v in data.get("requests", {}).items() if v != username}
        save_record(repos, row, old, data)

    await asyncio.to_thread(remove)
    return {"ok": True}


class Preferences(BaseModel):
    favorite: bool | None = None
    source: Literal["friend", "partner", "third_party"] | None = None
    watch: bool | None = None


def update_peer(repos: Any, agent: str, uid: int, changes: dict[str, Any]) -> None:
    row = owned(repos, agent, uid)
    old, data = load_record(repos, row)
    if "peer" not in data:
        raise HTTPException(404)
    if data["peer"].get("local"):
        changes.pop("source", None)
    data["peer"].update(changes)
    save_record(repos, row, old, data)


@router.patch("/peers/{agent}", summary="Save a favorite, source or availability reminder")
async def preferences(
    agent: str,
    body: Preferences,
    user: Any = Depends(connectors),
    server: Any = Depends(get_server),
) -> dict[str, bool]:
    await asyncio.to_thread(
        update_peer, server.services.repos, agent, user.id, body.model_dump(exclude_none=True)
    )
    return {"ok": True}


async def probe(server: Any, agent: str, uid: int) -> dict[str, Any]:
    repos = server.services.repos
    peer = await asyncio.to_thread(peer_config, repos, agent, uid)
    start = time.monotonic()
    state = "online"
    try:
        runtime = server.app_runtime.agent_registry.remote_peers
        async with asyncio.timeout(7):
            card = await discover(peer["url"], peer["token"], local_app=runtime.transport(peer))
        if not card["verified"]:
            state = "public"
    except Exception:
        state = "expired" if not valid_link(peer) else "offline"
        if state == "offline" and peer["token"]:
            try:
                async with asyncio.timeout(4):
                    await discover(peer["url"], None, local_app=runtime.transport(peer))
                state = "auth"
            except PermissionError:
                state = "auth"
            except Exception:
                pass
    changes = {
        "last_check": int(time.time()),
        "latency_ms": int(1000 * (time.monotonic() - start))
        if state in {"online", "public"}
        else None,
        "status": state,
    }
    if state in {"online", "public"}:
        changes["watch"] = False
    await asyncio.to_thread(update_peer, repos, agent, uid, changes)
    return changes


@router.post("/peers/{agent}/probe", summary="Check connectivity without running a model")
async def health(
    agent: str, user: Any = Depends(connectors), server: Any = Depends(get_server)
) -> dict[str, Any]:
    return await probe(server, agent, user.id)


class Control(BaseModel):
    action: Literal["renew", "pause", "resume"]
    task_id: str | None = None


def _verify(repos: Any, agent: str, key: str, auth: str, renew: bool) -> None:
    row = repos.agent_repo.get(agent)
    if not row or not row.enabled:
        raise HTTPException(404)
    old, data = load_record(repos, row)
    link = data["links"].get(key)
    if (
        not link
        or not auth.isascii()
        or not secrets.compare_digest("Bearer " + link["token"], auth)
    ):
        raise HTTPException(403)
    if renew:
        link["renewal"] = True
        save_record(repos, row, old, data)


@public.post("/a2a/{agent}/{key}/control", include_in_schema=False)
async def control(
    agent: str, key: str, body: Control, request: Request, server: Any = Depends(get_server)
) -> dict[str, bool]:
    await asyncio.to_thread(
        _verify,
        server.services.repos,
        agent,
        key,
        request.headers.get("authorization", ""),
        body.action == "renew",
    )
    if body.action != "renew":
        service = await request.app.state.publications.service(agent, key)
        if not service or not body.task_id:
            raise HTTPException(404)
        if body.task_id not in service.store.saved:
            raise HTTPException(404)
        (doc,) = await service.tasks(body.task_id)
        if doc["status"]["state"] not in ("TASK_STATE_WORKING", "TASK_STATE_SUBMITTED"):
            raise HTTPException(409)
        service.executor.pause(body.task_id, body.action == "pause")
    return {"ok": True}


async def remote_control(server: Any, agent: str, uid: int, body: Control) -> None:
    peer = await asyncio.to_thread(peer_config, server.services.repos, agent, uid)
    if not peer["token"] or not re.fullmatch(
        r"/a2a/[A-Za-z0-9_-]+/[a-f0-9]{32}", urlsplit(peer["url"]).path
    ):
        raise HTTPException(400, "a2a_unsupported")
    runtime = server.app_runtime.agent_registry.remote_peers
    await runtime.restore(agent, uid)
    if body.action != "renew" and body.task_id not in runtime.tasks.get(agent, {}):
        raise HTTPException(404)
    headers = {"Authorization": "Bearer " + peer["token"]}
    url = peer["url"] + "/control"
    try:
        if peer.get("local"):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=runtime.transport(peer))
            ) as client:
                res = await client.post(url, json=body.model_dump(), headers=headers)
        else:
            res = await safe_request("POST", url, json=body.model_dump(), headers=headers)
        res.raise_for_status()
    except Exception:
        raise HTTPException(502, "a2a_failed") from None


@router.post("/peers/{agent}/renew", summary="Ask an Octop owner to extend an invitation")
async def renew(
    agent: str, user: Any = Depends(connectors), server: Any = Depends(get_server)
) -> dict[str, bool]:
    await remote_control(server, agent, user.id, Control(action="renew"))
    return {"ok": True}
