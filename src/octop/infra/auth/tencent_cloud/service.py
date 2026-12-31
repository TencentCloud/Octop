"""Unified Tencent Cloud & CAM sign-in, account linking, and credential lifecycle."""

from __future__ import annotations

import asyncio
import logging
import secrets
import sqlite3
import time
from collections.abc import Mapping
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import httpx

try:
    from psycopg import errors as pg_errors
except ImportError:  # pragma: no cover - optional PostgreSQL driver
    pg_errors = None  # type: ignore[assignment]

from octop.infra.auth.sso.crypto import decrypt_secret, encrypt_secret
from octop.infra.auth.sso.pkce import new_pkce_pair
from octop.infra.auth.sso.public_base import build_redirect_uri, parse_strict_origin
from octop.infra.auth.sso.redirect_after import sanitize_redirect_after
from octop.infra.auth.tencent_cloud.config import (
    DEFAULT_DISPLAY_NAME,
    TENCENT_CLOUD_KIND,
    TencentCloudAuthConfig,
    config_from_row,
    merge_config,
)
from octop.infra.cloud.auth import (
    AuthMode,
    CloudCredential,
    CloudCredentialStore,
    build_authorization,
    credential_from_cam,
    credential_from_tccli,
    credential_from_ticket,
    decode_ticket,
    fetch_sts,
    mirror_to_tccli,
    open_cloud_credential_store,
    refresh_credential,
    remove_tccli_mirror,
    require_credential,
    status_payload_for,
    tccli_credential_path_for_user,
)
from octop.infra.cloud.sts_cam import (
    DEFAULT_ROLE_DURATION_S,
    CallerIdentity,
    CloudError,
    build_presigned_caller_identity_proof,
    verify_caller_identity,
)
from octop.infra.db.repos.sso import SsoProviderRow
from octop.infra.db.services import SharedServices
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.identity import Role, User
from octop.infra.users.manager import UserManager, allocate_username
from octop.infra.utils.locale import normalize_locale

logger = logging.getLogger(__name__)

TENCENT_OAUTH_CALLBACK_PATH = "/api/auth/tencent/oauth/callback"
_LOGIN_STATE_TTL_SECONDS = 600
_LOGIN_CODE_TTL_SECONDS = 60
_HTTP_TIMEOUT = httpx.Timeout(15.0, connect=5.0)


def _is_unique_violation(exc: BaseException) -> bool:
    if isinstance(exc, sqlite3.IntegrityError):
        return "unique" in str(exc).lower()
    return pg_errors is not None and isinstance(exc, pg_errors.UniqueViolation)


