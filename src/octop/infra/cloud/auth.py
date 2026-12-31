"""Unified Tencent Cloud OAuth and CAM credential store, refresh, and tccli bridge.

Supports four authentication modes behind one per-user credential abstraction:

* ``oauth``    — Browser OAuth flow (same gateway as ``tccli``), auto-refreshes STS.
* ``cam_aksk`` — Long-lived CAM sub-account SecretId / SecretKey.
* ``cam_sts``  — Caller-provided temporary STS SecretId / SecretKey / Token.
* ``cam_role`` — Base CAM keys + ``RoleArn`` via ``sts:AssumeRole``, auto-refreshes STS.

On PostgreSQL, credentials are sealed with ``PURPOSE_CLOUD_ACCOUNT`` in the
shared ``secrets`` table so every replica can decrypt them (with read fallback
for legacy per-host ``cloud.key`` blobs and plaintext JSON rows).
"""

from __future__ import annotations

import base64
import json
import logging
import os
import secrets
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
from contextlib import suppress
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any, Literal, Protocol
from urllib.parse import urlencode

from cryptography.fernet import Fernet, InvalidToken
from tencentcloud.common.credential import Credential

from octop.infra.cloud.sts_cam import (
    DEFAULT_ROLE_DURATION_S,
    CallerIdentity,
    CloudError,
    assume_role,
    mask_secret_id,
    verify_caller_identity,
)
from octop.infra.errors import ErrorCode, OctopError

logger = logging.getLogger(__name__)

AuthMode = Literal["oauth", "cam_aksk", "cam_sts", "cam_role"]
VALID_AUTH_MODES: frozenset[str] = frozenset({"oauth", "cam_aksk", "cam_sts", "cam_role"})

_AUTH_URL = "https://cloud.tencent.com/open/authorize"
_REDIRECT_URL = "https://cli.cloud.tencent.com/oauth"
_API_ENDPOINT = "https://cli.cloud.tencent.com"
_APP_ID = 100038427476
_SITE = "cn"
_LANG = "zh-CN"

STATE_TTL_S = 600.0
CRED_REFRESH_SAFE_S = 300.0
ACCESS_REFRESH_SAFE_S = 300.0

# Single-flight refresh locks per user_id so concurrent workbench requests never
# race on refreshToken rotation or AssumeRole calls.
_REFRESH_LOCKS_GUARD = threading.Lock()
_REFRESH_LOCKS: dict[int, threading.Lock] = {}


def _refresh_lock_for(user_id: int) -> threading.Lock:
    key = int(user_id)
    with _REFRESH_LOCKS_GUARD:
        lock = _REFRESH_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _REFRESH_LOCKS[key] = lock
        return lock


def _write_private(path: Path, data: bytes) -> None:
    """Write bytes as 0600. ``umask`` would otherwise leave secrets readable."""
    path.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(path.parent, 0o700)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.write(fd, data)
    finally:
        os.close(fd)
    os.chmod(path, 0o600)


def _post_json(path: str, body: dict[str, Any]) -> dict[str, Any]:
    payload = json.dumps(body).encode()
    request = urllib.request.Request(
        _API_ENDPOINT + path,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:  # noqa: S310
            raw = response.read().decode() or "{}"
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors="replace")[:200]
        raise CloudError(f"HTTP {exc.code}: {detail}") from exc
    except Exception as exc:  # noqa: BLE001 - surface any transport failure
        raise CloudError(f"腾讯云 OAuth 网关不可达: {exc}") from exc

    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise CloudError("腾讯云 OAuth 网关返回了无法解析的内容") from exc
    if not isinstance(parsed, dict):
        raise CloudError("腾讯云 OAuth 网关返回了意外的内容")
    if "Error" in parsed:
        raise CloudError(json.dumps(parsed["Error"], ensure_ascii=False))
    return parsed


def build_authorization(state: str) -> str:
    redirect = _REDIRECT_URL + "?" + urlencode({"browser": "no", "lang": _LANG, "site": _SITE})
    query = urlencode(
        {
            "scope": "login",
            "app_id": _APP_ID,
            "redirect_url": redirect,
            "state": state,
        }
    )
    return f"{_AUTH_URL}?{query}".replace("_", "%5F")


