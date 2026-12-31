"""``stream_errors.*`` — user-facing guidance for chat / IM model failures."""

from __future__ import annotations

import re
import sqlite3

from langchain_core.exceptions import ModelAuthenticationError, ModelPermissionDeniedError

from octop.i18n.loader import lookup, tr
from octop.infra.utils.locale import Locale

# Keep in sync with octop_harness.messages.MODEL_RETRY_FAILURE_MARK.
# Defined locally so Octop still imports on older harness wheels.
MODEL_RETRY_FAILURE_MARK = "[model_call_failed]"

_PREFIX = "octop:"

STREAM_STALL = f"{_PREFIX}stream_errors.stream_stall"
RATE_LIMIT = f"{_PREFIX}stream_errors.rate_limit"
AUTH = f"{_PREFIX}stream_errors.auth"
MODEL_NOT_AUTHORIZED = f"{_PREFIX}stream_errors.model_not_authorized"

# 403002「当前 API Key 无权访问模型 X」和 401「Key 无效」是两回事：
# 前者换模型或加权限即可，后者要换 Key。混在一起会把用户引向错误的方向。
_MODEL_SCOPE_RE = re.compile(r"not authorized to access model ([A-Za-z0-9._:-]+)", re.IGNORECASE)
INSUFFICIENT_BALANCE = f"{_PREFIX}stream_errors.insufficient_balance"
CONTEXT_LENGTH = f"{_PREFIX}stream_errors.context_length"
RECURSION_LIMIT = f"{_PREFIX}stream_errors.recursion_limit"
TOOL_CALL_REPEAT = f"{_PREFIX}stream_errors.tool_call_repeat"
TOOL_CALL_RUN_LIMIT = f"{_PREFIX}stream_errors.tool_call_run_limit"
_TOOL_CALL_REPEAT_RE = re.compile(
    r"\[tool_call_repeat\]\s*tool:\s*(?P<tool>.+)\ncount:\s*(?P<count>\d+)\nlimit:\s*(?P<limit>\d+)",
    re.IGNORECASE,
)
# LangChain ``ToolCallLimitMiddleware`` (exit ``end`` / ``error``).
_TOOL_CALL_RUN_LIMIT_RE = re.compile(
    r"run limit exceeded \((?P<count>\d+)/(?P<limit>\d+) calls\)",
    re.IGNORECASE,
)
_TOOL_CALL_THREAD_LIMIT_RE = re.compile(
    r"thread limit exceeded \((?P<count>\d+)/(?P<limit>\d+) calls\)",
    re.IGNORECASE,
)
TIMEOUT_NETWORK = f"{_PREFIX}stream_errors.timeout_network"
PROVIDER_UNAVAILABLE = f"{_PREFIX}stream_errors.provider_unavailable"
MODEL_CALL_FAILED = f"{_PREFIX}stream_errors.model_call_failed"
PATH_OUTSIDE_ROOT = f"{_PREFIX}stream_errors.path_outside_root"
INVALID_REQUEST = f"{_PREFIX}stream_errors.invalid_request"
DATABASE_CORRUPT = f"{_PREFIX}stream_errors.database_corrupt"

__all__ = [
    "AUTH",
    "CONTEXT_LENGTH",
    "DATABASE_CORRUPT",
    "INSUFFICIENT_BALANCE",
    "INVALID_REQUEST",
    "MODEL_CALL_FAILED",
    "MODEL_NOT_AUTHORIZED",
    "MODEL_RETRY_FAILURE_MARK",
    "PATH_OUTSIDE_ROOT",
    "PROVIDER_UNAVAILABLE",
    "RATE_LIMIT",
    "RECURSION_LIMIT",
    "TOOL_CALL_REPEAT",
    "TOOL_CALL_RUN_LIMIT",
    "STREAM_STALL",
    "TIMEOUT_NETWORK",
    "classify_stream_error_message",
    "tool_call_repeat_vars",
    "tool_call_run_limit_vars",
    "exception_display_message",
    "format_stream_error",
    "model_retry_failure_prompt",
    "stream_error_message",
    "unwrap_model_retry_message",
]

_STRIP_PREFIXES = (
    "agent error:",
    "error:",
)

_RETRY_WRAPPER_RE = re.compile(
    r"(?is)^model call failed after \d+ attempts? with\s+",
)
_TECHNICAL_DETAIL_RE = re.compile(r"(?is)technical detail:\s*(.+)$")


def _normalize_message(message: str) -> str:
    msg = message.strip()
    lower = msg.lower()
    for prefix in _STRIP_PREFIXES:
        if lower.startswith(prefix):
            msg = msg[len(prefix) :].strip()
            lower = msg.lower()
            break
    return msg


def _format_template(key: str, locale: str | Locale, **kwargs: object) -> str:
    """Interpolate i18n text without treating exception braces as format fields."""
    escaped = {
        name: str(value).replace("{", "{{").replace("}", "}}") for name, value in kwargs.items()
    }
    return tr(key, locale, **escaped)


