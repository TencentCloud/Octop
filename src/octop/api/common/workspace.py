"""Shared workspace helpers (not route handlers)."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any, cast

from octop_harness.backends.workspace import BackendWorkspace

from octop.api.common.agent import require_agent_owner_row, require_agent_row
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.read_content import coerce_read_content

if TYPE_CHECKING:
    from octop_harness import HarnessAgent

__all__ = [
    "coerce_read_content",
    "file_info_to_dict",
    "reanchor_entry_path",
    "require_agent_owner_row",
    "require_agent_row",
    "require_agent_workspace",
    "require_running_agent",
    "require_running_workspace",
    "workspace_api_path",
]


def require_running_agent(server: Any, agent_id: str) -> HarnessAgent:
    """Return the live harness agent or raise not-running / not-found errors."""
    assert server.app_runtime is not None
    return cast("HarnessAgent", server.app_runtime.agent_registry.get_agent(agent_id))


async def require_running_workspace(
    agent_id: str,
    *,
    user: Any,
    as_user: int | None,
    server: Any,
    owner_only: bool = False,
) -> BackendWorkspace:
    """Auth-checked :class:`BackendWorkspace` for a running agent.

    PATCH /agents triggers a background ``arebuild_agent`` that briefly
    removes the live harness handle while the DB row still says ``running``.
    Local workspace file I/O does not need the compiled graph, so during that
    window we fall back to :meth:`AgentManager.workspace_for_agent`.
    Remote sandbox files are only on the live harness, so a cold running
    agent is loaded first. Stopped / failed agents still raise.
    """
    checker = require_agent_owner_row if owner_only else require_agent_row
    row = checker(agent_id, user=user, as_user=as_user, server=server)
    try:
        return require_running_agent(server, agent_id).workspace
    except OctopError as exc:
        if exc.code is not ErrorCode.AGENT_NOT_RUNNING:
            raise
        state = str(getattr(row, "last_state", "") or "").strip().lower()
        if state != "running":
            raise
        assert server.app_runtime is not None
        registry = server.app_runtime.agent_registry
        remote = getattr(registry, "uses_live_remote_workspace", None)
        if callable(remote) and remote(agent_id) is True:
            # Host stand-in is not the live sandbox. Load first, then read.
            await registry.ensure_expert_runtime(agent_id)
            return require_running_agent(server, agent_id).workspace
        fallback = await asyncio.to_thread(registry.workspace_for_agent, agent_id)
        if fallback is None:
            raise
        return cast("BackendWorkspace", fallback)


async def require_agent_workspace(
    agent_id: str,
    *,
    user: Any,
    server: Any,
    as_user: int | None = None,
    owner_only: bool = False,
) -> BackendWorkspace:
    """Auth-checked workspace even when the agent is stopped.

    Used for display files (e.g. expert avatar) that must work from the
    experts list without requiring a running harness handle, and for chat
    artifact preview/download after a team member has finished a turn.
    """
    checker = require_agent_owner_row if owner_only else require_agent_row
    checker(agent_id, user=user, as_user=as_user, server=server)
    assert server.app_runtime is not None
    # A cold agent may need to construct a Docker backend before any file I/O.
    workspace = await asyncio.to_thread(
        server.app_runtime.agent_registry.workspace_for_agent, agent_id
    )
    if workspace is None:
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
    return cast("BackendWorkspace", workspace)


def workspace_api_path(raw: str) -> str:
    """Map dashboard ``/`` / ``/foo`` paths to workspace-relative fragments for I/O."""
    text = raw.strip().replace("\\", "/")
    if not text or text == "/":
        return "."
    return text.lstrip("/")


def reanchor_entry_path(entry_path: str, *, parent: str) -> str:
    """Anchor a single-level listing entry under *parent* (the requested dir).

    A directory listing only carries entry names, so the dashboard must get
    ``{requested}/{name}`` back — otherwise a backend that presents longer
    paths yields keys the workspace API cannot resolve on the next request.
    """
    name = entry_path.strip().replace("\\", "/").rstrip("/").rsplit("/", 1)[-1]
    base = parent.strip().replace("\\", "/").rstrip("/")
    if base in ("", "."):
        return name
    return f"{base}/{name}" if name else base


def file_info_to_dict(info: Any) -> dict[str, Any]:
    """Coerce a ``FileInfo`` TypedDict into a JSON-friendly dict."""
    if isinstance(info, dict):
        path = info.get("path")
        is_dir = info.get("is_dir")
        size = info.get("size")
        modified_at = info.get("modified_at")
    else:
        path = getattr(info, "path", None)
        is_dir = getattr(info, "is_dir", None)
        size = getattr(info, "size", None)
        modified_at = getattr(info, "modified_at", None)
    out: dict[str, Any] = {"path": path}
    if is_dir is not None:
        out["is_dir"] = bool(is_dir)
    if size is not None:
        out["size"] = int(size)
    if modified_at is not None:
        out["modified_at"] = modified_at
    return out
