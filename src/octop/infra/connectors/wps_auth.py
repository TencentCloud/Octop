"""One-click browser & device-code login and token refresh helpers."""

from __future__ import annotations

import logging
import re
import time
import uuid
from typing import Any
from urllib.parse import quote, urlsplit, urlunsplit

import httpx

from octop.infra.connectors.builder import (
    normalize_cnb_base_url,
    normalize_wps_knowledgebase_base_url,
)

logger = logging.getLogger(__name__)

KDOCS_AUTH_GUIDE_URL = "https://mcp-center.wps.cn/kdocs-auth/auth-guide"
KDOCS_AUTH_EXCHANGE_URL = "https://api.wps.cn/office/v5/ai/skill_hub/wps_auth/exchange"

WPS_LOGIN_URL = "https://account.wps.cn/login"
KWIKI_AUTH_PREFIX = "/kwiki/api/v1/skills_hub/access_token"
KWIKI_CALLBACK_PATH = "/kwiki/api/v1/skills_hub/callback"
_KWIKI_CLI_VER = "2.0.3"
_KWIKI_CLI_SOURCE = "octop"

CNB_OAUTH_CLIENT_ID = "cnb_cli"
CNB_DEVICE_AUTH_PATH = "/oauth2/device/auth"
CNB_OAUTH_TOKEN_PATH = "/oauth2/token"
CNB_DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code"

_AUTH_CODE_RE = re.compile(r"^[A-Za-z0-9._-]{8,512}$")
WPS_BROWSER_LOGIN_KINDS = frozenset({"kdocs", "wps-knowledgebase", "cnb"})
BROWSER_LOGIN_KINDS = WPS_BROWSER_LOGIN_KINDS


def _validate_code(code: str) -> str:
    cleaned = code.strip()
    if not _AUTH_CODE_RE.fullmatch(cleaned):
        raise ValueError("invalid authorization code")
    return cleaned


def _kwiki_headers() -> dict[str, str]:
    return {
        "Accept": "application/json",
        "X-Kwiki-Cli-Ver": _KWIKI_CLI_VER,
        "X-Kwiki-Cli-Source": _KWIKI_CLI_SOURCE,
    }


def _safe_expires_in(raw: Any) -> int | None:
    if raw is None or isinstance(raw, bool):
        return None
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def cnb_platform_url_from_base_url(base_url: str = "") -> str:
    """Derive CNB OAuth web platform origin (e.g. https://cnb.cool) from API URL."""
    api_url = normalize_cnb_base_url(base_url)
    parsed = urlsplit(api_url)
    host = (parsed.hostname or "").lower()
    if host.startswith("api.") and len(host) > 4:
        host = host[4:]
    netloc = f"[{host}]" if ":" in host else host
    if parsed.port is not None:
        netloc = f"{netloc}:{parsed.port}"
    return urlunsplit((parsed.scheme, netloc, "", "", ""))


def _validate_cnb_authorize_url(url: str, *, platform_url: str) -> str:
    parsed = urlsplit(url.strip())
    platform = urlsplit(platform_url)
    host = (parsed.hostname or "").lower()
    p_host = (platform.hostname or "").lower()
    if (
        parsed.scheme != platform.scheme
        or not host
        or parsed.username is not None
        or parsed.password is not None
        or (host != p_host and not host.endswith(f".{p_host}"))
    ):
        raise ValueError("CNB login returned invalid authorize URL")
    return url.strip()


