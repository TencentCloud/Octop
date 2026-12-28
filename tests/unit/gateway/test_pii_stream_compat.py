"""LangGraph v2 streaming compatibility under LangChain PIIMiddleware(apply_to_output=True)."""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator
from contextlib import contextmanager
from types import SimpleNamespace
from typing import Any

import pytest
from langchain.agents import create_agent
from langchain.agents.middleware import PIIMiddleware
from langchain.agents.middleware._redaction import PIIDetectionError, RedactionRule
from langchain_core.callbacks import CallbackManager
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, AIMessageChunk, BaseMessage, HumanMessage
from langchain_core.outputs import ChatGeneration, ChatGenerationChunk, ChatResult
from langchain_core.runnables.config import ensure_config, patch_config, var_child_runnable_config
from langchain_core.tools import tool
from octop_harness.middleware.pii import detect_pii
from octop_harness.protocols.langgraph import LangGraphProtocol

from octop.infra.gateway.process.pii_stream_compat import (
    V2StreamPIIRedactor,
    extract_pii_rules,
    install_harness_pii_stream_compat,
    is_v2_stream_pii_active,
    patch_pii_hidden_from_stream,
)


def _harness_rule(strategy: str = "mask") -> Any:
    return RedactionRule(
        pii_type="api_key",
        strategy=strategy,  # type: ignore[arg-type]
        detector=detect_pii,
    ).resolve()


def test_prose_streams_incrementally_without_128_char_lag() -> None:
    redactor = V2StreamPIIRedactor([_harness_rule("mask")])
    deltas = ["今天", "天气", "真好，", "适合", "去公园", "散步。"]
    emitted: list[str] = []
    for delta in deltas:
        out = redactor.process({"type": "token", "content": delta, "node": "model"})
        assert len(out) == 1
        assert out[0]["type"] == "token"
        assert out[0]["content"] == delta
        emitted.append(out[0]["content"])
    assert redactor.flush_all() == []
    assert "".join(emitted) == "".join(deltas)


def test_split_api_key_is_never_leaked_in_plaintext_and_masks_whole_secret() -> None:
    redactor = V2StreamPIIRedactor([_harness_rule("mask")])
    secret = "sk-proj-1234567890abcdefghijXYZ9876543"
    chunks = [
        "Your key is ",
        "sk-",
        "proj-1234567890",
        "abcdefghij",
        "XYZ9876543",
        " — keep it safe.",
    ]
    emitted: list[str] = []
    for chunk in chunks:
        for ev in redactor.process({"type": "token", "content": chunk, "node": "model"}):
            emitted.append(ev["content"])
    for ev in redactor.flush_all():
        emitted.append(ev["content"])

    full = "".join(emitted)
    assert "sk-proj-" not in full
    assert "1234567890" not in full
    assert "abcdefghij" not in full
    assert "XYZ987" not in full
    assert secret not in full
    assert full == "Your key is ****6543 — keep it safe."


def test_split_generic_assignment_and_cn_phone_redact_across_chunks() -> None:
    redactor = V2StreamPIIRedactor([_harness_rule("mask")])
    chunks = [
        "config: api_",
        "key = '",
        "secretvalue1234567890",
        "'\nphone: +86 ",
        "1381234",
        "5678\nnot_phone: ",
        "13812345678",
        "a",
    ]
    emitted: list[str] = []
    for chunk in chunks:
        for ev in redactor.process({"type": "token", "content": chunk, "node": "model"}):
            emitted.append(ev["content"])
    for ev in redactor.flush_all():
        emitted.append(ev["content"])

    full = "".join(emitted)
    assert "secretvalue1234567890" not in full
    assert "13812345678\n" not in full
    assert "api_key = '****7890'" in full
    assert "phone: ****5678" in full
    assert "not_phone: 13812345678a" in full


def test_tool_call_header_emits_immediately_and_args_redact_before_tool_result() -> None:
    redactor = V2StreamPIIRedactor([_harness_rule("mask")])

    # Opening chunk carries id/name and a partial secret in args.
    first = redactor.process(
        {
            "type": "tool_call_chunk",
            "id": "call_1",
            "name": "write_file",
            "args": '{"key":"sk-ant-',
            "index": 0,
            "node": "model",
        }
    )
    assert len(first) == 1
    assert first[0]["id"] == "call_1"
    assert first[0]["name"] == "write_file"
    assert first[0]["args"] == '{"key":"'

    # Rest of secret without closing quote yet stays held.
    mid = redactor.process(
        {
            "type": "tool_call_chunk",
            "id": "",
            "name": "",
            "args": "abcdefghijklmnopqrstuvwx1234",
            "index": 0,
            "node": "model",
        }
    )
    assert mid == []

    # Boundary event flushes redacted args BEFORE tool_result.
    boundary = redactor.process({"type": "tool_result", "node": "tools", "messages": []})
    assert [ev["type"] for ev in boundary] == ["tool_call_chunk", "tool_result"]
    assert boundary[0]["args"] == "****1234"
    assert "sk-ant-" not in boundary[0]["args"]
    assert "abcdefghij" not in boundary[0]["args"]


