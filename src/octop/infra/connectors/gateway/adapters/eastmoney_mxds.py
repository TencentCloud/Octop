"""Eastmoney Miaoxiang (东方财富妙想 FinSkillsHub) gateway adapter."""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

import httpx

from octop.i18n import tr
from octop.infra.connectors.builder import (
    EASTMONEY_FINSKILLSHUB_BASE_URL,
    normalize_eastmoney_mxds_api_key,
)

_MAX_TABLE_POINTS = 120
_MAX_PARTIAL_RESULTS_CHARS = 6000
_MAX_MANAGE_DATA_CHARS = 10000
_MAX_SECU_LIST = 20

_OK_CODES = frozenset({"0", "100", "200"})
_AUTH_ERROR_CODES = frozenset({"114", "115", "116", "401", "403"})
_QUOTA_ERROR_CODES = frozenset({"113"})

TOOLS: list[dict[str, Any]] = [
    {
        "name": "query_financial_data",
        "description": (
            "Query real-time market quotes, valuation, financials, fund/bond/index data, and "
            "corporate fundamentals using natural language via Eastmoney FinSkillsHub."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "minLength": 1,
                    "description": (
                        "Natural-language financial data query, e.g. '东方财富最新价和市盈率'"
                    ),
                },
            },
            "required": ["query"],
        },
    },
    {
        "name": "search_financial_news",
        "description": (
            "Search financial news, brokerage research reports, announcements, and market "
            "interpretations via Eastmoney FinSkillsHub."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "minLength": 1,
                    "description": (
                        "Natural-language news/research search query, e.g. '贵州茅台最新研报'"
                    ),
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 20,
                    "description": "Maximum number of items to return (1-20); default 8",
                },
                "max_content_chars": {
                    "type": "integer",
                    "minimum": 200,
                    "maximum": 4000,
                    "description": "Max characters kept per item body (200-4000); default 1500",
                },
            },
            "required": ["query"],
        },
    },
    {
        "name": "screen_stocks",
        "description": (
            "Screen stocks or sectors by market, technical, or financial conditions in natural "
            "language via Eastmoney FinSkillsHub."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "keyword": {
                    "type": "string",
                    "minLength": 1,
                    "description": (
                        "Natural-language screening condition, e.g. '创业板市盈率最低的10只股票'"
                    ),
                },
                "page_no": {
                    "type": "integer",
                    "minimum": 1,
                    "description": "Page number; default 1",
                },
                "page_size": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 100,
                    "description": "Rows per page (1-100); default 20",
                },
            },
            "required": ["keyword"],
        },
    },
    {
        "name": "get_watchlist",
        "description": (
            "Fetch the user's Eastmoney self-select stock watchlist with current market metrics."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 200,
                    "description": "Maximum watchlist rows to return (1-200); default 50",
                },
            },
        },
    },
    {
        "name": "manage_watchlist",
        "description": (
            "Add or remove stocks in the user's Eastmoney watchlist using a natural-language "
            "instruction."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "minLength": 1,
                    "description": (
                        "Natural-language watchlist command, e.g. '把贵州茅台添加到我的自选股列表'"
                    ),
                },
            },
            "required": ["query"],
        },
    },
]


def list_tools() -> list[dict[str, Any]]:
    return TOOLS


def _locale(creds: dict[str, Any]) -> str:
    return str(creds.get("_locale") or "zh")


def _text(creds: dict[str, Any], key: str, **kwargs: object) -> str:
    return tr(f"eastmoney_mxds.{key}", locale=_locale(creds), **kwargs)


def _api_key(creds: dict[str, Any]) -> str:
    raw = str(creds.get("api_key") or creds.get("token") or "")
    try:
        return normalize_eastmoney_mxds_api_key(raw)
    except ValueError as exc:
        raise ValueError(_text(creds, "api_key_required")) from exc


def _headers(api_key: str) -> dict[str, str]:
    return {
        "apikey": api_key,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "octop-connector/0.1",
    }


def _sanitize_reason(raw: str, api_key: str) -> str:
    cleaned = raw.replace(api_key, "***") if api_key else raw
    return cleaned.strip()[:300]