def _looks_like_send_file_tool_error(message: str) -> bool:
    """True for ``send_file_to_user`` path failures that should not look like a model outage."""
    return "send_file_to_user:" in _normalize_message(message).lower()


def unwrap_model_retry_message(message: str) -> str:
    """Strip retry-wrapper / recovery-prompt chrome so the inner error can be classified."""
    msg = _normalize_message(message)
    if MODEL_RETRY_FAILURE_MARK in msg:
        msg = msg.replace(MODEL_RETRY_FAILURE_MARK, " ").strip()
    tech = _TECHNICAL_DETAIL_RE.search(msg)
    if tech:
        return tech.group(1).strip()
    stripped = _RETRY_WRAPPER_RE.sub("", msg, count=1).strip()
    return stripped or msg


def tool_call_repeat_vars(message: str) -> dict[str, str] | None:
    """Parse the consecutive-call marker emitted by the limit middleware."""
    match = _TOOL_CALL_REPEAT_RE.search(message)
    if match is None:
        return None
    return {
        "tool": match.group("tool").strip(),
        "count": match.group("count"),
        "limit": match.group("limit"),
    }


def tool_call_run_limit_vars(message: str) -> dict[str, str] | None:
    """Parse LangChain's ``run limit exceeded (41/40 calls)`` sentence.

    A thread-limit sentence uses the same placeholders when no run limit is present.
    """
    match = _TOOL_CALL_RUN_LIMIT_RE.search(message) or _TOOL_CALL_THREAD_LIMIT_RE.search(message)
    if match is None:
        return None
    return {"count": match.group("count"), "limit": match.group("limit")}


def _looks_like_sqlite_corruption(text: str) -> bool:
    lower = text.lower()
    return (
        "database disk image is malformed" in lower
        or "file is not a database" in lower
        or "sqlite_corrupt" in lower
    )


def classify_stream_error_message(message: str) -> str | None:
    """Return a stable ``octop:stream_errors.*`` key for known model failures."""
    if tool_call_repeat_vars(message) is not None:
        return TOOL_CALL_REPEAT
    if tool_call_run_limit_vars(message) is not None:
        return TOOL_CALL_RUN_LIMIT
    msg = unwrap_model_retry_message(message)
    if not msg:
        return None
    lower = msg.lower()
    compact = lower.replace("_", "").replace(" ", "")

    # Local SQLite corruption — must not look like a model-provider outage.
    if _looks_like_sqlite_corruption(lower):
        return DATABASE_CORRUPT

    # Tool / backend path jail — must not look like a model-provider outage.
    if "outside root directory" in lower or "path traversal not allowed" in lower:
        return PATH_OUTSIDE_ROOT

    if (
        "streamchunktimeouterror" in compact
        or "no streaming chunk received" in lower
        or "stream_chunk_timeout" in lower
    ):
        return STREAM_STALL

    if (
        "error code: 429" in lower
        or "http 429" in lower
        or "rate_limit" in lower
        or "ratelimiterror" in compact
        or "too many requests" in lower
    ):
        return RATE_LIMIT

    if (
        "error code: 402" in lower
        or "http 402" in lower
        or "insufficient balance" in lower
        or "insufficient_quota" in lower
        or "insufficient credits" in lower
        or "exceeded your current quota" in lower
        or "payment_required" in lower
        or "billing_not_active" in lower
        or "arrearage" in lower
        or "余额不足" in msg
        or "账户余额" in msg
        or "欠费" in msg
    ):
        return INSUFFICIENT_BALANCE

    if (
        "error code: 401" in lower
        or "http 401" in lower
        or "invalid_api_key" in lower
        or "incorrect api key" in lower
        or "authenticationerror" in compact
        or ("unauthorized" in lower and ("api" in lower or "key" in lower))
    ):
        return AUTH

    if (
        "error code: 422" in lower
        or "http 422" in lower
        or "check open ai req parameter" in lower
        or "input validation error" in lower
    ):
        return INVALID_REQUEST

    if (
        "context_length_exceeded" in lower
        or "maximum context length" in lower
        or "prompt is too long" in lower
        or "input tokens exceed" in lower
        or "openaicontextoverflowerror" in compact
    ):
        return CONTEXT_LENGTH

    if (
        "graph_recursion_limit" in lower
        or "graphrecursionerror" in compact
        or "recursion limit of" in lower
        or (
            "recursion_limit" in lower and ("reached" in lower or "without hitting a stop" in lower)
        )
    ):
        return RECURSION_LIMIT

    if (
        "internalservererror" in compact
        or "bad gateway" in lower
        or "service unavailable" in lower
        or "error code: 500" in lower
        or "error code: 502" in lower
        or "error code: 503" in lower
        or "http 500" in lower
        or "http 502" in lower
        or "http 503" in lower
    ):
        return PROVIDER_UNAVAILABLE

    if (
        "request timed out" in lower
        or "timed out or interrupted" in lower
        or "connection error" in lower
        or "connection refused" in lower
        or "all connection attempts failed" in lower
        or "apitimeouterror" in compact
        or "apiconnectionerror" in compact
        or "connecterror" in compact
        or "connecttimeout" in compact
    ):
        return TIMEOUT_NETWORK

    original = _normalize_message(message).lower()
    if "model call failed after" in original or MODEL_RETRY_FAILURE_MARK in original:
        return MODEL_CALL_FAILED

    return None


