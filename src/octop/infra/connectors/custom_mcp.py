"""User-defined MCP servers (streamable_http / stdio) stored as one connector doc."""

from __future__ import annotations

import hashlib
import re
from typing import Any, Literal
from urllib.parse import urlparse

from octop.i18n.domains.errors import error_message
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.utils.secret_fields import blank_secret
from octop.infra.utils.ssrf_guard import (
    UnsafeOutboundUrl,
    is_private_or_local_host,
    validate_https_url,
)

CUSTOM_MCP_KIND = "custom-mcp"
CUSTOM_MCP_DISPLAY_NAME = "自定义 MCP"

_SERVER_NAME_RE = re.compile(r"^[A-Za-z0-9_-]+$")
_META_KEYS = frozenset(
    {
        "enabled",
        "display_name",
        "default_open",
        "shared",
        "visibility",
        "group_ids",
        "avatar_icon",
    }
)
_ICON = re.compile(r"[a-z0-9-]{1,32}")
CUSTOM_MCP_AVATAR_KIND = "custom_mcp"
_OAUTH_KEY = "oauth"
_OAUTH_CLIENT_KEY = "oauth_client"
_SECRET_KEYS = frozenset({_OAUTH_KEY, _OAUTH_CLIENT_KEY})
_HARNESS_STRIP_KEYS = _META_KEYS | _SECRET_KEYS
_DISPLAY_NAME_MAX = 64
_MCP_STREAMABLE_HTTP_ACCEPT = "application/json, text/event-stream"

Transport = Literal["streamable_http", "stdio"]


def is_custom_mcp_kind(kind: str) -> bool:
    return kind == CUSTOM_MCP_KIND


def synthetic_instance_id(server_name: str) -> str:
    return f"custom:{server_name}"


def shared_synthetic_instance_id(parent_instance_id: str, server_name: str) -> str:
    return f"custom:{parent_instance_id}:{server_name}"


def shared_mcp_server_name(parent_instance_id: str, server_name: str) -> str:
    return f"custom__{parent_instance_id}__{server_name}"


def parse_shared_mcp_server_name(name: str) -> tuple[str, str] | None:
    """Parse ``custom__<parent_instance_id>__<server_name>`` -> ``(parent_id, server_name)``."""
    if not name.startswith("custom__"):
        return None
    rest = name.removeprefix("custom__")
    if "__" not in rest:
        return None
    parent_id, server_name = rest.split("__", 1)
    if not parent_id or not server_name:
        return None
    return parent_id, server_name


def parse_synthetic_instance_id(instance_id: str) -> str | None:
    if not instance_id.startswith("custom:"):
        return None
    name = instance_id.removeprefix("custom:")
    return name if name else None


def server_enabled(spec: dict[str, Any]) -> bool:
    return spec.get("enabled", True) is not False


def extract_servers(payload: dict[str, Any] | None) -> dict[str, Any]:
    """Return the servers map from a decrypted credential blob."""
    if not payload:
        return {}
    raw = payload.get("servers")
    if isinstance(raw, dict):
        return dict(raw)
    # Legacy / direct map without wrapper
    if (
        raw is None
        and payload
        and "servers" not in payload
        and all(isinstance(v, dict) for v in payload.values())
    ):
        return dict(payload)
    return {}


def wrap_servers(servers: dict[str, Any]) -> dict[str, Any]:
    return {"servers": servers}


def _normalize_headers(raw: Any) -> dict[str, str]:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        raise ValueError("headers must be an object of string keys/values")
    out: dict[str, str] = {}
    for key, value in raw.items():
        k = str(key).strip()
        if not k:
            raise ValueError("header names must be non-empty")
        out[k] = str(value)
    return out


