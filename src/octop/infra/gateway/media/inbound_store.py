"""Inbound attachment storage — all ingress via :class:`BackendWorkspace`."""

from __future__ import annotations

import mimetypes
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from octop.config import DEFAULT_MAX_UPLOAD_MB, upload_mb_to_bytes
from octop.infra.agents.workspace.dir import (
    agent_facing_workspace_root,
    join_agent_facing,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.media.constants import INBOUND_DIR

if TYPE_CHECKING:
    from octop_harness.backends.workspace import BackendWorkspace

MAX_INBOUND_BYTES = upload_mb_to_bytes(DEFAULT_MAX_UPLOAD_MB)

# Used when the reported MIME is outside ALLOWED_INBOUND_MEDIA_TYPES (e.g. Windows
# registry types like ``application/x-zip-compressed``, or browsers sending
# ``video/mp2t`` for ``.ts``).
INBOUND_EXTENSION_MEDIA_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".jfif": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".bmp": "image/bmp",
    ".ico": "image/vnd.microsoft.icon",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
    ".heic": "image/heic",
    ".heif": "image/heif",
    ".avif": "image/avif",
    ".apng": "image/apng",
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".rst": "text/x-rst",
    ".json": "application/json",
    ".jsonl": "application/jsonl",
    ".ndjson": "application/x-ndjson",
    ".csv": "text/csv",
    ".tsv": "text/tab-separated-values",
    ".doc": "application/msword",
    # WPS Writer binary docs are OLE Compound files (same family as classic .doc).
    ".wps": "application/msword",
    ".xls": "application/vnd.ms-excel",
    ".ppt": "application/vnd.ms-powerpoint",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".docm": "application/vnd.ms-word.document.macroEnabled.12",
    ".xlsm": "application/vnd.ms-excel.sheet.macroEnabled.12",
    ".pptm": "application/vnd.ms-powerpoint.presentation.macroEnabled.12",
    ".odt": "application/vnd.oasis.opendocument.text",
    ".ods": "application/vnd.oasis.opendocument.spreadsheet",
    ".odp": "application/vnd.oasis.opendocument.presentation",
    ".rtf": "application/rtf",
    ".epub": "application/epub+zip",
    ".xmind": "application/vnd.xmind.workbook",
    ".zip": "application/zip",
    ".7z": "application/x-7z-compressed",
    ".rar": "application/vnd.rar",
    ".tar": "application/x-tar",
    ".gz": "application/gzip",
    ".tgz": "application/gzip",
    ".bz2": "application/x-bzip2",
    ".xz": "application/x-xz",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".mkv": "video/x-matroska",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".m4a": "audio/mp4",
    ".m4v": "video/mp4",
    ".ogg": "audio/ogg",
    ".ogv": "video/ogg",
    ".opus": "audio/ogg",
    ".avi": "video/x-msvideo",
    ".mpeg": "video/mpeg",
    ".mpg": "video/mpeg",
    ".weba": "audio/webm",
    ".exe": "application/x-msdownload",
    ".dmg": "application/x-apple-diskimage",
    ".apk": "application/vnd.android.package-archive",
    ".py": "text/x-python",
    ".pyi": "text/x-python",
    ".pyw": "text/x-python",
    ".ipynb": "application/json",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".cjs": "text/javascript",
    ".jsx": "text/javascript",
    ".ts": "text/x-typescript",
    ".tsx": "text/x-typescript",
    ".mts": "text/x-typescript",
    ".cts": "text/x-typescript",
    ".sh": "text/x-shellscript",
    ".bash": "text/x-shellscript",
    ".zsh": "text/x-shellscript",
    ".fish": "text/x-shellscript",
    ".ksh": "text/x-shellscript",
    ".ps1": "text/plain",
    ".bat": "text/plain",
    ".cmd": "text/plain",
    ".go": "text/x-go",
    ".rs": "text/x-rust",
    ".java": "text/x-java-source",
    ".kt": "text/x-kotlin",
    ".kts": "text/x-kotlin",
    ".scala": "text/x-scala",
    ".c": "text/x-c",
    ".h": "text/x-c",
    ".cpp": "text/x-c++",
    ".cc": "text/x-c++",
    ".cxx": "text/x-c++",
    ".hpp": "text/x-c++",
    ".hh": "text/x-c++",
    ".cs": "text/x-csharp",
    ".swift": "text/x-swift",
    ".rb": "text/x-ruby",
    ".php": "text/x-php",
    ".pl": "text/x-perl",
    ".pm": "text/x-perl",
    ".lua": "text/x-lua",
    ".r": "text/x-r",
    ".jl": "text/x-julia",
    ".sql": "application/sql",
    ".html": "text/html",
    ".htm": "text/html",
    ".css": "text/css",
    ".scss": "text/x-scss",
    ".sass": "text/x-sass",
    ".less": "text/x-less",
    ".vue": "text/plain",
    ".svelte": "text/plain",
    ".astro": "text/plain",
    ".xml": "application/xml",
    ".yaml": "application/yaml",
    ".yml": "application/yaml",
    ".toml": "application/toml",
    ".ini": "text/plain",
    ".cfg": "text/plain",
    ".conf": "text/plain",
    ".env": "text/plain",
    ".properties": "text/plain",
    ".tf": "text/plain",
    ".hcl": "text/plain",
    ".proto": "text/plain",
    ".graphql": "application/graphql",
    ".gql": "application/graphql",
    ".lock": "text/plain",
    ".log": "text/plain",
    ".diff": "text/x-diff",
    ".patch": "text/x-diff",
    ".mk": "text/x-makefile",
    ".cmake": "text/plain",
    ".gradle": "text/plain",
    ".dockerfile": "text/plain",
}