def decode_ticket(code: str) -> dict[str, Any]:
    cleaned = "".join(code.split())
    if not cleaned:
        raise CloudError("验证码为空")
    padded = cleaned + "=" * (-len(cleaned) % 4)
    try:
        payload = json.loads(base64.b64decode(padded, validate=False))
    except Exception as exc:  # noqa: BLE001 - any decode failure is user input
        raise CloudError("验证码不是有效的 base64 票据") from exc
    if not isinstance(payload, dict) or not payload.get("accessToken"):
        raise CloudError("验证码缺少 accessToken")
    return payload


def fetch_sts(access_token: str, site: str = _SITE) -> dict[str, Any]:
    payload = _post_json(
        "/get_temp_cred",
        {"TraceId": str(uuid.uuid4()), "AccessToken": access_token, "Site": site},
    )
    try:
        return {
            "secret_id": str(payload["SecretId"]),
            "secret_key": str(payload["SecretKey"]),
            "token": str(payload.get("Token") or ""),
            "expires_at": float(payload["ExpiresAt"]),
        }
    except (KeyError, TypeError, ValueError) as exc:
        raise CloudError("临时凭证响应缺少字段") from exc


def refresh_access_token(refresh_token: str, open_id: str, site: str = _SITE) -> dict[str, Any]:
    payload = _post_json(
        "/refresh_user_token",
        {
            "TraceId": str(uuid.uuid4()),
            "RefreshToken": refresh_token,
            "OpenId": open_id,
            "Site": site,
        },
    )
    try:
        result: dict[str, Any] = {
            "access_token": str(payload["AccessToken"]),
            "access_expires_at": float(payload["ExpiresAt"]),
        }
        rotated = payload.get("RefreshToken")
        if isinstance(rotated, str) and rotated.strip():
            result["refresh_token"] = rotated.strip()
        return result
    except (KeyError, TypeError, ValueError) as exc:
        raise CloudError("刷新响应缺少字段") from exc


def _normalize_auth_mode(raw: Any) -> AuthMode:
    text = str(raw or "oauth").strip()
    if text == "cam_aksk":
        return "cam_aksk"
    if text == "cam_sts":
        return "cam_sts"
    if text == "cam_role":
        return "cam_role"
    return "oauth"


@dataclass(frozen=True)
class CloudCredential:
    secret_id: str
    secret_key: str
    token: str
    expires_at: float
    access_token: str = ""
    access_expires_at: float = 0.0
    refresh_token: str = ""
    open_id: str = ""
    site: str = _SITE
    auth_mode: AuthMode = "oauth"
    identity: CallerIdentity | None = None
    role_arn: str = ""
    external_id: str = ""
    role_session_name: str = ""
    duration_seconds: int = DEFAULT_ROLE_DURATION_S
    base_secret_id: str = ""
    base_secret_key: str = ""
    mirror_tccli: bool = False
    last_verified_at: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        data: dict[str, Any] = {
            "auth_mode": self.auth_mode,
            "secret_id": self.secret_id,
            "secret_key": self.secret_key,
            "token": self.token,
            "expires_at": self.expires_at,
            "access_token": self.access_token,
            "access_expires_at": self.access_expires_at,
            "refresh_token": self.refresh_token,
            "open_id": self.open_id,
            "site": self.site,
            "mirror_tccli": self.mirror_tccli,
            "last_verified_at": self.last_verified_at,
        }
        if self.identity is not None:
            data["identity"] = self.identity.to_dict()
        if self.role_arn:
            data["role_arn"] = self.role_arn
        if self.external_id:
            data["external_id"] = self.external_id
        if self.role_session_name:
            data["role_session_name"] = self.role_session_name
        if self.auth_mode == "cam_role":
            data["duration_seconds"] = self.duration_seconds
            data["base_secret_id"] = self.base_secret_id
            data["base_secret_key"] = self.base_secret_key
        return data

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> CloudCredential:
        auth_mode = _normalize_auth_mode(raw.get("auth_mode"))
        duration = raw.get("duration_seconds")
        try:
            duration_int = int(duration) if duration is not None else DEFAULT_ROLE_DURATION_S
        except (TypeError, ValueError):
            duration_int = DEFAULT_ROLE_DURATION_S
        return cls(
            secret_id=str(raw.get("secret_id") or ""),
            secret_key=str(raw.get("secret_key") or ""),
            token=str(raw.get("token") or ""),
            expires_at=float(raw.get("expires_at") or 0),
            access_token=str(raw.get("access_token") or ""),
            access_expires_at=float(raw.get("access_expires_at") or 0),
            refresh_token=str(raw.get("refresh_token") or ""),
            open_id=str(raw.get("open_id") or ""),
            site=str(raw.get("site") or _SITE),
            auth_mode=auth_mode,
            identity=CallerIdentity.from_dict(raw.get("identity")),
            role_arn=str(raw.get("role_arn") or ""),
            external_id=str(raw.get("external_id") or ""),
            role_session_name=str(raw.get("role_session_name") or ""),
            duration_seconds=duration_int,
            base_secret_id=str(raw.get("base_secret_id") or ""),
            base_secret_key=str(raw.get("base_secret_key") or ""),
            mirror_tccli=bool(raw.get("mirror_tccli", False)),
            last_verified_at=float(raw.get("last_verified_at") or 0),
        )

    def has_expiry(self) -> bool:
        if self.auth_mode == "cam_aksk":
            return False
        return not (self.auth_mode == "cam_sts" and self.expires_at <= 0)

    def remaining(self, *, now: float | None = None) -> float:
        if not self.has_expiry():
            return float("inf")
        return self.expires_at - (time.time() if now is None else now)

    def is_valid(self, *, now: float | None = None) -> bool:
        if not self.has_expiry():
            return True
        return self.remaining(now=now) > CRED_REFRESH_SAFE_S

    def can_refresh(self) -> bool:
        if self.auth_mode == "oauth":
            return bool(self.refresh_token and self.open_id)
        if self.auth_mode == "cam_role":
            return bool(self.base_secret_id and self.base_secret_key and self.role_arn)
        return False

    def display_secret_id(self) -> str:
        return mask_secret_id(
            self.base_secret_id if self.auth_mode == "cam_role" else self.secret_id
        )


