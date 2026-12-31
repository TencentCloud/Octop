"""Binary file I/O and dashboard media preview through ``agent.workspace``.

Dashboard / gateway code uses this module — **not**
:class:`~octop.infra.gateway.media.ingress.AgentBackedMediaBackend`,
which is only the octop-gateway ``MediaBackend`` adapter for IM ingress.

Path rule for ``BackendWorkspace``
----------------------------------
Prefer workspace-relative ``outbound/`` / ``inbound/`` keys when present in the
source. Otherwise pass the original absolute/relative path through unchanged —
do not rewrite or collapse forms. When BackendWorkspace cannot open a host
absolute path (notably Windows drive-letter paths), fall back to a guarded
host ``Path.read_bytes`` for allowlisted locations.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import logging
import mimetypes
import os
import posixpath
import re
import tempfile
import time
import urllib.parse
import urllib.request
from collections.abc import Sequence
from pathlib import Path
from typing import TYPE_CHECKING

from octop.infra.agents.workspace.dir import (
    control_plane_roots,
    is_agent_owned_control_plane_subdir,
)
from octop.infra.gateway.media.attachment_hints import is_preview_media_type
from octop.infra.gateway.media.constants import OUTBOUND_DIR
from octop.infra.utils.browser_media import legacy_harness_screenshots_dir

if TYPE_CHECKING:
    from octop_harness.backends.workspace import BackendWorkspace

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Host filesystem path guards
# ---------------------------------------------------------------------------

# New default is ``~/.octop-browser``; keep ``~/.harness-browser`` as a deny
# source so leftover profiles cannot be downloaded after migration.
_DENIED_BROWSER_HOME_SEGMENTS = (".harness-browser", ".octop-browser")


def _contains_denied_browser_home(text: str) -> bool:
    lowered = text.replace("\\", "/").lower()
    return any(segment in lowered for segment in _DENIED_BROWSER_HOME_SEGMENTS)


def _dir_prefix(path: str) -> str:
    return path if path.endswith(os.sep) else path + os.sep


def _temp_root_prefixes() -> tuple[str, ...]:
    roots: list[str] = []
    if os.name == "nt":
        for key in ("TEMP", "TMP"):
            value = os.environ.get(key, "").strip()
            if value:
                with contextlib.suppress(OSError, ValueError):
                    roots.append(os.path.realpath(value))
        local_app = os.environ.get("LOCALAPPDATA", "").strip()
        if local_app:
            with contextlib.suppress(OSError, ValueError):
                roots.append(os.path.realpath(os.path.join(local_app, "Temp")))
        with contextlib.suppress(OSError, ValueError):
            roots.append(os.path.realpath(tempfile.gettempdir()))
    else:
        with contextlib.suppress(OSError, ValueError):
            roots.append(os.path.realpath(tempfile.gettempdir()))
        roots.extend(("/tmp", "/private/tmp"))
    seen: list[str] = []
    for root in roots:
        if not root:
            continue
        prefix = _dir_prefix(root)
        if prefix not in seen:
            seen.append(prefix)
    return tuple(seen)


def is_allowed_host_temp_path(resolved: Path) -> bool:
    """True when *resolved* is a regular file under an OS temp directory."""
    raw = os.fspath(resolved)
    if not raw or "\0" in raw:
        return False
    try:
        target = os.path.realpath(raw)
    except (OSError, ValueError):
        return False
    prefixes = _temp_root_prefixes()
    if not prefixes:
        return False
    if target.startswith(prefixes):
        try:
            return os.path.isfile(target)
        except OSError:
            return False
    return False


def file_url_to_abs_path(file_url: str) -> str:
    parsed = urllib.parse.urlparse(file_url)
    path = parsed.path
    # file:///C:/… — Windows drive in URL path
    if len(path) >= 3 and path[0] == "/" and path[2] == ":":
        return str(Path(urllib.parse.unquote(path[1:])))
    # Unix absolute (file:///Users/…) — keep forward slashes; url2pathname
    # would produce \Users\… on Windows and break cross-platform semantics.
    if path.startswith("/"):
        return urllib.parse.unquote(path)
    return str(Path(urllib.parse.unquote(urllib.request.url2pathname(path))))


def agent_id_from_workspace_path(path: str) -> str | None:
    match = re.search(r"/agents/([A-Z0-9]+)/", path, re.IGNORECASE)
    return match.group(1) if match else None


def resolve_media_agent_id(chat_agent_id: str, raw_url: str) -> str:
    return agent_id_from_workspace_path(raw_url) or chat_agent_id


def _has_parent_segment(path: str) -> bool:
    return any(part == ".." for part in path.replace("\\", "/").split("/"))


def extract_workspace_rel(path: str) -> str | None:
    """Return ``outbound/…`` or ``inbound/…`` when present in *path* (any common shape)."""
    raw = path.strip()
    fs_path = file_url_to_abs_path(raw) if raw.startswith("file://") else raw.lstrip("/")
    normalized = fs_path.replace("\\", "/")
    if _has_parent_segment(normalized):
        return None
    if normalized.startswith(("outbound/", "inbound/")):
        return normalized
    for marker in ("/outbound/", "/inbound/"):
        if marker in normalized:
            rel = normalized[normalized.index(marker) + 1 :]
            if _has_parent_segment(rel):
                return None
            return rel
    return None


def workspace_download_url(agent_id: str, workspace_path: str) -> str:
    """Build a dashboard download URL for a workspace or host-absolute path.

    Absolute / ``file://`` paths are passed through (``from_workspace=false``
    default treats leading ``/`` as host-absolute). Relative workspace keys
    are passed without a leading slash so they stay workspace-relative.
    """
    raw = workspace_path.strip()
    if (
        raw.startswith("file://")
        or raw.startswith("/")
        or (len(raw) >= 2 and raw[1] == ":")
        or raw.startswith("\\\\")
    ):
        path_param = raw
    else:
        rel = extract_workspace_rel(raw) or raw.lstrip("/")
        path_param = rel
    return (
        f"/api/agents/{agent_id}/workspace/download?path={urllib.parse.quote(path_param, safe='')}"
    )


def media_preview_url(agent_id: str, source: str, mime_hint: str = "") -> str:
    params: dict[str, str] = {"source": source}
    if mime_hint:
        params["mime_type"] = mime_hint
    return f"/api/agents/{agent_id}/media/preview?{urllib.parse.urlencode(params)}"


def backend_workspace_path(source: str) -> str | None:
    """Single path to pass to ``BackendWorkspace`` for *source*.

    Absolute (``/…`` or ``file://…``) → absolute host/workspace path, unchanged.
    Relative → relative, unchanged (no leading-slash stripping beyond file://).
    """
    raw = (source or "").strip()
    if not raw:
        return None
    if raw.startswith("file://"):
        return file_url_to_abs_path(raw)
    return raw


def dashboard_media_url(agent_id: str, raw_url: str, mime: str = "") -> str | None:
    """Sync dashboard URL — preserve absolute tool paths as ``file://`` preview sources."""
    media_agent = resolve_media_agent_id(agent_id, raw_url)
    raw = raw_url.strip()
    if not raw:
        return None
    if raw.startswith("file://"):
        return media_preview_url(media_agent, raw, mime)
    if raw.startswith("/"):
        return media_preview_url(media_agent, f"file://{raw}", mime)
    return media_preview_url(media_agent, raw, mime)


async def resolve_dashboard_media_url(
    workspace: BackendWorkspace,
    agent_id: str,
    raw_url: str,
    *,
    filename: str = "",
    mime: str = "",
) -> str:
    """Import external files when needed; preview URL keeps the original path shape."""
    media_agent = resolve_media_agent_id(agent_id, raw_url)
    raw = raw_url.strip()
    if raw.startswith("file://"):
        await ensure_workspace_media_path(workspace, raw, filename=filename, mime=mime)
        return media_preview_url(media_agent, raw, mime)
    if raw.startswith("/"):
        file_url = f"file://{raw}"
        await ensure_workspace_media_path(workspace, file_url, filename=filename, mime=mime)
        return media_preview_url(media_agent, file_url, mime)
    return media_preview_url(media_agent, raw, mime)


def _guess_mime(path: str, hint: str = "") -> str:
    if hint:
        return hint.split(";", 1)[0].strip().lower()
    guessed, _ = mimetypes.guess_type(path)
    return (guessed or "application/octet-stream").lower()


def is_previewable_mime(mime: str) -> bool:
    return is_preview_media_type(mime)


def _matches_posix_prefix(norm: str, prefix: str) -> bool:
    return norm == prefix.rstrip("/") or norm.startswith(prefix)


def _is_root_home_allowed(
    resolved: Path,
    *,
    octop_roots: tuple[Path, ...] = (),
    agent_id: str | None = None,
) -> bool:
    """Exempt ``/root`` only for uid-0 process home or agent-owned ``OCTOP_HOME`` subdirs."""
    if os.name != "posix":
        return False
    try:
        root_home = Path(os.path.realpath("/root"))
        host_home = Path(os.path.realpath(os.path.expanduser(str(Path.home()))))
    except OSError:
        host_home = None
        root_home = Path("/root")
    if (
        host_home is not None
        and host_home != Path(host_home.anchor)
        and _is_under(host_home, root_home)
        and _is_under(resolved, host_home)
    ):
        return True
    return any(
        is_agent_owned_control_plane_subdir(
            resolved,
            octop_root=octop_root,
            agent_id=agent_id,
        )
        for octop_root in octop_roots
    )


def _is_denied_os_path(
    resolved: Path,
    *,
    octop_roots: tuple[Path, ...] = (),
    agent_id: str | None = None,
) -> bool:
    norm = os.fspath(resolved).replace("\\", "/").lower()
    if _contains_denied_browser_home(norm):
        return True
    if resolved == Path(resolved.anchor):
        return True
    if any(_matches_posix_prefix(norm, prefix) for prefix in _DENIED_HOST_DOWNLOAD_PREFIXES):
        return True
    if _matches_posix_prefix(norm, _ROOT_HOME_PREFIX) and not _is_root_home_allowed(
        resolved,
        octop_roots=octop_roots,
        agent_id=agent_id,
    ):
        return True
    return (
        len(norm) >= 2
        and norm[1] == ":"
        and any(norm.startswith(prefix) for prefix in _DENIED_WIN_DOWNLOAD_PREFIXES)
    )


def _is_under(child: Path, parent: Path) -> bool:
    child_n = os.path.normcase(os.fspath(child))
    parent_n = os.path.normcase(os.fspath(parent))
    if child_n == parent_n:
        return True
    if parent_n.endswith(os.sep):
        return child_n.startswith(parent_n)
    return child_n.startswith(parent_n + os.sep)


def _is_control_plane_protected(
    resolved: Path,
    *,
    workspace: Path,
    octop_roots: tuple[Path, ...],
    agent_id: str | None = None,
) -> bool:
    """True when *resolved* falls inside an Octop control-plane root outside *workspace*.

    Even if a legacy/misconfigured *workspace* points at ``OCTOP_HOME`` (or an
    ancestor such as ``$HOME``), control-plane files outside a legitimate
    ``agents/<id>`` or ``workspaces/<id>`` directory remain denied.
    """
    for octop_root in octop_roots:
        if _is_under(resolved, octop_root):
            if is_agent_owned_control_plane_subdir(
                workspace,
                octop_root=octop_root,
                agent_id=agent_id,
            ) and _is_under(resolved, workspace):
                continue
            return True
    return False


def _expand_host_path(raw: str) -> str | None:
    """Expand leading ``~`` for host-path validation; reject unexpanded ``~user``."""
    if not raw.startswith("~"):
        return raw
    expanded = os.path.expanduser(raw)
    if expanded.startswith("~"):
        return None
    return expanded


def _resolve_allowed_abs_path(
    abs_path: str,
    *,
    workspace: Path,
    control_plane_roots_extra: Sequence[Path] = (),
    agent_id: str | None = None,
) -> str | None:
    if not abs_path or "\0" in abs_path:
        return None
    expanded = _expand_host_path(abs_path.strip())
    if expanded is None:
        return None
    try:
        resolved = os.path.realpath(expanded)
        ws_real = os.path.realpath(os.fspath(workspace))
        shots_real = os.path.realpath(os.fspath(legacy_harness_screenshots_dir()))
    except (OSError, ValueError):
        return None
    resolved_path = Path(resolved)
    ws_path = Path(ws_real)
    octop_roots = control_plane_roots(extra_roots=control_plane_roots_extra)
    if _is_denied_os_path(resolved_path, octop_roots=octop_roots, agent_id=agent_id):
        return None
    if _is_control_plane_protected(
        resolved_path,
        workspace=ws_path,
        octop_roots=octop_roots,
        agent_id=agent_id,
    ):
        return None
    temp_prefixes = _temp_root_prefixes()
    if temp_prefixes and resolved.startswith(temp_prefixes):
        try:
            if os.path.isfile(resolved):
                return resolved
        except OSError:
            pass
    # Any file already inside the agent workspace (or legacy screenshots dir)
    # is previewable without duplicating into outbound/.
    allowed_prefixes = tuple(_dir_prefix(root) for root in (ws_real, shots_real) if root)
    if allowed_prefixes and resolved.startswith(allowed_prefixes):
        return resolved
    return None


def _abs_path_allowed(
    abs_path: str,
    *,
    workspace: Path,
    control_plane_roots_extra: Sequence[Path] = (),
    agent_id: str | None = None,
) -> bool:
    return (
        _resolve_allowed_abs_path(
            abs_path,
            workspace=workspace,
            control_plane_roots_extra=control_plane_roots_extra,
            agent_id=agent_id,
        )
        is not None
    )


_DENIED_HOST_DOWNLOAD_PREFIXES = (
    "/etc/",
    "/proc/",
    "/sys/",
    "/dev/",
    "/private/etc/",
)
_ROOT_HOME_PREFIX = "/root/"
_DENIED_WIN_DOWNLOAD_PREFIXES = (
    "c:/windows/",
    "c:/program files/",
    "c:/program files (x86)/",
)


def _is_under_virtual_root(path: str, roots: Sequence[str]) -> bool:
    """True when POSIX virtual *path* resolves strictly inside one of *roots*."""
    if not roots:
        return False
    raw = path.strip().replace("\\", "/")
    if not raw.startswith("/") or raw.startswith("//"):
        return False
    if len(raw) >= 3 and raw[2] == ":":
        return False
    norm = posixpath.normpath(raw)
    norm_lower = norm.lower()
    if norm == "/" or any(
        _matches_posix_prefix(norm_lower, prefix) for prefix in _DENIED_HOST_DOWNLOAD_PREFIXES
    ):
        return False
    for raw_root in roots:
        cleaned = str(raw_root or "").strip().replace("\\", "/")
        if not cleaned.startswith("/") or cleaned.startswith("//"):
            continue
        root_norm = posixpath.normpath(cleaned)
        root_lower = root_norm.lower()
        if root_norm == "/" or any(
            _matches_posix_prefix(root_lower, prefix) for prefix in _DENIED_HOST_DOWNLOAD_PREFIXES
        ):
            continue
        if norm == root_norm or norm.startswith(f"{root_norm}/"):
            return True
    return False


def is_allowed_host_download_abs_path(
    path: str,
    *,
    workspace: Path,
    control_plane_roots_extra: Sequence[Path] = (),
    agent_id: str | None = None,
    extra_allowed_virtual_roots: Sequence[str] = (),
) -> bool:
    """Allow host-absolute download only under this workspace, OS temp, or
    legacy browser screenshots (plus validated sandbox/remote virtual roots).

    Deny everything else outside those allowlisted roots — including ``~``
    home expansions, ``/root/``, other users' home directories, ``/var/``,
    OS system roots, and the Octop control plane.
    """
    raw = path.strip()
    if not raw or "\0" in raw:
        return False
    is_tilde = raw.startswith("~")
    if raw.startswith("file://"):
        raw = file_url_to_abs_path(raw)
        if not raw or "\0" in raw:
            return False
    expanded = _expand_host_path(raw)
    if expanded is None:
        return False
    raw = expanded
    if not is_tilde and _is_under_virtual_root(raw, extra_allowed_virtual_roots):
        return True

    raw_norm = raw.replace("\\", "/")
    # POSIX-style absolute paths (leading /, not a drive letter) — deny system
    # roots on every platform; os.path.realpath() on Windows maps /etc → C:\etc.
    if raw_norm.startswith("/") and not (len(raw_norm) >= 3 and raw_norm[2] == ":"):
        raw_lower = raw_norm.lower()
        if any(
            _matches_posix_prefix(raw_lower, prefix) for prefix in _DENIED_HOST_DOWNLOAD_PREFIXES
        ):
            return False
        if os.name != "posix" and _matches_posix_prefix(raw_lower, _ROOT_HOME_PREFIX):
            return False

    try:
        resolved_s = os.path.realpath(raw)
        ws = Path(os.path.realpath(os.fspath(workspace)))
        shots = Path(os.path.realpath(os.fspath(legacy_harness_screenshots_dir())))
    except (OSError, ValueError):
        return False
    resolved = Path(resolved_s)

    octop_roots = control_plane_roots(extra_roots=control_plane_roots_extra)
    if _is_denied_os_path(resolved, octop_roots=octop_roots, agent_id=agent_id):
        return False

    if _is_control_plane_protected(
        resolved,
        workspace=ws,
        octop_roots=octop_roots,
        agent_id=agent_id,
    ):
        return False

    if _is_under(resolved, ws):
        return True
    if is_allowed_host_temp_path(resolved):
        return True
    return _is_under(resolved, shots)


def is_allowed_workspace_path(
    io_path: str,
    *,
    workspace: Path,
    control_plane_roots_extra: Sequence[Path] = (),
    agent_id: str | None = None,
    extra_allowed_virtual_roots: Sequence[str] = (),
) -> bool:
    """Validate both host-absolute and workspace-relative paths (incl. symlinks).

    * Host-absolute paths follow :func:`is_allowed_host_download_abs_path`.
    * Workspace-relative paths must contain no ``..`` segments, must resolve
      inside *workspace* after ``realpath`` (blocking symlink escapes), and
      must never land inside protected control-plane paths or OS system roots.
    """
    raw = io_path.strip()
    if not raw or "\0" in raw:
        return False
    if is_host_absolute_path(raw):
        return is_allowed_host_download_abs_path(
            raw,
            workspace=workspace,
            control_plane_roots_extra=control_plane_roots_extra,
            agent_id=agent_id,
            extra_allowed_virtual_roots=extra_allowed_virtual_roots,
        )
    rel = raw.replace("\\", "/")
    if any(part == ".." for part in rel.split("/")):
        return False
    try:
        ws = Path(os.path.realpath(os.fspath(workspace)))
        candidate = ws if rel in {"", "."} else ws / rel
        resolved = Path(os.path.realpath(os.fspath(candidate)))
    except (OSError, ValueError):
        return False
    if not _is_under(resolved, ws):
        return False
    octop_roots = control_plane_roots(extra_roots=control_plane_roots_extra)
    if _is_denied_os_path(resolved, octop_roots=octop_roots, agent_id=agent_id):
        return False
    return not _is_control_plane_protected(
        resolved,
        workspace=ws,
        octop_roots=octop_roots,
        agent_id=agent_id,
    )


def is_host_absolute_path(path: str) -> bool:
    """True for host filesystem paths (``/…``, ``~…``, ``file://``, drive letter, UNC).

    With ``from_workspace=false``, API leading ``/`` means host-absolute. Workspace
    keys must be passed without a leading slash (``outbound/…``) or with
    ``from_workspace=true``. Leading ``~`` is always treated as a host path
    because ``BackendWorkspace`` expands ``~`` via ``Path.expanduser()``.
    """
    raw = path.strip().replace("\\", "/")
    if raw.startswith("file://"):
        return True
    if raw.startswith("~"):
        return True
    if len(raw) >= 2 and raw[1] == ":":
        return True
    if raw.startswith("//"):
        return True
    return raw.startswith("/")


def _is_host_absolute(path: str) -> bool:
    return is_host_absolute_path(path)


async def _download_via_workspace(workspace: BackendWorkspace, path: str) -> bytes | None:
    """``adownload_bytes`` that treats path-escape PermissionError as a miss."""
    try:
        return await workspace.adownload_bytes(path)
    except PermissionError:
        return None


def _read_bytes_file(path: str) -> bytes:
    with open(path, "rb") as handle:
        return handle.read()


async def _read_host_file_bytes(
    abs_path: str,
    *,
    workspace: Path,
    control_plane_roots_extra: Sequence[Path] = (),
    agent_id: str | None = None,
) -> bytes | None:
    """Best-effort host read when BackendWorkspace cannot open a Windows abs path."""
    resolved = _resolve_allowed_abs_path(
        abs_path,
        workspace=workspace,
        control_plane_roots_extra=control_plane_roots_extra,
        agent_id=agent_id,
    )
    if resolved is None:
        return None
    try:
        return await asyncio.to_thread(_read_bytes_file, resolved)
    except OSError as exc:
        logger.warning("host file read failed for %s: %s", resolved, exc)
        return None


async def resolve_preview_payload(
    *,
    source: str,
    workspace: BackendWorkspace,
    mime_hint: str = "",
    host_workspace: Path | None = None,
    control_plane_roots_extra: Sequence[Path] = (),
    agent_id: str | None = None,
    extra_allowed_virtual_roots: Sequence[str] = (),
) -> tuple[bytes, str] | None:
    """Return ``(bytes, mime)`` for an allowed image/video preview source.

    Prefer workspace-relative ``outbound/`` / ``inbound/`` keys (reliable on every
    platform), then the original absolute path via BackendWorkspace, then a
    guarded host ``Path.read_bytes`` fallback. The host fallback matters on
    Windows where drive-letter absolutes are not treated as absolute by
    ``BackendWorkspace.resolve_path`` (``startswith("/")`` only).
    """
    path = backend_workspace_path(source)
    if path is None:
        return None

    guard_ws = host_workspace or workspace.workspace_dir

    rel = extract_workspace_rel(source)
    if rel and is_allowed_workspace_path(
        rel,
        workspace=guard_ws,
        control_plane_roots_extra=control_plane_roots_extra,
        agent_id=agent_id,
        extra_allowed_virtual_roots=extra_allowed_virtual_roots,
    ):
        data = await _download_via_workspace(workspace, rel)
        if data is not None:
            mime = _guess_mime(rel, mime_hint)
            if is_previewable_mime(mime):
                return data, mime

    if _is_host_absolute(path):
        is_virtual = not path.strip().startswith("~") and _is_under_virtual_root(
            path, extra_allowed_virtual_roots
        )
        if is_virtual:
            data = await _download_via_workspace(workspace, path)
        else:
            if not _abs_path_allowed(
                path,
                workspace=guard_ws,
                control_plane_roots_extra=control_plane_roots_extra,
                agent_id=agent_id,
            ):
                return None
            data = await _download_via_workspace(workspace, path)
            if data is None:
                data = await _read_host_file_bytes(
                    path,
                    workspace=guard_ws,
                    control_plane_roots_extra=control_plane_roots_extra,
                    agent_id=agent_id,
                )
        used = path
    else:
        if not is_allowed_workspace_path(
            path,
            workspace=guard_ws,
            control_plane_roots_extra=control_plane_roots_extra,
            agent_id=agent_id,
            extra_allowed_virtual_roots=extra_allowed_virtual_roots,
        ):
            return None
        data = await _download_via_workspace(workspace, path)
        used = path

    if data is None:
        return None

    mime = _guess_mime(used, mime_hint)
    if not is_previewable_mime(mime):
        return None
    return data, mime


async def read_file_url_bytes(
    workspace: BackendWorkspace,
    file_url: str,
    *,
    filename: str = "",
    mime: str = "",
) -> bytes | None:
    """Read bytes for a ``file://`` URL (workspace, import, or host fallback)."""
    path = backend_workspace_path(file_url)
    if path is None:
        return None

    rel = extract_workspace_rel(file_url)
    if rel:
        data = await _download_via_workspace(workspace, rel)
        if data is not None:
            return data

    if _is_host_absolute(path) and not _abs_path_allowed(path, workspace=workspace.workspace_dir):
        return None

    data = await _download_via_workspace(workspace, path)
    if data is not None:
        return data

    imported = await ensure_workspace_media_path(workspace, file_url, filename=filename, mime=mime)
    if imported:
        return await _download_via_workspace(workspace, imported)

    if _is_host_absolute(path) and _abs_path_allowed(path, workspace=workspace.workspace_dir):
        return await _read_host_file_bytes(path, workspace=workspace.workspace_dir)
    return None


def _outbound_dest_rel(*, filename: str, abs_path: str, mime: str) -> str:
    ext = Path(filename or abs_path).suffix
    if not ext and mime:
        ext = mimetypes.guess_extension(mime.split(";", 1)[0].strip()) or ""
    stem = Path(filename or abs_path).stem or "attachment"
    return f"{OUTBOUND_DIR}/{int(time.time())}_{stem}{ext}"


async def ensure_workspace_media_path(
    workspace: BackendWorkspace,
    file_url: str,
    *,
    filename: str = "",
    mime: str = "",
) -> str | None:
    """Resolve or import a ``file://`` URL into the agent workspace (``outbound/``)."""
    abs_path = backend_workspace_path(file_url)
    if abs_path is None:
        return None

    existing = extract_workspace_rel(file_url)
    if existing:
        data = await _download_via_workspace(workspace, existing)
        if data is None and _is_host_absolute(abs_path):
            data = await _download_via_workspace(workspace, abs_path)
        if data is not None:
            return existing

    # Already under this agent workspace (e.g. root-level screenshot.png) —
    # reuse the relative key; do not duplicate into outbound/.
    if _is_host_absolute(abs_path) and "\0" not in abs_path:
        try:
            ws_real = Path(os.path.realpath(os.fspath(workspace.workspace_dir)))
            rel = Path(os.path.realpath(abs_path)).relative_to(ws_real)
            rel_s = rel.as_posix()
            data = await _download_via_workspace(workspace, rel_s)
            if data is None:
                data = await _download_via_workspace(workspace, abs_path)
            if data is not None:
                return rel_s
        except (OSError, ValueError):
            pass

    if not _is_host_absolute(abs_path):
        return existing

    if not _abs_path_allowed(abs_path, workspace=workspace.workspace_dir):
        return None

    dest = _outbound_dest_rel(filename=filename, abs_path=abs_path, mime=mime)
    data = await _download_via_workspace(workspace, abs_path)
    if data is None:
        # Windows drive-letter paths raise PermissionError inside BackendWorkspace
        # before the local backend can open them; read the host file directly.
        data = await _read_host_file_bytes(abs_path, workspace=workspace.workspace_dir)
    if data is None:
        return None
    await workspace.aupload_bytes(dest, data)
    return dest


async def save_inline_media_to_workspace(
    workspace: BackendWorkspace,
    agent_id: str,
    data: bytes,
    *,
    mime: str = "",
    filename: str = "",
) -> tuple[str, str]:
    """Save inline media bytes to ``outbound/`` and return ``(rel_path, preview_url)``.

    Uses a content-addressed filename so re-enriching the same screenshot does
    not accumulate duplicate multi-megabyte copies in ``outbound/``.
    """
    ext = Path(filename).suffix if filename else ""
    if not ext and mime:
        ext = mimetypes.guess_extension(mime.split(";", 1)[0].strip()) or ""
    stem = Path(filename).stem if filename else "media"
    digest = hashlib.sha256(data).hexdigest()[:16]
    dest = f"{OUTBOUND_DIR}/inline_{digest}_{stem}{ext}"
    await workspace.aupload_bytes(dest, data)
    return dest, media_preview_url(agent_id, dest, mime)


__all__ = [
    "backend_workspace_path",
    "dashboard_media_url",
    "ensure_workspace_media_path",
    "extract_workspace_rel",
    "file_url_to_abs_path",
    "is_allowed_host_download_abs_path",
    "is_allowed_host_temp_path",
    "is_host_absolute_path",
    "is_previewable_mime",
    "media_preview_url",
    "read_file_url_bytes",
    "resolve_dashboard_media_url",
    "resolve_media_agent_id",
    "resolve_preview_payload",
    "save_inline_media_to_workspace",
    "workspace_download_url",
]
