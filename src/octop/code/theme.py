"""Light and dark looks for ``octop code``.

Colours are written into the screen as styles, so switching rewrites them.
``auto`` follows the terminal; asking the terminal itself happens once, before
the screen takes over (see ``ask_terminal``).
"""

from __future__ import annotations

import os
import re
import select
import sys
import time
from dataclasses import astuple, dataclass
from pathlib import Path

from rich.text import Span, Text
from textual.theme import Theme

from octop.infra.utils.json_file import JsonFileCorruptError, read_json_object, write_json_atomic

CHOICES = ("auto", "dark", "light")
_FILE = "code_theme.json"


@dataclass(frozen=True)
class Palette:
    background: str
    panel: str
    line: str
    text: str
    dim: str
    accent: str
    brand: str
    good: str
    warn: str
    bad: str
    add: str
    remove: str
    selected: str
    quick: str
    logo: str
    logo_shine: str
    user: str
    code: str
    keyword: str
    function: str
    string: str
    number: str


DARK = Palette(
    background="#0f1115",
    panel="#161920",
    line="#2b303b",
    text="#d7dae0",
    dim="#7d8494",
    accent="#6cb6ff",
    brand="#ff4a50",
    good="#7ccf7c",
    warn="#e5b567",
    bad="#f07178",
    add="#a8e6a8 on #12301c",
    remove="#f4a6ac on #3a181c",
    selected="bold white on #223247",
    quick="#ff6466",
    logo="#ff1418",
    logo_shine="#ffdee2",
    user="#172033",
    code="#151820",
    keyword="#ff7b72",
    function="#d2a8ff",
    string="#a5d6ff",
    number="#79c0ff",
)
LIGHT = Palette(
    background="#fbfbfc",
    panel="#f0f1f4",
    line="#c9cdd6",
    text="#1f2328",
    dim="#6b7280",
    accent="#0969da",
    brand="#d1242f",
    good="#1a7f37",
    warn="#9a6700",
    bad="#cf222e",
    add="#116329 on #dafbe1",
    remove="#82071e on #ffebe9",
    selected="bold #0b3d91 on #dbe7fb",
    quick="#cf222e",
    logo="#d1242f",
    logo_shine="#ff8a8f",
    user="#eef3fb",
    code="#f3f4f7",
    keyword="#b4232c",
    function="#8250df",
    string="#0a3069",
    number="#0550ae",
)

current = DARK


def use(mode: str) -> None:
    global current
    current = LIGHT if mode == "light" else DARK


def textual_theme(name: str, palette: Palette, *, dark: bool) -> Theme:
    return Theme(
        name=name,
        primary=palette.accent,
        secondary=palette.accent,
        accent=palette.warn,
        warning=palette.warn,
        error=palette.bad,
        success=palette.good,
        foreground=palette.text,
        background=palette.background,
        surface=palette.panel,
        panel=palette.line,
        dark=dark,
        variables={
            "border": palette.accent,
            "border-blurred": palette.line,
            "block-cursor-background": palette.accent,
            "block-cursor-blurred-background": palette.line,
            "block-cursor-foreground": palette.background,
            "input-cursor-background": palette.text,
            "input-cursor-foreground": palette.background,
            "input-selection-background": f"{palette.accent} 35%",
            "scrollbar": palette.line,
            "scrollbar-hover": palette.dim,
            "scrollbar-active": palette.accent,
            "scrollbar-background": palette.background,
            "user-band": palette.user,
            "code-band": palette.code,
            "syntax-dim": palette.dim,
            "syntax-keyword": palette.keyword,
            "syntax-function": palette.function,
            "syntax-string": palette.string,
            "syntax-number": palette.number,
            "select-band": palette.selected.rsplit(" on ", 1)[1],
            "select-text": palette.selected.split()[1],
        },
    )


def recoloured(text: Text) -> Text:
    """A copy of *text* with palette colours swapped to the current palette."""
    old, new = astuple(DARK) + astuple(LIGHT), astuple(LIGHT) + astuple(DARK)
    swap = dict(zip(old, new, strict=True))
    out = text.copy()
    out.spans = [
        Span(
            span.start, span.end, " ".join(swap.get(word, word) for word in str(span.style).split())
        )
        for span in text.spans
    ]
    return out


def load(home: Path) -> str:
    try:
        saved = (read_json_object(home / _FILE) or {}).get("theme")
    except JsonFileCorruptError:
        return "auto"
    return saved if saved in CHOICES else "auto"


def save(home: Path, choice: str) -> None:
    write_json_atomic(home / _FILE, {"theme": choice})


def resolve(choice: str, terminal: str | None) -> str:
    if choice in ("dark", "light"):
        return choice
    return terminal or "dark"


_REPLY = re.compile(rb"\x1b\]11;rgba?:([0-9a-fA-F]+)/([0-9a-fA-F]+)/([0-9a-fA-F]+)")


def mode_of(reply: bytes) -> str | None:
    """Dark or light, from a terminal's answer to the background-colour query."""
    found = _REPLY.search(reply)
    if not found:
        return None
    red, green, blue = (int(part[:2].ljust(2, b"0"), 16) for part in found.groups())
    return "light" if 0.299 * red + 0.587 * green + 0.114 * blue > 140 else "dark"


def ask_terminal(timeout: float = 0.3) -> str | None:
    """Ask the terminal for its background. None when it does not answer.

    COLORFGBG is only a fallback: some terminals leave it stale.
    """
    if sys.platform != "win32" and sys.stdin.isatty() and sys.stdout.isatty():
        import termios
        import tty

        fd = sys.stdin.fileno()
        saved = termios.tcgetattr(fd)
        reply = b""
        try:
            tty.setcbreak(fd)
            sys.stdout.write("\x1b]11;?\x1b\\")
            sys.stdout.flush()
            deadline = time.monotonic() + timeout
            while not reply.endswith((b"\x07", b"\x1b\\")):
                left = deadline - time.monotonic()
                if left <= 0 or not select.select([fd], [], [], left)[0]:
                    break
                reply += os.read(fd, 64)
        finally:
            termios.tcsetattr(fd, termios.TCSADRAIN, saved)
        if (mode := mode_of(reply)) is not None:
            return mode
    background = os.environ.get("COLORFGBG", "").rsplit(";", 1)[-1]
    if background.isdigit():
        return "dark" if int(background) in (*range(7), 8) else "light"
    return None
