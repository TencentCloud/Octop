"""Shared project-workspace validation and capability helpers."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from octop.api.common.agent import require_agent_row
from octop.infra.agents.settings.profile import parse_config_json
from octop.infra.backend.workspace_capability import (
    assert_agent_compatible_with_host_dir,
    classify_agent_workspace_capability,
)
from octop.infra.db.repos.workspaces import WorkspaceRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.resource_policy import (
    POLICY_WORKSPACE_ROOT_DIR,
    effective_workspace_root_dir,
)
from octop.infra.utils.host_dirs import assert_safe_host_path, host_path_text


def user_workspace_root_policy(server: Any, user_id: int) -> str | None:
    services = getattr(server, "services", None)
    policy_repo = getattr(services, "user_policy_repo", None) if services is not None else None
    if policy_repo is None:
        return None
    return effective_workspace_root_dir(policy_repo.get(user_id, POLICY_WORKSPACE_ROOT_DIR))


def normalize_and_validate_host_dir(
    raw_path: str,
    *,
    user_id: int,
    server: Any,
) -> Path:
    """Resolve *raw_path* to an existing canonical directory allowed by host policy."""
    allowed_root = user_workspace_root_policy(server, user_id)
    text = (raw_path or "").strip()
    if not text:
        raise OctopError(ErrorCode.WORKSPACE_DIR_MISSING, "workspace path is required")
    try:
        safe = assert_safe_host_path(
            text,
            restrict_to_home=False,
            restrict_to_root=allowed_root,
        )
    except ValueError as exc:
        raise OctopError(
            ErrorCode.WORKSPACE_ROOT_RESTRICTED,
            str(exc),
            details={"path": text},
        ) from exc
    if not safe.is_dir():
        raise OctopError(
            ErrorCode.WORKSPACE_DIR_MISSING,
            f"workspace directory does not exist: {host_path_text(safe)}",
            details={"path": host_path_text(safe)},
        )
    canonical = Path(os.path.realpath(os.fspath(safe)))
    if not canonical.is_dir():
        raise OctopError(
            ErrorCode.WORKSPACE_DIR_MISSING,
            f"workspace directory does not exist: {host_path_text(canonical)}",
            details={"path": host_path_text(canonical)},
        )
    return canonical


def require_user_workspace(
    workspace_id: str,
    *,
    user_id: int,
    server: Any,
) -> WorkspaceRow:
    row: WorkspaceRow | None = server.services.workspace_repo.get_for_user(workspace_id, user_id)
    if row is None:
        raise OctopError(
            ErrorCode.WORKSPACE_NOT_FOUND,
            f"workspace {workspace_id!r} not found",
            details={"workspace_id": workspace_id},
        )
    return row


def require_live_workspace_dir(
    workspace_id: str,
    *,
    user_id: int,
    server: Any,
) -> tuple[WorkspaceRow, Path]:
    ws = require_user_workspace(workspace_id, user_id=user_id, server=server)
    live_dir = normalize_and_validate_host_dir(ws.path, user_id=user_id, server=server)
    return ws, live_dir


def validate_agent_for_workspace_dir(
    agent_id: str,
    host_dir: Path,
    *,
    user: Any,
    server: Any,
    as_user: int | None = None,
) -> tuple[Any, dict[str, Any]]:
    row = require_agent_row(agent_id, user=user, as_user=as_user, server=server)
    runtime = getattr(server, "app_runtime", None)
    registry = getattr(runtime, "agent_registry", None) if runtime is not None else None
    cfg: dict[str, Any] = {}
    if registry is not None and hasattr(registry, "get_config"):
        loaded = registry.get_config(agent_id)
        if isinstance(loaded, dict):
            cfg = loaded
    if not cfg:
        cfg = parse_config_json(getattr(row, "config_json", None))
    services = getattr(server, "services", None)
    storage_repo = getattr(services, "storage_backend_repo", None) if services is not None else None
    capability = classify_agent_workspace_capability(
        row,
        cfg,
        storage_backend_repo=storage_repo,
    )
    assert_agent_compatible_with_host_dir(capability, host_dir, agent_id=agent_id)
    return row, capability
