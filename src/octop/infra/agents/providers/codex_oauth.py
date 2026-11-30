"""Sign in with ChatGPT (SIWC) — ChatGPT plan usage for open-source apps.

Implements the official OAuth flow documented at
https://developers.openai.com/siwc/token-sharing-open-source:

* First sign-in registers a user-defined agent with
  ``client_id=dynamic_agent_client``; the callback returns the issued
  ``client_id`` that every later authorize / token / refresh call reuses.
* Each Octop install is one *agent host* with a stable, opaque
  ``ext_agent_host_id`` (``urn:uuid:…``), persisted before the first sign-in.
* Authorization code + PKCE (S256) through an HTTP loopback callback on
  ``127.0.0.1`` (path ``/auth/callback``; only the port may vary).
* The ID token is validated against OpenAI's JWKS; ChatGPT plan usage is
  enabled only when the token response grants ``chatgpt.tokens.use.direct``.
* Inference uses the access token as a Bearer credential against the public
  Responses API at ``https://api.openai.com/v1`` (``store: false``,
  ``stream: true``).

Credentials live at ``~/.octop/chatgpt_oauth.json`` (0600, atomic writes);
the host ID lives separately at ``~/.octop/chatgpt_host_id`` so importing a
credential file from another machine never overwrites this host's identity.
"""

from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import logging
import os
import secrets
import tempfile
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, TypedDict
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx

from octop.infra.utils.paths import PathLayout

logger = logging.getLogger(__name__)

AUTH_ISSUER = "https://auth.openai.com"
AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize"
TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token"
OIDC_DISCOVERY_URL = "https://auth.openai.com/.well-known/openid-configuration"
DYNAMIC_CLIENT_ID = "dynamic_agent_client"
AGENT_NAME_HINT = "Octop"
RESOURCE = "https://api.openai.com/v1"
CHATGPT_PLAN_BASE_URL = "https://api.openai.com/v1"
MODELS_URL = f"{CHATGPT_PLAN_BASE_URL}/models"
USAGE_SETTINGS_URL = "https://chatgpt.com/settings/usage"
IDENTITY_SCOPES: tuple[str, ...] = ("openid", "profile", "email")
PLAN_USAGE_SCOPES: tuple[str, ...] = ("offline_access", "resource.invoke", "chatgpt.tokens.use.direct")
PLAN_USAGE_SCOPE = "chatgpt.tokens.use.direct"
CALLBACK_HOST = "127.0.0.1"
CALLBACK_PATH = "/auth/callback"
DEFAULT_CALLBACK_PORT = 1455
HTTP_TIMEOUT_S = 30.0
# Refresh a little before the one-hour access token expires.
TOKEN_EXPIRY_BUFFER_MS = 5 * 60 * 1000

# Refresh error codes that mean the refresh token can never be used again.
_UNUSABLE_REFRESH_CODES = frozenset(
    {
        "invalid_grant",
        "invalid_refresh_token",
        "token_expired",
        "refresh_token_expired",
        "refresh_token_invalidated",
        "refresh_token_reused",
    }
)


class ChatGPTCredentials(TypedDict, total=False):
    """One protected credential record (schema follows the SIWC docs)."""

    email: str
    issuer: str
    subject: str
    client_id: str
    ext_agent_host_id: str
    id_token: str
    access_token: str
    refresh_token: str
    token_type: str
    expires_in: int
    expires_at: int  # epoch ms; Octop addition for refresh scheduling
    scopes: list[str]
    saved_at: str


class ChatGPTOAuthError(RuntimeError):
    """A sanitized sign-in failure with a machine-readable ``code``."""

    def __init__(self, code: str, message: str | None = None, *, status: int | None = None) -> None:
        super().__init__(message or code)
        self.code = code
        self.status = status


class ChatGPTOAuthRefreshError(RuntimeError):
    def __init__(self, message: str, *, reason: str = "unknown") -> None:
        super().__init__(message)
        self.reason = reason


# ---------------------------------------------------------------------------
# Files
# ---------------------------------------------------------------------------


def credentials_file(paths: PathLayout) -> Path:
    return paths.root / "chatgpt_oauth.json"


