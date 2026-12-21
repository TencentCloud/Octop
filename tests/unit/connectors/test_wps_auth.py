"""Tests for WPS one-click browser login helpers and official connector catalog metadata."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import httpx
import pytest

from octop.infra.connectors import wps_auth
from octop.infra.connectors.catalog import get_catalog_entry


@pytest.fixture
def mock_async_http(monkeypatch: pytest.MonkeyPatch) -> Callable[..., list[httpx.Request]]:
    original_client = httpx.AsyncClient

    def install(
        handler: Callable[[httpx.Request], httpx.Response],
    ) -> list[httpx.Request]:
        calls: list[httpx.Request] = []

        def wrapped(request: httpx.Request) -> httpx.Response:
            calls.append(request)
            return handler(request)

        def client(**kwargs: Any) -> httpx.AsyncClient:
            assert kwargs["follow_redirects"] is False
            return original_client(transport=httpx.MockTransport(wrapped), **kwargs)

        monkeypatch.setattr(wps_auth.httpx, "AsyncClient", client)
        return calls

    return install


@pytest.mark.asyncio
async def test_start_kdocs_browser_login_generates_uuid_and_guide_url() -> None:
    started = await wps_auth.start_wps_browser_login("kdocs")
    assert started["kind"] == "kdocs"
    assert started["expires_in"] == 300
    UUID(started["code"], version=4)
    assert (
        started["authorize_url"]
        == f"https://mcp-center.wps.cn/kdocs-auth/auth-guide?auth_code={started['code']}"
    )


@pytest.mark.asyncio
async def test_start_kwiki_browser_login_builds_callback_url(
    mock_async_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_async_http(
        lambda _req: httpx.Response(
            200,
            json={"code": 0, "msg": "ok", "data": {"code": "kwiki_code_1234"}},
        )
    )
    started = await wps_auth.start_wps_browser_login(
        "wps-knowledgebase",
        base_url="https://kb.example.cn/kwiki/api/v1/skills_hub/",
    )
    assert len(calls) == 1
    assert (
        str(calls[0].url)
        == "https://kb.example.cn/kwiki/api/v1/skills_hub/access_token/code/generate"
    )
    assert calls[0].headers["x-kwiki-cli-ver"] == wps_auth._KWIKI_CLI_VER
    assert calls[0].headers["x-kwiki-cli-source"] == wps_auth._KWIKI_CLI_SOURCE
    assert started["kind"] == "wps-knowledgebase"
    assert started["code"] == "kwiki_code_1234"
    parsed = urlsplit(started["authorize_url"])
    assert parsed.scheme == "https"
    assert parsed.netloc == "account.wps.cn"
    assert parsed.path == "/login"
    cb_values = parse_qs(parsed.query)["cb"]
    assert cb_values == [
        "https://kb.example.cn/kwiki/api/v1/skills_hub/callback?code=kwiki_code_1234"
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(302, headers={"Location": "https://evil.example"}),
        httpx.Response(500, text="oops"),
        httpx.Response(200, text="not-json"),
        httpx.Response(200, json={"code": 1, "msg": "failed"}),
        httpx.Response(200, json={"code": 0, "data": {"code": "bad"}}),
    ],
)
async def test_start_kwiki_browser_login_rejects_bad_upstream_responses(
    mock_async_http: Callable[..., list[httpx.Request]],
    response: httpx.Response,
) -> None:
    mock_async_http(lambda _req: response)
    with pytest.raises(ValueError):
        await wps_auth.start_wps_browser_login("wps-knowledgebase")


@pytest.mark.asyncio
async def test_start_browser_login_rejects_unsupported_kind() -> None:
    with pytest.raises(ValueError, match="unsupported"):
        await wps_auth.start_wps_browser_login("github")


@pytest.mark.asyncio
async def test_poll_kdocs_browser_login_states(
    mock_async_http: Callable[..., list[httpx.Request]],
) -> None:
    responses: list[httpx.Response] = [
        httpx.Response(200, json={"code": 202, "message": "waiting"}),
        httpx.Response(502, text="bad gateway"),
        httpx.Response(
            200,
            json={"code": 200, "data": {"token": "kdocs-token-abc", "expires_in": 3600}},
        ),
        httpx.Response(200, json={"code": 403, "message": "enterprise"}),
        httpx.Response(200, json={"code": 409, "message": "cancelled"}),
        httpx.Response(302, headers={"Location": "https://evil.example"}),
        httpx.Response(200, text="invalid-json"),
    ]
    calls = mock_async_http(lambda _req: responses.pop(0))

    assert await wps_auth.poll_wps_browser_login("kdocs", "12345678-abcd") == {"status": "pending"}
    assert await wps_auth.poll_wps_browser_login("kdocs", "12345678-abcd") == {"status": "pending"}
    assert await wps_auth.poll_wps_browser_login("kdocs", "12345678-abcd") == {
        "status": "authorized",
        "token": "kdocs-token-abc",
        "expires_in": 3600,
    }
    err_zh = await wps_auth.poll_wps_browser_login("kdocs", "12345678-abcd", locale="zh-CN")
    assert err_zh == {
        "status": "error",
        "error": "金山文档 MCP 仅支持 WPS 个人账号，企业账号不可用",
    }
    cancelled = await wps_auth.poll_wps_browser_login("kdocs", "12345678-abcd", locale="en")
    assert cancelled["status"] == "cancelled"
    assert await wps_auth.poll_wps_browser_login("kdocs", "12345678-abcd") == {
        "status": "error",
        "error": "unexpected redirect",
    }
    invalid = await wps_auth.poll_wps_browser_login("kdocs", "12345678-abcd")
    assert invalid["status"] == "error"
    assert len(calls) == 7


@pytest.mark.asyncio
async def test_poll_kdocs_browser_login_handles_network_error_as_pending(
    mock_async_http: Callable[..., list[httpx.Request]],
) -> None:
    def fail(req: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("transient", request=req)

    mock_async_http(fail)
    assert await wps_auth.poll_wps_browser_login("kdocs", "12345678-abcd") == {"status": "pending"}


@pytest.mark.asyncio
async def test_poll_kwiki_browser_login_states(
    mock_async_http: Callable[..., list[httpx.Request]],
) -> None:
    responses: list[httpx.Response] = [
        httpx.Response(202, json={"code": 0, "msg": "waiting for login", "data": None}),
        httpx.Response(200, json={"code": 0, "msg": "waiting for login", "data": None}),
        httpx.Response(503, text="unavailable"),
        httpx.Response(
            200,
            json={"code": 0, "data": {"access_token": "kwiki-tok-1", "expires_in": 1800}},
        ),
        httpx.Response(200, json={"code": 0, "token": "kwiki-tok-2"}),
        httpx.Response(302, headers={"Location": "https://evil.example"}),
        httpx.Response(400, json={"code": 40001, "msg": "code expired"}),
    ]
    calls = mock_async_http(lambda _req: responses.pop(0))

    assert await wps_auth.poll_wps_browser_login("wps-knowledgebase", "kwiki_code_1234") == {
        "status": "pending"
    }
    assert await wps_auth.poll_wps_browser_login("wps-knowledgebase", "kwiki_code_1234") == {
        "status": "pending"
    }
    assert await wps_auth.poll_wps_browser_login("wps-knowledgebase", "kwiki_code_1234") == {
        "status": "pending"
    }
    assert await wps_auth.poll_wps_browser_login("wps-knowledgebase", "kwiki_code_1234") == {
        "status": "authorized",
        "token": "kwiki-tok-1",
        "expires_in": 1800,
    }
    assert await wps_auth.poll_wps_browser_login("wps-knowledgebase", "kwiki_code_1234") == {
        "status": "authorized",
        "token": "kwiki-tok-2",
    }
    assert await wps_auth.poll_wps_browser_login("wps-knowledgebase", "kwiki_code_1234") == {
        "status": "error",
        "error": "unexpected redirect",
    }
    assert await wps_auth.poll_wps_browser_login("wps-knowledgebase", "kwiki_code_1234") == {
        "status": "error",
        "error": "code expired",
    }
    assert len(calls) == 7


@pytest.mark.asyncio
async def test_poll_browser_login_validation() -> None:
    with pytest.raises(ValueError, match="invalid"):
        await wps_auth.poll_wps_browser_login("kdocs", "bad")
    with pytest.raises(ValueError, match="unsupported"):
        await wps_auth.poll_wps_browser_login("github", "valid_code_1234")


def test_cnb_platform_url_from_base_url() -> None:
    assert wps_auth.cnb_platform_url_from_base_url("") == "https://cnb.cool"
    assert wps_auth.cnb_platform_url_from_base_url("https://api.cnb.cool/") == "https://cnb.cool"
    assert (
        wps_auth.cnb_platform_url_from_base_url("https://api.cnb.example.com:8443/v1")
        == "https://cnb.example.com:8443"
    )
    assert (
        wps_auth.cnb_platform_url_from_base_url("https://cnb.example.com")
        == "https://cnb.example.com"
    )


@pytest.mark.asyncio
async def test_start_cnb_browser_login_device_flow(
    mock_async_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_async_http(
        lambda _req: httpx.Response(
            200,
            json={
                "device_code": "cnb_dc_" + "A" * 80,
                "user_code": "zHgPw93L",
                "verification_uri": "https://cnb.cool/oauth2/device/verify",
                "verification_uri_complete": "https://cnb.cool/oauth2/device/verify?user_code=zHgPw93L",
                "expires_in": 599,
                "interval": 5,
            },
        )
    )
    started = await wps_auth.start_wps_browser_login("cnb")
    assert len(calls) == 1
    assert str(calls[0].url) == "https://cnb.cool/oauth2/device/auth"
    assert b"client_id=cnb_cli" in calls[0].content
    assert started == {
        "kind": "cnb",
        "code": "cnb_dc_" + "A" * 80,
        "authorize_url": "https://cnb.cool/oauth2/device/verify?user_code=zHgPw93L",
        "user_code": "zHgPw93L",
        "expires_in": 599,
        "interval": 5,
    }

    # Fallback when verification_uri_complete is omitted
    mock_async_http(
        lambda _req: httpx.Response(
            200,
            json={
                "device_code": "cnb_dc_fallback_1234",
                "user_code": "ABCD1234",
                "verification_uri": "https://cnb.example.com/oauth2/device",
                "expires_in": 300,
                "interval": 1,
            },
        )
    )
    started_custom = await wps_auth.start_wps_browser_login(
        "cnb", base_url="https://api.cnb.example.com"
    )
    assert started_custom["authorize_url"] == (
        "https://cnb.example.com/oauth2/device?user_code=ABCD1234"
    )
    assert started_custom["interval"] == 2

    # Reject cross-origin authorize URLs
    mock_async_http(
        lambda _req: httpx.Response(
            200,
            json={
                "device_code": "cnb_dc_evil_1234",
                "verification_uri_complete": "https://evil.example.com/phish",
            },
        )
    )
    with pytest.raises(ValueError, match="invalid authorize URL"):
        await wps_auth.start_wps_browser_login("cnb")


@pytest.mark.asyncio
async def test_poll_cnb_browser_login_states(
    mock_async_http: Callable[..., list[httpx.Request]],
) -> None:
    dc = "cnb_dc_" + "B" * 80
    responses: list[httpx.Response] = [
        httpx.Response(400, json={"error": "authorization_pending"}),
        httpx.Response(400, json={"error": "slow_down"}),
        httpx.Response(502, text="bad gateway"),
        httpx.Response(
            200,
            json={
                "access_token": "cnb-access-123",
                "refresh_token": "cnb-refresh-456",
                "expires_in": 3600,
            },
        ),
        httpx.Response(400, json={"error": "access_denied"}),
        httpx.Response(400, json={"error": "expired_token"}),
        httpx.Response(302, headers={"Location": "https://evil.example"}),
    ]
    calls = mock_async_http(lambda _req: responses.pop(0))

    assert await wps_auth.poll_wps_browser_login("cnb", dc) == {"status": "pending"}
    assert await wps_auth.poll_wps_browser_login("cnb", dc) == {
        "status": "pending",
        "slow_down": True,
    }
    assert await wps_auth.poll_wps_browser_login("cnb", dc) == {"status": "pending"}
    assert await wps_auth.poll_wps_browser_login("cnb", dc) == {
        "status": "authorized",
        "token": "cnb-access-123",
        "refresh_token": "cnb-refresh-456",
        "expires_in": 3600,
        "oauth_client_id": "cnb_cli",
    }
    cancelled = await wps_auth.poll_wps_browser_login("cnb", dc, locale="zh-CN")
    assert cancelled == {"status": "cancelled", "error": "本次授权已取消"}
    expired = await wps_auth.poll_wps_browser_login("cnb", dc, locale="en")
    assert expired == {
        "status": "error",
        "error": "Device code expired; please authorize again.",
    }
    redirected = await wps_auth.poll_wps_browser_login("cnb", dc)
    assert redirected == {"status": "error", "error": "unexpected redirect"}
    assert len(calls) == 7
    assert str(calls[0].url) == "https://cnb.cool/oauth2/token"
    assert b"grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code" in calls[0].content


@pytest.mark.asyncio
async def test_refresh_cnb_oauth_token_sync_and_async(
    monkeypatch: pytest.MonkeyPatch,
    mock_async_http: Callable[..., list[httpx.Request]],
) -> None:
    sync_calls: list[httpx.Request] = []
    original_client = httpx.Client

    def sync_handler(request: httpx.Request) -> httpx.Response:
        sync_calls.append(request)
        return httpx.Response(
            200,
            json={
                "access_token": "cnb-new-sync",
                "refresh_token": "cnb-new-refresh",
                "expires_in": 7200,
            },
        )

    def sync_client(**kwargs: Any) -> httpx.Client:
        assert kwargs["follow_redirects"] is False
        return original_client(transport=httpx.MockTransport(sync_handler), **kwargs)

    monkeypatch.setattr(wps_auth.httpx, "Client", sync_client)
    sync_res = wps_auth.refresh_cnb_oauth_token_sync(
        base_url="https://api.cnb.cool",
        refresh_token="old-refresh",
    )
    assert len(sync_calls) == 1
    assert str(sync_calls[0].url) == "https://cnb.cool/oauth2/token"
    assert b"grant_type=refresh_token" in sync_calls[0].content
    assert sync_res["token"] == "cnb-new-sync"
    assert sync_res["refresh_token"] == "cnb-new-refresh"
    assert sync_res["oauth_client_id"] == "cnb_cli"
    assert isinstance(sync_res["expires_at"], int)

    async_calls = mock_async_http(
        lambda _req: httpx.Response(
            200,
            json={"access_token": "cnb-new-async", "expires_in": 1800},
        )
    )
    async_res = await wps_auth.refresh_cnb_oauth_token_async(
        base_url="https://api.cnb.cool",
        refresh_token="old-refresh-2",
    )
    assert len(async_calls) == 1
    assert async_res["token"] == "cnb-new-async"
    assert async_res["refresh_token"] == "old-refresh-2"
    assert isinstance(async_res["expires_at"], int)


def test_catalog_official_urls_and_colors() -> None:
    kdocs = get_catalog_entry("kdocs")
    assert kdocs is not None
    assert kdocs.color == "#0062ff"
    assert kdocs.quick_auth_url == "https://mcp-center.wps.cn/kdocs-auth/auth-guide"

    mxds = get_catalog_entry("eastmoney-mxds")
    assert mxds is not None
    assert mxds.color == "#0049fd"
    expected_mxds = "https://marketing.dfcfs.com/views/finskillshub/indexZfdcxNpu?appfenxiang=1"
    assert mxds.quick_auth_url == expected_mxds
    assert mxds.manual_url == expected_mxds

    cnb = get_catalog_entry("cnb")
    assert cnb is not None
    assert cnb.color == "#f76945"
    assert cnb.quick_auth_url == "https://cnb.cool/profile/token"
    assert cnb.manual_url == "https://cnb.cool/profile/token"

    kwiki = get_catalog_entry("wps-knowledgebase")
    assert kwiki is not None
    assert kwiki.color == "#f65a29"
    assert kwiki.quick_auth_url is None