def exception_display_message(exc: BaseException | str) -> str:
    """Return ``str(exc)``, or the exception type name when the message is empty.

    Bare constructors like ``TimeoutError()`` / ``ConnectionError()`` yield
    ``str(exc) == ""``, which previously made probe logs and UI show nothing.
    Walk ``__cause__`` so wrapped empty wrappers still surface a root type.
    """
    if not isinstance(exc, BaseException):
        raw = str(exc).strip()
        return raw or "unknown error"
    raw = str(exc).strip()
    if raw:
        return raw
    cause: BaseException = exc
    while cause.__cause__ is not None:
        cause = cause.__cause__
    if cause is exc:
        return type(exc).__name__
    return f"{type(exc).__name__} <- {type(cause).__name__}"


def _localized_classified(classified: str, source: str, locale: str | Locale) -> str:
    key = classified.removeprefix(_PREFIX)
    if classified == TOOL_CALL_REPEAT:
        fields = tool_call_repeat_vars(source) or {}
        return _format_template(key, locale, **fields)
    if classified == TOOL_CALL_RUN_LIMIT:
        fields = tool_call_run_limit_vars(source) or {}
        return _format_template(key, locale, **fields)
    return tr(key, locale)


def stream_error_message(error: str | None, locale: str | Locale = "en") -> str:
    """Localized stream / model error for user-facing chat and IM output."""
    if not error:
        return ""
    if error.startswith(_PREFIX):
        key = error.removeprefix(_PREFIX)
        if lookup(key, locale) is not None:
            return tr(key, locale)
    classified = classify_stream_error_message(error)
    if classified is not None:
        return _localized_classified(classified, error, locale)
    return error


def format_stream_error(exc: BaseException | str, locale: str | Locale = "en") -> str:
    """Classify an exception or raw message; keep the actual cause when unknown.

    Tool / path failures (e.g. ``send_file_to_user`` missing file) pass through so
    the UI does not mislabel them as a model-call outage.
    """
    current = exc if isinstance(exc, BaseException) else None
    seen: set[int] = set()
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        # OpenSandbox is optional and can be installed after server startup.
        if type(current).__module__.startswith("opensandbox.exceptions."):
            return tr("stream_errors.opensandbox", locale)
        # 先区分「Key 无权访问这个模型」与「Key 本身无效」
        scope_text = f"{current} {getattr(current, 'body', '') or ''}"
        scope = _MODEL_SCOPE_RE.search(scope_text)
        if scope is not None:
            return _format_template(
                "stream_errors.model_not_authorized",
                locale,
                model=scope.group(1),
            )
        if isinstance(current, sqlite3.DatabaseError) and _looks_like_sqlite_corruption(
            str(current)
        ):
            return tr(DATABASE_CORRUPT.removeprefix(_PREFIX), locale)
        if isinstance(current, (ModelAuthenticationError, ModelPermissionDeniedError)) or getattr(
            current, "status_code", None
        ) in (401, 403):
            return tr(AUTH.removeprefix(_PREFIX), locale)
        current = current.__cause__ or (
            None if current.__suppress_context__ else current.__context__
        )
    message = exception_display_message(exc)
    inner = unwrap_model_retry_message(message)
    classified = classify_stream_error_message(inner)
    if classified is not None and classified != MODEL_CALL_FAILED:
        return _localized_classified(classified, inner, locale)
    if _looks_like_send_file_tool_error(message) or _looks_like_send_file_tool_error(inner):
        return message if _looks_like_send_file_tool_error(message) else inner
    if inner:
        return _format_template("stream_errors.model_call_failed_detail", locale, detail=inner)
    return tr(MODEL_CALL_FAILED.removeprefix(_PREFIX), locale)


def model_retry_failure_prompt(exc: Exception, locale: str | Locale = "en") -> str:
    """Return a model-visible recovery prompt after retries are exhausted.

    Retained for explicit legacy recovery-prompt callers. Active agents use
    ``on_failure="error"`` and display failures outside model messages.
    """
    detail = unwrap_model_retry_message(exception_display_message(exc))
    classified = classify_stream_error_message(detail)
    if classified is not None:
        guidance = tr(classified.removeprefix(_PREFIX), locale)
    else:
        guidance = _format_template("stream_errors.model_call_failed_detail", locale, detail=detail)
    body = _format_template(
        "stream_errors.model_retry_prompt",
        locale,
        guidance=guidance,
        detail=detail,
    )
    return f"{MODEL_RETRY_FAILURE_MARK}\n{body}"
