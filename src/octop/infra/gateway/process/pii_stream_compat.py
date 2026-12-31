"""Restore LangGraph v2 streaming under ``PIIMiddleware(apply_to_output=True)``.

LangChain >= 1.7 tags ``PIIMiddleware.awrap_model_call`` with ``TAG_NOSTREAM``
via ``_hidden_from_stream()`` whenever ``apply_to_output=True`` because its
built-in ``_PIIStreamTransformer`` only runs on deprecated ``stream_events``
(v3).  ``octop-harness`` uses ``astream(stream_mode=["values", "updates",
"messages", "custom"], version="v2")``, so ``TAG_NOSTREAM`` suppresses every
``token``, ``reasoning``, and ``tool_call_chunk`` event on the wire.

This compat layer:
1. Extracts the active ``PIIMiddleware`` redaction rules already attached to
   the compiled graph's ``stream_transformers``.
2. When rules are present, wraps ``LangGraphProtocol.stream`` /
   ``resume_stream`` with a v2 sliding-buffer redactor over ``token``,
   ``reasoning``, and ``tool_call_chunk.args`` and scopes a ``ContextVar``
   around ``anext`` so ``_hidden_from_stream()`` becomes a no-op while v2
   stream redaction is active.  State-level redaction in ``PIIMiddleware``
   remains untouched.
"""

from __future__ import annotations

import functools
import re
from collections.abc import AsyncGenerator, AsyncIterator, Callable, Iterator, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any

from langchain.agents.middleware._redaction import apply_strategy
from octop_harness.middleware.pii import detect_pii

_DEFAULT_STREAM_LOOKBACK = 128
_MAX_HARNESS_PREFIX_HOLD = 512

_BOUNDARY_EVENT_TYPES = frozenset(
    {
        "state_update",
        "state_snapshot",
        "tool_result",
        "hitl_required",
        "turn.retrying",
    }
)

# Tail-anchored candidate / still-growing patterns matching every detector in
# ``octop_harness.middleware.pii.detect_pii``.  Ordinary prose does not match
# any of these, so non-sensitive text streams with zero buffering lag while
# partial secrets and phone/ID numbers are held until terminated or flushed.
_HARNESS_TAIL_CANDIDATES: tuple[re.Pattern[str], ...] = (
    # ``sk-`` / ``sk-proj-`` / ``sk-ant-`` (no word boundary in detect_pii).
    re.compile(r"(?:sk-[A-Za-z0-9_-]*|sk|s)\Z"),
    # ``AKIA...`` / ``ASIA...`` / ``AIza...`` (word-boundary anchored).
    re.compile(
        r"(?<![A-Za-z0-9_])"
        r"A(?:K(?:I(?:A[0-9A-Z]*)?)?|S(?:I(?:A[0-9A-Z]*)?)?|I(?:z(?:a[0-9A-Za-z_-]*)?)?)?\Z"
    ),
    # ``hf_...`` (word-boundary anchored).
    re.compile(r"(?<![A-Za-z0-9_])h(?:f(?:_[A-Za-z0-9]*)?)?\Z"),
    # Generic assignment: ``api_key`` / ``secret_key`` / ``access_token`` + value.
    re.compile(
        r"(?:api[_\s-]?key|secret[_\s-]?key|access[_\s-]?token)"
        r"(?:\s*(?:[=:]\s*['\"]?[A-Za-z0-9_\-+/=]*)?)?\Z",
        re.IGNORECASE,
    ),
    # Partial keyword prefixes for generic assignments (so ``api_`` + ``key=...``
    # stays together in the buffer across chunk boundaries).
    re.compile(
        r"(?:a(?:p(?:i(?:[_\s-](?:k(?:e)?)?|k(?:e)?)?)?"
        r"|c(?:c(?:e(?:s(?:s(?:[_\s-](?:t(?:o(?:k(?:e)?)?)?)?|t(?:o(?:k(?:e)?)?)?)?)?)?)?)?)?"
        r"|s(?:e(?:c(?:r(?:e(?:t(?:[_\s-](?:k(?:e)?)?|k(?:e)?)?)?)?)?)?)?)\Z",
        re.IGNORECASE,
    ),
    # Mainland China mobile phone with optional ``+86`` / ``0086`` prefix.
    re.compile(
        r"(?<![A-Za-z\d_])"
        r"(?:\+(?:8(?:6(?:[ -]?(?:1\d{0,10})?)?)?)?"
        r"|0(?:0(?:8(?:6(?:[ -]?(?:1\d{0,10})?)?)?)?)?)\Z"
    ),
    # Mainland China mobile phone (11 digits) or 18-char resident ID.
    re.compile(r"(?<![A-Za-z\d_])[1-9]\d{0,16}[0-9Xx]?\Z"),
)

