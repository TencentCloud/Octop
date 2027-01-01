"""Admin KV settings for WebAuthn RP ID and allowed origins."""

from __future__ import annotations

import ipaddress
import json
import logging
from typing import Any
from urllib.parse import urlparse

from octop.infra.db.repos.settings import SettingsRepo
from octop.infra.errors import ErrorCode, OctopError

logger = logging.getLogger(__name__)

SETTINGS_KEY = "webauthn.settings"
# Browsers reject IP literals as WebAuthn RP IDs ("This is an invalid domain").
# Only the hostname ``localhost`` is usable for local HTTP development.
_LOOPBACK_RP_HOSTS = frozenset({"localhost"})


def _is_ip_literal(host: str) -> bool:
    try:
        ipaddress.ip_address(host)
    except ValueError:
        return False
    return True


def _reject_ip_rp_id(rp_id: str) -> None:
    if _is_ip_literal(rp_id):
        raise OctopError(
            ErrorCode.WEBAUTHN_INVALID_DOMAIN,
            "WebAuthn RP ID cannot be an IP address; use localhost or a DNS hostname",
        )


def _read_blob(settings_repo: SettingsRepo) -> dict[str, Any] | None:
    raw = settings_repo.get(SETTINGS_KEY)
    if raw is None or raw == "":
        return None
    try:
        data = json.loads(raw)
    except (ValueError, TypeError):
        logger.warning("webauthn settings blob is not valid JSON; ignoring")
        return None
    if not isinstance(data, dict):
        logger.warning("webauthn settings blob is not an object; ignoring")
        return None
    return data


def _normalize_origin(raw: str) -> str:
    """Normalize an HTTP(S) origin by stripping paths, trailing slashes, case, and default ports."""
    s = (raw or "").strip()
    if not s:
        return ""
    try:
        parsed = urlparse(s)
    except ValueError:
        return s.rstrip("/")
    scheme = parsed.scheme.lower()
    host = (parsed.hostname or "").lower()
    if scheme not in ("http", "https") or not host:
        return s.rstrip("/")
    try:
        port = parsed.port
    except ValueError:
        return s.rstrip("/")
    host_part = f"[{host}]" if ":" in host else host
    default_port = 80 if scheme == "http" else 443
    if port is not None and port != default_port:
        return f"{scheme}://{host_part}:{port}"
    return f"{scheme}://{host_part}"


def _normalize_origins(raw: Any) -> list[str]:
    """Parse and normalize a list or comma-separated string of origins."""
    items: list[str]
    if isinstance(raw, list):
        items = [str(o) for o in raw]
    elif isinstance(raw, str):
        items = raw.split(",")
    else:
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in items:
        norm = _normalize_origin(item)
        if norm and norm not in seen:
            seen.add(norm)
            out.append(norm)
    return out


def _normalize_rp_id(raw: str) -> str:
    """Normalize a WebAuthn RP ID to a lowercase hostname without scheme, port, or subpath."""
    s = (raw or "").strip()
    if not s:
        return ""
    if "://" in s:
        try:
            parsed = urlparse(s)
            return (parsed.hostname or "").lower()
        except ValueError:
            return s.lower()
    head = s.split("/", 1)[0].split("?", 1)[0].split("#", 1)[0]
    try:
        parsed = urlparse(f"https://{head}")
        return (parsed.hostname or head).lower()
    except ValueError:
        return head.lower()


def load_webauthn_config(settings_repo: SettingsRepo) -> tuple[str, list[str]]:
    """Return ``(rp_id, origins)``. Raises ``WEBAUTHN_CONFIG_INVALID`` when unset."""
    blob = _read_blob(settings_repo)
    if blob is None:
        raise OctopError(
            ErrorCode.WEBAUTHN_CONFIG_INVALID,
            "webauthn is not configured",
        )
    rp_id = _normalize_rp_id(str(blob.get("rp_id") or ""))
    origins = _normalize_origins(blob.get("origins"))
    if not rp_id or not origins:
        raise OctopError(
            ErrorCode.WEBAUTHN_CONFIG_INVALID,
            "webauthn rp_id and origins are required",
        )
    _reject_ip_rp_id(rp_id)
    return rp_id, origins


