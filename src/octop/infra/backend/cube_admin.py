"""Admin helpers for CubeSandbox backend forms: CA files and template list."""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from octop.infra.utils.cube_env import default_ssl_cert_file
from octop.infra.utils.host_dirs import host_path_text, normalize_host_path

_LIST_TIMEOUT_SEC = 8
_MAX_LIST_ENTRIES = 1000
_CERT_SUFFIXES = (".pem", ".crt", ".cer", ".cert")
_DENIED_PREFIXES_POSIX = ("/proc", "/sys", "/dev")


def _posix_logical(path: Path) -> str:
    text = path.as_posix()
    if text == "/private" or text.startswith("/private/"):
        return text[len("/private") :] or "/"
    return text


def assert_cube_cert_browse_path(path: str) -> Path:
    """Resolve *path* for the admin CA picker.

    Workspace pickers deny ``/etc`` and ``/root``. The mkcert CA lives under
    those trees on a typical Cube install, so this admin-only browser only
    blocks kernel mounts.
    """
    if not path or "\0" in path:
        raise ValueError("invalid path")
    try:
        resolved_s = os.fspath(normalize_host_path(path))
    except OSError as exc:
        raise ValueError("invalid path") from exc
    if not os.path.isabs(resolved_s):
        raise ValueError("path must be absolute")
    resolved = Path(resolved_s)
    if os.name == "posix":
        text = _posix_logical(resolved)
        denied = any(
            text == prefix or text.startswith(f"{prefix}/") for prefix in _DENIED_PREFIXES_POSIX
        )
        if denied:
            raise ValueError("path not allowed")
    return resolved


def _is_cert_file(path: Path) -> bool:
    return path.suffix.lower() in _CERT_SUFFIXES


def _parent_text(resolved: Path) -> str | None:
    parent = resolved.parent
    if parent == resolved:
        return None
    return host_path_text(parent)


def _existing_cert_browse_dir(path: str) -> Path:
    """Return a readable directory for *path*, climbing parents when it is missing."""
    root = assert_cube_cert_browse_path(path)
    if root.is_file():
        return root.parent
    if root.is_dir():
        return root
    current = root
    while current != current.parent:
        current = current.parent
        try:
            safe = assert_cube_cert_browse_path(str(current))
        except ValueError:
            break
        if safe.is_dir():
            return safe
    raise ValueError(f"not a directory: {path}")


def list_cube_cert_entries(path: str) -> dict[str, Any]:
    """List child directories and certificate files under *path*."""
    root = _existing_cert_browse_dir(path)

    dirs: list[dict[str, str]] = []
    files: list[dict[str, str]] = []
    try:
        children = sorted(root.iterdir(), key=lambda p: p.name.lower())
    except PermissionError as exc:
        raise ValueError(f"permission denied: {path}") from exc

    for child in children:
        if len(dirs) + len(files) >= _MAX_LIST_ENTRIES:
            break
        try:
            resolved = Path(os.path.realpath(str(child)))
            if os.name == "posix":
                text = _posix_logical(resolved)
                if any(
                    text == prefix or text.startswith(f"{prefix}/")
                    for prefix in _DENIED_PREFIXES_POSIX
                ):
                    continue
            if resolved.is_dir():
                if not os.access(resolved, os.R_OK | os.X_OK):
                    continue
                dirs.append({"path": host_path_text(resolved), "name": child.name})
                continue
            if resolved.is_file() and _is_cert_file(resolved):
                if not os.access(resolved, os.R_OK):
                    continue
                files.append({"path": host_path_text(resolved), "name": child.name})
        except OSError:
            continue

    default_path = default_ssl_cert_file()
    default_exists = False
    if default_path:
        try:
            default_exists = Path(default_path).is_file()
        except OSError:
            default_exists = False
    return {
        "path": host_path_text(root),
        "parent": _parent_text(root),
        "dirs": dirs,
        "files": files,
        "default_path": default_path,
        "default_exists": default_exists,
    }


def cube_cert_start_path(preferred: str | None = None) -> str:
    """Pick a readable directory to open the CA picker."""
    candidates: list[str] = []
    raw = (preferred or "").strip()
    if raw:
        candidates.append(raw)
    default_cert = default_ssl_cert_file()
    if default_cert:
        candidates.append(default_cert)
    candidates.append(str(Path.home()))
    candidates.append("/" if os.name == "posix" else str(Path.home().anchor))
    for candidate in candidates:
        try:
            listing = list_cube_cert_entries(candidate)
        except ValueError:
            continue
        return str(listing["path"])
    return "/" if os.name == "posix" else str(Path.home().anchor)


def _normalize_api_url(api_url: str) -> str:
    text = api_url.strip().rstrip("/")
    parsed = urlsplit(text)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("api_url must be an http(s) URL")
    return text


def _template_row(raw: Any) -> dict[str, str] | None:
    if not isinstance(raw, dict):
        return None
    template_id = str(raw.get("templateID") or raw.get("template_id") or "").strip()
    if not template_id or template_id.startswith("snap-"):
        return None
    aliases = raw.get("aliases") or []
    name = ""
    if isinstance(aliases, list) and aliases:
        name = str(aliases[0] or "").strip()
    if not name:
        name = str(raw.get("name") or "").strip()
    return {
        "template_id": template_id,
        "name": name,
        "status": str(raw.get("status") or "").strip(),
        "image_info": str(raw.get("imageInfo") or raw.get("image_info") or "").strip(),
    }


def list_cube_templates(*, api_url: str, api_key: str) -> dict[str, Any]:
    """GET ``{api_url}/templates`` and return normalized template rows.

    Never raises for a down API — the form falls back to manual ID entry.
    """
    try:
        base = _normalize_api_url(api_url)
    except ValueError as exc:
        return {"ok": False, "detail": str(exc), "templates": []}

    headers = {"Accept": "application/json"}
    key = api_key.strip()
    if key:
        headers["X-API-Key"] = key
    request = urllib.request.Request(f"{base}/templates", headers=headers, method="GET")
    try:
        with urllib.request.urlopen(request, timeout=_LIST_TIMEOUT_SEC) as response:
            payload = json.loads(response.read().decode("utf-8") or "[]")
    except urllib.error.HTTPError as exc:
        detail = f"HTTP {exc.code}"
        try:
            body = exc.read().decode("utf-8", errors="replace")
            parsed = json.loads(body) if body else {}
            if isinstance(parsed, dict):
                detail = str(parsed.get("message") or parsed.get("detail") or detail)
        except Exception:
            pass
        return {"ok": False, "detail": detail, "templates": []}
    except (
        OSError,
        urllib.error.URLError,
        TimeoutError,
        ValueError,
        json.JSONDecodeError,
    ) as exc:
        return {"ok": False, "detail": str(exc), "templates": []}

    rows_raw: Any = payload
    if isinstance(payload, dict):
        rows_raw = payload.get("templates") or payload.get("items") or []
    if not isinstance(rows_raw, list):
        return {"ok": False, "detail": "unexpected templates payload", "templates": []}

    templates: list[dict[str, str]] = []
    for item in rows_raw:
        row = _template_row(item)
        if row is not None:
            templates.append(row)
    templates.sort(
        key=lambda row: (
            0 if row["status"].upper() in {"", "READY"} else 1,
            row["name"] or row["template_id"],
        )
    )
    return {"ok": True, "templates": templates}
