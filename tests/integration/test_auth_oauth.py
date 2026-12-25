"""OAuth SSO HTTP route integration tests."""

from __future__ import annotations

from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from octop.infra.auth.sso.service import RedirectResult, SsoService
from tests.support.auth import bearer, bootstrap_admin, login

# 测试只模拟企业微信上游，保留真实 HTTP 路由、数据库和登录凭证交换。
_WORKBENCH_HEADERS = {"User-Agent": "Mozilla/5.0 wxwork/4.1.30"}
_CALLBACK = "/api/auth/oauth/callback"


@pytest.fixture
async def wecom_app(client, monkeypatch: pytest.MonkeyPatch):
    """配置隔离的自建应用，默认返回可访问应用的在职成员。"""
    c, srv, home = client
    await bootstrap_admin(c, home)
    saved = await c.put(
        "/api/auth/oauth/providers/wecom",
        headers=bearer(await login(c)),
        json={
            "enabled": True,
            "client_id": "wwexample",
            "client_secret": "invalid-example",
            "extra": {"agent_id": "1000001"},
        },
    )
    assert saved.status_code == 200
    replies = {
        "/cgi-bin/gettoken": {"errcode": 0, "access_token": "fake"},
        "/cgi-bin/auth/getuserinfo": {"errcode": 0, "userid": "member01"},
        "/cgi-bin/user/get": {"errcode": 0, "userid": "member01", "name": "测试成员", "status": 1},
    }

    def upstream(request: httpx.Request) -> httpx.Response:
        """只允许向模拟的企微接口请求基础身份和成员状态。"""
        assert request.url.host == "qyapi.weixin.qq.com"
        return httpx.Response(200, json=replies[request.url.path])

    monkeypatch.setattr(
        SsoService,
        "_http_client",
        staticmethod(lambda: httpx.Client(transport=httpx.MockTransport(upstream))),
    )
    return c, srv, replies


async def _workbench_callback(c: httpx.AsyncClient) -> httpx.Response:
    """模拟同一个企微内置浏览器完成授权跳转并携带原始状态 Cookie。"""
    start = await c.get("/wecom", headers=_WORKBENCH_HEADERS)
    assert start.status_code == 302
    state = start.cookies["octop_sso_state"]
    return await c.get(_CALLBACK, params={"code": "test-code", "state": state})


async def test_wecom_workbench_authorization_and_browser_fallback(wecom_app) -> None:
    """工作台静默授权限定本应用，普通浏览器和扫码登录沿用原入口。"""
    c, _, _ = wecom_app
    plain = await c.get("/wecom", headers={"User-Agent": "Mozilla/5.0 MicroMessenger"})
    assert plain.status_code == 302
    assert plain.headers["location"] == "/login"
    assert "octop_sso_state" not in plain.cookies
    start = await c.get(
        "/wecom?redirect_after=https://other.invalid",
        headers={
            "User-Agent": "WXWork/4.1",
            "X-Forwarded-Proto": "https",
            "X-Forwarded-Host": "octop.example",
        },
    )
    assert start.status_code == 302
    url = urlsplit(start.headers["location"])
    assert (url.scheme, url.netloc, url.path, url.fragment) == (
        "https",
        "open.weixin.qq.com",
        "/connect/oauth2/authorize",
        "wechat_redirect",
    )
    state = start.cookies["octop_sso_state"]
    assert state.isalnum() and 32 <= len(state) <= 128
    assert parse_qs(url.query) == {
        "appid": ["wwexample"],
        "agentid": ["1000001"],
        "scope": ["snsapi_base"],
        "response_type": ["code"],
        "redirect_uri": ["https://octop.example" + _CALLBACK],
        "state": [state],
    }
    assert "no-store" in start.headers["cache-control"]
    assert all(
        flag in start.headers["set-cookie"] for flag in ("Secure", "HttpOnly", "SameSite=lax")
    )
    qr = await c.post("/api/auth/oauth/start", json={"kind": "wecom"})
    assert urlsplit(qr.json()["authorization_url"]).netloc == "login.work.weixin.qq.com"