_v2_stream_pii_active: ContextVar[bool] = ContextVar("_v2_stream_pii_active", default=False)
_INSTALLED = False


def is_v2_stream_pii_active() -> bool:
    """Return True while ``LangGraphProtocol`` is stepping a redacted v2 stream."""
    return _v2_stream_pii_active.get()


def _is_harness_pii_rule(rule: Any) -> bool:
    detector = getattr(rule, "detector", None)
    if detector is detect_pii:
        return True
    closure = getattr(detector, "__closure__", None) or ()
    for cell in closure:
        try:
            if cell.cell_contents is detect_pii:
                return True
        except ValueError:
            continue
    return False


def _apply_rule(rule: Any, text: str) -> str:
    if not text:
        return text
    apply_fn = getattr(rule, "apply", None)
    if callable(apply_fn):
        updated, _ = apply_fn(text)
        return str(updated)
    detector = rule.detector
    matches = detector(text)
    if not matches:
        return text
    return apply_strategy(text, matches, rule.strategy)


def _is_ascii_word_char(ch: str) -> bool:
    return ch == "_" or ("0" <= ch <= "9") or ("A" <= ch <= "Z") or ("a" <= ch <= "z")


def _harness_pii_safe_emit_end(text: str) -> int:
    """Return the index up to which ``text`` cannot grow into a ``detect_pii`` match."""
    if not text:
        return 0
    window_start = max(0, len(text) - _MAX_HARNESS_PREFIX_HOLD)
    # Include one preceding char when available so negative lookbehinds
    # (``(?<![A-Za-z0-9_])``) see the true character before ``window_start``.
    scan_start = max(0, window_start - 1)
    window = text[scan_start:]
    earliest = len(text)
    for pattern in _HARNESS_TAIL_CANDIDATES:
        match = pattern.search(window)
        if match is None:
            continue
        candidate = scan_start + match.start()
        if candidate < earliest:
            earliest = candidate
    # Never split in the middle of an ASCII identifier/number token, or slicing
    # would fabricate a word boundary (e.g. ``13812345678`` + ``a``).
    if 0 < earliest < len(text) and _is_ascii_word_char(text[earliest]):
        while earliest > 0 and _is_ascii_word_char(text[earliest - 1]):
            earliest -= 1
    return earliest


def extract_pii_rules(graph: Any) -> tuple[Any, ...]:
    """Extract ``PIIMiddleware`` redaction rules from a compiled LangGraph graph."""
    rules: list[Any] = []
    seen_graph_ids: set[int] = set()
    seen_rule_ids: set[int] = set()
    current = graph
    while current is not None and id(current) not in seen_graph_ids:
        seen_graph_ids.add(id(current))
        transformers = getattr(current, "stream_transformers", None)
        if transformers:
            for factory in transformers:
                if not isinstance(factory, functools.partial):
                    continue
                func_name = getattr(factory.func, "__name__", "")
                if func_name != "_PIIStreamTransformer":
                    continue
                rule = (factory.keywords or {}).get("rule")
                if (
                    rule is not None
                    and callable(getattr(rule, "detector", None))
                    and isinstance(getattr(rule, "strategy", None), str)
                    and id(rule) not in seen_rule_ids
                ):
                    seen_rule_ids.add(id(rule))
                    rules.append(rule)
        current = getattr(current, "bound", None)
    return tuple(rules)


