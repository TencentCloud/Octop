"""Probe web-search provider API keys via direct HTTP (no env mutation).

Used by ``POST /api/search/{provider_id}/test``. Credentials come from the
request body and are never written to ``os.environ``.
"""

from __future__ import annotations

import asyncio
import time
from collections.abc import Mapping
from typing import Any, Literal

import httpx

ErrorType = Literal[
    "auth_error",
    "insufficient_balance",
    "rate_limit",
    "timeout",
    "network_error",
    "invalid_config",
    "unknown",
]

_TIMEOUT_S = 30.0
_TEST_QUERY = "octop connectivity probe"
_KNOWN: frozenset[str] = frozenset({"tavily", "brave", "deepseek", "google", "kimi", "yuanbao"})
_REQUIRED: dict[str, tuple[str, ...]] = {
    "tavily": ("TAVILY_API_KEY",),
    "brave": ("BRAVE_API_KEY",),
    "deepseek": ("DEEPSEEK_API_KEY",),
    "google": ("GOOGLE_API_KEY", "GOOGLE_CSE_ID"),
    "kimi": ("MOONSHOT_API_KEY",),
    "yuanbao": ("TENCENTCLOUD_WSA_APIKEY",),
}
_KIMI_REGION_ENDPOINTS: dict[str, str] = {
    "cn": "https://api.moonshot.cn/v1/tools/search",
    "intl": "https://api.moonshot.ai/v1/tools/search",
}


def _redact_secrets(message: str, env_vars: Mapping[str, str]) -> str:
    redacted = message
    for key in _REQUIRED.get("google", ()) + (
        "TAVILY_API_KEY",
        "BRAVE_API_KEY",
        "DEEPSEEK_API_KEY",
        "MOONSHOT_API_KEY",
        "TENCENTCLOUD_WSA_APIKEY",
    ):
        secret = str(env_vars.get(key, "")).strip()
        if secret:
            redacted = redacted.replace(secret, "[REDACTED]")
    return redacted