async def start_wps_browser_login(kind: str, *, base_url: str = "") -> dict[str, Any]:
    """Create a browser or OAuth2 device-code login session for supported connectors."""
    if kind == "kdocs":
        code = str(uuid.uuid4())
        authorize_url = f"{KDOCS_AUTH_GUIDE_URL}?auth_code={quote(code, safe='')}"
        return {"kind": "kdocs", "code": code, "authorize_url": authorize_url, "expires_in": 300}

    if kind == "wps-knowledgebase":
        origin = normalize_wps_knowledgebase_base_url(base_url)
        try:
            async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
                resp = await client.post(
                    f"{origin}{KWIKI_AUTH_PREFIX}/code/generate",
                    headers=_kwiki_headers(),
                )
        except httpx.HTTPError as exc:
            logger.warning("failed to start WPS login: %s", exc)
            raise ValueError("failed to start WPS login: network error") from exc
        if resp.is_redirect or resp.status_code != 200:
            raise ValueError(f"WPS login start failed: HTTP {resp.status_code}")
        try:
            payload = resp.json()
        except ValueError as exc:
            raise ValueError("WPS login start returned invalid JSON") from exc
        if not isinstance(payload, dict) or payload.get("code") != 0:
            msg = payload.get("msg") if isinstance(payload, dict) else None
            raise ValueError(f"WPS login start failed: {msg or 'unexpected response'}")
        data = payload.get("data")
        raw_code = str(data.get("code") or "") if isinstance(data, dict) else ""
        code = _validate_code(raw_code)
        cb = f"{origin}{KWIKI_CALLBACK_PATH}?code={quote(code, safe='')}"
        authorize_url = f"{WPS_LOGIN_URL}?cb={quote(cb, safe='')}&t={int(time.time() * 1000)}"
        return {
            "kind": "wps-knowledgebase",
            "code": code,
            "authorize_url": authorize_url,
            "expires_in": 300,
        }

    if kind == "cnb":
        platform_url = cnb_platform_url_from_base_url(base_url)
        try:
            async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
                resp = await client.post(
                    f"{platform_url}{CNB_DEVICE_AUTH_PATH}",
                    data={"client_id": CNB_OAUTH_CLIENT_ID},
                    headers={"Accept": "application/json"},
                )
        except httpx.HTTPError as exc:
            logger.warning("failed to start CNB login: %s", exc)
            raise ValueError("failed to start CNB login: network error") from exc
        if resp.is_redirect or resp.status_code != 200:
            raise ValueError(f"CNB login start failed: HTTP {resp.status_code}")
        try:
            payload = resp.json()
        except ValueError as exc:
            raise ValueError("CNB login start returned invalid JSON") from exc
        if not isinstance(payload, dict):
            raise ValueError("CNB login start failed: unexpected response")
        code = _validate_code(str(payload.get("device_code") or ""))
        user_code = str(payload.get("user_code") or "").strip()
        raw_url = str(payload.get("verification_uri_complete") or "").strip()
        if not raw_url:
            raw_url = str(payload.get("verification_uri") or "").strip()
            if raw_url and user_code and "user_code=" not in raw_url:
                sep = "&" if "?" in raw_url else "?"
                raw_url = f"{raw_url}{sep}user_code={quote(user_code, safe='')}"
        authorize_url = _validate_cnb_authorize_url(raw_url, platform_url=platform_url)
        expires_in = _safe_expires_in(payload.get("expires_in")) or 300
        raw_interval = _safe_expires_in(payload.get("interval")) or 5
        interval = max(2, min(raw_interval, 30))
        result: dict[str, Any] = {
            "kind": "cnb",
            "code": code,
            "authorize_url": authorize_url,
            "expires_in": expires_in,
            "interval": interval,
        }
        if user_code:
            result["user_code"] = user_code
        return result

    raise ValueError(f"unsupported browser login kind: {kind}")


async def _poll_kdocs_login(code: str, *, locale: str) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
        resp = await client.post(
            KDOCS_AUTH_EXCHANGE_URL,
            json={"code": code},
            headers={"Accept": "application/json"},
        )
    if resp.is_redirect:
        return {"status": "error", "error": "unexpected redirect"}
    if resp.status_code >= 500:
        return {"status": "pending"}
    try:
        payload = resp.json()
    except ValueError:
        return {"status": "error", "error": f"invalid response (HTTP {resp.status_code})"}
    if not isinstance(payload, dict):
        return {"status": "error", "error": f"invalid response (HTTP {resp.status_code})"}

    raw_rc = payload.get("code")
    rc = "" if raw_rc is None else str(raw_rc)
    data = payload.get("data")
    raw_token = data.get("token") if isinstance(data, dict) else payload.get("token")
    if rc == "200" and isinstance(raw_token, str) and raw_token.strip():
        raw_exp = data.get("expires_in") if isinstance(data, dict) else payload.get("expires_in")
        out: dict[str, Any] = {"status": "authorized", "token": raw_token.strip()}
        expires_in = _safe_expires_in(raw_exp)
        if expires_in is not None:
            out["expires_in"] = expires_in
        return out
    if rc == "202" or rc.startswith("5"):
        return {"status": "pending"}
    if rc == "403":
        msg = (
            "金山文档 MCP 仅支持 WPS 个人账号，企业账号不可用"
            if locale.startswith("zh")
            else "KDocs MCP only supports personal WPS accounts; enterprise accounts are not supported."
        )
        return {"status": "error", "error": msg}
    if rc == "409":
        msg = "本次授权已取消" if locale.startswith("zh") else "Authorization was cancelled."
        return {"status": "cancelled", "error": msg}
    err_msg = str(
        payload.get("message") or payload.get("msg") or f"auth failed ({rc or resp.status_code})"
    )
    return {"status": "error", "error": err_msg}


