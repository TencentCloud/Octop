"""Agent ``workspace_dir`` (persisted in ``config_json``).

``workspace_dir`` and ``backend.root_dir`` are different dimensions:

* ``root_dir`` — local backend rootfs (agent-visible ``/``).
* ``workspace_dir`` — the agent's working directory. After create, the DB value
  is authoritative and is what harness receives **verbatim** (never
  ``root_dir``-joined).

Create-time defaults when unset:

* Host-rooted backend → on-disk ``{OCTOP_HOME}/agents/<id>/``, persist that
  host absolute path.
* Scoped ``root_dir`` → on-disk ``{root_dir}/.octop/workspaces/<id>/`` (so files
  land inside the jail), but persist ``/.octop/workspaces/<id>`` — the
  agent-facing workspace path. Harness gets that persisted string as-is.

User-assigned ``workspace_dir`` always wins (strip only).

:func:`resolve_workspace_host_path` is only for Octop host FS ops (delete,
memory sqlite path, etc.) when the persisted value is the agent-facing
``/.octop/workspaces/…`` form.
"""

from __future__ import annotations

import json
import os
import re
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.paths import PathLayout, is_single_path_segment

DEFAULT_SYSTEM_FILES_PATH = ".octop"
SCOPED_WORKSPACE_DIRNAME = "workspaces"

_WINDOWS_HOST_PATH_RE = re.compile(r"^(?:[A-Za-z]:[/\\]|\\\\|//)")
# Drive-letter root (C:/, C:\, D:) — Windows counterpart of POSIX ``/``.
_WINDOWS_DRIVE_ROOT_RE = re.compile(r"^[A-Za-z]:[/\\]?$")


def _running_on_windows() -> bool:
    return os.name == "nt"


def is_explicit_host_root(root: str) -> bool:
    """True for POSIX ``/`` and a Windows drive root such as ``C:/``.

    Empty strings are not a host root. A path below the drive (``C:/data``)
    is a scoped jail.
    """
    text = root.strip()
    if text in {"/", "\\"}:
        return True
    return bool(_WINDOWS_DRIVE_ROOT_RE.match(text))


def _is_host_root_sentinel(root: str | Path | None) -> bool:
    """True when *root* means the whole host filesystem (not a jail).

    POSIX uses ``/``. Windows uses the home drive root such as ``C:/`` (what
    :func:`host_fs_tree_root` returns). Treating that root as a scoped jail
    would put default workspaces under ``{drive}/.octop/workspaces/…`` instead
    of ``{OCTOP_HOME}/agents/<id>/``.

    A drive root pinned to a *different* drive than OCTOP_HOME is a scoped
    jail, not the host tree: defaulting its workspace to ``{OCTOP_HOME}``
    would place the workspace outside the backend root, so every workspace
    path fails the virtual-mode containment check (issue #2386).
    """
    if root is None:
        return True
    text = str(root).strip()
    if text in ("/", "\\", ""):
        return True
    if not _WINDOWS_DRIVE_ROOT_RE.match(text):
        return False
    if not _running_on_windows():
        # Drive-letter text on POSIX is just an ordinary relative-ish name;
        # keep the legacy sentinel answer for non-Windows hosts.
        return True
    from octop.infra.utils.host_dirs import host_fs_tree_root  # noqa: PLC0415

    home_drive = host_fs_tree_root()[:1].casefold()
    root_drive = str(Path(text).drive)[:1].casefold()
    return root_drive == home_drive


def _is_windows_style_host_path(raw: str) -> bool:
    return bool(_WINDOWS_HOST_PATH_RE.match(raw.strip()))


def local_backend_root_dir(cfg: dict[str, Any] | None) -> str | None:
    """Return ``root_dir`` from a local ``filesystem`` / ``local_shell`` backend spec."""
    backend = (cfg or {}).get("backend")
    if not isinstance(backend, dict):
        return None
    kind = str(backend.get("type") or "").lower()
    if kind in {"local_shell", "filesystem"}:
        raw = backend.get("root_dir")
        return str(raw).strip() if raw is not None and str(raw).strip() else None
    if kind == "composite":
        default = backend.get("default")
        if isinstance(default, dict):
            nested = str(default.get("type") or "").lower()
            if nested in {"local_shell", "filesystem"}:
                raw = default.get("root_dir")
                return str(raw).strip() if raw is not None and str(raw).strip() else None
    return None