def credential_of(credential: CloudCredential) -> Credential:
    """Build a Tencent Cloud SDK ``Credential`` ready for CVM / Lighthouse / COS / CLS."""
    return Credential(credential.secret_id, credential.secret_key, credential.token or None)


def credential_from_ticket(
    ticket: dict[str, Any],
    *,
    verify_identity: bool = True,
) -> CloudCredential:
    access_token = str(ticket.get("accessToken") or "")
    site = str(ticket.get("site") or _SITE)
    sts = fetch_sts(access_token, site)
    identity: CallerIdentity | None = None
    verified_at = 0.0
    if verify_identity:
        identity = verify_caller_identity(sts["secret_id"], sts["secret_key"], sts["token"])
        verified_at = time.time()
    return CloudCredential(
        secret_id=sts["secret_id"],
        secret_key=sts["secret_key"],
        token=sts["token"],
        expires_at=sts["expires_at"],
        access_token=access_token,
        access_expires_at=float(ticket.get("expiresAt") or 0),
        refresh_token=str(ticket.get("refreshToken") or ""),
        open_id=str(ticket.get("openId") or ""),
        site=site,
        auth_mode="oauth",
        identity=identity,
        last_verified_at=verified_at,
    )


def credential_from_cam(
    *,
    mode: AuthMode,
    secret_id: str,
    secret_key: str,
    token: str = "",
    expires_at: float = 0.0,
    role_arn: str = "",
    external_id: str = "",
    role_session_name: str = "",
    duration_seconds: int = DEFAULT_ROLE_DURATION_S,
    mirror_tccli: bool = False,
) -> CloudCredential:
    """Validate CAM credentials (AK/SK, STS, or AssumeRole) via Tencent Cloud STS."""
    sid = secret_id.strip()
    skey = secret_key.strip()
    tok = token.strip()
    if mode not in {"cam_aksk", "cam_sts", "cam_role"}:
        raise CloudError(f"不支持的 CAM 认证方式: {mode}")
    if not sid or not skey:
        raise CloudError("SecretId 和 SecretKey 不能为空")

    if mode == "cam_aksk":
        identity = verify_caller_identity(sid, skey)
        return CloudCredential(
            secret_id=sid,
            secret_key=skey,
            token="",
            expires_at=0.0,
            auth_mode="cam_aksk",
            identity=identity,
            mirror_tccli=bool(mirror_tccli),
            last_verified_at=time.time(),
        )

    if mode == "cam_sts":
        if not tok:
            raise CloudError("STS 临时凭证模式必须填写 Token")
        if expires_at > 0 and expires_at <= time.time():
            raise CloudError("提供的 STS 临时凭证已过期")
        identity = verify_caller_identity(sid, skey, tok)
        return CloudCredential(
            secret_id=sid,
            secret_key=skey,
            token=tok,
            expires_at=float(expires_at or 0.0),
            auth_mode="cam_sts",
            identity=identity,
            last_verified_at=time.time(),
        )

    assumed = assume_role(
        sid,
        skey,
        role_arn=role_arn,
        role_session_name=role_session_name,
        external_id=external_id,
        duration_seconds=duration_seconds,
    )
    identity = verify_caller_identity(
        assumed["secret_id"],
        assumed["secret_key"],
        assumed["token"],
    )
    return CloudCredential(
        secret_id=assumed["secret_id"],
        secret_key=assumed["secret_key"],
        token=assumed["token"],
        expires_at=float(assumed["expires_at"]),
        auth_mode="cam_role",
        identity=identity,
        role_arn=assumed["role_arn"],
        external_id=external_id.strip(),
        role_session_name=assumed["role_session_name"],
        duration_seconds=int(assumed["duration_seconds"]),
        base_secret_id=sid,
        base_secret_key=skey,
        last_verified_at=time.time(),
    )


