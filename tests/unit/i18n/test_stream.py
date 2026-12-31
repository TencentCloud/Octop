"""Tests for stream_errors i18n domain."""

from __future__ import annotations

import logging

import pytest

from octop.i18n.domains.stream import (
    INVALID_REQUEST,
    MODEL_CALL_FAILED,
    MODEL_RETRY_FAILURE_MARK,
    PATH_OUTSIDE_ROOT,
    RECURSION_LIMIT,
    STREAM_STALL,
    TOOL_CALL_RUN_LIMIT,
    classify_stream_error_message,
    exception_display_message,
    format_stream_error,
    model_retry_failure_prompt,
    stream_error_message,
    unwrap_model_retry_message,
)


def test_classify_stream_stall_from_minimax_timeout() -> None:
    msg = (
        "Model call failed after 3 attempts with StreamChunkTimeoutError: "
        "No streaming chunk received for 120.0s (model=MiniMax-M2.7, chunks_received=122). "
        "The connection may be alive at the TCP layer but is not producing content."
    )
    assert classify_stream_error_message(msg) == STREAM_STALL


def test_classify_stream_stall_prefers_inner_timeout() -> None:
    msg = "Agent error: No streaming chunk received for 60.0s (model=x, chunks_received=0)"
    assert classify_stream_error_message(msg) == STREAM_STALL


def test_classify_rate_limit() -> None:
    assert (
        classify_stream_error_message("Error code: 429 - {'error': {'type': 'rate_limit_error'}}")
        == "octop:stream_errors.rate_limit"
    )


def test_classify_insufficient_balance() -> None:
    msg = (
        "Error code: 402 - {'error': {'message': 'Insufficient Balance', "
        "'type': 'unknown_error', 'param': None, 'code': 'invalid_request_error'}}"
    )
    assert classify_stream_error_message(msg) == "octop:stream_errors.insufficient_balance"
    assert (
        classify_stream_error_message("HTTP 402 POST https://api.example.com/v1/embeddings: quota")
        == "octop:stream_errors.insufficient_balance"
    )
    assert (
        classify_stream_error_message("You exceeded your current quota, please check billing")
        == "octop:stream_errors.insufficient_balance"
    )


def test_classify_auth() -> None:
    assert (
        classify_stream_error_message("Error code: 401 - Incorrect API key provided")
        == "octop:stream_errors.auth"
    )


@pytest.mark.parametrize("wrapped", [False, True])
def test_typed_auth_error_gets_guidance_without_error_keywords(wrapped: bool) -> None:
    from langchain_core.exceptions import ModelAuthenticationError

    error: Exception = ModelAuthenticationError("opaque credential rejection")
    if wrapped:
        outer = RuntimeError("request rejected")
        outer.__cause__ = error
        error = outer
    assert format_stream_error(error, "zh") == stream_error_message(
        "octop:stream_errors.auth", "zh"
    )


def test_opensandbox_connection_error_is_not_a_model_outage() -> None:
    sdk = pytest.importorskip("opensandbox.exceptions")
    message = "Network connectivity error: [Errno 111] Connection refused"
    error = RuntimeError("reading USER.md")
    error.__cause__ = sdk.SandboxConnectionException(message)
    for locale in ("en", "zh"):
        assert "OpenSandbox" in format_stream_error(error, locale)
        assert "OpenSandbox" not in format_stream_error(ConnectionError(message), locale)


def test_classify_invalid_request_mindie_422() -> None:
    msg = (
        "Error code: 422 - {error:'Check open ai req parameter error',"
        "'error_type': 'Input Validation Error'}"
    )
    assert classify_stream_error_message(msg) == INVALID_REQUEST
    text = format_stream_error(msg, "zh")
    assert "MindIE" in text or "参数" in text
    assert "422" not in text


def test_classify_provider_unavailable_http_status() -> None:
    assert (
        classify_stream_error_message("HTTP 503 POST https://api.example.com/v1/embeddings")
        == "octop:stream_errors.provider_unavailable"
    )
    assert (
        classify_stream_error_message("Error code: 502 - Bad Gateway")
        == "octop:stream_errors.provider_unavailable"
    )


