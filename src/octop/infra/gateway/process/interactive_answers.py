"""Keep the text around dashboard views for text-only consumers."""

from __future__ import annotations

import json
import re
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from typing import Any, Literal

from octop.i18n import tr
from octop.infra.gateway.process.interactive_views import MAX_SOURCE, Chart, View, read_view
from octop.infra.utils.llm_text import strip_thinking
from octop.infra.utils.locale import Locale
from octop.infra.utils.stream_close import close_event_stream

_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
_MAY_OPEN = re.compile(r"^ {0,3}(?:[`~<]|$)")
_TAG = re.compile(
    r"""^ {0,3}<octop-artifact(?:((?:[ \t]+[\w:-]+[ \t]*=[ \t]*(?:"[^"]*"|'[^']*'))*)"""
    r"""|[ \t]+([^<>=\r\n"']{1,120}))[ \t]*>"""
)
_ATTRIBUTE = re.compile(r"""([\w:-]+)\s*=\s*("[^"]*"|'[^']*')""")
_END_TAG = "</octop-artifact>"
_THINK_TAG = re.compile(r"<(/?)think(?:ing)?>", re.IGNORECASE)


@dataclass(frozen=True)
class ViewDelivery:
    """Text works everywhere. Images and private links require separate opt-ins."""

    chart: bool = False
    link: Literal["none", "text", "button"] = "none"


_TEXT_ONLY = ViewDelivery()
_DELIVERY = {
    "feishu": ViewDelivery(chart=True, link="button"),
    "telegram": ViewDelivery(chart=True, link="button"),
    "qq": ViewDelivery(chart=True, link="text"),
    "weixin": ViewDelivery(chart=True, link="text"),
}


def view_delivery(channel_type: str) -> ViewDelivery:
    return _DELIVERY.get(channel_type, _TEXT_ONLY)


class ChannelAnswer:
    """Filter before sending deltas. The history tracker keeps the original chunks."""

    def __init__(
        self,
        locale: Locale,
        *,
        link: str = "",
        on_view: Callable[[View], None] | None = None,
        native_link: bool = False,
        on_operation: Callable[[str], None] | None = None,
        surfaces: dict[str, dict[str, Any]] | None = None,
        on_invalid: Callable[[], None] | None = None,
    ) -> None:
        self._locale = locale
        self._link = link
        self._on_view = on_view
        self._on_operation = on_operation
        self._surfaces = surfaces
        self._on_invalid = on_invalid
        self._native_link = native_link
        self.pending_link = ""
        self.chart: Chart | None = None
        self._prose = False
        self._kind = self._title = ""
        self._body: list[str] = []
        self._budget = MAX_SOURCE
        self._pending: list[str] = []
        self._plain = False
        self._marker = ""
        self._hidden = False
        self._notified = False
        self._in_thought = False
        self._tag_prefix = ""
        self._lost_view = False

    def _observe_prose(self, text: str) -> None:
        # The IM text cleaner drops everything before an unmatched closing tag.
        # Keep non-text events in sync, even when the tag spans several tokens.
        if self._on_view or ("<" not in text and not self._tag_prefix):
            return
        text = self._tag_prefix + text
        start = text.rfind("<")
        self._tag_prefix = (
            text[start:]
            if start >= 0 and len(text) - start < len("</thinking>") and ">" not in text[start:]
            else ""
        )
        for marker in _THINK_TAG.finditer(text):
            if marker[1] and not self._in_thought and self._notified:
                self._lost_view = True
                self._notified = False
                self.pending_link = ""
                self.chart = None
                if self._surfaces is not None:
                    self._surfaces.clear()
            self._in_thought = not marker[1]

    def feed(self, text: str) -> str:
        # Stream prose immediately. A potential delimiter must survive arbitrary
        # token boundaries, including a backtick or '<' in its own chunk.
        out: list[str] = []
        parts = text.split("\n")
        for i, part in enumerate(parts):
            complete = i < len(parts) - 1
            if not part and not complete:
                break
            # A leading space is often a token of its own.
            if len(self._pending) == 1 and self._pending[0] in (" ", "  ", "   "):
                part = self._pending.pop() + part
            if (
                not self._pending
                and not self._hidden
                and (self._plain or not _MAY_OPEN.match(part))
            ):
                if part.strip():
                    self._prose = True
                prose = part + ("\n" if complete else "")
                self._observe_prose(prose)
                out.append(prose)
                self._plain = not complete
            else:
                self._pending.append(part)
                if complete:
                    out.append(self._line("\n"))
        return "".join(out)

    def finish(self) -> str:
        """End one assistant message, keeping the notification scoped to the turn."""
        tail = self._line("") if self._pending else ""
        if self._hidden:
            tail += self._fallback("")
        if self._lost_view and not self._notified:
            tail += "\n\n" + tr("channel.view_unavailable", self._locale)
        self._lost_view = self._in_thought = False
        self._tag_prefix = ""
        self._body.clear()
        self._plain = self._hidden = False
        self._prose = False
        self._marker = ""
        return tail

    def _notice(self, summary: str, newline: str) -> str:
        if self._notified or self._on_view or self._in_thought:
            return ""
        self._notified = True
        hint = tr("channel.interactive_answer", self._locale)
        if self._link:
            hint = tr("channel.view_link", self._locale, url=self._link)
            if self._native_link:
                self.pending_link = self._link
                return summary + newline if summary and not self._prose else ""
        return (summary + "\n" if summary and not self._prose else "") + hint + newline

    def _capture(self, text: str) -> None:
        self._budget -= len(text)
        if self._budget >= 0:
            self._body.append(text)

    def _fallback(self, newline: str) -> str:
        if self._on_invalid:
            self._on_invalid()
        if self._on_view:
            return tr("channel.interactive_answer", self._locale) + newline
        return self._notice("", newline)

    def _close(self, newline: str) -> str:
        self._marker = ""
        self._hidden = False
        view = None
        if self._budget >= 0 and not self._in_thought:
            view = read_view(
                self._kind, self._title, "".join(self._body), self._locale, surfaces=self._surfaces
            )
        self._body.clear()
        if not view:
            return self._fallback(newline)
        self.chart = self.chart or view.chart
        if self._on_view:
            self._on_view(view)
        return self._notice(view.summary, newline)

    def _tag_body(self, line: str, newline: str) -> str:
        body, end, after = line.partition(_END_TAG)
        self._capture(body if end else body + newline)
        if not end:
            return ""
        tail = after.lstrip() + newline if after.strip() else ""
        notice = self._close("\n" if tail else newline)
        self._observe_prose(tail)
        return notice + tail

    def _line(self, newline: str) -> str:
        line = "".join(self._pending)
        self._pending.clear()
        original = line + newline
        if self._marker == _END_TAG:
            return self._tag_body(line, newline)

        fence = _FENCE.match(line)
        if self._marker:
            if fence and fence[1].startswith(self._marker) and not fence[2].strip():
                if self._hidden:
                    return self._close("\n")
                self._marker = ""
            if self._hidden:
                self._capture(original)
                if self._kind == "a2ui" and self._on_operation and self._budget >= 0:
                    self._on_operation(line)
                return ""
            return original

        if fence:
            self._marker = fence[1]
            info = fence[2].split(maxsplit=1)
            if not info or info[0].lower() not in ("a2ui", "octop-artifact"):
                self._prose = True
                return original
            self._kind = "a2ui" if info[0].lower() == "a2ui" else "artifact"
            self._title = info[1] if len(info) > 1 else ""
        elif tag := _TAG.match(line):
            self._kind, self._title = "artifact", (tag[2] or "").strip()
            for key, value in _ATTRIBUTE.findall(tag[1] or ""):
                if key == "type" and value[1:-1] != "text/html":
                    self._prose = True
                    return original
                if key == "title":
                    self._title = value[1:-1]
            self._marker = _END_TAG
            self._hidden = True
            return self._tag_body(line[tag.end() :], newline)
        else:
            self._prose |= bool(line.strip())
            self._observe_prose(original)
            return original

        self._hidden = True
        return self._notice("", newline) if self._prose else ""


