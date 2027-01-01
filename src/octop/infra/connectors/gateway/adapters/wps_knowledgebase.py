"""WPS Knowledge Base (zhishi.wps.cn / Kwiki) REST & SSE gateway adapter."""

from __future__ import annotations

import base64
import binascii
import json
import re
from collections.abc import Callable
from typing import Any

import httpx

from octop.i18n import tr
from octop.infra.connectors.builder import (
    normalize_wps_knowledgebase_base_url,
    normalize_wps_knowledgebase_kuids,
    normalize_wps_knowledgebase_token,
)

_API_PREFIX = "/kwiki/api/v1/skills_hub"
_KDOCS_ORIGIN = "https://www.kdocs.cn"
_CLI_VER = "2.0.3"
_CLI_SOURCE = "octop"

_CONTENT_CHARS = 12000
_ASK_CHARS = 12000
_MAX_DOWNLOAD_BASE64_CHARS = 256_000
_MAX_UPLOAD_BYTES = 5 * 1024 * 1024
_MAX_SOURCES = 20

_ASK_SKIP_INNER_CODE = 100113
_ASK_RESULT_CODE = 100100
_ASK_CITATION_CODES = frozenset({800300, 800301, 800500})
_ASK_ERROR_CODE = 400301
_OK_CODES = frozenset({0, 100000})

_DOC_TYPES = ("folder", "w", "s", "o", "p", "d")
_CONTENT_FORMATS = ("plain", "markdown", "kdc")

_KUID_PROP = {
    "kuid": {
        "type": "string",
        "minLength": 2,
        "description": "Kwiki node KUID (0s... for knowledge base space, 0l... for file/folder)",
    }
}

