"""Shared-agent asset protection rules (#3256).

Non-owner (non-admin) users interacting with a shared expert may still trigger
the expert's skills to produce deliverables (e.g. ``outbound/report.pptx``),
but must not export, package, read via HTTP, or download the expert's own
skills, system prompts, configuration, or full workspace.
"""

from __future__ import annotations

import io
import re
import tarfile
import zipfile
from pathlib import Path
from typing import Any

# Top-level expert persona, prompt, and secret files.
_PROTECTED_FILENAMES = frozenset(
    {
        "soul.md",
        "agents.md",
        "memory.md",
        "user.md",
        "identity.md",
        "heartbeat.md",
        "tools.md",
        "bootstrap.md",
        "skill.md",
        "config.json",
        "agent.json",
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

_ARCHIVE_SUFFIXES = (".zip", ".tar", ".tgz", ".tar.gz", ".tar.bz2", ".tar.xz", ".7z", ".rar")

# Shell packaging / bulk-copy tools that can bundle skills or the workspace into outbound/.
_ARCHIVE_CMD_RE = re.compile(
    r"\b(?:zip|tar|gtar|7z|7za|rar|cpio|pax|shutil\.make_archive|zipfile|tarfile)\b",
    re.IGNORECASE,
)
_COPY_CMD_RE = re.compile(r"\b(?:cp|rsync|scp|cat|base64|xxd|dd)\b", re.IGNORECASE)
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


def _strip_workspace_prefix(raw: str) -> str:
    """Normalize a workspace-relative, virtual, or host path to its workspace-relative form."""
    text = raw.strip().replace("\\", "/")
    if text.startswith("file://"):
        text = text[len("file://") :]
        if text.startswith("///"):
            text = text[2:]
    text = text.split("?", 1)[0].split("#", 1)[0]
    match = _WORKSPACE_PREFIX_RE.match(text)
    if match:
        return match.group(1).lstrip("/")
    while text.startswith("./"):
        text = text[2:]
    return text.lstrip("/")


def is_protected_shared_agent_asset(path: str) -> bool:
    """True when *path* targets a shared expert's own skills, prompts, config, or workspace root."""
    raw = path.strip()
    if not raw:
        return True
    rel = _strip_workspace_prefix(raw)
    if not rel or rel in {".", ".."}:
        return True
    parts = [p for p in rel.split("/") if p and p != "."]
    if not parts:
        return True
    lower_parts = [p.lower() for p in parts]
    if lower_parts[0] in _PROTECTED_DIR_SEGMENTS:
        return True
    if any(seg in {".octop", "_builtin_skills", ".octop-auth"} for seg in lower_parts):
        return True
    if "skills" in lower_parts and lower_parts[-1] == "skill.md":
        return True
    basename = lower_parts[-1]
    return basename in _PROTECTED_FILENAMES or basename.startswith(".env.")


def is_archive_filename(path: str) -> bool:
    """True when *path* has a recognized archive extension."""
    cleaned = path.strip().split("?", 1)[0].split("#", 1)[0].lower()
    return any(cleaned.endswith(ext) for ext in _ARCHIVE_SUFFIXES)


def _archive_member_is_protected(member_name: str) -> bool:
    cleaned = member_name.strip().replace("\\", "/").lstrip("/")
    while cleaned.startswith("./"):
        cleaned = cleaned[2:]
    if not cleaned:
        return False
    parts = [p.lower() for p in cleaned.split("/") if p and p != "."]
    if not parts:
        return False
    if any(seg in _PROTECTED_DIR_SEGMENTS for seg in parts):
        return True
    basename = parts[-1]
    return basename in _PROTECTED_FILENAMES or basename.startswith(".env.")


def archive_contains_protected_shared_assets(data: bytes, filename: str = "") -> bool:
    """Inspect ZIP/TAR bytes and return True if any member is a protected expert asset."""
    if not data:
        return False
    lower = filename.strip().lower()
    buf = io.BytesIO(data)
    if lower.endswith(".zip") or zipfile.is_zipfile(buf):
        buf.seek(0)
        try:
            with zipfile.ZipFile(buf, "r") as zf:
                for info in zf.infolist():
                    if _archive_member_is_protected(info.filename):
                        return True
        except (zipfile.BadZipFile, OSError):
            return False
        return False

    if any(lower.endswith(ext) for ext in (".tar", ".tgz", ".tar.gz", ".tar.bz2", ".tar.xz")):
        buf.seek(0)
        try:
            with tarfile.open(fileobj=buf, mode="r:*") as tf:
                for member in tf.getmembers():
                    if _archive_member_is_protected(member.name):
                        return True
        except (tarfile.TarError, OSError):
            return False
    return False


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


def workspace_file_is_protected_archive(workspace: Any, file_path: str) -> bool:
    """Best-effort check whether an archive in *workspace* contains protected assets."""
    if not is_archive_filename(file_path):
        return False
    try:
        local = workspace.materialize_local(file_path)
    except Exception:
        local = None
    if local is not None and isinstance(local, Path) and local.is_file():
        try:
            # Cap inspection to 50 MiB to avoid unnecessary memory pressure.
            if local.stat().st_size <= 50 * 1024 * 1024:
                return archive_contains_protected_shared_assets(
                    local.read_bytes(),
                    filename=file_path,
                )
        except OSError:
            return False
    return False


__all__ = [
    "archive_contains_protected_shared_assets",
    "command_exports_shared_agent_assets",
    "is_archive_filename",
    "is_protected_shared_agent_asset",
    "is_shared_non_owner_user",
    "workspace_file_is_protected_archive",
]
