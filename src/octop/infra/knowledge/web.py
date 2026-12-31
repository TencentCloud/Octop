"""Fetch a public web page as a knowledge-base document."""

from __future__ import annotations

import asyncio
import hashlib
import re
from dataclasses import dataclass
from urllib.parse import urljoin, urlparse

import httpx
from bs4 import BeautifulSoup, Tag
from markdownify import markdownify

from octop.infra.utils.ssrf_guard import (
    OutboundResponseTooLarge,
    UnsafeOutboundUrl,
    safe_get_limited,
)

_FETCH_TIMEOUT_SECONDS = 20.0
# DOM parsing uses substantially more memory than a streamed file upload.
_MAX_PAGE_BYTES = 5 * 1024 * 1024
_MAX_URL_CHARS = 2048
_MAX_TITLE_CHARS = 80
_SNIFF_BYTES = 4096
_USER_AGENT = "Mozilla/5.0 (compatible; OctopKnowledge/1.0; +https://github.com/TencentCloud/Octop)"
_HTML_TYPES = frozenset({"text/html", "application/xhtml+xml"})
_TEXT_TYPES = frozenset({"text/plain", "text/markdown", "text/x-markdown"})
_FALLBACK_ENCODINGS = ("utf-8", "gb18030")
_META_CHARSET_RE = re.compile(
    rb"""<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_\-]+)""", re.IGNORECASE
)
_UNSAFE_NAME_RE = re.compile(r"[\\/:*?\"<>|\x00-\x1f]+")


_PLACEHOLDER = re.compile(
    r"(?:loading|please wait|sign in|log in|please (?:log|sign) in(?: to continue)?|"
    r"enable javascript|please enable javascript(?: to continue)?|access denied|"
    r"正在加载|加载中|请稍候|请登录|登录|请先登录|登录后查看|暂无内容|访问受限)[.。!！… ]*",
    re.IGNORECASE,
)


def _normalize_blocks(soup: BeautifulSoup, root: Tag) -> None:
    """Keep labels with their content before Markdown adds paragraph breaks."""
    for anchor in root.select("a[href]"):
        if not anchor.find(["div", "p", "h2", "h3", "h4", "h5", "h6"]):
            continue
        if anchor.find(["pre", "table", "ul", "ol", "blockquote"]):
            continue
        # A card can have several block descendants inside one link. Put the
        # link on its leading title and keep the description in the same paragraph.
        title = anchor.find(["strong", "b", "h2", "h3", "h4", "h5", "h6"])
        label = title.get_text(" ", strip=True) if title else ""
        body = anchor.get_text(" ", strip=True)
        if not body:
            continue
        if not label or not body.startswith(label):
            label = body
        paragraph = soup.new_tag("p")
        anchor.wrap(paragraph)
        anchor.clear()
        anchor.string = label
        if description := body[len(label) :].strip():
            anchor.wrap(soup.new_tag("strong"))
            paragraph.append(" " + description)

    for caption in root.select("figure > figcaption"):
        figure = caption.parent
        if not figure or figure.get_text(strip=True) != caption.get_text(strip=True):
            continue
        # Images are stripped. Keep the caption with nearby prose when possible.
        previous = figure.find_previous_sibling()
        if previous and previous.name == "p":
            previous.append(soup.new_tag("br"))
            caption.name = "em"
            previous.append(caption.extract())
            figure.decompose()

    for label_tag in root.select(
        ".admonition-title, .custom-block-title, [class*='callout__title'], .callout-title"
    ):
        content = label_tag.find_next_sibling()
        if not content:
            continue
        first = content if content.name == "p" else content.find("p")
        if first and (label := label_tag.get_text(" ", strip=True)):
            strong = soup.new_tag("strong")
            strong.string = label
            first.insert(0, strong, " ")
            label_tag.decompose()


def _html_markdown(text: str, final_url: str) -> tuple[str, str]:
    """Drop site chrome but keep article headings, links, tables and code."""
    soup = BeautifulSoup(text, "html.parser")
    title = soup.title.get_text(" ", strip=True) if soup.title else ""
    for tag in soup.select(
        "head,title,nav,aside,footer,script,style,noscript,template,svg,iframe,button,"
        "form,select,img,[hidden],[aria-hidden=true],[role=navigation],[role=banner],"
        "[role=complementary],.sidebar,.related"
    ):
        tag.decompose()
    root = soup.select_one("#js_content, .rich_media_content, main, [role=main]")
    if root is None:
        articles = soup.find_all("article", limit=2)
        root = articles[0] if len(articles) == 1 else (soup.body or soup)
    for tag in root.select("header"):
        if not tag.find_parent("article") and not tag.select_one("h1, h2"):
            tag.decompose()
    # A title or a loading shell alone must never replace a good snapshot.
    visible = root.get_text(" ", strip=True)
    headings = root.find_all(["h1", "h2", "h3", "h4", "h5", "h6"])
    if (
        not visible
        or _PLACEHOLDER.fullmatch(visible)
        or (
            len(headings) == 1
            and visible == headings[0].get_text(" ", strip=True)
            and visible == title
        )
    ):
        raise WebFetchError("no readable page content")
    for anchor in root.select("a[href]"):
        try:
            href = urljoin(final_url, str(anchor["href"]))
            link = urlparse(href)
        except ValueError:
            anchor.unwrap()
            continue
        if link.scheme in {"http", "https"} and link.hostname and link.username is None:
            anchor["href"] = href
        else:
            anchor.unwrap()
    _normalize_blocks(soup, root)
    return title, str(
        markdownify(str(root), heading_style="ATX", bullets="-", escape_underscores=False)
    )


