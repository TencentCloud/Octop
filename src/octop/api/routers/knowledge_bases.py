"""HTTP API for private, shareable knowledge bases."""

from __future__ import annotations

import asyncio
import logging
from contextlib import suppress
from dataclasses import asdict
from functools import cache
from typing import Annotated, Any, Literal

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator

from octop.api.common.content_disposition import content_disposition
from octop.api.common.upload_limit import read_upload_capped
from octop.api.deps import current_user, get_server, require_any_permission, require_permission
from octop.config import DEFAULT_MAX_UPLOAD_MB, MAX_MAX_UPLOAD_MB, upload_mb_to_bytes
from octop.i18n import tr
from octop.infra.agents.providers.model_flags import (
    is_chat_eligible_model,
    is_vision_model,
)
from octop.infra.agents.providers.onnx_catalog import (
    ONNX_PRESET_MODEL_IDS,
    list_onnx_catalog_models,
)
from octop.infra.agents.providers.onnx_service import (
    DEPS_INSTALL_MANAGER,
    DOWNLOAD_MANAGER,
    OnnxDepsInstallState,
    OnnxServiceConfig,
    assert_catalog_model,
    ensure_local_embedding_deps_async,
    is_model_downloaded,
    probe_local_model,
    save_config,
    status_payload,
)
from octop.infra.agents.providers.store import provider_display_name_from_row
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.knowledge.files import document_path
from octop.infra.knowledge.gate import (
    assert_knowledge_usable,
    get_capability,
    set_feature_enabled,
)
from octop.infra.knowledge.graph import enqueue_base_graph
from octop.infra.knowledge.graph_extract import (
    get_graph_capability,
    graph_models,
    set_graph_settings,
)
from octop.infra.knowledge.jobs import enqueue_index_document, reindex_all_documents
from octop.infra.knowledge.model_options import remote_models
from octop.infra.knowledge.ocr import (
    ensure_ocr_deps_async,
    get_ocr_capability,
    set_ocr_settings,
    validate_ocr_settings,
)
from octop.infra.knowledge.params import (
    parse_kb_config_json,
    resolve_kb_config,
    set_advanced_settings,
    validate_kb_config,
    validate_kb_query_override,
)
from octop.infra.knowledge.provider_missing import KnowledgeProviderMissing
from octop.infra.knowledge.rerank import (
    get_rerank_capability,
    set_rerank_settings,
)
from octop.infra.knowledge.retrieve import retrieve_diagnostics
from octop.infra.knowledge.service import (
    MAX_BASES_PER_OWNER,
    MAX_DOCS_PER_KB,
    MAX_DOCUMENT_BYTES,
    InvalidDocumentCursorError,
    KnowledgeService,
)
from octop.infra.knowledge.web import (
    WebFetchError,
    WebSourceConflict,
    fetch_web_page,
    normalize_web_url,
)
from octop.infra.server import OctopServer
from octop.infra.users.groups import RESOURCE_KNOWLEDGE_BASE, GroupAccess
from octop.infra.users.identity import User
from octop.infra.users.permissions import user_has_permission
from octop.infra.utils.locale import resolve_request_locale

router = APIRouter(prefix="/knowledge-bases")
logger = logging.getLogger(__name__)


def _kb_avatars(server: OctopServer) -> Any:
    assert server.services is not None
    return server.services.avatars("knowledge_base")


_TEXT_DOC_MAX_LENGTH = upload_mb_to_bytes(MAX_MAX_UPLOAD_MB)


class KnowledgeAdvancedSettings(BaseModel):
    chunk_size: int = Field(
        strict=True, description="Maximum characters per indexed chunk (100–8000)."
    )
    chunk_overlap: int = Field(
        strict=True, description="Characters shared by neighboring chunks, below the chunk size."
    )
    retrieval_k: int = Field(strict=True, description="Default maximum retrieved passages (1–20).")
    context_char_budget: int = Field(
        strict=True, description="Character budget for retrieved passage content (500–50000)."
    )


class FeatureBody(BaseModel):
    enabled: bool = Field(description="Whether to enable the instance-wide knowledge-base feature.")
    model: str | None = Field(
        default=None,
        description="Downloaded ONNX embedding model ID; required when enabling.",
    )
    backend: str | None = Field(default=None, pattern="^(onnx|remote)$")
    provider_id: str | None = None
    ocr_enabled: bool | None = Field(
        default=None,
        description="Whether OCR is enabled for images and scanned PDFs.",
    )
    ocr_backend: str | None = Field(default=None, pattern="^(onnx|remote)$")
    ocr_model: str | None = None
    ocr_provider_id: str | None = None
    rerank_enabled: bool | None = Field(
        default=None,
        description="Whether retrieved chunks are reordered by a rerank model.",
    )
    rerank_provider_id: str | None = None
    rerank_model: str | None = None
    graph_enabled: bool | None = Field(
        default=None,
        description=(
            "Whether knowledge graphs can be built and used in retrieval. "
            "Enabling requires `graph_provider_id` and `graph_model`."
        ),
    )
    graph_provider_id: str | None = Field(
        default=None, description="Provider whose chat model extracts entities and relations."
    )
    graph_model: str | None = Field(default=None, description="Chat model ID used for extraction.")


class GraphStats(BaseModel):
    built: bool = Field(description="Whether a graph was built for this knowledge base.")
    entities: int
    relations: int
    documents_total: int = Field(description="Indexed documents in the knowledge base.")
    documents_ready: int = Field(description="Documents whose passages are in the graph.")
    documents_partial: int = Field(
        description="Ready documents where some passages could not be extracted."
    )
    documents_pending: int = Field(description="Documents queued or being extracted.")
    documents_failed: int
    passages_total: int = Field(default=0, description="Passages of the indexed documents.")
    passages_extracted: int = Field(
        default=0,
        description=(
            "Passages whose extraction is stored. Building again only sends the others "
            "to the model."
        ),
    )
    passages_failed: int = Field(
        default=0,
        description=(
            "Passages that the last finished attempt on their document could not extract. "
            "Building again retries them."
        ),
    )


class GraphNode(BaseModel):
    id: str = Field(description="Normalized entity name; pass it as `name` to the entity route.")
    name: str
    type: str
    mentions: int = Field(description="Number of passages that mention the entity.")
    degree: int = Field(description="Number of returned edges touching the entity.")


class GraphEdge(BaseModel):
    source: str
    target: str
    labels: list[str] = Field(description="Up to three relation names between the two entities.")
    weight: float


class GraphResponse(BaseModel):
    stats: GraphStats
    nodes: list[GraphNode]
    edges: list[GraphEdge]


class GraphEntityRef(BaseModel):
    id: str
    name: str


class GraphEntity(BaseModel):
    id: str
    name: str
    type: str
    description: str
    mentions: int


class GraphEntityRelation(BaseModel):
    source: GraphEntityRef
    target: GraphEntityRef
    label: str
    description: str
    weight: float


class GraphPassage(BaseModel):
    doc_id: str
    filename: str
    path: str
    ordinal: int
    text: str


class GraphEntityResponse(BaseModel):
    entity: GraphEntity
    relations: list[GraphEntityRelation]
    passages: list[GraphPassage]


class GraphBuildResponse(BaseModel):
    enqueued: int = Field(description="Documents queued for extraction.")


class WebPageRequest(BaseModel):
    url: str = Field(
        min_length=1,
        max_length=2048,
        description="Public https page to fetch. A missing scheme means https.",
    )


class AddWebPageBody(WebPageRequest):
    preview_hash: str | None = Field(
        default=None,
        pattern="^[0-9a-f]{64}$",
        description="Require the same content as the preview.",
    )
    path: str | None = Field(
        default=None,
        max_length=1024,
        description="Folder to store the page in; the root when omitted.",
    )


class OnnxDownloadBody(BaseModel):
    model: str = Field(min_length=1, description="Catalog ONNX embedding model id to download.")


