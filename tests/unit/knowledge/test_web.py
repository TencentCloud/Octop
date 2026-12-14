"""Fetching web pages as knowledge documents."""

from __future__ import annotations

import asyncio

import httpx
import pytest

from octop.infra.knowledge import web
from octop.infra.utils import ssrf_guard


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("example.com/docs", "https://example.com/docs"),
        ("  https://example.com/a?b=1#part ", "https://example.com/a?b=1"),
        ("http://example.com", "http://example.com"),
    ],
)
def test_normalize_web_url(raw: str, expected: str) -> None:
    assert web.normalize_web_url(raw) == expected


@pytest.mark.parametrize("raw", ["", "ftp://example.com/x", "https://", "a b.com"])
def test_normalize_web_url_rejects_non_web_addresses(raw: str) -> None:
    with pytest.raises(ValueError, match="invalid knowledge web url"):
        web.normalize_web_url(raw)


def test_page_filename_uses_title_then_url() -> None:
    assert web.page_filename('A/B: "Guide"?', "https://x.io/p", suffix=".html") == "A B Guide.html"
    assert (
        web.page_filename("", "https://x.io/docs/intro", suffix=".html") == "x.io docs intro.html"
    )
    assert len(web.page_filename("x" * 300, "https://x.io", suffix=".html")) == 85


def test_decode_page_honours_meta_charset() -> None:
    body = '<html><head><meta charset="gbk"><title>知识库</title></head></html>'.encode("gbk")
    text = web.decode_page(body, None)
    assert web.page_title(text) == "知识库"


def _fake_get(response: httpx.Response, body: bytes):  # type: ignore[no-untyped-def]
    async def fake(url: str, **_kwargs: object) -> tuple[str, httpx.Response, bytes]:
        return url, response, body

    return fake


def test_fetch_web_page_stores_html_as_utf8(monkeypatch: pytest.MonkeyPatch) -> None:
    html = "<html><title>Octop &amp; RAG</title><p>正文</p></html>".encode("gb18030")
    response = httpx.Response(200, headers={"content-type": "text/html; charset=gb18030"})
    monkeypatch.setattr(web, "safe_get_limited", _fake_get(response, html))

    page = asyncio.run(web.fetch_web_page("https://example.com/a", max_bytes=1000))

    assert page.filename == "Octop & RAG.html"
    assert page.content_type == "text/html"
    assert page.url == "https://example.com/a"
    assert "正文" in page.content.decode("utf-8")


def test_fetch_web_page_rejects_binary_content(monkeypatch: pytest.MonkeyPatch) -> None:
    response = httpx.Response(200, headers={"content-type": "application/zip"})
    monkeypatch.setattr(web, "safe_get_limited", _fake_get(response, b"PK"))

    with pytest.raises(ValueError, match="unsupported knowledge document content type"):
        asyncio.run(web.fetch_web_page("https://example.com/a.zip", max_bytes=1000))


def test_fetch_web_page_reports_size_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    async def too_large(*_args: object, **_kwargs: object) -> None:
        raise ssrf_guard.OutboundResponseTooLarge("too big")

    monkeypatch.setattr(web, "safe_get_limited", too_large)

    with pytest.raises(ValueError, match="document size exceeds"):
        asyncio.run(web.fetch_web_page("https://example.com/", max_bytes=10))


def test_fetch_web_page_reports_http_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    async def not_found(*_args: object, **_kwargs: object) -> None:
        request = httpx.Request("GET", "https://example.com/")
        raise httpx.HTTPStatusError("404", request=request, response=httpx.Response(404))

    monkeypatch.setattr(web, "safe_get_limited", not_found)

    with pytest.raises(web.WebFetchError, match="HTTP 404"):
        asyncio.run(web.fetch_web_page("https://example.com/", max_bytes=10))


class _MockPinned(httpx.MockTransport):
    def __init__(self, handler):  # type: ignore[no-untyped-def]
        super().__init__(handler)


def _pinned(handler):  # type: ignore[no-untyped-def]
    return lambda _host, _ip: _MockPinned(handler)


def test_safe_get_limited_refuses_a_redirect_to_a_private_address(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "https://10.0.0.5/admin"})

    async def resolve(url: str) -> str:
        if "10.0.0.5" in url:
            ssrf_guard._check_ip_not_private("10.0.0.5")
        return "93.184.216.34"

    monkeypatch.setattr(ssrf_guard, "_resolve_validated_ip", resolve)
    monkeypatch.setattr(ssrf_guard, "PinnedIPTransport", _pinned(handler))

    with pytest.raises(ssrf_guard.UnsafeOutboundUrl):
        asyncio.run(ssrf_guard.safe_get_limited("https://example.com/", max_bytes=100))


def test_safe_get_limited_follows_redirects_and_caps_the_body(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/old":
            return httpx.Response(301, headers={"location": "/new"})
        return httpx.Response(200, content=b"x" * 50)

    async def resolve(_url: str) -> str:
        return "93.184.216.34"

    monkeypatch.setattr(ssrf_guard, "_resolve_validated_ip", resolve)
    monkeypatch.setattr(ssrf_guard, "PinnedIPTransport", _pinned(handler))

    final_url, _response, body = asyncio.run(
        ssrf_guard.safe_get_limited("https://example.com/old", max_bytes=100)
    )
    assert final_url == "https://example.com/new"
    assert body == b"x" * 50
    with pytest.raises(ssrf_guard.OutboundResponseTooLarge):
        asyncio.run(ssrf_guard.safe_get_limited("https://example.com/new", max_bytes=10))


def test_safe_get_limited_refuses_plain_http(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(ssrf_guard.ALLOW_HTTP_ENV, raising=False)
    with pytest.raises(ssrf_guard.UnsafeOutboundUrl, match="https"):
        asyncio.run(ssrf_guard.safe_get_limited("http://example.com/", max_bytes=10))


def test_readable_html_keeps_the_main_region_without_chrome() -> None:
    from octop.infra.knowledge.parse import _html_text

    raw = (
        "<html><head><title>T</title><script>track()</script></head><body>"
        "<header>Site</header><nav><a>Home</a></nav><main><h2>Intro</h2>"
        "<p>Hello <b>big</b> <i>world</i> &amp; more<br>line</p>"
        "<div hidden>secret</div><aside>ad</aside></main><footer>(c)</footer></body></html>"
    )

    text = _html_text(web.readable_html(raw, "T"))

    assert text == "T\nIntro\nHello big world & more\nline"


def test_readable_html_falls_back_to_the_body_without_a_main_region() -> None:
    from octop.infra.knowledge.parse import _html_text

    raw = "<body><nav>menu</nav><p>only <a href='/x'>body</a></p><img src=x><p>two</p></body>"

    assert _html_text(web.readable_html(raw, "")) == "only body\ntwo"