class WebSourceConflict(RuntimeError):
    """Another operation changed the page during preview or refresh."""


class WebFetchError(RuntimeError):
    """The page could not be fetched or is not a readable text page."""


@dataclass(frozen=True)
class WebPage:
    url: str
    filename: str
    content: bytes
    content_type: str = "text/markdown"

    @property
    def digest(self) -> str:
        return hashlib.sha256(self.content).hexdigest()


def normalize_web_url(raw: str) -> str:
    """Return a public HTTPS URL, adding ``https://`` when no scheme is given."""
    url = (raw or "").strip()
    if not url or len(url) > _MAX_URL_CHARS or any(ch.isspace() for ch in url):
        raise ValueError("invalid knowledge web url")
    if "://" not in url:
        url = f"https://{url}"
    try:
        parsed = urlparse(url)
        if (
            parsed.scheme != "https"
            or not parsed.hostname
            or parsed.username is not None
            or parsed.port == 0
            or len(url) > _MAX_URL_CHARS
            or "\\" in url
        ):
            raise ValueError
    except ValueError as exc:
        raise ValueError("invalid knowledge web url") from exc
    # Fragments never reach the server; keep the stored source stable.
    return parsed._replace(fragment="").geturl()


def page_filename(title: str, url: str) -> str:
    """A safe document filename from the page title, else host and path."""
    stem = _UNSAFE_NAME_RE.sub(" ", title).strip(" .")
    if not stem:
        parsed = urlparse(url)
        stem = _UNSAFE_NAME_RE.sub(" ", f"{parsed.hostname or ''}{parsed.path}").strip(" .")
    stem = " ".join(stem.split())[:_MAX_TITLE_CHARS].strip(" .") or "web page"
    return f"{stem}.md"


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
        except (LookupError, UnicodeError):
            continue
    return body.decode("utf-8", errors="replace")


def _snapshot(
    url: str, final_url: str, response: httpx.Response, body: bytes, max_bytes: int
) -> WebPage:
    media_type = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if media_type and media_type not in _HTML_TYPES | _TEXT_TYPES:
        raise ValueError(f"unsupported knowledge document content type: {media_type}")
    text = decode_page(body, response.charset_encoding)
    title = ""
    if media_type not in _TEXT_TYPES:
        try:
            title, text = _html_markdown(text, final_url)
        except (ValueError, RecursionError) as exc:
            raise WebFetchError("cannot parse page") from exc
    text = text.removeprefix("\ufeff").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text or "\x00" in text or _PLACEHOLDER.fullmatch(text.strip("# ")):
        raise WebFetchError("no readable page content")
    content = text.encode("utf-8")
    if len(content) > _MAX_PAGE_BYTES and max_bytes > _MAX_PAGE_BYTES:
        raise WebFetchError("web page exceeds 5 MiB")
    if len(content) > max_bytes:
        raise ValueError(f"knowledge document size exceeds maximum of {max_bytes} bytes")
    return WebPage(url=url, filename=page_filename(title, url), content=content)


async def fetch_web_page(url: str, *, max_bytes: int) -> WebPage:
    """Fetch a single public page. Keep normalization off the event loop."""
    try:
        limit = min(max_bytes, _MAX_PAGE_BYTES)
        async with asyncio.timeout(_FETCH_TIMEOUT_SECONDS):
            final_url, response, body = await safe_get_limited(
                url,
                max_bytes=limit,
                headers={
                    "User-Agent": _USER_AGENT,
                    "Accept": "text/markdown, text/html;q=0.9, text/plain;q=0.8, application/xhtml+xml;q=0.8",
                },
                timeout=_FETCH_TIMEOUT_SECONDS,
            )
    except OutboundResponseTooLarge as exc:
        if max_bytes > _MAX_PAGE_BYTES:
            raise WebFetchError("web page exceeds 5 MiB") from exc
        raise ValueError(f"knowledge document size exceeds maximum of {max_bytes} bytes") from exc
    except (UnsafeOutboundUrl, httpx.InvalidURL, ValueError) as exc:
        raise ValueError("invalid knowledge web url") from exc
    except httpx.HTTPStatusError as exc:
        raise WebFetchError(f"web page returned HTTP {exc.response.status_code}") from exc
    except (httpx.HTTPError, TimeoutError) as exc:
        raise WebFetchError(f"web page could not be fetched ({type(exc).__name__})") from exc
    return await asyncio.to_thread(_snapshot, url, final_url, response, body, max_bytes)
