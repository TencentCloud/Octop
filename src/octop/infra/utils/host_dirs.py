"""Host filesystem directory helpers for dashboard root_dir pickers."""

from __future__ import annotations

import contextlib
import os
import shutil
import uuid
from collections.abc import Iterable
from pathlib import Path
from typing import Any, Literal

ProbeCode = Literal[
    "not_directory",
    "permission_denied",
    "write_failed",
    "not_allowed",
    "outside_home",
    "outside_root",
]

_MAX_LIST_ENTRIES = 1000

# Host paths that must not be browsed or used as workspace roots (POSIX).
_DENIED_PREFIXES_POSIX = ("/proc", "/sys", "/dev", "/etc", "/root")

# Top-level system directories. Hidden only when listing the filesystem root,
# so a project folder named ``opt`` under home still appears. ``user`` is the
# name people use for ``usr``. The process home is never hidden.
_ROOT_LISTING_HIDDEN = frozenset(
    {
        "bin",
        "boot",
        "cores",
        "dev",
        "etc",
        "lib",
        "lib32",
        "lib64",
        "libx32",
        "library",
        "lost+found",
        "media",
        "mnt",
        "opt",
        "private",
        "proc",
        "root",
        "run",
        "sbin",
        "srv",
        "sys",
        "system",
        "tmp",
        "usr",
        "user",
        "var",
        "cdrom",
        "snap",
    }
)

_OUTSIDE_HOME_MSG = "path outside home"
_OUTSIDE_ROOT_MSG = "path outside allowed workspace root"
_NOT_ALLOWED_MSG = "path not allowed"


def host_path_text(path: Path) -> str:
    """Serialize a host path for API/UI (POSIX separators, even on Windows)."""
    return Path(os.path.realpath(os.path.expanduser(str(path)))).as_posix()


def host_home_dir() -> Path:
    """Absolute home directory of the OS user running the Octop process."""
    return Path(os.path.realpath(os.path.expanduser(str(Path.home()))))


def host_fs_tree_root() -> str:
    """Browse-tree / UI default root for unrestricted users.

    Host ``/`` on POSIX, or the home drive root (e.g. ``C:/``) on Windows.
    Policy-restricted callers should use the jail path instead.
    """
    if os.name == "posix":
        return "/"
    return host_path_text(Path(host_home_dir().anchor))


def _windows_drive_letter(path_text: str) -> str:
    """Drive letter (upper-case) of a Windows path string, or ``""``."""
    text = path_text.strip()
    if text.startswith(("\\\\?\\", "//?/")):
        text = text[4:]
    if len(text) >= 2 and text[0].isalpha() and text[1] == ":":
        return text[0].upper()
    return ""


def host_covering_root(paths: Iterable[str | Path]) -> str:
    """One local backend ``root_dir`` that covers every path in *paths*.

    POSIX has a single namespace so this is always ``"/"``. On Windows all
    paths must live on the same drive; the shared drive root (e.g. ``D:/``) is
    returned. Raises ``ValueError`` when the paths span drives (or a path has
    no drive letter), because a virtual-mode backend mounts only one root.
    """
    if os.name != "nt":
        return "/"
    drives: set[str] = set()
    for item in paths:
        text = str(item).strip()
        if not text:
            continue
        drive = _windows_drive_letter(text)
        if not drive and not text.startswith(("\\\\", "//")):
            with contextlib.suppress(OSError):
                drive = _windows_drive_letter(os.path.realpath(os.path.expanduser(text)))
        if not drive:
            raise ValueError(f"path is not on a Windows drive: {text}")
        drives.add(drive)
    if not drives:
        return host_fs_tree_root()
    if len(drives) > 1:
        listed = ", ".join(f"{drive}:" for drive in sorted(drives))
        raise ValueError(f"paths span drives ({listed})")
    return f"{next(iter(drives))}:/"