_DROPPED_STDIO_ENV_KEYS = frozenset(
    {
        "BASH_ENV",
        "DYLD_FRAMEWORK_PATH",
        "DYLD_INSERT_LIBRARIES",
        "DYLD_LIBRARY_PATH",
        "ENV",
        "GIT_EXTERNAL_DIFF",
        "GIT_SSH_COMMAND",
        "LD_AUDIT",
        "LD_BIND_NOW",
        "LD_LIBRARY_PATH",
        "LD_PRELOAD",
        "NODE_OPTIONS",
        "PERL5OPT",
        "PS4",
        "PYTHONINSPECT",
        "PYTHONPATH",
        "PYTHONSTARTUP",
        "RUBYOPT",
        "SHELLOPTS",
    }
)


def _dropped_stdio_env_key(key: str) -> bool:
    upper = key.upper()
    return upper in _DROPPED_STDIO_ENV_KEYS or upper.startswith(("LD_", "DYLD_"))


def sanitize_stdio_env(env: dict[str, str]) -> dict[str, str]:
    """Drop env keys that change how the child loader or interpreter starts."""
    return {key: value for key, value in env.items() if not _dropped_stdio_env_key(key)}


def _normalize_env(raw: Any) -> dict[str, str]:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        raise ValueError("env must be an object of string keys/values")
    out: dict[str, str] = {}
    for key, value in raw.items():
        k = str(key).strip()
        if not k:
            raise ValueError("env names must be non-empty")
        out[k] = str(value)
    return sanitize_stdio_env(out)


def _normalize_args(raw: Any) -> list[str]:
    if raw is None:
        return []
    if isinstance(raw, str):
        lines = [line.strip() for line in raw.splitlines() if line.strip()]
        return lines
    if not isinstance(raw, list):
        raise ValueError("args must be a list of strings")
    return [str(item) for item in raw]


def validate_mcp_http_url(url: str) -> str:
    """Validate a user-configured MCP/connector URL.

    Loopback and LAN (private / link-local) hosts may use HTTP or HTTPS with no
    SSRF restriction — operators deliberately point connectors at local MCP
    servers. Public remote hosts must use HTTPS and pass the shared SSRF guard
    (literal private/reserved IPs rejected).
    """
    text = url.strip()
    if not text:
        raise OctopError(
            ErrorCode.CONNECTOR_MCP_URL_INVALID,
            "url is required",
            details={"reason": "url is required"},
        )
    parsed = urlparse(text)
    if parsed.scheme not in ("http", "https"):
        raise OctopError(
            ErrorCode.CONNECTOR_MCP_URL_INVALID,
            "url must be http or https",
            details={"reason": "url must be http or https"},
        )
    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        raise OctopError(
            ErrorCode.CONNECTOR_MCP_URL_INVALID,
            "url missing hostname",
            details={"reason": "url missing hostname"},
        )

    # Local / LAN MCP: allow http(s) without the outbound SSRF private-IP ban.
    if is_private_or_local_host(host):
        return text

    # Public remote MCP: HTTPS only + existing SSRF guards.
    if parsed.scheme != "https":
        details = {"host": host}
        raise OctopError(
            ErrorCode.CONNECTOR_MCP_HTTPS_REQUIRED,
            error_message(ErrorCode.CONNECTOR_MCP_HTTPS_REQUIRED.value, "en", **details),
            details=details,
        )
    try:
        validate_https_url(text, field="url")
    except UnsafeOutboundUrl as exc:
        raise OctopError(
            ErrorCode.CONNECTOR_MCP_URL_INVALID,
            str(exc),
            details={"reason": str(exc)},
        ) from exc
    return text


