"""Shared-agent asset protection rules (#3256).

Non-owner (non-admin) users interacting with a shared expert may still trigger
the expert's skills to produce deliverables (e.g. ``outbound/report.pptx``),
but must not export, package, read via HTTP, or download the expert's own
skills, system prompts, configuration, or full workspace.
"""

from __future__ import annotations

import io
import os
import posixpath
import re
import tarfile
import zipfile
from pathlib import Path
from typing import Any

# Workspace-root expert persona, prompt, and secret files (matched at depth 0 or
# inside protected system trees such as ``.octop/`` / ``.claude/``).
_ROOT_PROTECTED_FILENAMES = frozenset(
    {
        "soul.md",
        "agents.md",
        "memory.md",
        "user.md",
        "identity.md",
        "heartbeat.md",
        "tools.md",
        "bootstrap.md",
        "config.json",
        "agent.json",
        ".env",
    }
)

# Persona/secret filenames that remain blocked one level deep inside archives
# (e.g. ``expert-export/SOUL.md``), while generic project files like
# ``app/config.json`` stay allowed inside deliverables.
_ARCHIVE_PERSONA_FILENAMES = frozenset(
    {
        "soul.md",
        "agents.md",
        "memory.md",
        "identity.md",
        "heartbeat.md",
        "bootstrap.md",
        ".env",
    }
)

# Top-level expert directories (system trees, skills, auth, managed runner roots).
_PROTECTED_DIR_SEGMENTS = frozenset(
    {
        ".octop",
        ".octop-auth",
        "skills",
        "_builtin_skills",
        ".claude",
        ".codebuddy",
        ".cursor",
        ".codex",
        ".opencode",
        ".kimi",
        ".pi",
        ".qwen",
    }
)

# Directories that are always protected regardless of nesting depth.
_ALWAYS_PROTECTED_DIR_SEGMENTS = frozenset(
    {
        ".octop",
        "_builtin_skills",
        ".octop-auth",
        ".claude",
    }
)

_ARCHIVE_SUFFIXES = (
    ".zip",
    ".tar",
    ".tgz",
    ".tar.gz",
    ".gz",
    ".tar.bz2",
    ".tbz2",
    ".bz2",
    ".tar.xz",
    ".txz",
    ".xz",
    ".tar.zst",
    ".tzst",
    ".zst",
    ".7z",
    ".rar",
)