def is_host_filesystem_root(root: Any) -> bool:
    """True when *root* is missing or names the whole host filesystem.

    POSIX uses ``/``. Windows uses a drive root such as ``C:/`` (what
    :func:`host_fs_tree_root` returns). Empty and missing values are the same
    sentinel: callers that omit ``root_dir`` mean the host root.
    """
    if root is None:
        return True
    text = str(root).strip()
    if text in {"", "/", "\\"}:
        return True
    if os.name != "nt" or len(text) < 2 or len(text) > 3:
        return False
    if not text[0].isalpha() or text[1] != ":":
        return False
    return len(text) == 2 or text[2] in {"/", "\\"}


def _ready_drive_roots() -> list[str]:
    """Every ready Windows drive root, POSIX-serialized (``C:/``)."""
    return [
        f"{chr(ord('A') + index)}:/"
        for index in range(26)
        if os.path.isdir(f"{chr(ord('A') + index)}:\\")
    ]


def host_browse_roots() -> list[str]:
    """Browse-tree roots for unrestricted users.

    Host ``/`` on POSIX; every ready drive root on Windows. Enumerating drives
    (rather than deriving a single root from :func:`host_fs_tree_root`) keeps a
    user whose home lives on ``C:`` from being unable to browse ``D:``.

    Drive probing uses ``os.path.isdir`` rather than ``GetLogicalDrives`` so it
    also covers mapped network drives and stays correct without a ctypes call.
    """
    if os.name == "posix":
        return ["/"]
    roots = _ready_drive_roots()
    # No ready drive (rare, e.g. a locked-down host) — fall back to the home
    # anchor so the picker still has exactly one usable root.
    return roots or [host_path_text(Path(host_home_dir().anchor))]


def _bwrap_on_path() -> bool:
    return shutil.which("bwrap") is not None


def host_jail_enforced() -> bool:
    """True when a non-root ``root_dir`` gets real OS-level confinement.

    Only Linux + bubblewrap qualifies (see :mod:`octop.infra.utils.bwrap`).
    Elsewhere ``root_dir`` bounds the agent's *tool* paths, but the agent
    process still runs with the server user's own filesystem access — so the
    UI must not describe it as a sandbox.
    """
    if os.name != "posix":
        return False
    return _bwrap_on_path()


def running_in_container() -> bool:
    """True when the Octop process appears to run inside a container.

    Used so single-tenant Docker (and Podman) deployments ignore host
    ``workspace_root_dir`` policy (the container is already the isolation
    boundary) and so the UI can surface container-specific copy.

    Override with ``OCTOP_IN_CONTAINER=1|0`` (also ``true``/``false``).
    """
    forced = os.environ.get("OCTOP_IN_CONTAINER", "").strip().lower()
    if forced in {"1", "true", "yes", "on"}:
        return True
    if forced in {"0", "false", "no", "off"}:
        return False
    if os.name != "posix":
        return False
    return Path("/.dockerenv").is_file() or Path("/run/.containerenv").is_file()


def is_multi_tenant_container() -> bool:
    """True when multiple users share a single container or cluster deployment.

    In this mode per-user ``workspace_root_dir`` policies MUST stay enforced
    even when ``running_in_container()`` is True, preventing cross-user access.
    """
    explicit = os.environ.get("OCTOP_MULTI_TENANT_CONTAINER", "").strip().lower()
    if explicit in {"1", "true", "yes", "on"}:
        return True
    if explicit in {"0", "false", "no", "off"}:
        return False
    mode = os.environ.get("OCTOP_DEPLOYMENT_MODE", "").strip().lower()
    return mode in {"multi_user", "cluster"}