def _extract_http_error_reason(response: httpx.Response, api_key: str) -> str:
    raw_text = response.text
    try:
        parsed = response.json()
    except ValueError:
        parsed = None
    if isinstance(parsed, dict):
        for field in ("message", "msg", "error", "detail"):
            val = parsed.get(field)
            if val is not None and str(val).strip():
                return _sanitize_reason(str(val), api_key)
    if raw_text.strip():
        return _sanitize_reason(raw_text, api_key)
    return str(response.status_code)


def _norm_code(value: Any) -> str | None:
    if value is None or isinstance(value, bool):
        return None
    text = str(value).strip()
    return text or None


def _raise_for_envelope_layer(
    creds: dict[str, Any],
    layer: dict[str, Any],
    api_key: str,
) -> None:
    reason_raw = str(layer.get("message") or layer.get("msg") or layer.get("error") or "").strip()
    code_str = _norm_code(layer.get("code"))
    status_str = _norm_code(layer.get("status"))
    for candidate in (code_str, status_str):
        if candidate in _QUOTA_ERROR_CODES:
            reason = _sanitize_reason(reason_raw or candidate, api_key)
            raise ValueError(_text(creds, "quota_exceeded", reason=reason))
        if candidate in _AUTH_ERROR_CODES:
            reason = _sanitize_reason(reason_raw or candidate, api_key)
            raise ValueError(_text(creds, "auth_error", reason=reason))

    failed = layer.get("success") is False
    bad_code = code_str is not None and code_str not in _OK_CODES
    bad_status = status_str is not None and status_str not in _OK_CODES
    if failed or bad_code or bad_status:
        err_code = (
            code_str if bad_code else (status_str if bad_status else (code_str or status_str or ""))
        )
        reason = _sanitize_reason(reason_raw or err_code or "error", api_key)
        if not err_code:
            err_code = "error"
        raise ValueError(_text(creds, "api_error", code=err_code, reason=reason))


def _check_api_envelope(creds: dict[str, Any], payload: Any, api_key: str) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError(_text(creds, "invalid_response"))
    _raise_for_envelope_layer(creds, payload, api_key)
    inner = payload.get("data")
    if isinstance(inner, dict):
        _raise_for_envelope_layer(creds, inner, api_key)
    return payload


def _inner_data(payload: dict[str, Any]) -> dict[str, Any]:
    outer = payload.get("data")
    if not isinstance(outer, dict):
        return payload
    nested = outer.get("data")
    if isinstance(nested, dict) and any(
        key in outer for key in ("status", "code", "requestId", "message")
    ):
        return nested
    return outer


def _post_json(
    creds: dict[str, Any],
    route: str,
    json_body: dict[str, Any],
    *,
    timeout: float = 45.0,
) -> dict[str, Any]:
    api_key = _api_key(creds)
    url = f"{EASTMONEY_FINSKILLSHUB_BASE_URL}{route}"
    try:
        with httpx.Client(timeout=timeout, follow_redirects=False) as client:
            response = client.post(url, headers=_headers(api_key), json=json_body)
    except httpx.HTTPError as exc:
        raise ValueError(_text(creds, "network_error")) from exc

    if response.is_redirect:
        raise ValueError(_text(creds, "http_error", status=response.status_code, reason="redirect"))
    if response.status_code in (401, 403):
        reason = _extract_http_error_reason(response, api_key)
        raise ValueError(_text(creds, "auth_error", reason=reason))
    if response.status_code >= 400:
        reason = _extract_http_error_reason(response, api_key)
        raise ValueError(_text(creds, "http_error", status=response.status_code, reason=reason))

    try:
        payload = response.json()
    except ValueError as exc:
        raise ValueError(_text(creds, "invalid_response")) from exc
    return _check_api_envelope(creds, payload, api_key)


def _clamp_int(raw: Any, *, default: int, minimum: int, maximum: int) -> int:
    if raw is None or isinstance(raw, bool):
        return default
    try:
        val = int(raw)
    except (TypeError, ValueError):
        return default
    return max(minimum, min(val, maximum))