def uses_scoped_workspace_default(cfg: dict[str, Any] | None) -> bool:
    root_raw = local_backend_root_dir(cfg)
    return root_raw is not None and not _is_host_root_sentinel(root_raw)


def _ensure_dir(path: Path) -> bool:
    try:
        path.mkdir(parents=True, exist_ok=True)
        return True
    except OSError:
        return False


def neutralize_unwritable_local_root(cfg: dict[str, Any]) -> dict[str, Any]:
    """If scoped ``root_dir`` cannot be created, fall back to host root ``/``."""
    root = local_backend_root_dir(cfg)
    if root is None or _is_host_root_sentinel(root):
        return cfg
    try:
        Path(root).expanduser().resolve().mkdir(parents=True, exist_ok=True)
        return cfg
    except OSError:
        pass
    out = dict(cfg)
    backend = out.get("backend")
    if not isinstance(backend, dict):
        return out
    backend = dict(backend)
    kind = str(backend.get("type") or "").lower()
    if kind == "composite":
        default = backend.get("default")
        if isinstance(default, dict):
            default = dict(default)
            default["root_dir"] = "/"
            backend["default"] = default
    elif kind in {"local_shell", "filesystem"}:
        backend["root_dir"] = "/"
    out["backend"] = backend
    return out


def agent_host_data_dirs(
    cfg: dict[str, Any] | None,
    *,
    paths: PathLayout,
    agent_id: str,
) -> list[Path]:
    """Every Octop-managed directory for this agent that may be removed.

    Covers ``~/.octop/agents/<id>``, ``~/.octop/workspaces/<id>``, and a scoped
    jail's ``.octop/workspaces/<id>``. A caller-supplied ``workspace_dir``
    outside those locations is left in place. Roots such as ``/``, the home
    directory, and ``OCTOP_HOME`` itself are never included.
    """
    # Only directories Octop itself allocated for this agent. A workspace_dir
    # the caller typed in is not removed: that string is otherwise an arbitrary
    # host path, and deleting the agent would delete it.
    candidates: list[Path] = []
    candidates.append(paths.agent_workspace(agent_id))
    candidates.append(paths.root / SCOPED_WORKSPACE_DIRNAME / agent_id)
    root_raw = local_backend_root_dir(cfg)
    if root_raw is not None and not _is_host_root_sentinel(root_raw):
        try:
            root = Path(root_raw).expanduser().resolve()
        except OSError:
            root = None
        if root is not None:
            candidates.append(
                root / DEFAULT_SYSTEM_FILES_PATH / SCOPED_WORKSPACE_DIRNAME / agent_id
            )
    unique: list[Path] = []
    seen: set[Path] = set()
    for candidate in candidates:
        if not _safe_agent_dir(candidate, paths=paths):
            continue
        try:
            resolved = candidate.expanduser().resolve()
        except OSError:
            resolved = candidate.expanduser()
        if resolved in seen:
            continue
        seen.add(resolved)
        unique.append(resolved)
    return unique


def remove_agent_host_dirs(
    cfg: dict[str, Any] | None,
    *,
    paths: PathLayout,
    agent_id: str,
) -> None:
    """Delete every host directory returned by :func:`agent_host_data_dirs`."""
    import logging
    import shutil

    log = logging.getLogger(__name__)
    for directory in agent_host_data_dirs(cfg, paths=paths, agent_id=agent_id):
        if not directory.exists():
            continue
        try:
            shutil.rmtree(directory)
        except OSError:
            log.exception("failed to remove agent directory %s", directory)


def _norm_realpath(path: Path | str) -> str:
    return os.path.normcase(os.path.realpath(os.path.expanduser(os.fspath(path))))


def _norm_path_within(child_s: str, base_s: str) -> bool:
    if child_s == base_s:
        return True
    if base_s.endswith(os.sep):
        return child_s.startswith(base_s)
    return child_s.startswith(base_s + os.sep)


def control_plane_roots(
    paths: PathLayout | None = None,
    *,
    extra_roots: Sequence[Path] = (),
) -> tuple[Path, ...]:
    """Canonical control-plane home directories (instance home + ``OCTOP_HOME``)."""
    candidates: list[Path] = []
    if paths is not None:
        root = getattr(paths, "root", None)
        if isinstance(root, (Path, str)):
            candidates.append(Path(root))
    candidates.extend(extra_roots)
    candidates.append(PathLayout.from_env().root)
    unique: list[Path] = []
    seen: set[str] = set()
    for candidate in candidates:
        try:
            resolved_s = os.path.realpath(os.path.expanduser(os.fspath(candidate)))
        except OSError:
            continue
        key = os.path.normcase(resolved_s)
        if key in seen:
            continue
        seen.add(key)
        unique.append(Path(resolved_s))
    return tuple(unique)


