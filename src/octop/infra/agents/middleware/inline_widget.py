"""Teach every agent when to use the inline widget tool.

The tool is available to every agent, but a tool description alone is easy for
file-oriented agents to overlook.  Injecting this short, request-scoped guide
keeps the behavior consistent without writing another system message into the
conversation checkpoint.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

from langchain.agents.middleware import AgentMiddleware, ModelRequest, ModelResponse
from langchain_core.messages import SystemMessage

INLINE_WIDGET_MARKER = "INLINE WIDGET GUIDANCE"
INLINE_WIDGET_INSTRUCTIONS = f"""## {INLINE_WIDGET_MARKER}
The chat can render self-contained HTML and SVG inline.

For requests to draw, show, visualize, or build an interactive calculator,
mini-app, chart, diagram, timeline, comparison, or UI demo, use
`show_widget` with `kind="svg"` or `kind="html"`. For HTML, pass a fragment
only: do not include `<!doctype>`, `<html>`, `<head>`, `<body>`, `<meta>`, or
`<title>` wrappers. Do not use `write_file` to create an HTML, SVG, PNG, or
other image file for the visual unless the user explicitly asks for a saved or
downloadable file. Do not claim that chat cannot render HTML. Follow a
successful widget call with a short explanation.

The widget must be self-contained: no external URLs, network requests,
storage, forms, frames, or parent/top access. If the tool returns a validation
error, fix the code and call `show_widget` again.
"""


def _with_inline_widget_guidance(request: ModelRequest[Any]) -> ModelRequest[Any]:
    blocks: list[Any] = (
        list(request.system_message.content_blocks) if request.system_message else []
    )
    if any(INLINE_WIDGET_MARKER in str(block) for block in blocks):
        return request
    text = f"\n\n{INLINE_WIDGET_INSTRUCTIONS}" if blocks else INLINE_WIDGET_INSTRUCTIONS
    blocks.append({"type": "text", "text": text})
    return request.override(system_message=SystemMessage(content_blocks=blocks))


class InlineWidgetMiddleware(AgentMiddleware[Any, Any]):
    """Append inline-widget guidance at model-call time."""

    def wrap_model_call(
        self,
        request: ModelRequest[Any],
        handler: Callable[[ModelRequest[Any]], ModelResponse[Any]],
    ) -> ModelResponse[Any]:
        return handler(_with_inline_widget_guidance(request))

    async def awrap_model_call(
        self,
        request: ModelRequest[Any],
        handler: Callable[[ModelRequest[Any]], Awaitable[ModelResponse[Any]]],
    ) -> ModelResponse[Any]:
        return await handler(_with_inline_widget_guidance(request))


__all__ = [
    "INLINE_WIDGET_INSTRUCTIONS",
    "INLINE_WIDGET_MARKER",
    "InlineWidgetMiddleware",
    "_with_inline_widget_guidance",
]