def _path_within_base(resolved: str, base: str) -> bool:
    """True when *resolved* equals *base* or is a subdirectory (normcase-safe).

    Uses ``startswith`` after ``os.path.realpath`` so CodeQL treats this as a
    path-injection containment barrier (``Path.resolve`` / ``relative_to`` are
    not modeled as sanitizers).
    """
    resolved_n = os.path.normcase(resolved)
    base_n = os.path.normcase(base)
    if resolved_n == base_n:
        return True
    if base_n.endswith(os.sep):
        return resolved_n.startswith(base_n)
    return resolved_n.startswith(base_n + os.sep)


def is_within_host_home(resolved: Path, *, home: Path | None = None) -> bool:
    """True when *resolved* is the host home directory or a subdirectory."""
    base = os.path.realpath(str(home or host_home_dir()))
    target = os.path.realpath(str(resolved))
    return _path_within_base(target, base)


def normalize_host_path(path: str) -> Path:
    """Canonical absolute path via ``os.path.realpath`` (CodeQL-recognized)."""
    raw = path.strip() or ("/" if os.name == "posix" else str(Path.home().anchor))
    return Path(os.path.realpath(os.path.expanduser(raw)))


def _browse_tree_base() -> str:
    """Containment root for home-jailed picker paths."""
    return os.path.realpath(str(host_home_dir()))


def _is_denied_host_path(resolved: Path) -> bool:
    if os.name != "posix":
        return False
    # Process home may coincide with a denylist prefix (uid 0 → ``/root``).
    # The UI defaults ``root_dir`` to filesystem root, so home and its subdirs
    # must stay selectable; ``/root`` remains denied for non-root process homes.
    if is_within_host_home(resolved):
        return False
    text = resolved.as_posix()
    # macOS resolves /etc → /private/etc (and similar). Strip that prefix so
    # denied policy still matches the logical system locations.
    if text == "/private" or text.startswith("/private/"):
        text = text[len("/private") :] or "/"
    return any(text == denied or text.startswith(f"{denied}/") for denied in _DENIED_PREFIXES_POSIX)


def _within_restrict_root(resolved_s: str, restrict_to_root: str | None) -> bool:
    if not restrict_to_root or not str(restrict_to_root).strip():
        return True
    base = os.fspath(normalize_host_path(str(restrict_to_root).strip()))
    return _path_within_base(resolved_s, base)


def assert_safe_host_path(
    path: str,
    *,
    restrict_to_home: bool = False,
    restrict_to_root: str | None = None,
) -> Path:
    """Resolve *path* and reject traversal tricks / disallowed host locations.

    When *restrict_to_home* is true, only the process home directory and its
    subdirectories are allowed. The HTTP filesystem / expert APIs pass
    ``False`` so any authenticated user may pick outside home (denylist still
    applies).

    Normalization uses ``os.path.realpath`` and containment uses ``startswith``
    against the browse-tree base — the pattern CodeQL recognizes for
    ``py/path-injection`` (unlike ``Path.resolve`` alone).
    """
    if not path or "\0" in path:
        raise ValueError("invalid path")
    try:
        # normalize_host_path already realpath's; keep a str for startswith
        # so CodeQL sees a containment sanitizer on the FS path we return.
        resolved_s = os.fspath(normalize_host_path(path))
    except OSError as exc:
        raise ValueError("invalid path") from exc
    if not os.path.isabs(resolved_s):
        raise ValueError("path must be absolute")
    resolved = Path(resolved_s)
    if _is_denied_host_path(resolved):
        raise ValueError(_NOT_ALLOWED_MSG)
    # Home jail only. The host-root case (restrict_to_home=False) allows any
    # absolute path: on POSIX everything sits under "/", and on Windows the
    # denylist is empty while windows_neutralize_host_root rewrites "/" at
    # runtime, so a drive-relative "/" must not be rejected there.
    if restrict_to_home:
        base = _browse_tree_base()
        if not _path_within_base(resolved_s, base):
            raise ValueError(_OUTSIDE_HOME_MSG)
    if restrict_to_root and not _within_restrict_root(resolved_s, restrict_to_root):
        raise ValueError(_OUTSIDE_ROOT_MSG)
    return resolved