def is_agent_owned_control_plane_subdir(
    resolved: Path,
    *,
    octop_root: Path,
    agent_id: str | None = None,
) -> bool:
    """True only when *resolved* sits inside a single agent's managed directory.

    Inside ``OCTOP_HOME``, only ``agents/<agent_id>(/...)`` and
    ``workspaces/<agent_id>(/...)`` belong to an agent. Every sibling
    (``octop.db``, ``config.json``, ``backups/``, ``agents/`` itself, other
    agents' directories) is control-plane data.
    """
    try:
        resolved_s = _norm_realpath(resolved)
        root_s = _norm_realpath(octop_root)
    except OSError:
        return False
    if not _norm_path_within(resolved_s, root_s) or resolved_s == root_s:
        return False
    rel_s = resolved_s[len(root_s) :].lstrip("\\/")
    parts = [p for p in rel_s.replace("\\", "/").split("/") if p]
    if len(parts) < 2:
        return False
    bucket, folder = parts[0], parts[1]
    if bucket not in {"agents", SCOPED_WORKSPACE_DIRNAME}:
        return False
    if not is_single_path_segment(folder):
        return False
    if agent_id is not None:
        expected = os.path.normcase(workspace_folder_id(agent_id))
        if not expected or folder != expected:
            return False
    return True


def assert_safe_workspace_dir(
    raw: str,
    cfg: dict[str, Any] | None = None,
    *,
    paths: PathLayout | None = None,
    agent_id: str | None = None,
) -> None:
    """Reject ``workspace_dir`` values that target or expose the control plane.

    Applies unconditionally (including inside containers) so no user can point
    an agent workspace at ``OCTOP_HOME``, an ancestor of ``OCTOP_HOME`` (such
    as ``$HOME`` or ``/``), OS system roots, or another agent's directory.
    """
    text = raw.strip()
    if not text:
        return
    if "\0" in text:
        raise OctopError(ErrorCode.FORBIDDEN, "invalid workspace_dir")
    from octop.infra.utils.host_dirs import assert_safe_host_path  # noqa: PLC0415

    try:
        host = resolve_workspace_host_path(text, cfg)
        resolved = Path(os.path.realpath(os.fspath(host)))
    except (OSError, ValueError) as exc:
        raise OctopError(ErrorCode.FORBIDDEN, f"workspace_dir not allowed: {exc}") from exc

    if resolved == Path(resolved.anchor):
        raise OctopError(ErrorCode.FORBIDDEN, "workspace_dir cannot be filesystem root")

    resolved_s = os.path.normcase(os.fspath(resolved))
    roots = control_plane_roots(paths)
    for octop_root in roots:
        root_s = os.path.normcase(os.fspath(octop_root))
        # Reject OCTOP_HOME itself and any ancestor (e.g. $HOME containing .octop),
        # which would expose octop.db via a relative path like `.octop/octop.db`.
        if _norm_path_within(root_s, resolved_s):
            raise OctopError(
                ErrorCode.FORBIDDEN,
                "workspace_dir cannot contain or target the Octop control-plane directory",
            )
        # Inside OCTOP_HOME, only this agent's own managed subdirectory is permitted.
        if _norm_path_within(resolved_s, root_s) and not is_agent_owned_control_plane_subdir(
            resolved,
            octop_root=octop_root,
            agent_id=agent_id,
        ):
            raise OctopError(
                ErrorCode.FORBIDDEN,
                "workspace_dir cannot target Octop control-plane paths",
            )

    in_root_owned_agent_dir = False
    if os.name == "posix":
        root_home_s = os.path.normcase(os.path.realpath("/root"))
        if _norm_path_within(resolved_s, root_home_s) and resolved_s != root_home_s:
            in_root_owned_agent_dir = any(
                is_agent_owned_control_plane_subdir(
                    resolved,
                    octop_root=octop_root,
                    agent_id=agent_id,
                )
                for octop_root in roots
            )

    if not in_root_owned_agent_dir:
        try:
            assert_safe_host_path(os.fspath(host), restrict_to_home=False)
        except (OSError, ValueError) as exc:
            raise OctopError(ErrorCode.FORBIDDEN, f"workspace_dir not allowed: {exc}") from exc


