"""Built-in tool for rendering small, self-contained visualizations in chat."""

from __future__ import annotations

import json
import re
from typing import Annotated

from langchain_core.tools import StructuredTool
from pydantic import Field

SHOW_WIDGET_TOOL = "show_widget"
MAX_WIDGET_BYTES = 50 * 1024
ALLOWED_WIDGET_TAGS = frozenset(
    {
        "a",
        "b",
        "br",
        "canvas",
        "circle",
        "code",
        "defs",
        "desc",
        "div",
        "em",
        "ellipse",
        "figure",
        "figcaption",
        "g",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "hr",
        "i",
        "img",
        "label",
        "li",
        "line",
        "lineargradient",
        "marker",
        "mask",
        "main",
        "nav",
        "ol",
        "option",
        "path",
        "p",
        "polygon",
        "polyline",
        "pre",
        "radialgradient",
        "rect",
        "section",
        "select",
        "small",
        "stop",
        "span",
        "strong",
        "svg",
        "style",
        "script",
        "summary",
        "sub",
        "sup",
        "table",
        "tbody",
        "td",
        "textarea",
        "th",
        "thead",
        "tr",
        "tspan",
        "u",
        "ul",
        "button",
        "input",
        "use",
    }
)
FORBIDDEN_WIDGET_PATTERNS = (
    (re.compile(r"<script[^>]*\bsrc\s*=", re.I), "external script"),
    (re.compile(r"<(?:iframe|form|object|embed|frame|frameset|base|meta)\b", re.I), "tag"),
    (re.compile(r"""(?:src|href|xlink:href)\s*=\s*["']?(?:https?:)?//""", re.I), "external"),
    (re.compile(r"@import\b", re.I), "stylesheet import"),
    (re.compile(r"<link\b", re.I), "link tag"),
    (
        re.compile(r"\b(?:fetch|XMLHttpRequest|WebSocket|navigator\s*\.\s*sendBeacon)\b", re.I),
        "network",
    ),
    (
        re.compile(r"\b(?:localStorage|sessionStorage|indexedDB|document\.cookie)\b", re.I),
        "storage",
    ),
    (re.compile(r"\b(?:window\s*\.\s*)?(?:parent|top)\s*\.", re.I), "parent access"),
)


def validate_widget_code(code: str) -> str | None:
    """Reject content that cannot be safely rendered in the widget sandbox."""
    if not code.strip():
        return "widget content is empty"
    if len(code.encode("utf-8")) > MAX_WIDGET_BYTES:
        return f"widget content exceeds {MAX_WIDGET_BYTES // 1024}KB"
    for pattern, reason in FORBIDDEN_WIDGET_PATTERNS:
        match = pattern.search(code)
        if match:
            if reason == "tag":
                tag = re.search(r"<\s*([a-zA-Z][\w:-]*)", match.group())
                if tag:
                    return f"widget tag <{tag.group(1)}> is not allowed"
            return f"widget content contains forbidden {reason}"
    for tag in re.findall(r"</?([a-zA-Z][\w:-]*)", code):
        if tag.lower() not in ALLOWED_WIDGET_TAGS:
            return (
                f"widget tag <{tag}> is not allowed; pass an HTML fragment "
                "without document wrappers"
            )
    return None


def build_show_widget_tool() -> StructuredTool:
    """Build the built-in show_widget tool."""

    def show_widget(
        kind: Annotated[
            str,
            Field(description="Use 'svg' for diagrams or 'html' for small visual demos."),
        ],
        code: Annotated[
            str,
            Field(
                description=(
                    "Self-contained SVG or HTML fragment (no <!doctype>, <html>, <head>, "
                    "<body>, <meta> or <title> wrappers), <=50KB. Use explicit colors; "
                    "no external resources, external scripts, forms, iframes, storage or network."
                )
            ),
        ],
        title: Annotated[str, Field(description="Short title shown above the widget.")] = "widget",
        loading: Annotated[
            list[str] | None,
            Field(description="Optional short status phrases for the loading state."),
        ] = None,
    ) -> str:
        normalized = kind.strip().lower()
        if normalized not in {"svg", "html"}:
            return json.dumps({"error": "kind must be 'svg' or 'html'"}, ensure_ascii=False)
        if normalized == "svg" and not re.search(r"<svg\b", code, re.I):
            return json.dumps(
                {"error": "kind='svg' requires an <svg> root element"}, ensure_ascii=False
            )
        problem = validate_widget_code(code)
        if problem:
            return json.dumps({"error": problem}, ensure_ascii=False)
        safe_title = title.strip()[:80] or "widget"
        payload = {
            "octop_ui": {"renderer": "inline_widget", "version": 1},
            "data": {
                "kind": normalized,
                "title": safe_title,
                "code": code,
                "loading": [str(item) for item in (loading or [])][:4],
            },
            "text": f"Rendered inline widget: {safe_title}",
        }
        return json.dumps(payload, ensure_ascii=False)

    return StructuredTool.from_function(
        func=show_widget,
        name=SHOW_WIDGET_TOOL,
        description=(
            "Render a self-contained SVG or HTML visualization as an inline card in chat. "
            "Prefer it for interactive calculators, mini-apps, charts, diagrams, timelines, "
            "comparisons, and UI demos. Do not write Python or image/HTML files for the "
            "visual unless the user explicitly asks for a saved or downloadable file. "
            "The widget is ephemeral. Do not use external resources, network requests, "
            "storage, forms, or iframes."
        ),
    )


__all__ = [
    "MAX_WIDGET_BYTES",
    "SHOW_WIDGET_TOOL",
    "build_show_widget_tool",
    "validate_widget_code",
]
