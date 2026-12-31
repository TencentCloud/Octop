"""Classify agent backends by host project-workspace compatibility."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Literal

from octop.infra.agents.workspace.dir import _is_host_root_sentinel
from octop.infra.backend.resolver import resolve_agent_backend_spec
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.host_dirs import normalize_host_path

WorkspaceCapabilityMode = Literal["host_local", "scoped_local", "sandbox_isolated"]
ExpertPortability = Literal["portable", "env_bound", "external_runtime"]


def classify_expert_portability(
    row: Any,
    cfg: dict[str, Any] | None = None,
    *,
    is_bridge: bool = False,
) -> dict[str, Any]:
    """Classify whether an expert can be mounted as a project-thread overlay.

    Modes:
    - ``portable``: normal expert whose prompt, skills, KB, MCP, and read-only
      memory can overlay any project workspace regardless of its own default
      storage backend (local, Docker, COS, S3, Postgres, bwrap).
    - ``env_bound``: explicitly marked as requiring its own custom environment.
    - ``external_runtime``: ``managed`` ACP runners or remote ``bridge`` peers;
      in project mode they are invoked via ``@mention`` / ``ask_agent`` instead
      of directly overlaying the project workspace runtime.
    """
    if is_bridge or bool(getattr(row, "bridge", False)):
        return {
            "portability": "external_runtime",
            "supports_project_overlay": False,
            "reason_code": "remote_bridge",
        }
    agent_kind = str(getattr(row, "kind", None) or "expert").strip().lower()
    if agent_kind == "managed":
        return {
            "portability": "external_runtime",
            "supports_project_overlay": False,
            "reason_code": "managed_acp",
        }
    if agent_kind == "team":
        return {
            "portability": "external_runtime",
            "supports_project_overlay": False,
            "reason_code": "team_host",
        }
    raw_portability = str((cfg or {}).get("portability") or "").strip().lower()
    if raw_portability == "env_bound":
        return {
            "portability": "env_bound",
            "supports_project_overlay": False,
            "reason_code": "env_bound",
        }
    return {
        "portability": "portable",
        "supports_project_overlay": True,
        "reason_code": None,
    }


def _unwrap_default_backend_spec(spec: Any) -> Any:
    current = spec
    seen: set[int] = set()
    while isinstance(current, dict) and id(current) not in seen:
        seen.add(id(current))
        if str(current.get("type") or "").lower() == "composite":
            current = current.get("default")
            continue
        return current
    return current


def classify_agent_workspace_capability(
    row: Any,
    cfg: dict[str, Any] | None = None,
    *,
    storage_backend_repo: Any | None = None,
    is_bridge: bool = False,
) -> dict[str, Any]:
    """Describe whether an expert/agent can run directly on a host folder.

    Modes:
    - ``host_local``: runs on the host filesystem without a non-root jail.
    - ``scoped_local``: local backend pinned to a non-root ``root_dir`` (e.g. bwrap);
      only host folders inside ``allowed_root_dir`` are compatible.
    - ``sandbox_isolated``: Docker, OpenSandbox, CubeSandbox, cloud object storage,
      Postgres, or remote bridge; Phase 1 always runs in its own sandbox workspace.
    """
    if is_bridge or bool(getattr(row, "bridge", False)):
        return {
            "mode": "sandbox_isolated",
            "supports_host_workspace": False,
            "backend_kind": "bridge",
            "allowed_root_dir": None,
            "reason_code": "remote_bridge",
        }

    agent_kind = str(getattr(row, "kind", None) or "expert").strip().lower()
    raw_backend = (cfg or {}).get("backend")
    resolved_spec = raw_backend
    if raw_backend is not None:
        try:
            resolved_spec = resolve_agent_backend_spec(raw_backend, repo=storage_backend_repo)
        except Exception:
            # Unresolvable named ref or incomplete backend: treat conservatively as sandboxed
            # unless it's clearly a local spec.
            return {
                "mode": "sandbox_isolated",
                "supports_host_workspace": False,
                "backend_kind": str((raw_backend or {}).get("type") or "unknown")
                if isinstance(raw_backend, dict)
                else "unknown",
                "allowed_root_dir": None,
                "reason_code": "unresolved_backend",
            }

    leaf = _unwrap_default_backend_spec(resolved_spec)
    if leaf is None:
        # Default backend when omitted in config_json.
        backend_kind = "managed_acp" if agent_kind == "managed" else "local_shell"
        return {
            "mode": "host_local",
            "supports_host_workspace": True,
            "backend_kind": backend_kind,
            "allowed_root_dir": None,
            "reason_code": None,
        }

    if not isinstance(leaf, dict):
        return {
            "mode": "sandbox_isolated",
            "supports_host_workspace": False,
            "backend_kind": "unknown",
            "allowed_root_dir": None,
            "reason_code": "sandbox_backend",
        }

    backend_type = str(leaf.get("type") or "").strip().lower() or "local_shell"
    if backend_type in {"local_shell", "filesystem"}:
        root_raw = leaf.get("root_dir")
        if root_raw is None or _is_host_root_sentinel(str(root_raw)):
            return {
                "mode": "host_local",
                "supports_host_workspace": True,
                "backend_kind": "managed_acp" if agent_kind == "managed" else backend_type,
                "allowed_root_dir": None,
                "reason_code": None,
            }
        try:
            allowed_root = os.fspath(normalize_host_path(str(root_raw).strip()))
        except OSError:
            allowed_root = str(Path(str(root_raw).strip()).expanduser())
        return {
            "mode": "scoped_local",
            "supports_host_workspace": True,
            "backend_kind": backend_type,
            "allowed_root_dir": allowed_root,
            "reason_code": None,
        }

    return {
        "mode": "sandbox_isolated",
        "supports_host_workspace": False,
        "backend_kind": backend_type,
        "allowed_root_dir": None,
        "reason_code": "sandbox_backend",
    }


def _path_within_dir(target: Path, parent: Path) -> bool:
    try:
        target_real = Path(os.path.realpath(os.fspath(target)))
        parent_real = Path(os.path.realpath(os.fspath(parent)))
        return target_real == parent_real or parent_real in target_real.parents
    except OSError:
        return False


def assert_agent_compatible_with_host_dir(
    capability: dict[str, Any],
    host_dir: Path,
    *,
    agent_id: str = "",
) -> None:
    """Validate that an agent with *capability* can operate directly on *host_dir*."""
    mode = capability.get("mode")
    if mode == "sandbox_isolated" or not capability.get("supports_host_workspace"):
        backend_kind = capability.get("backend_kind") or "sandbox"
        raise OctopError(
            ErrorCode.WORKSPACE_BACKEND_INCOMPATIBLE,
            f"Agent {agent_id or 'selected'} uses {backend_kind} backend and cannot bind to a host directory",
            details={
                "agent_id": agent_id,
                "mode": mode,
                "backend_kind": backend_kind,
                "reason_code": capability.get("reason_code"),
            },
        )
    if mode == "scoped_local":
        allowed = capability.get("allowed_root_dir")
        if not allowed or not _path_within_dir(host_dir, Path(str(allowed))):
            raise OctopError(
                ErrorCode.WORKSPACE_OUTSIDE_AGENT_ROOT,
                f"Workspace path {host_dir} is outside agent storage root {allowed}",
                details={
                    "agent_id": agent_id,
                    "path": str(host_dir),
                    "allowed_root_dir": allowed,
                },
            )