def _expand_named_backend_for_guard(
    backend: Any,
    storage_backend_repo: Any | None,
    *,
    seen: set[str] | None = None,
) -> Any:
    """Best-effort expansion of ``named`` storage backend refs for control-plane checks."""
    if backend is None or storage_backend_repo is None:
        return backend
    visited = set() if seen is None else seen
    name: str | None = None
    if isinstance(backend, str) and backend.startswith("named:"):
        name = backend.split(":", 1)[1].strip() or None
    elif isinstance(backend, dict):
        kind = str(backend.get("type") or "").strip().lower()
        if kind == "named":
            raw_name = backend.get("name")
            name = str(raw_name).strip() if raw_name else None
        elif kind == "composite":
            routes = backend.get("routes")
            return {
                "type": "composite",
                "default": _expand_named_backend_for_guard(
                    backend.get("default"), storage_backend_repo, seen=visited
                ),
                "routes": (
                    {
                        str(prefix): _expand_named_backend_for_guard(
                            sub, storage_backend_repo, seen=visited
                        )
                        for prefix, sub in routes.items()
                    }
                    if isinstance(routes, dict)
                    else {}
                ),
            }
        else:
            return backend
    else:
        return backend

    if not name or name in visited:
        return backend
    get_by_name = getattr(storage_backend_repo, "get_by_name", None)
    if not callable(get_by_name):
        return backend
    row = get_by_name(name)
    if row is None:
        return backend
    from octop.infra.backend.adapter import row_to_backend_spec  # noqa: PLC0415

    inner = row_to_backend_spec(row)
    if inner is None:
        return backend
    return _expand_named_backend_for_guard(inner, storage_backend_repo, seen=visited | {name})


def assert_backend_not_control_plane(
    backend: Any,
    *,
    paths: PathLayout | None = None,
    agent_id: str | None = None,
    storage_backend_repo: Any | None = None,
) -> None:
    """Reject local backend ``root_dir`` values that contain or target ``OCTOP_HOME``."""
    if backend is None:
        return
    from octop.infra.utils.host_dirs import (  # noqa: PLC0415
        is_host_filesystem_root,
        iter_local_backend_root_dirs,
    )

    expanded_backend = _expand_named_backend_for_guard(backend, storage_backend_repo)
    roots = control_plane_roots(paths)
    for raw_root in iter_local_backend_root_dirs(expanded_backend):
        if is_host_filesystem_root(raw_root):
            continue
        try:
            resolved = Path(os.path.realpath(os.path.expanduser(raw_root)))
        except OSError as exc:
            raise OctopError(ErrorCode.FORBIDDEN, f"backend root_dir not allowed: {exc}") from exc
        resolved_s = os.path.normcase(os.fspath(resolved))
        for octop_root in roots:
            root_s = os.path.normcase(os.fspath(octop_root))
            # Reject OCTOP_HOME itself and any ancestor (e.g. $HOME containing .octop).
            if _norm_path_within(root_s, resolved_s):
                raise OctopError(
                    ErrorCode.FORBIDDEN,
                    "backend root_dir cannot contain or target the Octop control-plane directory",
                )
            if _norm_path_within(resolved_s, root_s) and not is_agent_owned_control_plane_subdir(
                resolved,
                octop_root=octop_root,
                agent_id=agent_id,
            ):
                raise OctopError(
                    ErrorCode.FORBIDDEN,
                    "backend root_dir cannot target the Octop control-plane directory",
                )


def _norm_joined_path(base_real: str, *segments: str) -> str:
    return os.path.normcase(os.path.normpath(os.path.join(base_real, *segments)))


