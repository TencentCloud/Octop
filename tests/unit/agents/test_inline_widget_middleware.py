"""Inline widget guidance is injected without changing the conversation."""

from __future__ import annotations

from typing import Any

from langchain.agents.middleware import ModelRequest
from langchain_core.language_models.fake_chat_models import FakeListChatModel
from langchain_core.messages import HumanMessage, SystemMessage

from octop.infra.agents.middleware.inline_widget import (
    INLINE_WIDGET_MARKER,
    _with_inline_widget_guidance,
)

_MODEL = FakeListChatModel(responses=["ok"])


def _request(system: str | None) -> ModelRequest[Any]:
    return ModelRequest(
        model=_MODEL,
        messages=[HumanMessage("Make an interactive calculator")],
        system_message=SystemMessage(content=system) if system is not None else None,
        tools=[],
        state={"messages": []},
        runtime=None,  # type: ignore[arg-type]
    )


def test_guidance_is_appended_to_existing_system_prompt() -> None:
    request = _request("agent prompt")

    result = _with_inline_widget_guidance(request)

    assert result.system_message is not None
    assert result.system_message.text.startswith("agent prompt")
    assert INLINE_WIDGET_MARKER in result.system_message.text
    assert "show_widget" in result.system_message.text
    assert result.messages == request.messages


def test_guidance_requires_html_fragments() -> None:
    result = _with_inline_widget_guidance(_request(None))

    assert result.system_message is not None
    assert "<html>" in result.system_message.text
    assert "fragment" in result.system_message.text


def test_guidance_is_idempotent() -> None:
    request = _with_inline_widget_guidance(_request("agent prompt"))

    result = _with_inline_widget_guidance(request)

    assert result is request
    assert result.system_message is not None
    assert result.system_message.text.count(INLINE_WIDGET_MARKER) == 1