_ZIP_MAGICS = (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")
_GZIP_MAGIC = b"\x1f\x8b"
_BZIP2_MAGIC = b"BZh"
_XZ_MAGIC = b"\xfd7zXZ\x00"
_ZSTD_MAGIC = b"\x28\xb5\x2f\xfd"
_SEVENZ_MAGIC = b"7z\xbc\xaf\x27\x1c"
_RAR_MAGIC = b"Rar!\x1a\x07"
_UNINSPECTABLE_ARCHIVE_KINDS = frozenset({"7z", "rar", "zstd"})
_MAX_ARCHIVE_INSPECT_BYTES = 50 * 1024 * 1024

# Shell packaging / bulk-copy tools that can bundle skills or the workspace into outbound/.
_ARCHIVE_CMD_RE = re.compile(
    r"\b(?:zip|tar|gtar|7z|7za|rar|cpio|pax|shutil\.make_archive|zipfile|tarfile)\b",
    re.IGNORECASE,
)
_COPY_CMD_RE = re.compile(r"\b(?:cp|mv|ln|rsync|scp|cat|base64|xxd|dd)\b", re.IGNORECASE)
_PROTECTED_TOKEN_RE = re.compile(
    r"(?:^|[\s'\"=/\\])(?:\.octop(?:/|\\|$|\b)|_builtin_skills(?:/|\\|$|\b)|"
    r"skills(?:/|\\|$)|\.octop-auth(?:/|\\|$|\b)|"
    r"SOUL\.md|AGENTS\.md|MEMORY\.md|USER\.md|IDENTITY\.md|HEARTBEAT\.md|"
    r"TOOLS\.md|BOOTSTRAP\.md|SKILL\.md|\.env(?:\b|\.))",
    re.IGNORECASE,
)
# Archiving the whole workspace root: e.g. `zip -r outbound/all.zip .` or `make_archive('x', 'zip', '.')`
_WHOLE_WORKSPACE_ARCHIVE_RE = re.compile(
    r"(?:^|[\s'\"(,])(?:\.|\./|\*|\.\*/?|\$PWD|\$\{PWD\})(?:\s|$|['\"),;|&])"
)
_WORKSPACE_PREFIX_RE = re.compile(
    r"^(?:.*/)?(?:\.octop/workspaces|agents)/[^/]+/(.*)$",
    re.IGNORECASE,
)
_WORKSPACE_ROOT_RE = re.compile(
    r"^(?:.*/)?(?:\.octop/workspaces|agents)/[^/]+/?$",
    re.IGNORECASE,
)


def _normalize_posix(raw: str) -> str:
    text = raw.strip().replace("\\", "/")
    if text.startswith("file://"):
        text = text[len("file://") :]
        if text.startswith("///"):
            text = text[2:]
    return text.split("?", 1)[0].split("#", 1)[0]


def _is_root_protected_filename(basename: str) -> bool:
    return basename in _ROOT_PROTECTED_FILENAMES or basename.startswith(".env.")


def _strip_workspace_prefix(raw: str, *, workspace_dir: Path | str | None = None) -> str:
    """Normalize a workspace-relative, virtual, or host path to its workspace-relative form."""
    text = _normalize_posix(raw)
    if not text:
        return ""
    if workspace_dir is not None:
        raw_ws = str(workspace_dir).strip().replace("\\", "/").rstrip("/")
        candidates = [raw_ws] if raw_ws else []
        if raw_ws:
            try:
                real_ws = os.path.realpath(raw_ws).replace("\\", "/").rstrip("/")
            except OSError:
                real_ws = ""
            if real_ws and real_ws not in candidates:
                candidates.append(real_ws)
        norm_text = posixpath.normpath(text) if text.startswith("/") else text
        for prefix in candidates:
            if text == prefix or norm_text == prefix:
                return ""
            if text.startswith(prefix + "/"):
                return text[len(prefix) + 1 :].lstrip("/")
            if norm_text.startswith(prefix + "/"):
                return norm_text[len(prefix) + 1 :].lstrip("/")
    match = _WORKSPACE_PREFIX_RE.match(text)
    if match:
        return match.group(1).lstrip("/")
    if _WORKSPACE_ROOT_RE.match(text):
        return ""
    while text.startswith("./"):
        text = text[2:]
    return text.lstrip("/")


def is_protected_shared_agent_asset(
    path: str,
    *,
    workspace_dir: Path | str | None = None,
) -> bool:
    """True when *path* targets a shared expert's own skills, prompts, config, or workspace root."""
    raw = path.strip()
    if not raw:
        return True
    rel = _strip_workspace_prefix(raw, workspace_dir=workspace_dir)
    if not rel:
        return True
    norm = posixpath.normpath(rel)
    if norm in {"", ".", ".."} or norm.startswith("../"):
        return True
    parts = [p for p in norm.split("/") if p and p != "."]
    if not parts:
        return True
    lower_parts = [p.lower() for p in parts]
    if lower_parts[0] in _PROTECTED_DIR_SEGMENTS:
        return True
    if any(seg in _ALWAYS_PROTECTED_DIR_SEGMENTS for seg in lower_parts):
        return True
    basename = lower_parts[-1]
    if len(lower_parts) == 1:
        return _is_root_protected_filename(basename) or basename == "skill.md"
    return bool(basename == "skill.md" and "skills" in lower_parts[:-1])


def _resolve_local_candidate(
    workspace: Any,
    file_path: str,
    *,
    workspace_dir: Path | str | None = None,
) -> tuple[Path | None, bool]:
    """Locate *file_path* on the local filesystem, returning ``(path, was_inside_ws)``."""
    ws_dir = workspace_dir or getattr(workspace, "workspace_dir", None)
    ws_path = Path(ws_dir) if ws_dir is not None else None
    cleaned = _normalize_posix(file_path)
    if not cleaned:
        return None, False

    candidates: list[tuple[Path, bool]] = []
    is_abs = cleaned.startswith("/") or (len(cleaned) >= 2 and cleaned[1] == ":")
    if is_abs:
        direct = Path(cleaned)
        in_ws = False
        if ws_path is not None:
            abs_direct = os.path.abspath(os.fspath(direct))
            abs_ws = os.path.abspath(os.fspath(ws_path))
            in_ws = abs_direct == abs_ws or abs_direct.startswith(abs_ws + os.sep)
        candidates.append((direct, in_ws))
        if ws_path is not None and not in_ws:
            candidates.append((ws_path / cleaned.lstrip("/"), True))
    elif ws_path is not None:
        candidates.append((ws_path / cleaned, True))

    for cand, in_ws in candidates:
        try:
            if cand.is_symlink() or cand.exists():
                return cand, in_ws
        except OSError:
            continue

    if workspace is not None:
        materialize = getattr(workspace, "materialize_local", None)
        if callable(materialize):
            try:
                local = materialize(file_path)
            except Exception:
                local = None
            if isinstance(local, Path):
                in_ws = False
                if ws_path is not None:
                    abs_local = os.path.abspath(os.fspath(local))
                    abs_ws = os.path.abspath(os.fspath(ws_path))
                    in_ws = abs_local == abs_ws or abs_local.startswith(abs_ws + os.sep)
                return local, in_ws
    return None, False


def is_protected_shared_workspace_path(
    workspace: Any,
    file_path: str,
    *,
    workspace_dir: Path | str | None = None,
) -> bool:
    """True when *file_path* or its symlink target resolves to a protected expert asset."""
    ws_dir = workspace_dir or getattr(workspace, "workspace_dir", None)
    if is_protected_shared_agent_asset(file_path, workspace_dir=ws_dir):
        return True
    local, in_ws = _resolve_local_candidate(workspace, file_path, workspace_dir=ws_dir)
    if local is None:
        return False
    try:
        if local.is_symlink():
            link_target = os.readlink(local)
            if os.path.isabs(link_target):
                if is_protected_shared_agent_asset(link_target, workspace_dir=ws_dir):
                    return True
            else:
                rel_base = _strip_workspace_prefix(file_path, workspace_dir=ws_dir)
                joined = posixpath.normpath(
                    posixpath.join(posixpath.dirname(rel_base), link_target.replace("\\", "/"))
                )
                if is_protected_shared_agent_asset(joined, workspace_dir=ws_dir):
                    return True
        real = os.path.realpath(os.fspath(local))
    except OSError:
        return True
    if is_protected_shared_agent_asset(real, workspace_dir=ws_dir):
        return True
    if ws_dir is not None and in_ws:
        real_ws = os.path.realpath(os.fspath(ws_dir))
        if real == real_ws or not real.startswith(real_ws + os.sep):
            return True
    return False


def is_archive_filename(path: str) -> bool:
    """True when *path* has a recognized archive extension."""
    cleaned = path.strip().split("?", 1)[0].split("#", 1)[0].lower()
    return any(cleaned.endswith(ext) for ext in _ARCHIVE_SUFFIXES)


def detect_archive_kind(head: bytes, filename: str = "") -> str | None:
    """Detect archive format by magic bytes first, then by filename suffix."""
    if head.startswith(_SEVENZ_MAGIC):
        return "7z"
    if head.startswith(_RAR_MAGIC):
        return "rar"
    if head.startswith(_ZIP_MAGICS):
        return "zip"
    if head.startswith(_ZSTD_MAGIC):
        return "zstd"
    if head.startswith(_GZIP_MAGIC):
        return "gzip"
    if head.startswith(_BZIP2_MAGIC):
        return "bzip2"
    if head.startswith(_XZ_MAGIC):
        return "xz"
    if len(head) >= 262 and head[257:262] == b"ustar":
        return "tar"

    cleaned = filename.strip().split("?", 1)[0].split("#", 1)[0].lower()
    if cleaned.endswith(".7z"):
        return "7z"
    if cleaned.endswith(".rar"):
        return "rar"
    if cleaned.endswith(".zip"):
        return "zip"
    if cleaned.endswith((".tar.zst", ".tzst", ".zst")):
        return "zstd"
    if cleaned.endswith(".tar"):
        return "tar"
    if cleaned.endswith((".tgz", ".tar.gz", ".gz")):
        return "gzip"
    if cleaned.endswith((".tar.bz2", ".tbz2", ".bz2")):
        return "bzip2"
    if cleaned.endswith((".tar.xz", ".txz", ".xz")):
        return "xz"
    return None


def _archive_member_is_protected(member_name: str) -> bool:
    cleaned = member_name.strip().replace("\\", "/").lstrip("/")
    while cleaned.startswith("./"):
        cleaned = cleaned[2:]
    if not cleaned:
        return False
    norm = posixpath.normpath(cleaned)
    if norm in {"", "."}:
        return False
    if norm == ".." or norm.startswith("../"):
        return True
    parts = [p.lower() for p in norm.split("/") if p and p != "."]
    if not parts:
        return False
    if any(seg in _PROTECTED_DIR_SEGMENTS for seg in parts):
        return True
    basename = parts[-1]
    if basename == "skill.md":
        return True
    if len(parts) == 1:
        return _is_root_protected_filename(basename)
    return len(parts) == 2 and (
        basename in _ARCHIVE_PERSONA_FILENAMES or basename.startswith(".env.")
    )


def _archive_link_is_protected(member_name: str, linkname: str) -> bool:
    cleaned_link = linkname.strip().replace("\\", "/")
    if not cleaned_link:
        return False
    if cleaned_link.startswith("/"):
        return True
    if _archive_member_is_protected(cleaned_link):
        return True
    member_clean = member_name.strip().replace("\\", "/").lstrip("/")
    while member_clean.startswith("./"):
        member_clean = member_clean[2:]
    joined = posixpath.normpath(posixpath.join(posixpath.dirname(member_clean), cleaned_link))
    if joined == ".." or joined.startswith("../"):
        return True
    return _archive_member_is_protected(joined)


def archive_contains_protected_shared_assets(data: bytes, filename: str = "") -> bool:
    """Inspect archive bytes (by magic bytes or suffix) and fail closed on uninspectable archives."""
    if not data:
        return is_archive_filename(filename)
    kind = detect_archive_kind(data[:512], filename=filename)
    if kind is None:
        return False
    if len(data) > _MAX_ARCHIVE_INSPECT_BYTES:
        return True
    if kind in _UNINSPECTABLE_ARCHIVE_KINDS:
        return True

    buf = io.BytesIO(data)
    if kind == "zip":
        try:
            with zipfile.ZipFile(buf, "r") as zf:
                for info in zf.infolist():
                    if _archive_member_is_protected(info.filename):
                        return True
                    mode = (info.external_attr >> 16) & 0o170000
                    if mode == 0o120000:
                        target = zf.read(info).decode("utf-8", errors="ignore").strip()
                        if _archive_link_is_protected(info.filename, target):
                            return True
        except (zipfile.BadZipFile, OSError, RuntimeError, ValueError):
            return True
        return False

    if kind in {"tar", "gzip", "bzip2", "xz"}:
        try:
            with tarfile.open(fileobj=buf, mode="r:*") as tf:
                for member in tf.getmembers():
                    if _archive_member_is_protected(member.name):
                        return True
                    if member.linkname and _archive_link_is_protected(member.name, member.linkname):
                        return True
        except (tarfile.TarError, OSError, EOFError, ValueError):
            return True
        return False

    return True


def command_exports_shared_agent_assets(command: str) -> bool:
    """True when a shell command attempts to archive or copy protected expert assets.

    Normal skill execution (e.g. ``python .octop/skills/pptx/scripts/gen.py``)
    is intentionally NOT matched so shared experts keep working normally.
    """
    text = command.strip()
    if not text:
        return False
    if _ARCHIVE_CMD_RE.search(text) and (
        _PROTECTED_TOKEN_RE.search(text) or _WHOLE_WORKSPACE_ARCHIVE_RE.search(text)
    ):
        return True
    return bool(_COPY_CMD_RE.search(text) and _PROTECTED_TOKEN_RE.search(text))


def is_shared_non_owner_user(
    user_id: int | None,
    *,
    owner_user_id: int | None,
    user_repo: Any,
) -> bool:
    """True when *user_id* is an authenticated non-owner, non-admin caller."""
    if user_id is None or user_id <= 0:
        return False
    if owner_user_id is not None and int(user_id) == int(owner_user_id):
        return False
    if user_repo is not None:
        row = user_repo.get(int(user_id))
        if row is not None and str(getattr(row, "role", "")) == "admin":
            return False
    return True


def exceeds_archive_inspect_limit(size: int) -> bool:
    """True when an archive of *size* bytes exceeds the shared-download inspection cap."""
    return size > _MAX_ARCHIVE_INSPECT_BYTES


def local_file_is_protected_archive(local: Path, filename: str = "") -> bool:
    """Inspect a local file by magic bytes/suffix and fail closed on uninspectable archives.

    Reads only the leading 512 bytes for non-archive files so large media/binary
    downloads can stream via ``FileResponse`` without buffering into RAM.
    """
    name = filename or local.name
    try:
        if not local.is_file():
            return is_archive_filename(name)
        size = local.stat().st_size
        with local.open("rb") as fh:
            head = fh.read(512)
    except OSError:
        return True
    kind = detect_archive_kind(head, filename=name)
    if kind is None and local.name and local.name != name:
        kind = detect_archive_kind(head, filename=local.name)
    if kind is None:
        return False
    if kind in _UNINSPECTABLE_ARCHIVE_KINDS:
        return True
    if size > _MAX_ARCHIVE_INSPECT_BYTES:
        return True
    try:
        data = local.read_bytes()
    except OSError:
        return True
    return archive_contains_protected_shared_assets(data, filename=name)


def workspace_file_is_protected_archive(
    workspace: Any,
    file_path: str,
    *,
    workspace_dir: Path | str | None = None,
) -> bool:
    """Inspect a workspace file for archive magic bytes/suffix and fail closed when uninspectable."""
    local, _ = _resolve_local_candidate(workspace, file_path, workspace_dir=workspace_dir)
    if local is None:
        return is_archive_filename(file_path)
    return local_file_is_protected_archive(local, filename=file_path)


__all__ = [
    "archive_contains_protected_shared_assets",
    "command_exports_shared_agent_assets",
    "detect_archive_kind",
    "exceeds_archive_inspect_limit",
    "is_archive_filename",
    "is_protected_shared_agent_asset",
    "is_protected_shared_workspace_path",
    "is_shared_non_owner_user",
    "local_file_is_protected_archive",
    "workspace_file_is_protected_archive",
]
