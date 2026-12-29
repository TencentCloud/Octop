"""Access-token JWT helpers shared by HTTP auth and infra (Bridge)."""

from __future__ import annotations

import secrets
import time
from typing import Any, Literal, cast

import jwt

TokenPurpose = Literal["access", "mfa", "reauth", "agent", "plugin_app"]

PURPOSE_ACCESS: TokenPurpose = "access"
PURPOSE_MFA: TokenPurpose = "mfa"
PURPOSE_REAUTH: TokenPurpose = "reauth"
# Minted per tool call so an agent can call the API as the conversation's user,
# inside the boundary in ``octop.infra.auth.agent_access``.
PURPOSE_AGENT: TokenPurpose = "agent"
# Minted for path-scoped HttpOnly cookie when rendering an iframe plugin app.
PURPOSE_PLUGIN_APP: TokenPurpose = "plugin_app"

_VALID_PURPOSES = frozenset({"access", "mfa", "reauth", "agent", "plugin_app"})

# Short-lived challenge tokens (MFA verify / reauth grant).
MFA_TOKEN_TTL_SECONDS = 300
REAUTH_TOKEN_TTL_SECONDS = 300
AGENT_TOKEN_TTL_SECONDS = 120
PLUGIN_APP_TOKEN_TTL_SECONDS = 1800


class InvalidToken(Exception): ...


class TokenExpired(InvalidToken): ...


def sign_token(
    secret: bytes,
    *,
    sub: int,
    uname: str,
    role: str,
    purpose: TokenPurpose,
    ttl_seconds: int = 86400,
    mfa_version: int = 0,
    password_version: int = 0,
    amr: str | None = None,
    jti: str | None = None,
    agent_id: str | None = None,
    plugin_id: str | None = None,
    app_id: str | None = None,
) -> str:
    """Mint a JWT. ``purpose`` is required; missing purpose must fail closed."""
    if purpose not in _VALID_PURPOSES:
        raise ValueError(f"invalid token purpose: {purpose!r}")
    now = int(time.time())
    payload: dict[str, Any] = {
        "sub": str(sub),
        "uname": uname,
        "role": role,
        "purpose": purpose,
        "iat": now,
        "exp": now + ttl_seconds,
    }
    if purpose == PURPOSE_ACCESS:
        payload["mfa_version"] = int(mfa_version)
        payload["password_version"] = int(password_version)
    elif purpose == PURPOSE_AGENT:
        if not agent_id:
            raise ValueError("agent tokens require agent_id")
        payload["mfa_version"] = int(mfa_version)
        payload["password_version"] = int(password_version)
        payload["agent_id"] = agent_id
        payload["jti"] = jti or secrets.token_urlsafe(16)
    elif purpose == PURPOSE_MFA:
        payload["mfa_version"] = int(mfa_version)
        if amr is None:
            raise ValueError("mfa tokens require amr")
        payload["amr"] = amr
        payload["jti"] = jti or secrets.token_urlsafe(16)
    elif purpose == PURPOSE_REAUTH:
        payload["jti"] = jti or secrets.token_urlsafe(16)
    elif purpose == PURPOSE_PLUGIN_APP:
        if not plugin_id or not app_id:
            raise ValueError("plugin_app tokens require plugin_id and app_id")
        payload["plugin_id"] = plugin_id
        payload["app_id"] = app_id
        payload["jti"] = jti or secrets.token_urlsafe(16)
    return jwt.encode(payload, secret, algorithm="HS256")


def decode_token(secret: bytes, token: str) -> dict[str, Any]:
    try:
        payload = jwt.decode(token, secret, algorithms=["HS256"])
        if "sub" in payload:
            payload["sub"] = int(payload["sub"])
        return payload
    except jwt.ExpiredSignatureError as exc:
        raise TokenExpired() from exc
    except jwt.InvalidTokenError as exc:
        raise InvalidToken(str(exc)) from exc


def signed_token_purpose(secret: bytes, token: str) -> TokenPurpose | None:
    """Purpose of a token whose signature is valid, even if it has expired.

    Returns ``None`` for tokens that do not verify or carry no valid purpose.
    """
    try:
        payload = jwt.decode(token, secret, algorithms=["HS256"], options={"verify_exp": False})
        return token_purpose(payload)
    except (jwt.InvalidTokenError, InvalidToken):
        return None


def token_purpose(payload: dict[str, Any]) -> TokenPurpose | None:
    """Return the purpose claim, or None when absent (legacy tokens)."""
    raw = payload.get("purpose")
    if raw is None:
        return None
    if raw not in _VALID_PURPOSES:
        raise InvalidToken(f"invalid purpose: {raw!r}")
    return cast(TokenPurpose, raw)


def token_mfa_version(payload: dict[str, Any]) -> int:
    """Absent ``mfa_version`` claim ≡ 0 (pre-MFA tokens)."""
    return _optional_int_claim(payload, "mfa_version")


def token_password_version(payload: dict[str, Any]) -> int:
    """Absent ``password_version`` claim ≡ 0 (tokens issued before the claim existed)."""
    return _optional_int_claim(payload, "password_version")


def _optional_int_claim(payload: dict[str, Any], key: str) -> int:
    raw = payload.get(key)
    if raw is None:
        return 0
    try:
        return int(raw)
    except (TypeError, ValueError) as exc:
        raise InvalidToken(f"invalid {key}") from exc
