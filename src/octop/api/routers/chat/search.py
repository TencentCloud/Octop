"""Global thread search REST APIs."""

from __future__ import annotations

import asyncio
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from octop.api.common.agent import require_agent_row
from octop.api.deps import current_user, get_server
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.search.contracts import (
    SEARCH_DEFAULT_CONVERSATION_LIMIT,
    SEARCH_MAX_QUERY_CHARS,
    ConversationHitItem,
    SearchScope,
)

router = APIRouter()


class WarmupBody(BaseModel):
    retry_failed: bool = False
    """Re-queue threads whose last index attempt failed."""

    agent_id: str | None = None
    """When set, authorize and prefer this agent's visible threads."""

    as_user: int | None = Field(default=None, description="Admin impersonation target user id.")


class RecentConversationsResponse(BaseModel):
    items: list[ConversationHitItem]


def _search_service(server: Any) -> Any:
    runtime = getattr(server, "app_runtime", None)
    service = getattr(runtime, "search_service", None) if runtime is not None else None
    if service is None:
        raise OctopError(ErrorCode.NOT_FOUND, "search service is not available")
    return service


async def _run(fn: Any, /, **kwargs: Any) -> Any:
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, lambda: fn(**kwargs))


@router.post("/threads/search/warmup", summary="Activate conversation search indexing")
async def warmup_search(
    body: WarmupBody | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Activate search for the caller and return the current index snapshot.

    Conversation titles and files stay searchable before message indexing finishes.
    """
    payload = body or WarmupBody()
    if payload.agent_id:
        require_agent_row(payload.agent_id, user=user, as_user=payload.as_user, server=server)
    service = _search_service(server)
    snapshot = await _run(
        service.warmup,
        actor_user_id=user.id,
        retry_failed=payload.retry_failed,
        agent_id=payload.agent_id,
        as_user=payload.as_user,
    )
    payload_out: dict[str, Any] = snapshot.to_dict()
    return payload_out


@router.get("/threads/search/status", summary="Conversation search index status")
async def search_status(
    agent_id: str | None = None,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return indexing progress for the caller's visible threads. Files are excluded."""
    if agent_id:
        require_agent_row(agent_id, user=user, as_user=as_user, server=server)
    service = _search_service(server)
    snapshot = await _run(
        service.status,
        actor_user_id=user.id,
        agent_id=agent_id,
        as_user=as_user,
    )
    payload_out: dict[str, Any] = snapshot.to_dict()
    return payload_out


@router.get(
    "/threads/search/recent",
    summary="List recently active visible conversations",
    response_model=RecentConversationsResponse,
)
async def recent_conversations(
    agent_id: str | None = None,
    as_user: int | None = None,
    limit: int = Query(default=8, ge=1, le=20),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return visible conversation titles in ``items``, most recently active first.

    Each item includes the agent name and last activity time. No search index is required.
    """
    if agent_id:
        require_agent_row(agent_id, user=user, as_user=as_user, server=server)
    service = _search_service(server)
    items = await _run(
        service.recent,
        actor_user_id=user.id,
        agent_id=agent_id,
        as_user=as_user,
        limit=limit,
    )
    return {"items": [item.to_dict() for item in items]}


@router.get("/threads/search", summary="Search conversations and files")
async def search_threads(
    q: str = Query(..., min_length=1, max_length=SEARCH_MAX_QUERY_CHARS),
    scope: Literal["conversations", "files"] = "conversations",
    agent_id: str | None = None,
    thread_id: str | None = None,
    as_user: int | None = None,
    cursor: str | None = None,
    limit: int = SEARCH_DEFAULT_CONVERSATION_LIMIT,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Search the caller's visible conversations and files.

    ``scope`` defaults to ``conversations``. Each page returns the selected scope's
    results in ``items``. Pass ``next_cursor`` as ``cursor`` to continue.
    Conversation pages default to 20 hits. Each matching title or message is
    returned separately with its ``role`` and ``agent_name``, including when filtering by
    ``thread_id``. File hits include the producing agent's ``producer_agent_name``. If
    ``cursor_stale`` is true, discard the cursor and reload the first page.
    """
    if agent_id:
        require_agent_row(agent_id, user=user, as_user=as_user, server=server)
    service = _search_service(server)
    search_scope: SearchScope = scope
    result = await _run(
        service.search,
        actor_user_id=user.id,
        query=q,
        scope=search_scope,
        agent_id=agent_id,
        thread_id=thread_id,
        as_user=as_user,
        cursor=cursor,
        limit=limit,
    )
    payload_out: dict[str, Any] = result.to_dict()
    return payload_out
