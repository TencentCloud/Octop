"""Map Octop ``storage_backends`` rows to octop-harness backend specs (no I/O)."""

from __future__ import annotations

import json
from typing import Any

from octop_harness.backends.e2b_compat_sandbox import (
    e2b_compat_spec_lifecycle,
    e2b_compat_spec_scope,
)

from octop.infra.db.repos.backends import BackendRow

_OBJECT_KINDS = frozenset({"cos", "s3", "oss", "obs", "tos", "custom"})
_AGENT_RESOLVABLE_KINDS = frozenset(
    {
        "cos",
        "s3",
        "oss",
        "obs",
        "tos",
        "custom",
        "filesystem",
        "shell",
        "postgres",
        "docker",
        "opensandbox",
        "cubesandbox",
        "e2b_compat",
    }
)
_OPENSANDBOX_PROTOCOLS = frozenset({"http", "https"})
_DEFAULT_OPENSANDBOX_IMAGE = "python:3.12"


def storage_backend_kind_agent_resolvable(kind: str) -> bool:
    """True when ``row_to_backend_spec`` may produce a harness spec for this kind."""
    return (kind or "").lower() in _AGENT_RESOLVABLE_KINDS


def _cube_scope(cfg: dict[str, Any]) -> str | None:
    """Cube only accepts agent or user. ``fixed`` is a Docker scope."""
    for key in ("sandbox_scope", "octop_scope"):
        scope = str(cfg.get(key) or "").strip().lower()
        if scope in {"agent", "user"}:
            return scope
    return None


def cube_spec_scope(spec: dict[str, Any]) -> str:
    """Effective CubeSandbox scope of a spec: ``agent`` unless ``user`` is set."""
    return _cube_scope(spec) or "agent"


def _parse_config_json(row: BackendRow) -> dict[str, Any]:
    if not row.config_json:
        return {}
    try:
        parsed = json.loads(row.config_json)
        return parsed if isinstance(parsed, dict) else {}
    except Exception:
        return {}