async def test_wecom_workbench_first_login_reentry_and_disable(wecom_app) -> None:
    """首次自动创建普通账号，重复打开复用原账号，禁用后不得重新开户。"""
    c, srv, _ = wecom_app
    ids = set()
    for _ in range(2):
        response = await _workbench_callback(c)
        url = urlsplit(response.headers["location"])
        assert url.path == "/login/oidc/complete"
        params = parse_qs(url.fragment)
        assert params["redirect"] == ["/chat"]
        body = {"code": params["code"][0]}
        issued = await c.post("/api/auth/oidc/exchange", json=body)
        assert issued.status_code == 200
        me = await c.get("/api/auth/me", headers=bearer(issued.json()["access_token"]))
        assert me.status_code == 200
        user = me.json()
        assert user["role"] == "user"
        assert user["username"] == "member01"
        assert user["display_name"] == "测试成员"
        ids.add(user["id"])
        assert (await c.post("/api/auth/oidc/exchange", json=body)).status_code == 400
    assert len(ids) == 1
    await srv.user_manager.disable("member01")
    denied = await _workbench_callback(c)
    assert denied.headers["location"].endswith("/login?oidc_error=disabled")
    assert len(srv.user_manager.list_all()) == 2


async def test_wecom_workbench_rejects_invalid_state_and_nonmembers(wecom_app) -> None:
    """伪造状态、非成员、应用不可见或已停用的成员都不能创建账号。"""
    c, srv, replies = wecom_app
    start = await c.get("/wecom", headers=_WORKBENCH_HEADERS)
    assert start.status_code == 302
    for invalid in ("forged", "非法状态"):
        bad = await c.get(
            _CALLBACK,
            params={"state": invalid, "code": "test-code"},
            headers={"Cookie": "octop_sso_state=expected"},
        )
        assert bad.headers["location"].endswith("/login?oidc_error=state")
    for member in (
        {"errcode": 60111},
        {"errcode": 0, "userid": "member01", "status": 2},
        {"errcode": 0, "userid": "other", "status": 1},
    ):
        replies["/cgi-bin/user/get"] = member
        denied = await _workbench_callback(c)
        assert denied.headers["location"].endswith("/login?oidc_error=invalid_token")
    replies["/cgi-bin/auth/getuserinfo"] = {"errcode": 0, "openid": "external"}
    denied = await _workbench_callback(c)
    assert denied.headers["location"].endswith("/login?oidc_error=invalid_token")
    replies["/cgi-bin/auth/getuserinfo"] = {"errcode": 0, "userid": ".."}
    replies["/cgi-bin/user/get"] = {"errcode": 0, "userid": "..", "status": 1}
    denied = await _workbench_callback(c)
    assert denied.headers["location"].endswith("/login?oidc_error=invalid_token")
    assert len(srv.user_manager.list_all()) == 1


async def test_wecom_workbench_unconfigured(client) -> None:
    """未启用企微时返回登录页，不重复发起授权。"""
    c, _, home = client
    setup = await c.get("/wecom", headers=_WORKBENCH_HEADERS)
    assert setup.headers["location"] == "/setup"
    await bootstrap_admin(c, home)
    result = await c.get("/wecom", headers=_WORKBENCH_HEADERS)
    assert result.status_code == 302
    assert result.headers["location"] == "/login?oidc_error=disabled"
    assert "octop_sso_state" not in result.cookies


async def test_wecom_workbench_callback_is_one_time(wecom_app) -> None:
    """缺少对应 Cookie 或重放已经消费的回调时，拒绝签发登录码。"""
    c, srv, _ = wecom_app
    start = await c.get("/wecom", headers=_WORKBENCH_HEADERS)
    state = start.cookies["octop_sso_state"]
    params = {"state": state, "code": "test-code"}
    c.cookies.clear()
    missing = await c.get(_CALLBACK, params=params)
    assert missing.headers["location"].endswith("/login?oidc_error=state")
    assert len(srv.user_manager.list_all()) == 1
    headers = {"Cookie": f"octop_sso_state={state}"}
    ok = await c.get(_CALLBACK, params=params, headers=headers)
    assert "/login/oidc/complete#code=" in ok.headers["location"]
    replay = await c.get(_CALLBACK, params=params, headers=headers)
    assert replay.headers["location"].endswith("/login?oidc_error=state")
    assert len(srv.user_manager.list_all()) == 2