def _normalize_oauth_client(name: str, raw: Any) -> dict[str, Any] | None:
    """Validate a pre-registered OAuth client for servers without dynamic registration."""
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise ValueError(f"server {name!r}: oauth_client must be an object")
    fields = {
        key: str(raw.get(key) or "").strip()
        for key in ("client_id", "scope", "authorization_endpoint", "token_endpoint")
    }
    secret = str(raw.get("client_secret") or "")
    if not any(fields.values()) and not secret:
        return None
    if not fields["client_id"]:
        raise ValueError(f"server {name!r}: oauth_client.client_id is required")
    if bool(fields["authorization_endpoint"]) != bool(fields["token_endpoint"]):
        raise ValueError(
            f"server {name!r}: oauth_client needs both authorization_endpoint and token_endpoint"
        )
    for key in ("authorization_endpoint", "token_endpoint"):
        if not fields[key]:
            continue
        try:
            validate_https_url(fields[key], field=f"oauth_client.{key}")
        except UnsafeOutboundUrl as exc:
            raise ValueError(f"server {name!r}: {exc}") from exc
    out: dict[str, Any] = {key: value for key, value in fields.items() if value}
    if secret:
        out["client_secret"] = secret
    return out


def normalize_server_spec(name: str, raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise ValueError(f"server {name!r} must be an object")
    transport = str(raw.get("transport") or "").strip()
    if transport not in ("streamable_http", "stdio", "http"):
        raise ValueError(f"server {name!r}: transport must be streamable_http or stdio")
    if transport == "http":
        transport = "streamable_http"

    enabled = raw.get("enabled", True) is not False
    spec: dict[str, Any] = {"transport": transport, "enabled": enabled}
    if raw.get("default_open") is True:
        spec["default_open"] = True
    _apply_audience(spec, raw, name)
    _apply_avatar(spec, raw, name)

    display_name = str(raw.get("display_name") or "").strip()
    if display_name:
        if len(display_name) > _DISPLAY_NAME_MAX:
            raise ValueError(
                f"server {name!r}: display_name must be at most {_DISPLAY_NAME_MAX} characters"
            )
        spec["display_name"] = display_name

    if transport == "streamable_http":
        url = validate_mcp_http_url(str(raw.get("url") or ""))
        spec["url"] = url
        headers = _normalize_headers(raw.get("headers"))
        if headers:
            spec["headers"] = headers
        oauth_client = _normalize_oauth_client(name, raw.get(_OAUTH_CLIENT_KEY))
        if oauth_client:
            spec[_OAUTH_CLIENT_KEY] = oauth_client
    else:
        command = str(raw.get("command") or "").strip()
        if not command:
            raise ValueError(f"server {name!r}: command is required")
        spec["command"] = command
        args = _normalize_args(raw.get("args"))
        if args:
            spec["args"] = args
        env = _normalize_env(raw.get("env"))
        if env:
            spec["env"] = env

    oauth = raw.get(_OAUTH_KEY)
    if isinstance(oauth, dict):
        if str(oauth.get("access_token") or "").strip():
            spec[_OAUTH_KEY] = dict(oauth)
        elif oauth.get("required") is True:
            spec[_OAUTH_KEY] = _required_marker(oauth)

    return spec


def _clean_group_ids(raw: Any) -> list[str]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError("group_ids must be a list")
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        group_id = str(item).strip()
        if not group_id or group_id in seen:
            continue
        if len(group_id) > 64:
            raise ValueError("group id is too long")
        seen.add(group_id)
        out.append(group_id)
    return out


def _apply_audience(spec: dict[str, Any], raw: dict[str, Any], name: str) -> None:
    """Store who may use this server. ``shared`` stays the on/off flag."""
    visibility = str(raw.get("visibility") or "").strip()
    if visibility in {"owner", "all", "groups"}:
        if visibility == "owner":
            return
        if visibility == "all":
            spec["shared"] = True
            spec["visibility"] = "all"
            return
        group_ids = _clean_group_ids(raw.get("group_ids"))
        if not group_ids:
            raise ValueError(f"server {name!r}: choose at least one user group")
        spec["shared"] = True
        spec["visibility"] = "groups"
        spec["group_ids"] = group_ids
        return
    if visibility:
        raise ValueError(f"server {name!r}: unknown visibility")
    if raw.get("shared") is True:
        spec["shared"] = True
        spec["visibility"] = "all"


def _apply_avatar(spec: dict[str, Any], raw: dict[str, Any], name: str) -> None:
    if "avatar_icon" not in raw or raw.get("avatar_icon") in (None, ""):
        return
    icon = str(raw.get("avatar_icon") or "").strip().lower()
    if not _ICON.fullmatch(icon):
        raise ValueError(f"server {name!r}: avatar icon is invalid")
    spec["avatar_icon"] = icon


def server_audience(spec: dict[str, Any]) -> tuple[str, list[str]]:
    """Return ``(visibility, group_ids)`` for list APIs."""
    if spec.get("shared") is not True:
        return "owner", []
    if spec.get("visibility") == "groups":
        return "groups", [str(item) for item in (spec.get("group_ids") or [])]
    return "all", []


def shared_server_visible(
    spec: dict[str, Any],
    *,
    is_admin: bool,
    member_group_ids: set[str],
) -> bool:
    """Whether a non-owner may use this custom server."""
    if spec.get("shared") is not True:
        return False
    if spec.get("visibility") != "groups":
        return True
    if is_admin:
        return True
    granted = {str(item).strip() for item in (spec.get("group_ids") or []) if str(item).strip()}
    return bool(granted & member_group_ids)


def custom_avatar_key(parent_instance_id: str, server_name: str) -> str:
    """Stable portrait id for one custom server on its parent connector row."""
    raw = f"{parent_instance_id}:{server_name}".encode()
    return hashlib.sha256(raw).hexdigest()[:32]


def server_display_name(name: str, spec: dict[str, Any] | None) -> str:
    """Friendly label for UI; falls back to the technical server key."""
    if isinstance(spec, dict):
        label = str(spec.get("display_name") or "").strip()
        if label:
            return label
    return name


def validate_servers_map(
    servers: Any,
    *,
    reserved_names: set[str] | None = None,
) -> dict[str, Any]:
    if servers is None:
        return {}
    if not isinstance(servers, dict):
        raise ValueError("servers must be an object")
    reserved = reserved_names or set()
    out: dict[str, Any] = {}
    for name, raw in servers.items():
        key = str(name).strip()
        if not key or not _SERVER_NAME_RE.match(key):
            raise ValueError(f"invalid server name {name!r}: use letters, digits, _ or -")
        if key in reserved:
            raise ValueError(f"server name {key!r} conflicts with a built-in connector")
        if key in out:
            raise ValueError(f"duplicate server name {key!r}")
        out[key] = normalize_server_spec(key, raw)
    return out


def oauth_tokens_from_spec(spec: dict[str, Any]) -> dict[str, Any]:
    raw = spec.get(_OAUTH_KEY)
    return dict(raw) if isinstance(raw, dict) else {}


def oauth_client_from_spec(spec: dict[str, Any]) -> dict[str, Any]:
    """Pre-registered OAuth client saved on the server, or ``{}``."""
    raw = spec.get(_OAUTH_CLIENT_KEY)
    return dict(raw) if isinstance(raw, dict) else {}


def oauth_configured(spec: dict[str, Any]) -> bool:
    oauth = oauth_tokens_from_spec(spec)
    return bool(str(oauth.get("access_token") or "").strip())


def oauth_required(spec: dict[str, Any]) -> bool:
    if oauth_configured(spec):
        return False
    oauth = oauth_tokens_from_spec(spec)
    return oauth.get("required") is True


def _required_marker(oauth: dict[str, Any]) -> dict[str, Any]:
    """The stored "authorize first" marker, keeping whether a token had lapsed."""
    return {"required": True, **({"expired": True} if oauth.get("expired") is True else {})}


def mark_oauth_reauth_required(spec: dict[str, Any]) -> dict[str, Any]:
    """Drop stale OAuth tokens and flag the dashboard to prompt re-authorization."""
    out = {k: v for k, v in spec.items() if k != _OAUTH_KEY}
    # ``expired`` tells "authorize again" apart from "never authorized".
    out[_OAUTH_KEY] = {"required": True, "expired": True}
    return out


def set_oauth_required_in_spec(spec: dict[str, Any], *, required: bool) -> dict[str, Any]:
    """Persist or clear the dashboard hint that OAuth is needed (no tokens)."""
    out = dict(spec)
    if oauth_configured(out):
        return out
    oauth = dict(oauth_tokens_from_spec(out))
    if required:
        oauth["required"] = True
        oauth.pop("access_token", None)
        oauth.pop("refresh_token", None)
        out[_OAUTH_KEY] = oauth
        return out
    oauth.pop("required", None)
    if str(oauth.get("access_token") or "").strip():
        out[_OAUTH_KEY] = oauth
    else:
        out.pop(_OAUTH_KEY, None)
    return out


def build_oauth_storage(
    tokens: dict[str, Any],
    *,
    issuer: str,
    resource: str | None,
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "access_token": str(tokens["access_token"]),
        "oauth_issuer": issuer.rstrip("/"),
    }
    refresh = str(tokens.get("refresh_token") or "").strip()
    if refresh:
        out["refresh_token"] = refresh
    if tokens.get("expires_at") is not None:
        out["expires_at"] = int(tokens["expires_at"])
    if resource:
        out["oauth_resource"] = resource
    client_id = str(tokens.get("oauth_client_id") or "").strip()
    if client_id:
        out["oauth_client_id"] = client_id
    client_secret = tokens.get("oauth_client_secret")
    if client_secret:
        out["oauth_client_secret"] = str(client_secret)
    token_endpoint = str(tokens.get("oauth_token_endpoint") or "").strip()
    if token_endpoint:
        out["oauth_token_endpoint"] = token_endpoint
    return out


def redact_server_for_api(spec: dict[str, Any]) -> dict[str, Any]:
    """Remove secrets; expose oauth preview for the dashboard."""
    out = {k: v for k, v in spec.items() if k not in _SECRET_KEYS}
    client = oauth_client_from_spec(spec)
    if client:
        secret = client.pop("client_secret", None)
        client["has_client_secret"] = bool(secret)
        out[_OAUTH_CLIENT_KEY] = client
    if oauth_configured(spec):
        oauth = oauth_tokens_from_spec(spec)
        preview: dict[str, Any] = {"configured": True}
        if oauth.get("expires_at") is not None:
            preview["expires_at"] = oauth["expires_at"]
        out[_OAUTH_KEY] = preview
    elif oauth_required(spec):
        out[_OAUTH_KEY] = {"configured": False, "required": True}
    return out


def redact_servers_for_api(servers: dict[str, Any]) -> dict[str, Any]:
    return {
        name: redact_server_for_api(spec)
        for name, spec in servers.items()
        if isinstance(spec, dict)
    }


_LEADING_MASK_RE = re.compile(r"^(?:\*{4,}|•{4,})[A-Za-z0-9_.\-+/=]{0,12}$")
_TRAILING_MASK_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,16}(?:\*{4,}|•{4,})$")
_MIDDLE_MASK_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,16}(?:\*{4,}|•{4,})[A-Za-z0-9_.\-+/=]{1,12}$")
_REDACTED_TAG_RE = re.compile(r"^\[REDACTED(?:_[A-Z0-9_]+)?\]$")
_AUTH_PREFIX_RE = re.compile(r"^(?:Bearer|Basic|Token)\s+(.+)$", re.IGNORECASE)


