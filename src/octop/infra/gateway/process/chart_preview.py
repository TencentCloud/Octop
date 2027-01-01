"""Rasterize numeric A2UI charts locally. No HTML, browser or remote assets."""

from __future__ import annotations

import base64
import io
import math
import sys
from functools import lru_cache

from octop_gateway.models import ImageContent
from PIL import Image, ImageDraw, ImageFont

from octop.infra.gateway.process.interactive_views import Chart


@lru_cache(maxsize=1)
def _cjk_font() -> ImageFont.FreeTypeFont | None:
    # Use an installed font only. The source cannot select a file or URL.
    names = {
        "darwin": ("Hiragino Sans GB.ttc", "PingFang.ttc"),
        "win32": ("msyh.ttc", "simsun.ttc"),
    }.get(sys.platform, ("NotoSansCJK-Regular.ttc", "wqy-zenhei.ttc"))
    for name in names:
        try:
            return ImageFont.truetype(name, 21)
        except OSError:
            continue
    return None


def _ticks(low: float, high: float) -> list[float]:
    """Round outwards to readable axis marks without rounding observations."""
    if low == high:
        return [low]
    unit = (high - low) / 4
    if not math.isfinite(unit) or unit < sys.float_info.min:
        return [low, high]
    scale = 10.0 ** math.floor(math.log10(unit))
    size = min((scale * n for n in (1, 2, 2.5, 5, 10)), key=lambda n: abs(n - unit))
    first, last = math.floor(low / size), math.ceil(high / size)
    ticks = [n * size for n in range(first, last + 1)]
    if not all(math.isfinite(n) for n in ticks) or ticks[0] == ticks[-1]:
        return [low, high]
    return ticks


def chart_preview(chart: Chart) -> ImageContent:
    image = Image.new("RGB", (960, 480), "#ffffff")
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=22)
    label_font = font if chart.label.isascii() else _cjk_font()
    if label_font:
        title = chart.label
        while title and label_font.getlength(title) > 555:
            title = title[:-1]
        if title != chart.label:
            title += "…"
        draw.rounded_rectangle((33, 19, 39, 43), radius=3, fill="#2563eb")
        draw.text((52, 32), title, fill="#0f172a", font=label_font, anchor="lm")
    last_label, last_value = chart.points[-1]
    if last_label and last_value is not None:
        last_font = font if last_label.isascii() else _cjk_font()
        end = f"{last_label}   {last_value:,.6g}"
        if last_font and last_font.getlength(end) < 262:
            draw.text((910, 32), end, fill="#1d4ed8", font=last_font, anchor="rm")
    values = [v for _, v in chart.points if v is not None]
    low, high = min(values), max(values)
    if chart.kind == "bar":
        low, high = min(low, 0), max(high, 0)
    ticks = _ticks(low, high)
    low, high = ticks[0], ticks[-1]
    step = 740 / len(chart.points)

    def y(v: float) -> int:
        if low == high:
            return 409 if chart.kind == "bar" else 240
        if not math.isfinite(high - low):
            return round(409 - (v / 2 - low / 2) / (high / 2 - low / 2) * 324)
        return round(409 - (v - low) / (high - low) * 324)

    for v in ticks:
        draw.line((160, y(v), 900, y(v)), fill="#e2e8f0", width=2)
        draw.text((145, y(v)), f"{v:,.5g}", fill="#475569", font=font, anchor="rm")
    if chart.kind == "bar":
        draw.line((160, y(0), 900, y(0)), fill="#94a3b8", width=2)

    previous = None
    tick_indices = {round((len(chart.points) - 1) * j / 4) for j in range(5)}
    for i, (label, value) in enumerate(chart.points):
        x = round(160 + step * (i + 0.5))
        if i in tick_indices:
            tick_font = font if label.isascii() else _cjk_font()
            if not tick_font or not label or tick_font.getlength(label) > 132:
                label, tick_font = str(i + 1), font
            draw.text((min(888, x), 445), label, fill="#475569", font=tick_font, anchor="mm")
        if value is None or (chart.kind == "bar" and value == 0):
            previous = None
            continue
        pos = y(value)
        color = "#2563eb" if value >= 0 or chart.kind == "line" else "#bd4b2a"
        if chart.kind == "bar":
            half = min(50, round(step * 0.33))
            draw.rounded_rectangle(
                (x - half, min(pos, y(0)), x + half, max(pos, y(0))),
                radius=min(half, 4),
                fill=color,
            )
        else:
            if previous is not None:
                draw.line([previous, (x, pos)], fill=color, width=5)
            radius = 5 if len(chart.points) <= 32 else 2
            draw.ellipse((x - radius, pos - radius, x + radius, pos + radius), fill=color)
            previous = (x, pos)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return ImageContent(
        data=base64.b64encode(buffer.getvalue()).decode("ascii"),
        mime_type="image/png",
        width=image.width,
        height=image.height,
        alt_text=chart.label,
    )
