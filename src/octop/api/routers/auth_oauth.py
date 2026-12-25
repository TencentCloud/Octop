"""Pluggable OAuth SSO HTTP routes (Feishu and future providers)."""

from __future__ import annotations

import asyncio
import secrets
from functools import partial
from typing import Any, Literal, cast

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, Field

from octop.api.common.public_base import resolve_public_base
from octop.api.common.sso_cookie import (
    cookie_state,
    delete_sso_state_cookie,
    set_sso_state_cookie,
)
from octop.api.deps import current_user, get_server
from octop.api.routers.auth_oidc import exchange_login_code_response
from octop.infra.auth.sso.service import SsoService
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.identity import User
from octop.infra.users.permissions import user_has_permission

_SSO_KIND_PERMISSION = {
    "feishu": "sso_feishu",
    "wecom": "sso_wecom",
    "dingtalk": "sso_dingtalk",
    "oidc": "sso_oidc",
}


def _require_sso_kind(user: User, kind: str) -> None:
    key = _SSO_KIND_PERMISSION.get(kind, "")
    if not user_has_permission(user, key):
        raise OctopError(
            ErrorCode.FORBIDDEN,
            "permission required",
            details={"permission": key or kind},
        )


router = APIRouter()
# 工作台主页使用独立的浏览器入口，不受前端单页应用兜底路由影响。
workbench_router = APIRouter()

SsoKind = Literal["oidc", "feishu", "dingtalk", "wecom"]


class OauthStartBody(BaseModel):
    kind: SsoKind
    redirect_after: str | None = None


class OauthExchangeBody(BaseModel):
    code: str = Field(min_length=1)


class OauthProviderPutBody(BaseModel):
    enabled: bool | None = None
    display_name: str | None = None
    issuer: str | None = None
    client_id: str | None = None
    client_secret: str | None = None
    scopes: str | None = None
    dashboard_origin: str | None = None
    extra: dict[str, Any] | None = None


def _service(server: Any) -> SsoService:
    return cast(SsoService, server.sso_service)


def _public_base(request: Request) -> str:
    return resolve_public_base(request)


def _bad_request(exc: ValueError) -> OctopError:
    return OctopError.localized(ErrorCode.OIDC_BAD_REQUEST, detail=str(exc))


def _login_error_redirect(server: Any, public_base: str) -> str:
    return _service(server).login_error_frontend(public_base)


@workbench_router.get(
    "/wecom",
    summary="Open Octop from the WeCom workbench",
    response_class=RedirectResponse,
    status_code=302,
)
async def wecom_workbench(request: Request, server: Any = Depends(get_server)) -> RedirectResponse:
    """从企业微信工作台发起静默授权。客户端标识仅用于选择入口，成员身份由回调验证。"""
    headers = {"Cache-Control": "no-store", "Vary": "User-Agent"}
    if "wxwork" not in request.headers.get("user-agent", "").lower():
        return RedirectResponse("/login", status_code=302, headers=headers)
    if server.user_manager is None or not server.user_manager.count():
        return RedirectResponse("/setup", status_code=302, headers=headers)
    try:
        started = await asyncio.get_running_loop().run_in_executor(
            None,
            partial(
                _service(server).start_login_for_kind,
                "wecom",
                public_base=_public_base(request),
                redirect_after="/chat",
                wecom_workbench=True,
            ),
        )
    except ValueError:
        return RedirectResponse("/login?oidc_error=disabled", status_code=302, headers=headers)
    response = RedirectResponse(started["authorization_url"], status_code=302, headers=headers)
    set_sso_state_cookie(response, request, started["state"])
    return response


@router.get("/oauth/status", summary="SSO login button status")
async def oauth_status(server: Any = Depends(get_server)) -> dict[str, Any]:
    """Return enabled dashboard SSO providers for the login page."""
    return _service(server).providers_status()


@router.post("/oauth/start", summary="Begin OAuth login")
async def oauth_start(
    body: OauthStartBody,
    request: Request,
    server: Any = Depends(get_server),
) -> JSONResponse:
    """Create login state and return the identity provider authorization URL."""
    service = _service(server)
    try:
        started = await asyncio.get_running_loop().run_in_executor(
            None,
            partial(
                service.start_login_for_kind,
                body.kind,
                redirect_after=body.redirect_after,
                public_base=_public_base(request),
            ),
        )
        state = started.get("state")
        if not isinstance(state, str) or not state:
            raise ValueError("OAuth authorization state is missing")
    except ValueError as exc:
        raise _bad_request(exc) from exc
    response = JSONResponse(started)
    set_sso_state_cookie(response, request, state)
    return response


class WorkbenchStartBody(BaseModel):
    """客户端免登只允许已接入 SDK 的应用。"""

    kind: Literal["feishu", "dingtalk"]


class WorkbenchCompleteBody(BaseModel):
    """授权码仅在请求体中传递，避免代理记录在访问路径中。"""

    code: str = Field(min_length=1, max_length=2048)
    state: str = Field(min_length=1, max_length=128)


class WorkbenchStartResponse(BaseModel):
    """客户端 SDK 使用的公开应用标识和浏览器状态。"""

    client_id: str
    state: str


class WorkbenchCompleteResponse(BaseModel):
    """验证成功时跳转到换码页，失败时跳转到登录页。"""

    redirect: str


def _valid_state(request: Request, state: str | None) -> bool:
    """校验一次性状态与当前浏览器的绑定，提前拒绝非法字符。"""
    stored = cookie_state(request)
    return bool(
        state
        and stored
        and state.isascii()
        and stored.isascii()
        and secrets.compare_digest(stored, state)
    )


