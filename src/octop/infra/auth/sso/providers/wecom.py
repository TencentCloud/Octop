"""WeCom (企业微信) CorpApp web login adapter for dashboard SSO."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any
from urllib.parse import urlencode

import httpx
import jwt

from octop.infra.auth.sso.crypto import decrypt_secret
from octop.infra.auth.sso.public_base import oauth_callback_path
from octop.infra.db.repos.sso import SsoLoginStateRow, SsoProviderRow
from octop.infra.utils.paths import is_single_path_segment

if TYPE_CHECKING:
    from octop.infra.auth.sso.service import SsoService

# 扫码登录和企微内置浏览器使用不同的授权端点，共用应用配置和回调。
_AUTHORIZE = "https://login.work.weixin.qq.com/wwlogin/sso/login"
_WORKBENCH_AUTHORIZE = "https://open.weixin.qq.com/connect/oauth2/authorize"
_ACTIVE_MEMBER_STATUS = 1
_API = "https://qyapi.weixin.qq.com"


def wecom_agent_id(row: SsoProviderRow) -> str:
    raw = row.extra.get("agent_id")
    if isinstance(raw, int):
        return str(raw)
    if isinstance(raw, str) and raw.strip():
        return raw.strip()
    return ""


class WeComAdapter:
    """负责企业微信自建应用的扫码、工作台授权和企业成员校验。"""

    kind = "wecom"
    callback_path = oauth_callback_path()
    default_scopes = ""

    def __init__(self, service: SsoService) -> None:
        self._service = service

    def is_configured(self, row: SsoProviderRow) -> bool:
        return bool(
            row.client_id.strip() and row.client_secret_enc is not None and wecom_agent_id(row)
        )

    def authorize_url(
        self,
        *,
        row: SsoProviderRow,
        state: str,
        nonce: str,
        code_challenge: str,
        redirect_uri: str,
    ) -> str:
        del nonce, code_challenge
        agent_id = wecom_agent_id(row)
        if not agent_id:
            raise ValueError("WeCom Agent ID is not configured")
        params = {
            "login_type": "CorpApp",
            "appid": row.client_id,
            "agentid": agent_id,
            "redirect_uri": redirect_uri,
            "state": state,
        }
        return f"{_AUTHORIZE}?{urlencode(params)}"

    @staticmethod
    def workbench_authorize_url(row: SsoProviderRow, state: str, redirect_uri: str) -> str:
        """根据已校验的应用配置、一次性状态和服务端回调地址生成基础身份静默授权链接。"""
        params = {
            "appid": row.client_id,
            "agentid": wecom_agent_id(row),
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "snsapi_base",
            "state": state,
        }
        return f"{_WORKBENCH_AUTHORIZE}?{urlencode(params)}#wechat_redirect"

    def complete_login(
        self,
        code: str,
        *,
        row: SsoProviderRow,
        login_state: SsoLoginStateRow,
        redirect_uri: str,
    ) -> tuple[str, dict[str, Any]]:
        """用授权码换取企业成员身份，返回绑定标识和资料，拒绝外部联系人和不可用成员。"""
        del redirect_uri, login_state
        if row.client_secret_enc is None:
            raise ValueError("WeCom app secret is not configured")
        secret = decrypt_secret(self._service._services.secret_repo, row.client_secret_enc)
        with self._service._http_client() as client:
            access_token = self._access_token(client, corpid=row.client_id, secret=secret)
            user_response = client.get(
                f"{_API}/cgi-bin/auth/getuserinfo",
                params={"access_token": access_token, "code": code},
            )
            try:
                user_response.raise_for_status()
                identity = user_response.json()
            except (httpx.HTTPError, ValueError) as exc:
                raise ValueError(str(exc)) from exc
            if not isinstance(identity, dict):
                raise ValueError("WeCom user info is not an object")
            errcode = identity.get("errcode", 0)
            if errcode not in (0, "0", None):
                errmsg = identity.get("errmsg")
                detail = errmsg if isinstance(errmsg, str) and errmsg else f"WeCom error {errcode}"
                raise ValueError(detail)
            userid = identity.get("userid")
            if (
                not isinstance(userid, str)
                or userid != userid.strip()
                or not is_single_path_segment(userid)
            ):
                raise jwt.InvalidTokenError("WeCom user info has no userid")
            claims = self._member_claims(client, access_token=access_token, userid=userid)
            user_ticket = identity.get("user_ticket")
            if isinstance(user_ticket, str) and user_ticket:
                claims.update(
                    self._sensitive_claims(
                        client, access_token=access_token, user_ticket=user_ticket
                    )
                )
        return userid, claims

    def test_connection(self, row: SsoProviderRow) -> dict[str, bool | str]:
        if row.client_secret_enc is None:
            return {"ok": False, "detail": "WeCom app secret is not configured"}
        if not wecom_agent_id(row):
            return {"ok": False, "detail": "WeCom Agent ID is not configured"}
        secret = decrypt_secret(self._service._services.secret_repo, row.client_secret_enc)
        try:
            with self._service._http_client() as client:
                self._access_token(client, corpid=row.client_id, secret=secret)
        except (httpx.HTTPError, ValueError) as exc:
            return {"ok": False, "detail": str(exc)}
        return {"ok": True, "detail": "WeCom app credentials are valid"}

    @staticmethod
    def _access_token(client: httpx.Client, *, corpid: str, secret: str) -> str:
        response = client.get(
            f"{_API}/cgi-bin/gettoken",
            params={"corpid": corpid, "corpsecret": secret},
        )
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, dict):
            raise ValueError("WeCom token response is not an object")
        errcode = payload.get("errcode", 0)
        if errcode not in (0, "0", None):
            errmsg = payload.get("errmsg")
            detail = errmsg if isinstance(errmsg, str) and errmsg else f"WeCom error {errcode}"
            raise ValueError(detail)
        token = payload.get("access_token")
        if not isinstance(token, str) or not token:
            raise ValueError("WeCom token response has no access_token")
        return token

    @staticmethod
    def _member_claims(client: httpx.Client, *, access_token: str, userid: str) -> dict[str, Any]:
        """通过自建应用的成员查询权限验证可见性和激活状态，不能仅凭网页授权返回的 ID 开户。"""
        response = client.get(
            f"{_API}/cgi-bin/user/get",
            params={"access_token": access_token, "userid": userid},
        )
        response.raise_for_status()
        payload = response.json()
        if (
            not isinstance(payload, dict)
            or payload.get("errcode") not in (0, "0")
            or payload.get("userid") != userid
            or payload.get("status") != _ACTIVE_MEMBER_STATUS
        ):
            raise jwt.InvalidTokenError("WeCom member unavailable")
        # 仅将可直接用于本地账号的标识作为候选名称，绑定始终使用完整的原始 UserID。
        claims: dict[str, Any] = {}
        if userid[0].isascii() and userid[0].isalnum():
            claims["preferred_username"] = userid
        name = payload.get("name")
        email = payload.get("biz_mail") or payload.get("email")
        if isinstance(name, str) and name.strip():
            claims["name"] = name.strip()
        if isinstance(email, str) and email.strip():
            claims["email"] = email.strip()
        return claims

    @staticmethod
    def _sensitive_claims(
        client: httpx.Client, *, access_token: str, user_ticket: str
    ) -> dict[str, Any]:
        response = client.post(
            f"{_API}/cgi-bin/auth/getuserdetail",
            params={"access_token": access_token},
            json={"user_ticket": user_ticket},
        )
        try:
            response.raise_for_status()
            payload = response.json()
        except (httpx.HTTPError, ValueError):
            return {}
        if not isinstance(payload, dict) or payload.get("errcode", 0) not in (0, "0", None):
            return {}
        claims: dict[str, Any] = {}
        email = payload.get("biz_mail") or payload.get("email")
        if isinstance(email, str) and email.strip():
            claims["email"] = email.strip()
        return claims
