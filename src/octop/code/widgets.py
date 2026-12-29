"""The pieces of the screen. Model text is only ever shown as plain text or Markdown."""

from __future__ import annotations

import ast
import asyncio
import re
import time
from collections.abc import Callable
from functools import lru_cache
from math import ceil
from os.path import commonprefix
from typing import Any, cast

from pygments.lexers import get_lexer_for_filename
from pygments.token import Token
from pygments.util import ClassNotFound
from rich.align import Align
from rich.cells import cell_len
from rich.color import Color
from rich.segment import Segment, Segments
from rich.style import Style
from rich.table import Table
from rich.text import Text
from textual import events
from textual.app import ComposeResult
from textual.containers import Horizontal, HorizontalScroll, Vertical, VerticalScroll
from textual.content import Content
from textual.highlight import HighlightTheme
from textual.highlight import highlight as highlight_content
from textual.message import Message
from textual.screen import ModalScreen
from textual.scrollbar import ScrollBarRender
from textual.widgets import Input, Label, Markdown, Static, TextArea
from textual.widgets._markdown import MarkdownFence, MarkdownTable, MarkdownTH

from octop.code import theme
from octop.code.art import logo_fit, splash_text
from octop.code.images import (
    graphics_protocol,
    image_cells,
    image_size,
    png_bytes,
    preview,
    readable_failure,
)
from octop.code.policy import change_lines, printable

Translate = Callable[..., str]

_PREVIEW = 2
_DIFF_PREVIEW = 12
_SCROLL_BACK = Color.parse("#555555")
_SCROLL_BAR = Color.parse("bright_magenta")


class HalfScrollBar(ScrollBarRender):
    """A vertical thumb half a cell wide, sitting on the right side of its column."""

    THUMB = "▐"

    @classmethod
    def render_bar(
        cls,
        size: int = 25,
        virtual_size: float = 50,
        window_size: float = 20,
        position: float = 0,
        thickness: int = 1,
        vertical: bool = True,
        back_color: Color = _SCROLL_BACK,
        bar_color: Color = _SCROLL_BAR,
    ) -> Segments:
        if not vertical:
            return super().render_bar(
                size=size,
                virtual_size=virtual_size,
                window_size=window_size,
                position=position,
                thickness=thickness,
                vertical=vertical,
                back_color=back_color,
                bar_color=bar_color,
            )
        blank = cls.BLANK_GLYPH * thickness
        thumb = cls.THUMB * thickness
        upper = {"@mouse.down": "scroll_up"}
        lower = {"@mouse.down": "scroll_down"}
        grab = {"@mouse.down": "grab"}
        if window_size and size and virtual_size and size != virtual_size:
            bar_ratio = virtual_size / size
            thumb_size = max(1, window_size / bar_ratio)
            position_ratio = position / (virtual_size - window_size)
            start = int((size - thumb_size) * position_ratio * 8)
            end = start + ceil(thumb_size * 8)
            start_index = max(0, start) // 8
            end_index = max(0, end) // 8
            segments = [Segment(blank, Style(bgcolor=back_color, meta=upper))] * int(size)
            segments[end_index:] = [Segment(blank, Style(bgcolor=back_color, meta=lower))] * (
                size - end_index
            )
            body = Segment(thumb, Style(color=bar_color, bgcolor=back_color, meta=grab))
            segments[start_index:end_index] = [body] * (end_index - start_index)
            if start_index < len(segments):
                segments[start_index] = body
            if end_index < len(segments):
                segments[end_index] = body
        else:
            segments = [Segment(blank, Style(bgcolor=back_color))] * int(size)
        return Segments(segments, new_lines=True)


def listing_lines(content: str) -> list[str]:
    """One path per line. A single list literal is split back into its entries."""
    text = content.strip()
    if text.startswith("[") and text.endswith("]"):
        try:
            value = ast.literal_eval(text)
        except (SyntaxError, ValueError):
            value = None
        if isinstance(value, list) and all(isinstance(item, str) for item in value):
            return value
    return [line for line in content.splitlines() if line.strip()]


def label(name: str, t: Translate) -> str:
    try:
        return t(f"tool.{name}")
    except KeyError:
        return name


def _take_cells(text: str, width: int) -> tuple[str, str]:
    """Split off a prefix that fits in *width* cells."""
    used = 0
    for index, char in enumerate(text):
        size = cell_len(char)
        if used + size > width:
            return text[:index], text[index:]
        used += size
    return text, ""


def _wrap_plain(line: str, width: int, hang: int = 2) -> list[str]:
    """Wrap one line, indenting continuation rows and breaking at a space when one fits."""
    if width <= 0 or cell_len(line) <= width:
        return [line]
    hang = min(hang, max(width - 1, 0))
    rows: list[str] = []
    rest = line
    limit = width
    prefix = ""
    while rest:
        piece, rest = _take_cells(rest, limit)
        if not piece:
            piece, rest = rest[:1], rest[1:]
        if rest and " " in piece:
            at = piece.rfind(" ")
            if at > 0:
                rest = piece[at + 1 :] + rest
                piece = piece[:at]
        rows.append(prefix + piece)
        prefix = " " * hang
        limit = max(width - hang, 1)
    return rows


def _split_text(line: Text, width: int, *, words: bool = True) -> list[Text]:
    """Wrap one styled line to *width* cells, breaking at a space when one fits."""
    if width <= 0 or line.cell_len <= width:
        return [line]
    rows: list[Text] = []
    rest = line
    while rest.cell_len > width:
        piece, _ = _take_cells(rest.plain, width)
        cut = len(piece) or 1
        skip = 0
        at = piece.rfind(" ") if words else -1
        if at > 0 and piece[:at].strip():
            cut, skip = at, 1
        rows.append(rest[:cut])
        rest = rest[cut + skip :]
    rows.append(rest)
    return rows


def gutter(icon: Text | str, body: Text, width: int = 0) -> Text:
    """One icon in the two-cell gutter, with every row of *body* starting after it."""
    mark = icon if isinstance(icon, Text) else Text(icon)
    room = max(width - 2, 1) if width else 0
    out = Text(no_wrap=bool(width))
    first = True
    for line in body.split("\n", allow_blank=True):
        for piece in _split_text(line, room):
            if first:
                out.append_text(mark)
                out.append(" " * max(2 - mark.cell_len, 0))
                first = False
            else:
                out.append("\n  ")
            out.append_text(piece)
    return out


def status_icon(state: str, frame: str = "⠋") -> Text:
    """The one mark each state uses everywhere on screen."""
    palette = theme.current
    glyph, colour = {
        "run": (frame, palette.warn),
        "wait": ("●", palette.warn),
        "ok": ("●", palette.good),
        "bad": ("✗", palette.bad),
        "no": ("⊘", palette.dim),
        "stop": ("!", palette.warn),
        "info": ("·", palette.dim),
    }[state]
    return Text(glyph, style=colour)


