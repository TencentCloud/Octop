"""Build harness HTTP MCP connection specs from connector instances."""

from __future__ import annotations

import re
import secrets
import time
from collections.abc import Callable
from typing import Any
from urllib.parse import quote, urlsplit, urlunsplit

from octop.config import OctopConfig
from octop.i18n import tr
from octop.infra.connectors.catalog import (
    ConnectorCatalogEntry,
    get_catalog_entry,
    is_inprocess_gateway,
    is_mcp_oauth_remote,
    uses_internal_http_mcp,
)
from octop.infra.connectors.custom_mcp import validate_mcp_http_url
from octop.infra.connectors.mail_servers import resolve_mail_servers
from octop.infra.utils.host_dirs import assert_safe_host_file
from octop.infra.utils.ulid import new_ulid

# MCP Streamable HTTP transport (Notion, etc.) requires both content types.
_MCP_STREAMABLE_HTTP_ACCEPT = "application/json, text/event-stream"

DIDI_MCP_BASE_URL = "https://mcp.didichuxing.com/mcp-servers"
KDOCS_MCP_URL = "https://mcp-center.wps.cn/skill_hub/mcp"
KDOCS_SKILL_VERSION = "1.6.14"
EASTMONEY_FINSKILLSHUB_BASE_URL = "https://mkapi2.dfcfs.com/finskillshub"
CNB_DEFAULT_BASE_URL = "https://api.cnb.cool"
WPS_KNOWLEDGEBASE_DEFAULT_BASE_URL = "https://zhishi.wps.cn"

_SENSITIVE_HEADER_NAMES = frozenset(
    {
        "apikey",
        "authorization",
        "cookie",
        "em_api_key",
        "wyheader",
        "x-api-key",
        "x-kwiki-auth",
        "x-tencent-meeting-token",
    }
)
_SENSITIVE_HEADER_MARKERS = ("auth", "key", "secret", "token")


def _is_sensitive_header_name(name: str) -> bool:
    lowered = name.strip().lower()
    if lowered in _SENSITIVE_HEADER_NAMES:
        return True
    return any(marker in lowered for marker in _SENSITIVE_HEADER_MARKERS)


def _normalize_kdocs_token(raw: str) -> str:
    """Strip optional Bearer prefix and reject control characters."""
    token = raw.strip()
    lower = token.lower()
    if lower == "bearer":
        return ""
    if lower.startswith("bearer "):
        token = token[7:].strip()
    if any(char in token for char in "\r\n\x00"):
        raise ValueError("token cannot contain control characters")
    return token


def _mcp_http_headers() -> dict[str, str]:
    return {"Accept": _MCP_STREAMABLE_HTTP_ACCEPT}


def normalize_weiyun_mcp_token(raw: str) -> str:
    """Extract MCP token from pasted env vars or WyHeader snippets."""
    text = raw.strip().strip('"').strip("'")
    if not text:
        return ""
    match = re.search(r"mcp_token=([^\s;,&\"']+)", text, re.IGNORECASE)
    if match:
        return match.group(1).strip()
    match = re.search(r"WEIYUN_MCP_TOKEN\s*=\s*['\"]?([^'\"\s]+)", text, re.IGNORECASE)
    if match:
        return match.group(1).strip()
    return text


def normalize_weknora_base_url(raw: str) -> str:
    """Normalize a WeKnora origin or API base to its `/api/v1` root."""
    url = validate_mcp_http_url(raw)
    parsed = urlsplit(url)
    if parsed.query or parsed.fragment:
        raise ValueError("base_url must not contain a query string or fragment")
    path = parsed.path.rstrip("/")
    if not path.endswith("/api/v1"):
        path = f"{path}/api/v1"
    return urlunsplit((parsed.scheme, parsed.netloc, path, "", ""))