def is_masked_secret_placeholder(value: object) -> bool:
    """True when *value* looks like a masked secret placeholder.

    Covers UI/API masks (``****PwbY``, ``********``, ``••••••••``), prefix masks
    (``sk-****``, ``sk-ant-****``, ``sk-proj-****``), middle masks produced by
    ``PIIMiddleware`` / CLI redactors (``sk-4****5f2``, ``abcd••••wxyz``),
    base64 suffixes (``****ab==``), ``[REDACTED_API_KEY]``, and auth-prefixed
    forms (``Bearer ****...``).

    Empty strings return False so callers distinguish explicit empty values from
    redacted placeholders echoed back by scripts or UI forms.
    """
    if not isinstance(value, str):
        return False
    text = value.strip()
    if not text:
        return False
    candidates = [text]
    auth_match = _AUTH_PREFIX_RE.match(text)
    if auth_match:
        inner = auth_match.group(1).strip()
        if inner:
            candidates.append(inner)
    return any(
        blank_secret(item)
        or _LEADING_MASK_RE.match(item)
        or _TRAILING_MASK_RE.match(item)
        or _MIDDLE_MASK_RE.match(item)
        or _REDACTED_TAG_RE.match(item)
        for item in candidates
    )


def _normalized_transport(spec: dict[str, Any]) -> str:
    raw = str(spec.get("transport") or "").strip().lower()
    if raw == "http":
        return "streamable_http"
    return raw