def option_row(content: Text, width: int, *, chosen: bool, icon: Text | None = None) -> Text:
    """A selectable one-line row, shared by menus, approvals, subtasks and the queue."""
    mark = icon if icon is not None else Text("❯" if chosen else " ")
    body = content.copy()
    body.truncate(max(width - 2, 1), overflow="ellipsis", pad=chosen)
    row = Text.assemble(mark, " " * max(2 - mark.cell_len, 0), body)
    if chosen:
        row.stylize(theme.current.selected)
        if icon is not None:
            row.stylize(str(icon.style), 0, len(icon.plain))
    return row


def fit_path(path: str, width: int) -> str:
    """Cut the folders of a path before its file name."""
    if width <= 0:
        return ""
    if cell_len(path) <= width:
        return path
    folder, slash, name = path.rpartition("/")
    if slash and folder and cell_len(name) + 3 <= width:
        head, _ = _take_cells(folder + slash, width - cell_len(name) - 1)
        return f"{head}…{name}"
    shown = Text(name if slash and name else path)
    shown.truncate(width, overflow="ellipsis")
    return shown.plain


def change_counts(added: int, removed: int) -> Text:
    palette = theme.current
    return Text.assemble((f"+{added}", palette.good), " ", (f"−{removed}", palette.bad))


_HUNK = re.compile(r"@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@")


@lru_cache(maxsize=64)
def _lexer(path: str) -> Any:
    try:
        return get_lexer_for_filename(path, stripnl=False, ensurenl=False)
    except ClassNotFound:
        return None


_SYNTAX = {
    Token.Comment: "dim",
    Token.Keyword: "keyword",
    Token.Operator.Word: "keyword",
    Token.Literal.String: "string",
    Token.Literal.Number: "number",
    Token.Name.Function: "function",
    Token.Name.Class: "function",
    Token.Name.Tag: "keyword",
}


class _FenceTheme(HighlightTheme):
    """Code fences use the diff colours, as theme variables so a switch repaints them."""

    STYLES = {kind: f"$syntax-{name}" for kind, name in _SYNTAX.items()}


def highlight(code: str, path: str) -> Text:
    """Colour one line of source by the file's language."""
    out = Text(code)
    lexer = _lexer(path) if path else None
    if lexer is None or len(code) > 400:
        return out
    palette = theme.current
    at = 0
    for kind, value in lexer.get_tokens(code):
        for parent, name in _SYNTAX.items():
            if kind in parent:
                out.stylize(getattr(palette, name), at, at + len(value))
                break
        at += len(value)
    return out


def styled_diff(lines: list[str], *, width: int = 0, path: str = "", start: int | None = 1) -> Text:
    """Numbered, highlighted changes. A positive width paints the whole row.

    *start* is the file line the first hunk begins on; ``None`` hides numbers.
    """
    palette = theme.current
    rows: list[tuple[str, int | None, str]] = []
    old = new = start or 1
    shift = (start or 1) - 1
    for raw in lines:
        line = printable(raw).expandtabs(4)
        hunk = _HUNK.match(line)
        if hunk:
            old, new = int(hunk[1]) + shift, int(hunk[2]) + shift
            if rows:
                rows.append(("@", None, "⋯"))
            continue
        mark = line[:1]
        if mark == "+":
            rows.append(("+", new, line[1:]))
            new += 1
        elif mark == "-":
            rows.append(("-", old, line[1:]))
            old += 1
        elif mark == " " or not line:
            rows.append((" ", new, line[1:]))
            old += 1
            new += 1
        else:
            rows.append(("@", None, line))
    digits = max((len(str(n)) for _, n, _ in rows if n is not None), default=1)
    numbers = start is not None and (not width or width >= digits + 12)
    lead = (digits + 1 if numbers else 0) + 2
    out = Text(no_wrap=bool(width))
    for index, (mark, number, code) in enumerate(rows):
        if index:
            out.append("\n")
        if mark == "@":
            out.append(" " * lead + code, style=palette.dim)
            continue
        band = {"+": palette.add, "-": palette.remove}.get(mark, "")
        tone = {"+": palette.good, "-": palette.bad}.get(mark, palette.dim)
        source = highlight(code, path) if path else Text(code)
        # Accentuate the changed token in a one-line replacement.
        if mark in ("+", "-"):
            first = index if mark == "-" else index - 1
            if (
                0 <= first < len(rows) - 1
                and rows[first][0] == "-"
                and rows[first + 1][0] == "+"
                and (first == 0 or rows[first - 1][0] != "-")
                and (first + 2 == len(rows) or rows[first + 2][0] != "+")
            ):
                other = rows[first + int(mark == "-")][2]
                left = len(commonprefix([code, other]))
                right = len(commonprefix([code[left:][::-1], other[left:][::-1]]))
                if 0 < left + right < len(code):
                    source.stylize("bold underline", left, len(code) - right)
        room = max(width - lead, 1) if width else 0
        pieces = _split_text(source, room, words=False) if room else [source]
        for depth, piece in enumerate(pieces):
            row = Text()
            if numbers:
                row.append(f"{number if depth == 0 else '':>{digits}} ", style=tone)
            row.append(f"{mark} ", style=tone)
            row.append_text(piece)
            if width:
                row.append(" " * max(width - row.cell_len, 0))
            if band:
                row.stylize(band)
                # Keep the syntax colours readable on top of the band.
                row.spans.insert(0, row.spans.pop())
            if depth:
                out.append("\n")
            out.append_text(row)
    return out