def test_classify_context_length() -> None:
    assert (
        classify_stream_error_message(
            "Error code: 400 - This model's maximum context length is 128000 tokens"
        )
        == "octop:stream_errors.context_length"
    )


def test_classify_recursion_limit() -> None:
    msg = (
        "Recursion limit of 2 reached without hitting a stop condition. "
        "You can increase the limit by setting the `recursion_limit` config key.\n"
        "For troubleshooting, visit: "
        "https://docs.langchain.com/oss/python/langgraph/errors/GRAPH_RECURSION_LIMIT"
    )
    assert classify_stream_error_message(msg) == RECURSION_LIMIT
    assert (
        classify_stream_error_message("GraphRecursionError: GRAPH_RECURSION_LIMIT")
        == RECURSION_LIMIT
    )


def test_unwrap_model_retry_wrapper() -> None:
    assert (
        unwrap_model_retry_message("Model call failed after 3 attempts with RuntimeError: boom")
        == "RuntimeError: boom"
    )


def test_classify_model_call_failed_fallback() -> None:
    assert (
        classify_stream_error_message("Model call failed after 3 attempts with RuntimeError: boom")
        == MODEL_CALL_FAILED
    )


def test_classify_path_outside_root() -> None:
    msg = (
        r"Path:D:\octop-data\data\文章存稿\x.md outside root directory: "
        r"C:\Users\Administrator"
    )
    assert classify_stream_error_message(msg) == PATH_OUTSIDE_ROOT
    assert classify_stream_error_message("Path traversal not allowed") == PATH_OUTSIDE_ROOT


def test_format_path_outside_root_zh_guides_to_storage_root() -> None:
    msg = (
        r"ValueError: Path:D:\octop-data\data\文章存稿\_核验与备选标题.md "
        r"outside root directory: C:\Users\Administrator"
    )
    text = format_stream_error(msg, "zh")
    assert "存储根目录" in text
    assert "模型调用" not in text
    assert "ValueError" not in text
    assert "outside root" not in text


def test_classify_unknown_passthrough() -> None:
    assert classify_stream_error_message("disk full") is None


def test_format_stream_error_zh_guidance() -> None:
    msg = (
        "Model call failed after 3 attempts with StreamChunkTimeoutError: "
        "No streaming chunk received for 120.0s"
    )
    text = format_stream_error(msg, "zh")
    assert "重试" in text
    assert "StreamChunkTimeoutError" not in text
    assert "LANGCHAIN" not in text


def test_format_insufficient_balance_zh() -> None:
    msg = "Error code: 402 - {'error': {'message': 'Insufficient Balance'}}"
    text = format_stream_error(msg, "zh")
    assert "余额" in text or "额度" in text
    assert "402" not in text
    assert "Insufficient Balance" not in text


def test_format_tool_call_repeat_zh_names_the_tool() -> None:
    msg = "[tool_call_repeat]\ntool: search\ncount: 41\nlimit: 40"
    text = format_stream_error(msg, "zh")
    assert "search" in text
    assert "41" in text
    assert "40" in text
    assert "运行配置" in text
    assert "[tool_call_repeat]" not in text


def test_format_tool_call_run_limit_zh_guides_to_config() -> None:
    msg = "Tool call limit reached: run limit exceeded (41/40 calls)."
    assert classify_stream_error_message(msg) == TOOL_CALL_RUN_LIMIT
    text = format_stream_error(msg, "zh")
    assert "41/40" in text
    assert "运行配置" in text
    assert "工具调用上限" in text
    assert "run limit exceeded" not in text
    thread = "Tool call limit reached: thread limit exceeded (6/5 calls)."
    assert "6/5" in format_stream_error(thread, "zh")


def test_format_recursion_limit_zh_guides_to_config() -> None:
    msg = (
        "Recursion limit of 2 reached without hitting a stop condition. "
        "You can increase the limit by setting the `recursion_limit` config key."
    )
    text = format_stream_error(msg, "zh")
    assert "运行配置" in text
    assert "最大迭代次数" in text
    assert "GRAPH_RECURSION_LIMIT" not in text
    assert "recursion_limit" not in text