def restore_surfaces(repo: Any, thread_id: str, locale: Locale) -> dict[str, dict[str, Any]]:
    """Replay bounded assistant output only, never client history or tool results."""
    surfaces: dict[str, dict[str, Any]] = {}
    recent = repo.recent_json(thread_id, roles=["ai", "assistant"], limit=24)
    for raw in reversed(recent):
        if len(raw) > MAX_SOURCE * 4 or "a2ui" not in raw.lower():
            continue
        try:
            content = json.loads(raw)["data"]["content"]
        except (KeyError, ValueError, TypeError, RecursionError):
            continue
        if isinstance(content, list):
            content = "".join(
                part["text"]
                for part in content
                if isinstance(part, dict)
                and part.get("type") == "text"
                and isinstance(part.get("text"), str)
            )
        if isinstance(content, str):
            answer = ChannelAnswer(locale, surfaces=surfaces)
            answer.feed(strip_thinking(content))
            answer.finish()
    return surfaces


async def text_channel_chunks(
    chunks: AsyncIterator[dict[str, Any]], locale: Locale
) -> AsyncIterator[dict[str, Any]]:
    """CLI and MCP consume turn chunks directly, bypassing IM event projection."""
    answer = ChannelAnswer(locale)
    try:
        async for chunk in chunks:
            if not isinstance(chunk, dict):
                continue
            kind = chunk.get("type")
            if kind in ("token", "delta"):
                key = "content" if "content" in chunk else "text"
                if text := answer.feed(str(chunk.get(key) or "")):
                    yield {**chunk, key: text}
                continue
            if kind in ("done", "error", "hitl_required", "tool_call_chunk") and (
                tail := answer.finish()
            ):
                yield {"type": "token", "content": tail}
            yield chunk
        if tail := answer.finish():
            yield {"type": "token", "content": tail}
    finally:
        await close_event_stream(chunks)