class Splash(Vertical):
    """The home screen of an empty session."""

    def __init__(
        self,
        *,
        welcome: str,
        expert: str,
        rows: list[tuple[str, str]],
        quick: list[tuple[str, str]],
        keys: str,
    ) -> None:
        super().__init__(id="splash")
        self._welcome = welcome
        self._expert = expert
        self._rows = rows
        self._quick = quick
        self._keys = keys
        self._since = time.monotonic()

    def compose(self) -> ComposeResult:
        yield Static(id="octopus")
        welcome = Text(printable(self._expert), style="bold")
        if self._welcome and self._welcome != self._expert:
            welcome.append("  ·  ", style="dim")
            welcome.append(printable(self._welcome), style="not bold")
        yield Static(welcome, id="welcome")
        info = Table.grid(padding=(0, 2))
        info.add_column(justify="right", style="dim")
        info.add_column()
        for key, value in self._rows:
            info.add_row(Text(key), Text(printable(value)))
        yield Static(Align.center(info), id="info")
        yield Static(id="quick")
        yield Static(id="keys")

    def _shortcuts(self) -> None:
        width = max(1, self.content_size.width)
        cards = []
        for number, (title, _) in enumerate(self._quick, 1):
            cards.append(
                Text.assemble(
                    (f" {number} ", f"bold {theme.current.quick} on {theme.current.user}"),
                    " ",
                    printable(title),
                )
            )
        keys = []
        for hint in self._keys.split("   "):
            shortcut, _, description = hint.partition(" ")
            keys.append(
                Text.assemble(
                    (shortcut, f"bold {theme.current.accent}"),
                    (f" {description}", theme.current.dim),
                )
            )
        for selector, entries in (("#quick", cards), ("#keys", keys)):
            widget = self.query_one(selector, Static)
            widget.display = bool(entries)
            if not entries:
                continue
            # Keep each shortcut beside its label, including in split panes.
            gap = Text("  ")
            middle = (len(entries) + 1) // 2
            halves = [gap.join(entries[:middle]), gap.join(entries[middle:])]
            if gap.join(entries).cell_len > width and max(row.cell_len for row in halves) <= width:
                widget.update(Text("\n").join(halves))
                continue
            rows = [Text()]
            for entry in entries:
                entry.truncate(width, overflow="ellipsis")
                if rows[-1] and rows[-1].cell_len + 2 + entry.cell_len > width:
                    rows.append(Text())
                if rows[-1]:
                    rows[-1].append("  ")
                rows[-1].append_text(entry)
            widget.update(Text("\n").join(rows))

    def on_mount(self) -> None:
        self._shortcuts()
        self._tick()

    def on_resize(self) -> None:
        self._shortcuts()
        self._tick()

    def _fit(self) -> bool:
        """Drop the mark when the home screen cannot hold it."""
        marks = self.query("#octopus")
        if not marks:
            return False
        parent = self.parent
        height = parent.size.height if isinstance(parent, VerticalScroll) else 0
        shown = logo_fit(self.size.width, height) is not None
        marks.first().display = shown
        return shown

    def _tick(self) -> None:
        if not self._fit():
            return
        mark = self.query_one("#octopus", Static)
        width = mark.size.width or self.size.width
        parent = self.parent
        height = parent.size.height if isinstance(parent, VerticalScroll) else 0
        elapsed = time.monotonic() - self._since
        mark.update(splash_text(width, elapsed, height))


class UserMessage(Static):
    def __init__(self, text: str, images: list[tuple[str, bytes]] | None = None) -> None:
        self._text = text
        self._images = images or []
        self.placements: list[tuple[int, int, int, int, bytes, int, int]] = []
        self.plain = ""
        super().__init__("", classes="user")
        self.redraw()

    def on_mount(self) -> None:
        self.redraw()

    def on_resize(self) -> None:
        self.redraw()

    def redraw(self) -> None:
        """Rebuild the turn. Image rows stay blank so the terminal can draw the picture."""
        self.placements = []
        palette = theme.current
        width = self.content_size.width if self.is_mounted else 0
        body = gutter(
            Text("›", style=f"bold {palette.accent}"),
            Text(printable(self._text).expandtabs(4), style=f"bold {palette.text}"),
            width,
        )
        row = body.plain.count("\n")
        for name, data in self._images:
            body.append("\n")
            row += 1
            if graphics_protocol():
                try:
                    cols, rows = image_cells(data)
                    png = png_bytes(data)
                    width, height = image_size(png)
                except (OSError, ValueError):
                    body.append("\n")
                    row += 1
                else:
                    self.placements.append((row, 2, cols, rows, png, width, height))
                    body.append("\n" * (rows - 1))
                    row += rows - 1
            else:
                try:
                    picture = preview(data)
                    for line in picture.split("\n"):
                        body.append("  ")
                        body.append_text(line)
                        body.append("\n")
                        row += 1
                except (OSError, ValueError):
                    body.append("\n")
                    row += 1
            if graphics_protocol():
                body.append("\n")
            body.append("  ")
            body.append(printable(name), style="dim")
            row += 1
        self.plain = body.plain
        if self.parent is not None:
            self.update(body)


class Note(Static):
    """A short system line. *kind* picks the mark in the gutter."""

    def __init__(self, text: str, *, classes: str = "note", kind: str = "") -> None:
        self._text = printable(text)
        self._kind = kind or ("bad" if "error" in classes.split() else "info")
        super().__init__("", classes=classes)
        self.redraw()

    def on_resize(self) -> None:
        self.redraw()

    def redraw(self) -> None:
        palette = theme.current
        icon = Text(" ") if self._kind == "plain" else status_icon(self._kind)
        colour = palette.bad if self._kind == "bad" else palette.dim
        width = self.content_size.width if self.is_mounted else 0
        self.update(gutter(icon, Text(self._text, style=colour), width))


HelpSection = tuple[str, list[tuple[str, str]]]


