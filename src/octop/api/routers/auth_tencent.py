"""Tencent Cloud & CAM unified sign-in, account linking, and admin config routes."""

from __future__ import annotations

import secrets
from typing import Any, Literal, cast

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, Field

from octop.api.common.client_ip import resolve_client_ip
from octop.api.common.public_base import resolve_public_base
from octop.api.common.sso_cookie import (
    cookie_state,
    delete_sso_state_cookie,
    set_sso_state_cookie,
)
from octop.api.deps import current_user, get_server, require_permission
from octop.api.routers.auth import _user_json
from octop.infra.auth.login_settings import ensure_not_locking_out
from octop.infra.auth.mfa import MfaService
from octop.infra.auth.tencent_cloud.service import TencentCloudAuthService
from octop.infra.cloud.auth import status_payload_for
from octop.infra.cloud.sts_cam import DEFAULT_ROLE_DURATION_S
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.identity import User

router = APIRouter()

CamMode = Literal["cam_aksk", "cam_sts", "cam_role"]
OAuthFlowMode = Literal["tccli", "callback"]


def _service(server: Any) -> TencentCloudAuthService:
    return cast(TencentCloudAuthService, server.tencent_cloud_auth_service)


def _public_base(request: Request) -> str:
    return resolve_public_base(request)


def _bad_request(exc: ValueError) -> OctopError:
    detail = str(exc)
    return OctopError.localized(
        ErrorCode.TENCENT_CLOUD_BAD_REQUEST,
        detail=detail,
        details={"detail": detail},
    )


def _login_response(
    server: Any,
    user: User,
    cloud_status: dict[str, Any],
) -> dict[str, Any]:
    token, ttl = MfaService(server.services).mint_access_token(user)
    return {
        "access_token": token,
        "token_type": "Bearer",
        "expires_in": ttl,
        "user": _user_json(user, locale=user.locale),
        "cloud_status": cloud_status,
    }


class TencentOAuthStartBody(BaseModel):
    redirect_after: str | None = None


class TencentOAuthCompleteBody(BaseModel):
    code: str = Field(min_length=1)
    state: str | None = None


class TencentCamCredentialsBody(BaseModel):
    mode: CamMode = "cam_aksk"
    secret_id: str = Field(min_length=1, max_length=256)
    secret_key: str = Field(min_length=1, max_length=256)
    token: str = Field(default="", max_length=8192)
    expires_at: float = 0.0
    role_arn: str = Field(default="", max_length=256)
    external_id: str = Field(default="", max_length=256)
    role_session_name: str = Field(default="", max_length=64)
    duration_seconds: int = Field(default=DEFAULT_ROLE_DURATION_S, ge=900, le=43200)
    mirror_tccli: bool = False


class TencentConfigPutBody(BaseModel):
    enabled: bool | None = None
    display_name: str | None = None
    allow_oauth: bool | None = None
    allow_cam: bool | None = None
    oauth_flow: OAuthFlowMode | None = None
    oauth_app_id: str | None = None
    oauth_client_secret: str | None = Field(default=None, max_length=1024)
    oauth_authorize_url: str | None = None
    oauth_token_url: str | None = None
    oauth_sts_url: str | None = None
    oauth_scope: str | None = None
    dashboard_origin: str | None = None
    auto_provision: bool | None = None
    allowed_account_ids: str | None = None
    grant_cloud_permission: bool | None = None


# ----- public /login endpoints -----


@router.get("/tencent/status", summary="Tencent Cloud / CAM login availability")
async def tencent_auth_status(server: Any = Depends(get_server)) -> dict[str, Any]:
    """Return whether Tencent Cloud / CAM sign-in is enabled for the login page."""
    return _service(server).status()


@router.post("/tencent/oauth/start", summary="Begin Tencent Cloud OAuth sign-in")
async def tencent_oauth_start(
    request: Request,
    body: TencentOAuthStartBody | None = None,
    server: Any = Depends(get_server),
) -> JSONResponse:
    started = _service(server).start_oauth_login(
        public_base=_public_base(request),
        redirect_after=body.redirect_after if body is not None else None,
    )
    response = JSONResponse(started)
    if started.get("flow") == "callback" and isinstance(started.get("state"), str):
        set_sso_state_cookie(response, request, started["state"])
    return response


@router.get("/tencent/oauth/callback", summary="Standard Tencent Cloud OAuth redirect callback")
async def tencent_oauth_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    server: Any = Depends(get_server),
) -> RedirectResponse:
    public_base = _public_base(request)
    stored = cookie_state(request)
    if not state or not stored or not secrets.compare_digest(stored, state):
        frontend = (_service(server).config().dashboard_origin or public_base).rstrip("/")
        response = RedirectResponse(f"{frontend}/login?oidc_error=state", status_code=302)
    else:
        url = await _service(server).handle_oauth_callback(
            code=code,
            state=state,
            error=error,
            public_base=public_base,
        )
        response = RedirectResponse(url, status_code=302)
    delete_sso_state_cookie(response, request)
    return response


