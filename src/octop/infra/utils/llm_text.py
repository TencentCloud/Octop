"""Shared helpers for one-shot LangChain LLM calls.

Used by chat polish, proactive care (memory), and SkillHub expert
manifest generation so text extraction and invoke timing stay consistent.
"""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any

_THINKING_RE = re.compile(
    r"<(?:think|thinking)>[\s\S]*?</(?:think|thinking)>\s*",
    re.IGNORECASE,
)
_THINKING_CAPTURE_RE = re.compile(
    r"<(?:think|thinking)>([\s\S]*?)</(?:think|thinking)>\s*",
    re.IGNORECASE,
)
_THINKING_OPEN_RE = re.compile(r"<(?:think|thinking)>", re.IGNORECASE)
_THINKING_CLOSE_RE = re.compile(r"</(?:think|thinking)>", re.IGNORECASE)

DEFAULT_THINKING_TEMPLATE = "💭 Thinking: {content}"


def strip_thinking(text: str) -> str:
    """Remove tagged or malformed thinking prefixes from model output.

    Some OpenAI-compatible model routers return reasoning in ordinary
    ``content`` and only emit the closing ``</think>`` marker.  Treat a
    closing marker that appears before any opening marker as the boundary
    between the hidden prefix and the user-visible answer.
    """
    cleaned = _THINKING_RE.sub("", text)

    while True:
        close_match = _THINKING_CLOSE_RE.search(cleaned)
        if close_match is None:
            break
        open_match = _THINKING_OPEN_RE.search(cleaned)
        if open_match is not None and open_match.start() < close_match.start():
            break
        cleaned = cleaned[close_match.end() :]

    open_match = _THINKING_OPEN_RE.search(cleaned)
    if open_match is not None:
        cleaned = cleaned[: open_match.start()]
    return cleaned.strip()


def prepare_channel_text(
    text: str,
    *,
    show_thinking: bool = False,
    thinking_template: str = DEFAULT_THINKING_TEMPLATE,
) -> str:
    """Format or strip embedded thinking tags for IM channel delivery.

    Mirrors octop-gateway ``BaseChannel._clean_output`` but also handles
    ``<thinking>`` tags and orphan closing markers. Used for both inbound
    reply cleaning and proactive ``push_text`` (team wrap-up, cron, …).
    """
    if not text:
        return ""
    if not show_thinking:
        return strip_thinking(text)

    def _format_block(match: re.Match[str]) -> str:
        content = match.group(1).strip()
        if not content:
            return ""
        try:
            formatted = thinking_template.format(content=content)
        except (KeyError, IndexError, ValueError):
            formatted = f"{content}"
        return f"{formatted}\n\n"

    formatted = _THINKING_CAPTURE_RE.sub(_format_block, text)
    # Drop malformed leftovers so raw tags never reach the user.
    return strip_thinking(formatted)


def llm_text_content(result: Any) -> str:
    """Extract plain text from a LangChain ``ainvoke`` result.

    Skips thinking/reasoning content blocks and strips ``<think>`` tags
    so callers get the user-visible response only.
    """
    content = getattr(result, "content", result)
    if isinstance(content, str):
        return strip_thinking(content)
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, dict):
                block_type = str(block.get("type") or "").lower()
                if block_type in ("thinking", "reasoning"):
                    continue
                if block_type == "text":
                    parts.append(str(block.get("text") or ""))
                else:
                    text = block.get("text") or block.get("content")
                    if text:
                        parts.append(str(text))
            elif isinstance(block, str):
                parts.append(block)
        return strip_thinking("".join(parts))
    return strip_thinking(str(content or ""))


async def ainvoke_text_with_message(
    llm: Any,
    messages: list[Any],
    *,
    timeout: float | None = 30.0,
) -> tuple[str, Any]:
    """Invoke *llm* with *messages* and return ``(stripped_text, raw_message)``."""
    coro = llm.ainvoke(messages)
    if timeout is None:
        result = await coro
    else:
        result = await asyncio.wait_for(coro, timeout=timeout)
    return llm_text_content(result), result


async def ainvoke_text(
    llm: Any,
    messages: list[Any],
    *,
    timeout: float | None = 30.0,
) -> str:
    """Invoke *llm* with *messages* and return stripped plain text.

    When *timeout* is set, wraps ``ainvoke`` in ``asyncio.wait_for``
    (same pattern as chat polish). Pass ``timeout=None`` to wait unbound.
    """
    text, _raw = await ainvoke_text_with_message(llm, messages, timeout=timeout)
    return text


def _next_non_space(text: str, start: int) -> int:
    idx = start
    n = len(text)
    while idx < n and text[idx].isspace():
        idx += 1
    return idx


def _is_likely_json_value_start(ch: str | None) -> bool:
    return ch is not None and len(ch) > 0 and (ch in '"[]{}tfn-' or ch.isdigit())


def repair_unescaped_json_quotes(text: str) -> str:
    """Escape unescaped inner double quotes inside JSON string values."""
    stack: list[str] = []
    in_string = False
    is_key_string = False
    expecting_key = False
    out: list[str] = []
    i = 0
    n = len(text)

    while i < n:
        ch = text[i]
        if in_string:
            if ch == "\\":
                out.append(ch)
                if i + 1 < n:
                    out.append(text[i + 1])
                    i += 2
                    continue
                i += 1
                continue
            if ch == '"':
                next_idx = _next_non_space(text, i + 1)
                next_ch = text[next_idx] if next_idx < n else None
                if is_key_string:
                    closes = next_ch == ":"
                elif next_ch is None or next_ch in "}]":
                    closes = True
                elif next_ch == ",":
                    after_comma = _next_non_space(text, next_idx + 1)
                    closes = _is_likely_json_value_start(
                        text[after_comma] if after_comma < n else None
                    )
                else:
                    closes = False
                if closes:
                    in_string = False
                    out.append('"')
                else:
                    out.append('\\"')
                i += 1
                continue
            out.append(ch)
            i += 1
            continue

        if ch == '"':
            in_string = True
            is_key_string = bool(stack and stack[-1] == "{" and expecting_key)
            out.append(ch)
        elif ch == "{":
            stack.append("{")
            expecting_key = True
            out.append(ch)
        elif ch == "[":
            stack.append("[")
            expecting_key = False
            out.append(ch)
        elif ch in "}]":
            if stack:
                stack.pop()
            expecting_key = False
            out.append(ch)
        elif ch == ":":
            expecting_key = False
            out.append(ch)
        elif ch == ",":
            expecting_key = bool(stack and stack[-1] == "{")
            out.append(ch)
        else:
            out.append(ch)
        i += 1

    return "".join(out)


def loads_llm_json(raw: str) -> Any:
    """Parse JSON from model tool args, repairing unescaped inner quotes if needed."""
    text = raw.strip()
    try:
        return json.loads(text)
    except ValueError:
        return json.loads(repair_unescaped_json_quotes(text))