def help_text(sections: list[HelpSection], width: int, *, single: bool = False) -> Text:
    """Grouped keys and commands, with every description starting in the same column."""
    palette = theme.current
    rows = [row for _title, entries in sections for row in entries]
    gap, gutter = 2, 4
    key_w = min(max((cell_len(key) for key, _ in rows), default=1), max(width // 3, 8))
    desc_w = max((cell_len(desc) for _, desc in rows), default=1)
    half = (width - gutter) // 2 - key_w - gap
    columns = 2 if half >= 16 and not single else 1
    room = max(min(desc_w, half) if columns == 2 else width - key_w - gap, 1)
    cell = key_w + gap + room
    total = min(cell * columns + gutter * (columns - 1), width)

    def entry(key: str, desc: str) -> list[Text]:
        name = Text(key, style=f"bold {palette.accent}")
        name.truncate(key_w, overflow="ellipsis", pad=True)
        pieces = _wrap_plain(desc, room, hang=0)
        lines = []
        for index, piece in enumerate(pieces):
            line = Text.assemble(name if index == 0 else " " * key_w, " " * gap)
            line.append(piece, style=palette.text)
            line.append(" " * max(room - cell_len(piece), 0))
            lines.append(line)
        return lines

    out = Text(no_wrap=True)
    for number, (title, entries) in enumerate(sections):
        if number:
            out.append("\n\n")
        if title:
            out.append(title, style=f"bold {palette.text}")
        rule = total - cell_len(title) - 1
        if title and rule > 0:
            out.append(" " + "─" * rule, style=palette.line)
        per = ceil(len(entries) / columns) if entries else 0
        for index in range(per):
            cells = [entry(*entries[at]) for at in range(index, len(entries), per)]
            for depth in range(max(len(item) for item in cells)):
                line = Text()
                for position, item in enumerate(cells):
                    if position:
                        line.append(" " * gutter)
                    line.append_text(item[depth] if depth < len(item) else Text(" " * cell))
                line.rstrip()
                if out:
                    out.append("\n")
                out.append_text(line)
    return out


class HelpView(Note):
    """The ``/help`` sheet. It reflows with the terminal and follows the theme."""

    def __init__(self, sections: list[HelpSection], *, single: bool = False) -> None:
        self._single = single
        self._sections = [
            (title, [(printable(key), printable(desc)) for key, desc in entries])
            for title, entries in sections
        ]
        super().__init__("", classes="note sheet")

    def replace_entries(self, entries: list[tuple[str, str]]) -> None:
        self._sections = [("", entries)]
        self.redraw()

    def redraw(self) -> None:
        width = (self.content_size.width if self.is_mounted else 0) or 80
        self.update(help_text(self._sections, width, single=self._single))


def _cell_align(block: Any) -> str:
    """Read the Markdown column alignment stored on a header cell."""
    token = getattr(block, "_token", None)
    style = ""
    if token is not None and getattr(token, "attrs", None):
        style = str(token.attrGet("style") or "")
    compact = style.replace(" ", "")
    if "text-align:right" in compact:
        return "right"
    if "text-align:center" in compact:
        return "center"
    return "left"


def _table_aligns(table: MarkdownTable) -> list[str]:
    """Column alignments from the header row. Missing cells stay left."""
    aligns: list[str] = []

    def flatten(block: Any) -> Any:
        for child in block._blocks:
            if child._blocks:
                yield from flatten(child)
            yield child

    for block in flatten(table):
        if isinstance(block, MarkdownTH):
            aligns.append(_cell_align(block))
    return aligns


def _pad_cell(cell: str, width: int, align: str) -> str:
    gap = max(0, width - cell_len(cell))
    if align == "right":
        return " " * gap + cell
    if align == "center":
        left = gap // 2
        return " " * left + cell + " " * (gap - left)
    return cell + " " * gap


def painted_table(
    headers: list[Any], rows: list[list[Any]], aligns: list[str] | None = None
) -> Text:
    """A plain table that keeps each column as wide as its text."""
    columns = max(len(headers), 1)
    grid = [[str(getattr(cell, "plain", cell)).replace("\n", " ") for cell in headers]]
    for row in rows:
        cells = [str(getattr(cell, "plain", cell)).replace("\n", " ") for cell in row]
        cells.extend([""] * (columns - len(cells)))
        grid.append(cells[:columns])
    widths = [max((cell_len(line[index]) for line in grid), default=1) for index in range(columns)]
    widths = [max(width, 1) for width in widths]
    chosen = list(aligns or [])
    chosen.extend(["left"] * (columns - len(chosen)))
    out = Text()
    for index, line in enumerate(grid):
        if index:
            out.append("\n")
        cells = [
            _pad_cell(cell, widths[column], chosen[column]) for column, cell in enumerate(line)
        ]
        out.append("  ".join(cells), style="bold" if index == 0 else "")
        if index == 0:
            out.append("\n")
            out.append("  ".join("─" * width for width in widths), style="dim")
    return out


def _fence_language(info: str) -> str:
    """The language name from a fence info string, without extra attributes."""
    return info.strip().split(None, 1)[0] if info.strip() else ""


class ReplyFence(MarkdownFence):
    """A code fence that names its language above the highlighted code."""

    @classmethod
    def highlight(cls, code: str, language: str, ansi: bool = False, dark: bool = False) -> Content:
        return highlight_content(
            code, language=_fence_language(language) or None, theme=_FenceTheme
        )

    def compose(self) -> ComposeResult:
        language = _fence_language(self.lexer)
        label = Label(language, classes="fence-lang")
        label.display = bool(language)
        yield label
        yield Label(self._highlighted_code, id="code-content", expand=True)

    def set_content(self, content: Content) -> None:
        super().set_content(content)
        language = _fence_language(self.lexer)
        labels = self.query(".fence-lang")
        if labels:
            label = cast(Label, labels.first())
            label.update(language)
            label.display = bool(language)


class PlainTable(MarkdownTable):
    """A streamed table drawn at full column width, scrolling sideways when needed."""

    def compose(self) -> ComposeResult:
        headers, rows = self._get_headers_and_rows()
        self._headers = headers
        self._rows = rows
        with HorizontalScroll(classes="reply-table"):
            yield Static(
                painted_table(headers, rows, _table_aligns(self)), classes="reply-table-body"
            )

    async def _update_from_block(self, block: Any) -> None:
        if isinstance(block, MarkdownTable):
            headers, rows = block._get_headers_and_rows()
            self._headers = headers
            self._rows = rows
            painted = painted_table(headers, rows, _table_aligns(block))
            self.query_one(".reply-table-body", Static).update(painted)
            return
        await super()._update_from_block(block)


class ReplyMarkdown(Markdown):
    """Markdown whose tables stay readable when the terminal is narrower than the columns."""

    def get_block_class(self, block_name: str) -> type[Any]:
        if block_name == "table_open":
            return PlainTable
        if block_name in {"fence", "code_block"}:
            return ReplyFence
        return super().get_block_class(block_name)


class Reply(Horizontal):
    """One assistant message, rendered as it streams."""

    def __init__(self) -> None:
        super().__init__(classes="reply")
        # Links stay inert: the model chooses the address behind the words.
        self.markdown = ReplyMarkdown(open_links=False)
        self._stream: Any = None
        self.source = ""

    def compose(self) -> ComposeResult:
        yield Static("●", classes="bullet")
        yield self.markdown

    async def write(self, fragment: str) -> None:
        if self._stream is None:
            self._stream = Markdown.get_stream(self.markdown)
        self.source += fragment
        await self._stream.write(fragment)

    async def finish(self) -> None:
        if self._stream is not None:
            await self._stream.stop()
            self._stream = None


def _selecting(widget: Static | Vertical) -> bool:
    """A drag that selected text should not also toggle what is under it."""
    return widget.is_mounted and bool(widget.screen.get_selected_text())


def _changed(widget: Static | Vertical) -> None:
    parent = widget.parent
    if parent is not None and isinstance(parent.parent, ProcessGroup):
        parent.parent.refresh_rows()


class Thought(Vertical):
    """Reasoning shows its last few lines while it runs, then expands in full."""

    def __init__(self, t: Translate) -> None:
        super().__init__(classes="thought")
        self._t = t
        self._since = time.monotonic()
        self._seconds: int | None = None
        self._frame = "✻"
        self._hover = False
        self.source = ""
        self.open = True
        self.headline = ""

    def compose(self) -> ComposeResult:
        yield Static(classes="thought-head")
        with VerticalScroll(classes="thought-scroll"):
            yield Static(classes="thought-body")

    def on_mount(self) -> None:
        self._draw()

    @property
    def live(self) -> bool:
        return self._seconds is None

    def add(self, fragment: str) -> None:
        self.source += fragment
        self._draw()

    def finish(self) -> None:
        self._seconds = max(int(time.monotonic() - self._since), 1)
        self.open = False
        self._frame = "✻"
        self._draw()
        _changed(self)

    def pulse(self, frame: str) -> None:
        """Advance the waiting mark while this thought is still running."""
        if self._seconds is not None or frame == self._frame:
            return
        self._frame = frame
        self._draw()

    def on_enter(self) -> None:
        self._hover = True
        self._draw()

    def on_leave(self) -> None:
        self._hover = False
        self._draw()

    def on_click(self) -> None:
        if self._seconds is None or _selecting(self):
            return
        self.show(not self.open)

    def show(self, opened: bool) -> None:
        if self._seconds is None:
            return
        self.open = opened
        self._draw()
        _changed(self)

    def _draw(self) -> None:
        palette = theme.current
        head = (
            self._t("thinking")
            if self._seconds is None
            else self._t("thought", seconds=self._seconds)
        )
        tone = palette.text if self._hover and self._seconds is not None else palette.dim
        line = Text()
        line.append(f"{self._frame} ", style=palette.dim)
        line.append(head, style=tone)
        if self._seconds is not None:
            hint = self._t("thought_close" if self.open else "thought_open")
            line.append(f"  {hint}", style=palette.dim)
        self.headline = line.plain
        if not self.is_mounted:
            return
        self.set_class(self._seconds is None, "live")
        self.query_one(".thought-head", Static).update(line)
        body = self.query_one(".thought-body", Static)
        body.update(Text(self.source.strip(), style=f"italic {palette.dim}"))
        scroll = self.query_one(".thought-scroll", VerticalScroll)
        scroll.display = self.open
        if self.open and self._seconds is None:
            self.call_after_refresh(scroll.scroll_end, animate=False)


_LIGHT = {"read_file": "→", "grep": "✱", "glob": "✱", "ls": "≡"}
_PATHS = {"read_file", "write_file", "edit_file", "delete", "ls"}


def tool_target(args: dict[str, Any]) -> str:
    for key in ("command", "file_path", "path", "pattern", "url", "query"):
        value = args.get(key)
        if isinstance(value, str) and value:
            first, *rest = printable(value).split("\n")
            return f"{first} …" if rest else first
    return ""


def tool_head(
    name: str,
    target: str,
    state: str,
    t: Translate,
    *,
    meta: Text | None = None,
    width: int = 0,
    frame: str = "⠋",
    hover: bool = False,
) -> Text:
    """The one-line header of a tool call."""
    palette = theme.current
    light = state == "ok" and name in _LIGHT
    icon = Text(_LIGHT[name], style=palette.dim) if light else status_icon(state, frame)
    tone = (palette.text if hover else palette.dim) if light else palette.text
    title = Text(label(name, t), style=tone if light else f"bold {tone}")
    tail = meta if meta is not None else Text()
    if width:
        room = width - 2 - title.cell_len - (tail.cell_len + 1 if tail.plain else 0) - 1
        if name in _PATHS:
            target = fit_path(target, room)
        else:
            cut = Text(target)
            cut.truncate(max(room, 0), overflow="ellipsis")
            target = cut.plain if room > 0 else ""
    row = Text.assemble(icon, " ", title)
    if target:
        row.append(" ")
        row.append(target, style=tone)
    if tail.plain:
        row.append(" " * max(1, width - row.cell_len - tail.cell_len))
        row.append_text(tail)
    if width:
        row.truncate(width, overflow="ellipsis")
    return row


class ToolBlock(Static):
    """A tool call: one line, a short preview, the whole output on demand."""

    def __init__(self, name: str, args: dict[str, Any], t: Translate) -> None:
        super().__init__(classes="tool")
        self.tool = name
        self.args = args
        self._t = t
        self._since = time.monotonic()
        self._meta = ""
        self._state = "run"
        self._frame = "⠋"
        self._hover = False
        self._preview = Text()
        self._full: Text | None = None
        self._changes: list[str] | None = None
        self.todos: list[tuple[str, str]] = []
        self._picture = False
        self.counts = (0, 0)
        self.start: int | None = 1 if name == "write_file" else None
        self.open = False
        self.placement: tuple[int, int, int, int, bytes, int, int] | None = None
        self.add_class("wait")

    def on_mount(self) -> None:
        self._draw()

    @property
    def state(self) -> str:
        return self._state

    @property
    def expandable(self) -> bool:
        return self._full is not None

    @property
    def pinned(self) -> bool:
        """Steps that stay in view even when their group is folded."""
        return self._state != "ok" or self._picture

    @property
    def tall(self) -> bool:
        return bool(self._body(0).plain)

    def on_enter(self) -> None:
        self._hover = True
        self._draw()

    def on_leave(self) -> None:
        self._hover = False
        self._draw()

    def on_click(self) -> None:
        if not _selecting(self):
            self.toggle()

    def toggle(self) -> None:
        self.show(not self.open)

    def show(self, opened: bool) -> None:
        if self._full is not None:
            self.open = opened
            self._draw()
            _changed(self)

    def pulse(self, frame: str) -> None:
        if self._state == "run" and frame != self._frame:
            self._frame = frame
            seconds = int(time.monotonic() - self._since)
            if seconds:
                self._meta = f"{seconds}s"
            if self.display:
                self._draw()

    def hold(self, waiting: bool) -> None:
        """Mark a call that is paused for approval."""
        if self._state in ("run", "wait"):
            if self._state == "wait" and not waiting:
                self._since = time.monotonic()
            self._state = "wait" if waiting else "run"
            self._meta = self._t("awaiting") if waiting else ""
            self._draw()

    def interrupt(self) -> None:
        if self._state in ("run", "wait"):
            self._state, self._meta = "stop", self._t("interrupted")
            self._draw()
            _changed(self)

    def done(
        self,
        content: str,
        *,
        failed: bool,
        rejected: str | None = None,
        timed: bool = True,
        image: bytes | None = None,
    ) -> None:
        palette = theme.current
        seconds = time.monotonic() - self._since
        self._state = "no" if rejected is not None else "bad" if failed else "ok"
        content = content.expandtabs(4)
        lines = [
            line for line in content.splitlines() if line != "[Command succeeded with exit code 0]"
        ]
        while lines and not lines[-1].strip():
            lines.pop()
        output = Text("\n".join(lines), style=palette.bad if failed else palette.dim)
        if rejected is not None:
            self._meta = self._t("rejected")
            self._preview = Text(rejected, style=palette.dim)
        elif failed:
            self._meta = self._t("failed")
            lines = [
                readable_failure(line, self._raw_target())
                for line in content.splitlines()
                if line.strip()
            ]
            output = Text("\n".join(lines), style=palette.bad)
            self._fold(lines, output, style=palette.bad, tail=False)
        elif image:
            self._picture = True
            self._meta = self._t("image")
            try:
                if graphics_protocol():
                    cols, rows = image_cells(image)
                    png = png_bytes(image)
                    width, height = image_size(png)
                    self.placement = (1, 2, cols, rows, png, width, height)
                    shown = Text("\n".join("" for _ in range(rows)))
                else:
                    shown = preview(image)
            except (OSError, ValueError):
                shown = Text(self._t("image"), style=palette.dim)
            self._preview = shown
            self._full = None
        elif self.tool in ("write_file", "edit_file"):
            changes = change_lines(self.tool, self.args)
            added = sum(1 for c in changes if c.startswith("+"))
            removed = sum(1 for c in changes if c.startswith("-"))
            self.counts = (added, removed)
            self._meta = f"+{added} −{removed}"
            self._changes = changes
            self._preview = Text()
            self._full = Text() if len(changes) > _DIFF_PREVIEW else None
        elif self.tool == "execute":
            self._meta = f"{seconds:.1f}s" if timed else ""
            self._fold(lines, output, style=palette.dim)
        elif self.tool in _LIGHT:
            if self.tool in ("ls", "glob"):
                lines = listing_lines(content)
                output = Text("\n".join(lines), style=palette.dim)
            self._meta = self._t("lines", count=len(lines)) if lines else ""
            self._preview = Text()
            self._full = output if lines else None
        elif self.tool == "write_todos":
            aliases = {
                "done": "completed",
                "complete": "completed",
                "running": "in_progress",
                "active": "in_progress",
            }
            for item in self.args.get("todos") or []:
                if isinstance(item, str):
                    item = {"content": item}
                if isinstance(item, dict):
                    title = printable(
                        str(
                            item.get("content")
                            or item.get("text")
                            or item.get("title")
                            or item.get("description")
                            or ""
                        )
                    ).strip()
                    if title:
                        state = str(item.get("status", "pending")).strip().lower()
                        self.todos.append((aliases.get(state, state), title))
            finished = sum(status in ("completed", "cancelled") for status, _ in self.todos)
            self._meta = f"{finished}/{len(self.todos)}" if self.todos else ""
            self._full = Text() if self.todos else None
        else:
            self._meta = self._t("lines", count=len(lines)) if lines else ""
            self._fold(lines, output, style=palette.dim, tail=False)
        self._draw()
        _changed(self)

    def _fold(self, lines: list[str], output: Text, *, style: str, tail: bool = True) -> None:
        shown = [line for line in lines if line.strip()]
        picked = shown[-_PREVIEW:] if tail else shown[:_PREVIEW]
        self._preview = Text("\n".join(picked), style=style)
        if len(shown) > _PREVIEW:
            extra = Text(
                self._t("earlier" if tail else "more", count=len(shown) - _PREVIEW),
                style=theme.current.dim,
            )
            parts = (extra, self._preview) if tail else (self._preview, extra)
            self._preview = Text("\n").join(parts)
            self._full = output

    def _raw_target(self) -> str:
        return tool_target(self.args)

    def on_resize(self) -> None:
        self._draw()

    def _body(self, width: int) -> Text:
        palette = theme.current
        if self._changes is not None:
            shown = self._changes if self.open else self._changes[:_DIFF_PREVIEW]
            path = str(self.args.get("file_path") or self.args.get("path") or "")
            body = styled_diff(shown, width=width, path=path, start=self.start)
            if not self.open and len(self._changes) > _DIFF_PREVIEW:
                more = self._t("more", count=len(self._changes) - _DIFF_PREVIEW)
                body.append(f"\n{more}", style=palette.dim)
            return body
        if self.todos and self.open:
            body = Text()
            for index, (status, title) in enumerate(self.todos):
                mark = {
                    "completed": Text("✓", style=palette.good),
                    "cancelled": Text("⊘", style=palette.dim),
                    "in_progress": Text("◐", style=palette.warn),
                }.get(status, Text("○", style=palette.dim))
                text = Text(
                    title,
                    style=palette.dim if status == "completed" else palette.text,
                )
                if index:
                    body.append("\n")
                body.append_text(gutter(mark, text, width))
            return body
        return self._full if self.open and self._full is not None else self._preview

    def _draw(self) -> None:
        palette = theme.current
        self.set_class(self._state in ("run", "wait"), "wait")
        self.set_class(self._state == "ok", "ok")
        self.set_class(self._state == "bad", "bad")
        if self.parent is None:
            return
        width = self.content_size.width
        if self._changes is not None:
            meta = change_counts(*self.counts)
        else:
            colour = {"bad": palette.bad, "wait": palette.warn, "stop": palette.warn}
            meta = Text(self._meta, style=colour.get(self._state, palette.dim))
        out = tool_head(
            self.tool,
            self._raw_target(),
            self._state,
            self._t,
            meta=meta,
            width=width,
            frame=self._frame,
            hover=self._hover and self.expandable,
        )
        out.no_wrap = bool(width)
        room = max(width - 2, 1) if width else 0
        body = self._body(room)
        if body.plain:
            for line in body.split("\n", allow_blank=True):
                for piece in [line] if self._picture else _split_text(line, room):
                    out.append("\n  ")
                    out.append_text(piece)
        self.update(out)


_SUMMARY = (
    ("read_file", "read"),
    ("grep", "search"),
    ("glob", "find"),
    ("ls", "list"),
    ("edit_file", "edit"),
    ("write_file", "write"),
    ("delete", "delete"),
    ("execute", "run"),
    ("web_fetch", "fetch"),
)


class ProcessGroup(Vertical):
    """Consecutive thoughts and tool calls, folded into one summary line."""

    def __init__(self, t: Translate) -> None:
        super().__init__(classes="process")
        self._t = t
        self.open = False
        self._hover = False

    def compose(self) -> ComposeResult:
        head = Static(classes="process-head")
        head.display = False
        yield head
        yield Vertical(classes="process-body")

    @property
    def steps(self) -> list[Thought | ToolBlock]:
        body = self.query_one(".process-body", Vertical)
        return [c for c in body.children if isinstance(c, Thought | ToolBlock)]

    async def add(self, step: Thought | ToolBlock) -> None:
        await self.query_one(".process-body", Vertical).mount(step)
        self.refresh_rows()

    def on_resize(self) -> None:
        self.refresh_rows()

    def on_enter(self) -> None:
        self._hover = True
        self.refresh_rows()

    def on_leave(self) -> None:
        self._hover = False
        self.refresh_rows()

    def on_click(self, event: events.Click) -> None:
        on_head = event.widget is not None and event.widget.has_class("process-head")
        if on_head and not _selecting(self):
            self.show(not self.open)

    def show(self, opened: bool) -> None:
        self.open = opened
        self.refresh_rows()

    def summary(self) -> Text:
        palette = theme.current
        tools = [s for s in self.steps if isinstance(s, ToolBlock)]
        finished = [s for s in tools if s.state == "ok"]
        parts: list[str] = []
        known = set()
        for name, key in _SUMMARY:
            known.add(name)
            count = sum(1 for s in finished if s.tool == name)
            if count:
                parts.append(self._t(f"process.{key}", count=count))
        other = sum(1 for s in finished if s.tool not in known)
        if other:
            parts.append(self._t("process.other", count=other))
        stopped = sum(1 for s in tools if s.state in ("bad", "no", "stop"))
        if stopped:
            parts.append(self._t("process.stopped", count=stopped))
        if not parts:
            thought = any(isinstance(s, Thought) and not s.live for s in self.steps)
            parts.append(self._t("process.thought" if thought else "process.working"))
        text = Text(
            self._t("process.join").join(parts),
            style=palette.text if self._hover and not self.open else palette.dim,
        )
        added = sum(s.counts[0] for s in finished)
        removed = sum(s.counts[1] for s in finished)
        if added or removed:
            text.append(" ")
            text.append_text(change_counts(added, removed))
        return text

    def refresh_rows(self) -> None:
        if not self.is_mounted:
            return
        steps = self.steps
        head = self.query_one(".process-head", Static)
        body = self.query_one(".process-body", Vertical)
        grouped = len(steps) > 1
        head.display = grouped
        self.set_class(grouped, "grouped")
        self.set_class(grouped and self.open, "opened")
        if grouped:
            mark = Text("▾" if self.open else "▸", style=theme.current.dim)
            width = self.content_size.width
            text = self.summary()
            if width:
                text.truncate(max(width - 2, 1), overflow="ellipsis")
            head.update(gutter(mark, text, width))
        previous: bool | None = None
        for step in steps:
            if isinstance(step, Thought):
                pinned, tall = step.live, step.open
            else:
                pinned, tall = step.pinned, step.tall
            step.display = not grouped or self.open or pinned
            if not step.display:
                continue
            step.styles.margin = (1 if previous is not None and (previous or tall) else 0, 0, 0, 0)
            previous = tall
        body.display = previous is not None


class DiffView(Static):
    """The working tree's changes, drawn like an edit in the conversation."""

    def __init__(self, changes: str, t: Translate) -> None:
        super().__init__("", classes="diff")
        self._t = t
        self._files: list[tuple[str, list[str]]] = []
        in_body = False
        for line in changes.splitlines()[:600]:
            if line.startswith("diff --git "):
                in_body = False
                path = line.rsplit(" b/", 1)[-1]
                self._files.append((printable(path), []))
            elif self._files:
                lines = self._files[-1][1]
                # The synthetic diff for a new file has no @@ hunk header.
                if not in_body and line.startswith("+++ "):
                    in_body = True
                elif in_body or line.startswith("@@"):
                    in_body = True
                    lines.append(line)
        self.redraw()

    def on_resize(self) -> None:
        self.redraw()

    def redraw(self) -> None:
        palette = theme.current
        width = self.content_size.width if self.is_mounted else 0
        out = Text(no_wrap=bool(width))
        for index, (path, lines) in enumerate(self._files):
            added = sum(1 for line in lines if line.startswith("+"))
            removed = sum(1 for line in lines if line.startswith("-"))
            title = self._t("diff_title")
            counts = change_counts(added, removed)
            shown = fit_path(path, width - cell_len(title) - counts.cell_len - 4) if width else path
            if index:
                out.append("\n\n")
            out.append_text(
                Text.assemble(
                    ("± ", palette.accent),
                    (title, f"bold {palette.text}"),
                    " ",
                    (shown, palette.text),
                    " " * max(1, width - cell_len(title) - cell_len(shown) - counts.cell_len - 3),
                    counts,
                )
            )
            if lines:
                body = styled_diff(lines, width=max(width - 2, 1) if width else 0, path=path)
                for line in body.split("\n", allow_blank=True):
                    out.append("\n  ")
                    out.append_text(line)
        self.update(out)


class BottomSheet(ModalScreen[None]):
    """A keyboard-driven reference panel over the bottom of the conversation."""

    BINDINGS = [
        ("escape,question_mark,q,ctrl+c", "dismiss", ""),
        ("left", "move_tab(-1)", ""),
        ("right", "move_tab(1)", ""),
    ]
    DEFAULT_CSS = """
    #sheet-box { width: 100%; height: auto; border-top: solid $panel; background: $surface; padding: 0 2; }
    #sheet-head, #sheet-tabs { height: 1; }
    #sheet-close { width: 4; height: 1; text-align: center; dock: right; }
    #sheet-close:hover, .sheet-tab.active { background: $select-band; color: $select-text; text-style: bold; }
    .sheet-tab { width: auto; height: 1; padding: 0 1; color: $text-muted; }
    .sheet-tab:hover { color: $primary; }
    #sheet-body { height: auto; scrollbar-size-vertical: 1; scrollbar-gutter: stable; }
    #sheet-hint { height: 1; color: $text-muted; text-overflow: ellipsis; text-wrap: nowrap; }
    """

    def __init__(
        self,
        title: str,
        pages: list[tuple[str, list[HelpSection]]],
        hint: str,
        *,
        single: bool = True,
    ) -> None:
        super().__init__()
        self.pages = pages
        self.heading = title
        self.hint = hint
        self.single = single
        self.index = 0

    def compose(self) -> ComposeResult:
        with Vertical(id="sheet-box"):
            with Horizontal(id="sheet-head"):
                yield Static("×", id="sheet-close")
                yield Static(Text.assemble(("◆  ", theme.current.brand), (self.heading, "bold")))
            if len(self.pages) > 1:
                with Horizontal(id="sheet-tabs"):
                    for label, _ in self.pages:
                        yield Static(Text(label), classes="sheet-tab")
            with VerticalScroll(id="sheet-body"):
                for _, sections in self.pages:
                    yield HelpView(sections, single=self.single)
            yield Static(self.hint, id="sheet-hint")

    def on_mount(self) -> None:
        self.action_move_tab(0)
        self.query_one("#sheet-body").focus()

    def on_resize(self) -> None:
        self._fit()

    def _fit(self) -> None:
        body = self.query_one("#sheet-body")
        gap = int(self.size.height >= 22)
        body.styles.margin = (gap, 0)
        fixed = 3 + int(len(self.pages) > 1) + 2 * gap
        body.styles.max_height = max(2, self.size.height // 2 - fixed)
        for tab in self.query(".sheet-tab"):
            tab.styles.max_width = max(3, (self.size.width - 4) // len(self.pages))

    def action_move_tab(self, delta: int) -> None:
        self.index = (self.index + delta) % len(self.pages)
        for i, tab in enumerate(self.query(".sheet-tab")):
            tab.set_class(i == self.index, "active")
        for i, view in enumerate(self.query(HelpView)):
            view.display = i == self.index
        self._fit()
        self.query_one("#sheet-body").scroll_home(animate=False)

    def on_click(self, event: events.Click) -> None:
        if event.widget is self or event.widget is self.query_one("#sheet-close"):
            self.dismiss()
        for i, tab in enumerate(self.query(".sheet-tab")):
            if event.widget is tab:
                self.action_move_tab(i - self.index)


class TodoSheet(BottomSheet):
    BINDINGS = [("ctrl+t", "dismiss", "")]

    def refresh_tasks(self, entries: list[tuple[str, str]]) -> None:
        view = self.query_one(HelpView)
        view.replace_entries(entries)


class SubagentScreen(ModalScreen[None]):
    """What one subtask is doing. Esc returns to the conversation."""

    BINDINGS = [("escape", "dismiss", "")]

    def __init__(self, title: Text, body: Text, hint: str = "") -> None:
        super().__init__()
        self._title = title
        self._body = body
        self._hint = hint

    def compose(self) -> ComposeResult:
        with Vertical(id="subagent-box"):
            yield Static(self._title, id="subagent-title")
            with VerticalScroll(id="subagent-body"):
                yield Static(self._body, id="subagent-text")
            yield Static(Text(self._hint), id="subagent-hint")

    def on_mount(self) -> None:
        body = self.query_one("#subagent-body", VerticalScroll)
        self._fit()
        body.focus()
        self.call_after_refresh(body.scroll_end, animate=False)

    def on_resize(self) -> None:
        self._fit()

    def _fit(self) -> None:
        """Leave room for the title and hint, so only the steps scroll."""
        title = min(self._title.plain.count("\n") + 1, 3)
        # The box takes 70% of the screen; border, padding and gaps take 7 rows.
        room = int(self.app.size.height * 0.7) - 7 - title
        self.query_one("#subagent-body").styles.max_height = max(room, 1)

    def show(self, title: Text, body: Text) -> None:
        self._title = title
        self._body = body
        if self.is_mounted:
            self._fit()
            self.query_one("#subagent-title", Static).update(title)
            self.query_one("#subagent-text", Static).update(body)
            scroll = self.query_one("#subagent-body", VerticalScroll)
            if scroll.scroll_y >= scroll.max_scroll_y:
                self.call_after_refresh(scroll.scroll_end, animate=False)


class Composer(TextArea):
    """Multi-line input where Enter sends."""

    class Submitted(Message):
        pass

    class Pasted(Message):
        def __init__(self, text: str) -> None:
            super().__init__()
            self.text = text

    async def _on_key(self, event: events.Key) -> None:
        app: Any = self.app
        app = app.session
        app.last_typed = time.monotonic()
        if app.composer_key(event.key):
            event.stop()
            event.prevent_default()
            return
        if event.key == "enter":
            event.stop()
            event.prevent_default()
            self.post_message(self.Submitted())
            return
        if event.key in ("shift+enter", "ctrl+j"):
            event.stop()
            event.prevent_default()
            self.insert("\n")
            return
        if event.key == "ctrl+v" and await app.paste_clipboard_image():
            event.stop()
            event.prevent_default()
            return
        await super()._on_key(event)

    async def _on_paste(self, event: events.Paste) -> None:
        event.stop()
        event.prevent_default()
        self.post_message(self.Pasted(event.text))


class Approval(Vertical, can_focus=True):
    """Replaces the composer while something waits for the user's decision."""

    # Keys pressed this soon after typing were meant for the input box.
    GUARD = 0.8

    def __init__(self, t: Translate) -> None:
        super().__init__(id="approval")
        self._t = t
        self._options: list[tuple[str, str]] = []
        self._selected = 0
        self._answer: asyncio.Future[tuple[str, str]] | None = None

    def compose(self) -> ComposeResult:
        yield Static(id="approval-title")
        with VerticalScroll(id="approval-scroll"):
            yield Static(id="approval-detail")
        yield Static(id="approval-options")
        with Horizontal(id="approval-entry"):
            yield Static("›", classes="prompt")
            yield Input(id="approval-reason")

    @property
    def waiting(self) -> bool:
        return self._answer is not None

    @property
    def typing(self) -> bool:
        return bool(self.query_one("#approval-entry").display)

    async def ask(
        self,
        title: str,
        detail: Text,
        options: list[tuple[str, str]],
        *,
        text_key: str,
        placeholder: str,
    ) -> tuple[str, str]:
        """Return ``(key, text)``; choosing *text_key* asks for a line of text first."""
        self._options, self._selected, self._text_key = options, 0, text_key
        self._answer = asyncio.get_running_loop().create_future()
        self._title = title
        self.query_one("#approval-scroll", VerticalScroll).scroll_home(animate=False)
        self.query_one("#approval-detail", Static).update(detail)
        reason = self.query_one("#approval-reason", Input)
        reason.value, reason.placeholder = "", placeholder
        self.query_one("#approval-entry").display = False
        self.query_one("#approval-options").display = True
        self._draw()
        self.display = True
        host: Any = self.app
        if host.session.query_one(Approval) is self and not host.sidebar.has_focus_within:
            self.focus()
        try:
            return await self._answer
        finally:
            self._answer = None
            self.display = False

    def answer(self, key: str, text: str = "") -> None:
        if self._answer is not None and not self._answer.done():
            self._answer.set_result((key, text))

    def back(self) -> bool:
        """Leave the text field; False if it was not open."""
        if not self.typing:
            return False
        self.query_one("#approval-entry").display = False
        self.query_one("#approval-options").display = True
        self.focus()
        return True

    def recolour(self) -> None:
        detail = self.query_one("#approval-detail", Static)
        text = detail.content
        if isinstance(text, Text):
            detail.update(theme.recoloured(text))
        self._draw()

    def on_resize(self) -> None:
        if self.waiting:
            self._draw()

    def _draw(self) -> None:
        palette = theme.current
        width = self.content_size.width or max(self.app.size.width - 4, 8)
        heading = gutter(
            status_icon("wait"), Text(self._title, style=f"bold {palette.warn}"), width
        )
        self.query_one("#approval-title", Static).update(heading)
        out = Text(no_wrap=True)
        for index, (key, title) in enumerate(self._options):
            out.append("\n" if index else "")
            chosen = index == self._selected
            if width < 48 and key == "no" and self._text_key == "no":
                title = self._t("approve.reject_short")
            row = gutter("❯" if chosen else " ", Text(f"{index + 1}. {title}"), width)
            if chosen:
                lines = row.split("\n")
                for line in lines:
                    line.pad_right(max(width - line.cell_len, 0))
                row = Text("\n").join(lines)
                row.stylize(palette.selected)
            out.append_text(row)
        self.query_one("#approval-options", Static).update(out)
        # Give the detail two extra rows in short terminals.
        used = heading.plain.count("\n") + out.plain.count("\n") + 6
        height = (
            self.parent.size.height if isinstance(self.parent, Vertical) else self.app.size.height
        )
        limit = min(max(int(height * 0.6), used), max(1, height - 2))
        self.styles.max_height = limit
        room = limit - used
        detail = self.query_one("#approval-scroll")
        detail.styles.margin = (0 if room < 4 else 1, 0)
        detail.styles.max_height = min(max(room + (2 if room < 4 else 0), 1), 16)

    def _choose(self, index: int) -> None:
        key = self._options[index][0]
        if key != self._text_key:
            self.answer(key)
            return
        self.query_one("#approval-options").display = False
        reason = self.query_one("#approval-reason", Input)
        self.query_one("#approval-entry").display = True
        reason.focus()

    def on_key(self, event: events.Key) -> None:
        if not self.waiting or self.typing:
            return
        app: Any = self.app
        app = app.session
        number = event.character if (event.character or "") in "123456789" else ""
        if (event.key == "enter" or number) and time.monotonic() - app.last_typed < self.GUARD:
            app.last_typed = time.monotonic()
        elif event.key == "up":
            self._selected = (self._selected - 1) % len(self._options)
            self._draw()
        elif event.key in ("down", "tab"):
            self._selected = (self._selected + 1) % len(self._options)
            self._draw()
        elif event.key == "enter":
            self._choose(self._selected)
        elif number and int(number) <= len(self._options):
            self._choose(int(number) - 1)
        else:
            return
        event.stop()
        event.prevent_default()

    def on_input_submitted(self, event: Input.Submitted) -> None:
        event.stop()
        self.answer(self._text_key, event.value.strip())