async def test_wecom_workbench_no_login_after_disable_during_exchange(wecom_app) -> None:
    """模拟另一节点在回调和换取登录凭证之间禁用账号，本节点的旧缓存不能继续签发凭证。"""
    c, srv, _ = wecom_app
    response = await _workbench_callback(c)
    code = parse_qs(urlsplit(response.headers["location"]).fragment)["code"][0]
    member = srv.user_manager.get("member01")
    srv.services.user_repo.set_disabled(member.id, True)
    issued = await c.post("/api/auth/oidc/exchange", json={"code": code})
    assert issued.status_code == 400
    assert "access_token" not in issued.json()


async def test_wecom_workbench_identity_isolation(wecom_app) -> None:
    """同名不能接管本地管理员，已有绑定后不能用另一企业的同名成员复用身份。"""
    c, _, replies = wecom_app
    replies["/cgi-bin/auth/getuserinfo"]["userid"] = "admin"
    replies["/cgi-bin/user/get"]["userid"] = "admin"
    response = await _workbench_callback(c)
    code = parse_qs(urlsplit(response.headers["location"]).fragment)["code"][0]
    issued = await c.post("/api/auth/oidc/exchange", json={"code": code})
    assert issued.json()["user"]["username"] != "admin"
    assert issued.json()["user"]["role"] == "user"
    admin = bearer(await login(c))
    path = "/api/auth/oauth/providers/wecom"
    assert (await c.put(path, headers=admin, json={"client_id": "wwother"})).status_code == 400
    assert (await c.put(path, headers=admin, json={"enabled": False})).status_code == 200
    disabled = await c.get("/wecom", headers=_WORKBENCH_HEADERS)
    assert disabled.headers["location"] == "/login?oidc_error=disabled"


@pytest.fixture
async def client(app_client):
    yield app_client