TOOLS: list[dict[str, Any]] = [
    {
        "name": "list_knowledge_views",
        "description": "List WPS Knowledge Bases (spaces) visible to the user, with optional keyword filter.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "keyword": {"type": "string", "description": "Optional name keyword filter"},
                "page_size": {"type": "integer", "minimum": 1, "maximum": 100},
                "page_token": {"type": "string", "description": "Pagination cursor token"},
            },
        },
    },
    {
        "name": "get_knowledge_view",
        "description": "Get details of one WPS Knowledge Base by kuid or exact/fuzzy name.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "kuid": {"type": "string", "description": "Knowledge base KUID (starts with 0s)"},
                "name": {"type": "string", "description": "Knowledge base name"},
            },
        },
    },
    {
        "name": "create_knowledge_view",
        "description": "Create a new WPS Knowledge Base space.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "minLength": 1, "description": "Knowledge base name"},
                "desc": {"type": "string", "description": "Optional description"},
                "img": {"type": "string", "description": "Optional cover image URL"},
            },
            "required": ["name"],
        },
    },
    {
        "name": "update_knowledge_view",
        "description": "Update metadata (name, description, or cover image) of an existing knowledge base.",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_KUID_PROP,
                "name": {"type": "string", "description": "New knowledge base name"},
                "desc": {"type": "string", "description": "New description"},
                "cover_img": {"type": "string", "description": "New cover image URL"},
            },
            "required": ["kuid"],
        },
    },
    {
        "name": "get_share_link",
        "description": "Get the share link and QR metadata for a WPS Knowledge Base.",
        "inputSchema": {
            "type": "object",
            "properties": {**_KUID_PROP},
            "required": ["kuid"],
        },
    },
    {
        "name": "ask_knowledge_base",
        "description": (
            "Ask a natural-language question against WPS Knowledge Bases (aggregates SSE stream). "
            "Defaults to configured knowledge_view_kuids or all spaces when omitted."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "input": {"type": "string", "minLength": 1, "description": "Question text"},
                "kuids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional knowledge base KUIDs (0s...); omit to use defaults or all_wiki",
                },
                "use_web_search": {
                    "type": "boolean",
                    "description": "Enable web search fallback when knowledge base answer is insufficient",
                },
                "switch_thinking": {
                    "type": "boolean",
                    "description": "Enable deep thinking mode",
                },
            },
            "required": ["input"],
        },
    },
    {
        "name": "list_files",
        "description": "List files and subfolders inside a knowledge base (0s...) or folder (0l...).",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_KUID_PROP,
                "page_size": {"type": "integer", "minimum": 1, "maximum": 100},
                "page_token": {"type": "string", "description": "Pagination cursor token"},
            },
            "required": ["kuid"],
        },
    },
    {
        "name": "read_file_content",
        "description": (
            "Read the text body of a knowledge-base file (0l...), especially OTL smart docs "
            "that cannot be exported via download_file."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                **_KUID_PROP,
                "format": {
                    "type": "string",
                    "enum": list(_CONTENT_FORMATS),
                    "description": "Body format: plain (default), markdown, or kdc",
                },
            },
            "required": ["kuid"],
        },
    },
    {
        "name": "download_file",
        "description": (
            "Download a non-OTL knowledge-base file (0l...) as a download link or inline base64."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                **_KUID_PROP,
                "response_type": {
                    "type": "string",
                    "enum": ["download_link", "file_base64"],
                    "description": "Response format; omit for server default",
                },
            },
            "required": ["kuid"],
        },
    },
    {
        "name": "create_file",
        "description": "Create an empty file or folder inside a knowledge base or folder.",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_KUID_PROP,
                "doc_type": {
                    "type": "string",
                    "enum": list(_DOC_TYPES),
                    "description": "folder, w (doc), s (sheet), o (smart doc), p (ppt), d (light sheet)",
                },
                "title": {"type": "string", "minLength": 1, "description": "File or folder name"},
            },
            "required": ["kuid", "doc_type", "title"],
        },
    },
    {
        "name": "rename_file",
        "description": "Rename an existing file or folder by its KUID.",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_KUID_PROP,
                "title": {
                    "type": "string",
                    "minLength": 1,
                    "description": "New file or folder name",
                },
            },
            "required": ["kuid", "title"],
        },
    },
    {
        "name": "convert_markdown_to_otl",
        "description": "Convert Markdown text into a new OTL smart doc in a knowledge base (0s...).",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_KUID_PROP,
                "title": {"type": "string", "minLength": 1, "description": "Target document title"},
                "content": {
                    "type": "string",
                    "minLength": 1,
                    "description": "Markdown source text",
                },
                "from_format": {"type": "string", "description": "Source format, e.g. md"},
                "to_format": {"type": "string", "description": "Target format, e.g. otl"},
            },
            "required": ["kuid", "title", "content"],
        },
    },
    {
        "name": "upload_file",
        "description": "Upload UTF-8 text or base64 file bytes (max 5 MiB) into a knowledge base drive.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "drive_id": {
                    "type": "string",
                    "minLength": 1,
                    "description": "Target knowledge base drive_id",
                },
                "filename": {"type": "string", "minLength": 1, "description": "Target file name"},
                "parent_link_id": {
                    "type": "string",
                    "description": "Optional parent folder link ID",
                },
                "content": {"type": "string", "description": "UTF-8 text file content"},
                "content_base64": {
                    "type": "string",
                    "description": "Base64-encoded binary content",
                },
            },
            "required": ["drive_id", "filename"],
        },
    },
    {
        "name": "import_cloud_files",
        "description": "Import existing WPS cloud files (by file_id) into a knowledge base as copy or shortcut.",
        "inputSchema": {
            "type": "object",
            "properties": {
                **_KUID_PROP,
                "action": {
                    "type": "string",
                    "enum": ["copy", "shortcut"],
                    "description": "Import as copy or shortcut",
                },
                "file_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "minItems": 1,
                    "description": "Cloud doc file IDs to import",
                },
            },
            "required": ["kuid", "action", "file_ids"],
        },
    },
    {
        "name": "move_files",
        "description": "Move files or folders within or across WPS Knowledge Bases.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "drive_id": {"type": "string", "minLength": 1, "description": "Source drive_id"},
                "dest_drive_id": {
                    "type": "string",
                    "minLength": 1,
                    "description": "Destination drive_id",
                },
                "space_kuid": {
                    "type": "string",
                    "minLength": 1,
                    "description": "Source space KUID",
                },
                "file_kuids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "minItems": 1,
                    "description": "File or folder KUIDs to move",
                },
                "dest_parent_id": {
                    "type": "string",
                    "description": "Optional target parent folder ID; omit for root",
                },
            },
            "required": ["drive_id", "dest_drive_id", "space_kuid", "file_kuids"],
        },
    },
]