def _normalized_args_for_compare(spec: dict[str, Any]) -> tuple[str, ...]:
    raw = spec.get("args")
    if raw is None:
        return ()
    if isinstance(raw, str):
        return tuple(line.strip() for line in raw.splitlines() if line.strip())
    if isinstance(raw, list):
        return tuple(str(item) for item in raw)
    return (str(raw),)


def _server_endpoint_unchanged(
    new_spec: dict[str, Any],
    old_spec: dict[str, Any] | None,
) -> bool:
    """True only when transport, URL, command, and args are identical to *old_spec*.

    Secret preservation must never replay stored secrets to a redirected URL,
    switched transport, or modified stdio command/args.
    """
    if not isinstance(old_spec, dict):
        return False
    if _normalized_transport(new_spec) != _normalized_transport(old_spec):
        return False
    if str(new_spec.get("url") or "").strip() != str(old_spec.get("url") or "").strip():
        return False
    if str(new_spec.get("command") or "").strip() != str(old_spec.get("command") or "").strip():
        return False
    return _normalized_args_for_compare(new_spec) == _normalized_args_for_compare(old_spec)


def _masked_secret_error(
    server: str,
    field: str,
    *,
    reauth_required: bool = False,
) -> OctopError:
    code = (
        ErrorCode.CONNECTOR_MCP_SECRET_REAUTH_REQUIRED
        if reauth_required
        else ErrorCode.CONNECTOR_MCP_MASKED_SECRET
    )
    details = {"server": server, "field": field}
    return OctopError(
        code,
        error_message(code.value, "en", **details),
        details=details,
    )