def normalize_ragflow_base_url(raw: str) -> str:
    """Accept a RAGFlow service URL or its public `/api/v1` root."""
    url = validate_mcp_http_url(raw)
    parsed = urlsplit(url)
    if (
        parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError(tr("ragflow.invalid_base_url"))
    path = parsed.path.rstrip("/")
    if not path.endswith("/api/v1"):
        path = f"{path}/api/v1"
    return urlunsplit((parsed.scheme, parsed.netloc, path, "", ""))


def normalize_gitea_base_url(raw: str) -> str:
    """Accept a Gitea origin or its `/api/v1` root; store the origin."""
    url = validate_mcp_http_url(raw)
    parsed = urlsplit(url)
    if (
        parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError(tr("gitea.invalid_base_url"))
    path = parsed.path.rstrip("/")
    suffix = "/api/v1"
    if path.endswith(suffix):
        path = path[: -len(suffix)]
    return urlunsplit((parsed.scheme, parsed.netloc, path, "", ""))


def normalize_caldav_url(raw: str) -> str:
    """Accept a CalDAV server, principal, or calendar-home URL."""
    text = raw.strip()
    if text and "://" not in text:
        text = "https://" + text
    url = validate_mcp_http_url(text)
    parsed = urlsplit(url)
    if (
        parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError(tr("caldav.invalid_url"))
    path = parsed.path.rstrip("/")
    return urlunsplit((parsed.scheme, parsed.netloc, path, "", ""))


def normalize_ragflow_dataset_ids(raw: Any) -> list[str]:
    """Normalize the dashboard's comma-separated IDs or an API string list."""
    return _normalize_safe_id_list(raw, "ragflow.invalid_dataset_ids")


def _normalize_safe_id_list(raw: Any, error_key: str) -> list[str]:
    if raw is None:
        return []
    if isinstance(raw, str):
        values = raw.split(",")
    elif isinstance(raw, list) and all(isinstance(item, str) for item in raw):
        values = raw
    else:
        raise ValueError(tr(error_key))
    ids = [item.strip() for item in values if item.strip()]
    if any(not re.fullmatch(r"[A-Za-z0-9_-]+", item) for item in ids):
        raise ValueError(tr(error_key))
    return list(dict.fromkeys(ids))


def _normalize_gateway_origin(
    raw: str,
    *,
    default_url: str,
    error_key: str,
    strip_suffix: str = "",
) -> str:
    text = raw.strip()
    if not text:
        return default_url
    url = validate_mcp_http_url(text)
    parsed = urlsplit(url)
    if (
        parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError(tr(error_key))
    path = parsed.path.rstrip("/")
    if strip_suffix and path.endswith(strip_suffix):
        path = path[: -len(strip_suffix)]
    return urlunsplit((parsed.scheme, parsed.netloc, path, "", ""))


def normalize_cnb_base_url(raw: str) -> str:
    """Accept a CNB API origin (defaults to https://api.cnb.cool); store without trailing slash."""
    return _normalize_gateway_origin(
        raw,
        default_url=CNB_DEFAULT_BASE_URL,
        error_key="cnb.invalid_base_url",
    )


def normalize_cnb_token(raw: str) -> str:
    """Strip optional Bearer prefix and reject empty or control-character CNB tokens."""
    token = raw.strip()
    lower = token.lower()
    if lower == "bearer":
        token = ""
    elif lower.startswith("bearer "):
        token = token[7:].strip()
    if not token or any(char in token for char in "\r\n\x00"):
        raise ValueError(tr("cnb.token_required"))
    return token


def normalize_wps_knowledgebase_base_url(raw: str) -> str:
    """Accept a WPS Knowledge Base URL (defaults to https://zhishi.wps.cn)."""
    return _normalize_gateway_origin(
        raw,
        default_url=WPS_KNOWLEDGEBASE_DEFAULT_BASE_URL,
        error_key="wps_knowledgebase.invalid_base_url",
        strip_suffix="/kwiki/api/v1/skills_hub",
    )


def _pasted_field_value(text: str, name: str, separator: str, *, allow_export: bool) -> str | None:
    """Return the value after ``name`` + ``separator``, or None.

    The scan is case-insensitive and linear, so a long pasted string cannot
    force polynomial backtracking. ``export`` is recognized only when
    ``allow_export`` is set and it is followed by whitespace.
    """
    body = text
    if allow_export and body[:6].lower() == "export" and len(body) > 6 and body[6].isspace():
        body = body[6:].lstrip()
    if len(body) < len(name) or body[: len(name)].lower() != name.lower():
        return None
    rest = body[len(name) :].lstrip()
    if not rest.startswith(separator):
        return None
    return rest[len(separator) :].strip()


def normalize_wps_knowledgebase_token(raw: str) -> str:
    """Extract X-Kwiki-Auth token from pasted env vars, headers, or Bearer snippets."""
    token = raw.strip().strip('"').strip("'")
    extracted = _pasted_field_value(token, "X_KWIKI_AUTH", "=", allow_export=True)
    if extracted is None:
        extracted = _pasted_field_value(token, "X-Kwiki-Auth", ":", allow_export=False)
    if extracted is not None:
        token = extracted.strip().strip('"').strip("'")
    lower = token.lower()
    if lower == "bearer":
        token = ""
    elif lower.startswith("bearer "):
        token = token[7:].strip().strip('"').strip("'")
    if not token or any(char in token for char in "\r\n\x00"):
        raise ValueError(tr("wps_knowledgebase.token_required"))
    return token


def normalize_wps_knowledgebase_kuids(raw: Any) -> list[str]:
    """Normalize comma-separated or list-formatted knowledge_view_kuids."""
    return _normalize_safe_id_list(raw, "wps_knowledgebase.invalid_kuids")


def normalize_eastmoney_mxds_api_key(raw: str) -> str:
    """Extract MX_APIKEY from pasted env vars, headers, or Bearer snippets."""
    token = raw.strip().strip("\"'`")
    match = re.search(
        r"(?:MX_APIKEY|EASTMONEY_APIKEY|EM_API_KEY|em_api_key|apikey)\s*[=:]\s*['\"]?([^\s'\"`,;]+)['\"]?",
        token,
        re.IGNORECASE,
    )
    if match:
        token = match.group(1).strip().strip("\"'`")
    lower = token.lower()
    if lower == "bearer":
        token = ""
    elif lower.startswith("bearer "):
        token = token[7:].strip().strip("\"'`")
    if not token or any(ch.isspace() or ch in "\r\n\x00" for ch in token):
        raise ValueError(tr("eastmoney_mxds.api_key_required"))
    return token


def mcp_server_name(kind: str, instance_id: str) -> str:
    return f"{kind}__{instance_id}"


def _internal_mcp_uses_https(config: OctopConfig) -> bool:
    """True when the API listener is HTTPS (not the ACME/redirect companion)."""
    return bool(config.tls.enabled and config.tls.cert_file and config.tls.key_file)


def _internal_mcp_https_client_factory(
    headers: dict[str, str] | None = None,
    timeout: Any = None,
    auth: Any = None,
) -> Any:
    """Loopback HTTPS often uses a public-name cert; skip hostname verification."""
    import httpx

    return httpx.AsyncClient(headers=headers, timeout=timeout, auth=auth, verify=False)


def internal_mcp_url(
    *,
    config: OctopConfig,
    gateway_kind: str,
    instance_id: str,
    internal_token: str,
) -> str:
    host = config.bind_host if config.bind_host not in ("0.0.0.0", "::") else "127.0.0.1"
    token_q = quote(internal_token, safe="")
    scheme = "https" if _internal_mcp_uses_https(config) else "http"
    return f"{scheme}://{host}:{config.port}/api/internal/mcp/{gateway_kind}/{instance_id}?token={token_q}"


def _loopback_mcp_url(config: OctopConfig, suffix: str, token: str) -> str:
    host = config.bind_host if config.bind_host not in ("0.0.0.0", "::") else "127.0.0.1"
    token_q = quote(token, safe="")
    scheme = "https" if _internal_mcp_uses_https(config) else "http"
    return f"{scheme}://{host}:{config.port}/api/internal/mcp/{suffix}?token={token_q}"


def knowledge_mcp_url(*, config: OctopConfig, token: str) -> str:
    """Loopback URL for the knowledge-base MCP a managed ACP agent can call."""
    return _loopback_mcp_url(config, "knowledge", token)


def agents_mcp_url(*, config: OctopConfig, token: str) -> str:
    """Loopback URL for ``ask_agent`` on a managed ACP session."""
    return _loopback_mcp_url(config, "agents", token)


def files_mcp_url(*, config: OctopConfig, token: str) -> str:
    """Loopback URL for ``send_file_to_user`` on a managed ACP session."""
    return _loopback_mcp_url(config, "files", token)


def team_workspace_mcp_url(*, config: OctopConfig, token: str) -> str:
    """Loopback URL for host-workspace file tools on a managed team turn."""
    return _loopback_mcp_url(config, "team-workspace", token)


def cron_mcp_url(*, config: OctopConfig, token: str) -> str:
    """Loopback URL for cron tools on a managed ACP session."""
    return _loopback_mcp_url(config, "cron", token)


def memory_mcp_url(*, config: OctopConfig, token: str) -> str:
    """Loopback URL for memory tools on a managed ACP session."""
    return _loopback_mcp_url(config, "memory", token)


def plugins_mcp_url(*, config: OctopConfig, token: str) -> str:
    """Loopback URL for this expert's enabled plugin tools."""
    return _loopback_mcp_url(config, "plugins", token)


def new_internal_token() -> str:
    return secrets.token_urlsafe(32)


def build_http_mcp_spec(
    *,
    entry: ConnectorCatalogEntry,
    instance_id: str,
    creds: dict[str, Any],
    config: OctopConfig,
) -> dict[str, Any]:
    if entry.mcp_mode == "remote":
        return _build_remote_spec(entry, creds)
    if entry.mcp_mode == "stdio":
        return _build_stdio_spec(entry, creds)
    return _build_gateway_spec(entry, instance_id, creds, config)


def _build_stdio_spec(entry: ConnectorCatalogEntry, creds: dict[str, Any]) -> dict[str, Any]:
    """Built-in stdio MCP spec: spawn a local child process (e.g. ``npx yuque-mcp``).

    Built-in stdio connectors are bundled like remote/gateway ones, but instead of
    an HTTP URL the harness spawns a subprocess and speaks MCP over stdio.
    """
    if entry.kind == "yuque-mcp":
        token = str(
            creds.get("token") or creds.get("api_key") or creds.get("personal_token") or ""
        ).strip()
        base_url = str(creds.get("base_url") or "https://www.yuque.com/api/v2").strip()
        return {
            "transport": "stdio",
            "command": "npx",
            "args": ["-y", "yuque-mcp"],
            "env": {
                "YUQUE_PERSONAL_TOKEN": token,
                "YUQUE_BASE_URL": base_url,
            },
        }
    raise ValueError(f"unsupported stdio connector kind: {entry.kind}")


def _build_remote_spec(entry: ConnectorCatalogEntry, creds: dict[str, Any]) -> dict[str, Any]:
    spec = _build_remote_spec_base(entry, creds)
    if entry.allowed_tools is not None:
        spec.setdefault("allowed_tools", list(entry.allowed_tools))
    return spec


def _build_remote_spec_base(entry: ConnectorCatalogEntry, creds: dict[str, Any]) -> dict[str, Any]:
    if entry.kind == "didi":
        api_key = str(creds.get("api_key") or "").strip()
        return {
            "transport": "http",
            "url": f"{DIDI_MCP_BASE_URL}?key={quote(api_key, safe='')}",
            "headers": _mcp_http_headers(),
        }
    if entry.kind == "dify":
        url = validate_mcp_http_url(str(creds.get("mcp_url") or ""))
        return {
            "transport": "http",
            "url": url,
            "headers": _mcp_http_headers(),
        }
    if entry.kind == "tencent-docs":
        token = str(creds.get("token") or "")
        spec: dict[str, Any] = {
            "transport": "http",
            "url": "https://docs.qq.com/openapi/mcp",
            "headers": {"Authorization": token},
        }
        spec["tool_arg_aliases"] = {
            "manage.search_file": {
                "query": "search_key",
                "keyword": "search_key",
                "keywords": "search_key",
            },
        }
        return spec
    if entry.kind == "tencent-weiyun":
        raw = str(creds.get("token") or creds.get("access_token") or "").strip()
        token = normalize_weiyun_mcp_token(raw)
        return {
            "transport": "http",
            "url": "https://www.weiyun.com/api/v3/mcpserver",
            "headers": {
                **_mcp_http_headers(),
                "WyHeader": f"mcp_token={token}",
            },
        }
    if entry.kind == "kdocs":
        raw = str(creds.get("token") or creds.get("access_token") or "")
        token = _normalize_kdocs_token(raw)
        return {
            "transport": "http",
            "url": KDOCS_MCP_URL,
            "headers": {
                **_mcp_http_headers(),
                "Authorization": f"Bearer {token}",
                "X-Skill-Version": KDOCS_SKILL_VERSION,
            },
        }
    if entry.kind == "tencent-meeting":
        token = str(creds.get("token") or "")
        return {
            "transport": "http",
            "url": "https://mcp.meeting.tencent.com/mcp/wemeet-open/v1",
            "headers": {
                "X-Tencent-Meeting-Token": token,
                "X-Skill-Version": "v1.0.1",
            },
        }
    if entry.kind == "tencent-lexiang":
        token = str(creds.get("api_key") or creds.get("token") or "").strip()
        company_from = str(creds.get("company_from") or creds.get("client_id") or "").strip()
        url = "https://mcp.lexiang-app.com/mcp?preset=meta"
        if company_from:
            url = (
                "https://mcp.lexiang-app.com/mcp"
                f"?company_from={quote(company_from, safe='')}&preset=meta"
            )
        return {
            "transport": "http",
            "url": url,
            "headers": {
                **_mcp_http_headers(),
                "Authorization": f"Bearer {token}",
            },
        }
    if entry.kind == "youdao-note":
        api_key = str(
            creds.get("token") or creds.get("api_key") or creds.get("access_token") or ""
        ).strip()
        return {
            "transport": "sse",
            "url": "https://open.mail.163.com/api/ynote/mcp/sse",
            "headers": {
                "x-api-key": api_key,
            },
        }
    if entry.kind == "github":
        token = str(creds.get("token") or creds.get("access_token") or "").strip()
        return {
            "transport": "http",
            "url": "https://api.githubcopilot.com/mcp/",
            "headers": {
                **_mcp_http_headers(),
                "Authorization": f"Bearer {token}",
            },
        }
    if is_mcp_oauth_remote(entry):
        access_token = str(creds.get("access_token") or creds.get("token") or "").strip()
        mcp_url = (entry.mcp_url or "").strip()
        if not mcp_url:
            raise ValueError(f"connector {entry.kind} is missing mcp_url")
        headers: dict[str, str] = {
            **_mcp_http_headers(),
            "Authorization": f"Bearer {access_token}",
        }
        if entry.mcp_user_agent:
            headers["User-Agent"] = entry.mcp_user_agent
        return {
            "transport": "http",
            "url": mcp_url,
            "headers": headers,
        }
    raise ValueError(f"unsupported remote connector kind: {entry.kind}")


def _build_gateway_spec(
    entry: ConnectorCatalogEntry,
    instance_id: str,
    creds: dict[str, Any],
    config: OctopConfig,
) -> dict[str, Any]:
    internal_token = str(creds.get("internal_token") or "")
    if not internal_token:
        raise ValueError("gateway connector missing internal_token")
    gateway_kind = entry.kind
    url = internal_mcp_url(
        config=config,
        gateway_kind=gateway_kind,
        instance_id=instance_id,
        internal_token=internal_token,
    )
    spec: dict[str, Any] = {"transport": "http", "url": url}
    if url.startswith("https://"):
        spec["httpx_client_factory"] = _internal_mcp_https_client_factory
    return spec


def _reject_obsidian_control_chars(field: str, value: str) -> None:
    if any(char in value for char in "\n\r\x00"):
        raise ValueError(f"{field} cannot contain newlines")


def _obsidian_cli_credentials(credentials: dict[str, Any]) -> dict[str, Any]:
    vault = str(credentials.get("vault") or "").strip()
    _reject_obsidian_control_chars("vault", vault)
    if not vault:
        raise ValueError("vault is required for Obsidian CLI")
    out: dict[str, Any] = {
        "vault": vault,
        "internal_token": new_internal_token(),
    }
    binary_path = str(credentials.get("binary_path") or "").strip()
    if binary_path:
        _reject_obsidian_control_chars("binary_path", binary_path)
        out["binary_path"] = assert_safe_host_file(binary_path, restrict_to_home=False)
    return out


def validate_create_credentials(
    kind: str,
    credentials: dict[str, Any],
) -> dict[str, Any]:
    entry = get_catalog_entry(kind)
    if entry is None:
        raise ValueError(f"unknown connector kind: {kind}")
    if entry.phase != "available":
        raise ValueError(f"connector {kind} is not available yet")

    out: dict[str, Any] = {}  # pre-declare to avoid mypy no-redef errors

    if entry.auth_kind == "personal_token":
        raw = str(credentials.get("token") or credentials.get("access_token") or "").strip()
        if entry.kind == "tencent-weiyun":
            token = normalize_weiyun_mcp_token(raw)
        elif entry.kind == "kdocs":
            token = _normalize_kdocs_token(raw)
        else:
            token = raw
        if not token:
            raise ValueError("token is required")
        return {"token": token}

    # QCC supports OAuth and API Key. Prefer an explicit api_key when no
    # access_token is present (callers drop OAuth fields when switching modes).
    if kind == "qcc":
        api_key = str(credentials.get("api_key") or "").strip()
        if api_key and not str(credentials.get("access_token") or "").strip():
            return {
                "api_key": api_key,
                "internal_token": new_internal_token(),
            }

    if entry.auth_kind == "oauth2":
        access_token = str(
            credentials.get("access_token") or credentials.get("token") or ""
        ).strip()
        if not access_token:
            raise ValueError("access_token is required")
        out = {"access_token": access_token}
        if credentials.get("refresh_token"):
            out["refresh_token"] = str(credentials["refresh_token"])
        if credentials.get("expires_at"):
            out["expires_at"] = int(credentials["expires_at"])
        if credentials.get("oauth_client_id"):
            out["oauth_client_id"] = str(credentials["oauth_client_id"])
        if credentials.get("oauth_client_secret"):
            out["oauth_client_secret"] = str(credentials["oauth_client_secret"])
        if credentials.get("openid"):
            out["openid"] = str(credentials["openid"])
        if is_inprocess_gateway(entry) or uses_internal_http_mcp(entry):
            out["internal_token"] = new_internal_token()
        return out

    if entry.auth_kind == "auth_code":
        access_token = str(credentials.get("access_token") or "").strip()
        if access_token:
            out = {"access_token": access_token}
            if credentials.get("refresh_token"):
                out["refresh_token"] = str(credentials["refresh_token"])
            if credentials.get("expires_at"):
                out["expires_at"] = int(credentials["expires_at"])
            if credentials.get("openid"):
                out["openid"] = str(credentials["openid"])
            if entry.mcp_mode == "gateway":
                out["internal_token"] = new_internal_token()
            return out
        cookie = str(credentials.get("cookie") or "").strip()
        if cookie:
            internal_token = new_internal_token()
            out = {"cookie": cookie, "internal_token": internal_token}
            return out
        raise ValueError("authorization code exchange failed or credentials missing")

    if entry.auth_kind == "api_key":
        if entry.kind == "feishu-cli":
            app_id = str(credentials.get("app_id") or credentials.get("client_id") or "").strip()
            app_secret = str(
                credentials.get("app_secret") or credentials.get("api_key") or ""
            ).strip()
            if not app_id:
                raise ValueError("app_id is required for Feishu CLI")
            if not app_secret:
                raise ValueError("app_secret is required for Feishu CLI")
            out = {
                "app_id": app_id,
                "app_secret": app_secret,
                "internal_token": new_internal_token(),
                "cli_config_key": str(credentials.get("cli_config_key") or "").strip()
                or new_ulid(),
            }
            default_as = str(credentials.get("default_as") or "bot").strip().lower()
            if default_as == "user":
                out["default_as"] = "user"
            return out
        if entry.kind == "wecom-cli":
            bot_id = str(credentials.get("bot_id") or credentials.get("client_id") or "").strip()
            bot_secret = str(
                credentials.get("bot_secret") or credentials.get("api_key") or ""
            ).strip()
            if not bot_id:
                raise ValueError("bot_id is required for WeCom CLI")
            if not bot_secret:
                raise ValueError("bot_secret is required for WeCom CLI")
            return {
                "bot_id": bot_id,
                "bot_secret": bot_secret,
                "internal_token": new_internal_token(),
                "cli_config_key": str(credentials.get("cli_config_key") or "").strip()
                or new_ulid(),
            }
        if entry.kind == "eastmoney-mxds":
            api_key = normalize_eastmoney_mxds_api_key(
                str(credentials.get("api_key") or credentials.get("token") or "")
            )
            return {"api_key": api_key, "internal_token": new_internal_token()}
        api_key = str(credentials.get("api_key") or "").strip()
        if not api_key:
            raise ValueError("api_key is required")
        if entry.kind == "wechat-reading" and not api_key.startswith("wrk-"):
            raise ValueError(
                "微信读书需使用 wrk- 开头的 API Key，请登录 "
                "https://weread.qq.com/r/weread-skills 获取"
            )
        if entry.kind == "qq-music" and not api_key.startswith("qmk-"):
            raise ValueError(
                "QQ 音乐需使用 qmk- 开头的 API Key，请登录 "
                "https://y.qq.com/n/ryqq_v2/qqmusic_skills 获取"
            )
        if entry.kind == "yuandian" and not api_key.startswith("sk_"):
            raise ValueError(
                "元典需使用 sk_ 开头的 API Key，请登录 https://open.chineselaw.com/profile 获取"
            )
        if entry.kind == "didi":
            return {"api_key": api_key}
        internal_token = new_internal_token()
        out = {"api_key": api_key, "internal_token": internal_token}
        if entry.kind == "tencent-ima":
            client_id = str(credentials.get("client_id") or "").strip()
            if not client_id:
                raise ValueError("client_id is required for IMA")
            out["client_id"] = client_id
            return out
        if entry.kind == "tencent-lexiang":
            company_from = str(
                credentials.get("company_from") or credentials.get("client_id") or ""
            ).strip()
            if not company_from:
                raise ValueError("company_from is required for Lexiang")
            return {"api_key": api_key, "company_from": company_from}
        return out

    if entry.auth_kind == "imap_app_password":
        email = str(credentials.get("email") or "").strip()
        password = str(credentials.get("password") or "").strip()
        if not email or not password:
            raise ValueError("email and password (authorization code) are required")
        imap_host, imap_port, smtp_host, smtp_port = resolve_mail_servers(credentials)
        internal_token = new_internal_token()
        out = {
            "email": email,
            "password": password,
            "imap_host": imap_host,
            "imap_port": imap_port,
            "smtp_host": smtp_host,
            "smtp_port": smtp_port,
            "internal_token": internal_token,
        }
        provider = str(credentials.get("mail_provider") or "").strip().lower()
        if provider:
            out["mail_provider"] = provider
        return out

    if entry.auth_kind == "session_cookie":
        cookie = str(credentials.get("cookie") or credentials.get("ima_cookie") or "").strip()
        if not cookie:
            raise ValueError("cookie is required")
        internal_token = new_internal_token()
        out = {"cookie": cookie, "internal_token": internal_token}
        if entry.kind == "tencent-ima":
            bkn = str(credentials.get("bkn") or credentials.get("ima_bkn") or "").strip()
            if not bkn:
                raise ValueError("bkn is required for IMA")
            out["bkn"] = bkn
            kbase = str(credentials.get("knowledge_base_id") or "").strip()
            if kbase:
                out["knowledge_base_id"] = kbase
        return out

    if entry.auth_kind == "api_credentials":
        app_id = str(credentials.get("app_id") or "").strip()
        sdk_id = str(credentials.get("sdk_id") or "").strip()
        secret_key = str(credentials.get("secret_key") or "").strip()
        if not app_id or not sdk_id or not secret_key:
            raise ValueError("app_id, sdk_id and secret_key are required")
        internal_token = new_internal_token()
        return {
            "app_id": app_id,
            "sdk_id": sdk_id,
            "secret_key": secret_key,
            "internal_token": internal_token,
        }

    if entry.auth_kind == "custom_fields":
        if entry.kind == "agently-cli":
            # A caller must never select another instance's CLI credential directory.
            return {"internal_token": new_internal_token(), "cli_config_key": new_ulid()}
        if entry.kind == "obsidian-cli":
            return _obsidian_cli_credentials(credentials)
        if entry.kind == "open-computer-use":
            # Nothing to store. A non-empty blob keeps the instance in the MCP set.
            return {"internal_token": new_internal_token()}
        if entry.kind == "ragflow":
            api_key = str(credentials.get("api_key") or "").strip()
            if not api_key or any(char in api_key for char in "\r\n\x00"):
                raise ValueError(tr("ragflow.api_key_required"))
            return {
                "base_url": normalize_ragflow_base_url(str(credentials.get("base_url") or "")),
                "api_key": api_key,
                "dataset_ids": normalize_ragflow_dataset_ids(credentials.get("dataset_ids")),
                "internal_token": new_internal_token(),
            }
        if entry.kind == "dingtalk-cli":
            client_id = str(credentials.get("client_id") or "").strip()
            client_secret = str(credentials.get("client_secret") or "").strip()
            # dws accepts only a complete pair; none means DingTalk's official app.
            if bool(client_id) != bool(client_secret):
                raise ValueError(
                    "client_id and client_secret must be set together for DingTalk CLI"
                )
            out = {
                "internal_token": new_internal_token(),
                "cli_config_key": str(credentials.get("cli_config_key") or "").strip()
                or new_ulid(),
            }
            if client_id:
                out.update(client_id=client_id, client_secret=client_secret)
            return out
        if entry.kind == "weknora":
            base_url = normalize_weknora_base_url(str(credentials.get("base_url") or ""))
            out = {
                "base_url": base_url,
                "internal_token": new_internal_token(),
            }
            api_key = str(credentials.get("api_key") or "").strip()
            tenant_id = str(credentials.get("tenant_id") or "").strip()
            raw_ids = credentials.get("knowledge_base_ids")
            if api_key:
                out["api_key"] = api_key
            if tenant_id:
                out["tenant_id"] = tenant_id
            if isinstance(raw_ids, list):
                ids = [str(item).strip() for item in raw_ids if str(item).strip()]
            else:
                ids = [part.strip() for part in str(raw_ids or "").split(",") if part.strip()]
            if ids:
                out["knowledge_base_ids"] = list(dict.fromkeys(ids))
            return out
        if entry.kind == "dify":
            mcp_url = validate_mcp_http_url(str(credentials.get("mcp_url") or ""))
            if "/mcp/server/" not in mcp_url or not mcp_url.rstrip("/").endswith("/mcp"):
                raise ValueError("mcp_url must be a Dify MCP Server URL ending in /mcp")
            return {"mcp_url": mcp_url}
        if entry.kind == "gitea":
            base_url = normalize_gitea_base_url(str(credentials.get("base_url") or ""))
            token = str(credentials.get("token") or credentials.get("api_key") or "").strip()
            if not token or any(char in token for char in "\r\n\x00"):
                raise ValueError(tr("gitea.token_required"))
            return {
                "base_url": base_url,
                "token": token,
                "internal_token": new_internal_token(),
            }
        if entry.kind == "cnb":
            base_url = normalize_cnb_base_url(str(credentials.get("base_url") or ""))
            token = normalize_cnb_token(
                str(credentials.get("token") or credentials.get("api_key") or "")
            )
            cnb_out: dict[str, Any] = {
                "base_url": base_url,
                "token": token,
                "internal_token": new_internal_token(),
            }
            raw_refresh = str(credentials.get("refresh_token") or "").strip()
            if raw_refresh:
                if any(char in raw_refresh for char in "\r\n\x00"):
                    raise ValueError("refresh_token cannot contain control characters")
                client_id = (
                    str(credentials.get("oauth_client_id") or "cnb_cli").strip() or "cnb_cli"
                )
                if any(char in client_id for char in "\r\n\x00"):
                    raise ValueError("oauth_client_id cannot contain control characters")
                cnb_out["refresh_token"] = raw_refresh
                cnb_out["oauth_client_id"] = client_id
                raw_exp_at = credentials.get("expires_at")
                raw_exp_in = credentials.get("expires_in")
                if (
                    isinstance(raw_exp_at, int)
                    and not isinstance(raw_exp_at, bool)
                    and raw_exp_at > 0
                ):
                    cnb_out["expires_at"] = raw_exp_at
                elif (
                    isinstance(raw_exp_in, int)
                    and not isinstance(raw_exp_in, bool)
                    and raw_exp_in > 0
                ):
                    cnb_out["expires_at"] = int(time.time()) + raw_exp_in
            return cnb_out
        if entry.kind == "caldav":
            username = str(credentials.get("username") or "").strip()
            password = str(credentials.get("password") or "")
            if not username or ":" in username or any(char in username for char in "\r\n\x00"):
                raise ValueError(tr("caldav.username_required"))
            if not password.strip() or any(char in password for char in "\r\n\x00"):
                raise ValueError(tr("caldav.password_required"))
            return {
                "url": normalize_caldav_url(str(credentials.get("url") or "")),
                "username": username,
                "password": password,
                "internal_token": new_internal_token(),
            }
        if entry.kind == "wps-knowledgebase":
            token = normalize_wps_knowledgebase_token(
                str(credentials.get("token") or credentials.get("api_key") or "")
            )
            base_url = normalize_wps_knowledgebase_base_url(str(credentials.get("base_url") or ""))
            kuids = normalize_wps_knowledgebase_kuids(credentials.get("knowledge_view_kuids"))
            out = {
                "base_url": base_url,
                "token": token,
                "internal_token": new_internal_token(),
            }
            if kuids:
                out["knowledge_view_kuids"] = kuids
            return out
        raise ValueError(f"unsupported custom_fields connector kind: {kind}")

    raise ValueError(f"unsupported auth_kind: {entry.auth_kind}")


def _redact_mcp_configs_for_log(configs: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for name, spec in configs.items():
        if not isinstance(spec, dict):
            out[name] = spec
            continue
        entry = dict(spec)
        url = str(entry.get("url") or "")
        if "token=" in url:
            entry["url"] = url.split("token=", 1)[0] + "token=***"
        elif "/mcp/server/" in url:
            entry["url"] = re.sub(r"(/mcp/server/)[^/?#]+", r"\1***", url)
        elif "key=" in url:
            entry["url"] = re.sub(r"([?&]key=)[^&]*", r"\1***", url)
        headers = entry.get("headers")
        if isinstance(headers, dict):
            redacted = dict(headers)
            for key in list(redacted):
                if _is_sensitive_header_name(str(key)):
                    redacted[key] = "***"
            entry["headers"] = redacted
        for key, value in list(entry.items()):
            if callable(value):
                entry[key] = f"<callable {getattr(value, '__name__', type(value).__name__)}>"
        out[name] = entry
    return out


def _harness_supports_mcp_meta_key(key: str) -> bool:
    try:
        from octop_harness.mcp import _MCP_SPEC_META_KEYS  # noqa: PLC0415
    except ImportError:
        return False
    return isinstance(_MCP_SPEC_META_KEYS, (frozenset, set)) and key in _MCP_SPEC_META_KEYS


def _connector_mcp_metadata(inst: Any, entry: ConnectorCatalogEntry) -> dict[str, str]:
    display_name = str(getattr(inst, "display_name", "") or "").strip() or entry.name.resolve("zh")
    catalog_name = entry.name.resolve("zh")
    desc = entry.description.resolve("zh").strip()
    if catalog_name and catalog_name not in display_name and catalog_name not in desc:
        server_description = f"{catalog_name} — {desc}" if desc else catalog_name
    else:
        server_description = desc or catalog_name
    return {
        "display_name": display_name,
        "server_description": server_description,
        "tool_description_prefix": f"[{display_name}]",
    }


def _iter_active_connectors(
    svc: Any,
    connector_repo: Any,
    user_id: int,
) -> Any:
    if not connector_repo.connector_feature_allows(user_id):
        return
    for inst in connector_repo.list_visible(user_id):
        if inst.status != "active":
            continue
        entry = get_catalog_entry(inst.kind)
        if entry is None:
            continue
        creds = svc.decrypt(inst.instance_id)
        if not creds:
            continue
        yield inst, entry, creds


def build_mcp_server_configs_for_user(
    *,
    svc: Any,
    connector_repo: Any,
    user_id: int,
    agent_id: str,
    agent_user_id: int | None,
    config: OctopConfig,
    log: bool = True,
) -> dict[str, Any]:
    """Build harness ``mcp_server_configs`` from a user's active connector instances."""
    import json
    import logging

    logger = logging.getLogger(__name__)
    configs: dict[str, Any] = {}
    if log:
        logger.info(
            "build_mcp_server_configs agent=%s agent.user_id=%s connector_user_id=%s "
            "connector_instances=%d",
            agent_id,
            agent_user_id,
            user_id,
            len(connector_repo.list_visible(user_id)),
        )
    for inst, entry, creds in _iter_active_connectors(svc, connector_repo, user_id):
        try:
            meta = _connector_mcp_metadata(inst, entry)
            if is_inprocess_gateway(entry):
                # Metadata-only placeholder without ``transport``: harness skips
                # HTTP preload while DecisionMiddleware still sees connector label
                # and description; tools are injected in-process at boot/chat.
                gw_spec: dict[str, Any] = {}
                for meta_key in ("display_name", "server_description"):
                    if _harness_supports_mcp_meta_key(meta_key):
                        gw_spec[meta_key] = meta[meta_key]
                configs[inst.mcp_server_name] = gw_spec
                if log:
                    logger.info(
                        "  register %s (%s) mcp_mode=gateway (in-process, no HTTP preload)",
                        inst.mcp_server_name,
                        inst.kind,
                    )
                continue
            spec = build_http_mcp_spec(
                entry=entry,
                instance_id=inst.instance_id,
                creds=creds,
                config=config,
            )
            for meta_key, meta_value in meta.items():
                if _harness_supports_mcp_meta_key(meta_key):
                    spec.setdefault(meta_key, meta_value)
            configs[inst.mcp_server_name] = spec
            if log:
                logger.info(
                    "  include %s (%s) mcp_mode=%s transport=%s",
                    inst.mcp_server_name,
                    inst.kind,
                    entry.mcp_mode,
                    configs[inst.mcp_server_name].get("transport"),
                )
        except Exception:
            logger.exception("failed to build MCP spec for instance %s", inst.instance_id)

    custom_configs = svc.custom_harness_configs(user_id)
    for name, spec in custom_configs.items():
        # Defer loading: placeholder without ``transport`` so harness skips
        # aload at agent start. Tools are injected via prepare_chat_mcp + cache.
        configs[name] = {}
        if log:
            logger.info(
                "  defer custom MCP %s transport=%s (load on chat)",
                name,
                spec.get("transport"),
            )

    if log:
        logger.info(
            "build_mcp_server_configs agent=%s result: %s",
            agent_id,
            json.dumps(_redact_mcp_configs_for_log(configs), ensure_ascii=False),
        )
    return configs


def gateway_mcp_server_names(*, connector_repo: Any, user_id: int) -> set[str]:
    """MCP server names of in-process gateway connectors for *user_id*.

    ``mcp_mode=gateway`` has no HTTP transport: tools are injected from Python
    adapters. ``internal`` aggregators (e.g. QCC) are not included — harness
    loads those via ``/api/internal/mcp``.
    """
    names: set[str] = set()
    if not connector_repo.connector_feature_allows(user_id):
        return names
    for inst in connector_repo.list_visible(user_id):
        if inst.status != "active":
            continue
        entry = get_catalog_entry(inst.kind)
        if entry is not None and is_inprocess_gateway(entry):
            names.add(inst.mcp_server_name)
    return names


def inject_missing_gateway_tools(
    agent: Any,
    *,
    svc: Any,
    connector_repo: Any,
    user_id: int,
    agent_id: str,
    mcp_server_configs: dict[str, Any],
) -> None:
    """Register gateway tools in-process when HTTP MCP load did not produce them."""
    import logging

    from octop_harness.mcp import mcp_tool_names

    from octop.infra.connectors.gateway import build_gateway_langchain_tools

    logger = logging.getLogger(__name__)
    tool_set = mcp_tool_names(getattr(agent, "_mcp_tools", []))
    extra: list[Any] = []
    wanted = {str(name) for name in mcp_server_configs if str(name).strip()}
    if not wanted:
        logger.info(
            "gateway MCP injection skipped for agent %s: no mcp_server_configs",
            agent_id,
        )
        return

    def _make_persist_cb(inst_id: str) -> Callable[[dict[str, Any]], None]:
        def _persist(updated: dict[str, Any]) -> None:
            clean = {k: v for k, v in updated.items() if not str(k).startswith("_")}
            try:
                svc.encrypt_and_store(instance_id=inst_id, payload=clean)
            except Exception:
                logger.warning(
                    "failed to persist refreshed credentials for %s",
                    inst_id,
                    exc_info=True,
                )

        return _persist

    for inst, entry, creds in _iter_active_connectors(svc, connector_repo, user_id):
        if not is_inprocess_gateway(entry):
            continue
        if inst.mcp_server_name not in wanted:
            continue
        if any(str(t).startswith(f"{inst.mcp_server_name}_") for t in tool_set):
            continue
        extra.extend(
            build_gateway_langchain_tools(
                entry=entry,
                instance_id=inst.instance_id,
                mcp_server_name=inst.mcp_server_name,
                creds=creds,
                display_name=getattr(inst, "display_name", "") or "",
                on_creds_updated=_make_persist_cb(inst.instance_id),
            )
        )
        cfg_entry = mcp_server_configs.get(inst.mcp_server_name)
        if isinstance(cfg_entry, dict) and not cfg_entry.get("display_name"):
            meta = _connector_mcp_metadata(inst, entry)
            for meta_key in ("display_name", "server_description"):
                if _harness_supports_mcp_meta_key(meta_key):
                    cfg_entry.setdefault(meta_key, meta[meta_key])
    if not extra:
        gateway_names = [
            inst.mcp_server_name
            for inst in connector_repo.list_visible(user_id)
            if inst.status == "active"
            and (entry := get_catalog_entry(inst.kind)) is not None
            and is_inprocess_gateway(entry)
        ]
        http_loaded = [
            n for n in gateway_names if any(str(t).startswith(f"{n}_") for t in tool_set)
        ]
        logger.info(
            "gateway MCP injection skipped for agent %s: gateway_servers=%s http_loaded=%s",
            agent_id,
            gateway_names,
            http_loaded,
        )
        return
    agent.inject_mcp_tools(extra)
    tool_set = mcp_tool_names(getattr(agent, "_mcp_tools", []))
    ima_names = sorted(n for n in tool_set if n.startswith("tencent-ima__") or "_ima__" in n)
    logger.info(
        "Injecting %d in-process gateway MCP tools for agent %s (HTTP load missed); ima_tools=%s",
        len(extra),
        agent_id,
        ima_names,
    )