def refresh_credential(
    credential: CloudCredential,
    *,
    verify_identity: bool = False,
) -> CloudCredential:
    if credential.auth_mode == "cam_aksk":
        identity = verify_caller_identity(credential.secret_id, credential.secret_key)
        return replace(credential, identity=identity, last_verified_at=time.time())

    if credential.auth_mode == "cam_sts":
        identity = verify_caller_identity(
            credential.secret_id, credential.secret_key, credential.token
        )
        return replace(credential, identity=identity, last_verified_at=time.time())

    if credential.auth_mode == "cam_role":
        if not credential.can_refresh():
            raise CloudError("角色扮演凭证缺少基础密钥或 RoleArn，请重新配置")
        assumed = assume_role(
            credential.base_secret_id,
            credential.base_secret_key,
            role_arn=credential.role_arn,
            role_session_name=credential.role_session_name,
            external_id=credential.external_id,
            duration_seconds=credential.duration_seconds,
        )
        role_identity: CallerIdentity | None = credential.identity
        if verify_identity or role_identity is None:
            role_identity = verify_caller_identity(
                assumed["secret_id"], assumed["secret_key"], assumed["token"]
            )
        return replace(
            credential,
            secret_id=assumed["secret_id"],
            secret_key=assumed["secret_key"],
            token=assumed["token"],
            expires_at=float(assumed["expires_at"]),
            identity=role_identity,
            last_verified_at=time.time(),
        )

    access_token = credential.access_token
    access_expires_at = credential.access_expires_at
    refresh_token = credential.refresh_token
    if access_expires_at - time.time() < ACCESS_REFRESH_SAFE_S:
        if not credential.can_refresh():
            raise CloudError("访问令牌已过期且无法续期，请重新授权")
        renewed = refresh_access_token(
            credential.refresh_token, credential.open_id, credential.site
        )
        access_token = renewed["access_token"]
        access_expires_at = renewed["access_expires_at"]
        refresh_token = str(renewed.get("refresh_token") or refresh_token)
    sts = fetch_sts(access_token, credential.site)
    oauth_identity: CallerIdentity | None = credential.identity
    verified_at = credential.last_verified_at
    if verify_identity or oauth_identity is None:
        oauth_identity = verify_caller_identity(sts["secret_id"], sts["secret_key"], sts["token"])
        verified_at = time.time()
    return replace(
        credential,
        secret_id=sts["secret_id"],
        secret_key=sts["secret_key"],
        token=sts["token"],
        expires_at=sts["expires_at"],
        access_token=access_token,
        access_expires_at=access_expires_at,
        refresh_token=refresh_token,
        identity=oauth_identity,
        last_verified_at=verified_at,
    )