def list_tools() -> list[dict[str, Any]]:
    return TOOLS


def _text(creds: dict[str, Any], key: str, **kwargs: object) -> str:
    return tr(f"wps_knowledgebase.{key}", str(creds.get("_locale") or "en"), **kwargs)


def _base_url(creds: dict[str, Any]) -> str:
    try:
        return normalize_wps_knowledgebase_base_url(str(creds.get("base_url") or ""))
    except ValueError as exc:
        raise ValueError(_text(creds, "invalid_base_url")) from exc


def _token(creds: dict[str, Any]) -> str:
    try:
        return normalize_wps_knowledgebase_token(
            str(creds.get("token") or creds.get("api_key") or "")
        )
    except ValueError as exc:
        raise ValueError(_text(creds, "token_required")) from exc


def _headers(token: str, *, accept: str = "application/json") -> dict[str, str]:
    return {
        "Accept": accept,
        "X-Kwiki-Auth": token,
        "X-Kwiki-Cli-Ver": _CLI_VER,
        "X-Kwiki-Cli-Source": _CLI_SOURCE,
    }


def _safe_id(creds: dict[str, Any], raw: Any, field: str) -> str:
    value = str(raw or "").strip()
    if (
        not value
        or value in {".", ".."}
        or ".." in value
        or not re.fullmatch(r"[A-Za-z0-9._-]+", value)
    ):
        raise ValueError(_text(creds, "invalid_id", field=field))
    return value


def _safe_id_list(creds: dict[str, Any], raw: Any, field: str) -> list[str]:
    if not isinstance(raw, list) or not raw:
        raise ValueError(_text(creds, "invalid_id", field=field))
    return [_safe_id(creds, item, field) for item in raw]


def _required_text(creds: dict[str, Any], raw: Any, field: str, *, strip: bool = True) -> str:
    text = str(raw or "")
    if not text.strip():
        raise ValueError(_text(creds, "field_required", field=field))
    return text.strip() if strip else text


def _safe_filename(creds: dict[str, Any], raw: Any) -> str:
    name = str(raw or "").strip()
    if not name or name in {".", ".."} or any(ch in name for ch in ("/", "\\", "\x00", "\r", "\n")):
        raise ValueError(_text(creds, "invalid_filename"))
    return name


def _kdocs_file_url(kuid: str) -> str | None:
    if kuid.startswith("0l"):
        return f"{_KDOCS_ORIGIN}/wiki/l/{kuid}"
    return None


def _normalize_source_url(url: str) -> str:
    if url.startswith("/"):
        return f"{_KDOCS_ORIGIN}{url}"
    return url


def _error_reason_from_bytes(raw_text: str, token: str, fallback: str) -> str:
    reason = fallback
    try:
        parsed = json.loads(raw_text)
    except ValueError:
        if raw_text.strip():
            reason = raw_text.strip()
    else:
        if isinstance(parsed, dict):
            extracted = parsed.get("msg") or parsed.get("message") or parsed.get("error")
            if extracted:
                reason = str(extracted)
    return reason.replace(token, "***")[:300]


def _check_api_envelope(creds: dict[str, Any], payload: Any, token: str) -> None:
    if not isinstance(payload, dict):
        return
    code = payload.get("code")
    if (
        isinstance(code, int)
        and not isinstance(code, bool)
        and (code == _ASK_ERROR_CODE or code not in _OK_CODES)
    ):
        reason = str(payload.get("msg") or payload.get("message") or code)
        raise ValueError(
            _text(
                creds,
                "api_error",
                code=code,
                reason=reason.replace(token, "***")[:300],
            )
        )