def host_id_file(paths: PathLayout) -> Path:
    return paths.root / "chatgpt_host_id"


def legacy_token_file(paths: PathLayout) -> Path:
    """Token file written by the retired ChatGPT Codex device-code flow."""
    return paths.root / "codex_oauth.json"


def _atomic_write_private(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", dir=str(path.parent))
    try:
        with contextlib.suppress(OSError):
            os.chmod(tmp, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.replace(tmp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise
    with contextlib.suppress(OSError):
        os.chmod(path, 0o600)


def load_or_create_host_id(paths: PathLayout) -> str:
    """Return this host's stable ``ext_agent_host_id``, creating it once."""
    path = host_id_file(paths)
    with contextlib.suppress(OSError):
        existing = path.read_text(encoding="utf-8").strip()
        if existing:
            return existing
    host_id = f"urn:uuid:{uuid.uuid4()}"
    _atomic_write_private(path, host_id + "\n")
    return host_id


def load_credentials(paths: PathLayout) -> ChatGPTCredentials | None:
    path = credentials_file(paths)
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        logger.warning("Failed to load ChatGPT credentials: %s", exc)
        return None
    if not isinstance(data, dict) or not data.get("client_id"):
        return None
    return ChatGPTCredentials(**data)  # type: ignore[typeddict-item]


def save_credentials(paths: PathLayout, cred: ChatGPTCredentials) -> None:
    _atomic_write_private(credentials_file(paths), json.dumps(cred, indent=2))


def has_legacy_token(paths: PathLayout) -> bool:
    return legacy_token_file(paths).exists()


def delete_legacy_token(paths: PathLayout) -> None:
    with contextlib.suppress(FileNotFoundError):
        legacy_token_file(paths).unlink()


def clear_session_tokens(paths: PathLayout) -> None:
    """Drop tokens but keep the account/client registration for later sign-in."""
    cred = load_credentials(paths)
    if cred is None:
        return
    for key in ("access_token", "refresh_token", "id_token", "expires_at", "expires_in", "scopes"):
        cred.pop(key, None)  # type: ignore[misc]
    save_credentials(paths, cred)


def plan_usage_enabled(cred: ChatGPTCredentials | None) -> bool:
    return bool(cred and cred.get("access_token") and PLAN_USAGE_SCOPE in (cred.get("scopes") or []))


# ---------------------------------------------------------------------------
# HTTP helpers (patched in tests)
# ---------------------------------------------------------------------------


def _post_form(url: str, data: dict[str, str]) -> httpx.Response:
    with httpx.Client(timeout=HTTP_TIMEOUT_S) as client:
        return client.post(url, data=data, headers={"Accept": "application/json"})


def _get(url: str, headers: dict[str, str] | None = None) -> httpx.Response:
    with httpx.Client(timeout=HTTP_TIMEOUT_S) as client:
        return client.get(url, headers=headers or {})


def _json_or_empty(response: httpx.Response) -> dict[str, Any]:
    try:
        body = response.json()
    except Exception:
        return {}
    return body if isinstance(body, dict) else {}


def _error_code(body: dict[str, Any]) -> str:
    err = body.get("error")
    if isinstance(err, dict):
        return str(err.get("code") or err.get("type") or "")
    return str(err or body.get("code") or "")


# ---------------------------------------------------------------------------
# OIDC discovery + ID token validation
# ---------------------------------------------------------------------------

_oidc_lock = threading.Lock()
_oidc_cache: dict[str, Any] = {}
_jwk_clients: dict[str, Any] = {}


def oidc_configuration() -> dict[str, Any]:
    with _oidc_lock:
        cached = _oidc_cache.get("config")
        if cached is not None:
            return dict(cached)
    response = _get(OIDC_DISCOVERY_URL)
    if response.status_code >= 400:
        raise ChatGPTOAuthError("discovery_failed", status=response.status_code)
    config = _json_or_empty(response)
    if not config.get("jwks_uri"):
        raise ChatGPTOAuthError("discovery_failed")
    with _oidc_lock:
        _oidc_cache["config"] = config
    return dict(config)


def _jwk_client(jwks_uri: str) -> Any:
    import jwt

    with _oidc_lock:
        client = _jwk_clients.get(jwks_uri)
        if client is None:
            client = jwt.PyJWKClient(jwks_uri, cache_keys=True, timeout=int(HTTP_TIMEOUT_S))
            _jwk_clients[jwks_uri] = client
        return client


def validate_id_token(id_token: str, *, client_id: str, nonce: str) -> dict[str, Any]:
    """Verify signature (JWKS), issuer, audience, expiry and nonce."""
    import jwt

    config = oidc_configuration()
    issuer = str(config.get("issuer") or AUTH_ISSUER)
    try:
        signing_key = _jwk_client(str(config["jwks_uri"])).get_signing_key_from_jwt(id_token)
        claims: dict[str, Any] = jwt.decode(
            id_token,
            signing_key.key,
            algorithms=["RS256", "ES256", "PS256"],
            audience=client_id,
            issuer=issuer,
            options={"require": ["exp", "iat", "iss", "aud", "sub"]},
        )
    except jwt.PyJWTError as exc:
        raise ChatGPTOAuthError("invalid_id_token", f"ID token validation failed: {exc}") from exc
    if not secrets.compare_digest(str(claims.get("nonce") or ""), nonce):
        raise ChatGPTOAuthError("invalid_id_token", "ID token nonce mismatch")
    return claims


# ---------------------------------------------------------------------------
# Authorization request
# ---------------------------------------------------------------------------


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def pkce_challenge(verifier: str) -> str:
    return _b64url(hashlib.sha256(verifier.encode("ascii")).digest())


def callback_uri(port: int) -> str:
    return f"http://{CALLBACK_HOST}:{port}{CALLBACK_PATH}"


@dataclass
class AuthorizationRequest:
    """Secrets and context of one authorization attempt (kept in memory only)."""

    redirect_uri: str
    host_id: str
    # ``None`` → first-time dynamic registration; otherwise the saved issued id.
    client_id: str | None = None
    expected_subject: str | None = None
    id_token_hint: str | None = None
    login_hint: str | None = None
    force_consent: bool = False
    # Mirrors @siwc/local ChatGPTConfig.sendHostId (defaults to False until
    # the authorization deployment requires ext_agent_host_id).
    send_host_id: bool = field(
        default_factory=lambda: os.environ.get("OCTOP_CHATGPT_SEND_HOST_ID", "").strip()
        in {"1", "true", "yes"}
    )
    state: str = field(default_factory=lambda: secrets.token_urlsafe(32))
    nonce: str = field(default_factory=lambda: secrets.token_urlsafe(32))
    code_verifier: str = field(default_factory=lambda: secrets.token_urlsafe(32))
    created_at: float = field(default_factory=time.time)

    @property
    def is_registration(self) -> bool:
        return self.client_id is None

    def authorize_url(self) -> str:
        params: dict[str, str] = {
            "client_id": self.client_id or DYNAMIC_CLIENT_ID,
            "response_type": "code",
            "redirect_uri": self.redirect_uri,
            "scope": " ".join((*IDENTITY_SCOPES, *PLAN_USAGE_SCOPES)),
            "resource": RESOURCE,
            "state": self.state,
            "nonce": self.nonce,
            "code_challenge_method": "S256",
            "code_challenge": pkce_challenge(self.code_verifier),
        }
        if self.send_host_id:
            params["ext_agent_host_id"] = self.host_id
        if self.is_registration:
            params["agent_name_hint"] = AGENT_NAME_HINT
        else:
            if self.id_token_hint:
                params["id_token_hint"] = self.id_token_hint
            if self.login_hint:
                params["login_hint"] = self.login_hint
        if self.force_consent:
            params["prompt"] = "consent"
        return f"{AUTHORIZE_URL}?{urlencode(params)}"


def new_authorization_request(
    paths: PathLayout,
    *,
    redirect_uri: str,
    new_account: bool = False,
    force_consent: bool = False,
) -> AuthorizationRequest:
    """Prepare an attempt: reuse the saved registration unless *new_account*."""
    host_id = load_or_create_host_id(paths)
    saved = None if new_account else load_credentials(paths)
    if saved is None:
        return AuthorizationRequest(redirect_uri=redirect_uri, host_id=host_id, force_consent=force_consent)
    return AuthorizationRequest(
        redirect_uri=redirect_uri,
        host_id=host_id,
        client_id=saved.get("client_id") or None,
        expected_subject=saved.get("subject") or None,
        id_token_hint=saved.get("id_token") or None,
        login_hint=saved.get("email") or None,
        force_consent=force_consent,
    )


def parse_callback(callback: str) -> dict[str, str]:
    """Return the query parameters of a pasted callback URL (or raw query)."""
    raw = callback.strip()
    query = urlsplit(raw).query if "://" in raw else raw.lstrip("?")
    return {k: v[0] for k, v in parse_qs(query, keep_blank_values=True).items() if v}


# ---------------------------------------------------------------------------
# Callback → tokens → validated credentials
# ---------------------------------------------------------------------------


def _token_scopes(body: dict[str, Any]) -> list[str]:
    raw = body.get("scope")
    if isinstance(raw, list):
        return sorted({str(s) for s in raw})
    return sorted({s for s in str(raw or "").split() if s})


def _expires_at_ms(body: dict[str, Any]) -> int:
    try:
        expires_in = int(body.get("expires_in") or 3600)
    except (TypeError, ValueError):
        expires_in = 3600
    return int(time.time() * 1000) + expires_in * 1000


def _utc_now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def exchange_code(request: AuthorizationRequest, *, code: str, client_id: str) -> dict[str, Any]:
    response = _post_form(
        TOKEN_URL,
        {
            "grant_type": "authorization_code",
            "client_id": client_id,
            "code": code,
            "code_verifier": request.code_verifier,
            "redirect_uri": request.redirect_uri,
            "resource": RESOURCE,
        },
    )
    body = _json_or_empty(response)
    if response.status_code >= 400:
        code_name = _error_code(body) or "exchange_failed"
        desc = str(body.get("error_description") or "").strip()
        req_id = response.headers.get("x-request-id") or ""
        logger.warning(
            "ChatGPT token exchange failed: status=%s error=%s desc=%r request_id=%s "
            "client_id=%s redirect_uri=%s is_registration=%s",
            response.status_code,
            code_name,
            desc,
            req_id,
            client_id,
            request.redirect_uri,
            request.is_registration,
        )
        detail = f"{code_name}: {desc}" if desc else code_name
        if req_id:
            detail = f"{detail} (request_id={req_id})"
        raise ChatGPTOAuthError(
            "invalid_grant" if code_name == "invalid_grant" else "exchange_failed",
            f"Token exchange failed (HTTP {response.status_code}): {detail}",
            status=response.status_code,
        )
    if not body.get("access_token") or not body.get("id_token"):
        raise ChatGPTOAuthError("exchange_failed", "Token response is missing tokens")
    return body


def _persist_issued_client_id(paths: PathLayout, client_id: str, host_id: str) -> None:
    """Retain the issued ``client_id`` before the one-time code exchange.

    Per OpenAI's SIWC docs, if code exchange returns ``invalid_grant``, the
    next sign-in attempt must reuse this issued client ID rather than
    registering another app.
    """
    existing = load_credentials(paths)
    if existing is not None and existing.get("client_id") == client_id:
        return
    save_credentials(
        paths,
        ChatGPTCredentials(
            client_id=client_id,
            ext_agent_host_id=host_id,
            issuer=AUTH_ISSUER,
            saved_at=_utc_now_iso(),
        ),
    )


def complete_authorization(
    paths: PathLayout,
    request: AuthorizationRequest,
    params: dict[str, str],
) -> ChatGPTCredentials:
    """Validate the callback, exchange the code, validate tokens, persist.

    Raises :class:`ChatGPTOAuthError`. When the sign-in is valid but the user
    did not grant ChatGPT plan usage, credentials are still saved and the
    error code is ``plan_usage_not_granted``.
    """
    state = params.get("state") or ""
    if not state or not secrets.compare_digest(state, request.state):
        raise ChatGPTOAuthError("state_mismatch", "OAuth state does not match this sign-in")
    if params.get("error"):
        if params["error"] == "access_denied":
            raise ChatGPTOAuthError("access_denied", "Authorization was declined")
        raise ChatGPTOAuthError("authorize_failed", f"Authorization failed: {params['error']}")
    code = params.get("code") or ""
    if not code:
        raise ChatGPTOAuthError("missing_code", "Callback did not include an authorization code")

    returned_client = params.get("client_id") or ""
    if request.is_registration:
        if not returned_client or returned_client == DYNAMIC_CLIENT_ID:
            raise ChatGPTOAuthError("registration_incomplete", "Callback did not include an issued client_id")
        client_id = returned_client
        _persist_issued_client_id(paths, client_id, request.host_id)
    else:
        client_id = request.client_id or ""
        if returned_client and returned_client != client_id:
            raise ChatGPTOAuthError("client_mismatch", "Callback client_id does not match this account")

    body = exchange_code(request, code=code, client_id=client_id)
    claims = validate_id_token(str(body["id_token"]), client_id=client_id, nonce=request.nonce)
    subject = str(claims["sub"])
    if request.expected_subject and subject != request.expected_subject:
        raise ChatGPTOAuthError("account_mismatch", "Signed in with a different ChatGPT account")

    scopes = _token_scopes(body)
    cred = ChatGPTCredentials(
        email=str(claims.get("email") or ""),
        issuer=str(claims.get("iss") or AUTH_ISSUER),
        subject=subject,
        client_id=client_id,
        ext_agent_host_id=request.host_id,
        id_token=str(body["id_token"]),
        access_token=str(body["access_token"]),
        refresh_token=str(body.get("refresh_token") or ""),
        token_type=str(body.get("token_type") or "Bearer"),
        expires_in=int(body.get("expires_in") or 3600),
        expires_at=_expires_at_ms(body),
        scopes=scopes,
        saved_at=_utc_now_iso(),
    )
    save_credentials(paths, cred)
    delete_legacy_token(paths)
    if PLAN_USAGE_SCOPE not in scopes:
        raise ChatGPTOAuthError("plan_usage_not_granted", "ChatGPT plan usage was not granted")
    return cred


# ---------------------------------------------------------------------------
# Refresh / sign out
# ---------------------------------------------------------------------------

_refresh_lock = threading.Lock()


def is_token_valid(cred: ChatGPTCredentials) -> bool:
    expires_at = int(cred.get("expires_at") or 0)
    return bool(cred.get("access_token")) and time.time() * 1000 < expires_at - TOKEN_EXPIRY_BUFFER_MS


def refresh_credentials(paths: PathLayout, cred: ChatGPTCredentials) -> ChatGPTCredentials:
    refresh_token = cred.get("refresh_token") or ""
    client_id = cred.get("client_id") or ""
    if not refresh_token or not client_id:
        raise ChatGPTOAuthRefreshError("No refresh token; sign in again", reason="signed_out")
    try:
        response = _post_form(
            TOKEN_URL,
            {
                "grant_type": "refresh_token",
                "client_id": client_id,
                "refresh_token": refresh_token,
                "resource": RESOURCE,
            },
        )
    except httpx.HTTPError as exc:
        raise ChatGPTOAuthRefreshError(f"ChatGPT token refresh failed: {exc}", reason="network") from exc
    body = _json_or_empty(response)
    if response.status_code >= 400:
        code = _error_code(body)
        if code in _UNUSABLE_REFRESH_CODES:
            clear_session_tokens(paths)
            raise ChatGPTOAuthRefreshError("ChatGPT session expired; sign in again", reason="reauth_required")
        if code == "invalid_client":
            raise ChatGPTOAuthRefreshError("ChatGPT OAuth client is invalid", reason="invalid_client")
        raise ChatGPTOAuthRefreshError(
            f"ChatGPT token refresh failed (HTTP {response.status_code})",
            reason="upstream",
        )
    if not body.get("access_token"):
        raise ChatGPTOAuthRefreshError("Refresh response is missing access_token", reason="upstream")
    updated = ChatGPTCredentials(**cred)  # type: ignore[typeddict-item]
    updated["access_token"] = str(body["access_token"])
    updated["refresh_token"] = str(body.get("refresh_token") or refresh_token)
    updated["expires_in"] = int(body.get("expires_in") or 3600)
    updated["expires_at"] = _expires_at_ms(body)
    updated["token_type"] = str(body.get("token_type") or cred.get("token_type") or "Bearer")
    if body.get("scope"):
        updated["scopes"] = _token_scopes(body)
    if body.get("id_token"):
        updated["id_token"] = str(body["id_token"])
    updated["saved_at"] = _utc_now_iso()
    save_credentials(paths, updated)
    return updated


def get_valid_access_token(paths: PathLayout) -> str | None:
    """Return a usable access token, refreshing (serialized) when near expiry."""
    cred = load_credentials(paths)
    if cred is None or not cred.get("access_token"):
        return None
    if is_token_valid(cred):
        return cred["access_token"]
    with _refresh_lock:
        # Another caller may have refreshed while we waited.
        cred = load_credentials(paths)
        if cred is None or not cred.get("access_token"):
            return None
        if is_token_valid(cred):
            return cred["access_token"]
        try:
            return refresh_credentials(paths, cred)["access_token"]
        except ChatGPTOAuthRefreshError as exc:
            logger.warning("ChatGPT OAuth refresh failed (%s): %s", exc.reason, exc)
            return None


def make_access_token_provider(paths: PathLayout, fallback: str) -> Callable[[], str]:
    """Per-request credential supplier for the harness OpenAI client.

    Runs in an executor thread for async clients, so a blocking refresh is
    acceptable. Falls back to the last known token so a failed refresh
    surfaces as the upstream 401 instead of a local crash.
    """
    last = {"token": fallback}

    def _provider() -> str:
        token = get_valid_access_token(paths)
        if token:
            last["token"] = token
        return last["token"]

    return _provider


def revoke_and_sign_out(paths: PathLayout) -> bool:
    """Revoke the renewable session, then clear local tokens.

    Returns whether remote revocation was confirmed. The client registration
    (issued client_id, subject, email) and the host ID are kept.
    """
    cred = load_credentials(paths)
    if cred is None:
        return True
    refresh_token = cred.get("refresh_token") or ""
    confirmed = not refresh_token
    if refresh_token:
        try:
            endpoint = oidc_configuration().get("revocation_endpoint")
            if endpoint:
                for attempt in range(3):
                    response = _post_form(
                        str(endpoint),
                        {
                            "token": refresh_token,
                            "token_type_hint": "refresh_token",
                            "client_id": cred.get("client_id") or "",
                        },
                    )
                    if response.status_code == 200:
                        confirmed = True
                        break
                    if response.status_code < 500:
                        break
                    time.sleep(0.5 * (attempt + 1))
        except (httpx.HTTPError, ChatGPTOAuthError) as exc:
            logger.warning("ChatGPT session revocation failed: %s", exc)
    clear_session_tokens(paths)
    return confirmed


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------


def parse_chatgpt_model_catalog(payload: Any) -> list[dict[str, Any]]:
    """Map the account model catalog (``{models: [{slug, display_name, visibility}]}``)."""
    items = payload.get("models") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        return []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in items:
        if not isinstance(item, dict) or item.get("visibility", "list") != "list":
            continue
        slug = str(item.get("slug") or item.get("id") or "").strip()
        if not slug or slug in seen:
            continue
        seen.add(slug)
        out.append({"id": slug, "name": str(item.get("display_name") or slug)})
    return out


def fetch_chatgpt_models(access_token: str) -> list[dict[str, Any]]:
    """Return the signed-in account's listable models in server order."""
    response = _get(MODELS_URL, headers={"Authorization": f"Bearer {access_token}"})
    if response.status_code >= 400:
        raise ChatGPTOAuthError("models_failed", status=response.status_code)
    return parse_chatgpt_model_catalog(_json_or_empty(response))