def row_to_backend_spec(row: BackendRow) -> dict[str, Any] | None:
    """Convert a DB row into a harness ``resolve_backend`` spec."""
    kind = (row.kind or "").lower()
    cfg = _parse_config_json(row)

    if kind == "cos":
        if not all((row.access_key, row.secret_key, row.bucket, row.region)):
            return None
        spec: dict[str, Any] = {
            "type": "cos",
            "bucket": row.bucket,
            "region": row.region,
            "secret_id": row.access_key,
            "secret_key": row.secret_key,
        }
        if row.endpoint:
            spec["endpoint"] = row.endpoint
        if cfg.get("prefix"):
            spec["prefix"] = cfg["prefix"]
        return spec

    if kind == "oss":
        if not all((row.access_key, row.secret_key, row.bucket, row.endpoint)):
            return None
        spec = {
            "type": "oss",
            "bucket": row.bucket,
            "endpoint": row.endpoint,
            "access_key_id": row.access_key,
            "access_key_secret": row.secret_key,
        }
        if cfg.get("prefix"):
            spec["prefix"] = cfg["prefix"]
        spec.update({k: v for k, v in cfg.items() if k not in spec})
        return spec

    if kind == "obs":
        if not all((row.access_key, row.secret_key, row.bucket, row.endpoint)):
            return None
        spec = {
            "type": "obs",
            "bucket": row.bucket,
            "endpoint": row.endpoint,
            "access_key_id": row.access_key,
            "secret_access_key": row.secret_key,
        }
        if cfg.get("prefix"):
            spec["prefix"] = cfg["prefix"]
        spec.update({k: v for k, v in cfg.items() if k not in spec})
        return spec

    if kind == "tos":
        if not all((row.access_key, row.secret_key, row.bucket, row.region, row.endpoint)):
            return None
        spec = {
            "type": "tos",
            "bucket": row.bucket,
            "region": row.region,
            "endpoint": row.endpoint,
            "access_key_id": row.access_key,
            "secret_access_key": row.secret_key,
        }
        if cfg.get("prefix"):
            spec["prefix"] = cfg["prefix"]
        token = cfg.get("security_token")
        if token:
            spec["security_token"] = token
        return spec

    if kind in _OBJECT_KINDS - {"cos", "oss", "obs", "tos"}:
        # Generic S3-compatible (AWS S3, MinIO, custom, …)
        if not all((row.access_key, row.secret_key, row.bucket)):
            return None
        spec = {
            "type": "s3",
            "bucket": row.bucket,
            "access_key_id": row.access_key,
            "secret_access_key": row.secret_key,
        }
        if row.region:
            spec["region"] = row.region
        if row.endpoint:
            spec["endpoint_url"] = (
                row.endpoint if "://" in row.endpoint else f"https://{row.endpoint}"
            )
        spec.update({k: v for k, v in cfg.items() if k not in spec})
        return spec

    if kind == "filesystem":
        root = cfg.get("root_dir") or cfg.get("path") or row.bucket
        if not root:
            return None
        return {"type": "filesystem", "root_dir": str(root), "virtual_mode": True}

    if kind == "shell":
        root = cfg.get("root_dir") or row.bucket or "/"
        return {"type": "local_shell", "root_dir": str(root), "virtual_mode": True}

    if kind == "postgres":
        from octop.infra.backend.postgres_spec import row_to_postgres_spec

        return row_to_postgres_spec(row, cfg)

    if kind == "docker":
        image = cfg.get("image") or row.bucket
        if not image:
            return None
        from octop.infra.backend.docker_spec import apply_docker_cfg_keys

        spec = {"type": "docker", "image": str(image)}
        apply_docker_cfg_keys(spec, cfg)
        from octop.infra.backend.docker_spec import (
            docker_connection_from_row,
            strip_docker_connection,
        )

        spec = strip_docker_connection(spec)
        spec.update(docker_connection_from_row(row))
        return spec

    if kind == "cubesandbox":
        template = str(cfg.get("template") or row.bucket or "").strip()
        if not template:
            return None
        cube_spec: dict[str, Any] = {
            "type": "cubesandbox",
            "template": template,
        }
        for key in ("timeout", "command_timeout"):
            raw = cfg.get(key)
            if isinstance(raw, int) and not isinstance(raw, bool) and raw > 0:
                cube_spec[key] = raw
        scope = _cube_scope(cfg)
        if scope:
            cube_spec["octop_scope"] = scope
        from octop.infra.backend.cube_spec import cube_connection_from_row

        cube_spec.update(cube_connection_from_row(row))
        return cube_spec

    if kind == "opensandbox":
        image = cfg.get("image") or row.bucket or _DEFAULT_OPENSANDBOX_IMAGE
        spec = {"type": "opensandbox", "image": str(image)}
        api_key = row.secret_key or cfg.get("api_key")
        if api_key:
            spec["api_key"] = api_key
        domain = row.endpoint or cfg.get("domain")
        if domain:
            spec["domain"] = str(domain)
        protocol = str(row.region or cfg.get("protocol") or "http").strip().lower()
        spec["protocol"] = protocol if protocol in _OPENSANDBOX_PROTOCOLS else "http"
        for key in ("timeout", "command_timeout", "use_server_proxy"):
            if key in cfg:
                spec[key] = cfg[key]
        lifecycle = str(cfg.get("lifecycle") or "persistent").strip().lower()
        spec["lifecycle"] = lifecycle if lifecycle in {"ephemeral", "persistent"} else "persistent"
        if spec["lifecycle"] == "persistent":
            scope = str(cfg.get("sandbox_scope") or cfg.get("octop_scope") or "")
            spec["octop_scope"] = "user" if scope == "user" else "agent"
        return spec

    if kind == "e2b_compat":
        template = str(cfg.get("template") or row.bucket or "").strip()
        lifecycle = e2b_compat_spec_lifecycle(cfg)
        e2b_spec: dict[str, Any] = {
            "type": "e2b_compat",
            "lifecycle": lifecycle,
        }
        if row.name:
            e2b_spec["octop_backend"] = row.name
        if template:
            e2b_spec["template"] = template
        for key in ("timeout", "command_timeout"):
            raw = cfg.get(key)
            if isinstance(raw, int) and not isinstance(raw, bool) and raw > 0:
                e2b_spec[key] = raw
        if isinstance(cfg.get("auto_pause"), bool):
            e2b_spec["auto_pause"] = cfg["auto_pause"]
        if lifecycle == "persistent":
            e2b_spec["octop_scope"] = e2b_compat_spec_scope(cfg)
        api_url = str(row.endpoint or cfg.get("api_url") or "").strip()
        if api_url:
            e2b_spec["api_url"] = api_url
        api_key = str(row.secret_key or cfg.get("api_key") or "").strip()
        if api_key:
            e2b_spec["api_key"] = api_key
        domain = str(row.region or cfg.get("domain") or "").strip()
        if domain:
            e2b_spec["domain"] = domain
        return e2b_spec

    return None


def storage_spec_previewable(spec: Any) -> bool:
    """Whether Admin storage UI may browse this backend's files.

    OpenSandbox is an agent-lifecycle remote sandbox (create on start, destroy
    on stop), so it is not browseable unless ``previewable`` is set.
    """
    if not isinstance(spec, dict):
        return True
    kind = str(spec.get("type") or "").lower()
    if kind in {"cubesandbox", "e2b_compat"}:
        return False
    if kind == "opensandbox":
        if "previewable" in spec:
            return bool(spec["previewable"])
        return False
    from octop.infra.backend.docker_spec import docker_spec_previewable

    return docker_spec_previewable(spec)
