"""Knowledge-base original files: local directory or PostgreSQL file table.

PostgreSQL mode stores bytes in ``public.knowledge_files`` and keeps a local
copy so parsers and ``FileResponse`` can keep reading a path. The table is
the source of truth; the local file is refreshed from it on read.
"""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Any

from octop_harness.backends.postgres import PostgresBackend

from octop.config import DatabaseConfig
from octop.infra.db.file_store import (
    KNOWLEDGE_FILES,
    existing_postgres_file_paths,
    open_postgres_files,
)
from octop.infra.db.pool import DatabasePool
from octop.infra.knowledge.files import (
    delete_document_file,
    delete_knowledge_base_files,
    document_file_path,
    document_path,
    write_bytes_atomic,
    write_document,
)
from octop.infra.knowledge.plane import postgres_database


class KnowledgeBlobs:
    """Read and write one document's original bytes."""

    def __init__(
        self, database: DatabaseConfig | None, *, pool: DatabasePool | None = None
    ) -> None:
        self._database = database if (database is not None and database.is_postgresql) else None
        self._pool = pool
        self._backend: PostgresBackend | None = None

    @classmethod
    def from_services(cls, services: Any) -> KnowledgeBlobs:
        database = postgres_database(services)
        raw_db = getattr(services, "db", None)
        pool = raw_db if getattr(raw_db, "dialect", None) == "postgresql" else None
        return cls(database, pool=pool)

    def _require_backend(self) -> PostgresBackend | None:
        if self._database is None:
            return None
        if self._backend is None:
            self._backend = open_postgres_files(
                self._database, schema="public", table=KNOWLEDGE_FILES
            )
        return self._backend

    def _key(self, kb_id: str, doc_id: str, filename: str) -> str:
        suffix = Path(filename).suffix.lower()
        return f"/{kb_id}/docs/{doc_id}{suffix}"

    def storage_key(self, kb_id: str, doc_id: str, filename: str) -> str:
        """Exact key written to ``public.knowledge_files.path`` by Harness PostgresBackend."""
        return self._key(kb_id, doc_id, filename).lstrip("/")

    def _read_remote(self, kb_id: str, doc_id: str, filename: str) -> bytes | None:
        backend = self._require_backend()
        if backend is None:
            return None
        downloaded = backend.download_files([self._key(kb_id, doc_id, filename)])
        if not downloaded:
            return None
        item = downloaded[0]
        if getattr(item, "error", None) or getattr(item, "content", None) is None:
            return None
        content = item.content
        return content if isinstance(content, bytes) else None

    def write(self, kb_id: str, doc_id: str, filename: str, content: bytes) -> Path:
        path = write_document(kb_id, doc_id, filename, content)
        backend = self._require_backend()
        if backend is not None:
            results = backend.upload_files([(self._key(kb_id, doc_id, filename), content)])
            failed = [item for item in results if getattr(item, "error", None)]
            if failed:
                raise OSError(f"failed to store knowledge document: {failed[0].error}")
        return path

    def ensure_local(self, kb_id: str, doc_id: str, filename: str) -> Path:
        """Return a local path whose bytes match the source of truth."""
        if self._database is None:
            return document_file_path(kb_id, doc_id, filename)
        payload = self._read_remote(kb_id, doc_id, filename)
        if payload is None:
            # A remote miss can also be a failed download or a pre-PG original.
            # Never serve stale bytes, but do not delete the only local copy on read.
            raise FileNotFoundError("knowledge document original file not found")
        path = document_path(kb_id, doc_id, filename)
        write_bytes_atomic(path, payload)
        return path

    def exists(self, kb_id: str, doc_id: str, filename: str) -> bool:
        if self._database is None:
            return document_file_path(kb_id, doc_id, filename).is_file()
        key = self.storage_key(kb_id, doc_id, filename)
        return bool(existing_postgres_file_paths(self._database, [key], pool=self._pool))

    def exists_many(self, documents: Sequence[Any]) -> dict[str, bool]:
        """Batch-check whether originals exist for *documents* without reading file bytes."""
        result: dict[str, bool] = {}
        files: list[Any] = []
        for doc in documents:
            if getattr(doc, "is_dir", False):
                result[doc.id] = False
            else:
                files.append(doc)
        if not files:
            return result
        if self._database is None:
            for doc in files:
                result[doc.id] = document_file_path(doc.kb_id, doc.id, doc.filename).is_file()
            return result
        key_by_doc_id = {doc.id: self.storage_key(doc.kb_id, doc.id, doc.filename) for doc in files}
        present = existing_postgres_file_paths(
            self._database, list(key_by_doc_id.values()), pool=self._pool
        )
        for doc_id, key in key_by_doc_id.items():
            result[doc_id] = key in present
        return result

    def read_bytes(self, kb_id: str, doc_id: str, filename: str) -> bytes:
        if self._database is not None:
            payload = self._read_remote(kb_id, doc_id, filename)
            if payload is None:
                raise FileNotFoundError("knowledge document original file not found")
            return payload
        return document_file_path(kb_id, doc_id, filename).read_bytes()

    def delete(self, kb_id: str, doc_id: str, filename: str) -> None:
        delete_document_file(kb_id, doc_id, filename)
        backend = self._require_backend()
        if backend is not None:
            backend.delete_object(self._key(kb_id, doc_id, filename))

    def delete_base(self, kb_id: str) -> None:
        backend = self._require_backend()
        if backend is not None:
            backend.delete_prefix(f"/{kb_id}")
        delete_knowledge_base_files(kb_id)
