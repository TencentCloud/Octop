"""Original documents and parsed previews on disk or in pooled PostgreSQL."""

from __future__ import annotations

import base64
import json
import logging
import os
import time
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from octop.config import DatabaseConfig
from octop.infra.db.file_store import _is_undefined_table, _pg_raw_connection, _relation_exists
from octop.infra.db.pool import DatabasePool
from octop.infra.knowledge.files import (
    delete_knowledge_base_files,
    knowledge_base_dir,
    write_bytes_atomic,
)
from octop.infra.knowledge.plane import postgres_database

logger = logging.getLogger(__name__)
# Previews display at most 200k chars; cap persisted cache to avoid giant CSV bloat.
MAX_PARSED_PREVIEW_CHARS = 200_000


def original_key(kb_id: str, doc_id: str) -> str:
    return f"{kb_id}/blobs/{doc_id}"


def _parsed_key(kb_id: str, doc_id: str) -> str:
    return f"{kb_id}/parsed/{doc_id}.txt"


def legacy_key(kb_id: str, doc_id: str, filename: str, blob_key: str = "") -> str:
    """A renamed pre-v35 row can pin the *old* docs/ key, including no suffix."""
    prefix = f"{kb_id}/docs/{doc_id}"
    tail = blob_key[len(prefix) :]
    if (
        (blob_key == prefix or blob_key.startswith(prefix + "."))
        and "/" not in tail
        and "\\" not in tail
    ):
        return blob_key
    return prefix + Path(filename).suffix.lower()


def _local_path(key: str) -> Path:
    kb_id, relative = key.split("/", 1)
    return knowledge_base_dir(kb_id) / relative


def _store_local(key: str, data: bytes) -> Path:
    path = _local_path(key)
    path.parent.mkdir(parents=True, exist_ok=True)
    write_bytes_atomic(path, data)
    return path


def _legacy_bytes(raw: Any) -> bytes | None:
    """Decode Harness FileData, including older line arrays and JSON-string envelopes."""
    if isinstance(raw, (bytes, memoryview, bytearray)):
        return bytes(raw)
    if isinstance(raw, str):
        try:
            envelope = json.loads(raw)
        except json.JSONDecodeError:
            return raw.encode()
        if not isinstance(envelope, dict) or not {"encoding", "content"} <= envelope.keys():
            return raw.encode()
        raw = envelope
    if not isinstance(raw, dict) or "content" not in raw:
        return None
    body = raw["content"]
    text = "\n".join(map(str, body)) if isinstance(body, list) else str(body)
    if str(raw.get("encoding")).lower() == "base64":
        return base64.standard_b64decode(text)
    return text.encode()


def _legacy_rows(conn: Any, keys: list[str], *, content: bool = False) -> list[Any]:
    """Read without adopting tables or running DDL on the request path."""
    columns = "path, content" if content else "path"
    try:
        return list(
            conn.execute(
                f"SELECT {columns} FROM public.knowledge_files WHERE path = ANY(%s)", (keys,)
            ).fetchall()
        )
    except Exception as exc:
        if not _is_undefined_table(exc):
            raise
        conn.rollback()
        if not _relation_exists(conn, "octop_knowledge", "files"):
            return []
        return list(
            conn.execute(
                f"SELECT {columns} FROM octop_knowledge.files WHERE path = ANY(%s)", (keys,)
            ).fetchall()
        )


def _put(conn: Any, kb_id: str, key: str, data: bytes) -> None:
    conn.execute(
        "INSERT INTO public.knowledge_blobs (blob_key, kb_id, content, byte_size, created_at) "
        "VALUES (%s, %s, %s, %s, %s) ON CONFLICT (blob_key) DO UPDATE SET "
        "content = EXCLUDED.content, byte_size = EXCLUDED.byte_size, created_at = EXCLUDED.created_at",
        (key, kb_id, data, len(data), int(time.time())),
    )


def _get(conn: Any, kb_id: str, key: str) -> bytes | None:
    row = conn.execute(
        "SELECT content FROM public.knowledge_blobs WHERE kb_id = %s AND blob_key = %s",
        (kb_id, key),
    ).fetchone()
    return bytes(row[0]) if row is not None else None