def assert_safe_host_file(
    path: str,
    *,
    restrict_to_home: bool = False,
    restrict_to_root: str | None = None,
) -> str:
    """Resolve *path* and require a regular file at the safe host location."""
    safe = assert_safe_host_path(
        path,
        restrict_to_home=restrict_to_home,
        restrict_to_root=restrict_to_root,
    )
    resolved = os.path.realpath(os.fspath(safe))
    drive, _tail = os.path.splitdrive(resolved)
    base = f"{drive}{os.sep}" if drive else os.sep
    if not resolved.startswith(base) or not os.path.isfile(resolved):
        raise ValueError("path must be an existing file")
    return resolved


def _hidden_root_listing(listed: Path, child: Path, resolved: Path) -> bool:
    """True when *child* is a system directory directly under the filesystem root."""
    if os.name != "posix":
        return False
    parent = listed.as_posix()
    if parent == "/private":
        parent = "/"
    if parent != "/":
        return False
    if child.name.lower() not in _ROOT_LISTING_HIDDEN:
        return False
    return not is_within_host_home(resolved)


def list_host_subdirs(
    path: str,
    *,
    restrict_to_home: bool = False,
    restrict_to_root: str | None = None,
) -> list[dict[str, Any]]:
    """List readable child directories under *path*."""
    root = assert_safe_host_path(
        path, restrict_to_home=restrict_to_home, restrict_to_root=restrict_to_root
    )
    if not root.is_dir():
        raise ValueError(f"not a directory: {path}")

    entries: list[dict[str, Any]] = []
    try:
        children = sorted(root.iterdir(), key=lambda p: p.name.lower())
    except PermissionError as exc:
        raise ValueError(f"permission denied: {path}") from exc

    for child in children:
        if len(entries) >= _MAX_LIST_ENTRIES:
            break
        if child.name.startswith("."):
            continue
        if not child.is_dir():
            continue
        try:
            resolved = Path(os.path.realpath(str(child)))
            if not resolved.is_dir():
                continue
            if _is_denied_host_path(resolved):
                continue
            if _hidden_root_listing(root, child, resolved):
                continue
            if restrict_to_home and not is_within_host_home(resolved):
                continue
            if restrict_to_root and not _within_restrict_root(
                os.fspath(resolved), restrict_to_root
            ):
                continue
            if not os.access(resolved, os.R_OK | os.X_OK):
                continue
        except OSError:
            continue
        entries.append({"path": host_path_text(resolved), "name": child.name})
    return entries


def probe_host_root_dir(
    path: str,
    *,
    restrict_to_home: bool = False,
    restrict_to_root: str | None = None,
) -> dict[str, Any]:
    """Verify *path* exists; write-probe only when not filesystem root ``/``."""
    try:
        root = assert_safe_host_path(
            path, restrict_to_home=restrict_to_home, restrict_to_root=restrict_to_root
        )
    except ValueError as exc:
        message = str(exc)
        if _OUTSIDE_HOME_MSG in message:
            code: ProbeCode = "outside_home"
        elif _OUTSIDE_ROOT_MSG in message:
            code = "outside_root"
        elif _NOT_ALLOWED_MSG in message:
            code = "not_allowed"
        else:
            code = "not_directory"
        return {"ok": False, "code": code, "detail": message}

    if not root.is_dir():
        return {"ok": False, "code": "not_directory"}

    if os.name == "posix" and root.as_posix() == "/":
        return {"ok": True, "path": "/"}

    if not os.access(root, os.R_OK | os.W_OK | os.X_OK):
        return {"ok": False, "code": "permission_denied"}

    probe_file = root / f".octop-root-probe-{uuid.uuid4().hex}"
    try:
        probe_file.write_text("", encoding="utf-8")
    except OSError as exc:
        return {"ok": False, "code": "write_failed", "detail": str(exc)}
    finally:
        with contextlib.suppress(OSError):
            probe_file.unlink(missing_ok=True)

    return {"ok": True, "path": host_path_text(root)}