def passwordless_login_enabled(settings_repo: SettingsRepo) -> bool:
    """Whether the login page may offer passwordless passkey sign-in.

    Missing or non-boolean values stay off. Admins turn this on under
    App settings → Passkeys.
    """
    blob = _read_blob(settings_repo) or {}
    return blob.get("passwordless_login") is True


def load_view(settings_repo: SettingsRepo) -> dict[str, Any]:
    blob = _read_blob(settings_repo) or {}
    rp_id = _normalize_rp_id(str(blob.get("rp_id") or ""))
    origins = _normalize_origins(blob.get("origins"))
    return {
        "rp_id": rp_id or None,
        "origins": origins,
        "passwordless_login": blob.get("passwordless_login") is True,
    }


def save_settings(settings_repo: SettingsRepo, body: dict[str, Any]) -> dict[str, Any]:
    blob = _read_blob(settings_repo) or {}
    if "rp_id" in body:
        rp_id = _normalize_rp_id(str(body["rp_id"] or ""))
        if rp_id:
            _reject_ip_rp_id(rp_id)
        blob["rp_id"] = rp_id
    if "origins" in body:
        raw = body["origins"]
        if raw is None:
            blob["origins"] = []
        elif isinstance(raw, (list, str)):
            blob["origins"] = _normalize_origins(raw)
    if "passwordless_login" in body:
        blob["passwordless_login"] = body["passwordless_login"] is True
    settings_repo.set(SETTINGS_KEY, json.dumps(blob, ensure_ascii=False))
    return load_view(settings_repo)


def _loopback_rp(origin: str) -> tuple[str, list[str]] | None:
    """When admin settings are unset, allow ``http(s)://localhost`` only.

    Chromium rejects IP literals (including ``127.0.0.1`` / ``::1``) as
    WebAuthn RP IDs with "This is an invalid domain". Production hosts still
    require explicit ``webauthn.settings``.
    """
    try:
        parsed = urlparse(origin)
    except ValueError:
        return None
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in ("http", "https"):
        return None
    if _is_ip_literal(host):
        raise OctopError(
            ErrorCode.WEBAUTHN_INVALID_DOMAIN,
            "WebAuthn cannot use an IP address; open the app via http://localhost",
        )
    if host not in _LOOPBACK_RP_HOSTS:
        return None
    # RP ID is the host without port (WebAuthn requirement).
    return host, [origin]


def passkey_block_reason(settings_repo: SettingsRepo, origin: str) -> str | None:
    """Why passkeys cannot be used from ``origin``.

    ``None`` means this address can register a passkey. Other values:

    - ``unconfigured``: no relying-party settings, and the host is not localhost
    - ``origin``: settings exist, but this exact URL is not on the allow-list
    - ``ip``: the host is an IP address, which browsers reject
    """
    origin = (origin or "").strip()
    if not origin:
        return None
    try:
        parsed = urlparse(origin)
    except ValueError:
        return "unconfigured"
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in ("http", "https") or not host:
        return "unconfigured"
    if _is_ip_literal(host):
        return "ip"
    norm_origin = _normalize_origin(origin)
    try:
        _rp_id, origins = load_webauthn_config(settings_repo)
    except OctopError as exc:
        if exc.code == ErrorCode.WEBAUTHN_INVALID_DOMAIN:
            return "ip"
        if exc.code != ErrorCode.WEBAUTHN_CONFIG_INVALID:
            raise
        if host in _LOOPBACK_RP_HOSTS:
            return None
        return "unconfigured"
    if norm_origin not in origins:
        return "origin"
    return None


def assert_origin_allowed(settings_repo: SettingsRepo, origin: str) -> tuple[str, list[str]]:
    norm_origin = _normalize_origin(origin)
    try:
        rp_id, origins = load_webauthn_config(settings_repo)
    except OctopError as exc:
        if exc.code == ErrorCode.WEBAUTHN_CONFIG_INVALID:
            fallback = _loopback_rp(norm_origin)
            if fallback is not None:
                return fallback
        raise
    if norm_origin not in origins:
        raise OctopError(
            ErrorCode.WEBAUTHN_CONFIG_INVALID,
            "request origin is not in the webauthn allow-list",
        )
    return rp_id, origins