def _format_data_table(item: dict[str, Any]) -> dict[str, Any]:
    raw_table = item.get("table")
    if not isinstance(raw_table, dict) or not raw_table:
        alt_table = item.get("rawTable")
        raw_table = alt_table if isinstance(alt_table, dict) else {}

    name_map_raw = item.get("nameMap")
    name_map: dict[str, str] = (
        {str(k): str(v) for k, v in name_map_raw.items() if v is not None}
        if isinstance(name_map_raw, dict)
        else {}
    )
    order_raw = item.get("indicatorOrder")
    ordered_codes: list[str] = []
    if isinstance(order_raw, list):
        for code in order_raw:
            code_str = str(code)
            if code_str != "headName" and code_str in raw_table and code_str not in ordered_codes:
                ordered_codes.append(code_str)
    for key in raw_table:
        key_str = str(key)
        if key_str != "headName" and key_str not in ordered_codes:
            ordered_codes.append(key_str)

    columns: dict[str, list[Any]] = {}
    truncated = False
    head_vals = raw_table.get("headName")
    if isinstance(head_vals, list):
        if len(head_vals) > _MAX_TABLE_POINTS:
            truncated = True
        head_label = str(name_map.get("headName") or name_map.get("headNameSub") or "headName")
        columns[head_label] = list(head_vals[:_MAX_TABLE_POINTS])

    for code in ordered_codes:
        series = raw_table.get(code)
        if not isinstance(series, list):
            values = [series] if series is not None else []
        else:
            if len(series) > _MAX_TABLE_POINTS:
                truncated = True
            values = list(series[:_MAX_TABLE_POINTS])
        label = str(name_map.get(code) or code).strip() or code
        col_name = label if label not in columns else f"{label} ({code})"
        columns[col_name] = values

    out: dict[str, Any] = {}
    for key in ("code", "entityName", "title", "dataType"):
        if item.get(key) is not None:
            out[key] = item.get(key)
    field = item.get("field")
    if isinstance(field, dict):
        out["field"] = {
            k: field[k]
            for k in (
                "returnCode",
                "returnName",
                "startDate",
                "endDate",
                "dateGranularity",
            )
            if k in field and field[k] is not None
        }
    out["columns"] = columns
    out["nameMap"] = name_map
    out["truncated"] = truncated
    return out


