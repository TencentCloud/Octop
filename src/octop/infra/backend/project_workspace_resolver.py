"""Project workspace backend resolver, capabilities, and deployment policy."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from octop.infra.backend.adapter import row_to_backend_spec
from octop.infra.backend.docker_spec import enrich_docker_backend_spec
from octop.infra.db.repos.workspaces import WorkspaceRow
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.resource_policy import (
    POLICY_DEFAULT_BACKEND_TYPE,
    POLICY_WORKSPACE_ROOT_DIR,
    default_backend_type_of,
    effective_workspace_root_dir,
)
from octop.infra.utils.host_dirs import host_jail_enforced, is_multi_tenant_container

StorageKind = Literal["host_dir", "managed_local", "sandbox", "remote_storage", "bridge_dir"]
ExecutionMode = Literal["host", "bwrap_jail", "sandbox", "ephemeral_sandbox", "none"]
DeploymentMode = Literal["single_node", "multi_user", "cluster"]

SANDBOX_STORAGE_KINDS: frozenset[str] = frozenset(
    {"docker", "opensandbox", "cubesandbox", "e2b_compat"}
)
REMOTE_STORAGE_KINDS: frozenset[str] = frozenset(
    {"s3", "cos", "oss", "obs", "tos", "postgres", "custom", "filesystem"}
)
VALID_STORAGE_KINDS: frozenset[str] = frozenset(
    {"host_dir", "managed_local", "sandbox", "remote_storage", "bridge_dir"}
)


@dataclass(frozen=True)
class WorkspaceCapabilities:
    storage_kind: str
    can_browse_files: bool
    can_write_files: bool
    can_exec_shell: bool
    can_git: bool
    can_terminal: bool
    is_cluster_shared: bool
    execution_mode: ExecutionMode

    def to_dict(self) -> dict[str, Any]:
        return {
            "storage_kind": self.storage_kind,
            "can_browse_files": self.can_browse_files,
            "can_write_files": self.can_write_files,
            "can_exec_shell": self.can_exec_shell,
            "can_git": self.can_git,
            "can_terminal": self.can_terminal,
            "is_cluster_shared": self.is_cluster_shared,
            "execution_mode": self.execution_mode,
        }


@dataclass(frozen=True)
class DeploymentWorkspacePolicy:
    deployment_mode: DeploymentMode
    allowed_storage_kinds: tuple[str, ...]
    default_storage_kind: str
    allow_host_dir: bool
    multi_tenant_container: bool

    def to_dict(self) -> dict[str, Any]:
        return {
            "deployment_mode": self.deployment_mode,
            "allowed_storage_kinds": list(self.allowed_storage_kinds),
            "default_storage_kind": self.default_storage_kind,
            "allow_host_dir": self.allow_host_dir,
            "multi_tenant_container": self.multi_tenant_container,
        }


@dataclass(frozen=True)
class ResolvedProjectWorkspace:
    row: WorkspaceRow
    workspace: Any | None
    backend_spec: dict[str, Any] | None
    capabilities: WorkspaceCapabilities
    local_dir: Path | None
    storage_backend_kind: str | None = None


def _env_truthy(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on"}


def _has_storage_kind(storage_backend_repo: Any | None, allowed_kinds: frozenset[str]) -> bool:
    if storage_backend_repo is None:
        return False
    list_all = getattr(storage_backend_repo, "list_all", None)
    if not callable(list_all):
        return False
    try:
        rows = list_all()
    except Exception:
        return False
    for row in rows:
        kind = str(getattr(row, "kind", "") or "").strip().lower()
        if kind in allowed_kinds:
            return True
    return False


def resolve_deployment_workspace_policy(
    *,
    config: Any | None = None,
    user_id: int | None = None,
    policy_repo: Any | None = None,
    storage_backend_repo: Any | None = None,
) -> DeploymentWorkspacePolicy:
    """Resolve allowed project workspace storage kinds for the current deployment."""
    mt_container = is_multi_tenant_container()
    raw_mode = os.environ.get("OCTOP_DEPLOYMENT_MODE", "").strip().lower()
    if raw_mode not in {"single_node", "multi_user", "cluster"}:
        if _env_truthy("OCTOP_CLUSTER_MODE") or getattr(config, "cluster_mode", False):
            raw_mode = "cluster"
        elif mt_container:
            raw_mode = "multi_user"
        elif policy_repo is not None and user_id is not None:
            ws_root = effective_workspace_root_dir(
                policy_repo.get(user_id, POLICY_WORKSPACE_ROOT_DIR)
            )
            raw_mode = "multi_user" if ws_root else "single_node"
        else:
            raw_mode = "single_node"

    mode: DeploymentMode = raw_mode  # type: ignore[assignment]
    if mode == "cluster":
        has_rwx = bool(os.environ.get("OCTOP_PROJECT_RWX_ROOT", "").strip())
        allowed: list[str] = ["sandbox", "remote_storage"]
        if has_rwx:
            allowed.append("managed_local")
        default_kind = (
            "sandbox"
            if _has_storage_kind(storage_backend_repo, SANDBOX_STORAGE_KINDS)
            else "remote_storage"
        )
        return DeploymentWorkspacePolicy(
            deployment_mode="cluster",
            allowed_storage_kinds=tuple(allowed),
            default_storage_kind=default_kind,
            allow_host_dir=False,
            multi_tenant_container=mt_container,
        )

    if mode == "multi_user":
        ws_root = (
            effective_workspace_root_dir(policy_repo.get(user_id, POLICY_WORKSPACE_ROOT_DIR))
            if policy_repo is not None and user_id is not None
            else None
        )
        allowed = ["managed_local", "sandbox", "remote_storage"]
        allow_host = bool(ws_root)
        if allow_host:
            allowed.insert(0, "host_dir")
        default_bt = (
            default_backend_type_of(policy_repo.get(user_id, POLICY_DEFAULT_BACKEND_TYPE))
            if policy_repo is not None and user_id is not None
            else None
        )
        if default_bt in SANDBOX_STORAGE_KINDS and _has_storage_kind(
            storage_backend_repo, SANDBOX_STORAGE_KINDS
        ):
            default_kind = "sandbox"
        else:
            default_kind = "managed_local"
        return DeploymentWorkspacePolicy(
            deployment_mode="multi_user",
            allowed_storage_kinds=tuple(allowed),
            default_storage_kind=default_kind,
            allow_host_dir=allow_host,
            multi_tenant_container=mt_container,
        )

    return DeploymentWorkspacePolicy(
        deployment_mode="single_node",
        allowed_storage_kinds=("host_dir", "managed_local", "sandbox", "remote_storage"),
        default_storage_kind="host_dir",
        allow_host_dir=True,
        multi_tenant_container=mt_container,
    )


def _lookup_username(user_repo: Any | None, user_id: int) -> str | None:
    if user_repo is None or user_id <= 0:
        return None
    try:
        user_row = user_repo.get(user_id)
    except Exception:
        return None
    name = getattr(user_row, "username", None)
    return str(name).strip() if isinstance(name, str) and name.strip() else None


def _user_root_for(policy_repo: Any | None, user_id: int) -> str | None:
    if policy_repo is None or user_id <= 0:
        return None
    return effective_workspace_root_dir(policy_repo.get(user_id, POLICY_WORKSPACE_ROOT_DIR))


def _cube_workspace_backup_from_env() -> dict[str, Any]:
    """Host-level object-storage mirror for CubeSandbox workspaces."""
    import json  # noqa: PLC0415

    raw = os.environ.get("OCTOP_CUBE_WORKSPACE_BACKUP", "").strip()
    if not raw:
        return {}
    try:
        spec = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError("OCTOP_CUBE_WORKSPACE_BACKUP must be a JSON backend spec") from exc
    if not isinstance(spec, dict) or "type" not in spec:
        raise ValueError("OCTOP_CUBE_WORKSPACE_BACKUP must be a JSON object with a 'type' key")
    options: dict[str, Any] = {"workspace_backup": spec}
    path = os.environ.get("OCTOP_CUBE_WORKSPACE_BACKUP_PATH", "").strip()
    if path:
        options["workspace_backup_path"] = path
    return options


def project_persistence_summary(
    ws_row: WorkspaceRow,
    *,
    config: Any | None = None,
    capabilities: WorkspaceCapabilities | None = None,
) -> dict[str, Any]:
    """Observable persistence guarantees for a project workspace."""
    workspace_shared = bool(capabilities.is_cluster_shared) if capabilities is not None else False
    db_cfg = getattr(config, "database", None) if config is not None else None
    is_pg = bool(getattr(db_cfg, "is_postgresql", False))
    kind = (ws_row.storage_kind or "host_dir").strip().lower()
    return {
        "workspace_shared": workspace_shared,
        "memory_backend": "postgresql" if is_pg else "sqlite",
        "attachments_shared": bool(workspace_shared and kind in {"remote_storage", "sandbox"}),
        "turn_lease_enabled": True,
    }


def _apply_remote_prefix(spec: dict[str, Any], ws_row: WorkspaceRow) -> dict[str, Any]:
    out = dict(spec)
    kind = str(out.get("type") or "").strip().lower()
    prefix = (ws_row.location or f"projects/{ws_row.workspace_id}").strip("/")
    if kind in {"s3", "cos", "oss", "obs", "tos", "custom"}:
        existing_prefix = str(out.get("prefix") or "").strip("/")
        out["prefix"] = f"{existing_prefix}/{prefix}" if existing_prefix else prefix
    elif kind == "postgres":
        out["namespace"] = f"project_{ws_row.workspace_id}"
    elif kind == "filesystem":
        base = Path(str(out.get("root_dir") or "")).expanduser()
        target = base / prefix
        target.mkdir(parents=True, exist_ok=True)
        out["root_dir"] = str(target)
        out["virtual_mode"] = True
    return out


def resolve_project_workspace(
    ws_row: WorkspaceRow,
    *,
    paths: Any,
    storage_backend_repo: Any | None = None,
    user_repo: Any | None = None,
    policy_repo: Any | None = None,
    sandbox_binding_repo: Any | None = None,
    instantiate_backend: bool = True,
) -> ResolvedProjectWorkspace:
    """Resolve a :class:`WorkspaceRow` into backend spec, live BackendWorkspace, and capabilities."""
    storage_kind = (ws_row.storage_kind or "host_dir").strip().lower() or "host_dir"

    if storage_kind == "host_dir":
        local_dir = Path(ws_row.location or ws_row.path)
        spec: dict[str, Any] = {
            "type": "local_shell",
            "root_dir": str(local_dir),
            "virtual_mode": True,
        }
        caps = WorkspaceCapabilities(
            storage_kind="host_dir",
            can_browse_files=True,
            can_write_files=True,
            can_exec_shell=True,
            can_git=True,
            can_terminal=True,
            is_cluster_shared=False,
            execution_mode="host",
        )
        ws_obj = _build_backend_workspace(spec, local_dir) if instantiate_backend else None
        return ResolvedProjectWorkspace(
            row=ws_row,
            workspace=ws_obj,
            backend_spec=spec,
            capabilities=caps,
            local_dir=local_dir,
            storage_backend_kind="local_shell",
        )

    if storage_kind == "managed_local":
        raw_loc = (ws_row.location or ws_row.path or "").strip()
        if raw_loc and Path(raw_loc).is_absolute():
            local_dir = Path(raw_loc)
        else:
            user_root = _user_root_for(policy_repo, ws_row.user_id)
            local_dir = paths.managed_project_dir(ws_row.workspace_id, user_root=user_root)
        if instantiate_backend:
            local_dir.mkdir(parents=True, exist_ok=True)
        use_bwrap = host_jail_enforced()
        exec_mode: ExecutionMode = "bwrap_jail" if use_bwrap else "host"
        spec = {
            "type": "local_shell",
            "root_dir": str(local_dir),
            "virtual_mode": True,
        }
        caps = WorkspaceCapabilities(
            storage_kind="managed_local",
            can_browse_files=True,
            can_write_files=True,
            can_exec_shell=True,
            can_git=True,
            can_terminal=not use_bwrap,
            is_cluster_shared=bool(os.environ.get("OCTOP_PROJECT_RWX_ROOT", "").strip()),
            execution_mode=exec_mode,
        )
        ws_obj = _build_backend_workspace(spec, local_dir) if instantiate_backend else None
        return ResolvedProjectWorkspace(
            row=ws_row,
            workspace=ws_obj,
            backend_spec=spec,
            capabilities=caps,
            local_dir=local_dir,
            storage_backend_kind="local_shell",
        )

    if storage_kind == "sandbox":
        backend_name = (ws_row.storage_backend_name or "").strip()
        if not backend_name or storage_backend_repo is None:
            raise OctopError(
                ErrorCode.WORKSPACE_OP_UNSUPPORTED,
                f"sandbox workspace {ws_row.workspace_id!r} requires a configured storage backend",
            )
        sb_row = storage_backend_repo.get_by_name(backend_name)
        if sb_row is None:
            raise OctopError(
                ErrorCode.NOT_FOUND,
                f"storage backend {backend_name!r} not found",
            )
        sb_kind = str(getattr(sb_row, "kind", "") or "").strip().lower()
        base_spec = row_to_backend_spec(sb_row)
        if not isinstance(base_spec, dict):
            raise OctopError(
                ErrorCode.WORKSPACE_OP_UNSUPPORTED,
                f"storage backend {backend_name!r} is incomplete",
            )
        overrides = ws_row.parsed_config
        if sb_kind == "docker":
            merged = {
                **base_spec,
                **{k: v for k, v in overrides.items() if k in {"sandbox_scope", "workspace_path"}},
            }
            merged = enrich_docker_backend_spec(
                merged,
                agent_id=ws_row.workspace_id,
                username=_lookup_username(user_repo, ws_row.user_id),
                project_id=ws_row.workspace_id,
            )
        elif sb_kind == "cubesandbox":
            allowed_cube = {"template", "timeout", "command_timeout"}
            raw_scope = (
                str(overrides.get("sandbox_scope") or base_spec.get("octop_scope") or "project")
                .strip()
                .lower()
            )
            harness_scope = "user" if raw_scope == "user" else "agent"
            merged = {
                "type": "cubesandbox",
                **{k: v for k, v in base_spec.items() if k in allowed_cube},
                "octop_scope": harness_scope,
                "octop_user": str(ws_row.user_id),
                "octop_agent": ws_row.workspace_id,
                **_cube_workspace_backup_from_env(),
            }
            merged.setdefault(
                "workspace_dir",
                (ws_row.location or f"/workspaces/{ws_row.workspace_id}").strip()
                or f"/workspaces/{ws_row.workspace_id}",
            )
            from octop.infra.backend.cube_spec import cube_connection_from_row

            merged.update(cube_connection_from_row(sb_row))
        elif sb_kind == "e2b_compat":
            allowed_e2b = {
                "template",
                "timeout",
                "command_timeout",
                "workspace_dir",
                "auto_pause",
                "octop_backend",
            }
            lifecycle = (
                str(overrides.get("lifecycle") or base_spec.get("lifecycle") or "persistent")
                .strip()
                .lower()
            )
            if lifecycle not in {"ephemeral", "persistent"}:
                lifecycle = "persistent"
            merged = {
                "type": "e2b_compat",
                "lifecycle": lifecycle,
                **{k: v for k, v in base_spec.items() if k in allowed_e2b},
            }
            if lifecycle == "persistent":
                raw_scope = (
                    str(overrides.get("sandbox_scope") or base_spec.get("octop_scope") or "project")
                    .strip()
                    .lower()
                )
                harness_scope = "user" if raw_scope == "user" else "agent"
                merged["octop_scope"] = harness_scope
                merged["octop_user"] = str(ws_row.user_id)
                merged["octop_agent"] = ws_row.workspace_id
            merged.setdefault(
                "workspace_dir",
                (ws_row.location or f"/workspaces/{ws_row.workspace_id}").strip()
                or f"/workspaces/{ws_row.workspace_id}",
            )
            for key in ("api_url", "api_key", "domain"):
                value = base_spec.get(key)
                if value:
                    merged[key] = value
        elif sb_kind == "opensandbox":
            from octop_harness.backends.opensandbox_sandbox import opensandbox_spec_lifecycle

            lifecycle = opensandbox_spec_lifecycle(
                {
                    "lifecycle": overrides.get("lifecycle")
                    or base_spec.get("lifecycle")
                    or "persistent",
                }
            )
            merged = {
                **base_spec,
                "lifecycle": lifecycle,
            }
            if lifecycle == "persistent":
                raw_scope = (
                    str(overrides.get("sandbox_scope") or base_spec.get("octop_scope") or "project")
                    .strip()
                    .lower()
                )
                harness_scope = "user" if raw_scope == "user" else "agent"
                merged["octop_scope"] = harness_scope
                merged["octop_user"] = str(ws_row.user_id)
                merged["octop_agent"] = ws_row.workspace_id
            merged.setdefault(
                "workspace_dir",
                (ws_row.location or f"/workspaces/{ws_row.workspace_id}").strip()
                or f"/workspaces/{ws_row.workspace_id}",
            )
        else:
            merged = {
                **base_spec,
                **{k: v for k, v in overrides.items() if k in {"sandbox_scope", "workspace_path"}},
            }
        caps = WorkspaceCapabilities(
            storage_kind="sandbox",
            can_browse_files=True,
            can_write_files=True,
            can_exec_shell=True,
            can_git=True,
            can_terminal=False,
            is_cluster_shared=(
                sb_kind != "docker"
                or bool(
                    str(
                        (base_spec or {}).get("base_url")
                        or (base_spec or {}).get("docker_host")
                        or ""
                    ).strip()
                )
            ),
            execution_mode="sandbox",
        )
        from octop.infra.backend.sandbox_bind import (
            hold_sandbox_bind,
            inject_persisted_sandbox_id,
            persist_sandbox_id_from_backend,
            persistent_sandbox_bind_key,
        )

        bind_key = persistent_sandbox_bind_key(
            merged, user_id=ws_row.user_id, agent_id=ws_row.workspace_id
        )
        merged = inject_persisted_sandbox_id(merged, sandbox_binding_repo, bind_key)
        ws_obj = None
        if instantiate_backend:
            data_dir = paths.ensure_project_data_dir(ws_row.workspace_id)
            with hold_sandbox_bind(sandbox_binding_repo, bind_key):
                merged = inject_persisted_sandbox_id(merged, sandbox_binding_repo, bind_key)
                ws_obj = _build_backend_workspace(merged, data_dir)
                persist_sandbox_id_from_backend(
                    sandbox_binding_repo, bind_key, getattr(ws_obj, "backend", None)
                )
        return ResolvedProjectWorkspace(
            row=ws_row,
            workspace=ws_obj,
            backend_spec=merged,
            capabilities=caps,
            local_dir=None,
            storage_backend_kind=sb_kind,
        )

    if storage_kind == "remote_storage":
        backend_name = (ws_row.storage_backend_name or "").strip()
        if not backend_name or storage_backend_repo is None:
            raise OctopError(
                ErrorCode.WORKSPACE_OP_UNSUPPORTED,
                f"remote storage workspace {ws_row.workspace_id!r} requires a configured storage backend",
            )
        rs_row = storage_backend_repo.get_by_name(backend_name)
        if rs_row is None:
            raise OctopError(
                ErrorCode.NOT_FOUND,
                f"storage backend {backend_name!r} not found",
            )
        rs_kind = str(getattr(rs_row, "kind", "") or "").strip().lower()
        base_spec = row_to_backend_spec(rs_row)
        if not isinstance(base_spec, dict):
            raise OctopError(
                ErrorCode.WORKSPACE_OP_UNSUPPORTED,
                f"storage backend {backend_name!r} is incomplete",
            )
        scoped_spec = _apply_remote_prefix(base_spec, ws_row)
        ephemeral_name = str(ws_row.parsed_config.get("ephemeral_sandbox_backend") or "").strip()
        has_ephemeral = False
        if ephemeral_name and storage_backend_repo is not None:
            eph_row = storage_backend_repo.get_by_name(ephemeral_name)
            if eph_row is not None:
                eph_kind = str(getattr(eph_row, "kind", "") or "").strip().lower()
                has_ephemeral = eph_kind in SANDBOX_STORAGE_KINDS
        caps = WorkspaceCapabilities(
            storage_kind="remote_storage",
            can_browse_files=True,
            can_write_files=True,
            can_exec_shell=has_ephemeral,
            can_git=False,
            can_terminal=False,
            is_cluster_shared=True,
            execution_mode="ephemeral_sandbox" if has_ephemeral else "none",
        )
        ws_obj = None
        if instantiate_backend:
            if rs_kind == "filesystem" and isinstance(scoped_spec.get("root_dir"), str):
                ws_root_dir = Path(str(scoped_spec["root_dir"]))
                ws_root_dir.mkdir(parents=True, exist_ok=True)
                ws_obj = _build_backend_workspace(scoped_spec, ws_root_dir)
            else:
                data_dir = paths.ensure_project_data_dir(ws_row.workspace_id)
                ws_obj = _build_backend_workspace(scoped_spec, data_dir)
        return ResolvedProjectWorkspace(
            row=ws_row,
            workspace=ws_obj,
            backend_spec=scoped_spec,
            capabilities=caps,
            local_dir=None,
            storage_backend_kind=rs_kind,
        )

    raise OctopError(
        ErrorCode.WORKSPACE_OP_UNSUPPORTED,
        f"unsupported workspace storage kind: {storage_kind!r}",
    )


def _build_backend_workspace(spec: dict[str, Any], workspace_dir: Path) -> Any:
    from octop_harness.backends.workspace import BackendWorkspace  # noqa: PLC0415

    from octop.infra.backend.compat import adapt_backend_protocol  # noqa: PLC0415
    from octop.infra.backend.resolve_backend import resolve_octop_backend  # noqa: PLC0415

    return BackendWorkspace(
        adapt_backend_protocol(resolve_octop_backend(spec, workspace_dir=workspace_dir)),
        workspace_dir,
        system_files_path=".octop",
    )