def test_stream_error_message_octop_key() -> None:
    assert "重试" in stream_error_message(STREAM_STALL, "zh")


def test_format_stream_error_unknown_keeps_actual_cause() -> None:
    text = format_stream_error("disk full", "en")
    assert "disk full" in text
    assert "several retries" not in text


def test_format_stream_error_passes_through_send_file_failures() -> None:
    msg = (
        "send_file_to_user: no such file: "
        "/home/octop/.octop/agents/CS6ZRF/.octop/generated/expense_stats/x.xlsx"
    )
    assert format_stream_error(msg, "zh") == msg
    assert format_stream_error(FileNotFoundError(msg), "en") == msg
    assert "模型调用" not in format_stream_error(msg, "zh")
    # Unknown file errors keep the concrete cause instead of a generic retry line.
    assert "config.json" in format_stream_error("FileNotFoundError: config.json", "en")


def test_model_retry_failure_prompt_is_specific_and_model_visible() -> None:
    prompt = model_retry_failure_prompt(
        RuntimeError("Error code: 400 - This model's maximum context length is 128000 tokens"),
        "en",
    )
    assert prompt.startswith(MODEL_RETRY_FAILURE_MARK)
    assert "context" in prompt.lower()
    assert "128000" in prompt
    assert "Do not pretend the task succeeded" in prompt


def test_exception_display_message_empty_falls_back_to_type() -> None:
    assert exception_display_message(TimeoutError()) == "TimeoutError"
    assert exception_display_message(RuntimeError()) == "RuntimeError"
    assert exception_display_message(ConnectionError()) == "ConnectionError"
    assert exception_display_message(OSError()) == "OSError"
    assert exception_display_message(TimeoutError("timed out")) == "timed out"
    assert exception_display_message("") == "unknown error"

    wrapped = RuntimeError()
    wrapped.__cause__ = ConnectionError()
    assert exception_display_message(wrapped) == "RuntimeError <- ConnectionError"


def test_model_retry_on_failure_writes_server_log(caplog: logging.LogCaptureFixture) -> None:
    from octop.infra.agents.manager import _model_retry_on_failure

    err = RuntimeError(
        "Error code: 422 - {error:'Check open ai req parameter error',"
        "'error_type': 'Input Validation Error'}"
    )
    from octop.infra.agents.security.hitl_session import hitl_thread_scope
    from octop.infra.utils.turn_failure import turn_model_scope

    with (
        caplog.at_level(logging.ERROR, logger="octop.infra.utils.turn_failure"),
        hitl_thread_scope("th_mindie"),
        turn_model_scope("mindie/qwen"),
    ):
        prompt = _model_retry_on_failure(err, agent_id="ag_mindie")
    assert "turn failure kind=model_retry" in caplog.text
    assert "agent=ag_mindie" in caplog.text
    assert "thread=th_mindie" in caplog.text
    assert "model=mindie/qwen" in caplog.text
    assert "Check open ai req parameter error" in caplog.text
    assert prompt.startswith(MODEL_RETRY_FAILURE_MARK)


def test_format_stream_error_empty_exception_still_localized() -> None:
    text = format_stream_error(TimeoutError(), "zh")
    assert text
    assert "模型调用失败" in text
    assert "TimeoutError" in text


def test_classify_and_format_sqlite_corruption() -> None:
    import sqlite3

    from octop.i18n.domains.stream import DATABASE_CORRUPT

    assert classify_stream_error_message("database disk image is malformed") == DATABASE_CORRUPT
    assert classify_stream_error_message("file is not a database") == DATABASE_CORRUPT

    zh = format_stream_error(sqlite3.DatabaseError("database disk image is malformed"), "zh")
    assert "模型调用失败" not in zh
    assert "SQLite" in zh
    assert "octop doctor db --fix" in zh

    wrapped = RuntimeError("stream failed")
    wrapped.__cause__ = sqlite3.DatabaseError("database disk image is malformed")
    en = format_stream_error(wrapped, "en")
    assert "model call failed" not in en.lower()
    assert "SQLite" in en
    assert "octop doctor db --fix" in en
