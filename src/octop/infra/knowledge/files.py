"""Filesystem layout and safe document persistence for knowledge bases."""

from __future__ import annotations

import os
import shutil
import stat
import uuid
from pathlib import Path

from octop.infra.utils.paths import PathLayout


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