class CreateBaseBody(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    default_open: bool = False
    shared: bool = False
    visibility: Literal["all", "groups", "owner"] | None = None
    group_ids: list[str] | None = None
    icon_name: str = Field(default="", max_length=64)
    icon_url: str = Field(default="", max_length=2048)
    max_documents: int | None = Field(
        default=None,
        ge=0,
        le=10_000,
        description="Per-base document limit. 0 = unlimited, default 100.",
    )
    config: dict[str, Any] | None = Field(
        default=None,
        description="Optional per-knowledge-base indexing and retrieval overrides.",
    )

    @field_validator("config")
    @classmethod
    def _check_config(cls, value: dict[str, Any] | None) -> dict[str, Any] | None:
        return validate_kb_config(value) if value is not None else None


class CreateFolderBody(BaseModel):
    path: str = Field(min_length=1, max_length=500, description="Relative folder path.")


class CreateTextDocumentBody(BaseModel):
    name: str = Field(
        min_length=1, max_length=200, description="File name without or with extension."
    )
    format: str = Field(pattern="^(md|txt)$", description="Text format: md or txt.")
    content: str = Field(default="", max_length=_TEXT_DOC_MAX_LENGTH)
    path: str | None = Field(
        default=None,
        max_length=500,
        description="Optional parent folder path (without filename).",
    )


class UpdateTextDocumentBody(BaseModel):
    content: str = Field(max_length=_TEXT_DOC_MAX_LENGTH)


class UpdateBaseBody(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    default_open: bool | None = None
    shared: bool | None = None
    visibility: Literal["all", "groups", "owner"] | None = None
    group_ids: list[str] | None = None
    icon_name: str | None = Field(default=None, max_length=64)
    icon_url: str | None = Field(default=None, max_length=2048)
    max_documents: int | None = Field(
        default=None,
        ge=0,
        le=10_000,
        description="Per-base document limit. 0 = unlimited.",
    )
    config: dict[str, Any] | None = Field(
        default=None,
        description="Optional per-knowledge-base indexing and retrieval overrides.",
    )

    @field_validator("config")
    @classmethod
    def _check_config(cls, value: dict[str, Any] | None) -> dict[str, Any] | None:
        return validate_kb_config(value) if value is not None else None


class HitTestBody(BaseModel):
    query: str = Field(min_length=1, max_length=4000)
    include_filtered: bool = True
    config_override: dict[str, Any] | None = None

    @field_validator("query")
    @classmethod
    def _query_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("query must not be empty")
        return value

    @field_validator("config_override")
    @classmethod
    def _check_config_override(cls, value: dict[str, Any] | None) -> dict[str, Any] | None:
        if value is None:
            return None
        return validate_kb_query_override(value)


class RenameDocumentBody(BaseModel):
    new_name: str = Field(min_length=1, max_length=255, description="New document or folder name.")


class MoveDocumentBody(BaseModel):
    target_folder: str = Field(
        default="",
        max_length=1024,
        description="Path of the destination folder; empty for the root.",
    )
    target_kb_id: str | None = Field(
        default=None,
        max_length=64,
        description=(
            "Knowledge base to move into; omit for the same base. The caller must be able "
            "to write to both."
        ),
    )


class KnowledgeDocumentResponse(BaseModel):
    id: str = Field(description="Public document or folder ULID.")
    document_id: str = Field(description="Alias of `id` kept for backward compatibility.")
    pk: int = Field(description="Internal integer primary key.")
    kb_id: str = Field(description="Owning knowledge-base ID.")
    path: str = Field(description="Normalized relative path within the knowledge base.")
    filename: str = Field(description="Basename of the document or folder.")
    is_dir: bool = Field(description="True for a folder row; false for a file row.")
    content_type: str = Field(description="MIME type (or `application/x-directory` for folders).")
    byte_size: int = Field(description="Stored byte length of the original file.")
    content_hash: str = Field(description="Content hash recorded after indexing.")
    status: str = Field(description="Indexing status: pending, processing, ready, or failed.")
    error_message: str = Field(description="Last indexing error message, if any.")
    chunk_count: int = Field(description="Indexed chunk count.")
    created_at: int = Field(description="Creation timestamp (unix seconds).")
    updated_at: int = Field(description="Last update timestamp (unix seconds).")
    source_url: str = Field(default="", description="Origin URL for web-snapshot documents.")
    has_original: bool = Field(description="Whether the uploaded original file currently exists.")
    chunk_excerpt: str = Field(
        default="",
        description="Compacted first-chunk plain-text excerpt (up to 280 chars), or empty string.",
    )


class DocumentBatchBody(BaseModel):
    ids: list[str] = Field(
        ...,
        min_length=1,
        max_length=100,
        description=(
            "1 to 100 document IDs validated before deduplication; duplicates are removed "
            "preserving input order."
        ),
    )
    view: Literal["metadata", "status", "excerpt"] = Field(
        ...,
        description=(
            "Fixed read-only projection: `metadata` (full document rows with accurate "
            "`has_original` and empty `chunk_excerpt`), `status` (indexing state only), or "
            "`excerpt` (compacted first-chunk excerpts for readable, ready files)."
        ),
    )

    @field_validator("ids")
    @classmethod
    def _validate_ids(cls, value: list[str]) -> list[str]:
        cleaned: list[str] = []
        for raw in value:
            doc_id = raw.strip()
            if not doc_id:
                raise ValueError("document id must not be empty")
            cleaned.append(doc_id)
        return cleaned


class DocumentBatchStatusItem(BaseModel):
    id: str = Field(description="Public document ID.")
    status: str = Field(description="Current indexing status.")
    chunk_count: int = Field(description="Indexed chunk count.")
    error_message: str = Field(description="Last indexing error message, if any.")
    updated_at: int = Field(description="Last update timestamp (unix seconds).")


class DocumentBatchExcerptItem(BaseModel):
    id: str = Field(description="Public document ID.")
    updated_at: int = Field(description="Last update timestamp (unix seconds).")
    chunk_excerpt: str = Field(
        description="Compacted first-chunk plain-text excerpt (up to 280 chars), or empty string."
    )


class DocumentNavigationItem(BaseModel):
    id: str = Field(description="Public document ID.")
    path: str = Field(description="Normalized relative path within the knowledge base.")
    filename: str = Field(description="Document filename.")
    content_type: str = Field(description="Document MIME type.")
    source_url: str = Field(default="", description="Origin URL for web-snapshot documents.")


def _knowledge_service(server: OctopServer) -> KnowledgeService:
    if server.services is None:
        raise OctopError(ErrorCode.INTERNAL_ERROR, "knowledge services are not initialized")
    return KnowledgeService(server.services)


_knowledge_editor = require_any_permission("knowledge_bases", "knowledge_bases_private")


def _check_visibility_grant(user: User, body: CreateBaseBody | UpdateBaseBody) -> None:
    # Reject both legacy and group-based sharing, including conflicting fields.
    if (
        body.shared or body.visibility in {"all", "groups"} or body.group_ids
    ) and not user_has_permission(user, "knowledge_bases"):
        raise PermissionError("sharing requires knowledge_bases")


def _check_private_write(server: OctopServer, user: User, kb_id: str) -> None:
    # Full managers still go through the operation's normal owner checks.
    if user_has_permission(user, "knowledge_bases"):
        return
    base = _knowledge_service(server).get_writable_base(kb_id, actor_user_id=user.id)
    if base.shared:
        raise PermissionError("private knowledge base required")


def _knowledge_writer(
    kb_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_editor),
) -> User:
    """Keep previously shared bases read-only after a permission downgrade."""
    try:
        _check_private_write(server, user, kb_id)
    except (LookupError, PermissionError) as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc
    return user


def _row_payload(
    row: Any,
    *,
    has_original: bool | None = None,
    server: OctopServer | None = None,
) -> dict[str, Any]:
    payload = asdict(row)
    payload["document_id"] = row.id
    if has_original is None:
        if getattr(row, "is_dir", False):
            has_original = False
        elif server is not None:
            checker = getattr(_knowledge_service(server), "document_has_original", None)
            if callable(checker):
                has_original = checker(row)
            else:
                has_original = document_path(row.kb_id, row.id, row.filename).is_file()
        else:
            has_original = document_path(row.kb_id, row.id, row.filename).is_file()
    payload["has_original"] = bool(has_original)
    return payload


def _group_access(server: OctopServer) -> GroupAccess | None:
    services = server.services
    repos = getattr(services, "repos", None) if services is not None else None
    if repos is None:
        return None
    return GroupAccess(repos)


def _kb_avatar_api_path(kb_id: str) -> str:
    return f"/api/knowledge-bases/{kb_id}/avatar"


def _base_payloads(server: OctopServer, rows: list[Any]) -> list[dict[str, Any]]:
    if not rows:
        return []
    # Keep all lookups request-local so changes on other replicas are visible.
    settings_repo = getattr(server.services, "settings_repo", None)
    settings_get = cache(settings_repo.get) if settings_repo is not None else (lambda _key: None)
    users = getattr(server.services, "user_repo", None)
    owners = users.get_names_many(row.owner_user_id for row in rows) if users is not None else {}
    access = _group_access(server)
    visibility = (
        access.visibility_many(RESOURCE_KNOWLEDGE_BASE, {row.id: bool(row.shared) for row in rows})
        if access is not None
        else {}
    )
    icons = {row.id: (row.icon_url or "").strip() for row in rows}
    local_ids = [
        key for key, url in icons.items() if url.split("?", 1)[0] == _kb_avatar_api_path(key)
    ]
    if local_ids:
        versions = _kb_avatars(server).urls_for(local_ids, _kb_avatar_api_path)
        for key in local_ids:
            icons[key] = versions.get(key, _kb_avatar_api_path(key))

    result = []
    for row in rows:
        payload = asdict(row)
        config = parse_kb_config_json(payload.pop("config_json", None))
        username, display_name = owners.get(row.owner_user_id, (None, None))
        payload.update(
            knowledge_base_id=row.id,
            icon_url=icons[row.id],
            config=config,
            effective_config=resolve_kb_config(settings_get, config).to_dict(),
            owner_username=username,
            owner_display_name=display_name or username,
        )
        payload.update(visibility.get(row.id, {}))
        result.append(payload)
    return result


def _base_payload(server: OctopServer, row: Any) -> dict[str, Any]:
    return _base_payloads(server, [row])[0]


def _is_admin(user: User) -> bool:
    return bool(user.is_admin)


def _max_upload_mb(server: OctopServer) -> int:
    config = getattr(getattr(server, "services", None), "config", None)
    value = getattr(config, "max_upload_mb", None)
    if isinstance(value, int) and value > 0:
        return value
    return DEFAULT_MAX_UPLOAD_MB


def _max_upload_bytes(server: OctopServer) -> int:
    config = getattr(getattr(server, "services", None), "config", None)
    value = getattr(config, "max_upload_bytes", None)
    if isinstance(value, int) and value > 0:
        return value
    return MAX_DOCUMENT_BYTES


def _slot_text(value: str | None) -> str:
    return (value or "").strip()


def _unchanged_missing_provider(
    current: dict[str, Any],
    *,
    enabled: bool,
    provider_id: str | None,
    model: str | None,
    enabled_key: str = "enabled",
    provider_key: str = "provider_id",
    model_key: str = "model",
) -> bool:
    """True when the client resubmits a slot whose provider row is already gone."""
    return (
        current.get("stale_reason") == "provider_not_found"
        and bool(current.get(enabled_key)) == enabled
        and _slot_text(str(current.get(provider_key) or "")) == _slot_text(provider_id)
        and _slot_text(str(current.get(model_key) or "")) == _slot_text(model)
    )


def _missing_provider_error(exc: KnowledgeProviderMissing, locale: str) -> OctopError:
    code = {
        "graph": ErrorCode.KNOWLEDGE_GRAPH_NOT_READY,
        "rerank": ErrorCode.KNOWLEDGE_RERANK_NOT_READY,
    }.get(exc.slot, ErrorCode.KNOWLEDGE_PREREQUISITES_FAILED)
    reason = tr(
        f"providerReference.missing_{exc.slot}",
        locale,
        provider_id=exc.provider_id or "—",
        model=exc.model or "—",
        name="—",
    )
    return OctopError.localized(
        code,
        locale,
        details={
            "slot": exc.slot,
            "provider_id": exc.provider_id,
            "model": exc.model,
            "reason": reason,
        },
    )


def _map_knowledge_error(
    exc: Exception, *, locale: str, server: OctopServer | None = None
) -> OctopError:
    if isinstance(exc, KnowledgeProviderMissing):
        return _missing_provider_error(exc, locale)
    if isinstance(exc, OctopError):
        return exc
    if isinstance(exc, WebSourceConflict):
        return OctopError.localized(ErrorCode.KNOWLEDGE_WEB_CONFLICT, locale)
    if isinstance(exc, WebFetchError):
        return OctopError.localized(
            ErrorCode.KNOWLEDGE_WEB_FETCH_FAILED,
            locale,
            details={"cause": str(exc)},
            cause=str(exc),
        )
    if "invalid knowledge web url" in str(exc).lower():
        return OctopError.localized(ErrorCode.KNOWLEDGE_WEB_URL_INVALID, locale)
    if isinstance(exc, (LookupError, FileNotFoundError)):
        return OctopError.localized(ErrorCode.KNOWLEDGE_NOT_FOUND, locale)
    if isinstance(exc, PermissionError):
        return OctopError.localized(ErrorCode.KNOWLEDGE_FORBIDDEN, locale)
    text = str(exc).lower()
    if "knowledge graph" in text:
        return OctopError.localized(ErrorCode.KNOWLEDGE_GRAPH_NOT_READY, locale)
    if isinstance(exc, RuntimeError):
        if "disabled" in text:
            return OctopError.localized(ErrorCode.KNOWLEDGE_FEATURE_DISABLED, locale)
        # Packages installed into a directory the running interpreter did not have on
        # sys.path at startup (pip's user site) are importable only after a restart.
        # Report that instead of the generic prerequisite error, which told the user
        # nothing they could act on and sent them into a retry loop.
        if "restart the server" in text:
            return OctopError.localized(ErrorCode.KNOWLEDGE_PREREQUISITES_RESTART_REQUIRED, locale)
        if any(
            kw in text
            for kw in (
                "prerequisite",
                "embedding",
                "ocr",
                "install",
                "component",
                "provider",
            )
        ):
            return OctopError.localized(ErrorCode.KNOWLEDGE_PREREQUISITES_FAILED, locale)
    if "at most 100" in text:
        return OctopError.localized(ErrorCode.KNOWLEDGE_DOC_LIMIT, locale)
    if "document size exceeds" in text:
        max_mb = _max_upload_mb(server) if server is not None else DEFAULT_MAX_UPLOAD_MB
        return OctopError.localized(
            ErrorCode.KNOWLEDGE_DOC_TOO_LARGE,
            locale,
            details={"max_mb": max_mb},
            max_mb=max_mb,
        )
    if "at most" in text and "knowledge bases" in text:
        return OctopError.localized(ErrorCode.KNOWLEDGE_BASE_LIMIT, locale)
    if "unsupported knowledge document content type" in text:
        return OctopError.localized(ErrorCode.KNOWLEDGE_UNSUPPORTED_TYPE, locale)
    if "knowledge rerank" in text:
        return OctopError.localized(ErrorCode.KNOWLEDGE_RERANK_NOT_READY, locale)
    if "knowledge ocr" in text:
        return OctopError.localized(ErrorCode.KNOWLEDGE_PREREQUISITES_FAILED, locale)
    if "unique constraint" in text or "duplicate key" in text or "already exists" in text:
        return OctopError.localized(ErrorCode.KNOWLEDGE_NAME_TAKEN, locale)
    if "invalid knowledge document name" in text or "invalid knowledge document filename" in text:
        return OctopError.localized(ErrorCode.KNOWLEDGE_NAME_INVALID, locale)
    if "invalid knowledge document path" in text or "invalid knowledge folder path" in text:
        return OctopError.localized(ErrorCode.KNOWLEDGE_PATH_INVALID, locale)
    if (
        "prerequisite" in text
        or "embedding model" in text
        or "embedding_model" in text
        or "embedding provider" in text
    ):
        return OctopError.localized(
            ErrorCode.KNOWLEDGE_PREREQUISITES_FAILED,
            locale,
            details={"cause": str(exc)},
        )
    logger.exception("unhandled error in knowledge base router: %s", exc)
    return OctopError.localized(
        ErrorCode.INTERNAL_ERROR,
        locale,
        details={"cause": str(exc)},
    )


def _onnx_options_for_knowledge(*, include_all: bool = False) -> list[dict[str, Any]]:
    """Recommended ONNX models, or the full catalog when *include_all* is set."""
    catalog = list_onnx_catalog_models()
    if include_all:
        models = catalog
    else:
        by_id = {str(model["id"]): model for model in catalog}
        models = [by_id[model_id] for model_id in ONNX_PRESET_MODEL_IDS if model_id in by_id]
    return [
        {
            **model,
            "downloaded": is_model_downloaded(str(model["id"])),
            "recommended": bool(model.get("recommended")),
        }
        for model in models
    ]


def _enable_onnx_service(server: OctopServer, model: str) -> None:
    """Turn on the local ONNX service for a downloaded catalog model."""
    assert server.services is not None
    verified = assert_catalog_model(model)
    if not is_model_downloaded(verified):
        raise RuntimeError("ONNX embedding model is not configured or not downloaded")
    save_config(
        server.services.settings_repo.set,
        OnnxServiceConfig(enabled=True, model=verified),
    )


def _require_usable(server: OctopServer, request: Request) -> None:
    assert server.services is not None
    try:
        assert_knowledge_usable(server.services.settings_repo.get, server.services.provider_repo)
    except (RuntimeError, ValueError) as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


def _capability_payload(server: OctopServer, *, include_probes: bool = False) -> dict[str, Any]:
    assert server.services is not None
    # The four capabilities use distinct keys. Batch them when possible and
    # keep the cache request-local for settings adapters with only get().
    settings_repo = server.services.settings_repo
    snapshot = getattr(settings_repo, "get_knowledge_settings", None)
    settings_get = snapshot().get if snapshot is not None else cache(settings_repo.get)
    provider_repo = server.services.provider_repo
    payload = get_capability(settings_get, provider_repo)
    payload["ocr"] = get_ocr_capability(
        settings_get, provider_repo, probe_local_deps=include_probes
    )
    payload["rerank"] = get_rerank_capability(settings_get, provider_repo)
    payload["graph"] = get_graph_capability(settings_get, provider_repo)
    payload["limits"] = {
        "max_bases_per_owner": MAX_BASES_PER_OWNER,
        "max_docs_per_kb": MAX_DOCS_PER_KB,
        "max_document_bytes": _max_upload_bytes(server),
    }
    payload["document_browsing_v2"] = True
    return payload


@router.get("/capability", summary="Get knowledge-base feature capability")
async def capability(
    server: OctopServer = Depends(get_server),
    _user: User = Depends(current_user),
    include_probes: Annotated[
        bool,
        Query(description="Check optional OCR dependencies even when not needed for browsing."),
    ] = False,
) -> dict[str, Any]:
    return await asyncio.to_thread(_capability_payload, server, include_probes=include_probes)


@router.put(
    "/advanced-settings",
    summary="Update knowledge indexing and retrieval settings",
    description=(
        "Applies instance-wide. Chunk size and overlap apply on the next indexing run. "
        "Retrieval defaults apply on the next search."
    ),
)
def put_advanced_settings(
    body: KnowledgeAdvancedSettings,
    request: Request,
    server: OctopServer = Depends(get_server),
    _user: User = Depends(require_permission("knowledge_settings")),
) -> KnowledgeAdvancedSettings:
    assert server.services is not None
    repo = server.services.settings_repo
    updates: dict[str, str] = {}
    try:
        set_advanced_settings(
            repo.get,
            updates.__setitem__,
            chunk_size=body.chunk_size,
            chunk_overlap=body.chunk_overlap,
            retrieval_k=body.retrieval_k,
            context_char_budget=body.context_char_budget,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=tr("knowledge.invalid_advanced_settings", resolve_request_locale(request)),
        ) from exc
    repo.set_many(updates)
    return body


@router.get("/embedding-options", summary="List knowledge embedding backend options")
async def embedding_options(
    all_onnx: bool = Query(
        False,
        description="Include the full local ONNX catalog instead of the three recommended models",
    ),
    server: OctopServer = Depends(get_server),
    _admin: User = Depends(require_permission("knowledge_settings")),
) -> dict[str, Any]:
    assert server.services is not None
    remote = []
    for provider in server.services.provider_repo.list_all():
        models = remote_models(provider, "embedding")
        if models:
            remote.append(
                {
                    "provider_id": str(provider.id),
                    "provider_name": provider.name,
                    "provider_display_name": provider_display_name_from_row(provider),
                    "models": models,
                }
            )
    return {
        "onnx": _onnx_options_for_knowledge(include_all=all_onnx is True),
        "remote": remote,
    }


@router.get("/ocr-options", summary="List knowledge OCR backend options")
async def ocr_options(
    server: OctopServer = Depends(get_server),
    _admin: User = Depends(require_permission("knowledge_settings")),
) -> dict[str, Any]:
    assert server.services is not None
    remote = []
    for provider in server.services.provider_repo.list_all():
        if not provider.enabled or not provider.api_key or not provider.base_url:
            continue
        models = [
            {"id": str(model["id"]), "name": str(model.get("name") or model["id"])}
            for model in provider.get_models()
            if str(model.get("id") or "").strip()
            and is_chat_eligible_model(
                model,
                provider_name=provider.name,
                provider_api_key=provider.api_key,
            )
            and is_vision_model(model)
        ]
        if models:
            remote.append(
                {
                    "provider_id": str(provider.id),
                    "provider_name": provider.name,
                    "provider_display_name": provider_display_name_from_row(provider),
                    "models": models,
                }
            )
    return {
        "local": {"id": "rapidocr", "name": "RapidOCR (ONNX)"},
        "remote": remote,
    }


@router.get("/rerank-options", summary="List providers that offer a rerank model")
async def rerank_options(
    server: OctopServer = Depends(get_server),
    _admin: User = Depends(require_permission("knowledge_settings")),
) -> dict[str, Any]:
    """Enabled providers with at least one rerank model, for the knowledge settings."""
    assert server.services is not None
    providers = []
    for provider in server.services.provider_repo.list_all():
        models = remote_models(provider, "rerank")
        if models:
            providers.append(
                {
                    "provider_id": str(provider.id),
                    "provider_name": provider.name,
                    "provider_display_name": provider_display_name_from_row(provider),
                    "models": models,
                }
            )
    return {"providers": providers}


@router.get("/graph-options", summary="List chat models usable for knowledge-graph extraction")
async def graph_options(
    server: OctopServer = Depends(get_server),
    _admin: User = Depends(require_permission("knowledge_settings")),
) -> dict[str, Any]:
    assert server.services is not None
    remote = []
    for provider in server.services.provider_repo.list_all():
        models = graph_models(provider)
        if models:
            remote.append(
                {
                    "provider_id": str(provider.id),
                    "provider_name": provider.name,
                    "provider_display_name": provider_display_name_from_row(provider),
                    "models": models,
                }
            )
    return {"remote": remote}


@router.put("/feature", summary="Enable or disable knowledge bases")
async def put_feature(
    body: FeatureBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    _admin: User = Depends(require_permission("knowledge_settings")),
) -> dict[str, Any]:
    assert server.services is not None
    previous = get_capability(server.services.settings_repo.get, server.services.provider_repo)
    previous_ocr = get_ocr_capability(
        server.services.settings_repo.get, server.services.provider_repo
    )
    previous_rerank = get_rerank_capability(
        server.services.settings_repo.get, server.services.provider_repo
    )
    previous_graph = get_graph_capability(
        server.services.settings_repo.get, server.services.provider_repo
    )
    selected_backend = (body.backend or "onnx").strip().lower()
    if body.enabled and selected_backend == "onnx":
        try:
            await ensure_local_embedding_deps_async(allow_install=True)
        except RuntimeError as exc:
            raise _map_knowledge_error(
                exc, locale=resolve_request_locale(request), server=server
            ) from exc
    ocr_unchanged_missing = body.ocr_enabled is not None and _unchanged_missing_provider(
        previous_ocr,
        enabled=bool(body.ocr_enabled),
        provider_id=body.ocr_provider_id,
        model=body.ocr_model,
    )
    if body.ocr_backend is not None and _slot_text(body.ocr_backend) != _slot_text(
        str(previous_ocr.get("backend") or "")
    ):
        ocr_unchanged_missing = False
    if body.ocr_enabled and not ocr_unchanged_missing:
        try:
            await ensure_ocr_deps_async(backend=(body.ocr_backend or "onnx").strip().lower())
            validate_ocr_settings(
                enabled=True,
                backend=body.ocr_backend,
                model=body.ocr_model,
                provider_id=body.ocr_provider_id,
                provider_repo=server.services.provider_repo,
            )
        except RuntimeError as exc:
            raise _map_knowledge_error(
                exc, locale=resolve_request_locale(request), server=server
            ) from exc
        except ValueError as exc:
            raise _map_knowledge_error(
                exc, locale=resolve_request_locale(request), server=server
            ) from exc
    staged_writes: list[tuple[str, str]] = []

    def _stage_setting(key: str, value: str) -> None:
        staged_writes.append((key, value))

    try:
        # Stage all setting writes first so validation failure never leaves a partial update.
        if body.rerank_enabled is not None and not _unchanged_missing_provider(
            previous_rerank,
            enabled=bool(body.rerank_enabled),
            provider_id=body.rerank_provider_id,
            model=body.rerank_model,
        ):
            set_rerank_settings(
                _stage_setting,
                enabled=body.rerank_enabled,
                provider_id=body.rerank_provider_id,
                model=body.rerank_model,
                provider_repo=server.services.provider_repo,
            )
        if body.graph_enabled is not None and not _unchanged_missing_provider(
            previous_graph,
            enabled=bool(body.graph_enabled),
            provider_id=body.graph_provider_id,
            model=body.graph_model,
        ):
            set_graph_settings(
                _stage_setting,
                enabled=body.graph_enabled,
                provider_id=body.graph_provider_id,
                model=body.graph_model,
                provider_repo=server.services.provider_repo,
            )
        embedding_unchanged_missing = _unchanged_missing_provider(
            previous,
            enabled=body.enabled,
            provider_id=body.provider_id
            if body.provider_id is not None
            else previous.get("provider_id"),
            model=body.model if body.model is not None else previous.get("selected_model"),
            enabled_key="feature_enabled",
            model_key="selected_model",
        )
        # A backend change is a new selection even when the old provider id is still sent.
        if body.backend is not None and _slot_text(body.backend) != _slot_text(
            str(previous.get("backend") or "")
        ):
            embedding_unchanged_missing = False
        if not embedding_unchanged_missing:
            set_feature_enabled(
                server.services.settings_repo.get,
                _stage_setting,
                enabled=body.enabled,
                backend=body.backend,
                model=body.model,
                provider_id=body.provider_id,
                provider_repo=server.services.provider_repo,
            )
        if body.ocr_enabled is not None and not ocr_unchanged_missing:
            set_ocr_settings(
                _stage_setting,
                enabled=body.ocr_enabled,
                backend=body.ocr_backend,
                model=body.ocr_model,
                provider_id=body.ocr_provider_id,
                provider_repo=server.services.provider_repo,
            )
    except (RuntimeError, ValueError) as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc
    for key, value in staged_writes:
        server.services.settings_repo.set(key, value)
    capability = _capability_payload(server, include_probes=True)
    if body.enabled and selected_backend == "onnx":
        selected_model = str(capability.get("selected_model") or "").strip()
        if selected_model:
            with suppress(RuntimeError, ValueError):
                _enable_onnx_service(server, selected_model)
    ocr_changed = any(
        previous_ocr.get(key) != capability["ocr"].get(key)
        for key in ("enabled", "backend", "model", "provider_id")
    )
    if body.enabled and (
        not previous["feature_enabled"]
        or previous["selected_model"] != capability["selected_model"]
        or previous["backend"] != capability["backend"]
        or previous["provider_id"] != capability["provider_id"]
        or ocr_changed
    ):
        reindex_all_documents(server.services, capability["selected_model"])
    return capability


@router.post(
    "/onnx-deps-install",
    summary="Install local embedding dependencies",
    description="Requires knowledge settings permission. Returns the active install if one is in progress.",
    response_model=OnnxDepsInstallState,
)
async def start_onnx_deps_install(
    _: User = Depends(require_permission("knowledge_settings")),
) -> dict[str, Any]:
    return (await DEPS_INSTALL_MANAGER.start_install()).to_dict()


@router.get(
    "/onnx-deps-install-status",
    summary="Poll local embedding dependency installation progress",
    response_model=OnnxDepsInstallState,
)
async def onnx_deps_install_status(
    _: User = Depends(require_permission("knowledge_settings")),
) -> dict[str, Any]:
    return DEPS_INSTALL_MANAGER.state.to_dict()


@router.post("/onnx-download", summary="Download a local ONNX embedding model")
async def start_onnx_download(
    body: OnnxDownloadBody,
    request: Request,
    _: User = Depends(require_permission("knowledge_settings")),
) -> dict[str, Any]:
    try:
        state = await DOWNLOAD_MANAGER.start_download(body.model.strip())
    except (RuntimeError, ValueError) as exc:
        raise _map_knowledge_error(exc, locale=resolve_request_locale(request)) from exc
    return state.to_dict()


@router.get("/onnx-download-status", summary="Poll ONNX embedding model download progress")
async def onnx_download_status(
    _: User = Depends(require_permission("knowledge_settings")),
) -> dict[str, Any]:
    return DOWNLOAD_MANAGER.state.to_dict()


@router.post("/onnx-activate", summary="Enable local ONNX service for a downloaded model")
async def activate_onnx_service(
    body: OnnxDownloadBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    _: User = Depends(require_permission("knowledge_settings")),
) -> dict[str, Any]:
    try:
        await ensure_local_embedding_deps_async(allow_install=True)
        _enable_onnx_service(server, body.model.strip())
    except (RuntimeError, ValueError) as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc
    assert server.services is not None
    return status_payload(server.services.settings_repo.get, DOWNLOAD_MANAGER.state)


@router.post("/onnx-test", summary="Probe the selected local ONNX embedding model")
async def test_onnx_model(
    body: OnnxDownloadBody,
    _: User = Depends(require_permission("knowledge_settings")),
) -> dict[str, Any]:
    """Verify the model actually embeds, on-device.

    Mirrors ``/onnx-models/test`` for the knowledge-settings role: that one is
    gated on ``onnx_models``, which a knowledge-settings admin need not hold.
    """
    return await probe_local_model(body.model.strip())


@router.get("", summary="List visible knowledge bases")
async def list_bases(
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> list[dict[str, Any]]:
    def _list() -> list[dict[str, Any]]:
        rows = _knowledge_service(server).list_visible_bases(
            actor_user_id=user.id, is_admin=_is_admin(user)
        )
        return _base_payloads(server, rows)

    return await asyncio.to_thread(_list)


@router.post("", status_code=status.HTTP_201_CREATED, summary="Create a knowledge base")
async def create_base(
    body: CreateBaseBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_editor),
) -> dict[str, Any]:
    locale = resolve_request_locale(request)

    def _create() -> dict[str, Any]:
        _check_visibility_grant(user, body)
        _require_usable(server, request)
        access = _group_access(server)
        if body.visibility is not None and access is not None:
            access.validate_visibility(body.visibility, body.group_ids)
        create_kwargs: dict[str, Any] = {
            "owner_user_id": user.id,
            "name": body.name.strip(),
            "description": body.description.strip(),
            "default_open": body.default_open,
            "shared": (
                False
                if body.visibility == "owner"
                else True
                if body.visibility in {"all", "groups"}
                else body.shared
            ),
            "icon_name": body.icon_name.strip(),
            "icon_url": body.icon_url.strip(),
            "max_documents": (
                body.max_documents if body.max_documents is not None else MAX_DOCS_PER_KB
            ),
        }
        if body.config is not None:
            create_kwargs["config"] = body.config
        base = _knowledge_service(server).create_base(**create_kwargs)
        if body.visibility is not None and access is not None:
            access.set_visibility(
                RESOURCE_KNOWLEDGE_BASE,
                base.id,
                body.visibility,
                body.group_ids,
            )
        return _base_payload(server, base)

    try:
        return await asyncio.to_thread(_create)
    except Exception as exc:
        raise _map_knowledge_error(exc, locale=locale, server=server) from exc


@router.get("/default-open", summary="List current user's default-open knowledge-base IDs")
async def default_open_bases(
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> dict[str, list[str]]:
    bases = await asyncio.to_thread(
        _knowledge_service(server).list_visible_bases,
        actor_user_id=user.id,
        is_admin=_is_admin(user),
    )
    return {
        "knowledge_base_ids": [
            base.id
            for base in bases
            if base.default_open and int(base.owner_user_id) == int(user.id)
        ]
    }


@router.get("/{kb_id}", summary="Get a visible knowledge base")
async def get_base(
    kb_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    def _get() -> dict[str, Any]:
        return _base_payload(
            server,
            _knowledge_service(server).get_readable_base(
                kb_id, actor_user_id=user.id, is_admin=_is_admin(user)
            ),
        )

    try:
        return await asyncio.to_thread(_get)
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.post("/{kb_id}/hit-test", summary="Run diagnostic retrieval against one knowledge base")
async def hit_test(
    kb_id: str,
    body: HitTestBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_editor),
) -> dict[str, Any]:
    try:
        base = _knowledge_service(server).get_readable_base(
            kb_id, actor_user_id=user.id, is_admin=_is_admin(user)
        )
        diag = await retrieve_diagnostics(
            server.services,
            user_id=user.id,
            is_admin=_is_admin(user),
            query=body.query.strip(),
            knowledge_base_ids=[kb_id],
            locale=resolve_request_locale(request),
            visible_bases=[base],
            config_override=body.config_override,
            include_filtered=body.include_filtered,
        )
        return {
            "kb_id": kb_id,
            "query": body.query.strip(),
            "effective_config": diag.effective_config,
            "timings_ms": diag.timings_ms.to_dict(),
            "hits": [hit.to_dict() for hit in diag.hits],
            "facts": diag.facts,
            "formatted_context_chars": len(diag.formatted_context),
        }
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.patch("/{kb_id}", summary="Update knowledge-base settings")
async def update_base(
    kb_id: str,
    body: UpdateBaseBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_editor),
) -> dict[str, Any]:
    def _update() -> dict[str, Any]:
        _check_visibility_grant(user, body)
        # A downgraded owner may revoke sharing before editing the base again.
        unshare_only = (
            body.shared is False or body.visibility == "owner"
        ) and body.model_fields_set <= {"shared", "visibility", "group_ids"}
        if not unshare_only:
            _check_private_write(server, user, kb_id)
        access = _group_access(server)
        if body.visibility is not None and access is not None:
            access.validate_visibility(body.visibility, body.group_ids)
        shared = body.shared
        if body.visibility == "owner":
            shared = False
        elif body.visibility in {"all", "groups"}:
            shared = True
        update_kwargs: dict[str, Any] = {
            "actor_user_id": user.id,
            "name": body.name.strip() if body.name is not None else None,
            "description": body.description.strip() if body.description is not None else None,
            "default_open": body.default_open,
            "shared": shared,
            "icon_name": body.icon_name.strip() if body.icon_name is not None else None,
            "icon_url": body.icon_url.strip() if body.icon_url is not None else None,
            "max_documents": body.max_documents,
            "is_admin": _is_admin(user),
        }
        if body.config is not None:
            update_kwargs["config"] = body.config
        updated = _knowledge_service(server).update_base(kb_id, **update_kwargs)
        if body.visibility is not None and access is not None:
            access.set_visibility(
                RESOURCE_KNOWLEDGE_BASE,
                kb_id,
                body.visibility,
                body.group_ids,
            )
        elif (
            shared is False
            and access is not None
            and not user_has_permission(user, "knowledge_bases")
        ):
            access.clear(RESOURCE_KNOWLEDGE_BASE, kb_id)
        return _base_payload(server, updated)

    try:
        return await asyncio.to_thread(_update)
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.delete(
    "/{kb_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a knowledge base"
)
async def delete_base(
    kb_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> None:
    def _delete() -> None:
        _knowledge_service(server).delete_base(
            kb_id, actor_user_id=user.id, is_admin=_is_admin(user)
        )
        from octop.infra.users.profile_avatar import delete_profile_avatar  # noqa: PLC0415

        delete_profile_avatar(_kb_avatars(server), kb_id)

    try:
        return await asyncio.to_thread(_delete)
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.post("/{kb_id}/avatar", status_code=201, summary="Upload a knowledge-base portrait")
async def upload_kb_avatar(
    kb_id: str,
    request: Request,
    file: UploadFile = File(...),  # noqa: B008
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, str]:
    from octop.infra.users.profile_avatar import (  # noqa: PLC0415
        profile_avatar_url,
        write_profile_avatar,
    )

    try:
        _knowledge_service(server).require_owner(
            kb_id, actor_user_id=user.id, is_admin=_is_admin(user)
        )
        write_profile_avatar(
            _kb_avatars(server),
            kb_id,
            await file.read(),
        )
        icon_url = _kb_avatar_api_path(kb_id)
        updated = _knowledge_service(server).update_base(
            kb_id,
            actor_user_id=user.id,
            icon_url=icon_url,
            is_admin=_is_admin(user),
        )
        display = (
            profile_avatar_url(
                _kb_avatars(server),
                kb_id,
                icon_url,
            )
            or icon_url
        )
        return {"icon_url": display or updated.icon_url}
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.get("/{kb_id}/avatar", summary="Read a knowledge-base portrait")
async def get_kb_avatar(
    kb_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> Any:
    from octop.infra.users.profile_avatar import avatar_response  # noqa: PLC0415

    try:
        _knowledge_service(server).get_readable_base(
            kb_id, actor_user_id=user.id, is_admin=_is_admin(user)
        )
        return avatar_response(_kb_avatars(server), kb_id)
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.delete(
    "/{kb_id}/avatar",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a knowledge-base portrait",
)
async def delete_kb_avatar(
    kb_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> None:
    from octop.infra.users.profile_avatar import delete_profile_avatar  # noqa: PLC0415

    try:
        _knowledge_service(server).require_owner(
            kb_id, actor_user_id=user.id, is_admin=_is_admin(user)
        )
        delete_profile_avatar(_kb_avatars(server), kb_id)
        _knowledge_service(server).update_base(
            kb_id,
            actor_user_id=user.id,
            icon_url="",
            is_admin=_is_admin(user),
        )
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.get(
    "/{kb_id}/documents",
    response_model=list[KnowledgeDocumentResponse],
    summary="List knowledge-base documents",
    description=(
        "Omit `prefix` for the legacy full-base array. Pass `prefix=''` for root direct children "
        "or a relative folder path for that folder's immediate children. With an explicit "
        "`prefix`, `q` or `status` searches files recursively and cannot be used with "
        "`kind=folders`. `limit` (1–100), "
        "`after_id` (requires `limit`), and `kind` (`all` or `folders`) apply only when `prefix` "
        "is explicitly provided. Entries are ordered folders-first, then path ascending. An "
        "invalid, cross-base, wrong-kind, or moved `after_id` cursor returns HTTP 409. Pass "
        "`include_excerpt=false` to skip index reads and return empty `chunk_excerpt` strings."
    ),
)
async def list_documents(
    kb_id: str,
    request: Request,
    prefix: str | None = Query(
        default=None,
        description=(
            "When omitted, returns all documents in the base. When set ('' for root, or a "
            "relative folder path), scopes the listing or recursive file search."
        ),
    ),
    limit: int | None = Query(
        default=None,
        ge=1,
        le=100,
        description="Maximum items to return (1–100). Requires explicit `prefix`.",
    ),
    after_id: str | None = Query(
        default=None,
        min_length=1,
        max_length=128,
        description="Last document ID from the previous page. Requires explicit `prefix` and `limit`.",
    ),
    kind: Literal["all", "folders"] | None = Query(
        default=None,
        description="Filter direct children: `all` (default) or `folders`. Requires explicit `prefix`.",
    ),
    q: Annotated[
        str | None,
        Query(
            max_length=200, description="Case-insensitive literal substring of filename or path."
        ),
    ] = None,
    status: Annotated[
        Literal["pending", "processing", "ready", "failed"] | None,
        Query(description="Match files with this indexing status in the subtree."),
    ] = None,
    include_excerpt: bool = Query(
        default=True,
        description="Include compacted first-chunk excerpts. Pass false to skip index reads.",
    ),
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> list[dict[str, Any]]:
    locale = resolve_request_locale(request)
    cleaned_after_id = after_id.strip() if after_id is not None else None
    if after_id is not None and not cleaned_after_id:
        raise HTTPException(
            status_code=422,
            detail=tr("knowledge.invalid_list_params", locale),
        )
    query = q.strip() if q else None
    filtering = bool(query or status)
    if (
        prefix is None
        and (limit is not None or cleaned_after_id is not None or kind is not None or filtering)
    ) or (filtering and kind == "folders"):
        raise HTTPException(
            status_code=422,
            detail=tr("knowledge.invalid_list_params", locale),
        )
    if cleaned_after_id is not None and limit is None:
        raise HTTPException(
            status_code=422,
            detail=tr("knowledge.invalid_list_params", locale),
        )
    resolved_kind: Literal["all", "folders"] = kind or "all"
    try:
        service = _knowledge_service(server)
        result = await asyncio.to_thread(
            service.list_documents_view,
            kb_id,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
            prefix=prefix,
            limit=limit,
            after_id=cleaned_after_id,
            kind=resolved_kind,
            query=query,
            status=status,
            include_excerpt=include_excerpt,
        )
        return [
            {
                **_row_payload(
                    document,
                    has_original=result.has_original.get(document.id, False),
                ),
                "chunk_excerpt": result.excerpts.get(document.id, ""),
            }
            for document in result.documents
        ]
    except InvalidDocumentCursorError as exc:
        raise HTTPException(
            status_code=409,
            detail=tr("knowledge.cursor_invalid", locale),
        ) from exc
    except Exception as exc:
        raise _map_knowledge_error(exc, locale=locale, server=server) from exc


@router.get(
    "/{kb_id}/documents/navigation",
    response_model=list[DocumentNavigationItem],
    summary="List lightweight document navigation entries",
    description=(
        "Returns all non-folder documents in path order with only `id`, `path`, `filename`, "
        "`content_type`, and `source_url` for preview prev/next navigation. Does not check "
        "original files or read chunk excerpts."
    ),
)
async def list_document_navigation(
    kb_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> list[DocumentNavigationItem]:
    try:
        service = _knowledge_service(server)
        rows = await asyncio.to_thread(
            service.list_navigation_documents,
            kb_id,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
        )
        return [
            DocumentNavigationItem(
                id=row.id,
                path=row.path,
                filename=row.filename,
                content_type=row.content_type,
                source_url=row.source_url,
            )
            for row in rows
        ]
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.post(
    "/{kb_id}/documents/batch",
    response_model=(
        list[KnowledgeDocumentResponse]
        | list[DocumentBatchStatusItem]
        | list[DocumentBatchExcerptItem]
    ),
    summary="Batch-read projected document views",
    description=(
        "Read-only batch lookup for 1 to 100 document IDs (validated before deduplication, "
        "deduplicated in input order). Missing, moved-out, or cross-base IDs are omitted. "
        "`metadata` returns full document rows with accurate `has_original` and empty "
        "`chunk_excerpt`; `status` returns indexing status without checking originals or chunks; "
        "`excerpt` returns compacted first-chunk excerpts for readable, ready files."
    ),
)
async def batch_documents(
    kb_id: str,
    body: DocumentBatchBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> (
    list[KnowledgeDocumentResponse] | list[DocumentBatchStatusItem] | list[DocumentBatchExcerptItem]
):
    try:
        service = _knowledge_service(server)
        result = await asyncio.to_thread(
            service.batch_documents,
            kb_id,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
            doc_ids=body.ids,
            view=body.view,
        )
        if body.view == "metadata":
            return [
                KnowledgeDocumentResponse(
                    **_row_payload(
                        document,
                        has_original=result.has_original.get(document.id, False),
                    ),
                    chunk_excerpt="",
                )
                for document in result.documents
            ]
        if body.view == "status":
            return [
                DocumentBatchStatusItem(
                    id=document.id,
                    status=document.status,
                    chunk_count=document.chunk_count,
                    error_message=document.error_message,
                    updated_at=document.updated_at,
                )
                for document in result.documents
            ]
        return [
            DocumentBatchExcerptItem(
                id=document.id,
                updated_at=document.updated_at,
                chunk_excerpt=result.excerpts.get(document.id, ""),
            )
            for document in result.documents
        ]
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.post(
    "/{kb_id}/folders",
    status_code=status.HTTP_201_CREATED,
    summary="Create a knowledge-base folder",
)
async def create_folder(
    kb_id: str,
    body: CreateFolderBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, Any]:
    try:
        folder = await asyncio.to_thread(
            _knowledge_service(server).create_folder,
            kb_id,
            actor_user_id=user.id,
            path=body.path,
            is_admin=_is_admin(user),
        )
        return _row_payload(folder, has_original=False)
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.post(
    "/{kb_id}/documents/text",
    status_code=status.HTTP_201_CREATED,
    summary="Create a markdown or plain-text knowledge document",
)
async def create_text_document(
    kb_id: str,
    body: CreateTextDocumentBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, Any]:
    locale = resolve_request_locale(request)

    def _create() -> dict[str, Any]:
        _require_usable(server, request)
        document = _knowledge_service(server).create_text_document(
            kb_id,
            actor_user_id=user.id,
            name=body.name,
            format=body.format,
            content=body.content,
            is_admin=_is_admin(user),
            path=body.path,
        )
        return _row_payload(document, has_original=True)

    try:
        payload = await asyncio.to_thread(_create)
        assert server.services is not None
        enqueue_index_document(server.services, kb_id, payload["id"])
        return payload
    except Exception as exc:
        raise _map_knowledge_error(exc, locale=locale, server=server) from exc


@router.post(
    "/{kb_id}/documents", status_code=status.HTTP_201_CREATED, summary="Upload a knowledge document"
)
async def upload_document(
    kb_id: str,
    request: Request,
    upload: UploadFile = File(
        ...,
        description="A supported text, PDF, DOC/WPS, DOCX, or PPTX document.",
    ),
    path: str | None = Form(
        default=None,
        description="Optional relative path including filename (for nested folders).",
    ),
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, Any]:
    locale = resolve_request_locale(request)

    def _upload(content: bytes) -> dict[str, Any]:
        _require_usable(server, request)
        document = _knowledge_service(server).upload_document(
            kb_id,
            actor_user_id=user.id,
            filename=upload.filename or "",
            content_type=upload.content_type or "",
            content=content,
            is_admin=_is_admin(user),
            path=path or upload.filename or "",
        )
        return _row_payload(document, has_original=True)

    try:
        content = await read_upload_capped(
            upload,
            max_bytes=_max_upload_bytes(server),
            code=ErrorCode.KNOWLEDGE_DOC_TOO_LARGE,
        )
        payload = await asyncio.to_thread(_upload, content)
        assert server.services is not None
        enqueue_index_document(server.services, kb_id, payload["id"])
        return payload
    except Exception as exc:
        raise _map_knowledge_error(exc, locale=locale, server=server) from exc


@router.post(
    "/{kb_id}/documents/web/preview", summary="Preview a web page without saving or indexing it"
)
async def preview_web_page(
    kb_id: str,
    body: WebPageRequest,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, str]:
    locale = resolve_request_locale(request)
    try:
        _require_usable(server, request)
        await asyncio.to_thread(
            _knowledge_service(server).get_writable_base,
            kb_id,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
        )
        page = await fetch_web_page(
            normalize_web_url(body.url), max_bytes=_max_upload_bytes(server)
        )
        return {
            "filename": page.filename,
            "excerpt": page.content.decode()[:1200],
            "preview_hash": page.digest,
        }
    except Exception as exc:
        raise _map_knowledge_error(exc, locale=locale, server=server) from exc


@router.post(
    "/{kb_id}/documents/web",
    status_code=status.HTTP_201_CREATED,
    summary="Add a web page as a knowledge document",
    description=(
        "Fetches the page server-side (https only; private and local addresses are refused), "
        "stores a snapshot named after the page title and indexes it. The document keeps "
        "`source_url` so it can be fetched again."
    ),
)
async def add_web_page(
    kb_id: str,
    body: AddWebPageBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, Any]:
    locale = resolve_request_locale(request)
    try:
        _require_usable(server, request)
        service = _knowledge_service(server)
        await asyncio.to_thread(
            service.get_writable_base, kb_id, actor_user_id=user.id, is_admin=_is_admin(user)
        )
        page = await fetch_web_page(
            normalize_web_url(body.url), max_bytes=_max_upload_bytes(server)
        )
        if body.preview_hash and body.preview_hash != page.digest:
            raise WebSourceConflict
        document = await asyncio.to_thread(
            service.create_web_document,
            kb_id,
            actor_user_id=user.id,
            page=page,
            folder=body.path,
            is_admin=_is_admin(user),
        )
        assert server.services is not None
        enqueue_index_document(server.services, kb_id, document.id)
        return _row_payload(document, has_original=True)
    except Exception as exc:
        raise _map_knowledge_error(exc, locale=locale, server=server) from exc


@router.post(
    "/{kb_id}/documents/{doc_id}/refetch",
    summary="Fetch a web document again and reindex it",
)
async def refetch_web_page(
    kb_id: str,
    doc_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, Any]:
    locale = resolve_request_locale(request)
    try:
        _require_usable(server, request)
        service = _knowledge_service(server)
        document = await asyncio.to_thread(
            service.web_document, kb_id, doc_id, actor_user_id=user.id, is_admin=_is_admin(user)
        )
        if document.status not in {"ready", "failed"}:
            raise WebSourceConflict
        page = await fetch_web_page(
            normalize_web_url(document.source_url), max_bytes=_max_upload_bytes(server)
        )
        refreshed, changed = await asyncio.shield(
            service.refresh_web_document(
                document, actor_user_id=user.id, page=page, is_admin=_is_admin(user)
            )
        )
        return {**_row_payload(refreshed, has_original=True), "changed": changed}
    except Exception as exc:
        raise _map_knowledge_error(exc, locale=locale, server=server) from exc


@router.get(
    "/{kb_id}/documents/{doc_id}/chunks",
    summary="List indexed slices and semantic groups for one document",
    description="Each group contains the original passage and its ordered child chunk ordinals.",
)
async def list_document_chunks(
    kb_id: str,
    doc_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(
            _knowledge_service(server).list_document_chunks,
            kb_id,
            doc_id,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
        )
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.get(
    "/{kb_id}/documents/{doc_id}/preview",
    summary="Preview extracted document text",
)
async def preview_document(
    kb_id: str,
    doc_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(
            _knowledge_service(server).preview_document,
            kb_id,
            doc_id,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
        )
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.get(
    "/{kb_id}/documents/{doc_id}/file",
    summary="Download or inline-open the original uploaded document",
    response_class=FileResponse,
)
async def download_document_file(
    kb_id: str,
    doc_id: str,
    request: Request,
    disposition: str = Query(
        "attachment",
        pattern="^(attachment|inline)$",
        description="Content-Disposition type: attachment (download) or inline (preview).",
    ),
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> FileResponse:
    try:
        path, filename, content_type = await asyncio.to_thread(
            _knowledge_service(server).resolve_document_file,
            kb_id,
            doc_id,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
        )
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc
    return FileResponse(
        path=path,
        media_type=content_type or "application/octet-stream",
        headers={"Content-Disposition": content_disposition(filename, disposition=disposition)},
    )


@router.get(
    "/{kb_id}/documents/{doc_id}/content",
    summary="Read raw editable text for a markdown or plain-text document",
)
async def get_text_document(
    kb_id: str,
    doc_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, Any]:
    try:
        # Reads (and in PostgreSQL mode downloads) the whole file and decodes it.
        return await asyncio.to_thread(
            _knowledge_service(server).read_text_document,
            kb_id,
            doc_id,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
        )
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.put(
    "/{kb_id}/documents/{doc_id}/content",
    summary="Update markdown or plain-text document content and reindex",
)
async def update_text_document(
    kb_id: str,
    doc_id: str,
    body: UpdateTextDocumentBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, Any]:
    locale = resolve_request_locale(request)

    def _update() -> dict[str, Any]:
        _require_usable(server, request)
        document = _knowledge_service(server).update_text_document(
            kb_id,
            doc_id,
            actor_user_id=user.id,
            content=body.content,
            is_admin=_is_admin(user),
        )
        return _row_payload(document, has_original=True)

    try:
        payload = await asyncio.to_thread(_update)
        assert server.services is not None
        enqueue_index_document(server.services, kb_id, payload["id"])
        return payload
    except Exception as exc:
        raise _map_knowledge_error(exc, locale=locale, server=server) from exc


@router.post(
    "/{kb_id}/documents/{doc_id}/rename",
    summary="Rename a document or folder",
)
async def rename_document(
    kb_id: str,
    doc_id: str,
    body: RenameDocumentBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, Any]:
    def _rename() -> dict[str, Any]:
        document = _knowledge_service(server).rename_document(
            kb_id,
            doc_id,
            actor_user_id=user.id,
            new_name=body.new_name.strip(),
            is_admin=_is_admin(user),
        )
        return _row_payload(document, server=server)

    try:
        return await asyncio.to_thread(_rename)
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.post(
    "/{kb_id}/documents/{doc_id}/move",
    summary="Move a document or folder into another folder or knowledge base",
)
async def move_document(
    kb_id: str,
    doc_id: str,
    body: MoveDocumentBody,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, Any]:
    """Move a file or folder; a folder takes its contents along.

    Within one base nothing is reindexed. Into another base, originals and chunks
    move along; files without reusable chunks are indexed again in the target.
    """

    def _move() -> tuple[dict[str, Any], list[str]]:
        service = _knowledge_service(server)
        target = (body.target_kb_id or "").strip()
        if target and target != kb_id:
            _check_private_write(server, user, target)
        document = service.move_document(
            kb_id,
            doc_id,
            actor_user_id=user.id,
            target_folder=body.target_folder,
            is_admin=_is_admin(user),
            target_kb_id=body.target_kb_id,
        )
        pending = service.pending_file_ids(document) if document.kb_id != kb_id else []
        return _row_payload(document, server=server), pending

    try:
        payload, pending = await asyncio.to_thread(_move)
        if server.services is not None:
            for pending_id in pending:
                enqueue_index_document(server.services, payload["kb_id"], pending_id)
        return payload
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.delete(
    "/{kb_id}/documents/{doc_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a document",
)
async def delete_document(
    kb_id: str,
    doc_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> None:
    try:
        await asyncio.to_thread(
            _knowledge_service(server).delete_document,
            kb_id,
            doc_id,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
        )
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.post(
    "/{kb_id}/documents/{doc_id}/reindex",
    summary="Rebuild the index for one knowledge document",
)
async def reindex_document(
    kb_id: str,
    doc_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, Any]:
    def _reindex() -> dict[str, Any]:
        _require_usable(server, request)
        document = _knowledge_service(server).reindex_document(
            kb_id, doc_id, actor_user_id=user.id, is_admin=_is_admin(user)
        )
        return _row_payload(document, server=server)

    try:
        payload = await asyncio.to_thread(_reindex)
        assert server.services is not None
        enqueue_index_document(server.services, kb_id, payload["id"])
        return payload
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.post("/{kb_id}/reindex", summary="Reindex all documents in a knowledge base")
async def reindex_base(
    kb_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, int]:
    service = _knowledge_service(server)

    def _file_ids() -> list[str]:
        _require_usable(server, request)
        service.get_writable_base(kb_id, actor_user_id=user.id, is_admin=_is_admin(user))
        return [
            document.id
            for document in service.list_documents(
                kb_id, actor_user_id=user.id, is_admin=_is_admin(user)
            )
            if not document.is_dir
        ]

    try:
        doc_ids = await asyncio.to_thread(_file_ids)
        assert server.services is not None
        for doc_id in doc_ids:
            await asyncio.to_thread(
                service.reindex_document,
                kb_id,
                doc_id,
                actor_user_id=user.id,
                is_admin=_is_admin(user),
            )
            enqueue_index_document(server.services, kb_id, doc_id)
        return {"enqueued": len(doc_ids)}
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.get(
    "/{kb_id}/graph",
    response_model=GraphResponse,
    summary="Get a knowledge base's entity graph",
    description=(
        "Returns build statistics plus the most-mentioned entities and the relations "
        "between them. `stats.built` is false until the graph is built once."
    ),
)
async def get_graph(
    kb_id: str,
    request: Request,
    limit: int = Query(default=80, ge=1, le=300, description="Maximum entities to return."),
    q: str = Query(
        default="", max_length=80, description="Only entities whose name contains this."
    ),
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(
            _knowledge_service(server).get_graph,
            kb_id,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
            limit=limit,
            search=q,
        )
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.get(
    "/{kb_id}/graph/entity",
    response_model=GraphEntityResponse,
    summary="Get one graph entity with its relations and source passages",
)
async def get_graph_entity(
    kb_id: str,
    request: Request,
    name: str = Query(min_length=1, max_length=200, description="Entity name or node id."),
    server: OctopServer = Depends(get_server),
    user: User = Depends(current_user),
) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(
            _knowledge_service(server).get_graph_entity,
            kb_id,
            name,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
        )
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.post(
    "/{kb_id}/graph/build",
    response_model=GraphBuildResponse,
    summary="Build or rebuild a knowledge base's entity graph",
    description=(
        "Queues entity and relation extraction for the indexed documents that are not "
        "fully in the graph yet, using the chat model chosen in knowledge settings. "
        "Extraction runs in the background and sends each passage to that model once: "
        "passages extracted by an earlier or interrupted build are reused, so building "
        "again continues where the last build stopped. Delete the graph first to start "
        "over. Once built, documents indexed later are added automatically."
    ),
)
async def build_graph(
    kb_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> dict[str, int]:
    try:
        await asyncio.to_thread(_require_usable, server, request)
        doc_ids = await asyncio.to_thread(
            _knowledge_service(server).graph_build_targets,
            kb_id,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
        )
        assert server.services is not None
        return {"enqueued": enqueue_base_graph(server.services, kb_id, doc_ids)}
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc


@router.delete(
    "/{kb_id}/graph",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a knowledge base's entity graph",
    description="Documents and their vector index are untouched; later uploads are not extracted.",
)
async def delete_graph(
    kb_id: str,
    request: Request,
    server: OctopServer = Depends(get_server),
    user: User = Depends(_knowledge_writer),
) -> None:
    try:
        await asyncio.to_thread(
            _knowledge_service(server).clear_graph,
            kb_id,
            actor_user_id=user.id,
            is_admin=_is_admin(user),
        )
    except Exception as exc:
        raise _map_knowledge_error(
            exc, locale=resolve_request_locale(request), server=server
        ) from exc