def _extract_kwiki_token(payload: dict[str, Any]) -> str:
    data = payload.get("data")
    for container in (data, payload):
        if not isinstance(container, dict):
            continue
        for key in ("access_token", "token", "accessToken"):
            value = container.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    return ""


async def _poll_kwiki_login(code: str, *, origin: str) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
        resp = await client.post(
            f"{origin}{KWIKI_AUTH_PREFIX}/exchange",
            json={"code": code},
            headers=_kwiki_headers(),
        )
    if resp.is_redirect:
        return {"status": "error", "error": "unexpected redirect"}
    if resp.status_code == 202 or resp.status_code >= 500:
        return {"status": "pending"}
    try:
        payload = resp.json()
    except ValueError:
        return {"status": "error", "error": f"invalid response (HTTP {resp.status_code})"}
    if not isinstance(payload, dict):
        return {"status": "error", "error": f"invalid response (HTTP {resp.status_code})"}

    api_code = payload.get("code")
    if resp.status_code == 200 and api_code == 0:
        token = _extract_kwiki_token(payload)
        if token:
            out: dict[str, Any] = {"status": "authorized", "token": token}
            data = payload.get("data")
            expires_in = _safe_expires_in(
                data.get("expires_in") if isinstance(data, dict) else payload.get("expires_in")
            )
            if expires_in is not None:
                out["expires_in"] = expires_in
            return out
        if payload.get("data") is None and "wait" in str(payload.get("msg") or "").lower():
            return {"status": "pending"}
    err_msg = str(payload.get("msg") or payload.get("message") or f"HTTP {resp.status_code}")
    return {"status": "error", "error": err_msg}


async def _poll_cnb_login(code: str, *, platform_url: str, locale: str) -> dict[str, Any]:
    async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
        resp = await client.post(
            f"{platform_url}{CNB_OAUTH_TOKEN_PATH}",
            data={
                "grant_type": CNB_DEVICE_GRANT_TYPE,
                "device_code": code,
                "client_id": CNB_OAUTH_CLIENT_ID,
            },
            headers={"Accept": "application/json"},
        )
    if resp.is_redirect:
        return {"status": "error", "error": "unexpected redirect"}
    if resp.status_code >= 500:
        return {"status": "pending"}
    try:
        payload = resp.json()
    except ValueError:
        return {"status": "error", "error": f"invalid response (HTTP {resp.status_code})"}
    if not isinstance(payload, dict):
        return {"status": "error", "error": f"invalid response (HTTP {resp.status_code})"}

    access_token = str(payload.get("access_token") or "").strip()
    if resp.status_code == 200 and access_token:
        out: dict[str, Any] = {
            "status": "authorized",
            "token": access_token,
            "oauth_client_id": CNB_OAUTH_CLIENT_ID,
        }
        refresh_token = str(payload.get("refresh_token") or "").strip()
        if refresh_token:
            out["refresh_token"] = refresh_token
        expires_in = _safe_expires_in(payload.get("expires_in"))
        if expires_in is not None:
            out["expires_in"] = expires_in
        return out

    err = str(payload.get("error") or "").strip().lower()
    if err == "authorization_pending":
        return {"status": "pending"}
    if err == "slow_down":
        return {"status": "pending", "slow_down": True}
    if err == "access_denied":
        msg = "本次授权已取消" if locale.startswith("zh") else "Authorization was cancelled."
        return {"status": "cancelled", "error": msg}
    if err == "expired_token":
        msg = (
            "设备码已过期，请重新点击一键授权"
            if locale.startswith("zh")
            else "Device code expired; please authorize again."
        )
        return {"status": "error", "error": msg}
    err_msg = str(payload.get("error_description") or err or f"HTTP {resp.status_code}")
    return {"status": "error", "error": err_msg}