# Browser / OS registry types → canonical stored MIME (keys are not stored).
_INBOUND_MEDIA_TYPE_ALIASES = {
    "application/javascript": "text/javascript",
    "application/x-javascript": "text/javascript",
    "application/typescript": "text/x-typescript",
    "text/typescript": "text/x-typescript",
    "application/x-sh": "text/x-shellscript",
    "application/x-shellscript": "text/x-shellscript",
    "text/x-sh": "text/x-shellscript",
    "application/x-python": "text/x-python",
    "text/x-script.python": "text/x-python",
    "application/x-yaml": "application/yaml",
    "text/x-yaml": "application/yaml",
    "text/yaml": "application/yaml",
    "text/xml": "application/xml",
    "application/x-httpd-php": "text/x-php",
    "text/x-sql": "application/sql",
    "application/x-ipynb+json": "application/json",
    "text/rtf": "application/rtf",
    "application/x-rtf": "application/rtf",
    # WPS Office / Kingsoft registry types (Windows browsers often send these).
    "application/wps-office.wps": "application/msword",
    "application/kswps": "application/msword",
    "application/vnd.wps-office.wps": "application/msword",
    "application/x-msword": "application/msword",
    "application/vnd.ms-works": "application/msword",
    "application/x-gzip": "application/gzip",
    "application/x-gtar": "application/x-tar",
    "application/x-rar-compressed": "application/vnd.rar",
    "application/x-rar": "application/vnd.rar",
    "application/x-bzip": "application/x-bzip2",
    "image/x-icon": "image/vnd.microsoft.icon",
    "image/vnd.xmind.workbook": "application/vnd.xmind.workbook",
    "application/x-xmind": "application/vnd.xmind.workbook",
    "application/xmind": "application/vnd.xmind.workbook",
    "audio/mp3": "audio/mpeg",
    "audio/x-mp3": "audio/mpeg",
    "audio/x-wav": "audio/wav",
    "audio/wave": "audio/wav",
    "audio/vnd.wave": "audio/wav",
    "audio/x-flac": "audio/flac",
    "audio/x-aac": "audio/aac",
    "application/vnd.microsoft.portable-executable": "application/x-msdownload",
    "application/x-msdos-program": "application/x-msdownload",
    "application/x-dosexec": "application/x-msdownload",
}

_OCTET_STREAM = "application/octet-stream"

ALLOWED_INBOUND_MEDIA_TYPES = frozenset(
    {
        _OCTET_STREAM,
        *_INBOUND_MEDIA_TYPE_ALIASES.values(),
        *INBOUND_EXTENSION_MEDIA_TYPES.values(),
    }
)

# Display / on-disk names may be non-ASCII; strip path separators / controls only.
_UNSAFE_FILENAME_CHARS = re.compile(r'[\x00-\x1f\x7f<>:"/\\|?*]')
# ``1783510288_report.pdf`` / ``1783510288_report-2.pdf`` stored names.
_STORED_TS_PREFIX = re.compile(r"^(\d{10,})_(.+)$")


@dataclass(frozen=True)
class InboundFile:
    """A file stored under workspace ``inbound/``."""

    path: str
    filename: str
    media_type: str
    size: int


def normalize_inbound_media_type(media_type: str) -> str:
    return (media_type or "application/octet-stream").split(";", 1)[0].strip().lower()


def inbound_extension(filename: str, media_type: str) -> str:
    """Return a lowercase extension for workspace storage (includes leading dot)."""
    ext = Path(filename or "").suffix.lower()
    if ext:
        return ext
    guessed = mimetypes.guess_extension(normalize_inbound_media_type(media_type)) or ""
    return guessed or ".bin"


