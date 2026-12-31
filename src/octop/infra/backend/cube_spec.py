"""CubeSandbox connection fields stored on named storage backends.

Named backends are admin-configured, so their API URL, key, and CA path are
trusted. Inline agent specs still drop those keys and fall back to the
process environment.
"""

from __future__ import annotations

import json
import os
from typing import Any

from octop.infra.db.repos.backends import BackendRow

DEFAULT_CUBE_API_URL = "http://127.0.0.1:3000"
DEFAULT_CUBE_API_KEY = "e2b_000000"
_CONNECTION_KEYS = ("api_url", "api_key", "ssl_cert_file", "lock_dsn", "sandbox_id")


def parse_cube_config(row: BackendRow) -> dict[str, Any]:
    if not row.config_json:
        return {}
    try:
        parsed = json.loads(row.config_json)
    except Exception:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def cube_connection_from_row(row: Any) -> dict[str, Any]:
    """Trusted Cube connection values from a storage-backend row."""
    cfg = parse_cube_config(row)
    out: dict[str, Any] = {}
    api_url = str(row.endpoint or cfg.get("api_url") or "").strip()
    if api_url:
        out["api_url"] = api_url
    api_key = str(row.secret_key or cfg.get("api_key") or "").strip()
    if api_key:
        out["api_key"] = api_key
    ssl_cert_file = str(cfg.get("ssl_cert_file") or "").strip()
    if ssl_cert_file:
        out["ssl_cert_file"] = ssl_cert_file
    return out


def apply_cube_ssl_cert(spec: Any) -> Any:
    """Apply ``ssl_cert_file`` to the process env and drop it from the spec.

    ``CubeSandbox`` does not accept that kwarg. ``SSL_CERT_FILE`` is process-wide,
    which matches a host that talks to one Cube cluster.
    """
    if not isinstance(spec, dict):
        return spec
    kind = str(spec.get("type") or "").lower()
    if kind == "composite":
        out = dict(spec)
        if "default" in out:
            out["default"] = apply_cube_ssl_cert(out.get("default"))
        routes = out.get("routes")
        if isinstance(routes, dict):
            out["routes"] = {
                str(prefix): apply_cube_ssl_cert(sub) for prefix, sub in routes.items()
            }
        return out
    if kind != "cubesandbox":
        return spec
    path = str(spec.get("ssl_cert_file") or "").strip()
    if not path:
        if "ssl_cert_file" not in spec:
            return spec
        out = dict(spec)
        out.pop("ssl_cert_file", None)
        return out
    if os.path.isfile(path):
        os.environ["SSL_CERT_FILE"] = path
    out = dict(spec)
    out.pop("ssl_cert_file", None)
    return out


def overlay_named_cube_connection(prepared: Any, original: Any, repo: Any | None) -> Any:
    """Copy connection fields from named Cube backends onto a prepared spec tree."""
    if repo is None or original is None:
        return prepared
    original = _as_named_spec(original)
    if isinstance(original, dict) and original.get("type") == "named":
        name = str(original.get("name") or "").strip()
        if not name:
            return prepared
        row = repo.get_by_name(name)
        if row is None or (row.kind or "").lower() != "cubesandbox":
            return prepared
        if not isinstance(prepared, dict) or prepared.get("type") != "cubesandbox":
            return prepared
        merged = dict(prepared)
        merged.update(cube_connection_from_row(row))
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
            "default": overlay_named_cube_connection(
                prepared.get("default"), original.get("default"), repo
            ),
            "routes": {
                str(prefix): overlay_named_cube_connection(
                    routes_prep.get(prefix), routes_orig.get(prefix), repo
                )
                for prefix in routes_prep
            },
        }
    return prepared


def _as_named_spec(spec: Any) -> Any:
    if isinstance(spec, str) and spec.startswith("named:"):
        return {"type": "named", "name": spec.split(":", 1)[1]}
    return spec


def strip_cube_connection(spec: dict[str, Any]) -> dict[str, Any]:
    """Return *spec* without Cube connection keys."""
    return {key: value for key, value in spec.items() if key not in _CONNECTION_KEYS}