def merge_preserved_env_and_headers(
    new_servers: dict[str, Any],
    existing: dict[str, Any],
) -> dict[str, Any]:
    """Prevent masked placeholders in ``env``/``headers`` from overwriting stored secrets.

    When the server's transport, URL, command, and args are unchanged and a key
    has an existing stored value, a masked placeholder keeps the old value
    intact. When the endpoint/command changed or no stored value exists, reject
    with ``OctopError`` rather than silently persisting ``****...`` or replaying
    secrets to a new destination.
    """
    out: dict[str, Any] = {}
    for name, raw in new_servers.items():
        if not isinstance(raw, dict):
            out[name] = raw
            continue
        spec = dict(raw)
        old = existing.get(name) if isinstance(existing.get(name), dict) else None
        endpoint_same = _server_endpoint_unchanged(spec, old)
        for field in ("env", "headers"):
            raw_map = spec.get(field)
            if not isinstance(raw_map, dict):
                continue
            raw_old_map = old.get(field) if isinstance(old, dict) else None
            old_map = raw_old_map if isinstance(raw_old_map, dict) else {}
            merged_map: dict[str, Any] = {}
            for key, val in raw_map.items():
                if is_masked_secret_placeholder(val):
                    stored = old_map.get(key)
                    if isinstance(stored, str) and stored:
                        if endpoint_same:
                            merged_map[key] = stored
                            continue
                        raise _masked_secret_error(
                            name,
                            f"{field}.{key}",
                            reauth_required=True,
                        )
                    raise _masked_secret_error(name, f"{field}.{key}")
                merged_map[key] = val
            spec[field] = merged_map
        out[name] = spec
    return out


