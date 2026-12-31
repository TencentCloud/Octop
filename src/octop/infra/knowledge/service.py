"""Knowledge-base ownership checks and document upload orchestration.

Shared bases can be restricted to selected user groups.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping, Sequence
from contextlib import nullcontext
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, cast

from octop.config import DEFAULT_MAX_UPLOAD_MB, upload_mb_to_bytes
from octop.infra.db.repos.knowledge import (
    InvalidDocumentCursorError as InvalidDocumentCursorError,
)
from octop.infra.db.repos.knowledge import (
    KnowledgeBaseRow,
    KnowledgeDocumentRow,
    KnowledgeNavigationRow,
)
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.knowledge import jobs
from octop.infra.knowledge.blobs import (
    MAX_PARSED_PREVIEW_CHARS,
    KnowledgeBlobs,
    legacy_key,
    original_key,
)
from octop.infra.knowledge.files import EXT_TO_CONTENT_TYPE, knowledge_base_dir, parser_path
from octop.infra.knowledge.gate import assert_knowledge_usable
from octop.infra.knowledge.graph import (
    entity_view,
    graph_view,
    needs_extraction,
    open_knowledge_graph,
    summarize_graph,
)
from octop.infra.knowledge.graph_extract import get_graph_capability
from octop.infra.knowledge.ocr import (
    OCR_IMAGE_SUFFIXES,
    load_ocr_config,
    optional_ocr_extractor,
)
from octop.infra.knowledge.params import dump_kb_config, resolve_kb_config
from octop.infra.knowledge.parse import parse_document
from octop.infra.knowledge.plane import (
    open_knowledge_index,
    postgres_database,
    read_first_chunk_texts,
    read_graph_passage_counts,
)
from octop.infra.knowledge.relpath import normalize_kb_path, path_basename, path_parent
from octop.infra.knowledge.web import WebPage, WebSourceConflict
from octop.infra.users.groups import RESOURCE_KNOWLEDGE_BASE, GroupAccess

logger = logging.getLogger(__name__)

MAX_DOCS_PER_KB = 100
MAX_BASES_PER_OWNER = 20
MAX_DOCUMENT_BYTES = upload_mb_to_bytes(DEFAULT_MAX_UPLOAD_MB)
# Upper bound for the per-base max_documents field. Mirrors Field(le=10000).
MAX_KB_MAX_DOCUMENTS = 10_000
_MAX_PREVIEW_CHARS = MAX_PARSED_PREVIEW_CHARS
_ALLOWED_CONTENT_TYPES = set(EXT_TO_CONTENT_TYPE.values())
_TEXT_CONTENT_TYPES = {"text/plain", "text/markdown"}
_TEXT_FORMAT_TO_EXT = {"md": ".md", "txt": ".txt"}
_TEXT_FORMAT_TO_CONTENT_TYPE = {"md": "text/markdown", "txt": "text/plain"}


def _resolve_content_type(filename: str, content_type: str) -> str:
    suffix = Path(filename).suffix.lower()
    mapped = EXT_TO_CONTENT_TYPE.get(suffix)
    if mapped is not None:
        return mapped
    ct = (content_type or "").strip().lower()
    if ct in _ALLOWED_CONTENT_TYPES:
        return ct
    if ct in {"", "application/octet-stream"}:
        return ct
    return ct


_EXCERPT_CHARS = 280


def _compact_excerpt(text: str, limit: int = _EXCERPT_CHARS) -> str:
    compact = " ".join(text.split())
    if len(compact) <= limit:
        return compact
    return compact[: limit - 1].rstrip() + "…"


@dataclass(frozen=True)
class DocumentListResult:
    documents: list[KnowledgeDocumentRow]
    has_original: dict[str, bool]
    excerpts: dict[str, str]


class KnowledgeService:
    """Apply ownership while keeping control-plane rows and files synchronized."""

    def __init__(self, services: Any) -> None:
        self._services = services

    def _max_document_bytes(self) -> int:
        config = getattr(self._services, "config", None)
        limit = getattr(config, "max_upload_bytes", None)
        if isinstance(limit, int) and limit > 0:
            return limit
        return MAX_DOCUMENT_BYTES

    @property
    def _repo(self) -> Any:
        return self._services.knowledge_repo

    def create_base(
        self,
        *,
        owner_user_id: int,
        name: str,
        description: str = "",
        default_open: bool = False,
        shared: bool = False,
        visibility: str | None = None,
        group_ids: Sequence[str] | None = None,
        icon_name: str = "",
        icon_url: str = "",
        max_documents: int = MAX_DOCS_PER_KB,
        config: Mapping[str, Any] | None = None,
    ) -> KnowledgeBaseRow:
        assert_knowledge_usable(
            self._services.settings_repo.get, getattr(self._services, "provider_repo", None)
        )
        if max_documents < 0 or max_documents > MAX_KB_MAX_DOCUMENTS:
            raise ValueError(f"max_documents must be between 0 and {MAX_KB_MAX_DOCUMENTS}")
        owned = self._repo.count_bases_for_owner(owner_user_id)
        if owned >= MAX_BASES_PER_OWNER:
            raise ValueError(f"a user can own at most {MAX_BASES_PER_OWNER} knowledge bases")
        config_json = dump_kb_config(config) if config is not None else "{}"
        model = (self._services.settings_repo.get("knowledge_embedding_model") or "").strip()
        grants: list[str] = []
        if visibility is not None:
            grants = GroupAccess(self._services.repos).validate_visibility(visibility, group_ids)
            shared = visibility != "owner"
        return cast(
            KnowledgeBaseRow,
            self._repo.create_base(
                owner_user_id=owner_user_id,
                name=name,
                description=description,
                default_open=default_open,
                shared=shared,
                group_ids=grants,
                icon_name=icon_name,
                icon_url=icon_url,
                embedding_model=model,
                max_documents=max_documents,
                config_json=config_json,
            ),
        )

    def list_visible_bases(
        self, *, actor_user_id: int, is_admin: bool = False
    ) -> list[KnowledgeBaseRow]:
        if is_admin:
            return cast(list[KnowledgeBaseRow], self._repo.list_all())
        return cast(list[KnowledgeBaseRow], self._repo.list_visible(actor_user_id))

    def update_base(
        self,
        kb_id: str,
        *,
        actor_user_id: int,
        name: str | None = None,
        description: str | None = None,
        default_open: bool | None = None,
        shared: bool | None = None,
        visibility: str | None = None,
        group_ids: Sequence[str] | None = None,
        icon_name: str | None = None,
        icon_url: str | None = None,
        max_documents: int | None = None,
        config: Mapping[str, Any] | None = None,
        is_admin: bool = False,
    ) -> KnowledgeBaseRow:
        self.require_owner(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        if max_documents is not None and (
            max_documents < 0 or max_documents > MAX_KB_MAX_DOCUMENTS
        ):
            raise ValueError(f"max_documents must be between 0 and {MAX_KB_MAX_DOCUMENTS}")
        config_json = dump_kb_config(config) if config is not None else None
        if visibility is not None:
            shared = visibility != "owner"
        elif shared is False and getattr(self._services, "repos", None) is not None:
            visibility = "owner"
        # Serialize audience changes with the shared flag, including legacy unshares.
        with self._services.db.transaction() if visibility is not None else nullcontext() as conn:
            self._repo.update_base(
                kb_id,
                name=name,
                description=description,
                default_open=default_open,
                shared=shared,
                icon_name=icon_name,
                icon_url=icon_url,
                max_documents=max_documents,
                config_json=config_json,
                conn=conn,
            )
            if visibility is not None:
                GroupAccess(self._services.repos).set_visibility(
                    RESOURCE_KNOWLEDGE_BASE,
                    kb_id,
                    visibility,
                    group_ids if shared else (),
                    conn=conn,
                )
        return self._require_base(kb_id)

    def list_documents(
        self,
        kb_id: str,
        *,
        actor_user_id: int,
        is_admin: bool = False,
        prefix: str | None = None,
        limit: int | None = None,
        after_id: str | None = None,
        kind: Literal["all", "folders"] = "all",
        query: str | None = None,
        status: str | None = None,
    ) -> list[KnowledgeDocumentRow]:
        self.get_readable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        if prefix is None:
            if limit is not None or after_id is not None or kind != "all" or query or status:
                raise ValueError("pagination parameters require an explicit prefix")
            return cast(list[KnowledgeDocumentRow], self._repo.list_documents(kb_id))
        return cast(
            list[KnowledgeDocumentRow],
            self._repo.list_children(
                kb_id,
                prefix,
                limit=limit,
                after_id=after_id,
                kind=kind,
                query=query,
                status=status,
            ),
        )

    def document_chunk_excerpts(
        self,
        kb_id: str,
        doc_ids: Sequence[str] | None = None,
    ) -> dict[str, str]:
        """First indexed slice of requested documents, shortened for catalog cards."""
        if doc_ids is None:
            target_ids = [
                row.id
                for row in self._repo.list_documents(kb_id)
                if not getattr(row, "is_dir", False)
            ]
        else:
            target_ids = list(dict.fromkeys(doc_id for doc_id in doc_ids if doc_id))
        if not target_ids:
            return {}
        texts = read_first_chunk_texts(self._services, kb_id, target_ids)
        excerpts: dict[str, str] = {}
        for doc_id, text in texts.items():
            excerpt = _compact_excerpt(text)
            if excerpt:
                excerpts[doc_id] = excerpt
        return excerpts

    def documents_have_original(self, documents: Sequence[KnowledgeDocumentRow]) -> dict[str, bool]:
        """Batch-check whether uploaded originals exist for *documents*."""
        if not documents:
            return {}
        return self._blobs().exists_many(documents)

    def list_documents_view(
        self,
        kb_id: str,
        *,
        actor_user_id: int,
        is_admin: bool = False,
        prefix: str | None = None,
        limit: int | None = None,
        after_id: str | None = None,
        kind: Literal["all", "folders"] = "all",
        query: str | None = None,
        status: str | None = None,
        include_excerpt: bool = True,
    ) -> DocumentListResult:
        """Read-only directory listing with batched originals and optional excerpts."""
        documents = self.list_documents(
            kb_id,
            actor_user_id=actor_user_id,
            is_admin=is_admin,
            prefix=prefix,
            limit=limit,
            after_id=after_id,
            kind=kind,
            query=query,
            status=status,
        )
        has_original = self.documents_have_original(documents)
        if include_excerpt:
            file_ids = [doc.id for doc in documents if not doc.is_dir]
            excerpts = self.document_chunk_excerpts(kb_id, file_ids) if file_ids else {}
        else:
            excerpts = {}
        return DocumentListResult(
            documents=documents,
            has_original=has_original,
            excerpts=excerpts,
        )

    def batch_documents(
        self,
        kb_id: str,
        *,
        actor_user_id: int,
        is_admin: bool = False,
        doc_ids: Sequence[str],
        view: Literal["metadata", "status", "excerpt"],
    ) -> DocumentListResult:
        """Read-only batch lookup for authorized documents in *kb_id*."""
        self.get_readable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        unique_ids = list(dict.fromkeys(doc_id for doc_id in doc_ids if doc_id))
        if not unique_ids:
            return DocumentListResult(documents=[], has_original={}, excerpts={})
        documents = cast(
            list[KnowledgeDocumentRow],
            self._repo.get_documents_by_ids(kb_id, unique_ids),
        )
        if view == "metadata":
            has_original = self.documents_have_original(documents)
            return DocumentListResult(
                documents=documents,
                has_original=has_original,
                excerpts={},
            )
        if view == "status":
            return DocumentListResult(documents=documents, has_original={}, excerpts={})
        if view == "excerpt":
            ready_files = [doc for doc in documents if not doc.is_dir and doc.status == "ready"]
            excerpts = (
                self.document_chunk_excerpts(kb_id, [doc.id for doc in ready_files])
                if ready_files
                else {}
            )
            return DocumentListResult(
                documents=ready_files,
                has_original={},
                excerpts=excerpts,
            )
        raise ValueError(f"invalid knowledge document batch view: {view}")

    def list_navigation_documents(
        self,
        kb_id: str,
        *,
        actor_user_id: int,
        is_admin: bool = False,
    ) -> list[KnowledgeNavigationRow]:
        """Lightweight file-only navigation list for preview prev/next."""
        self.get_readable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        return cast(list[KnowledgeNavigationRow], self._repo.list_navigation_documents(kb_id))

    def create_folder(
        self, kb_id: str, *, actor_user_id: int, path: str, is_admin: bool = False
    ) -> KnowledgeDocumentRow:
        self.get_writable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        return cast(KnowledgeDocumentRow, self._repo.ensure_folder(kb_id, path))

    def preview_document(
        self, kb_id: str, doc_id: str, *, actor_user_id: int, is_admin: bool = False
    ) -> dict[str, str]:
        """Return extracted plain text for a readable knowledge document."""
        base = self.get_readable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        document = self._repo.get_document(doc_id)
        if document is None or document.kb_id != kb_id:
            raise LookupError("knowledge document not found")
        if document.is_dir:
            raise LookupError("knowledge document not found")
        blobs = self._blobs()
        text = blobs.read_parsed_text(kb_id, doc_id)
        if text is None:
            resolved = resolve_kb_config(
                self._services.settings_repo.get, getattr(base, "config_json", None)
            )
            path = blobs.ensure_local(kb_id, doc_id, document.filename, blob_key=document.blob_key)
            before = path.stat()
            with parser_path(path, document.filename, document.content_type) as source:
                text = parse_document(
                    source,
                    ocr=optional_ocr_extractor(self._services),
                    pdf_parse_mode=resolved.pdf_parse_mode,
                )
            blobs.cache_parsed_text(kb_id, doc_id, text, path, before)
        if len(text) > _MAX_PREVIEW_CHARS:
            text = text[:_MAX_PREVIEW_CHARS]
        return {
            "id": document.id,
            "filename": document.filename,
            "text": text,
        }

    def list_document_chunks(
        self, kb_id: str, doc_id: str, *, actor_user_id: int, is_admin: bool = False
    ) -> dict[str, object]:
        """Return the indexed slices actually stored for one document."""
        from octop.infra.knowledge.plane import open_knowledge_index

        self.get_readable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        document = self._repo.get_document(doc_id)
        if document is None or document.kb_id != kb_id or document.is_dir:
            raise LookupError("knowledge document not found")
        passages = open_knowledge_index(self._services, kb_id).graph_passages(document.id)
        return {
            "id": document.id,
            "filename": document.filename,
            "chunks": [
                {"ordinal": ordinal, "text": text} for ordinal, text in passages.units.items()
            ],
            "groups": [
                {
                    "ordinal": first,
                    "text": text,
                    "members": passages.members[first],
                    "reason": passages.headers[first].get("reason"),
                    "section": passages.headers[first].get("section"),
                }
                for first, text in passages.chunks
            ],
        }

    def resolve_document_file(
        self, kb_id: str, doc_id: str, *, actor_user_id: int, is_admin: bool = False
    ) -> tuple[Path, str, str]:
        """Return ``(path, filename, content_type)`` for the on-disk original.

        Raises ``LookupError`` when the document row is missing and
        ``FileNotFoundError`` when the original bytes are gone from disk.
        """
        self.get_readable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        document = self._repo.get_document(doc_id)
        if document is None or document.kb_id != kb_id:
            raise LookupError("knowledge document not found")
        if document.is_dir:
            raise LookupError("knowledge document not found")
        path = self._blobs().ensure_local(
            kb_id, doc_id, document.filename, blob_key=document.blob_key
        )
        if not path.is_file():
            raise FileNotFoundError("knowledge document original file not found")
        return path, document.filename, document.content_type

    def document_has_original(self, document: KnowledgeDocumentRow) -> bool:
        """True when the uploaded original still exists."""
        if document.is_dir:
            return False
        return self._blobs().exists(
            document.kb_id, document.id, document.filename, blob_key=document.blob_key
        )

    def read_text_document(
        self, kb_id: str, doc_id: str, *, actor_user_id: int, is_admin: bool = False
    ) -> dict[str, str]:
        """Return raw text (UTF-8 or GB18030) for an editable md/txt knowledge document."""
        self.get_readable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        document = self._repo.get_document(doc_id)
        if document is None or document.kb_id != kb_id:
            raise LookupError("knowledge document not found")
        if document.is_dir:
            raise LookupError("knowledge document not found")
        if document.content_type not in _TEXT_CONTENT_TYPES:
            raise ValueError("unsupported knowledge document content type: not editable text")
        raw = self._blobs().read_bytes(kb_id, doc_id, document.filename, blob_key=document.blob_key)
        # Match the parser: GB18030 (GBK) uploads parse, so they must open too.
        for encoding in ("utf-8-sig", "gb18030"):
            try:
                text = raw.decode(encoding)
                break
            except UnicodeDecodeError:
                continue
        else:
            raise ValueError("knowledge document is not valid UTF-8 text")
        return {
            "id": document.id,
            "filename": document.filename,
            "content_type": document.content_type,
            "text": text,
        }

    def create_text_document(
        self,
        kb_id: str,
        *,
        actor_user_id: int,
        name: str,
        format: str,
        content: str = "",
        is_admin: bool = False,
        path: str | None = None,
    ) -> KnowledgeDocumentRow:
        """Create a markdown or plain-text document with optional draft content."""
        fmt = (format or "").strip().lower().lstrip(".")
        if fmt not in _TEXT_FORMAT_TO_EXT:
            raise ValueError(f"unsupported knowledge document content type: {format}")
        cleaned_name = (name or "").strip()
        if not cleaned_name:
            raise ValueError("invalid knowledge document filename")
        ext = _TEXT_FORMAT_TO_EXT[fmt]
        stem = Path(cleaned_name).name
        if Path(stem).suffix.lower() not in {".md", ".txt"}:
            stem = f"{stem}{ext}"
        elif Path(stem).suffix.lower() != ext:
            stem = f"{Path(stem).stem}{ext}"
        relative = f"{normalize_kb_path(path)}/{stem}" if path else stem
        relative = normalize_kb_path(relative)
        encoded = content.encode("utf-8")
        return self.upload_document(
            kb_id,
            actor_user_id=actor_user_id,
            filename=stem,
            content_type=_TEXT_FORMAT_TO_CONTENT_TYPE[fmt],
            content=encoded,
            is_admin=is_admin,
            path=relative,
        )

    def update_text_document(
        self,
        kb_id: str,
        doc_id: str,
        *,
        actor_user_id: int,
        content: str,
        is_admin: bool = False,
    ) -> KnowledgeDocumentRow:
        """Overwrite md/txt content and mark the document pending for reindex."""
        assert_knowledge_usable(
            self._services.settings_repo.get, getattr(self._services, "provider_repo", None)
        )
        self.get_writable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        document = self._repo.get_document(doc_id)
        if document is None or document.kb_id != kb_id:
            raise LookupError("knowledge document not found")
        if document.is_dir:
            raise LookupError("knowledge document not found")
        if document.content_type not in _TEXT_CONTENT_TYPES:
            raise ValueError("unsupported knowledge document content type: not editable text")
        if document.source_url:
            raise PermissionError("web snapshots are read-only")
        encoded = content.encode("utf-8")
        limit = self._max_document_bytes()
        if len(encoded) > limit:
            raise ValueError(f"knowledge document size exceeds maximum of {limit} bytes")
        blobs = self._blobs()
        blobs.write(kb_id, document.id, document.filename, encoded)
        self._repo.update_document(
            doc_id,
            blob_key=original_key(kb_id, doc_id),
            byte_size=len(encoded),
            status="pending",
            error_message="",
            chunk_count=0,
        )
        blobs.discard_legacy(kb_id, doc_id, document.filename, document.blob_key)
        refreshed = self._repo.get_document(doc_id)
        if refreshed is None:
            raise LookupError("knowledge document not found")
        return cast(KnowledgeDocumentRow, refreshed)

    def get_readable_base(
        self, kb_id: str, *, actor_user_id: int, is_admin: bool = False
    ) -> KnowledgeBaseRow:
        base = self._require_base(kb_id)
        if is_admin or base.owner_user_id == actor_user_id:
            return base
        if base.shared:
            repos = getattr(self._services, "repos", None)
            if repos is None or GroupAccess(repos).allows(
                user_id=actor_user_id,
                is_admin=False,
                resource_type=RESOURCE_KNOWLEDGE_BASE,
                resource_key=base.id,
                is_owner=False,
            ):
                return base
        raise PermissionError("knowledge base read access is required")

    def get_writable_base(
        self, kb_id: str, *, actor_user_id: int, is_admin: bool = False
    ) -> KnowledgeBaseRow:
        base = self._require_base(kb_id)
        if is_admin or base.owner_user_id == actor_user_id:
            return base
        raise PermissionError("knowledge base write access is required")

    def require_owner(
        self, kb_id: str, *, actor_user_id: int, is_admin: bool = False
    ) -> KnowledgeBaseRow:
        base = self._require_base(kb_id)
        if is_admin or base.owner_user_id == actor_user_id:
            return base
        raise PermissionError("knowledge base owner access is required")

    def upload_document(
        self,
        kb_id: str,
        *,
        actor_user_id: int,
        filename: str,
        content_type: str,
        content: bytes,
        is_admin: bool = False,
        path: str | None = None,
        source_url: str = "",
    ) -> KnowledgeDocumentRow:
        assert_knowledge_usable(
            self._services.settings_repo.get, getattr(self._services, "provider_repo", None)
        )
        base = self.get_writable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        limit = self._max_document_bytes()
        if len(content) > limit:
            raise ValueError(f"knowledge document size exceeds maximum of {limit} bytes")
        rel = normalize_kb_path(path or filename)
        name = path_basename(rel)
        if not name:
            raise ValueError("invalid knowledge document filename")
        if (
            Path(name).suffix.lower() in OCR_IMAGE_SUFFIXES
            and not load_ocr_config(self._services.settings_repo.get).enabled
        ):
            raise ValueError("knowledge OCR must be enabled for image documents")
        resolved_type = _resolve_content_type(name, content_type)
        if resolved_type not in _ALLOWED_CONTENT_TYPES:
            raise ValueError(f"unsupported knowledge document content type: {content_type}")
        # The per-base limit lives on the KB row (schema v10). 0 = unlimited.
        document = self._repo.create_document(
            kb_id=kb_id,
            filename=name,
            path=rel,
            content_type=resolved_type,
            byte_size=len(content),
            max_documents=base.max_documents,
            source_url=source_url,
        )
        try:
            self._blobs().write(kb_id, document.id, name, content)
        except Exception:
            self._repo.delete_document(document.id)
            raise
        return cast(KnowledgeDocumentRow, document)

    def create_web_document(
        self,
        kb_id: str,
        *,
        actor_user_id: int,
        page: WebPage,
        folder: str | None = None,
        is_admin: bool = False,
    ) -> KnowledgeDocumentRow:
        """Store a fetched web page; a taken name gets a numbered suffix."""
        parent = normalize_kb_path(folder or "")
        relative = self._free_path(kb_id, f"{parent}/{page.filename}" if parent else page.filename)
        return self.upload_document(
            kb_id,
            actor_user_id=actor_user_id,
            filename=path_basename(relative),
            content_type=page.content_type,
            content=page.content,
            is_admin=is_admin,
            path=relative,
            source_url=page.url,
        )

    def web_document(
        self, kb_id: str, doc_id: str, *, actor_user_id: int, is_admin: bool = False
    ) -> KnowledgeDocumentRow:
        """A writable document that was fetched from a web page."""
        self.get_writable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        document = self._repo.get_document(doc_id)
        if document is None or document.kb_id != kb_id or document.is_dir:
            raise LookupError("knowledge document not found")
        if not document.source_url:
            raise ValueError("invalid knowledge web url: document has no web source")
        return cast(KnowledgeDocumentRow, document)

    async def refresh_web_document(
        self,
        previous: KnowledgeDocumentRow,
        *,
        actor_user_id: int,
        page: WebPage,
        is_admin: bool = False,
    ) -> tuple[KnowledgeDocumentRow, bool]:
        """Serialize with normal indexing. The old snapshot stays searchable during embedding."""
        row, changed = await jobs.run_index_job(
            previous.kb_id,
            previous.id,
            lambda: self._replace_web_document(previous, actor_user_id, page, is_admin),
        )
        if changed:
            await jobs.refresh_document_graph(self._services, row.kb_id, row.id, row.generation)
        return row, changed

    def _replace_web_document(
        self,
        previous: KnowledgeDocumentRow,
        actor_user_id: int,
        page: WebPage,
        is_admin: bool,
    ) -> tuple[KnowledgeDocumentRow, bool]:
        assert_knowledge_usable(
            self._services.settings_repo.get, getattr(self._services, "provider_repo", None)
        )
        kb_id, doc_id = previous.kb_id, previous.id
        document = self.web_document(kb_id, doc_id, actor_user_id=actor_user_id, is_admin=is_admin)
        if (
            document != previous
            or document.source_url != page.url
            or document.status not in {"ready", "failed"}
        ):
            raise WebSourceConflict
        limit = self._max_document_bytes()
        if len(page.content) > limit:
            raise ValueError(f"knowledge document size exceeds maximum of {limit} bytes")
        text = page.content.decode()
        base = self._repo.get_base(kb_id)
        kb_config = getattr(base, "config_json", None) if base is not None else None
        digest = jobs.web_index_hash(self._services, text, kb_config)
        index = open_knowledge_index(self._services, kb_id)
        blobs = self._blobs()
        try:
            old = blobs.read_bytes(kb_id, doc_id, document.filename, blob_key=document.blob_key)
        except FileNotFoundError:
            old = None
        if (
            document.status == "ready"
            and document.content_hash == digest
            and old == page.content
            and document.chunk_count > 0
            and len(index.list_doc_chunks(doc_id)) == document.chunk_count
        ):
            return document, False
        chunks, embeddings, metadata = jobs.PreparedIndex.from_text(self._services, text, kb_config)
        if jobs.web_index_hash(self._services, text, kb_config) != digest:
            raise WebSourceConflict
        with self._repo.publish_web_document(
            document,
            content_hash=digest,
            byte_size=len(page.content),
            chunk_count=len(chunks),
            embedding_dim=len(embeddings[0]),
        ) as claimed:
            if not claimed:
                raise WebSourceConflict
            blobs.write(kb_id, doc_id, document.filename, page.content)
            try:
                index.replace_doc_chunks(doc_id, chunks, embeddings, metadata=metadata)
            except Exception:
                if old is None:
                    blobs.delete(kb_id, doc_id, document.filename)
                else:
                    blobs.write(kb_id, doc_id, document.filename, old)
                raise
        blobs.discard_legacy(kb_id, doc_id, document.filename, document.blob_key)
        refreshed = self._repo.get_document(doc_id)
        if refreshed is None:
            raise LookupError("knowledge document not found")
        return refreshed, True

    def _free_path(self, kb_id: str, relative: str) -> str:
        rel = normalize_kb_path(relative)
        if self._repo.get_document_by_path(kb_id, rel) is None:
            return rel
        parent, name = path_parent(rel), path_basename(rel)
        stem, suffix = Path(name).stem, Path(name).suffix
        for index in range(2, 100):
            candidate = f"{stem} ({index}){suffix}"
            candidate = normalize_kb_path(f"{parent}/{candidate}" if parent else candidate)
            if self._repo.get_document_by_path(kb_id, candidate) is None:
                return candidate
        raise ValueError("a knowledge document with this name already exists")

    def delete_document(
        self, kb_id: str, doc_id: str, *, actor_user_id: int, is_admin: bool = False
    ) -> None:
        self.get_writable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        document = self._repo.get_document(doc_id)
        if document is None or document.kb_id != kb_id:
            raise LookupError("knowledge document not found")
        removed = [row for row in self._repo.delete_document(doc_id) if not row.is_dir]
        self._blobs().delete_many(kb_id, [(row.id, row.filename, row.blob_key) for row in removed])
        # A first index may still be parsing. Do not create an empty sidecar to delete from it.
        indexed = (
            postgres_database(self._services) is not None
            or (knowledge_base_dir(kb_id) / "index.sqlite").is_file()
        )
        for row in removed:
            if indexed:
                open_knowledge_index(self._services, kb_id).delete_doc(row.id)
            open_knowledge_graph(self._services, kb_id).delete_document(row.id)

    def reindex_document(
        self, kb_id: str, doc_id: str, *, actor_user_id: int, is_admin: bool = False
    ) -> KnowledgeDocumentRow:
        assert_knowledge_usable(
            self._services.settings_repo.get, getattr(self._services, "provider_repo", None)
        )
        self.get_writable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        document = self._repo.get_document(doc_id)
        if document is None or document.kb_id != kb_id:
            raise LookupError("knowledge document not found")
        if document.is_dir:
            raise ValueError("folders cannot be reindexed")
        self._repo.update_document(doc_id, status="pending", error_message="", chunk_count=0)
        refreshed = self._repo.get_document(doc_id)
        if refreshed is None:
            raise LookupError("knowledge document not found")
        return cast(KnowledgeDocumentRow, refreshed)

    def rename_document(
        self,
        kb_id: str,
        doc_id: str,
        *,
        new_name: str,
        actor_user_id: int,
        is_admin: bool = False,
    ) -> KnowledgeDocumentRow:
        """Rename a document (file or folder), rewriting descendant paths for folders."""
        self.get_writable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        document = self._repo.get_document(doc_id)
        if document is None or document.kb_id != kb_id:
            raise LookupError("knowledge document not found")
        cleaned = (new_name or "").strip()
        if not cleaned or cleaned in {".", ".."} or "/" in cleaned or "\\" in cleaned:
            raise ValueError("invalid knowledge document name")
        new_path = normalize_kb_path(f"{path_parent(document.path)}/{cleaned}")
        if new_path == document.path:
            return cast(KnowledgeDocumentRow, document)
        if self._repo.get_document_by_path(kb_id, new_path) is not None:
            raise ValueError("a knowledge document with this name already exists")
        # Pin a pre-v36 path in the same UPDATE as the display name. No byte copy,
        # including for a legacy original available only on a different replica.
        pinned = None
        if (
            not document.is_dir
            and not document.blob_key
            and Path(document.filename).suffix.lower() != Path(cleaned).suffix.lower()
        ):
            pinned = legacy_key(kb_id, doc_id, document.filename)
        result = self._repo.rename_document(kb_id, doc_id, cleaned, blob_key=pinned)
        if result is None:
            raise LookupError("knowledge document not found")
        return cast(KnowledgeDocumentRow, result)

    def _move_across_bases(
        self,
        document: KnowledgeDocumentRow,
        *,
        source: KnowledgeBaseRow,
        dest: KnowledgeBaseRow,
        target: str,
    ) -> KnowledgeDocumentRow:
        """Move a file or folder into ``target`` of another base.

        Originals and chunks are copied to the target before the rows switch
        base, and removed from the source after, so a failure leaves the source
        intact. Chunks are reused when both bases embed with the same model;
        otherwise (or when a file has none yet) the file goes back to pending
        and the caller schedules indexing in the target.
        """
        new_path = normalize_kb_path(f"{target}/{path_basename(document.path)}")
        if self._repo.get_document_by_path(dest.id, new_path) is not None:
            raise OctopError(
                ErrorCode.KNOWLEDGE_MOVE_NAME_TAKEN,
                "the target folder already has an item with this name",
            )
        files = [row for row in self._repo.list_subtree(document) if not row.is_dir]
        if any(row.status == "processing" for row in files):
            raise OctopError(
                ErrorCode.KNOWLEDGE_MOVE_BUSY,
                "documents still being indexed cannot move to another knowledge base",
            )
        if dest.max_documents > 0 and dest.doc_count + len(files) > dest.max_documents:
            raise OctopError(
                ErrorCode.KNOWLEDGE_DOC_LIMIT,
                f"knowledge bases support at most {dest.max_documents} documents",
            )
        blobs = self._blobs()
        source_index = open_knowledge_index(self._services, source.id)
        dest_index = open_knowledge_index(self._services, dest.id)
        same_model = (
            bool(source.embedding_model)
            and source.embedding_model == dest.embedding_model
            and source.embedding_dim > 0
            and source.embedding_dim == dest.embedding_dim
        )
        reindex: list[str] = []
        copied: list[KnowledgeDocumentRow] = []
        # Skip chunks-only rows, but abort if an original disappears during the copy.
        originals = blobs.exists_many(files)
        try:
            for row in files:
                copied.append(row)
                if originals[row.id]:
                    content = blobs.read_bytes(
                        source.id, row.id, row.filename, blob_key=row.blob_key
                    )
                    blobs.write(dest.id, row.id, row.filename, content)
                chunks = (
                    source_index.read_doc_chunks(row.id)
                    if same_model and row.status == "ready"
                    else []
                )
                if chunks:
                    dest_index.replace_doc_chunks(
                        row.id,
                        [text for text, _, _ in chunks],
                        [embedding for _, embedding, _ in chunks],
                        metadata=[meta for _, _, meta in chunks],
                    )
                elif row.status != "failed":
                    reindex.append(row.id)
            result = self._repo.move_to_base(
                document,
                target_kb_id=dest.id,
                target_folder=target,
                max_documents=dest.max_documents,
                reindex_ids=reindex,
            )
            if result is None:
                raise LookupError("knowledge document not found")
        except ValueError as exc:
            self._discard_copies(dest.id, copied)
            if "at most" in str(exc):
                raise OctopError(ErrorCode.KNOWLEDGE_DOC_LIMIT, str(exc)) from exc
            raise
        except Exception:
            self._discard_copies(dest.id, copied)
            raise
        self._discard_copies(source.id, files, remove_graph=True)
        dimension = source.embedding_dim if same_model else 0
        if dimension and not dest.embedding_dim:
            self._repo.update_base(dest.id, embedding_dim=dimension)
        return cast(KnowledgeDocumentRow, result)

    def _discard_copies(
        self, kb_id: str, rows: list[KnowledgeDocumentRow], *, remove_graph: bool = False
    ) -> None:
        """Best-effort removal of originals and chunks a base no longer owns."""
        index = open_knowledge_index(self._services, kb_id)
        try:
            self._blobs().delete_many(kb_id, [(row.id, row.filename, row.blob_key) for row in rows])
        except Exception:
            logger.warning("could not clean up knowledge blobs in %s", kb_id, exc_info=True)
        for row in rows:
            try:
                index.delete_doc(row.id)
            except Exception:
                logger.warning(
                    "could not clean up knowledge document %s in %s", row.id, kb_id, exc_info=True
                )

            if remove_graph:
                try:
                    open_knowledge_graph(self._services, kb_id).delete_document(row.id)
                except Exception:
                    logger.warning(
                        "could not clean up knowledge graph for %s in %s",
                        row.id,
                        kb_id,
                        exc_info=True,
                    )

    def pending_file_ids(self, document: KnowledgeDocumentRow) -> list[str]:
        """Files of a document or folder still waiting to be indexed."""
        return [
            row.id
            for row in self._repo.list_subtree(document)
            if not row.is_dir and row.status == "pending"
        ]

    def move_document(
        self,
        kb_id: str,
        doc_id: str,
        *,
        target_folder: str,
        actor_user_id: int,
        is_admin: bool = False,
        target_kb_id: str | None = None,
    ) -> KnowledgeDocumentRow:
        """Move a document (file or folder) into a folder of this or another base.

        ``target_folder`` is a folder path; ``""`` is the root. Moving a folder
        takes its whole subtree. Within one base the index is untouched: chunks
        belong to the document id, not to its path. ``target_kb_id`` names
        another base the actor can write to; see ``_move_across_bases``.
        """
        source = self.get_writable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        document = self._repo.get_document(doc_id)
        if document is None or document.kb_id != kb_id:
            raise LookupError("knowledge document not found")
        dest_kb_id = (target_kb_id or "").strip() or kb_id
        dest = (
            source
            if dest_kb_id == kb_id
            else self.get_writable_base(dest_kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        )
        try:
            target = normalize_kb_path(target_folder)
        except ValueError as exc:
            raise LookupError("knowledge folder not found") from exc
        if target:
            folder = self._repo.get_document_by_path(dest.id, target)
            if folder is None or not folder.is_dir:
                raise LookupError("knowledge folder not found")
        if dest.id != kb_id:
            return self._move_across_bases(document, source=source, dest=dest, target=target)
        if document.is_dir and (target == document.path or target.startswith(f"{document.path}/")):
            raise OctopError(
                ErrorCode.KNOWLEDGE_MOVE_INVALID,
                "a folder cannot be moved into itself or one of its subfolders",
            )
        if target == path_parent(document.path):
            return cast(KnowledgeDocumentRow, document)
        new_path = normalize_kb_path(f"{target}/{path_basename(document.path)}")
        if self._repo.get_document_by_path(kb_id, new_path) is not None:
            raise OctopError(
                ErrorCode.KNOWLEDGE_MOVE_NAME_TAKEN,
                "the target folder already has an item with this name",
            )
        result = self._repo.move_document(kb_id, doc_id, target)
        if result is None:
            raise LookupError("knowledge document not found")
        return cast(KnowledgeDocumentRow, result)

    def get_graph(
        self,
        kb_id: str,
        *,
        actor_user_id: int,
        is_admin: bool = False,
        limit: int = 80,
        search: str = "",
    ) -> dict[str, Any]:
        """Return graph statistics plus the most-mentioned entities and their relations."""
        base = self.get_readable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        store = open_knowledge_graph(self._services, kb_id)
        with store.read_session():
            states = store.document_states()
            cached = store.cached_counts() if states else {}
            counts = store.counts() if states else (0, 0)
            view = (
                graph_view(store, limit=limit, search=search)
                if states
                else {"nodes": [], "edges": []}
            )

        # Release the graph connection before borrowing the control-plane/index pool.
        if not states:
            stats = summarize_graph({}, states, cached, counts)
            if base.doc_count:
                stats["documents_total"], stats["passages_total"] = self._unbuilt_graph_totals(
                    kb_id
                )
            return {"stats": stats, **view}

        # A completed extraction caches exactly one row per semantic passage.
        complete = {doc: n for doc, n in cached.items() if not needs_extraction(states.get(doc))}
        documents = self._graph_documents(kb_id, complete)
        return {"stats": summarize_graph(documents, states, cached, counts), **view}

    def get_graph_entity(
        self, kb_id: str, name: str, *, actor_user_id: int, is_admin: bool = False
    ) -> dict[str, Any]:
        """Return one entity with its relations and source passages."""
        self.get_readable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        return entity_view(self._services, kb_id, name)

    def graph_build_targets(
        self, kb_id: str, *, actor_user_id: int, is_admin: bool = False
    ) -> list[str]:
        """Check that a graph can be built and return the documents to extract."""
        self.get_writable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        capability = get_graph_capability(
            self._services.settings_repo.get, getattr(self._services, "provider_repo", None)
        )
        if not capability["usable"]:
            raise RuntimeError("knowledge graph extraction is not ready")
        return [
            document.id
            for document in self._repo.list_documents(kb_id)
            if document.status == "ready" and not document.is_dir
        ]

    def clear_graph(self, kb_id: str, *, actor_user_id: int, is_admin: bool = False) -> None:
        """Drop the graph; documents indexed later are no longer extracted."""
        self.get_writable_base(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        self._repo.jobs.cancel_for_base(kb_id, job_type="graph")
        open_knowledge_graph(self._services, kb_id).clear()

    def _unbuilt_graph_totals(self, kb_id: str) -> tuple[int, int]:
        """Count indexed files only. base.doc_count also includes drafts and failures."""
        db = getattr(self._services, "db", None)
        if db is None:
            documents = self._graph_documents(kb_id, {})
            return len(documents), sum(documents.values())

        ready = "FROM knowledge_documents WHERE kb_id = ? AND is_dir = 0 AND status = 'ready'"
        with db.connect() as conn:
            row = conn.execute(
                f"SELECT COUNT(*), COALESCE(SUM(chunk_count), 0), MAX(chunk_count) {ready}",
                (kb_id,),
            ).fetchone()
            total, windows = int(row[0]), int(row[1])
            if not row[2] or row[2] == 1:
                return total, windows
            multi = {
                doc[0]: doc[1]
                for doc in conn.execute(
                    f"SELECT document_id, chunk_count {ready} AND chunk_count > 1", (kb_id,)
                )
            }
        # Only ordinal zero of multi-window files can change the raw total.
        grouped = read_graph_passage_counts(self._services, kb_id, list(multi))
        return total, windows + sum(count - multi[doc] for doc, count in grouped.items())

    def _graph_documents(self, kb_id: str, complete: Mapping[str, int]) -> dict[str, int]:
        """Project just indexed document ids and window counts, without loading file metadata."""
        db = getattr(self._services, "db", None)
        if db is None:
            documents = {
                doc.id: doc.chunk_count
                for doc in self._repo.list_documents(kb_id)
                if doc.status == "ready" and not doc.is_dir
            }
        else:
            with db.connect() as conn:
                rows = conn.execute(
                    "SELECT document_id, chunk_count FROM knowledge_documents "
                    "WHERE kb_id = ? AND is_dir = 0 AND status = 'ready'",
                    (kb_id,),
                ).fetchall()
            documents = {row[0]: row[1] for row in rows}

        # Multi-window documents can contain fewer semantic groups. Only their
        # ordinal-zero metadata can tell us the exact total before extraction or
        # for legacy graphs with no cached passages.
        unresolved = []
        for doc, windows in documents.items():
            if doc in complete:
                documents[doc] = complete[doc]
            elif windows > 1:
                unresolved.append(doc)
        if unresolved:
            documents.update(read_graph_passage_counts(self._services, kb_id, unresolved))
        return documents

    def delete_base(self, kb_id: str, *, actor_user_id: int, is_admin: bool = False) -> None:
        self.require_owner(kb_id, actor_user_id=actor_user_id, is_admin=is_admin)
        # Fence publishers before deleting vector and graph rows on either backend.
        self._repo.delete_base(kb_id)
        database = postgres_database(self._services)
        if database is not None:
            from octop.infra.knowledge.pg_index import PgVectorKnowledgeIndex

            PgVectorKnowledgeIndex(kb_id, database).delete_kb()
            open_knowledge_graph(self._services, kb_id).clear()
        repos = getattr(self._services, "repos", None)
        if repos is not None:
            GroupAccess(repos).clear(RESOURCE_KNOWLEDGE_BASE, kb_id)
        self._blobs().delete_base(kb_id)

    def _blobs(self) -> KnowledgeBlobs:
        return KnowledgeBlobs.from_services(self._services)

    def _require_base(self, kb_id: str) -> KnowledgeBaseRow:
        base = self._repo.get_base(kb_id)
        if base is None:
            raise LookupError("knowledge base not found")
        return cast(KnowledgeBaseRow, base)
