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
        "a", "b", "br", "canvas", "circle", "code", "div", "em", "g", "h1", "h2",
        "h3", "hr", "i", "img", "label", "li", "line", "path", "p",
        "polygon", "polyline", "rect", "select", "small", "span", "strong",
        "svg", "style", "script", "table", "tbody", "td", "textarea", "th",
        "thead", "tr", "ul", "button", "input",
    }
)
FORBIDDEN_WIDGET_PATTERNS = (
    (re.compile(r"<(?:iframe|form|object|embed|frame|frameset|base|meta)\b", re.I), "tag"),
    (re.compile(r"""(?:src|href|xlink:href)\s*=\s*["']?(?:https?:|//)""", re.I), "external"),
    (re.compile(r"\b(?:fetch|XMLHttpRequest|WebSocket|sendBeacon)\b", re.I), "network"),
    (re.compile(r"\b(?:localStorage|sessionStorage|indexedDB|document\.cookie)\b", re.I), "storage"),
    (re.compile(r"\b(?:parent|top)\s*\.", re.I), "parent access"),
)


def validate_widget_code(code: str) -> str | None:
    """Reject content that cannot be safely rendered in the widget sandbox."""
    if not code.strip():
        return "widget content is empty"
    if len(code.encode("utf-8")) > MAX_WIDGET_BYTES:
        return f"widget content exceeds {MAX_WIDGET_BYTES // 1024}KB"
    for pattern, reason in FORBIDDEN_WIDGET_PATTERNS:
        if pattern.search(code):
            return f"widget content contains forbidden {reason}"
    for tag in re.findall(r"</?([a-zA-Z][\w:-]*)", code):
        if tag.lower() not in ALLOWED_WIDGET_TAGS:
            return f"widget tag <{tag}> is not allowed"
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
            Field(description="Self-contained SVG or HTML fragment, no external resources."),
        ],
        title: Annotated[str, Field(description="Short title shown above the widget.")] = "widget",
    ) -> str:
        normalized = kind.strip().lower()
        if normalized not in {"svg", "html"}:
            return json.dumps({"error": "kind must be 'svg' or 'html'"})
        if normalized == "svg" and not re.search(r"<svg\b", code, re.I):
            return json.dumps({"error": "svg widgets require an <svg> root"})
        problem = validate_widget_code(code)
        if problem:
            return json.dumps({"error": problem})
        payload = {
            "octop_ui": {"renderer": "inline_widget", "version": 1},
            "data": {
                "kind": normalized,
                "title": title.strip()[:80] or "widget",
                "code": code,
            },
            "text": "",
        }
        return json.dumps(payload)

    return StructuredTool.from_function(
        func=show_widget,
        name=SHOW_WIDGET_TOOL,
        description=(
            "Render a small self-contained SVG or HTML visualization directly in chat. "
            "Prefer it whenever the user asks for an interactive calculator, mini-app, "
            "chart, diagram, timeline, comparison, or other visualization in the chat. "
            "For these requests, call show_widget instead of write_file; only write an "
            "HTML file when the user explicitly asks for a saved or downloadable file. "
            "The widget is ephemeral and is not persisted. "
            "Do not use external resources, network requests, storage, forms, or iframes."
        ),
    )


__all__ = [
    "MAX_WIDGET_BYTES",
    "SHOW_WIDGET_TOOL",
    "build_show_widget_tool",
    "validate_widget_code",
]
