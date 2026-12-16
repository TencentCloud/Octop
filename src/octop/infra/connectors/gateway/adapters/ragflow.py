"""RAGFlow tools: search existing datasets and archive text into them."""

from __future__ import annotations

import json
import re
import secrets
from typing import Any

import httpx

from octop.i18n import tr
from octop.infra.connectors.builder import (
    normalize_ragflow_base_url,
    normalize_ragflow_dataset_ids,
)

_MAX_RESULTS = 8
_SEARCH_CHARS = 1200
_DOCUMENT_CHARS = 4000
_MAX_INGEST_CHARS = 200_000
_MAX_TITLE_CHARS = 200
_PAGE_SIZE = {"type": "integer", "minimum": 1, "maximum": 50}
_PAGING = {
    "page": {"type": "integer", "minimum": 1, "description": "Page number; default 1"},
    "page_size": {**_PAGE_SIZE, "description": "Items per page; default 20"},
}

TOOLS: list[dict[str, Any]] = [
    {
        "name": "list_datasets",
        "description": "List RAGFlow knowledge bases (datasets) and their IDs, with pagination.",
        "inputSchema": {"type": "object", "properties": _PAGING},
    },
    {
        "name": "search",
        "description": (
            "Search existing RAGFlow datasets for ranked source passages. "
            "Use dataset_ids from list_datasets, or omit to use the connector defaults. "
            "Use the returned dataset_id and document_id with read_document for context."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "minLength": 1, "description": "Search question"},
                "dataset_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Datasets to search; defaults to connector configuration",
                },
                "max_results": {"type": "integer", "minimum": 1, "maximum": _MAX_RESULTS},
            },
            "required": ["query"],
        },
    },
    {
        "name": "read_document",
        "description": (
            "Read a RAGFlow document's parsed text chunks and metadata, with pagination. "
            "Requires dataset_id and document_id from search."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "dataset_id": {"type": "string", "minLength": 1},
                "document_id": {"type": "string", "minLength": 1},
                **_PAGING,
            },
            "required": ["dataset_id", "document_id"],
        },
    },
    {
        "name": "ingest_text",
        "description": (
            "Archive text as a new RAGFlow document and start asynchronous parsing. "
            "Creates a new document every time; it does not update or delete existing documents. "
            "Pass dataset_id unless the connector has exactly one default dataset ID. "
            "When default dataset IDs are configured, only those IDs can be written. "
            "Search will not see the document until RAGFlow finishes parsing."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": _MAX_TITLE_CHARS,
                    "description": "Document title",
                },
                "content": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": _MAX_INGEST_CHARS,
                    "description": "Full Markdown or plain text to archive",
                },
                "dataset_id": {
                    "type": "string",
                    "description": (
                        "Target dataset. Required unless exactly one default dataset ID "
                        "is configured."
                    ),
                },
            },
            "required": ["title", "content"],
        },
    },
]


def list_tools() -> list[dict[str, Any]]:
    return TOOLS


def _text(creds: dict[str, Any], key: str, **kwargs: object) -> str:
    return tr(f"ragflow.{key}", str(creds.get("_locale") or "en"), **kwargs)


def _request(
    creds: dict[str, Any],
    method: str,
    path: str,
    *,
    params: dict[str, Any] | None = None,
    body: dict[str, Any] | None = None,
    files: dict[str, Any] | None = None,
) -> Any:
    base_url = normalize_ragflow_base_url(str(creds.get("base_url") or ""))
    api_key = str(creds.get("api_key") or "").strip()
    if not api_key or any(char in api_key for char in "\r\n\x00"):
        raise ValueError(_text(creds, "api_key_required"))
    try:
        with httpx.Client(timeout=30.0, follow_redirects=False) as client:
            request_kwargs: dict[str, Any] = {
                "headers": {"Accept": "application/json", "Authorization": f"Bearer {api_key}"},
                "params": params,
            }
            if files is not None:
                request_kwargs["files"] = files
            elif body is not None:
                request_kwargs["json"] = body
            response = client.request(method, f"{base_url}{path}", **request_kwargs)
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        raise ValueError(_text(creds, "http_error", status=exc.response.status_code)) from exc
    except httpx.HTTPError as exc:
        raise ValueError(_text(creds, "network_error")) from exc
    # Redirects must never forward the credential to another host.
    if response.is_redirect:
        raise ValueError(_text(creds, "http_error", status=response.status_code))
    try:
        payload = response.json()
    except ValueError as exc:
        raise ValueError(_text(creds, "invalid_response")) from exc
    if not isinstance(payload, dict) or not isinstance(payload.get("code"), int):
        raise ValueError(_text(creds, "invalid_response"))
    if payload["code"] != 0:
        reason = str(payload.get("message") or payload["code"]).replace(api_key, "***")[:500]
        raise ValueError(_text(creds, "api_error", reason=reason))
    return payload.get("data")


