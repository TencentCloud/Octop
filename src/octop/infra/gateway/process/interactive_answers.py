"""Keep the text around dashboard views for text-only consumers."""

from __future__ import annotations

import re
from collections.abc import AsyncIterator
from typing import Any

from octop.i18n import tr
from octop.infra.utils.locale import Locale
from octop.infra.utils.stream_close import close_event_stream

_FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
_MAY_OPEN = re.compile(r"^ {0,3}(?:[`~<]|$)")
_TAG = re.compile(
    r"""^ {0,3}<octop-artifact((?:[ \t]+[\w:-]+[ \t]*=[ \t]*(?:"[^"]*"|'[^']*'))*)[ \t]*>"""
)
_ATTRIBUTE = re.compile(r"""([\w:-]+)\s*=\s*("[^"]*"|'[^']*')""")
_END_TAG = "</octop-artifact>"


class ChannelAnswer:
    """Filter before sending deltas. The history tracker keeps the original chunks."""

    def __init__(self, locale: Locale) -> None:
        self._locale = locale
        self._pending: list[str] = []
        self._plain = False
        self._marker = ""
        self._hidden = False
        self._notified = False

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
                out.append(part + ("\n" if complete else ""))
                self._plain = not complete
            else:
                self._pending.append(part)
                if complete:
                    out.append(self._line("\n"))
        return "".join(out)

    def finish(self) -> str:
        """End one assistant message, keeping the notification scoped to the turn."""
        tail = self._line("") if self._pending else ""
        self._plain = self._hidden = False
        self._marker = ""
        return tail

    def _tag_body(self, line: str, newline: str) -> str:
        _, end, after = line.partition(_END_TAG)
        if not end:
            return ""
        self._marker = ""
        self._hidden = False
        return after.lstrip() + newline if after.strip() else ""

    def _line(self, newline: str) -> str:
        line = "".join(self._pending)
        self._pending.clear()
        original = line + newline
        if self._marker == _END_TAG:
            return self._tag_body(line, newline)

        fence = _FENCE.match(line)
        if self._marker:
            visible = not self._hidden
            if fence and fence[1].startswith(self._marker) and not fence[2].strip():
                self._marker = ""
                self._hidden = False
            return original if visible else ""

        after = ""
        if fence:
            self._marker = fence[1]
            info = fence[2].split(maxsplit=1)
            if not info or info[0].lower() not in ("a2ui", "octop-artifact"):
                return original
        elif tag := _TAG.match(line):
            if any(
                key == "type" and value[1:-1] != "text/html"
                for key, value in _ATTRIBUTE.findall(tag[1])
            ):
                return original
            self._marker = _END_TAG
            after = self._tag_body(line[tag.end() :], newline)
        else:
            return original

        self._hidden = bool(self._marker)
        if self._notified:
            return after
        self._notified = True
        return tr("channel.interactive_answer", self._locale) + ("\n" if after else newline) + after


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
