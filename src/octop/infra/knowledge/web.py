"""Fetch a public web page as a knowledge-base document."""

from __future__ import annotations

import html
import re
from dataclasses import dataclass
from html.parser import HTMLParser
from urllib.parse import urlparse

import httpx

from octop.infra.utils.ssrf_guard import (
    OutboundResponseTooLarge,
    UnsafeOutboundUrl,
    safe_get_limited,
)

_FETCH_TIMEOUT_SECONDS = 20.0
_MAX_URL_CHARS = 2048
_MAX_TITLE_CHARS = 80
_SNIFF_BYTES = 4096
_USER_AGENT = "Mozilla/5.0 (compatible; OctopKnowledge/1.0; +https://github.com/TencentCloud/Octop)"
_HTML_TYPES = frozenset({"text/html", "application/xhtml+xml"})
_TEXT_TYPES = frozenset({"text/plain", "text/markdown", "text/x-markdown"})
_FALLBACK_ENCODINGS = ("utf-8", "gb18030")
_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
_META_CHARSET_RE = re.compile(
    rb"""<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_\-]+)""", re.IGNORECASE
)
_UNSAFE_NAME_RE = re.compile(r"[\\/:*?\"<>|\x00-\x1f]+")


# Page chrome that carries no content: menus, sidebars, banners, forms.
_CHROME_TAGS = frozenset(
    {
        "script",
        "style",
        "noscript",
        "template",
        "nav",
        "aside",
        "footer",
        "header",
        "form",
        "svg",
        "button",
        "iframe",
        "select",
    }
)
_CHROME_ROLES = frozenset({"navigation", "banner", "contentinfo", "search", "complementary"})
_KEPT_TAGS = frozenset(
    {
        "p",
        "div",
        "br",
        "li",
        "tr",
        "td",
        "th",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "section",
        "blockquote",
        "pre",
        "table",
        "ul",
        "ol",
        "dl",
        "dt",
        "dd",
        "figcaption",
    }
)
_VOID_TAGS = frozenset(
    {
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "source",
        "track",
        "wbr",
    }
)


class _ReadableExtractor(HTMLParser):
    """Rebuild a page as plain block HTML, without chrome and, when marked, only its main part."""

    def __init__(self, *, main_only: bool) -> None:
        super().__init__(convert_charrefs=True)
        self._main_only = main_only
        self._stack: list[tuple[str, bool, bool]] = []  # (tag, opens chrome, opens main)
        self._chrome = 0
        self._main = 0
        self._parts: list[str] = []

    def _keeping(self) -> bool:
        return not self._chrome and (self._main > 0 or not self._main_only)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        role = (values.get("role") or "").strip().lower()
        chrome = tag in _CHROME_TAGS or role in _CHROME_ROLES or "hidden" in values
        main = tag in {"main", "article"} or role == "main"
        if tag in _VOID_TAGS:
            if tag == "br" and self._keeping():
                self._parts.append("<br>")
            return
        self._stack.append((tag, chrome, main))
        self._chrome += int(chrome)
        self._main += int(main)
        if self._keeping() and tag in _KEPT_TAGS:
            self._parts.append(f"<{tag}>")

    def handle_endtag(self, tag: str) -> None:
        if tag in _VOID_TAGS or not any(open_tag == tag for open_tag, _, _ in self._stack):
            return
        while self._stack:
            open_tag, chrome, main = self._stack.pop()
            if self._keeping() and open_tag in _KEPT_TAGS:
                self._parts.append(f"</{open_tag}>")
            self._chrome -= int(chrome)
            self._main -= int(main)
            if open_tag == tag:
                break

    def handle_data(self, data: str) -> None:
        if self._keeping() and data:
            # Whitespace between inline elements still separates words.
            self._parts.append(html.escape(data, quote=False) if data.strip() else " ")

    def body(self) -> str:
        return "".join(self._parts)


def _extract(raw: str, *, main_only: bool) -> str:
    parser = _ReadableExtractor(main_only=main_only)
    parser.feed(raw)
    parser.close()
    return parser.body()