async def probe_search_provider(
    provider_id: str,
    env_vars: Mapping[str, str],
    *,
    settings: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Run a one-shot search against ``provider_id`` using ``env_vars`` and ``settings``.

    Returns a dict matching the dashboard ``TestSearchResponse`` shape.
    """
    started = time.perf_counter()
    try:
        outcome = await asyncio.wait_for(
            _probe(provider_id, env_vars, settings=settings),
            timeout=_TIMEOUT_S,
        )
    except TimeoutError:
        outcome = {
            "success": False,
            "error": f"probe timed out after {_TIMEOUT_S:.0f}s",
            "error_type": "timeout",
        }
    except Exception as exc:  # noqa: BLE001 — surface as probe failure
        outcome = {
            "success": False,
            "error": _redact_secrets(str(exc), env_vars),
            "error_type": "unknown",
        }

    return {
        "provider_id": provider_id,
        "response_time_ms": int((time.perf_counter() - started) * 1000),
        **outcome,
    }


async def _probe(
    provider_id: str,
    env_vars: Mapping[str, str],
    *,
    settings: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    if provider_id not in _KNOWN:
        return {
            "success": False,
            "error": f"Unknown search provider: {provider_id}",
            "error_type": "invalid_config",
        }

    missing = [k for k in _REQUIRED[provider_id] if not str(env_vars.get(k, "")).strip()]
    if missing:
        return {
            "success": False,
            "error": f"missing environment variable(s): {', '.join(missing)}",
            "error_type": "invalid_config",
        }

    kimi_endpoint = _KIMI_REGION_ENDPOINTS["cn"]
    if provider_id == "kimi":
        raw_region_val = settings.get("region") if settings is not None else None
        raw_region = (
            str(raw_region_val).strip().lower() if raw_region_val is not None else ""
        ) or "cn"
        resolved = _KIMI_REGION_ENDPOINTS.get(raw_region)
        if resolved is None:
            return {
                "success": False,
                "error": f"invalid Kimi search region: {raw_region!r} (expected 'cn' or 'intl')",
                "error_type": "invalid_config",
            }
        kimi_endpoint = resolved

    creds = {k: str(env_vars[k]).strip() for k in _REQUIRED[provider_id]}
    async with httpx.AsyncClient(timeout=_TIMEOUT_S) as client:
        if provider_id == "tavily":
            return await _tavily(client, creds["TAVILY_API_KEY"])
        if provider_id == "brave":
            return await _brave(client, creds["BRAVE_API_KEY"])
        if provider_id == "deepseek":
            return await _deepseek(client, creds["DEEPSEEK_API_KEY"])
        if provider_id == "google":
            return await _google(client, creds["GOOGLE_API_KEY"], creds["GOOGLE_CSE_ID"])
        if provider_id == "kimi":
            return await _kimi(client, creds["MOONSHOT_API_KEY"], kimi_endpoint)
        return await _yuanbao(client, creds["TENCENTCLOUD_WSA_APIKEY"])


async def _tavily(client: httpx.AsyncClient, api_key: str) -> dict[str, Any]:
    response = await client.post(
        "https://api.tavily.com/search",
        headers={"Authorization": f"Bearer {api_key}"},
        json={"query": _TEST_QUERY, "max_results": 1, "search_depth": "basic"},
    )
    return _from_response(response, provider="Tavily", results_key="results")


async def _brave(client: httpx.AsyncClient, api_key: str) -> dict[str, Any]:
    response = await client.get(
        "https://api.search.brave.com/res/v1/web/search",
        headers={
            "Accept": "application/json",
            "X-Subscription-Token": api_key,
        },
        params={"q": _TEST_QUERY, "count": 1},
    )
    return _from_brave(response)


async def _deepseek(client: httpx.AsyncClient, api_key: str) -> dict[str, Any]:
    response = await client.post(
        "https://api.deepseek.com/v1/tools/search",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json={"query": _TEST_QUERY, "count": 1, "need_content": False},
    )
    return _from_response(response, provider="DeepSeek", results_key="results")


async def _google(client: httpx.AsyncClient, api_key: str, cse_id: str) -> dict[str, Any]:
    response = await client.get(
        "https://www.googleapis.com/customsearch/v1",
        params={"key": api_key, "cx": cse_id, "q": _TEST_QUERY, "num": 1},
    )
    return _from_google(response)


async def _kimi(client: httpx.AsyncClient, api_key: str, endpoint: str) -> dict[str, Any]:
    response = await client.post(
        endpoint,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json={
            "text_query": _TEST_QUERY,
            "limit": 1,
            "include_content": False,
        },
    )
    return _from_response(response, provider="Kimi", results_key="search_results")


def _from_response(
    response: httpx.Response,
    *,
    provider: str,
    results_key: str,
) -> dict[str, Any]:
    fail = _http_failure(response)
    if fail is not None:
        return fail
    try:
        payload = response.json()
    except ValueError:
        return {"success": False, "error": "invalid JSON response", "error_type": "unknown"}
    count = 0
    if isinstance(payload, dict):
        raw = payload.get(results_key)
        count = len(raw) if isinstance(raw, list) else 1
    return {
        "success": True,
        "result_count": count,
        "message": f"{provider} search test successful",
    }


def _from_brave(response: httpx.Response) -> dict[str, Any]:
    fail = _http_failure(response)
    if fail is not None:
        return fail
    try:
        payload = response.json()
    except ValueError:
        return {"success": False, "error": "invalid JSON response", "error_type": "unknown"}
    web = payload.get("web") if isinstance(payload, dict) else None
    results = web.get("results") if isinstance(web, dict) else None
    count = len(results) if isinstance(results, list) else 1
    return {
        "success": True,
        "result_count": count,
        "message": "Brave search test successful",
    }


def _from_google(response: httpx.Response) -> dict[str, Any]:
    fail = _http_failure(response)
    if fail is not None:
        return fail
    try:
        payload = response.json()
    except ValueError:
        return {"success": False, "error": "invalid JSON response", "error_type": "unknown"}
    items = payload.get("items") if isinstance(payload, dict) else None
    count = len(items) if isinstance(items, list) else 0
    return {
        "success": True,
        "result_count": count,
        "message": "Google search test successful",
    }


async def _yuanbao(client: httpx.AsyncClient, api_key: str) -> dict[str, Any]:
    response = await client.post(
        "https://api.wsa.cloud.tencent.com/SearchPro",
        headers={"Authorization": f"Bearer {api_key}"},
        json={"Query": _TEST_QUERY, "Cnt": 10},
    )
    fail = _http_failure(response)
    if fail is not None:
        return fail
    try:
        payload = response.json()
    except ValueError:
        return {"success": False, "error": "invalid JSON response", "error_type": "unknown"}
    body = payload.get("Response") if isinstance(payload, dict) else None
    error = body.get("Error") if isinstance(body, dict) else None
    if isinstance(error, dict):
        code = str(error.get("Code") or "")
        message = str(error.get("Message") or code or "Yuanbao search failed")
        if code in {"UnauthorizedOperation", "AuthFailure"}:
            error_type: ErrorType = "auth_error"
        elif code == "RequestLimitExceeded":
            error_type = "rate_limit"
        elif code in {"ResourceNotFound", "ResourceUnavailable", "InvalidParameter"}:
            error_type = "invalid_config"
        else:
            error_type = "unknown"
        return {"success": False, "error": message, "error_type": error_type}
    pages = body.get("Pages") if isinstance(body, dict) else None
    count = len(pages) if isinstance(pages, list) else 0
    return {
        "success": True,
        "result_count": count,
        "message": "Yuanbao search test successful",
    }


def _http_failure(response: httpx.Response) -> dict[str, Any] | None:
    if response.status_code < 400:
        return None
    body = (response.text or "").strip()
    detail = body[:300] if body else response.reason_phrase
    error = f"HTTP {response.status_code}: {detail}"
    if response.status_code in {401, 403}:
        error_type: ErrorType = "auth_error"
    elif response.status_code == 402:
        error_type = "insufficient_balance"
    elif response.status_code == 429:
        error_type = "rate_limit"
    else:
        error_type = "network_error" if response.status_code >= 500 else "unknown"
    return {"success": False, "error": error, "error_type": error_type}
