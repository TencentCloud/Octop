"""Filesystem layout and safe document persistence for knowledge bases."""

from __future__ import annotations

import os
import shutil
import stat
import tempfile
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from octop.infra.utils.paths import PathLayout

EXT_TO_CONTENT_TYPE = {
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".rst": "text/x-rst",
    ".html": "text/html",
    ".htm": "text/html",
    ".json": "application/json",
    ".jsonl": "application/jsonl",
    ".yaml": "application/yaml",
    ".yml": "application/yaml",
    ".csv": "text/csv",
    ".tsv": "text/tab-separated-values",
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".wps": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".xlsm": "application/vnd.ms-excel.sheet.macroEnabled.12",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}


def parser_suffix(filename: str, content_type: str) -> str:
    """Keep the uploaded format when a display name loses or changes its suffix."""
    suffix = Path(filename).suffix.lower()
    if EXT_TO_CONTENT_TYPE.get(suffix) == content_type:
        return suffix
    return next((ext for ext, mime in EXT_TO_CONTENT_TYPE.items() if mime == content_type), suffix)


@contextmanager
def parser_path(path: Path, filename: str, content_type: str) -> Iterator[Path]:
    """Give suffix-dispatched parsers a short-lived name for the same bytes."""
    suffix = parser_suffix(filename, content_type)
    if path.suffix.lower() == suffix:
        yield path
        return
    with tempfile.TemporaryDirectory(prefix="octop-knowledge-") as tmp:
        alias = Path(tmp) / f"document{suffix}"
        try:
            alias.hardlink_to(path)
        except OSError:  # Temporary directory on another volume, or no hard links.
            shutil.copyfile(path, alias)
        yield alias


def knowledge_base_dir(kb_id: str) -> Path:
    return PathLayout.from_env().knowledge_dir / kb_id


def documents_dir_path(kb_id: str) -> Path:
    """Return the local original-files directory path without creating it."""
    return knowledge_base_dir(kb_id) / "docs"


def documents_dir(kb_id: str) -> Path:
    path = documents_dir_path(kb_id)
    path.mkdir(parents=True, exist_ok=True)
    return path


def document_file_path(kb_id: str, doc_id: str, filename: str) -> Path:
    """Return a document's local original-file path without mkdir side effects."""
    suffix = Path(filename).suffix.lower()
    return documents_dir_path(kb_id) / f"{doc_id}{suffix}"


def document_path(kb_id: str, doc_id: str, filename: str) -> Path:
    suffix = Path(filename).suffix.lower()
    return documents_dir(kb_id) / f"{doc_id}{suffix}"


def write_bytes_atomic(path: Path, content: bytes) -> None:
    """Replace ``path`` with ``content`` so a failed write never truncates the original."""
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        with tmp.open("xb") as handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        if path.exists():
            os.chmod(tmp, stat.S_IMODE(path.stat().st_mode))
        os.replace(tmp, path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


def write_document(kb_id: str, doc_id: str, filename: str, content: bytes) -> Path:
    path = document_path(kb_id, doc_id, filename)
    write_bytes_atomic(path, content)
    return path


def delete_document_file(kb_id: str, doc_id: str, filename: str) -> None:
    document_path(kb_id, doc_id, filename).unlink(missing_ok=True)


def delete_knowledge_base_files(kb_id: str) -> None:
    shutil.rmtree(knowledge_base_dir(kb_id), ignore_errors=True)