def _query_financial_data(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    query = str(args.get("query") or args.get("toolQuery") or "").strip()
    if not query:
        raise ValueError(_text(creds, "field_required", field="query"))
    payload = _post_json(creds, "/api/claw/query", {"toolQuery": query})
    inner = _inner_data(payload)
    dto = (
        inner["searchDataResultDTO"]
        if isinstance(inner.get("searchDataResultDTO"), dict)
        else inner
    )
    raw_tables = dto.get("dataTableDTOList")
    tables = [
        _format_data_table(item)
        for item in (raw_tables if isinstance(raw_tables, list) else [])
        if isinstance(item, dict)
    ]
    out: dict[str, Any] = {
        "questionId": dto.get("questionId"),
        "tables": tables,
    }
    if dto.get("condition") is not None:
        out["condition"] = dto.get("condition")
    if isinstance(dto.get("entityTagDTOList"), list):
        out["entityTagDTOList"] = dto["entityTagDTOList"]
    if inner.get("tableTruncated") is not None:
        out["tableTruncated"] = inner.get("tableTruncated")
    if inner.get("message"):
        out["message"] = inner.get("message")
    return out


def _search_financial_news(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    query = str(args.get("query") or "").strip()
    if not query:
        raise ValueError(_text(creds, "field_required", field="query"))
    limit = _clamp_int(args.get("limit"), default=8, minimum=1, maximum=20)
    max_chars = _clamp_int(args.get("max_content_chars"), default=1500, minimum=200, maximum=4000)

    payload = _post_json(creds, "/api/claw/news-search", {"query": query})
    inner = _inner_data(payload)
    llm_resp = inner.get("llmSearchResponse")
    raw_items: Any = None
    if isinstance(llm_resp, dict):
        raw_items = llm_resp.get("data")
    if not isinstance(raw_items, list):
        alt = inner.get("data")
        raw_items = alt if isinstance(alt, list) else []

    formatted: list[dict[str, Any]] = []
    for raw in raw_items[:limit]:
        if not isinstance(raw, dict):
            continue
        entry: dict[str, Any] = {}
        for key in (
            "code",
            "title",
            "date",
            "informationType",
            "entityFullName",
            "insName",
            "rating",
            "emRatingName",
            "jumpUrl",
        ):
            val = raw.get(key)
            if val is not None and val != "":
                entry[key] = val
        secu_list = raw.get("secuList")
        if isinstance(secu_list, list) and secu_list:
            entry["secuList"] = secu_list[:_MAX_SECU_LIST]
        body = str(raw.get("content") or raw.get("trunk") or "").strip()
        if body:
            entry["content"] = body[:max_chars]
            entry["content_truncated"] = len(body) > max_chars
        formatted.append(entry)

    return {
        "query": query,
        "total_returned": len(raw_items),
        "items": formatted,
        "truncated": len(raw_items) > limit,
    }


def _format_select_stock_result(inner: dict[str, Any], *, row_limit: int) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key in ("selectType", "totalCondition", "securityCount"):
        if inner.get(key) is not None:
            out[key] = inner.get(key)
    if isinstance(inner.get("responseConditionList"), list):
        out["responseConditionList"] = inner.get("responseConditionList")
    partial = inner.get("partialResults")
    if isinstance(partial, str) and partial.strip():
        out["partialResults"] = partial[:_MAX_PARTIAL_RESULTS_CHARS]

    all_results = inner.get("allResults")
    result_block = (
        all_results.get("result")
        if isinstance(all_results, dict) and isinstance(all_results.get("result"), dict)
        else {}
    )
    if result_block:
        cols = [
            {
                k: col[k]
                for k in ("key", "title", "unit", "dateMsg")
                if k in col and col[k] is not None
            }
            for col in (result_block.get("columns") or [])
            if isinstance(col, dict)
        ]
        rows_raw = result_block.get("dataList")
        rows_list = (
            [r for r in rows_raw if isinstance(r, dict)] if isinstance(rows_raw, list) else []
        )
        out["total"] = result_block.get("total")
        out["columns"] = cols
        out["dataList"] = rows_list[:row_limit]
        out["rows_truncated"] = len(rows_list) > row_limit
    if inner.get("message"):
        out["message"] = inner.get("message")
    return out


def _screen_stocks(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    keyword = str(args.get("keyword") or args.get("query") or "").strip()
    if not keyword:
        raise ValueError(_text(creds, "field_required", field="keyword"))
    page_no = _clamp_int(args.get("page_no"), default=1, minimum=1, maximum=1000)
    page_size = _clamp_int(args.get("page_size"), default=20, minimum=1, maximum=100)
    payload = _post_json(
        creds,
        "/api/claw/stock-screen",
        {"keyword": keyword, "pageNo": page_no, "pageSize": page_size},
    )
    out = _format_select_stock_result(_inner_data(payload), row_limit=page_size)
    out["keyword"] = keyword
    out["page_no"] = page_no
    out["page_size"] = page_size
    return out


def _get_watchlist(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    limit = _clamp_int(args.get("limit"), default=50, minimum=1, maximum=200)
    payload = _post_json(creds, "/api/claw/self-select/get", {})
    return _format_select_stock_result(_inner_data(payload), row_limit=limit)


def _manage_watchlist(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    query = str(args.get("query") or "").strip()
    if not query:
        raise ValueError(_text(creds, "field_required", field="query"))
    payload = _post_json(creds, "/api/claw/self-select/manage", {"query": query})
    inner = _inner_data(payload)
    out: dict[str, Any] = {
        "message": payload.get("message"),
        "status": payload.get("status"),
        "code": payload.get("code"),
        "data": inner,
    }
    serialized = json.dumps(out, ensure_ascii=False)
    if len(serialized) > _MAX_MANAGE_DATA_CHARS:
        data_text = json.dumps(inner, ensure_ascii=False)[:_MAX_MANAGE_DATA_CHARS]
        out["data"] = data_text
        out["truncated"] = True
    return out


_DISPATCH: dict[str, Callable[[dict[str, Any], dict[str, Any]], dict[str, Any]]] = {
    "query_financial_data": _query_financial_data,
    "search_financial_news": _search_financial_news,
    "screen_stocks": _screen_stocks,
    "get_watchlist": _get_watchlist,
    "manage_watchlist": _manage_watchlist,
}


def call_tool(creds: dict[str, Any], name: str, args: dict[str, Any]) -> str:
    handler = _DISPATCH.get(name)
    if handler is None:
        raise ValueError(_text(creds, "unknown_tool", name=name))
    return json.dumps(handler(creds, args), ensure_ascii=False)


def probe_credentials(creds: dict[str, Any]) -> None:
    _post_json(creds, "/api/claw/self-select/get", {}, timeout=15.0)