def _parse_cnb_refresh_response(
    resp: httpx.Response, *, fallback_refresh_token: str, client_id: str
) -> dict[str, Any]:
    if resp.is_redirect or resp.status_code != 200:
        raise ValueError(f"CNB token refresh failed: HTTP {resp.status_code}")
    try:
        payload = resp.json()
    except ValueError as exc:
        raise ValueError("CNB token refresh returned invalid JSON") from exc
    if not isinstance(payload, dict):
        raise ValueError("CNB token refresh returned unexpected response")
    new_token = str(payload.get("access_token") or "").strip()
    if not new_token:
        raise ValueError("CNB token refresh response missing access_token")
    new_refresh = str(payload.get("refresh_token") or "").strip() or fallback_refresh_token
    out: dict[str, Any] = {
        "token": new_token,
        "refresh_token": new_refresh,
        "oauth_client_id": client_id,
    }
    expires_in = _safe_expires_in(payload.get("expires_in"))
    if expires_in is not None:
        out["expires_at"] = int(time.time()) + expires_in
    return out


def refresh_cnb_oauth_token_sync(
    *,
    base_url: str,
    refresh_token: str,
    client_id: str = CNB_OAUTH_CLIENT_ID,
    client_cls: Any = None,
) -> dict[str, Any]:
    """Synchronously refresh an expiring CNB OAuth access token."""
    cleaned_refresh = refresh_token.strip()
    if not cleaned_refresh:
        raise ValueError("refresh_token is required")
    cid = client_id.strip() or CNB_OAUTH_CLIENT_ID
    platform_url = cnb_platform_url_from_base_url(base_url)
    client_factory = client_cls or httpx.Client
    with client_factory(timeout=15.0, follow_redirects=False) as client:
        resp = client.post(
            f"{platform_url}{CNB_OAUTH_TOKEN_PATH}",
            data={
                "grant_type": "refresh_token",
                "refresh_token": cleaned_refresh,
                "client_id": cid,
            },
            headers={"Accept": "application/json"},
        )
    return _parse_cnb_refresh_response(resp, fallback_refresh_token=cleaned_refresh, client_id=cid)


async def refresh_cnb_oauth_token_async(
    *,
    base_url: str,
    refresh_token: str,
    client_id: str = CNB_OAUTH_CLIENT_ID,
) -> dict[str, Any]:
    """Asynchronously refresh an expiring CNB OAuth access token."""
    cleaned_refresh = refresh_token.strip()
    if not cleaned_refresh:
        raise ValueError("refresh_token is required")
    cid = client_id.strip() or CNB_OAUTH_CLIENT_ID
    platform_url = cnb_platform_url_from_base_url(base_url)
    async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
        resp = await client.post(
            f"{platform_url}{CNB_OAUTH_TOKEN_PATH}",
            data={
                "grant_type": "refresh_token",
                "refresh_token": cleaned_refresh,
                "client_id": cid,
            },
            headers={"Accept": "application/json"},
        )
    return _parse_cnb_refresh_response(resp, fallback_refresh_token=cleaned_refresh, client_id=cid)


async def poll_wps_browser_login(
    kind: str,
    code: str,
    *,
    base_url: str = "",
    locale: str = "en",
) -> dict[str, Any]:
    """Poll one step of browser or device-code authorization."""
    cleaned = _validate_code(code)
    if kind not in WPS_BROWSER_LOGIN_KINDS:
        raise ValueError(f"unsupported browser login kind: {kind}")
    origin = normalize_wps_knowledgebase_base_url(base_url) if kind == "wps-knowledgebase" else ""
    cnb_origin = cnb_platform_url_from_base_url(base_url) if kind == "cnb" else ""
    try:
        if kind == "kdocs":
            return await _poll_kdocs_login(cleaned, locale=locale)
        if kind == "cnb":
            return await _poll_cnb_login(cleaned, platform_url=cnb_origin, locale=locale)
        return await _poll_kwiki_login(cleaned, origin=origin)
    except httpx.HTTPError:
        return {"status": "pending"}