class V2StreamPIIRedactor:
    """Sliding-buffer PII redactor for ``LangGraphProtocol`` v2 stream events."""

    def __init__(
        self,
        rules: Sequence[Any],
        *,
        lookback: int = _DEFAULT_STREAM_LOOKBACK,
    ) -> None:
        self._rules = tuple(rules)
        self._lookback = max(1, lookback)
        self._all_harness_rules = bool(self._rules) and all(
            _is_harness_pii_rule(rule) for rule in self._rules
        )
        self._text_buf: dict[tuple[str, str], str] = {}
        self._tool_buf: dict[tuple[str, Any], str] = {}

    def _redact_all(self, text: str) -> str:
        updated = text
        for rule in self._rules:
            updated = _apply_rule(rule, updated)
        return updated

    def _check_block_rules(self, text: str) -> None:
        for rule in self._rules:
            if getattr(rule, "strategy", None) == "block":
                _apply_rule(rule, text)

    def _split_buffer(self, buf: str) -> tuple[str, str]:
        if not buf:
            return "", ""
        self._check_block_rules(buf)
        if not self._all_harness_rules:
            redacted = self._redact_all(buf)
            emit_end = max(0, len(redacted) - self._lookback)
            return redacted[:emit_end], redacted[emit_end:]

        hold_start = _harness_pii_safe_emit_end(buf)
        if len(buf) - hold_start > _MAX_HARNESS_PREFIX_HOLD:
            redacted = self._redact_all(buf)
            emit_end = max(0, len(redacted) - self._lookback)
            return redacted[:emit_end], redacted[emit_end:]
        if hold_start <= 0:
            return "", buf
        safe_prefix = self._redact_all(buf[:hold_start])
        return safe_prefix, buf[hold_start:]

    def _flush_text_except(self, keep_key: tuple[str, str] | None) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for key in list(self._text_buf):
            if key == keep_key:
                continue
            buf = self._text_buf.pop(key)
            if not buf:
                continue
            flushed = self._redact_all(buf)
            if flushed:
                event_type, node = key
                out.append({"type": event_type, "content": flushed, "node": node})
        return out

    def _flush_tools(self) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for key in list(self._tool_buf):
            buf = self._tool_buf.pop(key)
            if not buf:
                continue
            flushed = self._redact_all(buf)
            if flushed:
                node, index = key
                out.append(
                    {
                        "type": "tool_call_chunk",
                        "id": "",
                        "name": "",
                        "args": flushed,
                        "index": index,
                        "node": node,
                    }
                )
        return out

    def flush_all(self) -> list[dict[str, Any]]:
        """Flush all pending text, reasoning, and tool-argument buffers."""
        return [*self._flush_text_except(None), *self._flush_tools()]

    def process(self, event: dict[str, Any]) -> list[dict[str, Any]]:
        """Consume one projected ``LangGraphProtocol`` event and emit redacted events."""
        etype = event.get("type")
        if etype in ("token", "reasoning"):
            content = event.get("content")
            if not isinstance(content, str) or not content:
                return [event]
            node = str(event.get("node") or "")
            key = (str(etype), node)
            out = [*self._flush_text_except(key), *self._flush_tools()]
            combined = self._text_buf.get(key, "") + content
            safe, held = self._split_buffer(combined)
            if held:
                self._text_buf[key] = held
            else:
                self._text_buf.pop(key, None)
            if safe:
                out.append({**event, "content": safe})
            return out

        if etype == "tool_call_chunk":
            out = self._flush_text_except(None)
            node = str(event.get("node") or "")
            index = event.get("index", 0)
            key = (node, index)
            args = event.get("args")
            has_header = bool(event.get("id") or event.get("name"))
            if isinstance(args, str) and args:
                combined = self._tool_buf.get(key, "") + args
                safe, held = self._split_buffer(combined)
                if held:
                    self._tool_buf[key] = held
                else:
                    self._tool_buf.pop(key, None)
                if safe or has_header:
                    out.append({**event, "args": safe})
            elif has_header:
                out.append(event)
            return out

        if etype in _BOUNDARY_EVENT_TYPES:
            return [*self.flush_all(), event]

        return [event]