def status_payload_for(credential: CloudCredential | None) -> dict[str, Any]:
    if credential is None:
        return {"authorized": False, "state": "missing", "can_refresh": False}
    base: dict[str, Any] = {
        "auth_mode": credential.auth_mode,
        "secret_id_masked": credential.display_secret_id(),
        "can_refresh": credential.can_refresh(),
        "last_verified_at": credential.last_verified_at or None,
    }
    if credential.identity is not None:
        base["identity"] = credential.identity.to_dict()
    if credential.role_arn:
        base["role_arn"] = credential.role_arn
    if credential.auth_mode == "cam_aksk":
        base["mirror_tccli"] = credential.mirror_tccli

    if not credential.has_expiry():
        return {
            **base,
            "authorized": True,
            "state": "valid",
            "expires_at": None,
            "remaining_seconds": None,
        }

    remaining = int(credential.expires_at - time.time())
    if remaining > CRED_REFRESH_SAFE_S:
        return {
            **base,
            "authorized": True,
            "state": "valid",
            "expires_at": credential.expires_at,
            "remaining_seconds": remaining,
        }
    return {
        **base,
        "authorized": False,
        "state": "expired",
        "expires_at": credential.expires_at,
        "remaining_seconds": remaining,
    }


class _SecretBytes(Protocol):
    def get(self, k: str) -> bytes | None: ...

    def put(self, k: str, value: bytes) -> None: ...

    def put_if_absent(self, k: str, value: bytes) -> bool: ...

    def delete(self, k: str) -> bool: ...


def _cred_key(user_id: int) -> str:
    return f"cloud.cred.{int(user_id)}"


def _state_key(user_id: int) -> str:
    return f"cloud.state.{int(user_id)}"


def _login_state_key(state: str) -> str:
    return f"cloud.login_state.{state}"


def _user_id_from_blob(path: Path) -> int | None:
    name = path.name
    prefix = "tencent-"
    suffix = ".enc"
    if not name.startswith(prefix) or not name.endswith(suffix):
        return None
    raw = name[len(prefix) : -len(suffix)]
    if not raw.isdigit():
        return None
    return int(raw)


def _shared_cloud_key() -> Fernet | None:
    """A configured key is read-only and must never fall back to a pod-local key."""
    location = os.environ.get("OCTOP_CLOUD_KEY_FILE")
    if location is None:
        return None
    path = Path(location)
    try:
        if not path.is_absolute() or not path.is_file():
            raise ValueError
        return Fernet(path.read_bytes().strip())
    except (OSError, ValueError):
        raise OctopError.localized(
            ErrorCode.APP_CONFIG_INVALID,
            detail="OCTOP_CLOUD_KEY_FILE",
            details={"detail": "OCTOP_CLOUD_KEY_FILE"},
            status=503,
        ) from None