@router.post("/tencent/oauth/complete", summary="Complete Tencent Cloud OAuth ticket sign-in")
async def tencent_oauth_complete(
    body: TencentOAuthCompleteBody,
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    if server.user_manager.count() == 0:
        raise OctopError(ErrorCode.SETUP_REQUIRED, "initial admin not created")
    user, credential, mirror_state = await _service(server).complete_oauth_login(
        code=body.code,
        state=body.state,
    )
    cloud_status = status_payload_for(credential)
    cloud_status["tccli_mirror"] = mirror_state
    return _login_response(server, user, cloud_status)


@router.post("/tencent/cam/login", summary="Sign in with Tencent Cloud CAM credentials")
async def tencent_cam_login(
    body: TencentCamCredentialsBody,
    request: Request,
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    if server.user_manager.count() == 0:
        raise OctopError(ErrorCode.SETUP_REQUIRED, "initial admin not created")
    client_ip = resolve_client_ip(request)
    throttle = server.ldap_bind_throttle
    throttle_key = f"cam:{body.secret_id.strip()[:16]}"
    retry_after = throttle.retry_after(throttle_key, client_ip)
    if retry_after > 0:
        minutes = max(1, (retry_after + 59) // 60)
        raise OctopError(
            ErrorCode.LOGIN_LOCKED,
            "too many CAM login attempts",
            details={"retry_after_seconds": retry_after, "minutes": minutes},
        )
    try:
        user, credential, mirror_state = await _service(server).login_with_cam(
            mode=body.mode,
            secret_id=body.secret_id,
            secret_key=body.secret_key,
            token=body.token,
            expires_at=body.expires_at,
            role_arn=body.role_arn,
            external_id=body.external_id,
            role_session_name=body.role_session_name,
            duration_seconds=body.duration_seconds,
            mirror_tccli=body.mirror_tccli,
        )
    except OctopError as exc:
        if exc.code is ErrorCode.TENCENT_CLOUD_AUTH_FAILED:
            locked = throttle.record_failure(throttle_key, client_ip)
            if locked > 0:
                minutes = max(1, (locked + 59) // 60)
                raise OctopError(
                    ErrorCode.LOGIN_LOCKED,
                    "too many CAM login attempts",
                    details={"retry_after_seconds": locked, "minutes": minutes},
                ) from exc
        raise
    throttle.clear(throttle_key, client_ip)
    cloud_status = status_payload_for(credential)
    cloud_status["tccli_mirror"] = mirror_state
    return _login_response(server, user, cloud_status)


# ----- authenticated user binding & cloud credential endpoints -----


@router.get("/tencent/account", summary="Get current user's Tencent Cloud / CAM status")
async def tencent_account_status(
    auto_refresh: bool = Query(default=True),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await _service(server).get_user_status(user.id, auto_refresh=auto_refresh)


@router.post("/tencent/bind/oauth/start", summary="Begin binding Tencent Cloud OAuth account")
async def tencent_bind_oauth_start(
    request: Request,
    body: TencentOAuthStartBody | None = None,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> JSONResponse:
    started = _service(server).start_oauth_bind(
        user.id,
        public_base=_public_base(request),
        redirect_after=body.redirect_after if body is not None else None,
    )
    response = JSONResponse(started)
    if started.get("flow") == "callback" and isinstance(started.get("state"), str):
        set_sso_state_cookie(response, request, started["state"])
    return response


@router.post("/tencent/bind/oauth/complete", summary="Complete binding Tencent Cloud OAuth account")
async def tencent_bind_oauth_complete(
    body: TencentOAuthCompleteBody,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await _service(server).complete_oauth_bind(
        user.id,
        code=body.code,
        state=body.state,
        verify_identity=True,
        link_login=True,
    )


@router.post("/tencent/bind/cam", summary="Bind Tencent Cloud CAM credentials")
async def tencent_bind_cam(
    body: TencentCamCredentialsBody,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await _service(server).bind_cam(
        user.id,
        mode=body.mode,
        secret_id=body.secret_id,
        secret_key=body.secret_key,
        token=body.token,
        expires_at=body.expires_at,
        role_arn=body.role_arn,
        external_id=body.external_id,
        role_session_name=body.role_session_name,
        duration_seconds=body.duration_seconds,
        mirror_tccli=body.mirror_tccli,
        link_login=True,
    )


@router.post("/tencent/account/refresh", summary="Refresh or re-verify Tencent Cloud credentials")
async def tencent_account_refresh(
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await _service(server).refresh_user_credential(user.id)


@router.delete("/tencent/account", summary="Disconnect Tencent Cloud / CAM credentials")
async def tencent_account_unbind(
    unlink_login: bool = Query(default=False),
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await _service(server).unbind_user_cloud(user.id, unlink_login=unlink_login)


@router.post("/tencent/account/import-tccli", summary="Import Tencent Cloud login from local tccli")
async def tencent_account_import_tccli(
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await _service(server).import_from_tccli(user.id, verify_identity=False)


@router.post(
    "/tencent/account/identity-proof",
    summary="Build a signed GetCallerIdentity proof for downstream claim verification",
)
async def tencent_account_identity_proof(
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return await _service(server).presigned_identity_proof(user.id)


# ----- admin configuration endpoints -----


@router.get("/tencent/config", summary="Get Tencent Cloud / CAM login configuration")
async def get_tencent_config(
    request: Request,
    _: Any = Depends(require_permission("sso_tencent_cloud")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return _service(server).get_config_for_admin(public_base=_public_base(request))


@router.put("/tencent/config", summary="Upsert Tencent Cloud / CAM login configuration")
async def put_tencent_config(
    body: TencentConfigPutBody,
    request: Request,
    user: User = Depends(require_permission("sso_tencent_cloud")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    dumped = body.model_dump(exclude_unset=True)
    if dumped.get("enabled") is False:
        ensure_not_locking_out(server, disabling_kind="tencent_cloud")
    try:
        return _service(server).put_config(
            dumped,
            actor=user.username,
            public_base=_public_base(request),
        )
    except ValueError as exc:
        raise _bad_request(exc) from exc


@router.get(
    "/tencent/members",
    summary="List Octop users linked to Tencent Cloud / CAM grouped by root UIN",
)
async def list_tencent_members(
    _: Any = Depends(require_permission("sso_tencent_cloud")),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    return _service(server).list_linked_members()