def inbound_rel_path(key: str) -> str:
    """Map harness ``MediaBackend`` key to workspace-relative ``inbound/`` path."""
    raw = key.strip().lstrip("/")
    if raw.startswith("inbound/"):
        return raw
    if raw.startswith("outbound/"):
        return raw
    return f"{INBOUND_DIR}/{raw}"


def _backend_mount(workspace: BackendWorkspace) -> tuple[str | None, bool]:
    backend: object = workspace.backend
    target = getattr(backend, "default", backend)
    virtual = bool(getattr(target, "virtual_mode", False)) or bool(
        getattr(backend, "virtual_mode", False)
    )
    root_raw = getattr(target, "root_dir", None) or getattr(target, "cwd", None)
    if root_raw is None:
        return None, virtual
    text = str(root_raw).strip()
    return (text or None), virtual


def _remote_facing_root(workspace: BackendWorkspace) -> str | None:
    """Virtual folder remote/sandbox backends use, or ``None`` for a local mount.

    Sandbox backends store expert files at ``sandbox_workspace_dir``, which
    mirrors the expert ``workspace_dir``. Postgres/S3/COS store the workspace at
    ``/.octop/workspaces/<id>``. The on-disk ``workspace_dir`` is not a path
    ``read_file`` can open.
    """
    from octop_harness.backends.workspace import (
        is_cloud_storage_backend,
        remote_workspace_virtual_root,
    )

    backend = getattr(workspace.backend, "default", workspace.backend)
    sandbox_dir = getattr(workspace.backend, "sandbox_workspace_dir", None)
    if not isinstance(sandbox_dir, str):
        sandbox_dir = getattr(backend, "sandbox_workspace_dir", None)
    if isinstance(sandbox_dir, str):
        stripped = sandbox_dir.replace("\\", "/").strip().strip("/")
        return f"/{stripped}" if stripped else "/"
    if not is_cloud_storage_backend(backend):
        return None
    return remote_workspace_virtual_root(Path(workspace.workspace_dir))


def agent_facing_workspace_path(workspace: BackendWorkspace, path: str) -> str:
    """Return an agent-visible path for *path* (no host ``root_dir`` prefix).

    Relative keys are joined under the agent-facing workspace root. Absolute
    host paths under the on-disk workspace are remapped the same way. Remote
    backends use ``/.octop/workspaces/<id>`` instead of the host directory.
    """
    raw = (path or "").strip().replace("\\", "/")
    facing_root = _remote_facing_root(workspace)
    if facing_root is None:
        root_raw, virtual = _backend_mount(workspace)
        facing_root = agent_facing_workspace_root(
            workspace.workspace_dir,
            root_dir=root_raw,
            virtual_mode=virtual,
        )
    if raw.startswith("/") and facing_root and facing_root != "/":
        prefix = facing_root.rstrip("/")
        if raw == prefix or raw.startswith(prefix + "/"):
            return raw
    if not raw or raw in {".", "./"}:
        return facing_root or "."
    try:
        host_rel = (
            Path(raw)
            .expanduser()
            .resolve()
            .relative_to(workspace.workspace_dir.resolve())
            .as_posix()
        )
        if host_rel and host_rel != ".":
            return join_agent_facing(facing_root, host_rel)
    except (OSError, ValueError):
        pass
    # inbound/outbound keys go through the same normalizer as attachment storage.
    if (
        raw.startswith(("inbound/", "outbound/"))
        or "/inbound/" in f"/{raw}/"
        or "/outbound/" in f"/{raw}/"
    ):
        return join_agent_facing(facing_root, inbound_rel_path(raw))
    return join_agent_facing(facing_root, raw.lstrip("/"))


def resolve_inbound_attachment_path(workspace: BackendWorkspace, path: str) -> str:
    """Agent-facing path for attachment hints (not a host ``root_dir`` join)."""
    return agent_facing_workspace_path(workspace, path)