class TencentCloudAuthService:
    """Coordinates Tencent Cloud / CAM login, account linking, and cloud credentials."""

    def __init__(
        self,
        services: SharedServices,
        user_manager: UserManager,
        *,
        root: Path,
        config: Any,
    ) -> None:
        self._services = services
        self._user_manager = user_manager
        self._root = root
        self._config = config
        self._lock = asyncio.Lock()

    def store(self) -> CloudCredentialStore:
        return open_cloud_credential_store(
            self._root,
            self._config,
            self._services.secret_repo,
        )

    def _row(self) -> SsoProviderRow | None:
        return self._services.sso_repo.get_by_kind(TENCENT_CLOUD_KIND)

    def _ensure_provider_row(self) -> SsoProviderRow:
        row = self._row()
        if row is not None:
            return row
        cfg = config_from_row(None)
        return self._services.sso_repo.upsert_by_kind(
            TENCENT_CLOUD_KIND,
            enabled=cfg.enabled,
            display_name=cfg.display_name or DEFAULT_DISPLAY_NAME,
            issuer="",
            client_id=cfg.oauth_app_id,
            client_secret_enc=None,
            scopes=cfg.oauth_scope,
            dashboard_origin=cfg.dashboard_origin,
            extra=cfg.to_extra(),
        )

    def config(self) -> TencentCloudAuthConfig:
        return config_from_row(self._row())

    def is_enabled(self) -> bool:
        cfg = self.config()
        return bool(
            cfg.enabled and (cfg.allow_oauth or cfg.allow_cam) and self._user_manager.count() > 0
        )

    def status(self) -> dict[str, Any]:
        """Public login-page status — never exposes allow-lists or secrets."""
        cfg = self.config()
        enabled = self.is_enabled()
        return {
            "enabled": enabled,
            "display_name": cfg.display_name,
            "allow_oauth": bool(enabled and cfg.allow_oauth),
            "allow_cam": bool(enabled and cfg.allow_cam),
            "oauth_flow": cfg.oauth_flow,
        }

    def overview(self) -> dict[str, Any]:
        """Admin overview including readiness for one-click toggle."""
        row = self._row()
        cfg = config_from_row(row)
        has_secret = row is not None and row.client_secret_enc is not None
        try:
            cfg.validate(require_complete=True, has_client_secret=has_secret)
            configured = True
        except ValueError:
            configured = False
        return {
            "kind": TENCENT_CLOUD_KIND,
            "display_name": cfg.display_name,
            "configured": configured,
            "enabled": self.is_enabled(),
            "oauth_flow": cfg.oauth_flow,
            "allow_oauth": cfg.allow_oauth,
            "allow_cam": cfg.allow_cam,
        }

    def get_config_for_admin(self, *, public_base: str = "") -> dict[str, Any]:
        row = self._row()
        redirect_uri = (
            build_redirect_uri(public_base, TENCENT_OAUTH_CALLBACK_PATH) if public_base else ""
        )
        return config_from_row(row).to_admin_json(
            has_client_secret=row is not None and row.client_secret_enc is not None,
            redirect_uri=redirect_uri,
        )

    def put_config(
        self,
        body: Mapping[str, object],
        *,
        actor: str,
        public_base: str = "",
    ) -> dict[str, Any]:
        current = self._row()
        cfg = merge_config(current, body)
        dashboard_origin = parse_strict_origin(cfg.dashboard_origin)
        raw_secret = body.get("oauth_client_secret")
        encrypted_secret: bytes | None = None
        if isinstance(raw_secret, str) and raw_secret.strip():
            encrypted_secret = encrypt_secret(self._services.secret_repo, raw_secret.strip())
        has_secret = encrypted_secret is not None or (
            current is not None and current.client_secret_enc is not None
        )
        cfg.validate(require_complete=cfg.enabled, has_client_secret=has_secret)
        saved = self._services.sso_repo.upsert_by_kind(
            TENCENT_CLOUD_KIND,
            enabled=cfg.enabled,
            display_name=cfg.display_name or DEFAULT_DISPLAY_NAME,
            issuer="",
            client_id=cfg.oauth_app_id,
            client_secret_enc=encrypted_secret,
            scopes=cfg.oauth_scope,
            dashboard_origin=dashboard_origin,
            extra=cfg.to_extra(),
        )
        self._services.audit_repo.write(
            actor=actor, action="sso.tencent_cloud_config", target=saved.kind
        )
        redirect_uri = (
            build_redirect_uri(public_base, TENCENT_OAUTH_CALLBACK_PATH) if public_base else ""
        )
        return config_from_row(saved).to_admin_json(
            has_client_secret=saved.client_secret_enc is not None,
            redirect_uri=redirect_uri,
        )

    # ----- unauthenticated /login flows -----

    def start_oauth_login(
        self,
        *,
        public_base: str = "",
        redirect_after: str | None = None,
    ) -> dict[str, Any]:
        cfg = self.config()
        if not self.is_enabled() or not cfg.allow_oauth:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_BAD_REQUEST,
                "Tencent Cloud OAuth sign-in is disabled",
                details={"detail": "Tencent Cloud OAuth sign-in is disabled"},
            )
        if cfg.oauth_flow == "callback":
            return self._start_callback_oauth(
                cfg,
                public_base=public_base,
                redirect_after=redirect_after,
                bind_user_id=None,
            )
        state = self.store().new_login_state()
        return {
            "flow": "tccli",
            "auth_url": build_authorization(state),
            "state": state,
            "expires_in": 600,
        }

    def _start_callback_oauth(
        self,
        cfg: TencentCloudAuthConfig,
        *,
        public_base: str,
        redirect_after: str | None,
        bind_user_id: int | None,
    ) -> dict[str, Any]:
        provider = self._ensure_provider_row()
        self._services.sso_repo.delete_expired()
        state = secrets.token_urlsafe(32)
        nonce = secrets.token_urlsafe(32)
        verifier, challenge = new_pkce_pair()
        redirect_uri = build_redirect_uri(public_base, TENCENT_OAUTH_CALLBACK_PATH)
        query = urlencode(
            {
                "response_type": "code",
                "scope": cfg.oauth_scope,
                "app_id": cfg.oauth_app_id,
                "client_id": cfg.oauth_app_id,
                "redirect_url": redirect_uri,
                "redirect_uri": redirect_uri,
                "state": state,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            }
        )
        self._services.sso_repo.create_login_state(
            state=state,
            provider_id=provider.id,
            nonce=nonce,
            code_verifier=verifier,
            redirect_after=sanitize_redirect_after(redirect_after),
            expires_at=int(time.time()) + _LOGIN_STATE_TTL_SECONDS,
            user_id=bind_user_id,
        )
        return {
            "flow": "callback",
            "auth_url": f"{cfg.oauth_authorize_url}?{query}",
            "state": state,
            "expires_in": _LOGIN_STATE_TTL_SECONDS,
        }

    def _exchange_callback_code(
        self,
        *,
        code: str,
        code_verifier: str,
        redirect_uri: str,
        row: SsoProviderRow,
        cfg: TencentCloudAuthConfig,
    ) -> CloudCredential:
        if row.client_secret_enc is None:
            raise CloudError("未配置腾讯云 OAuth Client Secret")
        client_secret = decrypt_secret(self._services.secret_repo, row.client_secret_enc)
        try:
            with httpx.Client(timeout=_HTTP_TIMEOUT) as client:
                resp = client.post(
                    cfg.oauth_token_url,
                    data={
                        "grant_type": "authorization_code",
                        "code": code,
                        "app_id": cfg.oauth_app_id,
                        "client_id": cfg.oauth_app_id,
                        "client_secret": client_secret,
                        "redirect_uri": redirect_uri,
                        "redirect_url": redirect_uri,
                        "code_verifier": code_verifier,
                    },
                    headers={"Accept": "application/json"},
                )
                resp.raise_for_status()
                token_data = resp.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise CloudError(f"腾讯云 OAuth 换取令牌失败: {exc}") from exc

        if not isinstance(token_data, dict):
            raise CloudError("腾讯云 OAuth 令牌响应格式异常")
        if "Error" in token_data:
            raise CloudError(str(token_data["Error"]))

        # Brokers may return STS directly alongside access_token, or only an
        # access_token that exchanges for STS via the configured STS endpoint.
        access_token = str(
            token_data.get("access_token") or token_data.get("accessToken") or ""
        ).strip()
        refresh_token = str(
            token_data.get("refresh_token") or token_data.get("refreshToken") or ""
        ).strip()
        open_id = str(token_data.get("open_id") or token_data.get("openId") or "").strip()
        site = str(token_data.get("site") or "cn").strip()
        access_expires_at = float(
            token_data.get("access_expires_at")
            or token_data.get("expiresAt")
            or (time.time() + float(token_data.get("expires_in") or 7200))
        )

        secret_id = str(token_data.get("SecretId") or token_data.get("secret_id") or "").strip()
        secret_key = str(token_data.get("SecretKey") or token_data.get("secret_key") or "").strip()
        sts_token = str(token_data.get("Token") or token_data.get("token") or "").strip()
        sts_expires_at = float(
            token_data.get("ExpiresAt") or token_data.get("expires_at") or access_expires_at
        )

        if not (secret_id and secret_key):
            if not access_token:
                raise CloudError("腾讯云 OAuth 令牌响应缺少 access_token 或临时凭证")
            sts = fetch_sts(access_token, site)
            secret_id = sts["secret_id"]
            secret_key = sts["secret_key"]
            sts_token = sts["token"]
            sts_expires_at = sts["expires_at"]

        identity = verify_caller_identity(secret_id, secret_key, sts_token)
        return CloudCredential(
            secret_id=secret_id,
            secret_key=secret_key,
            token=sts_token,
            expires_at=sts_expires_at,
            access_token=access_token,
            access_expires_at=access_expires_at,
            refresh_token=refresh_token,
            open_id=open_id,
            site=site,
            auth_mode="oauth",
            identity=identity,
            last_verified_at=time.time(),
        )

    async def handle_oauth_callback(
        self,
        *,
        code: str | None,
        state: str | None,
        error: str | None,
        public_base: str,
    ) -> str:
        """Complete standard redirect OAuth callback and return redirect URL."""
        self._services.sso_repo.delete_expired()
        row = self._row()
        cfg = config_from_row(row)
        frontend = (cfg.dashboard_origin or public_base).rstrip("/")
        if error is not None:
            err_code = "denied" if error == "access_denied" else "generic"
            return f"{frontend}/login?{urlencode({'oidc_error': err_code})}"
        if not state or not code:
            return f"{frontend}/login?{urlencode({'oidc_error': 'state'})}"

        login_state = self._services.sso_repo.take_login_state(state)
        if login_state is None or row is None or login_state.provider_id != row.id:
            return f"{frontend}/login?{urlencode({'oidc_error': 'state'})}"

        is_bind = login_state.user_id is not None
        if not is_bind and (not self.is_enabled() or not cfg.allow_oauth):
            return f"{frontend}/login?{urlencode({'oidc_error': 'disabled'})}"

        redirect_uri = build_redirect_uri(public_base, TENCENT_OAUTH_CALLBACK_PATH)
        try:
            credential = await asyncio.to_thread(
                self._exchange_callback_code,
                code=code,
                code_verifier=login_state.code_verifier,
                redirect_uri=redirect_uri,
                row=row,
                cfg=cfg,
            )
            if is_bind:
                assert login_state.user_id is not None
                await self._save_user_binding(
                    login_state.user_id,
                    credential,
                    link_login=True,
                    audit_action="cloud.bind_oauth",
                )
                user_id = login_state.user_id
            else:
                user, _, _ = await self._finish_cloud_login(
                    credential,
                    cfg=cfg,
                    audit_action="auth.tencent_oauth_login",
                )
                user_id = user.id
        except OctopError as exc:
            if exc.code is ErrorCode.USER_DISABLED:
                return f"{frontend}/login?{urlencode({'oidc_error': 'disabled'})}"
            if exc.code is ErrorCode.SSO_IDENTITY_TAKEN:
                return f"{frontend}/login?{urlencode({'oidc_error': 'identity_taken'})}"
            return f"{frontend}/login?{urlencode({'oidc_error': 'generic'})}"
        except CloudError:
            logger.exception("Tencent Cloud OAuth callback exchange failed")
            return f"{frontend}/login?{urlencode({'oidc_error': 'exchange'})}"

        login_code = secrets.token_urlsafe(32)
        self._services.sso_repo.attach_login_code(
            state,
            login_code=login_code,
            user_id=user_id,
            expires_at=int(time.time()) + _LOGIN_CODE_TTL_SECONDS,
        )
        params = {"code": login_code, "redirect": login_state.redirect_after}
        if is_bind:
            params["bind"] = "1"
        return f"{frontend}/login/oidc/complete#{urlencode(params)}"

    async def complete_oauth_login(
        self,
        *,
        code: str,
        state: str | None = None,
    ) -> tuple[User, CloudCredential, str]:
        cfg = self.config()
        if not self.is_enabled() or not cfg.allow_oauth:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_BAD_REQUEST,
                "Tencent Cloud OAuth sign-in is disabled",
                details={"detail": "Tencent Cloud OAuth sign-in is disabled"},
            )
        try:
            ticket = decode_ticket(code)
        except CloudError as exc:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_BAD_REQUEST,
                str(exc),
                details={"detail": str(exc)},
            ) from exc

        candidate_state = (state or str(ticket.get("state") or "")).strip()
        if not candidate_state or not self.store().consume_login_state(candidate_state):
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_BAD_REQUEST,
                "授权链接已失效或已使用，请重新发起登录",
                details={"detail": "授权链接已失效或已使用，请重新发起登录"},
            )

        try:
            credential = await asyncio.to_thread(
                credential_from_ticket, ticket, verify_identity=True
            )
        except CloudError as exc:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_AUTH_FAILED,
                str(exc),
                details={"detail": str(exc)},
            ) from exc

        return await self._finish_cloud_login(
            credential,
            cfg=cfg,
            audit_action="auth.tencent_oauth_login",
        )

    async def login_with_cam(
        self,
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
    ) -> tuple[User, CloudCredential, str]:
        cfg = self.config()
        if not self.is_enabled() or not cfg.allow_cam:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_BAD_REQUEST,
                "CAM credential sign-in is disabled",
                details={"detail": "CAM credential sign-in is disabled"},
            )
        try:
            credential = await asyncio.to_thread(
                credential_from_cam,
                mode=mode,
                secret_id=secret_id,
                secret_key=secret_key,
                token=token,
                expires_at=expires_at,
                role_arn=role_arn,
                external_id=external_id,
                role_session_name=role_session_name,
                duration_seconds=duration_seconds,
                mirror_tccli=mirror_tccli,
            )
        except CloudError as exc:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_AUTH_FAILED,
                str(exc),
                details={"detail": str(exc)},
            ) from exc

        return await self._finish_cloud_login(
            credential,
            cfg=cfg,
            audit_action="auth.tencent_cam_login",
        )

    async def _finish_cloud_login(
        self,
        credential: CloudCredential,
        *,
        cfg: TencentCloudAuthConfig,
        audit_action: str,
    ) -> tuple[User, CloudCredential, str]:
        identity = credential.identity
        if identity is None:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_AUTH_FAILED,
                "未能解析腾讯云调用者身份",
                details={"detail": "未能解析腾讯云调用者身份"},
            )
        if not cfg.allows_account(identity.account_id):
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_ACCOUNT_NOT_ALLOWED,
                "this Tencent Cloud account is not allowed to sign in",
            )

        provider = self._ensure_provider_row()
        subject = identity.sso_subject()

        async with self._lock:
            existing = self._services.user_repo.get_by_sso(provider.id, subject)
            if existing is not None:
                if existing.disabled:
                    raise OctopError(ErrorCode.USER_DISABLED, "user is disabled")
                user = self._cached_or_row_user(existing)
            else:
                if not cfg.auto_provision:
                    raise OctopError(
                        ErrorCode.TENCENT_CLOUD_USER_NOT_PROVISIONED,
                        "this Tencent Cloud account is not linked to an Octop user yet",
                    )
                user = await self._provision_user(provider, cfg, identity, subject)

        # Immediately seed the user's cloud credential store so Workbench,
        # tccli ops experts, and future free-resource claiming work right away.
        self.store().save(user.id, credential)
        mirror_state = await asyncio.to_thread(mirror_to_tccli, credential, uid=user.id)
        self._services.user_repo.touch_last_login(user.id)
        self._services.audit_repo.write(
            actor=user.username,
            action=audit_action,
            target=identity.account_id,
            payload=f"{credential.auth_mode}:{identity.identity_type}",
        )
        return user, credential, mirror_state

    async def _provision_user(
        self,
        provider: SsoProviderRow,
        cfg: TencentCloudAuthConfig,
        identity: CallerIdentity,
        subject: str,
    ) -> User:
        from octop.infra.db.repos.user_roles import seeded_user_role_assignment

        assignment = seeded_user_role_assignment(self._services.db)
        role_id = assignment[0] if assignment else Role.USER
        role_name = assignment[1] if assignment else None
        permissions = list(assignment[2]) if assignment else []
        policies = list(assignment[3]) if assignment else []
        if cfg.grant_cloud_permission and "cloud" not in permissions:
            permissions.append("cloud")

        claims = {
            "preferred_username": identity.suggested_username(),
            "name": identity.suggested_display_name(),
        }
        for attempt in range(3):
            username = allocate_username(self._services.user_repo, claims, subject)
            try:
                uid = self._services.user_repo.create(
                    username=username,
                    password_hash=None,
                    role=role_id,
                    display_name=identity.suggested_display_name(),
                    sso_provider_id=provider.id,
                    sso_subject=subject,
                    permissions=permissions,
                    role_name=role_name,
                )
                if policies:
                    self._services.user_policy_repo.merge(uid, dict(policies))
                self._services.user_repo.upsert_sso_identity(
                    uid, provider_id=provider.id, subject=subject
                )
            except Exception as exc:
                if not _is_unique_violation(exc):
                    raise
                existing = self._services.user_repo.get_by_sso(provider.id, subject)
                if existing is not None:
                    if existing.disabled:
                        raise OctopError(ErrorCode.USER_DISABLED, "user is disabled") from exc
                    return self._cached_or_row_user(existing)
                if attempt == 2:
                    raise
                await asyncio.sleep(0.01 * (attempt + 1))
            else:
                user = User(
                    id=uid,
                    username=username,
                    role=str(role_id),
                    display_name=identity.suggested_display_name(),
                    permissions=list(permissions),
                )
                self._user_manager.register_cached_user(user)
                self._services.audit_repo.write(
                    actor=username,
                    action="user.tencent_cloud_create",
                    target=identity.account_id,
                )
                return user
        raise RuntimeError("failed to provision Tencent Cloud user")

    def _cached_or_row_user(self, row: Any) -> User:
        cached = self._user_manager.get(row.username)
        if cached is not None:
            return cached
        user = User(
            id=row.id,
            username=row.username,
            role=str(row.role),
            display_name=row.display_name,
            locale=normalize_locale(row.locale),
            permissions=list(row.permissions),
        )
        self._user_manager.register_cached_user(user)
        return user

    # ----- authenticated user binding & credential lifecycle -----

    def _link_meta(self, user_id: int) -> dict[str, Any]:
        identities = self._user_manager.list_sso_identities(user_id)
        linked = next((item for item in identities if item.kind == TENCENT_CLOUD_KIND), None)
        row = self._services.user_repo.get(user_id)
        has_password = bool(row is not None and row.password_hash is not None)
        other_sso = any(item.kind != TENCENT_CLOUD_KIND for item in identities)
        return {
            "sso_linked": linked is not None,
            "sso_subject": linked.subject if linked is not None else None,
            "can_unbind_sso": bool(linked is not None and (has_password or other_sso)),
            "oauth_flow": self.config().oauth_flow,
        }

    def _enrich_status(
        self,
        user_id: int,
        credential: CloudCredential | None,
        *,
        mirror_state: str | None = None,
    ) -> dict[str, Any]:
        payload = status_payload_for(credential)
        payload.update(self._link_meta(user_id))
        if mirror_state is not None:
            payload["tccli_mirror"] = mirror_state
        return payload

    async def get_user_status(
        self,
        user_id: int,
        *,
        auto_refresh: bool = True,
    ) -> dict[str, Any]:
        store = self.store()
        credential = store.load(user_id)
        mirror_state: str | None = None
        if (
            auto_refresh
            and credential is not None
            and not credential.is_valid()
            and credential.can_refresh()
        ):
            try:
                credential = await asyncio.to_thread(refresh_credential, credential)
            except CloudError:
                pass
            else:
                store.save(user_id, credential)
                mirror_state = await asyncio.to_thread(mirror_to_tccli, credential, uid=user_id)
        elif credential is not None and store.shared:
            mirror_state = await asyncio.to_thread(mirror_to_tccli, credential, uid=user_id)
        return self._enrich_status(user_id, credential, mirror_state=mirror_state)

    def start_oauth_bind(
        self,
        user_id: int,
        *,
        public_base: str = "",
        redirect_after: str | None = None,
    ) -> dict[str, Any]:
        cfg = self.config()
        if (
            cfg.oauth_flow == "callback"
            and public_base
            and cfg.oauth_app_id
            and cfg.oauth_token_url
        ):
            row = self._row()
            if row is not None and row.client_secret_enc is not None:
                return self._start_callback_oauth(
                    cfg,
                    public_base=public_base,
                    redirect_after=redirect_after,
                    bind_user_id=user_id,
                )
        state = self.store().new_state(user_id)
        return {
            "flow": "tccli",
            "auth_url": build_authorization(state),
            "state": state,
            "expires_in": 600,
        }

    async def complete_oauth_bind(
        self,
        user_id: int,
        *,
        code: str,
        state: str | None = None,
        verify_identity: bool = True,
        link_login: bool = True,
    ) -> dict[str, Any]:
        try:
            ticket = decode_ticket(code)
        except CloudError as exc:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_BAD_REQUEST,
                str(exc),
                details={"detail": str(exc)},
            ) from exc

        store = self.store()
        verified = store.consume_state(user_id, state or str(ticket.get("state") or ""))
        if verified is False:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_BAD_REQUEST,
                "授权链接已失效，请重新发起授权",
                details={"detail": "授权链接已失效，请重新发起授权"},
            )

        try:
            credential = await asyncio.to_thread(
                credential_from_ticket, ticket, verify_identity=verify_identity
            )
        except CloudError as exc:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_AUTH_FAILED,
                str(exc),
                details={"detail": str(exc)},
            ) from exc

        return await self._save_user_binding(
            user_id,
            credential,
            link_login=link_login,
            audit_action="cloud.bind_oauth",
        )

    async def bind_cam(
        self,
        user_id: int,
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
        link_login: bool = True,
    ) -> dict[str, Any]:
        try:
            credential = await asyncio.to_thread(
                credential_from_cam,
                mode=mode,
                secret_id=secret_id,
                secret_key=secret_key,
                token=token,
                expires_at=expires_at,
                role_arn=role_arn,
                external_id=external_id,
                role_session_name=role_session_name,
                duration_seconds=duration_seconds,
                mirror_tccli=mirror_tccli,
            )
        except CloudError as exc:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_AUTH_FAILED,
                str(exc),
                details={"detail": str(exc)},
            ) from exc

        return await self._save_user_binding(
            user_id,
            credential,
            link_login=link_login,
            audit_action="cloud.bind_cam",
        )

    async def _save_user_binding(
        self,
        user_id: int,
        credential: CloudCredential,
        *,
        link_login: bool,
        audit_action: str,
    ) -> dict[str, Any]:
        identity = credential.identity
        if link_login and identity is not None:
            provider = self._ensure_provider_row()
            subject = identity.sso_subject()
            async with self._lock:
                owner = self._services.user_repo.get_by_sso(provider.id, subject)
                if owner is not None and owner.id != user_id:
                    raise OctopError(
                        ErrorCode.SSO_IDENTITY_TAKEN,
                        "this Tencent Cloud identity is already linked to another user",
                    )
                self._services.user_repo.upsert_sso_identity(
                    user_id, provider_id=provider.id, subject=subject
                )

        self.store().save(user_id, credential)
        mirror_state = await asyncio.to_thread(mirror_to_tccli, credential, uid=user_id)
        actor_row = self._services.user_repo.get(user_id)
        actor = actor_row.username if actor_row is not None else str(user_id)
        target = identity.account_id if identity is not None else f"user:{user_id}"
        self._services.audit_repo.write(
            actor=actor,
            action=audit_action,
            target=target,
            payload=credential.auth_mode,
        )
        return self._enrich_status(user_id, credential, mirror_state=mirror_state)

    async def refresh_user_credential(self, user_id: int) -> dict[str, Any]:
        store = self.store()
        credential = store.load(user_id)
        if credential is None:
            return self._enrich_status(user_id, None)
        try:
            renewed = await asyncio.to_thread(refresh_credential, credential, verify_identity=True)
        except CloudError as exc:
            payload = self._enrich_status(user_id, credential)
            payload["authorized"] = False
            payload["state"] = "expired"
            payload["error"] = str(exc)
            return payload
        store.save(user_id, renewed)
        mirror_state = await asyncio.to_thread(mirror_to_tccli, renewed, uid=user_id)
        return self._enrich_status(user_id, renewed, mirror_state=mirror_state)

    async def unbind_user_cloud(
        self,
        user_id: int,
        *,
        unlink_login: bool = False,
    ) -> dict[str, Any]:
        if unlink_login and self._row() is not None:
            await self._user_manager.unbind_sso_identity(user_id=user_id, kind=TENCENT_CLOUD_KIND)
        cleared = self.store().clear(user_id)
        removed_tccli = await asyncio.to_thread(remove_tccli_mirror, uid=user_id)
        actor_row = self._services.user_repo.get(user_id)
        actor = actor_row.username if actor_row is not None else str(user_id)
        self._services.audit_repo.write(
            actor=actor,
            action="cloud.logout",
            target=f"user:{user_id}",
            payload="unlink_login" if unlink_login else "clear_cred",
        )
        return {
            "cleared": cleared,
            "tccli_removed": removed_tccli,
            **self._link_meta(user_id),
        }

    async def import_from_tccli(
        self,
        user_id: int,
        *,
        verify_identity: bool = False,
    ) -> dict[str, Any]:
        path = tccli_credential_path_for_user(user_id)
        if not path.is_file():
            raise OctopError(
                ErrorCode.NOT_FOUND,
                "本机没有 tccli 凭证，请使用腾讯云登录或 CAM 凭证授权",
            )
        try:
            credential = credential_from_tccli(path)
        except CloudError as exc:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_BAD_REQUEST,
                str(exc),
                details={"detail": str(exc)},
            ) from exc

        try:
            if not credential.is_valid() and credential.can_refresh():
                credential = await asyncio.to_thread(
                    refresh_credential, credential, verify_identity=verify_identity
                )
            elif verify_identity and credential.identity is None:
                credential = await asyncio.to_thread(
                    refresh_credential, credential, verify_identity=True
                )
        except CloudError as exc:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_AUTH_FAILED,
                f"本机凭证已失效: {exc}",
                details={"detail": f"本机凭证已失效: {exc}"},
            ) from exc

        return await self._save_user_binding(
            user_id,
            credential,
            link_login=credential.identity is not None,
            audit_action="cloud.import_tccli",
        )

    async def presigned_identity_proof(self, user_id: int) -> dict[str, Any]:
        """Generate a keyless signed ``GetCallerIdentity`` proof for free-resource APIs."""
        try:
            credential = await asyncio.to_thread(require_credential, self.store(), user_id)
        except CloudError as exc:
            raise OctopError(
                ErrorCode.TENCENT_CLOUD_AUTH_FAILED,
                str(exc),
                details={"detail": str(exc)},
            ) from exc
        proof = build_presigned_caller_identity_proof(
            credential.secret_id,
            credential.secret_key,
            credential.token,
        )
        return {
            "auth_mode": credential.auth_mode,
            "identity": credential.identity.to_dict() if credential.identity else None,
            "proof": proof,
        }

    def list_linked_members(self) -> dict[str, Any]:
        """List all Octop users linked to Tencent Cloud / CAM, grouped by root UIN.

        Gives administrators (and root account owners) clear visibility into
        which CAM sub-accounts or roles under each root UIN have signed in or
        claimed an Octop account.
        """
        row = self._row()
        if row is None:
            return {"total": 0, "accounts": [], "members": []}

        store = self.store()
        members: list[dict[str, Any]] = []
        grouped: dict[str, dict[str, Any]] = {}

        for user_row in self._services.user_repo.list(include_disabled=True):
            identities = self._services.user_repo.list_sso_identities(user_row.id)
            linked = next((item for item in identities if item.provider_id == row.id), None)
            cred = store.load(user_row.id)
            if linked is None and cred is None:
                continue

            subject = linked.subject if linked is not None else ""
            account_id, sub_id, identity_type = _parse_subject_identity(subject)
            if cred is not None and cred.identity is not None:
                account_id = cred.identity.account_id or account_id
                sub_id = cred.identity.user_id or sub_id
                identity_type = cred.identity.identity_type or identity_type

            member = {
                "user_id": int(user_row.id),
                "username": user_row.username,
                "display_name": user_row.display_name,
                "role": str(user_row.role),
                "disabled": bool(user_row.disabled),
                "last_login_at": user_row.last_login_at,
                "linked_at": linked.created_at if linked is not None else None,
                "subject": subject,
                "account_id": account_id,
                "tencent_user_id": sub_id,
                "identity_type": identity_type,
                "auth_mode": cred.auth_mode if cred is not None else None,
                "credential_valid": bool(cred is not None and cred.is_valid()),
                "secret_id_masked": cred.display_secret_id() if cred is not None else "",
            }
            members.append(member)

            group_key = account_id or "unknown"
            bucket = grouped.get(group_key)
            if bucket is None:
                bucket = {
                    "account_id": account_id,
                    "total_members": 0,
                    "root_count": 0,
                    "sub_user_count": 0,
                    "role_count": 0,
                }
                grouped[group_key] = bucket
            bucket["total_members"] += 1
            if identity_type == "Root":
                bucket["root_count"] += 1
            elif identity_type == "CAMRole":
                bucket["role_count"] += 1
            else:
                bucket["sub_user_count"] += 1

        accounts = sorted(
            grouped.values(), key=lambda item: (-item["total_members"], item["account_id"])
        )
        return {
            "total": len(members),
            "accounts": accounts,
            "members": members,
        }


def _parse_subject_identity(subject: str) -> tuple[str, str, str]:
    """Parse ``uin:<root>[:sub:<sub_uin>|:role:<role_name>]`` into (account_id, sub_id, type)."""
    text = (subject or "").strip()
    if not text.startswith("uin:"):
        return "", "", ""
    rest = text.removeprefix("uin:")
    if ":sub:" in rest:
        root, sub = rest.split(":sub:", 1)
        return root, sub, "CAMSubUser"
    if ":role:" in rest:
        root, role_name = rest.split(":role:", 1)
        return root, role_name, "CAMRole"
    return rest, rest, "Root"