def merge_preserved_oauth(
    new_servers: dict[str, Any],
    existing: dict[str, Any],
) -> dict[str, Any]:
    """Drop client-supplied oauth blobs; keep stored tokens only when destination & client match.

    The OAuth client secret is never echoed to the dashboard, so an omitted or
    masked ``client_secret`` keeps the stored one only while the server
    destination (transport/url/command/args), ``client_id``, and ``token_url``
    are all unchanged. When any of them change, stored tokens and client secrets
    are not replayed to the new endpoint.
    """
    out: dict[str, Any] = {}
    for name, raw in new_servers.items():
        if not isinstance(raw, dict):
            out[name] = raw
            continue
        spec = dict(raw)
        spec.pop(_OAUTH_KEY, None)
        old = existing.get(name) if isinstance(existing.get(name), dict) else None
        endpoint_same = _server_endpoint_unchanged(spec, old)
        old_client = oauth_client_from_spec(old) if isinstance(old, dict) else {}
        raw_old_client_val = old.get(_OAUTH_CLIENT_KEY) if isinstance(old, dict) else None
        raw_old_client: dict[str, Any] = (
            raw_old_client_val if isinstance(raw_old_client_val, dict) else {}
        )
        client = _merge_oauth_client(
            name,
            spec.get(_OAUTH_CLIENT_KEY),
            old_client,
            raw_old_client=raw_old_client,
            endpoint_same=endpoint_same,
        )
        if client is not None:
            spec[_OAUTH_CLIENT_KEY] = client
        if isinstance(old, dict):
            old_oauth = old.get(_OAUTH_KEY)
            oauth_urls_changed = isinstance(client, dict) and not _oauth_endpoints_unchanged(
                client, raw_old_client
            )
            client_changed = (
                (not endpoint_same)
                or oauth_urls_changed
                or (_comparable_oauth_client(client) != _comparable_oauth_client(old_client))
            )
            if isinstance(old_oauth, dict) and str(old_oauth.get("access_token") or "").strip():
                spec[_OAUTH_KEY] = {"required": True} if client_changed else dict(old_oauth)
            elif isinstance(old_oauth, dict) and old_oauth.get("required") is True:
                spec[_OAUTH_KEY] = _required_marker(old_oauth)
        out[name] = spec
    return out


def _oauth_endpoints_unchanged(client: dict[str, Any], old_client: dict[str, Any]) -> bool:
    for key in ("token_endpoint", "authorization_endpoint", "token_url", "authorization_url"):
        if str(client.get(key) or "").strip() != str(old_client.get(key) or "").strip():
            return False
    return True


def _merge_oauth_client(
    name: str,
    raw: Any,
    old_client: dict[str, Any],
    *,
    raw_old_client: dict[str, Any],
    endpoint_same: bool,
) -> Any:
    if not isinstance(raw, dict):
        return raw
    client = {k: v for k, v in raw.items() if k != "has_client_secret"}
    same_client = str(client.get("client_id") or "").strip() == old_client.get("client_id")
    oauth_urls_same = _oauth_endpoints_unchanged(client, raw_old_client)
    can_preserve = endpoint_same and same_client and oauth_urls_same
    if "client_secret" in client and is_masked_secret_placeholder(client["client_secret"]):
        if can_preserve and old_client.get("client_secret"):
            client["client_secret"] = old_client["client_secret"]
        elif same_client and old_client.get("client_secret"):
            raise _masked_secret_error(
                name,
                "oauth_client.client_secret",
                reauth_required=True,
            )
        else:
            raise _masked_secret_error(name, "oauth_client.client_secret")
    elif "client_secret" not in client and can_preserve and old_client.get("client_secret"):
        client["client_secret"] = old_client["client_secret"]
    return client


