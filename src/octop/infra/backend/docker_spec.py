"""Octop helpers for harness ``type: "docker"`` backend specs."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, cast

logger = logging.getLogger(__name__)

DEFAULT_SANDBOX_PREFIX = "octop_sandbox"
_DOCKER_CONNECTION_KEYS = ("base_url", "docker_host", "tls_cert_path", "tls_verify")

# ``volumes`` stays in the stored spec. ``omit_docker_volumes`` drops it before
# a sandbox container is created, including when Octop itself runs in a container.
_DOCKER_PASSTHROUGH_KEYS = (
    "allow_network",
    "memory",
    "cpus",
    "pids_limit",
    "command_timeout",
    "max_output_bytes",
    "auto_remove",
    "workspace_path",
    "volumes",
    "environment",
    "environment_file",
    "agent_id",
    "container_name",
    "sandbox_scope",
    "sandbox_prefix",
    "username",
    "sandbox_id",
    "previewable",
    "base_url",
    "docker_host",
    "tls_cert_path",
    "tls_verify",
)


def apply_docker_cfg_keys(spec: dict[str, Any], cfg: dict[str, Any]) -> None:
    """Copy known docker config keys from *cfg* onto *spec* (in place)."""
    for key in _DOCKER_PASSTHROUGH_KEYS:
        if key in cfg:
            spec[key] = cfg[key]


def normalize_docker_host(raw: str | None) -> str:
    """Return a Docker API URL, or ``""`` when the backend uses the local daemon."""
    text = str(raw or "").strip()
    if not text:
        return ""
    if "://" in text:
        return text
    return f"tcp://{text}"


def docker_connection_from_row(row: Any) -> dict[str, Any]:
    """Trusted Docker connection values from a named storage-backend row."""
    cfg: dict[str, Any] = {}
    raw_cfg = getattr(row, "config_json", None)
    if raw_cfg:
        try:
            import json

            parsed = json.loads(raw_cfg)
            if isinstance(parsed, dict):
                cfg = parsed
        except Exception:
            cfg = {}
    out: dict[str, Any] = {}
    host = normalize_docker_host(
        getattr(row, "endpoint", None) or cfg.get("base_url") or cfg.get("docker_host")
    )
    if host:
        out["base_url"] = host
        tls_cert_path = str(cfg.get("tls_cert_path") or "").strip()
        if tls_cert_path:
            out["tls_cert_path"] = tls_cert_path
        if "tls_verify" in cfg:
            out["tls_verify"] = bool(cfg.get("tls_verify"))
    return out


def docker_cluster_id(spec: dict[str, Any] | None = None) -> str:
    spec = spec if isinstance(spec, dict) else {}
    host = normalize_docker_host(spec.get("base_url") or spec.get("docker_host"))
    return host or "local"


def docker_spec_remote(spec: Any) -> bool:
    if not isinstance(spec, dict):
        return False
    return bool(normalize_docker_host(spec.get("base_url") or spec.get("docker_host")))


def strip_docker_connection(spec: dict[str, Any]) -> dict[str, Any]:
    """Return *spec* without Docker daemon connection keys."""
    return {key: value for key, value in spec.items() if key not in _DOCKER_CONNECTION_KEYS}


def overlay_named_docker_connection(prepared: Any, original: Any, repo: Any | None) -> Any:
    """Copy connection fields from named Docker backends onto a prepared spec tree."""
    if original is None:
        if isinstance(prepared, dict) and prepared.get("type") == "docker":
            return strip_docker_connection(prepared)
        return prepared
    if repo is None:
        original_named = _as_named_spec(original)
        named = isinstance(original_named, dict) and original_named.get("type") == "named"
        if isinstance(prepared, dict) and prepared.get("type") == "docker" and not named:
            return strip_docker_connection(prepared)
        return prepared
    original = _as_named_spec(original)
    if isinstance(original, dict) and original.get("type") == "named":
        name = str(original.get("name") or "").strip()
        if not name:
            return prepared
        row = repo.get_by_name(name)
        if row is None or (getattr(row, "kind", "") or "").lower() != "docker":
            return prepared
        if not isinstance(prepared, dict) or prepared.get("type") != "docker":
            return prepared
        merged = strip_docker_connection(prepared)
        merged.update(docker_connection_from_row(row))
        return merged
    if (
        isinstance(original, dict)
        and original.get("type") == "composite"
        and isinstance(prepared, dict)
        and prepared.get("type") == "composite"
    ):
        raw_orig = original.get("routes")
        raw_prep = prepared.get("routes")
        routes_orig: dict[str, Any] = raw_orig if isinstance(raw_orig, dict) else {}
        routes_prep: dict[str, Any] = raw_prep if isinstance(raw_prep, dict) else {}
        return {
            **prepared,
            "default": overlay_named_docker_connection(
                prepared.get("default"), original.get("default"), repo
            ),
            "routes": {
                str(prefix): overlay_named_docker_connection(
                    routes_prep.get(prefix), routes_orig.get(prefix), repo
                )
                for prefix in routes_prep
            },
        }
    if isinstance(prepared, dict) and prepared.get("type") == "docker":
        return strip_docker_connection(prepared)
    return prepared


def _as_named_spec(spec: Any) -> Any:
    if isinstance(spec, str) and spec.startswith("named:"):
        return {"type": "named", "name": spec.split(":", 1)[1]}
    return spec


def omit_docker_volumes(spec: Any) -> Any:
    """Drop ``volumes`` from docker specs before they reach the daemon.

    A sandbox container is created through the Docker API. A caller-supplied
    ``volumes`` entry is a host bind mount, so an agent or storage spec must
    not be able to attach an arbitrary host directory. Operator mounts belong
    on the Octop service itself, not on a per-agent spec. Stored specs keep
    the key; only the runtime spec passed to harness is stripped.

    A returned docker or composite dict is a shallow copy when a mount was
    removed. Specs without ``volumes`` are returned unchanged.
    """
    if not isinstance(spec, dict):
        return spec
    kind = str(spec.get("type") or "").strip().lower()
    if kind == "docker":
        if "volumes" not in spec:
            return spec
        logger.warning("ignoring docker backend volumes; host mounts are not allowed")
        out = dict(spec)
        out.pop("volumes", None)
        return out
    if kind != "composite":
        return spec
    out = dict(spec)
    changed = False
    default = out.get("default")
    if isinstance(default, dict):
        stripped = omit_docker_volumes(default)
        if stripped is not default:
            out["default"] = stripped
            changed = True
    routes = out.get("routes")
    if isinstance(routes, dict):
        new_routes: dict[str, Any] = {}
        routes_changed = False
        for prefix, route in routes.items():
            if isinstance(route, dict):
                stripped = omit_docker_volumes(route)
                new_routes[str(prefix)] = stripped
                routes_changed = routes_changed or stripped is not route
            else:
                new_routes[str(prefix)] = route
        if routes_changed:
            out["routes"] = new_routes
            changed = True
    return out if changed else spec


def docker_spec_previewable(spec: Any) -> bool:
    """Whether Admin storage UI may browse this backend's files (``/admin/backend``).

    Expert workspace preview is always available and does not use this flag.
    Non-docker backends are always browseable. For docker, only ``fixed``
    scope is browseable by default (or an explicit ``previewable`` flag).
    """
    if not isinstance(spec, dict):
        return True
    if str(spec.get("type") or "").lower() != "docker":
        return True
    if "previewable" in spec:
        return bool(spec["previewable"])
    return str(spec.get("sandbox_scope") or "agent").strip().lower() == "fixed"


def enrich_docker_backend_spec(
    spec: dict[str, Any],
    *,
    agent_id: str,
    username: str | None = None,
    project_id: str | None = None,
) -> dict[str, Any]:
    """Inject Octop defaults into a docker harness spec (does not overwrite set keys).

    - ``sandbox_prefix`` defaults to ``octop_sandbox``
    - ``sandbox_scope`` defaults to ``agent`` (or ``project`` when *project_id* is set
      and the spec did not explicitly pin another scope)
    - ``project`` scope: maps onto harness ``sandbox_scope='fixed'`` with deterministic
      ``sandbox_id = f"{prefix}_project_{project_id}"`` and default ``workspace_path``
      ``/workspaces/{project_id}``.
    - ``agent`` scope: set ``agent_id`` when missing
    - ``user`` scope: set ``username`` from the owner when missing (and when *project_id*
      is provided, default ``workspace_path`` to ``/workspaces/{project_id}``).
    """
    if str(spec.get("type") or "").lower() != "docker":
        return spec
    out = cast(dict[str, Any], omit_docker_volumes(spec))
    if out is spec:
        out = dict(spec)
    prefix = (
        str(out.get("sandbox_prefix") or DEFAULT_SANDBOX_PREFIX).strip() or DEFAULT_SANDBOX_PREFIX
    )
    out["sandbox_prefix"] = prefix
    default_scope = "project" if project_id else "agent"
    scope = str(out.get("sandbox_scope") or default_scope).strip().lower() or default_scope
    if scope == "project" and project_id:
        out["sandbox_scope"] = "fixed"
        out.setdefault("sandbox_id", f"{prefix}_project_{project_id}")
        out.setdefault("workspace_path", f"/workspaces/{project_id}")
        return out
    out["sandbox_scope"] = scope
    if scope == "agent":
        out.setdefault("agent_id", agent_id)
    elif scope == "user":
        if username and not out.get("username"):
            out["username"] = username
        if project_id:
            out.setdefault("workspace_path", f"/workspaces/{project_id}")
    return out


def inject_docker_global_environment(
    spec: dict[str, Any],
    env_file: str | Path | None,
) -> dict[str, Any]:
    """Point a docker spec at Admin ``~/.octop/env`` (re-read on each execute)."""
    if str(spec.get("type") or "").lower() != "docker":
        return spec
    out = dict(spec)
    if env_file is not None:
        out["environment_file"] = str(env_file)
    return out