class CloudCredentialStore:
    """Per-user Tencent Cloud / CAM credential store.

    ``secrets`` is bound on PostgreSQL so every replica shares one encrypted
    source of truth (sealed with ``OCTOP_CLOUD_KEY_FILE`` across replicas).
    SQLite keeps encrypted per-user files under ``~/.octop/secrets/cloud/``.
    """

    def __init__(self, root: Path, secrets: _SecretBytes | None = None) -> None:
        self._dir = root / "secrets" / "cloud"
        self._key_path = root / "secrets" / "cloud.key"
        self._secrets = secrets
        self._shared_key = _shared_cloud_key() if secrets is not None else None

    @property
    def shared(self) -> bool:
        return self._secrets is not None

    def _fernet(self, *, create: bool = False) -> Fernet:
        if self._shared_key is not None:
            return self._shared_key
        if create and not self._key_path.exists():
            _write_private(self._key_path, Fernet.generate_key())
        return Fernet(self._key_path.read_bytes().strip())

    def _path(self, user_id: int) -> Path:
        return self._dir / f"tencent-{int(user_id)}.enc"

    def _state_path(self, user_id: int) -> Path:
        return self._dir / f"state-{int(user_id)}.json"

    def _login_state_path(self, state: str) -> Path:
        return self._dir / f"login-state-{state}.json"

    def load(self, user_id: int) -> CloudCredential | None:
        if self._secrets is not None:
            return self._load_shared(user_id)
        path = self._path(user_id)
        if not path.is_file():
            return None
        try:
            raw = json.loads(self._fernet().decrypt(path.read_bytes()))
        except Exception:  # noqa: BLE001 - corrupted blob must not crash callers
            return None
        return self._credential_or_none(raw)

    def save(self, user_id: int, credential: CloudCredential) -> None:
        if self._secrets is not None:
            self._secrets.put(_cred_key(user_id), self._seal(credential))
            self._path(user_id).unlink(missing_ok=True)
            return
        _write_private(self._path(user_id), self._seal(credential))

    def clear(self, user_id: int) -> bool:
        removed = False
        if self._secrets is not None:
            removed = self._secrets.delete(_cred_key(user_id)) or removed
            removed = self._secrets.delete(_state_key(user_id)) or removed
        for path in (self._path(user_id), self._state_path(user_id)):
            try:
                path.unlink()
                removed = True
            except FileNotFoundError:
                continue
        return removed

    def new_state(self, user_id: int) -> str:
        value = secrets.token_urlsafe(16)
        payload = json.dumps({"state": value, "created_at": time.time()}).encode()
        if self._secrets is not None:
            self._secrets.put(_state_key(user_id), payload)
            self._state_path(user_id).unlink(missing_ok=True)
            return value
        _write_private(self._state_path(user_id), payload)
        return value

    def consume_state(self, user_id: int, state: str) -> bool | None:
        if self._secrets is not None:
            raw = self._secrets.get(_state_key(user_id))
            if raw is None:
                return None
            try:
                payload = json.loads(raw)
            except (UnicodeDecodeError, json.JSONDecodeError):
                return None
            result = self._match_state(payload, state)
            if result is True:
                self._secrets.delete(_state_key(user_id))
            return result
        path = self._state_path(user_id)
        if not path.is_file():
            return None
        try:
            payload = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError):
            return None
        result = self._match_state(payload, state)
        if result is True:
            path.unlink(missing_ok=True)
        return result

    def new_login_state(self) -> str:
        """Issue a short-lived unauthenticated OAuth state for the ``/login`` page."""
        value = secrets.token_urlsafe(16)
        payload = json.dumps({"state": value, "created_at": time.time()}).encode()
        if self._secrets is not None:
            self._secrets.put(_login_state_key(value), payload)
            return value
        self._prune_expired_login_states()
        _write_private(self._login_state_path(value), payload)
        return value

    def consume_login_state(self, state: str) -> bool:
        """Verify and burn a ``/login`` OAuth state once."""
        cleaned = state.strip()
        if not cleaned or any(ch in cleaned for ch in ("/", "\\", "..")):
            return False
        if self._secrets is not None:
            key = _login_state_key(cleaned)
            raw = self._secrets.get(key)
            if raw is None:
                return False
            self._secrets.delete(key)
            try:
                payload = json.loads(raw)
            except (UnicodeDecodeError, json.JSONDecodeError):
                return False
            return self._match_state(payload, cleaned) is True

        path = self._login_state_path(cleaned)
        if not path.is_file():
            return False
        try:
            payload = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError):
            path.unlink(missing_ok=True)
            return False
        path.unlink(missing_ok=True)
        return self._match_state(payload, cleaned) is True

    def _prune_expired_login_states(self) -> None:
        if not self._dir.is_dir():
            return
        now = time.time()
        for path in self._dir.glob("login-state-*.json"):
            try:
                payload = json.loads(path.read_text())
                created = float(payload.get("created_at") or 0)
                if now - created > STATE_TTL_S:
                    path.unlink(missing_ok=True)
            except Exception:  # noqa: BLE001
                path.unlink(missing_ok=True)

    def adopt_local(self) -> int:
        """Copy local ciphertext into the shared table when that user has no row yet.

        A row already in the database wins. Imported files are removed so a
        later logout cannot be restored from this machine's disk.
        """
        secrets_repo = self._secrets
        if secrets_repo is None or not self._dir.is_dir() or not self._key_path.is_file():
            return 0
        try:
            fernet = Fernet(self._key_path.read_bytes().strip())
        except Exception:  # noqa: BLE001 - a bad key must not block startup
            return 0
        imported = 0
        for path in sorted(self._dir.glob("tencent-*.enc")):
            user_id = _user_id_from_blob(path)
            if user_id is None:
                continue
            try:
                raw = json.loads(fernet.decrypt(path.read_bytes()))
            except Exception:  # noqa: BLE001 - skip a blob this key cannot read
                continue
            credential = self._credential_or_none(raw)
            if credential is None:
                continue
            if secrets_repo.put_if_absent(_cred_key(user_id), self._seal(credential)):
                imported += 1
            elif self._load_shared(user_id) is None:
                # Keep a recoverable ciphertext out of the import glob. Otherwise
                # a later logout on a different pod could revive the stale login.
                with suppress(FileNotFoundError):
                    path.rename(path.with_suffix(f".enc.{uuid.uuid4().hex}.bak"))
                continue
            path.unlink(missing_ok=True)
        if imported:
            logger.info(
                "imported %d Tencent Cloud login(s) into the control-plane database",
                imported,
            )
        return imported

    def _load_shared(self, user_id: int) -> CloudCredential | None:
        secrets_repo = self._secrets
        if secrets_repo is None:
            return None
        raw = secrets_repo.get(_cred_key(user_id))
        if raw is None:
            return None
        return self._credential_from_stored(raw)

    def _seal(self, credential: CloudCredential) -> bytes:
        return self._fernet(create=True).encrypt(_dump_credential(credential))

    def _credential_from_stored(self, raw: bytes) -> CloudCredential | None:
        """Read a sealed blob, or a legacy plaintext JSON row."""
        if not raw.lstrip().startswith(b"{"):
            try:
                raw = self._fernet().decrypt(raw)
            except (InvalidToken, OSError, ValueError):
                logger.warning(
                    "Cannot decrypt Tencent Cloud login. Check OCTOP_CLOUD_KEY_FILE "
                    "and ensure all replicas use the same key."
                )
                return None
        try:
            return self._credential_or_none(json.loads(raw))
        except (TypeError, ValueError):
            return None

    @staticmethod
    def _credential_or_none(raw: Any) -> CloudCredential | None:
        if not isinstance(raw, dict):
            return None
        credential = CloudCredential.from_dict(raw)
        if not credential.secret_id or not credential.secret_key:
            return None
        return credential

    @staticmethod
    def _match_state(payload: Any, state: str) -> bool | None:
        if not isinstance(payload, dict):
            return None
        expected = str(payload.get("state") or "")
        created = float(payload.get("created_at") or 0)
        if not expected or time.time() - created > STATE_TTL_S:
            return None
        return secrets.compare_digest(expected, state.strip())