async def _drive_redacted_stream(
    raw_stream: AsyncIterator[dict[str, Any]],
    redactor: V2StreamPIIRedactor,
) -> AsyncGenerator[dict[str, Any], None]:
    """Step *raw_stream* with v2 PII streaming active and redact projected events."""
    try:
        while True:
            token = _v2_stream_pii_active.set(True)
            try:
                event = await anext(raw_stream)
            except StopAsyncIteration:
                break
            finally:
                _v2_stream_pii_active.reset(token)
            for out in redactor.process(event):
                yield out
    finally:
        aclose = getattr(raw_stream, "aclose", None)
        if callable(aclose):
            await aclose()
    for out in redactor.flush_all():
        yield out


def patch_pii_hidden_from_stream(pii_module: Any) -> bool:
    """Wrap ``pii_module._hidden_from_stream`` so v2 streams are not tagged ``TAG_NOSTREAM``."""
    original: Callable[[], Any] | None = getattr(pii_module, "_hidden_from_stream", None)
    if not callable(original):
        return False
    if getattr(original, "_octop_v2_pii_patched", False):
        return True

    @contextmanager
    def _v2_aware_hidden_from_stream() -> Iterator[None]:
        if _v2_stream_pii_active.get():
            yield
            return
        with original():
            yield

    _v2_aware_hidden_from_stream._octop_v2_pii_patched = True  # type: ignore[attr-defined]
    pii_module._hidden_from_stream = _v2_aware_hidden_from_stream
    return True


def install_harness_pii_stream_compat() -> None:
    """Patch LangChain PII stream hiding and LangGraphProtocol v2 streaming."""
    global _INSTALLED
    if _INSTALLED:
        return
    import langchain.agents.middleware.pii as pii_module
    from octop_harness.protocols.langgraph import LangGraphProtocol

    patch_pii_hidden_from_stream(pii_module)

    orig_stream = LangGraphProtocol.stream
    orig_resume_stream = LangGraphProtocol.resume_stream

    async def _stream(
        self: Any,
        messages: list[Any],
        config: dict[str, Any],
        **kwargs: Any,
    ) -> AsyncGenerator[dict[str, Any], None]:
        rules = extract_pii_rules(getattr(self, "_graph", None))
        raw = orig_stream(self, messages, config, **kwargs)
        if not rules:
            try:
                async for event in raw:
                    yield event
            finally:
                aclose = getattr(raw, "aclose", None)
                if callable(aclose):
                    await aclose()
            return
        async for event in _drive_redacted_stream(raw, V2StreamPIIRedactor(rules)):
            yield event

    async def _resume_stream(
        self: Any,
        thread_id: str,
        decisions: list[dict[str, Any]],
        config: dict[str, Any],
        **kwargs: Any,
    ) -> AsyncGenerator[dict[str, Any], None]:
        rules = extract_pii_rules(getattr(self, "_graph", None))
        raw = orig_resume_stream(self, thread_id, decisions, config, **kwargs)
        if not rules:
            try:
                async for event in raw:
                    yield event
            finally:
                aclose = getattr(raw, "aclose", None)
                if callable(aclose):
                    await aclose()
            return
        async for event in _drive_redacted_stream(raw, V2StreamPIIRedactor(rules)):
            yield event

    LangGraphProtocol.stream = _stream  # type: ignore[method-assign]
    LangGraphProtocol.resume_stream = _resume_stream  # type: ignore[method-assign]
    _INSTALLED = True


__all__ = [
    "V2StreamPIIRedactor",
    "extract_pii_rules",
    "install_harness_pii_stream_compat",
    "is_v2_stream_pii_active",
    "patch_pii_hidden_from_stream",
]