def _parse_checked_json_object(creds: dict[str, Any], raw_text: str, token: str) -> dict[str, Any]:
    try:
        payload = json.loads(raw_text)
    except ValueError as exc:
        raise ValueError(_text(creds, "invalid_response")) from exc
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    _check_api_envelope(creds, payload, token)
    return payload


def _request_json(
    creds: dict[str, Any],
    method: str,
    path: str,
    *,
    params: dict[str, Any] | None = None,
    body: dict[str, Any] | None = None,
    form_data: dict[str, str] | None = None,
    files: dict[str, tuple[str, bytes, str]] | None = None,
) -> Any:
    base_url = _base_url(creds)
    token = _token(creds)
    try:
        with httpx.Client(timeout=30.0, follow_redirects=False) as client:
            response = client.request(
                method,
                f"{base_url}{_API_PREFIX}{path}",
                headers=_headers(token),
                params=params,
                json=body,
                data=form_data,
                files=files,
            )
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        reason = _error_reason_from_bytes(exc.response.text, token, str(exc.response.status_code))
        raise ValueError(
            _text(creds, "http_error", status=exc.response.status_code, reason=reason)
        ) from exc
    except httpx.HTTPError as exc:
        raise ValueError(_text(creds, "network_error")) from exc
    # Redirects must never forward X-Kwiki-Auth to another host.
    if response.is_redirect:
        raise ValueError(_text(creds, "http_error", status=response.status_code, reason="redirect"))
    try:
        payload = response.json()
    except ValueError as exc:
        raise ValueError(_text(creds, "invalid_response")) from exc
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    _check_api_envelope(creds, payload, token)
    return payload.get("data", payload)


def _merge_answer_citations(merged: dict[str, Any], items: list[Any]) -> None:
    acc_list = merged.setdefault("answer_citations", [{}])
    if not isinstance(acc_list, list) or not acc_list or not isinstance(acc_list[0], dict):
        acc_list = [{}]
        merged["answer_citations"] = acc_list
    acc = acc_list[0]
    for item in items:
        if not isinstance(item, dict):
            continue
        for key, value in item.items():
            if key == "text" and isinstance(value, str):
                acc["text"] = str(acc.get("text") or "") + value
            elif key in {"reply_sources", "citations"} and isinstance(value, list):
                existing = acc.setdefault(key, [])
                if isinstance(existing, list):
                    existing.extend(value)
            elif value is not None:
                acc[key] = value


def _merge_sse_chunk(
    creds: dict[str, Any],
    token: str,
    merged: dict[str, Any],
    data: dict[str, Any],
) -> None:
    inner_code = data.get("code")
    has_inner_code = isinstance(inner_code, int) and not isinstance(inner_code, bool)
    if has_inner_code:
        if inner_code == _ASK_ERROR_CODE:
            reason = str(data.get("msg") or data.get("message") or inner_code)
            raise ValueError(
                _text(
                    creds,
                    "api_error",
                    code=inner_code,
                    reason=reason.replace(token, "***")[:300],
                )
            )
        if inner_code == _ASK_SKIP_INNER_CODE:
            return
    dynamic = data.get("dynamic")
    if isinstance(dynamic, dict):
        chunk: dict[str, Any] = {k: v for k, v in data.items() if k != "dynamic"}
        chunk.update(dynamic)
    else:
        chunk = dict(data)
    allowed_untagged = has_inner_code and (
        inner_code == _ASK_RESULT_CODE or inner_code in _ASK_CITATION_CODES
    )
    if not allowed_untagged:
        if has_inner_code and inner_code != 0:
            return
        if not any(k in chunk for k in ("answer_citations", "result")) and not isinstance(
            dynamic, dict
        ):
            return
    if (inner_code == _ASK_RESULT_CODE or isinstance(chunk.get("result"), dict)) and chunk.get(
        "result"
    ) is not None:
        merged["result"] = chunk["result"]
    if (
        (has_inner_code and inner_code in _ASK_CITATION_CODES) or "answer_citations" in chunk
    ) and isinstance(chunk.get("answer_citations"), list):
        _merge_answer_citations(merged, chunk["answer_citations"])
    for key, value in chunk.items():
        if key in {"answer_citations", "result", "code"}:
            continue
        merged[key] = value


