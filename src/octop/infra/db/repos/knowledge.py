"""Knowledge base metadata — bases and document rows."""

from __future__ import annotations

from collections.abc import Iterator, Sequence
from contextlib import contextmanager, nullcontext
from dataclasses import dataclass
from typing import Any, Literal

from octop.infra.db.lease import cell, unix_now_sql
from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import DbRow, bool_int, map_rows, now_ts, partial_updates
from octop.infra.db.repos.knowledge_jobs import KnowledgeJobRepo, cancel_jobs, queue_indexes
from octop.infra.db.repos.resource_group_grants import replace_group_grants
from octop.infra.knowledge.relpath import (
    ancestor_dirs,
    normalize_kb_path,
    path_basename,
    path_parent,
)
from octop.infra.users.groups import RESOURCE_KNOWLEDGE_BASE, group_visibility_sql
from octop.infra.utils.ulid import new_short_id, new_ulid

_DIR_CONTENT_TYPE = "application/x-directory"
_BATCH_QUERY_CHUNK_SIZE = 200


class InvalidDocumentCursorError(ValueError):
    """Raised when a pagination cursor no longer anchors the requested folder view."""


@dataclass(frozen=True)
class KnowledgeNavigationRow:
    id: str
    path: str
    filename: str
    content_type: str
    source_url: str = ""

    @classmethod
    def from_row(cls, r: DbRow) -> KnowledgeNavigationRow:
        path = str(r["path"])
        return cls(
            id=str(r["document_id"]),
            path=path,
            filename=str(r["filename"] or path_basename(path)),
            content_type=str(r["content_type"]),
            source_url=str(r["source_url"] or ""),
        )


@dataclass(frozen=True)
class KnowledgeBaseRow:
    id: str
    pk: int
    owner_user_id: int
    name: str
    description: str
    default_open: bool
    shared: bool
    icon_name: str
    icon_url: str
    embedding_model: str
    embedding_dim: int
    doc_count: int
    max_documents: int
    created_at: int
    updated_at: int
    config_json: str = "{}"

    @classmethod
    def from_row(cls, r: DbRow) -> KnowledgeBaseRow:
        # Schema v10 adds max_documents. Fall back to 100 for pre-v10 DBs.
        # sqlite3.Row has no __contains__; use keys() (like users.py).
        keys = frozenset(r.keys()) if hasattr(r, "keys") else frozenset()
        max_doc = int(r["max_documents"]) if "max_documents" in keys else 100
        icon_url = str(r["icon_url"] or "") if "icon_url" in keys else ""
        config_json = str(r["config_json"] or "{}") if "config_json" in keys else "{}"
        return cls(
            id=str(r["knowledge_base_id"]),
            pk=int(r["id"]),
            owner_user_id=r["owner_user_id"],
            name=r["name"],
            description=r["description"],
            default_open=bool(r["default_open"]),
            shared=bool(r["shared"]),
            icon_name=str(r["icon_name"] or ""),
            icon_url=icon_url,
            embedding_model=r["embedding_model"],
            embedding_dim=r["embedding_dim"],
            doc_count=r["doc_count"],
            max_documents=max_doc,
            created_at=r["created_at"],
            updated_at=r["updated_at"],
            config_json=config_json,
        )


@dataclass(frozen=True)
class KnowledgeDocumentRow:
    id: str
    pk: int
    kb_id: str
    path: str
    filename: str
    is_dir: bool
    content_type: str
    byte_size: int
    content_hash: str
    status: str
    error_message: str
    chunk_count: int
    created_at: int
    updated_at: int
    source_url: str = ""
    parent_path: str = ""
    blob_key: str = ""
    generation: int = 1

    @classmethod
    def from_row(cls, r: DbRow) -> KnowledgeDocumentRow:
        path = str(r["path"])
        try:
            parent = str(r["parent_path"])
        except (IndexError, KeyError):  # Pre-v34 sqlite3.Row or PostgreSQL mapping.
            parent = path_parent(path)
        try:
            blob_key = str(r["blob_key"])
        except (IndexError, KeyError):  # Pre-v37 originals are addressed by filename suffix.
            blob_key = ""
        return cls(
            id=str(r["document_id"]),
            pk=int(r["id"]),
            kb_id=r["kb_id"],
            path=path,
            parent_path=parent,
            blob_key=blob_key,
            generation=int(cell(r, "generation", 1)),
            filename=str(r["filename"] or path_basename(path)),
            is_dir=bool(int(r["is_dir"])),
            content_type=r["content_type"],
            byte_size=r["byte_size"],
            content_hash=r["content_hash"],
            status=r["status"],
            error_message=r["error_message"],
            chunk_count=r["chunk_count"],
            created_at=r["created_at"],
            updated_at=r["updated_at"],
            source_url=str(r["source_url"] or ""),
        )


