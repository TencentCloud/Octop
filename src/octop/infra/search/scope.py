"""Unified search visibility for warmup, status, query, and history/around."""

from __future__ import annotations

from typing import Any

from octop.infra.errors import ErrorCode, OctopError
from octop.infra.search.contracts import SearchScopeFilter
from octop.infra.users.groups import expert_visible_to
from octop.infra.users.identity import Role, User


def _user_from_row(row: Any) -> User:
    return User(
        id=int(row.id),
        username=str(row.username),
        role=str(row.role),
        display_name=getattr(row, "display_name", None),
        locale=str(getattr(row, "locale", "zh") or "zh"),
        permissions=list(getattr(row, "permissions", []) or []),
    )


def load_actor_user(services: Any, actor_user_id: int) -> User:
    row = services.repos.user_repo.get(actor_user_id)
    if row is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"user {actor_user_id} not found")
    return _user_from_row(row)


def _agent_visible_to_viewer(
    services: Any,
    row: Any,
    *,
    viewer: User,
    as_user: int | None,
) -> bool:
    if as_user is not None and as_user != viewer.id:
        owner_id = getattr(row, "user_id", None)
        return owner_id is None or int(owner_id) == int(as_user)
    return expert_visible_to(
        services.repos,
        row,
        user_id=viewer.id,
        is_admin=viewer.is_admin,
    )


def list_visible_agent_ids(
    services: Any,
    *,
    viewer: User,
    as_user: int | None,
) -> frozenset[str]:
    repos = services.repos
    if as_user is not None and as_user != viewer.id:
        rows = repos.agent_repo.list_all(include_disabled=True)
        return frozenset(
            str(row.agent_id)
            for row in rows
            if row.user_id is None or int(row.user_id) == int(as_user)
        )
    if viewer.is_admin:
        return frozenset(
            str(row.agent_id) for row in repos.agent_repo.list_all(include_disabled=True)
        )
    owned = repos.agent_repo.list_by_user(viewer.id, include_disabled=True)
    shared = repos.agent_repo.list_shared(viewer_user_id=viewer.id)
    ids = {str(row.agent_id) for row in owned}
    ids.update(str(row.agent_id) for row in shared)
    return frozenset(ids)


def resolve_search_scope(
    services: Any,
    *,
    actor_user_id: int,
    as_user: int | None = None,
    agent_id: str | None = None,
    thread_id: str | None = None,
) -> SearchScopeFilter:
    """Resolve the identity and resource window used by every search endpoint."""
    viewer = load_actor_user(services, actor_user_id)
    if as_user is not None and as_user != viewer.id:
        if viewer.role != Role.ADMIN and not viewer.is_admin:
            raise OctopError(ErrorCode.FORBIDDEN, "as_user requires admin")
        target = services.repos.user_repo.get(as_user)
        if target is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"user {as_user} not found")
        effective_user_id = int(as_user)
        is_admin_view = False
    else:
        effective_user_id = int(viewer.id)
        is_admin_view = bool(viewer.is_admin)

    visible = list_visible_agent_ids(services, viewer=viewer, as_user=as_user)
    scoped_agent = (agent_id or "").strip() or None
    if scoped_agent is not None:
        row = services.repos.agent_repo.get(scoped_agent)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {scoped_agent!r} not found")
        if not _agent_visible_to_viewer(services, row, viewer=viewer, as_user=as_user):
            raise OctopError(ErrorCode.FORBIDDEN, "agent not accessible to user")
        visible = frozenset({scoped_agent})

    scoped_thread = (thread_id or "").strip() or None
    if scoped_thread is not None:
        thread = services.repos.thread_repo.get(scoped_thread)
        if thread is None:
            raise OctopError(ErrorCode.NOT_FOUND, f"thread {scoped_thread!r} not found")
        if scoped_agent is not None and thread.agent_id != scoped_agent:
            raise OctopError(ErrorCode.NOT_FOUND, f"thread {scoped_thread!r} not found")
        if thread.agent_id not in visible:
            raise OctopError(ErrorCode.FORBIDDEN, "thread not visible to user")
        if thread.user_id != effective_user_id and not thread.contributed:
            raise OctopError(ErrorCode.FORBIDDEN, "thread not visible to user")
        if scoped_agent is None:
            visible = frozenset({thread.agent_id})

    return SearchScopeFilter(
        actor_user_id=int(viewer.id),
        effective_user_id=effective_user_id,
        as_user=as_user,
        is_admin_view=is_admin_view,
        visible_agent_ids=visible,
        agent_id=scoped_agent,
        thread_id=scoped_thread,
    )


def thread_in_scope(thread: Any, scope: SearchScopeFilter) -> bool:
    visible = scope.visible_agent_ids
    if visible is not None and thread.agent_id not in visible:
        return False
    if scope.agent_id is not None and thread.agent_id != scope.agent_id:
        return False
    if scope.thread_id is not None and thread.thread_id != scope.thread_id:
        return False
    return thread.user_id == scope.effective_user_id or bool(thread.contributed)


def agent_ids_for_store(scope: SearchScopeFilter) -> list[str]:
    visible = scope.visible_agent_ids
    if visible is None:
        return []
    return sorted(visible)