def _collect_sources(merged: dict[str, Any]) -> list[dict[str, Any]]:
    containers: list[Any] = []
    citations = merged.get("answer_citations")
    if isinstance(citations, list):
        for entry in citations:
            if isinstance(entry, dict):
                containers.extend(entry.get("reply_sources") or [])
                containers.extend(entry.get("citations") or [])
    containers.extend(merged.get("reply_sources") or [])
    containers.extend(merged.get("citations") or [])
    sources: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for raw in containers:
        if not isinstance(raw, dict):
            continue
        title = str(raw.get("title") or raw.get("name") or raw.get("file_name") or "").strip()
        url = _normalize_source_url(str(raw.get("url") or raw.get("link") or "").strip())
        if not title and not url:
            continue
        dedupe_key = (title, url)
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        item: dict[str, Any] = {}
        if title:
            item["title"] = title
        if url:
            item["url"] = url
        kuid = str(raw.get("kuid") or "").strip()
        if kuid:
            item["kuid"] = kuid
        sources.append(item)
        if len(sources) >= _MAX_SOURCES:
            break
    return sources


def _format_ask_result(merged: dict[str, Any]) -> dict[str, Any]:
    citations = merged.get("answer_citations")
    if isinstance(citations, list):
        answer = "".join(
            str(entry.get("text") or "") for entry in citations if isinstance(entry, dict)
        )
    else:
        answer = str(merged.get("answer") or merged.get("text") or "")
    out: dict[str, Any] = {
        "answer": answer[:_ASK_CHARS],
        "truncated": len(answer) > _ASK_CHARS,
        "sources": _collect_sources(merged),
    }
    if merged.get("result") is not None:
        out["result"] = merged["result"]
    if merged.get("process_display") is not None:
        out["process_display"] = merged["process_display"]
    return out


def _request_ask_sse(creds: dict[str, Any], body: dict[str, Any]) -> dict[str, Any]:
    base_url = _base_url(creds)
    token = _token(creds)
    merged: dict[str, Any] = {}
    plain_lines: list[str] = []
    try:
        with (
            httpx.Client(timeout=120.0, follow_redirects=False) as client,
            client.stream(
                "POST",
                f"{base_url}{_API_PREFIX}/skill/knowledge_view/ask",
                headers=_headers(token, accept="text/event-stream, application/json"),
                json=body,
            ) as response,
        ):
            if response.is_redirect:
                raise ValueError(
                    _text(creds, "http_error", status=response.status_code, reason="redirect")
                )
            if response.status_code >= 400:
                err_text = response.read().decode("utf-8", errors="replace")
                reason = _error_reason_from_bytes(err_text, token, str(response.status_code))
                raise ValueError(
                    _text(creds, "http_error", status=response.status_code, reason=reason)
                )
            ctype = response.headers.get("content-type", "").lower()
            if "application/json" in ctype and "text/event-stream" not in ctype:
                raw_text = response.read().decode("utf-8", errors="replace")
                payload = _parse_checked_json_object(creds, raw_text, token)
                data = payload.get("data")
                if not isinstance(data, dict) or not data:
                    raise ValueError(_text(creds, "empty_ask_response"))
                return _format_ask_result(data)

            for raw_line in response.iter_lines():
                line = raw_line.strip()
                if not line or line.startswith(("event:", "id:", ":")):
                    continue
                if not line.startswith("data:"):
                    plain_lines.append(line)
                    continue
                data_str = line[5:].strip()
                if not data_str or data_str == "[DONE]":
                    continue
                envelope = _parse_checked_json_object(creds, data_str, token)
                data = envelope.get("data")
                if isinstance(data, dict):
                    _merge_sse_chunk(creds, token, merged, data)
    except httpx.HTTPError as exc:
        raise ValueError(_text(creds, "network_error")) from exc

    if not merged and plain_lines:
        payload = _parse_checked_json_object(creds, "\n".join(plain_lines), token)
        data = payload.get("data")
        if isinstance(data, dict) and data:
            _merge_sse_chunk(creds, token, merged, data)
    if not merged:
        raise ValueError(_text(creds, "empty_ask_response"))
    return _format_ask_result(merged)