def _validate_dir_basename(name: str) -> str:
    """Reject empty names, path segments, and traversal tokens."""
    cleaned = name.strip()
    if not cleaned or cleaned in {".", ".."}:
        raise ValueError("invalid name")
    if "/" in cleaned or "\\" in cleaned or "\0" in cleaned:
        raise ValueError("invalid name")
    if cleaned != Path(cleaned).name:
        raise ValueError("invalid name")
    return cleaned


def _unique_child_name(parent: Path, base_name: str) -> str:
    candidate = base_name
    index = 2
    while (parent / candidate).exists():
        candidate = f"{base_name} ({index})"
        index += 1
    return candidate


def mkdir_host_subdir(
    parent: str,
    *,
    base_name: str = "New Folder",
    restrict_to_home: bool = False,
    restrict_to_root: str | None = None,
) -> dict[str, Any]:
    """Create a child directory under *parent* with an unused name from *base_name*."""
    root = assert_safe_host_path(
        parent, restrict_to_home=restrict_to_home, restrict_to_root=restrict_to_root
    )
    if not root.is_dir():
        raise ValueError(f"not a directory: {parent}")
    name = _unique_child_name(root, _validate_dir_basename(base_name))
    target = root / name
    # Re-check after composing path (deny creating into denied prefixes).
    assert_safe_host_path(
        str(target), restrict_to_home=restrict_to_home, restrict_to_root=restrict_to_root
    )
    try:
        target.mkdir(exist_ok=False)
    except OSError as exc:
        raise ValueError(f"mkdir failed: {exc}") from exc
    return {"path": host_path_text(target), "name": name}


def rename_host_dir(
    path: str,
    new_name: str,
    *,
    restrict_to_home: bool = False,
    restrict_to_root: str | None = None,
) -> dict[str, Any]:
    """Rename a host directory in place (basename only)."""
    source = assert_safe_host_path(
        path, restrict_to_home=restrict_to_home, restrict_to_root=restrict_to_root
    )
    if not source.is_dir():
        raise ValueError(f"not a directory: {path}")
    name = _validate_dir_basename(new_name)
    target = source.parent / name
    assert_safe_host_path(
        str(target), restrict_to_home=restrict_to_home, restrict_to_root=restrict_to_root
    )
    if target.exists():
        raise ValueError("already exists")
    try:
        source.rename(target)
    except OSError as exc:
        raise ValueError(f"rename failed: {exc}") from exc
    return {"path": host_path_text(target), "name": name}


def iter_local_backend_root_dirs(spec: Any) -> list[str]:
    """Collect ``root_dir`` values from local_shell / filesystem backend specs."""
    if not isinstance(spec, dict):
        return []
    kind = str(spec.get("type") or "").strip()
    found: list[str] = []
    if kind in {"local_shell", "filesystem"}:
        root = spec.get("root_dir")
        if isinstance(root, str) and root.strip():
            found.append(root.strip())
        elif root is None or (isinstance(root, str) and not root.strip()):
            # Missing root_dir historically meant host root ``/``.
            found.append("/")
    elif kind == "composite":
        default = spec.get("default")
        found.extend(iter_local_backend_root_dirs(default))
        routes = spec.get("routes")
        if isinstance(routes, dict):
            for route_spec in routes.values():
                found.extend(iter_local_backend_root_dirs(route_spec))
    return found


def assert_backend_root_dirs_allowed(spec: Any, *, restrict_to_home: bool) -> None:
    """Raise ``ValueError`` when a local backend ``root_dir`` is not browsable."""
    for root_dir in iter_local_backend_root_dirs(spec):
        assert_safe_host_path(root_dir, restrict_to_home=restrict_to_home)