def test_parallel_tool_calls_keep_independent_buffers() -> None:
    redactor = V2StreamPIIRedactor([_harness_rule("mask")])
    out: list[dict[str, Any]] = []
    out.extend(
        redactor.process(
            {
                "type": "tool_call_chunk",
                "id": "c0",
                "name": "tool_a",
                "args": '{"a":"sk-proj-12345678901234567890',
                "index": 0,
                "node": "model",
            }
        )
    )
    out.extend(
        redactor.process(
            {
                "type": "tool_call_chunk",
                "id": "c1",
                "name": "tool_b",
                "args": '{"b":"hf_123456789012345678901234567890',
                "index": 1,
                "node": "model",
            }
        )
    )
    out.extend(redactor.process({"type": "state_update", "node": "model", "data": {}}))

    args_by_idx: dict[int, str] = {}
    for ev in out:
        if ev["type"] == "tool_call_chunk":
            idx = int(ev["index"])
            args_by_idx[idx] = args_by_idx.get(idx, "") + ev["args"]
    assert args_by_idx[0] == '{"a":"****7890'
    assert args_by_idx[1] == '{"b":"****7890'
    assert out[-1]["type"] == "state_update"


def test_block_strategy_raises_immediately_without_leaking() -> None:
    redactor = V2StreamPIIRedactor([_harness_rule("block")])
    emitted = redactor.process({"type": "token", "content": "secret: sk-proj-", "node": "model"})
    assert [ev["content"] for ev in emitted] == ["secret: "]
    with pytest.raises(PIIDetectionError):
        redactor.process({"type": "token", "content": "1234567890abcdefghij1234", "node": "model"})


def test_non_harness_rule_falls_back_to_sliding_lookback() -> None:
    email_rule = RedactionRule(pii_type="email", strategy="redact").resolve()
    redactor = V2StreamPIIRedactor([email_rule], lookback=32)
    emitted: list[str] = []
    for chunk in ["Contact ", "alice", "@example", ".com ", "please."]:
        for ev in redactor.process({"type": "token", "content": chunk, "node": "model"}):
            emitted.append(ev["content"])
    for ev in redactor.flush_all():
        emitted.append(ev["content"])
    assert "".join(emitted) == "Contact [REDACTED_EMAIL] please."


def test_extract_pii_rules_from_compiled_agent_graph() -> None:
    class _NoopModel(BaseChatModel):
        @property
        def _llm_type(self) -> str:
            return "noop"

        def _generate(self, messages: list[BaseMessage], **kwargs: Any) -> ChatResult:
            return ChatResult(generations=[ChatGeneration(message=AIMessage(content="ok"))])

        def bind_tools(self, tools: Any, **kwargs: Any) -> _NoopModel:
            return self

    with_pii = create_agent(
        _NoopModel(),
        middleware=[
            PIIMiddleware(
                pii_type="api_key",
                strategy="mask",
                detector=detect_pii,
                apply_to_input=True,
                apply_to_output=True,
                apply_to_tool_results=True,
            )
        ],
    )
    rules = extract_pii_rules(with_pii)
    assert len(rules) == 1
    assert rules[0].strategy == "mask"

    without_pii = create_agent(_NoopModel(), middleware=[])
    assert extract_pii_rules(without_pii) == ()