@router.post(
    "/oauth/workbench/start",
    summary="Start Feishu or DingTalk in-app login",
    response_model=WorkbenchStartResponse,
)
async def workbench_start(
    body: WorkbenchStartBody, request: Request, server: Any = Depends(get_server)
) -> JSONResponse:
    """返回公开的应用 ID 和本次登录状态，绝不下发应用密钥。"""
    try:
        started = await asyncio.get_running_loop().run_in_executor(
            None, _service(server).start_sdk_login, body.kind
        )
    except ValueError as exc:
        raise _bad_request(exc) from exc
    response = JSONResponse(started, headers={"Cache-Control": "no-store"})
    set_sso_state_cookie(response, request, started["state"])
    return response


@router.post(
    "/oauth/workbench/complete",
    summary="Verify an in-app authorization code",
    response_model=WorkbenchCompleteResponse,
)
async def workbench_complete(
    body: WorkbenchCompleteBody, request: Request, server: Any = Depends(get_server)
) -> JSONResponse:
    """验证当前浏览器取得的免登码，交给已有登录完成页消费一次性登录码。"""
    redirect = "/login?oidc_error=state"
    if _valid_state(request, body.state):
        result = await _service(server).handle_callback(
            code=body.code,
            state=body.state,
            error=None,
            public_base=_public_base(request),
            sdk_login=True,
        )
        redirect = result.url
    response = JSONResponse({"redirect": redirect}, headers={"Cache-Control": "no-store"})
    delete_sso_state_cookie(response, request)
    return response


@router.get("/oauth/callback", summary="OAuth identity provider callback")
async def oauth_callback(
    request: Request,
    code: str | None = None,
    authCode: str | None = None,
    state: str | None = None,
    error: str | None = None,
    server: Any = Depends(get_server),
) -> RedirectResponse:
    """Complete an OAuth authorization-code callback and redirect to the dashboard."""
    public_base = _public_base(request)
    auth_code = code or authCode
    if not _valid_state(request, state):
        frontend = _login_error_redirect(server, public_base)
        response = RedirectResponse(f"{frontend}/login?oidc_error=state", status_code=302)
    else:
        result = await _service(server).handle_callback(
            code=auth_code,
            state=state,
            error=error,
            public_base=public_base,
        )
        response = RedirectResponse(result.url, status_code=302)
    delete_sso_state_cookie(response, request)
    return response


@router.post("/oauth/exchange", summary="Exchange OAuth login code")
async def oauth_exchange(
    body: OauthExchangeBody, server: Any = Depends(get_server)
) -> dict[str, Any]:
    """Exchange a short-lived browser login code for the standard JWT login response."""
    return await exchange_login_code_response(body.code, server)


@router.post("/oauth/bind/start", summary="Begin OAuth account linking")
async def oauth_bind_start(
    body: OauthStartBody,
    request: Request,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> JSONResponse:
    """Start an OAuth flow that binds the identity to the current user."""
    service = _service(server)
    try:
        started = await asyncio.get_running_loop().run_in_executor(
            None,
            partial(
                service.start_login_for_kind,
                body.kind,
                redirect_after=body.redirect_after,
                public_base=_public_base(request),
                bind_user_id=user.id,
            ),
        )
        state = started.get("state")
        if not isinstance(state, str) or not state:
            raise ValueError("OAuth authorization state is missing")
    except ValueError as exc:
        raise _bad_request(exc) from exc
    response = JSONResponse(started)
    set_sso_state_cookie(response, request, state)
    return response


class OauthUnbindBody(BaseModel):
    kind: SsoKind


@router.post("/oauth/unbind", summary="Unlink SSO identity")
async def oauth_unbind(
    body: OauthUnbindBody,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Unlink one SSO identity. Requires a local password when it is the last login method."""
    from octop.api.routers.auth import me_payload

    updated = await server.user_manager.unbind_sso_identity(user_id=user.id, kind=body.kind)
    return me_payload(updated, server)


@router.get("/oauth/providers/{kind}", summary="Get OAuth provider configuration")
async def get_oauth_provider(
    kind: SsoKind,
    request: Request,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Return admin-safe provider configuration; the client secret is omitted."""
    _require_sso_kind(user, kind)
    if kind == "oidc":
        return _service(server).get_config_for_admin(public_base=_public_base(request))
    return _service(server).get_config_for_kind(kind, public_base=_public_base(request))


@router.put("/oauth/providers/{kind}", summary="Upsert OAuth provider configuration")
async def put_oauth_provider(
    kind: SsoKind,
    body: OauthProviderPutBody,
    request: Request,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Create or update provider settings; the client secret is write-only."""
    _require_sso_kind(user, kind)
    dumped = body.model_dump(exclude_unset=True)
    try:
        result = _service(server).put_config_for_kind(
            kind,
            dumped,
            public_base=_public_base(request),
        )
    except ValueError as exc:
        raise _bad_request(exc) from exc
    if kind == "oidc":
        result.pop("kind", None)
        result.pop("extra", None)
    return result


@router.post("/oauth/providers/{kind}/test", summary="Test OAuth provider connection")
async def test_oauth_provider(
    kind: SsoKind,
    user: User = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, bool | str]:
    """Verify provider credentials without changing configuration."""
    _require_sso_kind(user, kind)
    try:
        return await asyncio.get_running_loop().run_in_executor(
            None, partial(_service(server).test_connection_for_kind, kind)
        )
    except ValueError as exc:
        raise _bad_request(exc) from exc