def _dump_credential(credential: CloudCredential) -> bytes:
    return json.dumps(credential.to_dict()).encode()


def open_cloud_credential_store(
    root: Path, config: Any, secrets: _SecretBytes
) -> CloudCredentialStore:
    """File store on SQLite; shared ``secrets`` rows on PostgreSQL."""
    database = getattr(config, "database", None)
    if database is not None and getattr(database, "is_postgresql", False):
        store = CloudCredentialStore(root, secrets)
        store.adopt_local()
        return store
    return CloudCredentialStore(root)


def require_credential(store: CloudCredentialStore, user_id: int) -> CloudCredential:
    """Return a valid credential for ``user_id``, single-flight refreshing if needed."""
    credential = store.load(user_id)
    if credential is None:
        raise CloudError("尚未授权腾讯云")
    if credential.is_valid():
        return credential

    with _refresh_lock_for(user_id):
        # Re-read under lock so a peer request's refresh wins instead of rotating twice.
        latest = store.load(user_id)
        if latest is None:
            raise CloudError("尚未授权腾讯云")
        if latest.is_valid():
            return latest
        if not latest.can_refresh():
            raise CloudError("腾讯云临时凭证已过期且无法自动续期，请重新授权")
        renewed = refresh_credential(latest)
        store.save(user_id, renewed)
        return renewed


def tccli_profile_for_user(uid: int | None) -> str:
    if uid is None:
        return "default"
    return f"octop-{int(uid)}"


def tccli_profile_owner(profile: str | None) -> int | None:
    if not profile or not profile.startswith("octop-"):
        return None
    raw = profile.removeprefix("octop-")
    if not raw.isdigit():
        return None
    return int(raw)


def tccli_credential_path_for_user(uid: int) -> Path:
    return Path.home() / ".tccli" / f"{tccli_profile_for_user(uid)}.credential"