def _rows(creds: dict[str, Any], data: Any) -> list[dict[str, Any]]:
    if not isinstance(data, list) or any(not isinstance(item, dict) for item in data):
        raise ValueError(_text(creds, "invalid_response"))
    return data


def _object(creds: dict[str, Any], data: Any) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return data


def _page(args: dict[str, Any]) -> tuple[int, int]:
    return max(1, int(args.get("page") or 1)), max(1, min(int(args.get("page_size") or 20), 50))


def _passage(item: dict[str, Any], *, max_chars: int) -> dict[str, Any]:
    content = str(item.get("content") or item.get("content_with_weight") or "")
    return {
        "chunk_id": item.get("id") or item.get("chunk_id"),
        "dataset_id": item.get("dataset_id"),
        "document_id": item.get("document_id"),
        "document_name": item.get("document_keyword") or item.get("docnm_kwd"),
        "score": item.get("similarity"),
        "positions": item.get("positions"),
        "content": content[:max_chars],
        "truncated": len(content) > max_chars,
    }


def _list_datasets(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    page, page_size = _page(args)
    data = _request(creds, "GET", "/datasets", params={"page": page, "page_size": page_size})
    rows = _rows(creds, data)
    return {
        "datasets": [
            {
                "id": item.get("id"),
                "name": item.get("name"),
                "description": str(item.get("description") or "")[:_SEARCH_CHARS],
                "document_count": item.get("document_count"),
                "chunk_count": item.get("chunk_count"),
            }
            for item in rows[:page_size]
        ],
        "page": page,
        "page_size": page_size,
        "has_more": len(rows) >= page_size,
    }


def _search(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    query = str(args.get("query") or "").strip()
    if not query:
        raise ValueError(_text(creds, "query_required"))
    ids = normalize_ragflow_dataset_ids(args.get("dataset_ids") or creds.get("dataset_ids"))
    if not ids:
        raise ValueError(_text(creds, "datasets_required"))
    limit = max(1, min(int(args.get("max_results") or _MAX_RESULTS), _MAX_RESULTS))
    data = _object(
        creds,
        _request(
            creds,
            "POST",
            "/retrieval",
            body={"question": query, "dataset_ids": ids, "page": 1, "page_size": limit},
        ),
    )
    rows = _rows(creds, data.get("chunks"))
    return {
        "query": query,
        "dataset_ids": ids,
        "total": data.get("total"),
        "passages": [_passage(item, max_chars=_SEARCH_CHARS) for item in rows[:limit]],
    }


def _read_document(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    ids: dict[str, str] = {}
    for key in ("dataset_id", "document_id"):
        value = str(args.get(key) or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]+", value):
            raise ValueError(_text(creds, "invalid_id", field=key))
        ids[key] = value
    page, page_size = _page(args)
    data = _object(
        creds,
        _request(
            creds,
            "GET",
            f"/datasets/{ids['dataset_id']}/documents/{ids['document_id']}/chunks",
            params={"page": page, "page_size": page_size},
        ),
    )
    rows = _rows(creds, data.get("chunks"))
    doc = _object(creds, data.get("doc"))
    return {
        **ids,
        "name": doc.get("name"),
        "page": page,
        "page_size": page_size,
        "total": data.get("total"),
        "chunks": [
            _passage({**item, **ids}, max_chars=_DOCUMENT_CHARS) for item in rows[:page_size]
        ],
    }


def _ingest_title(creds: dict[str, Any], args: dict[str, Any]) -> str:
    title = str(args.get("title") or "").strip()
    if not title:
        raise ValueError(_text(creds, "title_required"))
    return title[:_MAX_TITLE_CHARS]


def _ingest_content(creds: dict[str, Any], args: dict[str, Any]) -> str:
    content = str(args.get("content") or "")
    if not content.strip():
        raise ValueError(_text(creds, "content_required"))
    if len(content) > _MAX_INGEST_CHARS:
        raise ValueError(_text(creds, "content_too_large", max=_MAX_INGEST_CHARS))
    return content


def _ingest_dataset_id(creds: dict[str, Any], raw: Any) -> str:
    configured = normalize_ragflow_dataset_ids(creds.get("dataset_ids"))
    requested = str(raw or "").strip()
    if requested:
        chosen = normalize_ragflow_dataset_ids([requested])[0]
    elif len(configured) == 1:
        chosen = configured[0]
    elif configured:
        raise ValueError(_text(creds, "dataset_choice_required"))
    else:
        raise ValueError(_text(creds, "dataset_required"))
    if configured and chosen not in configured:
        raise ValueError(_text(creds, "dataset_not_allowed"))
    return chosen


def _markdown_filename(title: str) -> str:
    stem = re.sub(r"[^\w.\- \u4e00-\u9fff]+", "_", title, flags=re.UNICODE)
    stem = re.sub(r"\s+", " ", stem).strip(" ._")[:80].strip(" ._")
    return f"{stem or 'note'}-{secrets.token_hex(3)}.md"


def _uploaded_document(creds: dict[str, Any], data: Any) -> dict[str, Any]:
    if isinstance(data, list):
        rows = _rows(creds, data)
        if not rows:
            raise ValueError(_text(creds, "invalid_response"))
        return rows[0]
    return _object(creds, data)


def _parse_error_is_terminal(creds: dict[str, Any], exc: ValueError) -> bool:
    """Auth and transport failures will fail the same way on the other endpoint."""
    message = str(exc)
    if message == _text(creds, "network_error"):
        return True
    prefix, suffix = _text(creds, "http_error", status="__STATUS__").split("__STATUS__", 1)
    return message.startswith(prefix) and message.endswith(suffix)


def _start_parse(creds: dict[str, Any], dataset_id: str, document_id: str) -> str | None:
    """Start parsing. Return an error string when parsing does not start."""
    try:
        _request(
            creds,
            "POST",
            f"/datasets/{dataset_id}/chunks",
            body={"document_ids": [document_id]},
        )
        return None
    except ValueError as exc:
        if _parse_error_is_terminal(creds, exc):
            return str(exc)
        chunk_error = str(exc)
    try:
        # Datasets on an ingestion pipeline reject the built-in chunk endpoint.
        _request(
            creds,
            "POST",
            "/documents/ingest",
            body={"doc_ids": [document_id], "run": "1", "delete": False},
        )
    except ValueError as exc:
        return f"{chunk_error}; {exc}"
    return None


def _ingest_text(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    title = _ingest_title(creds, args)
    content = _ingest_content(creds, args)
    dataset_id = _ingest_dataset_id(creds, args.get("dataset_id"))
    filename = _markdown_filename(title)
    document = _uploaded_document(
        creds,
        _request(
            creds,
            "POST",
            f"/datasets/{dataset_id}/documents",
            files={"file": (filename, content.encode("utf-8"), "text/markdown")},
        ),
    )
    document_id = str(document.get("id") or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]+", document_id):
        raise ValueError(_text(creds, "invalid_response"))
    parse_error = _start_parse(creds, dataset_id, document_id)
    result: dict[str, Any] = {
        "dataset_id": dataset_id,
        "document_id": document_id,
        "name": document.get("name") or filename,
        "run": document.get("run"),
        "parse_started": parse_error is None,
        "indexing": "asynchronous",
    }
    if parse_error is not None:
        result["parse_error"] = parse_error
    return result


def call_tool(creds: dict[str, Any], name: str, args: dict[str, Any]) -> str:
    if name == "list_datasets":
        result = _list_datasets(creds, args)
    elif name == "search":
        result = _search(creds, args)
    elif name == "read_document":
        result = _read_document(creds, args)
    elif name == "ingest_text":
        result = _ingest_text(creds, args)
    else:
        raise ValueError(_text(creds, "unknown_tool", name=name))
    return json.dumps(result, ensure_ascii=False)


def probe_credentials(creds: dict[str, Any]) -> None:
    _rows(creds, _request(creds, "GET", "/datasets", params={"page": 1, "page_size": 1}))