class KnowledgeRepo:
    def __init__(self, db: DatabasePool) -> None:
        self._db = db

    @property
    def jobs(self) -> KnowledgeJobRepo:
        return KnowledgeJobRepo(self._db)

    def _allocate_base_id(self) -> str:
        for _ in range(16):
            kb_id = new_short_id()
            if self.get_base(kb_id) is None:
                return kb_id
        raise RuntimeError("failed to allocate unique knowledge base id")

    def create_base(
        self,
        *,
        owner_user_id: int,
        name: str,
        description: str = "",
        default_open: bool = False,
        shared: bool = False,
        group_ids: Sequence[str] = (),
        icon_name: str = "",
        icon_url: str = "",
        embedding_model: str = "",
        embedding_dim: int = 0,
        max_documents: int | None = None,
        config_json: str = "{}",
    ) -> KnowledgeBaseRow:
        kb_id = self._allocate_base_id()
        ts = now_ts()
        with self._db.transaction() as conn:
            if max_documents is None:
                # Rely on the column DEFAULT (100) for max_documents.
                conn.execute(
                    "INSERT INTO knowledge_bases("
                    "knowledge_base_id, owner_user_id, name, description, default_open, shared, "
                    "icon_name, icon_url, embedding_model, embedding_dim, doc_count, "
                    "config_json, created_at, updated_at"
                    ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)",
                    (
                        kb_id,
                        owner_user_id,
                        name,
                        description,
                        bool_int(default_open),
                        bool_int(shared),
                        icon_name,
                        icon_url,
                        embedding_model,
                        embedding_dim,
                        config_json,
                        ts,
                        ts,
                    ),
                )
            else:
                conn.execute(
                    "INSERT INTO knowledge_bases("
                    "knowledge_base_id, owner_user_id, name, description, default_open, shared, "
                    "icon_name, icon_url, embedding_model, embedding_dim, doc_count, max_documents, "
                    "config_json, created_at, updated_at"
                    ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)",
                    (
                        kb_id,
                        owner_user_id,
                        name,
                        description,
                        bool_int(default_open),
                        bool_int(shared),
                        icon_name,
                        icon_url,
                        embedding_model,
                        embedding_dim,
                        max_documents,
                        config_json,
                        ts,
                        ts,
                    ),
                )
            # A shared base with no grants is public, so publish both in one commit.
            if group_ids:
                replace_group_grants(conn, RESOURCE_KNOWLEDGE_BASE, kb_id, group_ids)
        row = self.get_base(kb_id)
        if row is None:
            raise RuntimeError(f"knowledge base insert failed: {kb_id}")
        return row

    def list_visible(self, user_id: int) -> list[KnowledgeBaseRow]:
        with self._db.read_connect() as conn:
            clause = group_visibility_sql(RESOURCE_KNOWLEDGE_BASE, "kb.knowledge_base_id")
            rows = conn.execute(
                "SELECT kb.* FROM knowledge_bases kb "
                "WHERE (kb.owner_user_id = ? OR kb.shared = 1) "
                f"AND (kb.owner_user_id = ? OR {clause}) "
                "ORDER BY kb.name",
                (user_id, user_id, user_id),
            ).fetchall()
        return map_rows(rows, KnowledgeBaseRow)

    def list_all(self) -> list[KnowledgeBaseRow]:
        with self._db.read_connect() as conn:
            rows = conn.execute("SELECT * FROM knowledge_bases ORDER BY name").fetchall()
        return map_rows(rows, KnowledgeBaseRow)

    def count_bases_for_owner(self, owner_user_id: int) -> int:
        with self._db.read_connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS c FROM knowledge_bases WHERE owner_user_id = ?",
                (owner_user_id,),
            ).fetchone()
        return int(row["c"]) if row else 0

    def get_base(self, kb_id: str) -> KnowledgeBaseRow | None:
        with self._db.read_connect() as conn:
            r = conn.execute(
                "SELECT * FROM knowledge_bases WHERE knowledge_base_id = ?",
                (kb_id,),
            ).fetchone()
        return KnowledgeBaseRow.from_row(r) if r else None

    def update_base(
        self,
        kb_id: str,
        *,
        name: str | None = None,
        description: str | None = None,
        default_open: bool | None = None,
        shared: bool | None = None,
        icon_name: str | None = None,
        icon_url: str | None = None,
        embedding_model: str | None = None,
        embedding_dim: int | None = None,
        doc_count: int | None = None,
        max_documents: int | None = None,
        config_json: str | None = None,
        conn: Any | None = None,
    ) -> None:
        fields, params = partial_updates(
            [
                ("name", name),
                ("description", description),
                ("default_open", bool_int(default_open) if default_open is not None else None),
                ("shared", bool_int(shared) if shared is not None else None),
                ("icon_name", icon_name),
                ("icon_url", icon_url),
                ("embedding_model", embedding_model),
                ("embedding_dim", embedding_dim),
                ("doc_count", doc_count),
                ("max_documents", max_documents),
                ("config_json", config_json),
            ]
        )
        if not fields:
            return
        fields.append("updated_at = ?")
        params.append(now_ts())
        params.append(kb_id)
        with self._db.transaction() if conn is None else nullcontext(conn) as tx:
            tx.execute(
                f"UPDATE knowledge_bases SET {', '.join(fields)} WHERE knowledge_base_id = ?",
                params,
            )

    def delete_base(self, kb_id: str) -> None:
        with self._db.transaction() as conn:
            conn.execute("DELETE FROM knowledge_bases WHERE knowledge_base_id = ?", (kb_id,))
            cancel_jobs(conn, "kb_id = ?", (kb_id,))

    def _get_document_by_path(
        self, conn: object, kb_id: str, path: str
    ) -> KnowledgeDocumentRow | None:
        r = conn.execute(  # type: ignore[attr-defined]
            "SELECT * FROM knowledge_documents WHERE kb_id = ? AND path = ?",
            (kb_id, path),
        ).fetchone()
        return KnowledgeDocumentRow.from_row(r) if r else None

    def ensure_folder(self, kb_id: str, path: str) -> KnowledgeDocumentRow:
        rel = normalize_kb_path(path)
        if not rel:
            raise ValueError("invalid knowledge folder path")
        ts = now_ts()
        with self._db.transaction() as conn:
            for folder in ancestor_dirs(rel) + [rel]:
                existing = self._get_document_by_path(conn, kb_id, folder)
                if existing is not None:
                    if not existing.is_dir:
                        raise ValueError(f"path exists and is not a folder: {folder}")
                    continue
                conn.execute(
                    "INSERT INTO knowledge_documents("
                    "document_id, kb_id, path, parent_path, filename, is_dir, content_type, byte_size, "
                    "content_hash, status, error_message, chunk_count, created_at, updated_at"
                    ") VALUES (?, ?, ?, ?, ?, 1, ?, 0, '', 'ready', '', 0, ?, ?)",
                    (
                        new_ulid(),
                        kb_id,
                        folder,
                        path_parent(folder),
                        path_basename(folder),
                        _DIR_CONTENT_TYPE,
                        ts,
                        ts,
                    ),
                )
        row = self.get_document_by_path(kb_id, rel)
        if row is None:
            raise RuntimeError(f"knowledge folder insert failed: {rel}")
        return row

    def create_document(
        self,
        *,
        kb_id: str,
        filename: str,
        content_type: str,
        byte_size: int,
        content_hash: str = "",
        status: str = "pending",
        max_documents: int | None = None,
        path: str | None = None,
        source_url: str = "",
        blob_key: str | None = None,
    ) -> KnowledgeDocumentRow:
        rel = normalize_kb_path(path or filename)
        if not rel:
            raise ValueError("invalid knowledge document path")
        name = path_basename(rel)
        for folder in ancestor_dirs(rel):
            self.ensure_folder(kb_id, folder)
        doc_id = new_ulid()
        ts = now_ts()
        # Treat both None (caller did not specify) and 0 (per-base "unlimited"
        # sentinel) as unbounded. Otherwise 0 would be enforced literally as
        # "at most 0 documents" and reject every create.
        enforce_limit = max_documents is not None and max_documents > 0
        with self._db.transaction() as conn:
            if enforce_limit:
                cursor = conn.execute(
                    "UPDATE knowledge_bases SET doc_count = doc_count + 1, updated_at = ? "
                    "WHERE knowledge_base_id = ? AND doc_count < ?",
                    (ts, kb_id, max_documents),
                )
                if cursor.rowcount != 1:
                    raise ValueError(f"knowledge bases support at most {max_documents} documents")
            conn.execute(
                "INSERT INTO knowledge_documents("
                "document_id, kb_id, path, parent_path, filename, is_dir, content_type, byte_size, "
                "content_hash, status, error_message, chunk_count, created_at, updated_at, "
                "source_url, blob_key"
                ") VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, '', 0, ?, ?, ?, ?)",
                (
                    doc_id,
                    kb_id,
                    rel,
                    path_parent(rel),
                    name,
                    content_type,
                    byte_size,
                    content_hash,
                    status,
                    ts,
                    ts,
                    source_url,
                    f"{kb_id}/blobs/{doc_id}" if blob_key is None else blob_key,
                ),
            )
            if status == "pending":
                queue_indexes(conn, [{"kb_id": kb_id, "document_id": doc_id, "generation": 1}])
            if not enforce_limit:
                conn.execute(
                    "UPDATE knowledge_bases SET doc_count = doc_count + 1, updated_at = ? "
                    "WHERE knowledge_base_id = ?",
                    (ts, kb_id),
                )
        row = self.get_document(doc_id)
        if row is None:
            raise RuntimeError(f"knowledge document insert failed: {doc_id}")
        return row

    def list_documents(self, kb_id: str) -> list[KnowledgeDocumentRow]:
        with self._db.read_connect() as conn:
            rows = conn.execute(
                "SELECT * FROM knowledge_documents WHERE kb_id = ? ORDER BY is_dir DESC, path",
                (kb_id,),
            ).fetchall()
        return map_rows(rows, KnowledgeDocumentRow)

    def list_children(
        self,
        kb_id: str,
        prefix: str = "",
        *,
        limit: int | None = None,
        after_id: str | None = None,
        kind: Literal["all", "folders"] = "all",
        query: str | None = None,
        status: str | None = None,
    ) -> list[KnowledgeDocumentRow]:
        """List direct children, or matching files throughout the subtree when filtered."""
        if kind not in ("all", "folders"):
            raise ValueError(f"invalid knowledge document kind: {kind}")
        if limit is not None and limit < 1:
            raise ValueError("limit must be at least 1")
        if after_id is not None and limit is None:
            raise ValueError("after_id requires limit")

        parent = normalize_kb_path(prefix)
        sql = "SELECT * FROM knowledge_documents WHERE kb_id = ?"
        params: list[object] = [kb_id]
        if query or status:
            if parent:
                # Case-sensitive subtree, even for folders containing LIKE wildcards.
                branch = f"{parent}/"
                sql += " AND substr(path, 1, ?) = ?"
                params.extend([len(branch), branch])
            sql += " AND is_dir = 0"
            if query:
                # psycopg requires every percent sign (including wildcards) in bind values.
                escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                pattern = f"%{escaped}%"
                sql += (
                    " AND (lower(filename) LIKE lower(?) ESCAPE '\\'"
                    " OR lower(path) LIKE lower(?) ESCAPE '\\')"
                )
                params.extend([pattern, pattern])
            if status:
                sql += " AND status = ?"
                params.append(status)
        else:
            sql += " AND parent_path = ?"
            params.append(parent)
        if kind == "folders":
            sql += " AND is_dir = 1"

        with self._db.read_connect() as conn:
            if after_id is not None:
                # Validate the cursor against exactly the same KB, subtree, kind and filters.
                anchor_row = conn.execute(
                    sql + " AND document_id = ?", [*params, after_id]
                ).fetchone()
                if anchor_row is None:
                    raise InvalidDocumentCursorError("knowledge document cursor outside listing")
                anchor = KnowledgeDocumentRow.from_row(anchor_row)
                anchor_dir = bool_int(anchor.is_dir)
                sql += " AND (is_dir < ? OR (is_dir = ? AND path > ?))"
                params.extend([anchor_dir, anchor_dir, anchor.path])
            sql += " ORDER BY is_dir DESC, path"
            if limit is not None:
                sql += " LIMIT ?"
                params.append(limit)
            rows = conn.execute(sql, params).fetchall()
        return map_rows(rows, KnowledgeDocumentRow)

    def get_documents_by_ids(
        self, kb_id: str, doc_ids: Sequence[str]
    ) -> list[KnowledgeDocumentRow]:
        """Return matching rows in *kb_id*, deduplicated in the caller's input order."""
        unique_ids = list(dict.fromkeys(doc_id for doc_id in doc_ids if doc_id))
        if not unique_ids:
            return []
        by_id: dict[str, KnowledgeDocumentRow] = {}
        with self._db.read_connect() as conn:
            for offset in range(0, len(unique_ids), _BATCH_QUERY_CHUNK_SIZE):
                batch = unique_ids[offset : offset + _BATCH_QUERY_CHUNK_SIZE]
                placeholders = ", ".join("?" * len(batch))
                rows = conn.execute(
                    f"SELECT * FROM knowledge_documents "
                    f"WHERE kb_id = ? AND document_id IN ({placeholders})",
                    [kb_id, *batch],
                ).fetchall()
                for mapped in map_rows(rows, KnowledgeDocumentRow):
                    by_id[mapped.id] = mapped
        return [by_id[doc_id] for doc_id in unique_ids if doc_id in by_id]

    def list_navigation_documents(self, kb_id: str) -> list[KnowledgeNavigationRow]:
        """Lightweight projection of all non-folder documents, in path order."""
        with self._db.read_connect() as conn:
            rows = conn.execute(
                "SELECT document_id, path, filename, content_type, source_url "
                "FROM knowledge_documents "
                "WHERE kb_id = ? AND is_dir = 0 "
                "ORDER BY path",
                (kb_id,),
            ).fetchall()
        return map_rows(rows, KnowledgeNavigationRow)

    def get_document(self, doc_id: str) -> KnowledgeDocumentRow | None:
        with self._db.read_connect() as conn:
            r = conn.execute(
                "SELECT * FROM knowledge_documents WHERE document_id = ?",
                (doc_id,),
            ).fetchone()
        return KnowledgeDocumentRow.from_row(r) if r else None

    def get_document_by_path(self, kb_id: str, path: str) -> KnowledgeDocumentRow | None:
        rel = normalize_kb_path(path)
        with self._db.read_connect() as conn:
            r = conn.execute(
                "SELECT * FROM knowledge_documents WHERE kb_id = ? AND path = ?",
                (kb_id, rel),
            ).fetchone()
        return KnowledgeDocumentRow.from_row(r) if r else None

    def update_document(
        self,
        doc_id: str,
        *,
        filename: str | None = None,
        content_type: str | None = None,
        byte_size: int | None = None,
        content_hash: str | None = None,
        blob_key: str | None = None,
        status: str | None = None,
        error_message: str | None = None,
        chunk_count: int | None = None,
        path: str | None = None,
    ) -> None:
        rel = normalize_kb_path(path) if path is not None else None
        fields, params = partial_updates(
            [
                ("filename", filename),
                ("path", rel),
                ("parent_path", path_parent(rel) if rel is not None else None),
                ("content_type", content_type),
                ("byte_size", byte_size),
                ("content_hash", content_hash),
                ("blob_key", blob_key),
                ("status", status),
                ("error_message", error_message),
                ("chunk_count", chunk_count),
            ]
        )
        if not fields:
            return
        if status == "pending":
            fields.append("generation = generation + 1")
        fields.append("updated_at = ?")
        params.append(now_ts())
        params.append(doc_id)
        with self._db.transaction() as conn:
            rows = conn.execute(
                f"UPDATE knowledge_documents SET {', '.join(fields)} WHERE document_id = ? "
                "RETURNING kb_id, document_id, generation",
                params,
            ).fetchall()
            if status == "pending" and rows:
                cancel_jobs(conn, "kb_id = ? AND doc_id = ?", (rows[0]["kb_id"], doc_id))
                queue_indexes(conn, rows)

    @contextmanager
    def publish_web_document(
        self,
        previous: KnowledgeDocumentRow,
        *,
        content_hash: str,
        byte_size: int,
        chunk_count: int,
        embedding_dim: int,
    ) -> Iterator[bool]:
        """Claim the version we fetched and roll back metadata if publication fails."""
        with self.jobs.base_transaction(previous.kb_id) as conn:
            cursor = conn.execute(
                "UPDATE knowledge_documents SET status = 'ready', error_message = '', "
                "generation = generation + 1, content_hash = ?, byte_size = ?, chunk_count = ?, "
                "updated_at = ?, blob_key = ? WHERE document_id = ? AND kb_id = ? "
                "AND generation = ? AND source_url = ? AND content_hash = ? "
                "AND status = ? AND filename = ?",
                (
                    content_hash,
                    byte_size,
                    chunk_count,
                    now_ts(),
                    f"{previous.kb_id}/blobs/{previous.id}",
                    previous.id,
                    previous.kb_id,
                    previous.generation,
                    previous.source_url,
                    previous.content_hash,
                    previous.status,
                    previous.filename,
                ),
            )
            if cursor.rowcount != 1:
                yield False
                return
            cancel_jobs(conn, "kb_id = ? AND doc_id = ?", (previous.kb_id, previous.id))
            conn.execute(
                "UPDATE knowledge_bases SET embedding_dim = ? WHERE knowledge_base_id = ? AND embedding_dim <> ?",
                (embedding_dim, previous.kb_id, embedding_dim),
            )
            yield True

    def delete_document(self, doc_id: str) -> list[KnowledgeDocumentRow]:
        """Delete a file or a folder (and its descendants). Return removed rows."""
        ts = now_ts()
        document = self.get_document(doc_id)
        if document is None:
            return []
        with self.jobs.base_transaction(document.kb_id) as conn:
            if document.is_dir:
                # Match descendants by a case-sensitive prefix, not ``path LIKE '<dir>/%'``:
                # ``_`` and ``%`` in a folder name are LIKE wildcards (deleting ``a_b`` also
                # matched ``axb/...``), and SQLite's LIKE is case-insensitive while PostgreSQL's
                # is not (deleting ``Docs`` also matched ``docs/...``). ``substr`` has the same
                # meaning on both backends.
                prefix = f"{document.path}/"
                rows = conn.execute(
                    "SELECT * FROM knowledge_documents WHERE kb_id = ? AND "
                    "(path = ? OR substr(path, 1, ?) = ?)",
                    (document.kb_id, document.path, len(prefix), prefix),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM knowledge_documents WHERE document_id = ? AND kb_id = ?",
                    (doc_id, document.kb_id),
                ).fetchall()
            removed = map_rows(rows, KnowledgeDocumentRow)
            file_count = sum(1 for row in removed if not row.is_dir)
            ids = [row.id for row in removed]
            if ids:
                placeholders = ", ".join("?" * len(ids))
                conn.execute(
                    f"DELETE FROM knowledge_documents WHERE document_id IN ({placeholders})",
                    ids,
                )
                cancel_jobs(
                    conn, f"kb_id = ? AND doc_id IN ({placeholders})", (document.kb_id, *ids)
                )
            if file_count:
                conn.execute(
                    "UPDATE knowledge_bases SET doc_count = CASE "
                    "WHEN doc_count > ? THEN doc_count - ? ELSE 0 END, "
                    "updated_at = ? WHERE knowledge_base_id = ?",
                    (file_count, file_count, ts, document.kb_id),
                )
        return removed

    def count_documents(self, kb_id: str) -> int:
        with self._db.read_connect() as conn:
            row = conn.execute(
                "SELECT COUNT(*) AS n FROM knowledge_documents WHERE kb_id = ? AND is_dir = 0",
                (kb_id,),
            ).fetchone()
        return int(row["n"]) if row else 0

    def reindex_all_documents(self, embedding_model: str) -> list[KnowledgeDocumentRow]:
        """Reset all document work after changing the shared embedding model."""
        return self._reindex(embedding_model=embedding_model)

    def reindex_by_suffix(
        self, suffixes: Sequence[str], *, content_types: Sequence[str] = ()
    ) -> list[KnowledgeDocumentRow]:
        """Reset only the affected file formats, keeping the embedding model and dimension."""
        return self._reindex(suffixes=suffixes, content_types=content_types)

    def _reindex(
        self,
        *,
        embedding_model: str | None = None,
        suffixes: Sequence[str] = (),
        content_types: Sequence[str] = (),
    ) -> list[KnowledgeDocumentRow]:
        ts = now_ts()
        where = "is_dir = 0"
        with self._db.transaction() as conn:
            if embedding_model is not None:
                conn.execute(
                    "UPDATE knowledge_bases SET embedding_model = ?, embedding_dim = 0, updated_at = ?",
                    (embedding_model, ts),
                )
            elif suffixes or content_types:
                formats = ["lower(filename) LIKE ?" for _ in suffixes]
                if content_types:
                    placeholders = ", ".join("?" * len(content_types))
                    formats.append(f"lower(content_type) IN ({placeholders})")
                where += " AND (" + " OR ".join(formats) + ")"
            else:
                return []
            rows = conn.execute(
                "UPDATE knowledge_documents SET generation = generation + 1, "
                "status = 'pending', error_message = '', chunk_count = 0, updated_at = ? "
                f"WHERE {where} RETURNING *",
                (ts, *(f"%{suffix}" for suffix in suffixes), *content_types),
            ).fetchall()
            cancel_jobs(
                conn,
                "EXISTS (SELECT 1 FROM knowledge_documents d "
                "WHERE d.document_id = knowledge_jobs.doc_id AND d.kb_id = knowledge_jobs.kb_id "
                "AND d.generation > knowledge_jobs.generation)",
                (),
            )
            queue_indexes(conn, rows)
        return map_rows(rows, KnowledgeDocumentRow)

    def rename_document(
        self, kb_id: str, doc_id: str, new_name: str, *, blob_key: str | None = None
    ) -> KnowledgeDocumentRow | None:
        """Rename a document (file or folder), rewriting descendant paths for folders."""
        document = self.get_document(doc_id)
        if document is None or document.kb_id != kb_id:
            return None
        parent = path_parent(document.path)
        return self._relocate_document(
            document, normalize_kb_path(f"{parent}/{new_name}"), blob_key=blob_key
        )

    def move_document(
        self, kb_id: str, doc_id: str, target_folder: str
    ) -> KnowledgeDocumentRow | None:
        """Move a document (file or folder) under ``target_folder`` (``""`` = root).

        Chunks and original files are keyed by document id, so only paths change.
        """
        document = self.get_document(doc_id)
        if document is None or document.kb_id != kb_id:
            return None
        return self._relocate_document(
            document, normalize_kb_path(f"{target_folder}/{path_basename(document.path)}")
        )

    def list_subtree(self, document: KnowledgeDocumentRow) -> list[KnowledgeDocumentRow]:
        """The document itself plus, for a folder, everything below it."""
        if not document.is_dir:
            return [document]
        prefix = f"{document.path}/"
        with self._db.read_connect() as conn:
            rows = conn.execute(
                "SELECT * FROM knowledge_documents WHERE kb_id = ? AND "
                "(path = ? OR substr(path, 1, ?) = ?) ORDER BY is_dir DESC, path",
                (document.kb_id, document.path, len(prefix), prefix),
            ).fetchall()
        return map_rows(rows, KnowledgeDocumentRow)

    def move_to_base(
        self,
        document: KnowledgeDocumentRow,
        *,
        target_kb_id: str,
        target_folder: str,
        max_documents: int,
        reindex_ids: Sequence[str] = (),
    ) -> KnowledgeDocumentRow | None:
        """Move a document (and a folder's subtree) into ``target_folder`` of another base.

        Document counts move with the files. ``max_documents`` > 0 caps the target;
        exceeding it raises ``ValueError`` and changes nothing. Files in
        ``reindex_ids`` go back to ``pending`` for the target to index again.
        """
        subtree = self.list_subtree(document)
        file_count = sum(1 for row in subtree if not row.is_dir)
        new_path = normalize_kb_path(f"{target_folder}/{path_basename(document.path)}")
        ts = now_ts()
        with self._db.transaction() as conn:
            if file_count:
                if max_documents > 0:
                    cursor = conn.execute(
                        "UPDATE knowledge_bases SET doc_count = doc_count + ?, updated_at = ? "
                        "WHERE knowledge_base_id = ? AND doc_count + ? <= ?",
                        (file_count, ts, target_kb_id, file_count, max_documents),
                    )
                    if cursor.rowcount != 1:
                        raise ValueError(
                            f"knowledge bases support at most {max_documents} documents"
                        )
                else:
                    conn.execute(
                        "UPDATE knowledge_bases SET doc_count = doc_count + ?, updated_at = ? "
                        "WHERE knowledge_base_id = ?",
                        (file_count, ts, target_kb_id),
                    )
                conn.execute(
                    "UPDATE knowledge_bases SET doc_count = CASE "
                    "WHEN doc_count > ? THEN doc_count - ? ELSE 0 END, "
                    "updated_at = ? WHERE knowledge_base_id = ?",
                    (file_count, file_count, ts, document.kb_id),
                )
            if document.is_dir:
                prefix = f"{document.path}/"
                conn.execute(
                    "UPDATE knowledge_documents SET "
                    "kb_id = ?, generation = generation + 1, path = ? || substr(path, ?), "
                    "blob_key = CASE WHEN is_dir = 0 THEN ? || '/blobs/' || document_id ELSE '' END, "
                    "parent_path = ? || substr(parent_path, ?), updated_at = ? "
                    "WHERE kb_id = ? AND substr(path, 1, ?) = ?",
                    (
                        target_kb_id,
                        new_path,
                        len(prefix),
                        target_kb_id,
                        new_path,
                        len(prefix),
                        ts,
                        document.kb_id,
                        len(prefix),
                        prefix,
                    ),
                )
            conn.execute(
                "UPDATE knowledge_documents SET "
                "generation = generation + 1, kb_id = ?, filename = ?, path = ?, parent_path = ?, updated_at = ?, blob_key = ? "
                "WHERE document_id = ?",
                (
                    target_kb_id,
                    path_basename(new_path),
                    new_path,
                    path_parent(new_path),
                    ts,
                    "" if document.is_dir else f"{target_kb_id}/blobs/{document.id}",
                    document.id,
                ),
            )
            cancel_jobs(
                conn,
                "kb_id = ? AND doc_id IN "
                "(SELECT document_id FROM knowledge_documents WHERE kb_id = ?)",
                (document.kb_id, target_kb_id),
            )
            if reindex_ids:
                placeholders = ", ".join("?" * len(reindex_ids))
                rows = conn.execute(
                    "UPDATE knowledge_documents SET "
                    "status = 'pending', error_message = '', chunk_count = 0, updated_at = ? "
                    f"WHERE kb_id = ? AND document_id IN ({placeholders}) "
                    "RETURNING kb_id, document_id, generation",
                    (ts, target_kb_id, *reindex_ids),
                ).fetchall()
                queue_indexes(conn, rows)
        return self.get_document(document.id)

    def _relocate_document(
        self, document: KnowledgeDocumentRow, new_path: str, *, blob_key: str | None = None
    ) -> KnowledgeDocumentRow | None:
        """Give a document a new path, carrying a folder's descendants along."""
        ts = now_ts()
        with self._db.transaction() as conn:
            if document.is_dir:
                # Rewrite the folder's own prefix once across all descendants.
                prefix = f"{document.path}/"
                conn.execute(
                    "UPDATE knowledge_documents SET "
                    "path = ? || substr(path, ?), "
                    "parent_path = ? || substr(parent_path, ?), updated_at = ? "
                    "WHERE kb_id = ? AND substr(path, 1, ?) = ?",
                    (
                        new_path,
                        len(prefix),
                        new_path,
                        len(prefix),
                        ts,
                        document.kb_id,
                        len(prefix),
                        prefix,
                    ),
                )
            conn.execute(
                "UPDATE knowledge_documents SET "
                "filename = ?, path = ?, parent_path = ?, updated_at = ?, blob_key = COALESCE(?, blob_key) "
                "WHERE document_id = ?",
                (
                    path_basename(new_path),
                    new_path,
                    path_parent(new_path),
                    ts,
                    blob_key,
                    document.id,
                ),
            )
        return self.get_document(document.id)

    def resume_pending_documents(self) -> list[KnowledgeDocumentRow]:
        """Recover interrupted indexes without stealing another replica's live lease."""
        now = unix_now_sql(self._db.dialect)
        active = (
            "SELECT 1 FROM knowledge_jobs j WHERE j.kb_id = knowledge_documents.kb_id "
            "AND j.doc_id = knowledge_documents.document_id AND j.job_type = 'index' "
            "AND j.generation = knowledge_documents.generation AND j.cancel_requested = 0 "
        )
        with self._db.transaction() as conn:
            if self._db.dialect == "postgresql":
                # Start the lease check with a fresh snapshot after any concurrent claim.
                conn.execute(
                    "SELECT document_id FROM knowledge_documents "
                    "WHERE status IN ('pending', 'processing') AND is_dir = 0 FOR UPDATE"
                )
            rows = conn.execute(
                "UPDATE knowledge_documents SET status = 'pending', error_message = '', updated_at = ? "
                "WHERE status IN ('pending', 'processing') AND is_dir = 0 "
                f"AND NOT EXISTS ({active} AND j.status = 'processing' AND j.lease_until > {now}) "
                "RETURNING *",
                (now_ts(),),
            ).fetchall()
            conn.execute(
                "UPDATE knowledge_jobs SET status = 'pending', owner_id = '', lease_until = 0, "
                f"updated_at = {now} WHERE job_type = 'index' AND status = 'processing' "
                f"AND lease_until <= {now} AND cancel_requested = 0"
            )
            missing = conn.execute(
                "SELECT kb_id, document_id, generation FROM knowledge_documents "
                "WHERE status = 'pending' AND is_dir = 0 "
                f"AND NOT EXISTS ({active} AND j.status IN ('pending', 'processing'))"
            ).fetchall()
            queue_indexes(conn, missing)
        return map_rows(rows, KnowledgeDocumentRow)