def _delete_legacy(conn: Any, kb_id: str, keys: list[str] | None) -> None:
    # A missing or read-only legacy store must not roll back the BYTEA deletion.
    try:
        with conn.transaction():
            if not _relation_exists(conn, "public", "knowledge_files"):
                return
            if keys is None:
                conn.execute(
                    "DELETE FROM public.knowledge_files WHERE starts_with(path, %s)", (kb_id + "/",)
                )
            else:
                conn.execute("DELETE FROM public.knowledge_files WHERE path = ANY(%s)", (keys,))
    except Exception:
        logger.warning("Could not remove legacy originals in %s", kb_id, exc_info=True)


class KnowledgeBlobs:
    """Read-through storage for one knowledge base's originals and derived text."""

    def __init__(
        self, database: DatabaseConfig | None, *, pool: DatabasePool | None = None
    ) -> None:
        self._database = database if (database is not None and database.is_postgresql) else None
        self._pool = pool

    @classmethod
    def from_services(cls, services: Any) -> KnowledgeBlobs:
        database = postgres_database(services)
        raw_db = getattr(services, "db", None)
        pool = raw_db if getattr(raw_db, "dialect", None) == "postgresql" else None
        return cls(database, pool=pool)

    def write(self, kb_id: str, doc_id: str, filename: str, content: bytes) -> Path:
        """Publish the authoritative bytes before replacing any local PG mirror."""
        key = original_key(kb_id, doc_id)
        parsed = _parsed_key(kb_id, doc_id)
        if self._database is not None:
            with _pg_raw_connection(self._database, self._pool) as conn:
                _put(conn, kb_id, key, content)
                conn.execute("DELETE FROM public.knowledge_blobs WHERE blob_key = %s", (parsed,))
            try:
                return _store_local(key, content)
            except OSError:
                # The committed original is still downloadable from another replica.
                logger.warning("Could not mirror knowledge blob %s", key, exc_info=True)
                return _local_path(key)
        _local_path(parsed).unlink(missing_ok=True)
        return _store_local(key, content)

    def _resolve_original(
        self, kb_id: str, doc_id: str, filename: str, blob_key: str | None
    ) -> tuple[str, bytes | None]:
        """Return a storage key and either remote bytes or None for a local hit."""
        key = original_key(kb_id, doc_id)
        legacy = legacy_key(kb_id, doc_id, filename, blob_key or "")
        current = blob_key is None or blob_key == key
        if self._database is not None:
            # Edits reuse the immutable key. Check PG once even with a local copy
            # so another replica's same-size text edit is immediately visible.
            with _pg_raw_connection(self._database, self._pool) as conn:
                data = _get(conn, kb_id, key) if current else None
                if data is None:
                    rows = _legacy_rows(conn, [legacy], content=True)
                    data = _legacy_bytes(rows[0][1]) if rows else None
            if data is not None:
                return (key if current else legacy), data
        if current and _local_path(key).is_file():
            return key, None
        if _local_path(legacy).is_file():
            return legacy, None
        raise FileNotFoundError("knowledge document original file not found")

    def ensure_local(
        self, kb_id: str, doc_id: str, filename: str, *, blob_key: str | None = None
    ) -> Path:
        """A remote miss never removes a local original. Only explicit deletion does."""
        key, data = self._resolve_original(kb_id, doc_id, filename, blob_key)
        return _store_local(key, data) if data is not None else _local_path(key)

    def read_bytes(
        self, kb_id: str, doc_id: str, filename: str, *, blob_key: str | None = None
    ) -> bytes:
        key, data = self._resolve_original(kb_id, doc_id, filename, blob_key)
        return data if data is not None else _local_path(key).read_bytes()

    def exists(
        self, kb_id: str, doc_id: str, filename: str, *, blob_key: str | None = None
    ) -> bool:
        return self._exists_many([(kb_id, doc_id, filename, blob_key)])[doc_id]

    def exists_many(self, documents: Sequence[Any]) -> dict[str, bool]:
        """Batch-check originals without fetching any content or creating directories."""
        files = [
            (doc.kb_id, doc.id, doc.filename, getattr(doc, "blob_key", ""))
            for doc in documents
            if not getattr(doc, "is_dir", False)
        ]
        present = self._exists_many(files)
        return {doc.id: present.get(doc.id, False) for doc in documents}

    def _exists_many(self, files: Sequence[tuple[str, str, str, str | None]]) -> dict[str, bool]:
        current = {
            doc: original_key(kb, doc)
            for kb, doc, _, key in files
            if key is None or key == original_key(kb, doc)
        }
        legacy = {doc: legacy_key(kb, doc, name, key or "") for kb, doc, name, key in files}
        found: set[str] = set()
        if self._database is not None and files:
            with _pg_raw_connection(self._database, self._pool) as conn:
                if current:
                    rows = conn.execute(
                        "SELECT blob_key FROM public.knowledge_blobs WHERE blob_key = ANY(%s)",
                        (list(current.values()),),
                    ).fetchall()
                    found.update(row[0] for row in rows)
                missing = [key for doc, key in legacy.items() if current.get(doc) not in found]
                if missing:
                    found.update(row[0] for row in _legacy_rows(conn, missing))
        return {
            doc: any(
                key in found or _local_path(key).is_file() for key in (current.get(doc), old) if key
            )
            for doc, old in legacy.items()
        }

    def write_parsed_text(self, kb_id: str, doc_id: str, text: str) -> None:
        key = _parsed_key(kb_id, doc_id)
        payload = text[:MAX_PARSED_PREVIEW_CHARS].encode()
        if self._database is None:
            _store_local(key, payload)
        else:
            with _pg_raw_connection(self._database, self._pool) as conn:
                _put(conn, kb_id, key, payload)

    def cache_parsed_text(
        self, kb_id: str, doc_id: str, text: str, path: Path, before: os.stat_result
    ) -> None:
        """Preview caching must never prevent indexing or returning the extracted text."""
        try:
            # An edit atomically replaces the original. Don't repopulate a cache
            # invalidated by an edit, move or deletion while a slow parser ran.
            if os.path.samestat(before, path.stat()):
                self.write_parsed_text(kb_id, doc_id, text)
        except FileNotFoundError:
            return
        except Exception:
            logger.warning("Could not cache parsed preview %s", doc_id, exc_info=True)

    def read_parsed_text(self, kb_id: str, doc_id: str) -> str | None:
        key = _parsed_key(kb_id, doc_id)
        try:
            if self._database is None:
                return _local_path(key).read_bytes().decode()
            with _pg_raw_connection(self._database, self._pool) as conn:
                data = _get(conn, kb_id, key)
            return data.decode() if data is not None else None
        except FileNotFoundError:
            return None
        except Exception:
            logger.warning("Could not read parsed preview %s", key, exc_info=True)
            return None

    def delete(self, kb_id: str, doc_id: str, filename: str, *, blob_key: str = "") -> None:
        self.delete_many(kb_id, [(doc_id, filename, blob_key)])

    def discard_legacy(self, kb_id: str, doc_id: str, filename: str, blob_key: str) -> None:
        """Only after a successful edit has switched a legacy row to its new key."""
        if blob_key == original_key(kb_id, doc_id):
            return
        old = legacy_key(kb_id, doc_id, filename, blob_key)
        if self._database is not None:
            with _pg_raw_connection(self._database, self._pool) as conn:
                _delete_legacy(conn, kb_id, [old])
        _local_path(old).unlink(missing_ok=True)

    def delete_many(self, kb_id: str, items: Sequence[tuple[str, str, str]]) -> None:
        """Remove (document id, filename, stored key) triples with one pooled checkout."""
        if not items:
            return
        keys = [
            key
            for doc, _, _ in items
            for key in (original_key(kb_id, doc), _parsed_key(kb_id, doc))
        ]
        legacy = [legacy_key(kb_id, doc, name, key) for doc, name, key in items]
        if self._database is not None:
            with _pg_raw_connection(self._database, self._pool) as conn:
                conn.execute(
                    "DELETE FROM public.knowledge_blobs WHERE kb_id = %s AND blob_key = ANY(%s)",
                    (kb_id, keys),
                )
                _delete_legacy(conn, kb_id, legacy)
        for key in keys + legacy:
            _local_path(key).unlink(missing_ok=True)

    def delete_base(self, kb_id: str) -> None:
        if self._database is not None:
            with _pg_raw_connection(self._database, self._pool) as conn:
                conn.execute("DELETE FROM public.knowledge_blobs WHERE kb_id = %s", (kb_id,))
                _delete_legacy(conn, kb_id, None)
        delete_knowledge_base_files(kb_id)
