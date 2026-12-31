"""The home-screen logo, drawn from fixed pixel grids adapted from the horizontal logo.

Each pixel is one flat colour: brand red for the mark, and white or dark ink
for ``Octop``. Half blocks put two pixels in one cell, so the edges stay on
the grid. A soft highlight sweeps across the red pixels after the logo settles.
When the full lockup does not fit, the home screen draws the wordmark alone.
"""

from __future__ import annotations

from rich.text import Text

from octop.code import theme

# Top colour, bottom colour, top alpha, bottom alpha.
_Cell = tuple[str, str, int, int]
_logo_cache: dict[tuple[str, str, str, str], tuple[tuple[_Cell, ...], ...]] = {}

_SHINE_DELAY = 1.1
_SHINE_PERIOD = 3.2
_SHINE_WIDTH = 5.0
_SHINE_STRENGTH = 0.45
_ROOM = 9

# A shared silhouette keeps both themes aligned. The red stem of the t
# and the separated strokes of the mark need a full pixel even at this size.
_MARK = (
    "      ####",
    "    ########",
    "  ############",
    "  ###############",
    " ####     ######",
    "####",
    "####        ##### ##",
    "###         ##",
    "###         #### # ##",
    "####        ##",
    "####        ##### ##",
    " ####     #####",
    "  #############",
    "  ############",
    "    ########",
    "      ####",
)
_WORD_ROWS = (
    "   oooo         ##",
    "  oooooo        ##",
    " oo    oo       oo",
    "oo      oo  ooo oooo   oooo    oooo",
    "oo      oo oooo oooo  oooooo  oooooo",
    "oo      oo oo   oo   oo    oo oo  oo",
    "oo      oo oo   oo   oo    oo oo  oo",
    " oo    oo  oo   oo   oo    oo oo  oo",
    "  oooooo   oooo oooo  oooooo  oooooo",
    "   oooo     ooo  ooo   oooo   ooooo",
    "                              oo",
    "                              oo",
)
WORD_COLS = max(map(len, _WORD_ROWS))
_WORD = tuple(row.ljust(WORD_COLS) for row in _WORD_ROWS)
_LOCKUP = tuple(
    mark.ljust(24) + word.ljust(WORD_COLS)
    for mark, word in zip(_MARK, ("", "", "", *_WORD, ""), strict=True)
)
LOGO_COLS = 24 + WORD_COLS


def logo_fit(width: int, height: int) -> tuple[int, int] | None:
    """Columns and rows of the logo that fits, or None when neither drawing fits."""
    lock_rows = len(_LOCKUP) // 2
    word_rows = len(_WORD) // 2
    if width >= LOGO_COLS and height >= lock_rows + _ROOM:
        return LOGO_COLS, lock_rows
    if width >= WORD_COLS and height >= word_rows + _ROOM:
        return WORD_COLS, word_rows
    return None


def splash_text(width: int, elapsed: float = 0.0, height: int | None = None) -> Text:
    """The home-screen logo, centred.

    ``elapsed`` is seconds since the home screen opened. The highlight waits, then
    sweeps the red pixels and leaves the wordmark ink and background alone.
    A missing ``height`` is treated as tall enough for the full lockup.
    """
    budget = 10_000 if height is None else height
    fit = logo_fit(width, budget)
    if fit is None:
        return Text()
    cols, _rows = fit
    cells = _logo("lockup" if cols == LOGO_COLS else "word")
    left = max(0, (width - cols) // 2)
    out = Text(no_wrap=True)
    for row, line in enumerate(cells):
        if row:
            out.append("\n")
        out.append(" " * left)
        for column, (top, bottom, top_alpha, bottom_alpha) in enumerate(line):
            glow = _glow(column, row, elapsed, cols)
            out.append(
                "▀",
                style=(f"{_lift(top, top_alpha, glow)} on {_lift(bottom, bottom_alpha, glow)}"),
            )
    return out


def _logo(kind: str) -> tuple[tuple[_Cell, ...], ...]:
    key = (theme.current.background, theme.current.logo, theme.current.text, kind)
    cached = _logo_cache.get(key)
    if cached is None:
        cached = _draw(kind)
        _logo_cache[key] = cached
    return cached


def _draw(kind: str) -> tuple[tuple[_Cell, ...], ...]:
    grid = _LOCKUP if kind == "lockup" else _WORD
    background = theme.current.background
    mark = theme.current.logo
    ink = "#f4f6f8" if theme.current.background == theme.DARK.background else theme.current.text
    cells: list[tuple[_Cell, ...]] = []
    for y in range(0, len(grid), 2):
        line: list[_Cell] = []
        for x in range(len(grid[0])):
            top = _ink(grid[y][x], mark, ink, background)
            bottom = _ink(grid[y + 1][x], mark, ink, background)
            line.append((top[0], bottom[0], top[1], bottom[1]))
        cells.append(tuple(line))
    return tuple(cells)


def _ink(pixel: str, mark: str, ink: str, background: str) -> tuple[str, int]:
    if pixel == "#":
        return mark, 255
    if pixel == "o":
        return ink, 255
    return background, 0


def _glow(column: int, row: int, elapsed: float, cols: int) -> float:
    if elapsed < _SHINE_DELAY:
        return 0.0
    span = cols + 16
    shine_at = ((elapsed - _SHINE_DELAY) % _SHINE_PERIOD) / _SHINE_PERIOD * span - 8
    return max(0.0, 1.0 - abs(column - shine_at + row) / _SHINE_WIDTH)


def _lift(color: str, alpha: int, glow: float) -> str:
    if glow <= 0 or alpha < 40 or not _reddish(color):
        return color
    return _mix(color, theme.current.logo_shine, glow * (alpha / 255) * _SHINE_STRENGTH)


def _reddish(color: str) -> bool:
    red, green, blue = bytes.fromhex(color[1:])
    return red > green + 24 and red > blue + 24


def _mix(start: str, end: str, amount: float) -> str:
    left = bytes.fromhex(start[1:])
    right = bytes.fromhex(end[1:])
    mixed = (round(left[index] + (right[index] - left[index]) * amount) for index in range(3))
    return "#" + "".join(f"{channel:02x}" for channel in mixed)