def is_authorized_workspace_root(
    workspace: Path | str,
    cfg: dict[str, Any] | None = None,
    *,
    paths: PathLayout | None = None,
    agent_id: str | None = None,
    allowed_root: str | None = None,
    storage_backend_repo: Any | None = None,
) -> bool:
    """True when *workspace* satisfies the server-assigned or user-root policy.

    * Unconditionally rejects control-plane roots/ancestors, OS system roots,
      and other agents' managed directories via :func:`assert_safe_workspace_dir`.
    * Always allows the server-assigned directory for *agent_id*
      (``{OCTOP_HOME}/agents/<id>``, ``{OCTOP_HOME}/workspaces/<id>``, or a
      scoped backend's ``{root_dir}/.octop/workspaces/<id>`` whose ``root_dir``
      is itself safe and within *allowed_root* when configured).
    * When *allowed_root* is set (the owner's ``workspace_root_dir`` policy),
      also allows any safe directory resolving inside *allowed_root*.
    * Rejects everything else (e.g. legacy DB rows pointing to ``/tmp``,
      ``/var``, or another user's home directory).
    """
    raw = os.fspath(workspace).strip()
    if not raw:
        return False
    try:
        assert_safe_workspace_dir(raw, cfg, paths=paths, agent_id=agent_id)
        host = resolve_workspace_host_path(raw, cfg)
        resolved_s = os.path.normcase(os.path.realpath(os.fspath(host)))
    except (OctopError, OSError, ValueError):
        return False

    from octop.infra.utils.host_dirs import assert_safe_host_path  # noqa: PLC0415

    folder = workspace_folder_id(agent_id) if agent_id else ""
    if folder and is_single_path_segment(folder):
        for octop_root in control_plane_roots(paths):
            root_real = os.path.realpath(os.fspath(octop_root))
            expected_agent = _norm_joined_path(root_real, "agents", folder)
            expected_ws = _norm_joined_path(root_real, SCOPED_WORKSPACE_DIRNAME, folder)
            if resolved_s in (expected_agent, expected_ws):
                return True

        root_raw = local_backend_root_dir(cfg)
        if root_raw is not None and not _is_host_root_sentinel(root_raw):
            try:
                assert_backend_not_control_plane(
                    (cfg or {}).get("backend"),
                    paths=paths,
                    agent_id=agent_id,
                    storage_backend_repo=storage_backend_repo,
                )
                scoped_root_real = os.path.realpath(os.path.expanduser(root_raw))
                assert_safe_host_path(
                    scoped_root_real,
                    restrict_to_home=False,
                    restrict_to_root=allowed_root,
                )
            except (OctopError, OSError, ValueError):
                pass
            else:
                expected_scoped = _norm_joined_path(
                    scoped_root_real,
                    DEFAULT_SYSTEM_FILES_PATH,
                    SCOPED_WORKSPACE_DIRNAME,
                    folder,
                )
                if resolved_s == expected_scoped:
                    return True

    if allowed_root and allowed_root.strip():
        try:
            assert_safe_host_path(
                os.fspath(host),
                restrict_to_home=False,
                restrict_to_root=allowed_root,
            )
            return True
        except (OSError, ValueError):
            return False

    return False


def assert_authorized_workspace_root(
    workspace: Path | str,
    cfg: dict[str, Any] | None = None,
    *,
    paths: PathLayout | None = None,
    agent_id: str | None = None,
    allowed_root: str | None = None,
    storage_backend_repo: Any | None = None,
) -> None:
    """Raise ``FORBIDDEN`` when *workspace* violates workspace-root confinement."""
    if not is_authorized_workspace_root(
        workspace,
        cfg,
        paths=paths,
        agent_id=agent_id,
        allowed_root=allowed_root,
        storage_backend_repo=storage_backend_repo,
    ):
        raise OctopError(ErrorCode.FORBIDDEN, "workspace_dir not allowed")


def _safe_agent_dir(path: Path, *, paths: PathLayout) -> bool:
    """Refuse to delete a filesystem root, the home directory, or OCTOP_HOME."""
    try:
        resolved = path.expanduser().resolve()
    except OSError:
        resolved = path.expanduser()
    if not resolved.is_absolute():
        return False
    home = Path.home().resolve()
    root = paths.root.expanduser().resolve()
    blocked = {
        Path("/").resolve(),
        home,
        root,
        (root / "agents").resolve(),
        (root / SCOPED_WORKSPACE_DIRNAME).resolve(),
    }
    if resolved in blocked:
        return False
    for parent in (root, home):
        try:
            parent.relative_to(resolved)
        except ValueError:
            continue
        return False
    return True


def scoped_workspace_dir_str(agent_id: str) -> str:
    """Agent-facing / harness workspace path for scoped-root create defaults."""
    return f"/{DEFAULT_SYSTEM_FILES_PATH}/{SCOPED_WORKSPACE_DIRNAME}/{agent_id}"


def default_workspace_parent_dir() -> str:
    """Host path of ``{OCTOP_HOME}/agents``, parent of the create-time default."""
    from octop.infra.utils.host_dirs import host_path_text  # noqa: PLC0415

    return host_path_text(PathLayout.from_env().agents_dir)


