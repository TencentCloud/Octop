"""Resolve agent ``backend`` config (named refs, composite routes)."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from octop.infra.backend.adapter import row_to_backend_spec


def default_agent_backend_spec(workspace_dir: Path) -> dict[str, Any]:
    """Harness backend for agents with no explicit ``backend`` in config.

    On POSIX this matches harness ``DEFAULT_BACKEND_SPEC`` (host-rooted virtual
    paths). harness ``resolve_backend(..., workspace_dir=..., system_files_path=...)``
    wraps that host root in a composite whose ``artifacts_root`` is the agent
    workspace system-files prefix (Octop: ``.octop``), so deepagents conversation
    history stays with skills / sessions. On Windows ``root_dir='/'`` resolves to
    the process current-drive root, which often differs from the drive hosting
    ``workspace_dir`` — scope the default to the agent workspace instead.
    """
    from octop_harness.backends import DEFAULT_BACKEND_SPEC  # noqa: PLC0415

    if os.name == "nt":
        return {
            "type": "local_shell",
            "root_dir": str(workspace_dir.resolve()),
            "virtual_mode": True,
        }
    return dict(DEFAULT_BACKEND_SPEC)


def windows_neutralize_host_root(spec: Any, *, workspace_dir: Path) -> Any:
    """Windows: rewrite local backends rooted at ``/`` to the agent workspace.

    ``root_dir: "/"`` is the dashboard's default for local backends. On Windows
    the picker stores that same choice as a drive root (``C:/``, ``C:\\``,
    ``C:``). Either form resolves to a whole drive, often a different one than
    the agent workspace, so deepagents virtual-path checks reject every
    workspace path with ``Path ... outside root directory``. Only ``root_dir``
    is rewritten so ``type`` / ``virtual_mode`` and other fields stay intact.

    Applies to top-level ``local_shell`` / ``filesystem`` specs and to the
    ``default`` of composite specs (the default is what anchors the agent
    workspace). Route sub-backends are user-pinned and left untouched — a route
    root of ``/`` is the caller's explicit choice and harmless to loading.
    """
    if os.name != "nt":
        return spec
    if not isinstance(spec, dict):
        return spec
    kind = spec.get("type")
    if kind in ("local_shell", "filesystem") and _is_host_root(spec.get("root_dir")):
        return {**spec, "root_dir": str(workspace_dir.resolve())}
    if (
        kind == "composite"
        and isinstance(spec.get("default"), dict)
        and _is_host_root(spec["default"].get("root_dir"))
    ):
        default = spec["default"]
        return {
            **spec,
            "default": {**default, "root_dir": str(workspace_dir.resolve())},
        }
    return spec


def _is_host_root(root: Any) -> bool:
    """True when *root* is an explicitly host-rooted local backend path.

    POSIX ``/``, ``\\``, and an empty string are the dashboard sentinel. On
    Windows the same sentinel is a drive root such as ``C:/``. A missing
    ``root_dir`` is left alone — harness already falls back to
    ``workspace_dir`` for local backends. A directory under a drive
    (``D:/octop-data``) is a real root and is not rewritten.
    """
    if root is None:
        return False
    text = str(root).strip()
    if text in ("/", "\\", ""):
        return True
    return _is_windows_drive_root(text)


def _is_windows_drive_root(text: str) -> bool:
    if os.name != "nt" or len(text) < 2 or not text[0].isalpha() or text[1] != ":":
        return False
    return text[2:] in {"", "/", "\\"}


def resolve_agent_backend_spec(
    spec: Any,
    *,
    repo: Any | None,
) -> Any:
    """Expand ``named`` refs (and composite trees) into harness-ready specs."""
    if spec is None:
        return None
    if not isinstance(spec, dict):
        return spec

    kind = spec.get("type")
    if kind == "named":
        name = spec.get("name")
        if not repo or not name:
            raise ValueError("named backend requires a configured storage backend name")
        row = repo.get_by_name(str(name))
        if row is None:
            raise ValueError(f"storage backend {name!r} not found")
        inner = row_to_backend_spec(row)
        if inner is None:
            raise ValueError(f"storage backend {name!r} is incomplete")
        return resolve_agent_backend_spec(inner, repo=repo)

    if kind == "composite":
        default = spec.get("default")
        if default is None:
            raise ValueError("composite backend requires a default sub-spec")
        routes = spec.get("routes") or {}
        if not isinstance(routes, dict):
            raise ValueError("composite backend routes must be a dict")
        return {
            "type": "composite",
            "default": resolve_agent_backend_spec(default, repo=repo),
            "routes": {
                str(prefix): resolve_agent_backend_spec(sub, repo=repo)
                for prefix, sub in routes.items()
            },
        }

    cleaned = dict(spec)
    if kind not in ("named", "composite") and "name" in cleaned:
        del cleaned["name"]
    if kind == "postgres":
        from octop.infra.backend.postgres_spec import normalize_postgres_spec

        return normalize_postgres_spec(cleaned)
    return cleaned


def collect_named_storage_backend_refs(spec: Any) -> set[str]:
    """Collect ``storage_backends.name`` values referenced by an agent backend spec tree."""
    if spec is None:
        return set()
    if isinstance(spec, str):
        if spec.startswith("named:"):
            return {spec.split(":", 1)[1]}
        return set()
    if not isinstance(spec, dict):
        return set()
    kind = spec.get("type")
    if kind == "named":
        name = spec.get("name")
        return {str(name)} if name else set()
    if kind == "composite":
        out: set[str] = set()
        out |= collect_named_storage_backend_refs(spec.get("default"))
        routes = spec.get("routes")
        if isinstance(routes, dict):
            for sub in routes.values():
                out |= collect_named_storage_backend_refs(sub)
        return out
    return set()


def rewrite_named_storage_backend_refs(spec: Any, *, old: str, new: str) -> Any:
    """Return a copy of *spec* with named storage refs rewritten from *old* → *new*."""
    if old == new:
        return spec
    if spec is None:
        return spec
    if isinstance(spec, str):
        if spec == f"named:{old}":
            return f"named:{new}"
        return spec
    if not isinstance(spec, dict):
        return spec
    kind = spec.get("type")
    if kind == "named":
        if spec.get("name") == old:
            return {**spec, "name": new}
        return spec
    if kind == "composite":
        out = dict(spec)
        if "default" in out:
            out["default"] = rewrite_named_storage_backend_refs(
                out.get("default"),
                old=old,
                new=new,
            )
        routes = out.get("routes")
        if isinstance(routes, dict):
            out["routes"] = {
                key: rewrite_named_storage_backend_refs(value, old=old, new=new)
                for key, value in routes.items()
            }
        return out
    return spec


def find_agents_using_storage_backend(
    *,
    agent_repo: Any,
    get_config: Any,
    backend_name: str,
) -> list[dict[str, str]]:
    """Return agents whose ``config.backend`` references *backend_name* (named / composite)."""
    refs: list[dict[str, str]] = []
    for row in agent_repo.list_all():
        cfg = get_config(row.agent_id)
        if not isinstance(cfg, dict):
            continue
        if backend_name in collect_named_storage_backend_refs(cfg.get("backend")):
            refs.append({"agent_id": row.agent_id, "name": row.name})
    return refs


def backend_spec_supports_execution(spec: Any) -> bool:
    """True when the backend spec resolves to a sandbox/shell backend.

    deepagents ``FilesystemMiddleware`` rejects filesystem ``permissions`` when
    the backend implements ``SandboxBackendProtocol`` (e.g. ``local_shell``).
    """
    if spec is None:
        return True
    if isinstance(spec, str):
        return spec in {"local_shell", "docker", "opensandbox", "cubesandbox", "e2b_compat"}
    if not isinstance(spec, dict):
        return False
    kind = spec.get("type")
    if kind in {"local_shell", "docker", "opensandbox", "cubesandbox", "e2b_compat"}:
        return True
    if kind == "composite":
        if backend_spec_supports_execution(spec.get("default")):
            return True
        routes = spec.get("routes")
        if isinstance(routes, dict):
            return any(backend_spec_supports_execution(route) for route in routes.values())
    return False


def backend_spec_can_execute_script(spec: Any) -> bool:
    """True when the default execution backend of *spec* runs shell commands.

    Unlike :func:`backend_spec_supports_execution`, ``CompositeBackend.execute``
    delegates only to ``default`` and never to path ``routes``.
    """
    if spec is None:
        return True
    if isinstance(spec, str):
        return spec in {"local_shell", "docker", "opensandbox", "cubesandbox", "e2b_compat"}
    if not isinstance(spec, dict):
        return False
    kind = spec.get("type")
    if kind in {"local_shell", "docker", "opensandbox", "cubesandbox", "e2b_compat"}:
        return True
    if kind == "composite":
        return backend_spec_can_execute_script(spec.get("default"))
    return False
