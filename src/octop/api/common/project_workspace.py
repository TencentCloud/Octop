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
    classify_expert_portability,
)
from octop.infra.db.repos.workspaces import WorkspaceRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.resource_policy import (
    POLICY_WORKSPACE_ROOT_DIR,
    effective_workspace_root_dir,
)
from octop.infra.utils.host_dirs import assert_safe_host_path, host_covering_root, host_path_text


def user_workspace_root_policy(server: Any, user_id: int) -> str | None:
    services = getattr(server, "services", None)
    policy_repo = getattr(services, "user_policy_repo", None) if services is not None else None
    if policy_repo is None:
        return None
    return effective_workspace_root_dir(policy_repo.get(user_id, POLICY_WORKSPACE_ROOT_DIR))


def _assert_project_dir_shared_drive(path: Path, *, server: Any) -> None:
    """Reject Windows project dirs that share no root with Octop's data dir.

    The minimal-layout project runtime mounts one local backend root covering
    both the project directory and ``project-data/<id>``. A virtual-mode
    backend cannot span Windows drives, so reject such a directory here instead
    of failing on the first message.
    """
    services = getattr(server, "services", None)
    paths = getattr(services, "paths", None) if services is not None else None
    data_root = getattr(paths, "project_data_root", None) if paths is not None else None
    if not isinstance(data_root, (str, Path)):
        return
    data_root_path = Path(data_root)
    try:
        host_covering_root([path, data_root_path])
    except ValueError as exc:
        raise OctopError(
            ErrorCode.WORKSPACE_DRIVE_UNSUPPORTED,
            f"project directory {host_path_text(path)} cannot share a storage drive with "
            f"the Octop data directory {host_path_text(data_root_path)}: {exc}",
            details={"path": host_path_text(path), "data_dir": host_path_text(data_root_path)},
        ) from exc


def normalize_and_validate_host_dir(
    raw_path: str,
    *,
    user_id: int,
    server: Any,
    require_project_data_drive: bool = True,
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
    if require_project_data_drive:
        _assert_project_dir_shared_drive(canonical, server=server)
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
    live_dir = normalize_and_validate_host_dir(
        ws.location or ws.path,
        user_id=user_id,
        server=server,
        require_project_data_drive=False,
    )
    return ws, live_dir


def deployment_policy_for_user(server: Any, user_id: int) -> Any:
    """Resolve :class:`DeploymentWorkspacePolicy` for *user_id*."""
    from octop.infra.backend.project_workspace_resolver import (  # noqa: PLC0415
        resolve_deployment_workspace_policy,
    )

    services = getattr(server, "services", None)
    return resolve_deployment_workspace_policy(
        config=getattr(services, "config", None) if services is not None else None,
        user_id=user_id,
        policy_repo=getattr(services, "user_policy_repo", None) if services is not None else None,
        storage_backend_repo=getattr(services, "storage_backend_repo", None)
        if services is not None
        else None,
    )


def resolve_user_project_workspace(
    workspace_id: str,
    *,
    user_id: int,
    server: Any,
    instantiate_backend: bool = True,
) -> Any:
    """Load, authorize, and resolve a project workspace via ``ProjectWorkspaceResolver``."""
    from octop.infra.backend.project_workspace_resolver import (  # noqa: PLC0415
        resolve_project_workspace,
    )

    ws = require_user_workspace(workspace_id, user_id=user_id, server=server)
    services = getattr(server, "services", None)
    if services is None:
        raise OctopError(ErrorCode.WORKSPACE_OP_UNSUPPORTED, "server services unavailable")
    storage_kind = (ws.storage_kind or "host_dir").strip().lower() or "host_dir"
    if storage_kind == "host_dir":
        normalize_and_validate_host_dir(ws.location or ws.path, user_id=user_id, server=server)
    elif storage_kind == "managed_local":
        raw_loc = (ws.location or ws.path or "").strip()
        if raw_loc:
            allowed_root = user_workspace_root_policy(server, user_id)
            try:
                assert_safe_host_path(
                    raw_loc,
                    restrict_to_home=False,
                    restrict_to_root=allowed_root,
                )
            except ValueError as exc:
                raise OctopError(
                    ErrorCode.WORKSPACE_ROOT_RESTRICTED,
                    str(exc),
                    details={"path": raw_loc},
                ) from exc
    return resolve_project_workspace(
        ws,
        paths=services.paths,
        storage_backend_repo=getattr(services, "storage_backend_repo", None),
        user_repo=getattr(services, "user_repo", None),
        policy_repo=getattr(services, "user_policy_repo", None),
        sandbox_binding_repo=getattr(services, "sandbox_binding_repo", None),
        instantiate_backend=instantiate_backend,
    )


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


def validate_expert_for_project_overlay(
    expert_id: str,
    *,
    user: Any,
    server: Any,
    as_user: int | None = None,
) -> tuple[Any, dict[str, Any]]:
    """Validate that *expert_id* exists, is accessible, and can overlay a project thread.

    Portable experts (regardless of their own default Docker/COS/S3/bwrap backend)
    are allowed. Only ``external_runtime`` (bridge/managed/team) and ``env_bound``
    experts are rejected here.
    """
    row = require_agent_row(expert_id, user=user, as_user=as_user, server=server)
    runtime = getattr(server, "app_runtime", None)
    registry = getattr(runtime, "agent_registry", None) if runtime is not None else None
    cfg: dict[str, Any] = {}
    if registry is not None and hasattr(registry, "get_config"):
        loaded = registry.get_config(expert_id)
        if isinstance(loaded, dict):
            cfg = loaded
    if not cfg:
        cfg = parse_config_json(getattr(row, "config_json", None))
    portability = classify_expert_portability(row, cfg)
    if not portability.get("supports_project_overlay"):
        reason = portability.get("reason_code") or portability.get("portability")
        raise OctopError(
            ErrorCode.WORKSPACE_BACKEND_INCOMPATIBLE,
            f"Expert {expert_id!r} ({reason}) cannot directly overlay a project workspace; "
            "mention it via @expert instead",
            details={
                "agent_id": expert_id,
                "portability": portability.get("portability"),
                "reason_code": reason,
            },
        )
    return row, portability