def workspace_folder_id(agent_id: str) -> str:
    """Directory name for one chat agent.

    A bridge id is ``bridge:{connection}:{remote}``. The connection id has no
    colon, so the remote id is everything after the second colon. That remote
    id is the folder ``default_agent_workspace_dir`` already creates.
    """
    text = agent_id.strip()
    if not text.startswith("bridge:"):
        return text
    rest = text[len("bridge:") :]
    sep = rest.find(":")
    return rest[sep + 1 :].strip() if sep >= 0 else ""


def default_workspace_for_chat_agent(agent_id: str, *, root_dir: str | None = None) -> str:
    """Host path of the default workspace for *agent_id*.

    Uses :func:`default_agent_workspace_dir`, including a scoped workspace root.
    An empty bridge id with no remote part returns ``""``.
    """
    folder = workspace_folder_id(agent_id)
    if not folder:
        return ""
    from octop.infra.utils.host_dirs import host_path_text  # noqa: PLC0415

    cfg = None
    root = (root_dir or "").strip()
    if root:
        cfg = {"backend": {"type": "local_shell", "root_dir": root}}
    path = default_agent_workspace_dir(PathLayout.from_env(), folder, cfg=cfg, ensure=False)
    return host_path_text(path)


def default_agent_workspace_dir(
    paths: PathLayout,
    agent_id: str,
    *,
    cfg: dict[str, Any] | None = None,
    ensure: bool = True,
) -> Path:
    """Create-time on-disk workspace (mkdir -p unless ``ensure=False``).

    Not what harness receives.
    """
    root_raw = local_backend_root_dir(cfg)
    if root_raw is not None and not _is_host_root_sentinel(root_raw):
        try:
            root = Path(root_raw).expanduser().resolve()
        except OSError:
            if ensure:
                return paths.ensure_agent_workspace(agent_id)
            return paths.agent_workspace(agent_id)
        out = root / DEFAULT_SYSTEM_FILES_PATH / SCOPED_WORKSPACE_DIRNAME / agent_id
        if ensure and not _ensure_dir(out):
            return paths.ensure_agent_workspace(agent_id)
        return out
    if ensure:
        return paths.ensure_agent_workspace(agent_id)
    return paths.agent_workspace(agent_id)


def apply_explicit_workspace_dir(config: dict[str, Any], workspace_dir: str | None) -> None:
    """Copy a user-chosen workspace onto *config* for a host-rooted local backend.

    ``local_shell`` / ``filesystem`` rooted at the filesystem root (or with
    ``root_dir`` omitted) keep *workspace_dir*. Scoped roots and other backends
    ignore it so create still uses the agent-facing default. Blank input is
    ignored.
    """
    text = (workspace_dir or "").strip()
    if not text:
        return
    backend = config.get("backend")
    if not isinstance(backend, dict):
        return
    kind = str(backend.get("type") or "").lower()
    if kind not in {"local_shell", "filesystem"}:
        return
    raw = backend.get("root_dir")
    root = str(raw).strip() if raw is not None and str(raw).strip() else ""
    if root and not _is_host_root_sentinel(root):
        return
    config["workspace_dir"] = text


def seed_workspace_dir_on_create(
    config: dict[str, Any],
    *,
    paths: PathLayout,
    agent_id: str,
    ensure: bool = True,
) -> Path:
    """Set ``config["workspace_dir"]`` at create, optionally creating its directory."""
    raw = config.get("workspace_dir")
    if isinstance(raw, str) and raw.strip():
        text = raw.strip()
        host = resolve_workspace_host_path(text, config)
        if ensure:
            host.mkdir(parents=True, exist_ok=True)
        config["workspace_dir"] = text
        return host.resolve()

    host = default_agent_workspace_dir(paths, agent_id, cfg=config, ensure=ensure).resolve()
    if uses_scoped_workspace_default(config):
        config["workspace_dir"] = scoped_workspace_dir_str(agent_id)
    else:
        config["workspace_dir"] = str(host)
    return host


def _relative_under(child: Path, root: Path) -> Path:
    if not _running_on_windows():
        return child.resolve().relative_to(root.resolve())
    child_s = str(child.resolve())
    root_s = str(root.resolve())
    if child_s.casefold() == root_s.casefold():
        return Path(".")
    prefix = root_s if root_s.endswith(("\\", "/")) else root_s + os.sep
    if not child_s.casefold().startswith(prefix.casefold()):
        raise ValueError(f"{child_s!r} is not under {root_s!r}")
    return Path(child_s[len(prefix) :].replace("\\", "/"))