async def test_oauth_public_routes_and_oidc_kind_share_redirect(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    c, srv, home = client
    await bootstrap_admin(c, home)
    assert srv.user_manager is not None
    user = srv.user_manager.get("admin")
    assert user is not None

    monkeypatch.setattr(
        SsoService,
        "start_login_for_kind",
        lambda self, kind, *, redirect_after, public_base, bind_user_id=None: {
            "authorization_url": (
                "https://accounts.feishu.cn/open-apis/authen/v1/authorize"
                f"?kind={kind}&redirect={redirect_after}&state=browser-state"
            ),
            "state": "browser-state",
        },
    )

    async def callback(self: SsoService, **_: Any) -> RedirectResult:
        return RedirectResult("http://testserver/login/oidc/complete#code=one-time")

    async def exchange(self: SsoService, code: str):
        assert code == "one-time"
        return user

    monkeypatch.setattr(SsoService, "handle_callback", callback)
    monkeypatch.setattr(SsoService, "exchange_login_code", exchange)

    status = await c.get("/api/auth/oauth/status")
    assert status.status_code == 200
    kinds = {item["kind"] for item in status.json()["providers"]}
    assert kinds == {"oidc", "feishu", "dingtalk", "wecom"}

    start = await c.post("/api/auth/oauth/start", json={"kind": "oidc", "redirect_after": "/chat"})
    assert start.status_code == 200
    assert start.cookies["octop_sso_state"] == "browser-state"
    assert "Path=/api/auth" in start.headers["set-cookie"]

    callback_response = await c.get(
        "/api/auth/oauth/callback", params={"code": "provider-code", "state": "browser-state"}
    )
    assert callback_response.status_code == 302
    assert callback_response.headers["location"].endswith("#code=one-time")

    via_oidc = await c.post("/api/auth/oidc/exchange", json={"code": "one-time"})
    assert via_oidc.status_code == 200
    assert via_oidc.json()["user"]["username"] == "admin"


async def test_oauth_bind_requires_auth_and_providers_are_not_public(client) -> None:
    c, _srv, home = client
    await bootstrap_admin(c, home)
    assert (await c.post("/api/auth/oauth/bind/start", json={"kind": "feishu"})).status_code == 401
    assert (await c.get("/api/auth/oauth/providers/feishu")).status_code == 401
    token = await login(c)
    started = await c.post(
        "/api/auth/oauth/bind/start",
        headers=bearer(token),
        json={"kind": "feishu"},
    )
    # Provider is not configured, so start is a 400 — but it is authenticated.
    assert started.status_code == 400

    for kind in ("feishu", "dingtalk", "wecom"):
        config = await c.get(f"/api/auth/oauth/providers/{kind}", headers=bearer(token))
        assert config.status_code == 200
        assert config.json()["kind"] == kind
        assert config.json()["redirect_uri"].endswith("/api/auth/oauth/callback")
        assert "client_secret" not in config.json()


async def test_oauth_callback_accepts_dingtalk_auth_code(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    c, srv, home = client
    await bootstrap_admin(c, home)

    seen: dict[str, str | None] = {}

    async def callback(self: SsoService, **kwargs: Any) -> RedirectResult:
        seen["code"] = kwargs.get("code")
        return RedirectResult("http://testserver/login/oidc/complete#code=one-time")

    monkeypatch.setattr(SsoService, "handle_callback", callback)
    monkeypatch.setattr(
        SsoService,
        "start_login_for_kind",
        lambda self, kind, *, redirect_after, public_base, bind_user_id=None: {
            "authorization_url": "https://login.dingtalk.com/oauth2/auth?state=browser-state",
            "state": "browser-state",
        },
    )

    start = await c.post(
        "/api/auth/oauth/start", json={"kind": "dingtalk", "redirect_after": "/chat"}
    )
    assert start.status_code == 200

    response = await c.get(
        "/api/auth/oauth/callback",
        params={"authCode": "ding-auth", "state": "browser-state"},
    )
    assert response.status_code == 302
    assert seen["code"] == "ding-auth"


@pytest.mark.parametrize("kind", ["dingtalk", "feishu", "wecom"])
async def test_oauth_config_and_authorization_preserve_forwarded_port(client, kind: str) -> None:
    c, _srv, home = client
    await bootstrap_admin(c, home)
    token = await login(c)
    proxy_headers = {
        "X-Forwarded-Proto": "https",
        "X-Forwarded-Host": "octop.example",
        "X-Forwarded-Port": "8011",
    }
    admin_headers = {**bearer(token), **proxy_headers}
    callback_uri = "https://octop.example:8011/api/auth/oauth/callback"

    saved = await c.put(
        f"/api/auth/oauth/providers/{kind}",
        headers=admin_headers,
        json={
            "enabled": True,
            "client_id": "test-app-id",
            "client_secret": "test-app-secret",
            "extra": {"agent_id": "1000001"} if kind == "wecom" else {},
        },
    )
    assert saved.status_code == 200
    assert saved.json()["redirect_uri"] == callback_uri

    config = await c.get(f"/api/auth/oauth/providers/{kind}", headers=admin_headers)
    assert config.status_code == 200
    assert config.json()["redirect_uri"] == callback_uri

    started = await c.post(
        "/api/auth/oauth/start",
        headers=proxy_headers,
        json={"kind": kind, "redirect_after": "/chat"},
    )
    assert started.status_code == 200
    query = parse_qs(urlsplit(started.json()["authorization_url"]).query)
    assert query["redirect_uri"] == [callback_uri]


_SDK_START = "/api/auth/oauth/workbench/start"
_SDK_FINISH = "/api/auth/oauth/workbench/complete"


@pytest.fixture(params=["feishu", "dingtalk"])
async def sdk_app(client, request, monkeypatch: pytest.MonkeyPatch):
    """仅替换客户端平台的远端服务，保留登录、身份绑定和数据库操作。"""
    import json

    c, srv, home = client
    await bootstrap_admin(c, home)
    kind = request.param
    saved = await c.put(
        f"/api/auth/oauth/providers/{kind}",
        headers=bearer(await login(c)),
        json={
            "enabled": True,
            "client_id": "test-app",
            "client_secret": "invalid-example",
        },
    )
    assert saved.status_code == 200
    replies = {
        "/open-apis/authen/v2/oauth/token": {"code": 0, "access_token": "fake"},
        "/open-apis/authen/v1/user_info": {
            "code": 0,
            "data": {"union_id": "member", "name": "Member"},
        },
        "/v1.0/oauth2/accessToken": {"accessToken": "fake"},
        "/topapi/v2/user/getuserinfo": {
            "errcode": 0,
            "result": {"userid": "user", "unionid": "member", "name": "Member"},
        },
    }

    def upstream(req: httpx.Request) -> httpx.Response:
        """客户端免登码不使用网页登录的回调地址和 PKCE 参数。"""
        if req.url.path == "/v1.0/oauth2/accessToken":
            assert req.url.host == "api.dingtalk.com" and kind == "dingtalk"
            assert json.loads(req.content)["appKey"] == "test-app"
            return httpx.Response(200, json=replies[req.url.path])
        assert req.url.host == ("open.feishu.cn" if kind == "feishu" else "oapi.dingtalk.com")
        if req.method == "POST":
            body = json.loads(req.content)
            assert body["code"] == "sdk-code"
            assert "redirect_uri" not in body and "code_verifier" not in body
        return httpx.Response(200, json=replies[req.url.path])

    monkeypatch.setattr(
        SsoService,
        "_http_client",
        staticmethod(lambda: httpx.Client(transport=httpx.MockTransport(upstream))),
    )
    return c, srv, kind, replies


async def test_workbench_sdk_reentry_and_replay(sdk_app) -> None:
    """首次开户，再次登录复用同一普通用户，浏览器不能重放已使用的状态。"""
    c, srv, kind, _ = sdk_app
    for _ in range(2):
        start = await c.post(_SDK_START, json={"kind": kind})
        assert start.status_code == 200
        state = start.cookies["octop_sso_state"]
        assert start.json() == {"client_id": "test-app", "state": state}
        assert "no-store" in start.headers["cache-control"]
        body = {"state": state, "code": "sdk-code"}
        finish = await c.post(_SDK_FINISH, json=body)
        location = urlsplit(finish.json()["redirect"])
        assert location.path == "/login/oidc/complete"
        params = parse_qs(location.fragment)
        assert params["redirect"] == ["/chat"]
        issued = await c.post("/api/auth/oidc/exchange", json={"code": params["code"][0]})
        assert issued.json()["user"]["role"] == "user"
        assert len(srv.user_manager.list_all()) == 2
        replay = await c.post(
            _SDK_FINISH, json=body, headers={"Cookie": f"octop_sso_state={state}"}
        )
        assert replay.json()["redirect"].endswith("/login?oidc_error=state")


async def test_workbench_sdk_rejects_wrong_state_and_identity(sdk_app) -> None:
    """Cookie 错误、混用网页登录流程、无有效身份或禁用应用时均不能开户。"""
    c, srv, kind, replies = sdk_app

    async def start():
        """在同一个浏览器中发起新的免登事务。"""
        r = await c.post(_SDK_START, json={"kind": kind})
        return {"state": r.json()["state"], "code": "sdk-code"}

    body = await start()
    c.cookies.clear()
    assert (await c.post(_SDK_FINISH, json=body)).json()["redirect"].endswith("oidc_error=state")
    web = await c.post("/api/auth/oauth/start", json={"kind": kind})
    body["state"] = web.json()["state"]
    assert (await c.post(_SDK_FINISH, json=body)).json()["redirect"].endswith("oidc_error=state")
    wrong = await c.get(_CALLBACK, params=await start())
    assert wrong.headers["location"].endswith("oidc_error=state")
    replies["/open-apis/authen/v1/user_info"] = {"code": 0, "data": {}}
    replies["/topapi/v2/user/getuserinfo"] = {"errcode": 0, "result": {"userid": "user"}}
    invalid = await c.post(_SDK_FINISH, json=await start())
    assert "oidc_error=" in invalid.json()["redirect"]
    body = await start()
    srv.sso_service.put_config_for_kind(kind, {"enabled": False})
    assert (await c.post(_SDK_FINISH, json=body)).json()["redirect"].endswith("oidc_error=disabled")
    assert len(srv.user_manager.list_all()) == 1