def readable_html(raw: str, title: str) -> str:
    """The page's readable content as small, attribute-free HTML.

    A ``<main>``/``<article>`` region wins when the page marks one; menus,
    sidebars, banners and forms are dropped either way, so retrieval and graph
    extraction see the article rather than the site chrome.
    """
    body = _extract(raw, main_only=True)
    if not re.sub(r"<[^>]+>", "", body).strip():
        body = _extract(raw, main_only=False)
    head = f"<title>{html.escape(title, quote=False)}</title>" if title else ""
    return (
        f'<!DOCTYPE html>\n<html><head><meta charset="utf-8">{head}</head>'
        f"<body>\n{body}\n</body></html>\n"
    )


class WebFetchError(RuntimeError):
    """The page could not be fetched or is not a readable text page."""


@dataclass(frozen=True)
class WebPage:
    url: str
    title: str
    filename: str
    content_type: str
    content: bytes


def normalize_web_url(raw: str) -> str:
    """Return an absolute http(s) URL, adding ``https://`` when no scheme is given."""
    url = (raw or "").strip()
    if not url or len(url) > _MAX_URL_CHARS or any(ch.isspace() for ch in url):
        raise ValueError("invalid knowledge web url")
    if "://" not in url:
        url = f"https://{url}"
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("invalid knowledge web url")
    # Fragments never reach the server; keep the stored source stable.
    return parsed._replace(fragment="").geturl()


def page_filename(title: str, url: str, *, suffix: str) -> str:
    """A safe document filename from the page title, else host and path."""
    stem = _UNSAFE_NAME_RE.sub(" ", title).strip(" .")
    if not stem:
        parsed = urlparse(url)
        stem = _UNSAFE_NAME_RE.sub(" ", f"{parsed.hostname or ''}{parsed.path}").strip(" .")
    stem = " ".join(stem.split())[:_MAX_TITLE_CHARS].strip(" .") or "web page"
    return f"{stem}{suffix}"


def decode_page(body: bytes, header_charset: str | None) -> str:
    """Decode with the declared charset, then the page's meta tag, then UTF-8/GB18030."""
    candidates: list[str] = []
    if header_charset:
        candidates.append(header_charset)
    meta = _META_CHARSET_RE.search(body[:_SNIFF_BYTES])
    if meta:
        candidates.append(meta.group(1).decode("ascii", errors="ignore"))
    candidates.extend(_FALLBACK_ENCODINGS)
    for encoding in candidates:
        try:
            return body.decode(encoding)
        except (LookupError, UnicodeDecodeError):
            continue
    return body.decode("utf-8", errors="replace")


def page_title(text: str) -> str:
    match = _TITLE_RE.search(text)
    if not match:
        return ""
    return " ".join(html.unescape(match.group(1)).split())


async def fetch_web_page(url: str, *, max_bytes: int) -> WebPage:
    """Download one page through the outbound SSRF guard and prepare it for storage.

    HTML is reduced to its readable content (see :func:`readable_html`) and
    stored as UTF-8, so the parser never guesses the original charset again;
    plain text and Markdown keep their own format.
    """
    try:
        final_url, response, body = await safe_get_limited(
            url,
            max_bytes=max_bytes,
            headers={"User-Agent": _USER_AGENT, "Accept": "text/html,text/plain;q=0.9,*/*;q=0.5"},
            timeout=_FETCH_TIMEOUT_SECONDS,
        )
    except OutboundResponseTooLarge as exc:
        raise ValueError(f"knowledge document size exceeds maximum of {max_bytes} bytes") from exc
    except UnsafeOutboundUrl as exc:
        raise ValueError(f"invalid knowledge web url: {exc}") from exc
    except httpx.HTTPStatusError as exc:
        raise WebFetchError(f"web page returned HTTP {exc.response.status_code}") from exc
    except httpx.HTTPError as exc:
        raise WebFetchError(f"web page could not be fetched: {type(exc).__name__}") from exc
    media_type = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if media_type and media_type not in _HTML_TYPES | _TEXT_TYPES:
        raise ValueError(f"unsupported knowledge document content type: {media_type}")
    text = decode_page(body, response.charset_encoding)
    if not text.strip():
        raise WebFetchError("web page is empty")
    if media_type in _TEXT_TYPES:
        suffix = ".md" if "markdown" in media_type else ".txt"
        content_type = "text/markdown" if suffix == ".md" else "text/plain"
        title = ""
    else:
        suffix = ".html"
        content_type = "text/html"
        title = page_title(text)
        text = readable_html(text, title)
    return WebPage(
        url=url,
        title=title or final_url,
        filename=page_filename(title, url, suffix=suffix),
        content_type=content_type,
        content=text.encode("utf-8"),
    )