def _path_under(child: Path, root: Path) -> bool:
    try:
        _relative_under(child, root)
        return True
    except (ValueError, OSError):
        return False


def resolve_workspace_host_path(raw: str, cfg: dict[str, Any] | None = None) -> Path:
    """Map persisted ``workspace_dir`` to an on-disk path for Octop host FS ops.

    Harness receives the persisted string as-is (no join here). When the DB
    holds agent-facing ``/.octop/workspaces/…`` and the backend has a scoped
    ``root_dir``, the on-disk tree is ``{root_dir}/.octop/workspaces/…``.
    """
    text = raw.strip()
    if not text:
        raise ValueError("workspace_dir is empty")
    if _is_windows_style_host_path(text):
        return Path(text).expanduser().resolve()

    root_raw = local_backend_root_dir(cfg)
    if root_raw is None or _is_host_root_sentinel(root_raw):
        return Path(text).expanduser().resolve()

    root = Path(root_raw).expanduser().resolve()
    normalized = text.replace("\\", "/").strip()
    candidate = Path(text).expanduser()

    if normalized == "/" or normalized.startswith("/.octop/"):
        rel = normalized.lstrip("/")
        return (root / rel).resolve() if rel else root

    try:
        host_resolved = candidate.resolve()
    except OSError:
        host_resolved = candidate

    if _path_under(host_resolved, root):
        return host_resolved

    if candidate.is_absolute():
        return (
            host_resolved if host_resolved.exists() or not _running_on_windows() else host_resolved
        )

    return (root / text).resolve()


def harness_workspace_path(raw: str, cfg: dict[str, Any] | None = None) -> Path:
    """Path handed to harness as ``workspace_dir``.

    The persisted value goes through as-is whenever the platform can express it
    as an absolute path. Windows cannot: the agent-facing
    ``/.octop/workspaces/<id>`` form has no drive letter, and harness rejects a
    non-absolute workspace — fall back to the on-disk host mapping there.
    """
    text = raw.strip()
    if not text:
        raise ValueError("workspace_dir is empty")
    candidate = Path(text)
    if candidate.is_absolute():
        return candidate
    return resolve_workspace_host_path(text, cfg)


def _backend_virtual_mode(cfg: dict[str, Any] | None) -> bool:
    backend = (cfg or {}).get("backend")
    if not isinstance(backend, dict):
        return False
    kind = str(backend.get("type") or "").lower()
    target = backend
    if kind == "composite":
        default = backend.get("default")
        if not isinstance(default, dict):
            return False
        target = default
        kind = str(target.get("type") or "").lower()
    if kind not in {"local_shell", "filesystem"}:
        return False
    return bool(target.get("virtual_mode", True))


def agent_facing_workspace_root(
    workspace_dir: Path | str,
    *,
    root_dir: Path | str | None = None,
    virtual_mode: bool = False,
) -> str:
    """Agent-visible workspace directory (never ``root_dir``-joined).

    Scoped virtual backends map the on-disk workspace back to a rootfs path
    such as ``/.octop/workspaces/<id>``. Host-rooted layouts keep the workspace
    path string as-is.
    """
    text = str(workspace_dir).strip().replace("\\", "/")
    if not text:
        return ""
    if text == "/" or text.startswith("/.octop/"):
        return text if text != "/" else "/"
    if not virtual_mode or root_dir is None or _is_host_root_sentinel(root_dir):
        return text
    try:
        ws = Path(text).expanduser().resolve()
        root = Path(str(root_dir)).expanduser().resolve()
        rel = _relative_under(ws, root).as_posix()
    except (OSError, ValueError):
        return text
    if not rel or rel == ".":
        return "/"
    return f"/{rel}"


def agent_facing_workspace_dir_from_config(cfg: dict[str, Any] | None) -> str:
    """Persisted / agent-visible ``workspace_dir`` for path hints and artifacts."""
    raw = (cfg or {}).get("workspace_dir")
    if not isinstance(raw, str) or not raw.strip():
        return ""
    text = raw.strip().replace("\\", "/")
    if text == "/" or text.startswith("/.octop/"):
        return text
    return agent_facing_workspace_root(
        text,
        root_dir=local_backend_root_dir(cfg),
        virtual_mode=_backend_virtual_mode(cfg),
    )