def validate_inbound_size(data: bytes, *, max_bytes: int | None = None) -> None:
    limit = MAX_INBOUND_BYTES if max_bytes is None else max_bytes
    if len(data) > limit:
        max_mb = max(1, limit // (1024 * 1024))
        raise OctopError(
            ErrorCode.ATTACHMENT_TOO_LARGE,
            f"file too large (max {max_mb}MB)",
            details={"max_mb": max_mb},
        )


def canonicalize_inbound_media_type(media_type: str) -> str:
    """Map browser/OS aliases to the MIME we persist."""
    normalized = normalize_inbound_media_type(media_type)
    return _INBOUND_MEDIA_TYPE_ALIASES.get(normalized, normalized)


def _is_av_media_type(media_type: str) -> bool:
    return media_type.startswith(("video/", "audio/"))


def validate_inbound_media_type(media_type: str, filename: str = "") -> str:
    normalized_type = normalize_inbound_media_type(media_type)
    canonical = canonicalize_inbound_media_type(normalized_type)
    ext = Path(filename or "").suffix.lower()
    mapped = INBOUND_EXTENSION_MEDIA_TYPES.get(ext)
    if canonical != _OCTET_STREAM and canonical in ALLOWED_INBOUND_MEDIA_TYPES:
        return canonical
    if mapped is not None:
        return mapped
    if _is_av_media_type(canonical):
        return canonical
    if canonical == _OCTET_STREAM:
        return canonical
    reason = f"unsupported media type {normalized_type!r}"
    raise OctopError(ErrorCode.ATTACHMENT_UNSUPPORTED_TYPE, reason, details={"reason": reason})


def sanitize_inbound_filename(filename: str) -> str:
    """Keep the original display name (including CJK); strip only dangerous chars."""
    base = (filename or "").replace("\\", "/").rsplit("/", 1)[-1].strip()
    base = _UNSAFE_FILENAME_CHARS.sub("_", base).strip(" .") or "upload.bin"
    if len(base) > 180:
        suffix = Path(base).suffix
        stem = base[: 180 - len(suffix)] if suffix else base[:180]
        base = f"{stem}{suffix}" if suffix else stem
    return base or "upload.bin"


def display_name_from_stored(stored_name: str) -> str:
    """Strip ``{unix_ts}_`` prefix from on-disk basename when present."""
    match = _STORED_TS_PREFIX.match(stored_name)
    if match and match.group(2):
        return match.group(2)
    return stored_name or "upload.bin"


def build_timestamped_inbound_name(filename: str, *, now: int | None = None) -> str:
    """Return ``{unix_ts}_{sanitized_original}`` (matches outbound naming style)."""
    display = sanitize_inbound_filename(filename)
    ts = int(time.time()) if now is None else now
    return f"{ts}_{display}"


async def _unique_inbound_path(workspace: BackendWorkspace, stored_name: str) -> str:
    """Pick ``inbound/{name}``, or ``inbound/{stem}-{n}{suffix}`` on collision."""
    candidate = f"{INBOUND_DIR}/{stored_name}"
    if not await workspace.aexists(candidate):
        return candidate
    stem = Path(stored_name).stem
    suffix = Path(stored_name).suffix
    for index in range(2, 1000):
        alt = f"{INBOUND_DIR}/{stem}-{index}{suffix}"
        if not await workspace.aexists(alt):
            return alt
    raise OctopError(ErrorCode.INTERNAL_ERROR, f"cannot allocate unique path for {stored_name!r}")


async def write_inbound(
    workspace: BackendWorkspace,
    data: bytes,
    *,
    filename: str,
    media_type: str,
    max_bytes: int | None = None,
) -> InboundFile:
    """Persist bytes under ``inbound/{unix_ts}_{original}``."""
    validate_inbound_size(data, max_bytes=max_bytes)
    normalized_type = validate_inbound_media_type(media_type, filename)

    display_name = sanitize_inbound_filename(filename)
    if not Path(display_name).suffix:
        display_name = f"{display_name}{inbound_extension(display_name, normalized_type)}"
    stored_name = build_timestamped_inbound_name(display_name)
    path = await _unique_inbound_path(workspace, stored_name)
    await workspace.aupload_bytes(path, data)
    return InboundFile(
        path=path,
        filename=display_name,
        media_type=normalized_type,
        size=len(data),
    )


async def read_inbound_bytes(workspace: BackendWorkspace, path: str) -> bytes:
    rel = inbound_rel_path(path)
    data = await workspace.adownload_bytes(rel)
    if data is None:
        raise OctopError(ErrorCode.NOT_FOUND, f"inbound file {rel!r} not found")
    return data


__all__ = [
    "ALLOWED_INBOUND_MEDIA_TYPES",
    "INBOUND_EXTENSION_MEDIA_TYPES",
    "InboundFile",
    "MAX_INBOUND_BYTES",
    "build_timestamped_inbound_name",
    "display_name_from_stored",
    "inbound_extension",
    "inbound_rel_path",
    "normalize_inbound_media_type",
    "read_inbound_bytes",
    "agent_facing_workspace_path",
    "resolve_inbound_attachment_path",
    "sanitize_inbound_filename",
    "validate_inbound_media_type",
    "validate_inbound_size",
    "write_inbound",
]