@pytest.mark.asyncio
async def test_simulated_langchain_1_7_hidden_from_stream_restores_v2_streaming_and_redacts() -> (
    None
):
    """Reproduce LangChain 1.7.1 TAG_NOSTREAM suppression and verify v2 compat restores streaming."""

    @tool
    def current_time() -> str:
        """Return a fixed timestamp."""
        return "2026-12-28T10:00:00+08:00"

    class _FakeStreamingModel(BaseChatModel):
        call_count: int = 0

        @property
        def _llm_type(self) -> str:
            return "fake-streaming"

        def bind_tools(self, tools: Any, **kwargs: Any) -> _FakeStreamingModel:
            return self

        def _generate(self, messages: list[BaseMessage], **kwargs: Any) -> ChatResult:
            return ChatResult(generations=[ChatGeneration(message=AIMessage(content="sync"))])

        async def _astream(
            self,
            messages: list[BaseMessage],
            stop: list[str] | None = None,
            run_manager: Any = None,
            **kwargs: Any,
        ) -> AsyncIterator[ChatGenerationChunk]:
            self.call_count += 1
            if self.call_count == 1:
                chunks = [
                    AIMessageChunk(
                        content="",
                        tool_call_chunks=[
                            {"id": "call_time_1", "name": "current_time", "args": "", "index": 0}
                        ],
                    ),
                    AIMessageChunk(
                        content="",
                        tool_call_chunks=[{"id": "", "name": "", "args": "{}", "index": 0}],
                    ),
                ]
            else:
                chunks = [
                    AIMessageChunk(content="现在是 "),
                    AIMessageChunk(content="10:00，"),
                    AIMessageChunk(content="密钥 "),
                    AIMessageChunk(content="sk-proj-"),
                    AIMessageChunk(content="1234567890abcdefghij9999"),
                    AIMessageChunk(content=" 已脱敏。"),
                ]
            for msg_chunk in chunks:
                if run_manager is not None:
                    await run_manager.on_llm_new_token(
                        msg_chunk.content if isinstance(msg_chunk.content, str) else "",
                        chunk=ChatGenerationChunk(message=msg_chunk),
                    )
                yield ChatGenerationChunk(message=msg_chunk)

    # Simulate LangChain 1.7.1's ``_hidden_from_stream()`` tagging ``nostream``.
    @contextmanager
    def _simulated_hidden_from_stream() -> Iterator[None]:
        config = ensure_config()
        callbacks = CallbackManager.configure(
            config.get("callbacks"),
            inheritable_tags=["nostream"],
        )
        token = var_child_runnable_config.set(patch_config(config, callbacks=callbacks))
        try:
            yield
        finally:
            var_child_runnable_config.reset(token)

    fake_pii_mod = SimpleNamespace(_hidden_from_stream=_simulated_hidden_from_stream)

    class _LangChain17PIIMiddleware(PIIMiddleware):
        async def awrap_model_call(self, request: Any, handler: Any) -> Any:
            if not self.apply_to_output:
                return await handler(request)
            with fake_pii_mod._hidden_from_stream():
                return await handler(request)

    def _build_graph() -> Any:
        return create_agent(
            _FakeStreamingModel(),
            tools=[current_time],
            middleware=[
                _LangChain17PIIMiddleware(
                    pii_type="api_key",
                    strategy="mask",
                    detector=detect_pii,
                    apply_to_input=True,
                    apply_to_output=True,
                    apply_to_tool_results=True,
                )
            ],
        )

    # 1. Baseline BEFORE patching _hidden_from_stream: TAG_NOSTREAM kills streaming chunks.
    unpatched_graph = _build_graph()
    unpatched_messages = 0
    async for chunk in unpatched_graph.astream(
        {"messages": [HumanMessage(content="现在几点")]},
        stream_mode=["values", "updates", "messages", "custom"],
        version="v2",
    ):
        if chunk["type"] == "messages":
            msg, _ = chunk["data"]
            if isinstance(msg, AIMessageChunk):
                unpatched_messages += 1
    assert unpatched_messages == 0

    # 2. AFTER installing compat + patching _hidden_from_stream: streaming & redaction both work.
    install_harness_pii_stream_compat()
    assert patch_pii_hidden_from_stream(fake_pii_mod) is True

    # Outside a v2 stream, _hidden_from_stream() still adds the nostream tag.
    assert is_v2_stream_pii_active() is False
    with fake_pii_mod._hidden_from_stream():
        cfg = ensure_config()
        cb = cfg.get("callbacks")
        assert cb is not None and "nostream" in getattr(cb, "inheritable_tags", [])

    # Inside LangGraphProtocol.stream(), tool_call_chunk + token stream live AND redact PII.
    protocol = LangGraphProtocol(graph=_build_graph())
    events: list[dict[str, Any]] = []
    async for event in protocol.stream([HumanMessage(content="现在几点")], config={}):
        assert is_v2_stream_pii_active() is False  # never leaked across yield
        events.append(event)

    tool_chunks = [e for e in events if e.get("type") == "tool_call_chunk"]
    token_chunks = [e for e in events if e.get("type") == "token"]
    tool_results = [e for e in events if e.get("type") == "tool_result"]

    assert len(tool_chunks) >= 1
    assert any(e.get("name") == "current_time" for e in tool_chunks)
    assert any(e.get("node") == "tools" for e in tool_results)
    assert len(token_chunks) >= 3  # incremental streaming, not a single collapsed blob

    joined = "".join(str(e.get("content") or "") for e in token_chunks)
    assert "sk-proj-" not in joined
    assert "1234567890abcdefghij" not in joined
    assert joined == "现在是 10:00，密钥 ****9999 已脱敏。"