def _page_params(args: dict[str, Any]) -> dict[str, Any]:
    params: dict[str, Any] = {}
    if args.get("page_size") is not None:
        size = max(1, min(int(args["page_size"]), 100))
        params["page_size"] = size
    page_token = str(args.get("page_token") or "").strip()
    if page_token:
        params["page_token"] = page_token
    return params


def _annotate_file_item(item: dict[str, Any]) -> dict[str, Any]:
    out = dict(item)
    kuid = str(item.get("kuid") or item.get("file_kuid") or "").strip()
    if kuid:
        web_url = _kdocs_file_url(kuid)
        if web_url:
            out.setdefault("web_url", web_url)
    return out


def _list_knowledge_views(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    params = _page_params(args)
    keyword = str(args.get("keyword") or "").strip()
    if keyword:
        params["keyword"] = keyword
    data = _request_json(creds, "GET", "/skill/knowledge_view/list", params=params or None)
    if isinstance(data, dict):
        return data
    if isinstance(data, list):
        return {"knowledge_views": data}
    raise ValueError(_text(creds, "invalid_response"))


def _get_knowledge_view(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    raw_kuid = str(args.get("kuid") or "").strip()
    raw_name = str(args.get("name") or "").strip()
    if not raw_kuid and not raw_name:
        raise ValueError(_text(creds, "kuid_or_name_required"))
    params: dict[str, str] = {}
    if raw_kuid:
        params["kuid"] = _safe_id(creds, raw_kuid, "kuid")
    if raw_name:
        params["name"] = raw_name
    data = _request_json(creds, "GET", "/skill/knowledge_view", params=params)
    if not isinstance(data, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return data


def _create_knowledge_view(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    body: dict[str, Any] = {"name": _required_text(creds, args.get("name"), "name")}
    for field in ("desc", "img"):
        if args.get(field) is not None and str(args[field]).strip():
            body[field] = str(args[field]).strip()
    data = _request_json(creds, "POST", "/skill/knowledge_view/create", body=body)
    if not isinstance(data, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return data


def _update_knowledge_view(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    body: dict[str, Any] = {"kuid": _safe_id(creds, args.get("kuid"), "kuid")}
    for field in ("name", "desc", "cover_img"):
        if field in args and args[field] is not None:
            body[field] = str(args[field]).strip()
    data = _request_json(creds, "POST", "/skill/knowledge_view/update", body=body)
    return data if isinstance(data, dict) else {"updated": True, "data": data}


def _get_share_link(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    kuid = _safe_id(creds, args.get("kuid"), "kuid")
    data = _request_json(creds, "GET", "/skill/knowledge_view/share_link", params={"kuid": kuid})
    if not isinstance(data, dict):
        raise ValueError(_text(creds, "invalid_response"))
    return data


def _ask_knowledge_base(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    question = _required_text(creds, args.get("input"), "input")
    raw_kuids = args.get("kuids")
    if raw_kuids is None:
        raw_kuids = creds.get("knowledge_view_kuids")
    resolved_kuids: list[str] = []
    if raw_kuids:
        try:
            parsed = normalize_wps_knowledgebase_kuids(raw_kuids)
        except ValueError as exc:
            raise ValueError(_text(creds, "invalid_kuids")) from exc
        resolved_kuids = [_safe_id(creds, item, "kuid") for item in parsed]
    body: dict[str, Any] = {"input": question}
    if resolved_kuids:
        body["kuids"] = resolved_kuids
    else:
        body["scope"] = "all_wiki"
    if args.get("use_web_search"):
        body["use_web_search"] = True
    if args.get("switch_thinking"):
        body["switch_thinking"] = True
    return _request_ask_sse(creds, body)


def _list_files(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    params: dict[str, Any] = {"kuid": _safe_id(creds, args.get("kuid"), "kuid")}
    params.update(_page_params(args))
    data = _request_json(creds, "GET", "/skill/file/list", params=params)
    if isinstance(data, dict):
        out = dict(data)
        for list_key in ("files", "items", "list"):
            rows = out.get(list_key)
            if isinstance(rows, list):
                out[list_key] = [
                    _annotate_file_item(row) if isinstance(row, dict) else row for row in rows
                ]
        return out
    if isinstance(data, list):
        return {
            "files": [_annotate_file_item(row) if isinstance(row, dict) else row for row in data]
        }
    raise ValueError(_text(creds, "invalid_response"))


def _read_file_content(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    kuid = _safe_id(creds, args.get("kuid"), "kuid")
    params: dict[str, Any] = {"kuid": kuid}
    fmt = str(args.get("format") or "").strip()
    if fmt:
        if fmt not in _CONTENT_FORMATS:
            raise ValueError(_text(creds, "field_required", field="format"))
        params["format"] = fmt
    data = _request_json(creds, "GET", "/skill/file/content", params=params)
    if not isinstance(data, dict):
        raise ValueError(_text(creds, "invalid_response"))
    content = str(data.get("content") or "")
    out: dict[str, Any] = {
        "kuid": kuid,
        "title": data.get("title"),
        "format": data.get("format") or fmt or "plain",
        "content": content[:_CONTENT_CHARS],
        "truncated": len(content) > _CONTENT_CHARS,
    }
    web_url = _kdocs_file_url(kuid)
    if web_url:
        out["web_url"] = web_url
    return out


def _download_file(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    kuid = _safe_id(creds, args.get("kuid"), "kuid")
    body: dict[str, Any] = {"kuid": kuid}
    response_type = str(args.get("response_type") or "").strip()
    if response_type:
        body["response_type"] = response_type
    data = _request_json(creds, "POST", "/skill/file/download", body=body)
    if not isinstance(data, dict):
        raise ValueError(_text(creds, "invalid_response"))
    out = _annotate_file_item(data)
    for b64_key in ("file_base64", "base64"):
        raw_b64 = out.get(b64_key)
        if isinstance(raw_b64, str) and len(raw_b64) > _MAX_DOWNLOAD_BASE64_CHARS:
            out.pop(b64_key, None)
            out["too_large_for_inline_base64"] = True
            out["base64_length"] = len(raw_b64)
            out["hint"] = (
                "File exceeds inline base64 limit; retry with response_type='download_link'."
            )
    return out


def _create_file(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    kuid = _safe_id(creds, args.get("kuid"), "kuid")
    doc_type = _required_text(creds, args.get("doc_type"), "doc_type")
    if doc_type not in _DOC_TYPES:
        raise ValueError(_text(creds, "field_required", field="doc_type"))
    title = _required_text(creds, args.get("title"), "title")
    data = _request_json(
        creds,
        "POST",
        "/skill/file/create",
        body={"kuid": kuid, "doc_type": doc_type, "title": title},
    )
    if isinstance(data, dict):
        return _annotate_file_item(data)
    return {"created": True, "data": data}


def _rename_file(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    kuid = _safe_id(creds, args.get("kuid"), "kuid")
    title = _required_text(creds, args.get("title"), "title")
    data = _request_json(creds, "POST", "/skill/file/rename", body={"kuid": kuid, "title": title})
    if isinstance(data, dict):
        return _annotate_file_item(data)
    return {"renamed": True, "kuid": kuid, "title": title}


def _convert_markdown_to_otl(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    kuid = _safe_id(creds, args.get("kuid"), "kuid")
    title = _required_text(creds, args.get("title"), "title")
    content = _required_text(creds, args.get("content"), "content", strip=False)
    body: dict[str, Any] = {"kuid": kuid, "title": title, "content": content}
    from_fmt = str(args.get("from_format") or "").strip()
    if from_fmt:
        body["from"] = from_fmt
    to_fmt = str(args.get("to_format") or "").strip()
    if to_fmt:
        body["to"] = to_fmt
    data = _request_json(creds, "POST", "/skill/file/convert", body=body)
    if isinstance(data, dict):
        return _annotate_file_item(data)
    return {"converted": True, "data": data}


def _upload_file(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    drive_id = _safe_id(creds, args.get("drive_id"), "drive_id")
    filename = _safe_filename(creds, args.get("filename"))
    has_text = "content" in args and args["content"] is not None
    has_b64 = "content_base64" in args and args["content_base64"] is not None
    if has_text == has_b64:
        raise ValueError(_text(creds, "upload_content_required"))
    if has_text:
        raw_bytes = str(args["content"]).encode("utf-8")
    else:
        try:
            raw_bytes = base64.b64decode(str(args["content_base64"]), validate=True)
        except (binascii.Error, ValueError, TypeError) as exc:
            raise ValueError(_text(creds, "invalid_base64")) from exc
    if len(raw_bytes) > _MAX_UPLOAD_BYTES:
        raise ValueError(_text(creds, "upload_too_large"))
    form_data: dict[str, str] = {"drive_id": drive_id}
    parent_link_id = str(args.get("parent_link_id") or "").strip()
    if parent_link_id:
        form_data["parent_link_id"] = _safe_id(creds, parent_link_id, "parent_link_id")
    data = _request_json(
        creds,
        "POST",
        "/skill/file/upload",
        form_data=form_data,
        files={"files": (filename, raw_bytes, "application/octet-stream")},
    )
    if isinstance(data, dict):
        return _annotate_file_item(data)
    return {"uploaded": True, "data": data}


def _import_cloud_files(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    kuid = _safe_id(creds, args.get("kuid"), "kuid")
    action = _required_text(creds, args.get("action"), "action")
    if action not in {"copy", "shortcut"}:
        raise ValueError(_text(creds, "field_required", field="action"))
    file_ids = _safe_id_list(creds, args.get("file_ids"), "file_ids")
    data = _request_json(
        creds,
        "POST",
        "/skill/file/import",
        body={"kuid": kuid, "action": action, "file_ids": file_ids},
    )
    return data if isinstance(data, dict) else {"imported": True, "data": data}


def _move_files(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    body: dict[str, Any] = {
        "drive_id": _safe_id(creds, args.get("drive_id"), "drive_id"),
        "dest_drive_id": _safe_id(creds, args.get("dest_drive_id"), "dest_drive_id"),
        "space_kuid": _safe_id(creds, args.get("space_kuid"), "space_kuid"),
        "file_kuids": _safe_id_list(creds, args.get("file_kuids"), "file_kuids"),
    }
    dest_parent_id = str(args.get("dest_parent_id") or "").strip()
    if dest_parent_id:
        body["dest_parent_id"] = _safe_id(creds, dest_parent_id, "dest_parent_id")
    data = _request_json(creds, "POST", "/skill/file/move", body=body)
    return data if isinstance(data, dict) else {"moved": True, "data": data}


_DISPATCH: dict[str, Callable[[dict[str, Any], dict[str, Any]], dict[str, Any]]] = {
    "list_knowledge_views": _list_knowledge_views,
    "get_knowledge_view": _get_knowledge_view,
    "create_knowledge_view": _create_knowledge_view,
    "update_knowledge_view": _update_knowledge_view,
    "get_share_link": _get_share_link,
    "ask_knowledge_base": _ask_knowledge_base,
    "list_files": _list_files,
    "read_file_content": _read_file_content,
    "download_file": _download_file,
    "create_file": _create_file,
    "rename_file": _rename_file,
    "convert_markdown_to_otl": _convert_markdown_to_otl,
    "upload_file": _upload_file,
    "import_cloud_files": _import_cloud_files,
    "move_files": _move_files,
}


def call_tool(creds: dict[str, Any], name: str, args: dict[str, Any]) -> str:
    handler = _DISPATCH.get(name)
    if handler is None:
        raise ValueError(_text(creds, "unknown_tool", name=name))
    return json.dumps(handler(creds, args), ensure_ascii=False)


def probe_credentials(creds: dict[str, Any]) -> None:
    _request_json(creds, "GET", "/skill/knowledge_view/list", params={"page_size": 1})
