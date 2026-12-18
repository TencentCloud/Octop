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
    ],
)
def test_normalize_web_url(raw: str, expected: str) -> None:
    assert web.normalize_web_url(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "ftp://example.com/x",
        "https://",
        "a b.com",
        "http://example.com",
        "https://user:pass@example.com",
        "https://example.com:invalid",
    ],
)
def test_normalize_web_url_rejects_non_web_addresses(raw: str) -> None:
    with pytest.raises(ValueError, match="invalid knowledge web url"):
        web.normalize_web_url(raw)


def test_page_filename_uses_title_then_url() -> None:
    assert web.page_filename('A/B: "Guide"?', "https://x.io/p") == "A B Guide.md"
    assert web.page_filename("", "https://x.io/docs/intro") == "x.io docs intro.md"
    assert len(web.page_filename("x" * 300, "https://x.io")) == 83


def test_decode_page_honours_meta_charset() -> None:
    body = '<html><head><meta charset="gbk"><title>知识库</title></head></html>'.encode("gbk")
    text = web.decode_page(body, None)
    assert "知识库" in text


def _fake_get(response: httpx.Response, body: bytes):  # type: ignore[no-untyped-def]
    async def fake(url: str, **_kwargs: object) -> tuple[str, httpx.Response, bytes]:
        return url, response, body

    return fake


def test_fetch_web_page_stores_html_as_markdown(monkeypatch: pytest.MonkeyPatch) -> None:
    html = "<html><title>Octop &amp; RAG</title><p>正文</p></html>".encode("gb18030")
    response = httpx.Response(200, headers={"content-type": "text/html; charset=gb18030"})
    monkeypatch.setattr(web, "safe_get_limited", _fake_get(response, html))

    page = asyncio.run(web.fetch_web_page("https://example.com/a", max_bytes=1000))

    assert page.filename == "Octop & RAG.md"
    assert page.content_type == "text/markdown"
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


def test_markdown_keeps_document_structure_and_final_url(monkeypatch: pytest.MonkeyPatch) -> None:
    html = """<html><head><title>T</title><script>track()</script></head><body>
        <header>Site</header><nav>Menu</nav><article><header><h1>Guide</h1></header>
        <pre><code>demo export</code></pre><a href="help">Help</a>
        <table><tr><th>Plan</th><th>Price</th></tr><tr><td>A</td><td>9</td></tr></table>
        <div hidden>secret</div><aside>ad</aside></article><footer>(c)</footer></body></html>"""

    async def get(
        url: str, *, headers: dict[str, str], **kwargs: object
    ) -> tuple[str, httpx.Response, bytes]:
        assert headers["Accept"].startswith("text/markdown")
        return (
            "https://docs.example.com/guide/",
            httpx.Response(200, headers={"content-type": "text/html"}),
            html.encode(),
        )

    monkeypatch.setattr(web, "safe_get_limited", get)
    page = asyncio.run(web.fetch_web_page("https://example.com/", max_bytes=10000))
    text = page.content.decode()
    assert page.url == "https://example.com/"
    assert "# Guide" in text and "[Help](https://docs.example.com/guide/help)" in text
    assert "| A | 9 |" in text and "```" in text
    assert not any(word in text for word in ("Menu", "track", "secret", "Site", "(c)"))


@pytest.mark.parametrize(
    "html",
    [
        "<title>Only</title><script>run()</script>",
        "<title>Loading app</title><main><h1>Loading app</h1></main>",
        "<main>加载中…</main>",
        "<form>Sign in</form>",
        "<p>Please log in to continue</p>",
    ],
)
def test_rejects_empty_or_placeholder_content(html: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(web, "safe_get_limited", _fake_get(httpx.Response(200), html.encode()))
    with pytest.raises(web.WebFetchError, match="no readable"):
        asyncio.run(web.fetch_web_page("https://example.com/", max_bytes=1000))


@pytest.mark.parametrize(
    ("media", "body", "expected"),
    [
        ("text/markdown", "# 标题\r\n正文", "# 标题\n正文"),
        ("text/plain", "北门今天关闭。", "北门今天关闭。"),
        ("text/html", "<nav>menu</nav><p>北门今天关闭。</p>", "北门今天关闭。"),
    ],
)
def test_normalizes_supported_pages(
    media: str, body: str, expected: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    response = httpx.Response(200, headers={"content-type": media})
    monkeypatch.setattr(web, "safe_get_limited", _fake_get(response, body.encode()))
    page = asyncio.run(web.fetch_web_page("https://example.com", max_bytes=1000))
    assert page.content.decode() == expected
    assert page.filename.endswith(".md")


def test_web_pages_have_a_separate_memory_bound(monkeypatch: pytest.MonkeyPatch) -> None:
    async def too_large(url: str, *, max_bytes: int, **kwargs: object) -> None:
        assert max_bytes == 5 * 1024 * 1024
        raise ssrf_guard.OutboundResponseTooLarge("too big")

    monkeypatch.setattr(web, "safe_get_limited", too_large)
    with pytest.raises(web.WebFetchError, match="5 MiB"):
        asyncio.run(web.fetch_web_page("https://example.com", max_bytes=100 * 1024 * 1024))


def test_web_cards_are_complete_separate_paragraphs() -> None:
    html = """<main><a href="one"><div><strong>Start</strong></div><div><p>Set up</p></div></a>
        <a href="/two"><h3>Deploy</h3><p>Run locally</p></a>
        <p>Keep <a href="/inline">inline</a> links.</p></main>"""
    _, text = web._html_markdown(html, "https://example.com/docs/")
    assert text.strip().split("\n\n") == [
        "**[Start](https://example.com/docs/one)** Set up",
        "**[Deploy](https://example.com/two)** Run locally",
        "Keep [inline](https://example.com/inline) links.",
    ]


def test_attach_image_captions_and_callout_titles_without_losing_content() -> None:
    html = """<main><p>Guide</p><figure><div><img src="/x"></div><figcaption>Chat</figcaption></figure>
        <div class="callout"><div class="rp-callout__title">Tip</div>
        <div><p>See <a href="/docs">more</a></p><p>Details</p></div></div>
        <figure><pre>code</pre><figcaption>Example</figcaption></figure></main>"""
    _, text = web._html_markdown(html, "https://example.com/")
    assert "Guide  \n*Chat*" in text
    assert "**Tip** See [more](https://example.com/docs)" in text
    assert all(word in text for word in ("Details", "code", "Example"))