def mirror_to_tccli(
    credential: CloudCredential,
    *,
    profile: str | None = None,
    uid: int | None = None,
) -> str:
    """Mirror a user's cloud login into ``~/.tccli/<profile>.credential``.

    Long-lived ``cam_aksk`` keys are only mirrored when the user explicitly
    opted in (``credential.mirror_tccli``) so permanent keys are not silently
    exposed to agent shells.
    """
    if credential.auth_mode == "cam_aksk" and not credential.mirror_tccli:
        return "skipped"

    name = profile or tccli_profile_for_user(uid)
    tccli_dir = Path.home() / ".tccli"
    if not tccli_dir.is_dir():
        return "skipped"

    payload: dict[str, Any]
    if credential.auth_mode == "oauth":
        payload = {
            "type": "oauth",
            "secretId": credential.secret_id,
            "secretKey": credential.secret_key,
            "token": credential.token,
            "expiresAt": credential.expires_at,
            "oauth": {
                "openId": credential.open_id,
                "accessToken": credential.access_token,
                "expiresAt": credential.access_expires_at,
                "refreshToken": credential.refresh_token,
                "site": credential.site,
            },
        }
    else:
        payload = {
            "type": "secretId",
            "secretId": credential.secret_id,
            "secretKey": credential.secret_key,
        }
        if credential.token:
            payload["token"] = credential.token
        if credential.expires_at > 0:
            payload["expiresAt"] = credential.expires_at

    writer = _write_private
    tencent_mod = sys.modules.get("octop.infra.cloud.tencent")
    if tencent_mod is not None:
        mod_writer = getattr(tencent_mod, "_write_private", None)
        if callable(mod_writer):
            writer = mod_writer

    path = tccli_dir / f"{name}.credential"
    tmp = path.with_name(f".{path.name}.tmp")
    try:
        writer(tmp, json.dumps(payload, indent=4).encode())
        os.replace(tmp, path)
        os.chmod(path, 0o600)
    except OSError:
        tmp.unlink(missing_ok=True)
        logger.warning("failed to mirror cloud credential into %s", path, exc_info=True)
        return "failed"
    logger.info("mirrored cloud credential into %s (mode=%s)", path, credential.auth_mode)
    return "ok"


def remove_tccli_mirror(*, profile: str | None = None, uid: int | None = None) -> bool:
    """Remove this user's mirrored tccli credential file on logout."""
    name = profile or tccli_profile_for_user(uid)
    path = Path.home() / ".tccli" / f"{name}.credential"
    try:
        path.unlink()
    except FileNotFoundError:
        return False
    except OSError:
        logger.warning("failed to remove tccli mirror %s", path, exc_info=True)
        return False
    return True


def credential_from_tccli(path: Path) -> CloudCredential:
    """Read a tccli ``*.credential`` file (OAuth or SecretId) into ``CloudCredential``."""
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise CloudError(f"tccli 凭证无法读取: {exc}") from exc
    if not isinstance(raw, dict):
        raise CloudError("tccli 凭证格式无效")

    cred_type = str(raw.get("type") or "")
    secret_id = str(raw.get("secretId") or "").strip()
    secret_key = str(raw.get("secretKey") or "").strip()
    if not secret_id or not secret_key:
        raise CloudError("tccli 凭证缺少 SecretId/SecretKey")

    if cred_type == "oauth":
        oauth = raw.get("oauth") or {}
        return CloudCredential(
            secret_id=secret_id,
            secret_key=secret_key,
            token=str(raw.get("token") or ""),
            expires_at=float(raw.get("expiresAt") or 0),
            access_token=str(oauth.get("accessToken") or ""),
            access_expires_at=float(oauth.get("expiresAt") or 0),
            refresh_token=str(oauth.get("refreshToken") or ""),
            open_id=str(oauth.get("openId") or ""),
            site=str(oauth.get("site") or _SITE),
            auth_mode="oauth",
        )

    if cred_type in {"secretId", ""}:
        token = str(raw.get("token") or "").strip()
        expires_at = float(raw.get("expiresAt") or 0)
        if token:
            return CloudCredential(
                secret_id=secret_id,
                secret_key=secret_key,
                token=token,
                expires_at=expires_at,
                auth_mode="cam_sts",
            )
        return CloudCredential(
            secret_id=secret_id,
            secret_key=secret_key,
            token="",
            expires_at=0.0,
            auth_mode="cam_aksk",
            mirror_tccli=True,
        )

    raise CloudError(f"不支持的 tccli 凭证类型: {cred_type}")