def _comparable_oauth_client(client: Any) -> dict[str, Any]:
    """Shape a not-yet-normalized client like the stored one, for change detection."""
    if not isinstance(client, dict):
        return {}
    out: dict[str, Any] = {}
    for key in (
        "client_id",
        "scope",
        "authorization_endpoint",
        "token_endpoint",
        "authorization_url",
        "token_url",
    ):
        value = str(client.get(key) or "").strip()
        if value:
            out[key] = value
    secret = str(client.get("client_secret") or "")
    if secret:
        out["client_secret"] = secret
    return out


def harness_spec_for_server(spec: dict[str, Any]) -> dict[str, Any]:
    """Strip Octop meta keys; keep langchain-mcp-adapters connection fields."""
    out = {k: v for k, v in spec.items() if k not in _HARNESS_STRIP_KEYS}
    # Ensure stdio always has args list for adapters.
    if out.get("transport") == "stdio" and "args" not in out:
        out["args"] = []
    # Streamable HTTP MCP requires both content types (same as built-in remote).
    if out.get("transport") == "streamable_http":
        headers = {str(k): str(v) for k, v in dict(out.get("headers") or {}).items()}
        oauth = oauth_tokens_from_spec(spec)
        token = str(oauth.get("access_token") or "").strip()
        if token:
            headers["Authorization"] = f"Bearer {token}"
        headers.setdefault("Accept", _MCP_STREAMABLE_HTTP_ACCEPT)
        out["headers"] = headers
    return out


def enabled_harness_configs(servers: dict[str, Any]) -> dict[str, Any]:
    configs: dict[str, Any] = {}
    for name, spec in servers.items():
        if not isinstance(spec, dict):
            continue
        if not server_enabled(spec):
            continue
        configs[name] = harness_spec_for_server(spec)
    return configs


def expand_custom_instances(
    *,
    parent: Any,
    servers: dict[str, Any],
    shared_view: bool = False,
    viewer_is_admin: bool = False,
    member_group_ids: set[str] | None = None,
) -> list[dict[str, Any]]:
    """Build list-API dicts for each custom server (independent status)."""
    groups = member_group_ids or set()
    items: list[dict[str, Any]] = []
    for name, spec in servers.items():
        if not isinstance(spec, dict):
            continue
        enabled = server_enabled(spec)
        if shared_view and not shared_server_visible(
            spec, is_admin=viewer_is_admin, member_group_ids=groups
        ):
            continue
        visibility, group_ids = server_audience(spec)
        icon = str(spec.get("avatar_icon") or "").strip()
        items.append(
            {
                "instance_id": (
                    shared_synthetic_instance_id(parent.instance_id, name)
                    if shared_view
                    else synthetic_instance_id(name)
                ),
                "kind": CUSTOM_MCP_KIND,
                "display_name": server_display_name(name, spec),
                "status": "active" if enabled else "disabled",
                "mcp_server_name": (
                    shared_mcp_server_name(parent.instance_id, name) if shared_view else name
                ),
                "has_credentials": True,
                "default_open": spec.get("default_open") is True,
                "shared": spec.get("shared") is True,
                "visibility": visibility,
                "group_ids": group_ids,
                "avatar_icon": icon or None,
                "owner_user_id": parent.user_id,
                "created_at": parent.created_at,
                "updated_at": parent.updated_at,
                "_avatar_parent_id": parent.instance_id,
                "_avatar_server_name": name,
            }
        )
    items.sort(key=lambda row: str(row["display_name"]).casefold())
    return items