def join_agent_facing(root: str, *parts: str) -> str:
    """Join workspace-relative segments under an agent-facing root."""
    base = (root or "").replace("\\", "/").rstrip("/") or ""
    segs: list[str] = []
    for part in parts:
        piece = str(part or "").replace("\\", "/").strip("/")
        if piece and piece != ".":
            segs.append(piece)
    if not segs:
        return base or "/"
    tail = "/".join(segs)
    if not base or base == "/":
        return f"/{tail}"
    return f"{base}/{tail}"


def workspace_dir_from_config(
    cfg: dict[str, Any] | None,
    *,
    paths: PathLayout,
    agent_id: str,
    ensure: bool = True,
) -> Path:
    """On-disk workspace for Octop host ops (may map ``/.octop/…`` under root_dir).

    Read-only callers (backup) pass ``ensure=False`` so a stale or unwritable
    ``workspace_dir`` is not created.
    """
    raw = (cfg or {}).get("workspace_dir")
    if isinstance(raw, str) and raw.strip():
        out = resolve_workspace_host_path(raw, cfg)
        if ensure and not _ensure_dir(out):
            return paths.ensure_agent_workspace(agent_id)
        return out
    return default_agent_workspace_dir(paths, agent_id, cfg=cfg, ensure=ensure)


def system_files_path_from_config(cfg: dict[str, Any] | None) -> str:
    raw = (cfg or {}).get("system_files_path")
    if not isinstance(raw, str):
        return ""
    text = raw.strip().replace("\\", "/").strip("/")
    if not text or text == ".":
        return ""
    if ".." in text.split("/"):
        return ""
    return text


def host_system_dir(workspace_dir: Path, cfg: dict[str, Any] | None) -> Path:
    prefix = system_files_path_from_config(cfg)
    return workspace_dir / prefix if prefix else workspace_dir


def agent_auth_dir(workspace_dir: Path, cfg: dict[str, Any] | None) -> Path:
    prefix = system_files_path_from_config(cfg)
    legacy = workspace_dir / ".octop-auth"
    if not prefix:
        return legacy
    canonical = workspace_dir / prefix / "auth"
    try:
        legacy_has_files = legacy.is_dir() and any(legacy.iterdir())
        canonical_empty = not canonical.exists() or not any(canonical.iterdir())
    except OSError:
        legacy_has_files = False
        canonical_empty = True
    if legacy_has_files and canonical_empty:
        return legacy
    return canonical


def skills_discovery_roots(workspace_dir: Path) -> list[Path]:
    return [workspace_dir / DEFAULT_SYSTEM_FILES_PATH / "skills", workspace_dir / "skills"]


def workspace_dir_from_config_json(
    config_json: str | None,
    *,
    paths: PathLayout,
    agent_id: str,
    ensure: bool = True,
) -> Path:
    try:
        parsed = json.loads(config_json or "{}")
    except (json.JSONDecodeError, TypeError):
        parsed = {}
    cfg = parsed if isinstance(parsed, dict) else {}
    return workspace_dir_from_config(cfg, paths=paths, agent_id=agent_id, ensure=ensure)


__all__ = [
    "DEFAULT_SYSTEM_FILES_PATH",
    "SCOPED_WORKSPACE_DIRNAME",
    "agent_auth_dir",
    "agent_facing_workspace_dir_from_config",
    "apply_explicit_workspace_dir",
    "assert_authorized_workspace_root",
    "assert_backend_not_control_plane",
    "assert_safe_workspace_dir",
    "agent_host_data_dirs",
    "control_plane_roots",
    "is_agent_owned_control_plane_subdir",
    "is_authorized_workspace_root",
    "remove_agent_host_dirs",
    "agent_facing_workspace_root",
    "default_agent_workspace_dir",
    "default_workspace_for_chat_agent",
    "default_workspace_parent_dir",
    "harness_workspace_path",
    "host_system_dir",
    "join_agent_facing",
    "local_backend_root_dir",
    "neutralize_unwritable_local_root",
    "resolve_workspace_host_path",
    "scoped_workspace_dir_str",
    "seed_workspace_dir_on_create",
    "skills_discovery_roots",
    "system_files_path_from_config",
    "uses_scoped_workspace_default",
    "workspace_dir_from_config",
    "workspace_folder_id",
    "workspace_dir_from_config_json",
]
