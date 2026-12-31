"""Live Control rules reach the model only on turns sent from the capsule."""

from __future__ import annotations

import asyncio
from typing import Any

import pytest
from langchain.agents.middleware import ModelRequest, ModelResponse
from langchain_core.language_models.fake_chat_models import FakeListChatModel
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage

from octop.api.routers.chat.models import UserTurnWsFrame
from octop.infra.agents.middleware.live_control import (
    CONFIG_KEY,
    LIVE_CONTROL_SURFACE,
    MODEL_CALLS,
    LiveControlMiddleware,
)


def _system_text(monkeypatch: pytest.MonkeyPatch, surface: Any) -> str:
    monkeypatch.setattr(
        "octop.infra.agents.middleware.live_control.get_config",
        lambda: {"configurable": {CONFIG_KEY: surface}},
    )
    request: ModelRequest[Any] = ModelRequest(
        model=FakeListChatModel(responses=["ok"]),
        messages=[HumanMessage("open the editor")],
        system_message=SystemMessage(content="agent-prompt"),
        tools=[],
        state={"messages": []},
        runtime=None,  # type: ignore[arg-type]
    )
    seen: list[str] = []

    def handler(req: ModelRequest[Any]) -> Any:
        seen.append(req.system_message.text if req.system_message else "")

    LiveControlMiddleware().wrap_model_call(request, handler)
    return seen[0]


def test_rules_follow_the_agent_prompt(monkeypatch: pytest.MonkeyPatch) -> None:
    text = _system_text(monkeypatch, "live_control")
    assert text.startswith("agent-prompt")
    assert "ask_user_question" in text


@pytest.mark.parametrize("surface", [None, "chat"])
def test_other_turns_are_untouched(monkeypatch: pytest.MonkeyPatch, surface: Any) -> None:
    assert _system_text(monkeypatch, surface) == "agent-prompt"


def test_surface_survives_the_ws_frame() -> None:
    frame = UserTurnWsFrame.model_validate({"text": "hi", "surface": "live_control"})
    assert frame.to_turn_body().surface == "live_control"


@pytest.mark.asyncio
@pytest.mark.parametrize(("surface", "expected"), [("live_control", ["start", "said"]), (None, [])])
async def test_new_input_interrupts_only_a_running_model_call(
    monkeypatch: pytest.MonkeyPatch, surface: Any, expected: list[str]
) -> None:
    monkeypatch.setattr(
        "octop.infra.agents.middleware.live_control.get_config",
        lambda: {"configurable": {CONFIG_KEY: surface, "thread_id": "t1"}},
    )
    request: ModelRequest[Any] = ModelRequest(
        model=FakeListChatModel(responses=["ok"]),
        messages=[HumanMessage("open the editor")],
        system_message=None,
        tools=[],
        state={"messages": []},
        runtime=None,  # type: ignore[arg-type]
    )
    fired: list[str] = []
    label = ["start"]
    MODEL_CALLS.watch("t1", lambda: fired.append(label[0]))

    async def handler(_req: ModelRequest[Any]) -> Any:
        label[0] = "said"
        MODEL_CALLS.poke("t1")
        MODEL_CALLS.poke("another-thread")

    try:
        MODEL_CALLS.poke("t1")
        await LiveControlMiddleware().awrap_model_call(request, handler)
        # Tools run from here on: an action that has started is left to finish.
        MODEL_CALLS.poke("t1")
    finally:
        MODEL_CALLS.unwatch("t1")
    assert fired == expected


@pytest.mark.asyncio
async def test_screenshot_of_an_interrupted_call_is_shown_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "octop.infra.agents.middleware.live_control.get_config",
        lambda: {"configurable": {CONFIG_KEY: "live_control", "thread_id": "t1"}},
    )
    shot = [{"type": "image", "base64": "aGk=", "mime_type": "image/png"}]
    offloaded = [{"type": "text", "text": "[image offloaded: path=.media-cache/x.png]"}]

    def request(content: list[Any], *more: Any) -> ModelRequest[Any]:
        return ModelRequest(
            model=FakeListChatModel(responses=["ok"]),
            messages=[
                HumanMessage("open the editor", id="h1"),
                AIMessage("", id="a1"),
                ToolMessage(content, tool_call_id="c1", id="m1"),
                *more,
            ],
            system_message=None,
            tools=[],
            state={"messages": []},
            runtime=None,  # type: ignore[arg-type]
        )

    seen: list[Any] = []

    async def interrupted(_req: ModelRequest[Any]) -> Any:
        raise asyncio.CancelledError

    async def answered(req: ModelRequest[Any]) -> Any:
        seen.append(req.messages[2].content)

    middleware = LiveControlMiddleware()
    with pytest.raises(asyncio.CancelledError):
        await middleware.awrap_model_call(request(shot), interrupted)
    said = HumanMessage("and add the date", id="h2")
    await middleware.awrap_model_call(request(offloaded, said), answered)
    await middleware.awrap_model_call(request(offloaded, said), answered)
    assert seen == [shot, offloaded]


@pytest.mark.asyncio
async def test_unseen_screenshot_is_not_restored_into_a_finished_task(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """After Stop the reply lands, so the next task must not revive the shot."""
    monkeypatch.setattr(
        "octop.infra.agents.middleware.live_control.get_config",
        lambda: {"configurable": {CONFIG_KEY: "live_control", "thread_id": "t1"}},
    )
    shot = [{"type": "image", "base64": "aGk=", "mime_type": "image/png"}]
    offloaded = [{"type": "text", "text": "[image offloaded]"}]
    middleware = LiveControlMiddleware()

    async def interrupted(_req: ModelRequest[Any]) -> Any:
        raise asyncio.CancelledError

    first: ModelRequest[Any] = ModelRequest(
        model=FakeListChatModel(responses=["ok"]),
        messages=[
            HumanMessage("open the editor", id="h1"),
            AIMessage("", id="a1"),
            ToolMessage(shot, tool_call_id="c1", id="m1"),
        ],
        system_message=None,
        tools=[],
        state={"messages": []},
        runtime=None,  # type: ignore[arg-type]
    )
    with pytest.raises(asyncio.CancelledError):
        await middleware.awrap_model_call(first, interrupted)

    seen: list[Any] = []

    async def answered(req: ModelRequest[Any]) -> Any:
        seen.append(req.messages[2].content)

    finished: ModelRequest[Any] = ModelRequest(
        model=FakeListChatModel(responses=["ok"]),
        messages=[
            HumanMessage("open the editor", id="h1"),
            AIMessage("", id="a1"),
            ToolMessage(offloaded, tool_call_id="c1", id="m1"),
            AIMessage("stopped", id="a2"),
            HumanMessage("new task", id="h2"),
        ],
        system_message=None,
        tools=[],
        state={"messages": []},
        runtime=None,  # type: ignore[arg-type]
    )
    await middleware.awrap_model_call(finished, answered)
    assert seen == [offloaded]


def test_keep_unseen_refreshes_recency() -> None:
    middleware = LiveControlMiddleware()
    shot = [{"type": "image", "base64": "aGk=", "mime_type": "image/png"}]

    def keep(thread_id: str) -> None:
        request: ModelRequest[Any] = ModelRequest(
            model=FakeListChatModel(responses=["ok"]),
            messages=[ToolMessage(shot, tool_call_id="c", id=f"m-{thread_id}")],
            system_message=None,
            tools=[],
            state={"messages": []},
            runtime=None,  # type: ignore[arg-type]
        )
        middleware._keep_unseen(thread_id, request)

    for index in range(32):
        keep(f"t{index}")
    keep("t0")  # Still active: must not be the one evicted next.
    keep("t32")
    assert "t0" in middleware._unseen
    assert "t1" not in middleware._unseen


@pytest.mark.asyncio
async def test_computer_use_rules_injected_for_regular_chat_when_ocu_enabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    middleware = LiveControlMiddleware()
    monkeypatch.setattr(
        "octop.infra.agents.middleware.live_control.get_config",
        lambda: {"configurable": {"mcp_servers": ["open-computer-use__abc123"]}},
    )
    seen: list[str] = []

    async def handler(req: ModelRequest[Any]) -> ModelResponse[Any]:
        text = req.system_message.text if req.system_message else ""
        seen.append(text)
        return ModelResponse(result=[AIMessage("ok")])

    request: ModelRequest[Any] = ModelRequest(
        model=FakeListChatModel(responses=["ok"]),
        messages=[HumanMessage("open editor")],
        system_message=None,
        tools=[],
        state={"messages": []},
        runtime=None,  # type: ignore[arg-type]
    )
    await middleware.awrap_model_call(request, handler)
    assert len(seen) == 1
    assert "# Computer Use" in seen[0]
    assert "# Live Control" not in seen[0]
    assert "never pass `null`" in seen[0]


@pytest.mark.asyncio
async def test_computer_use_rules_combined_with_live_control_rules(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    middleware = LiveControlMiddleware()
    monkeypatch.setattr(
        "octop.infra.agents.middleware.live_control.get_config",
        lambda: {
            "configurable": {
                CONFIG_KEY: LIVE_CONTROL_SURFACE,
                "thread_id": "t_ocu",
                "mcp_servers": ["open-computer-use__abc123"],
            }
        },
    )
    seen: list[str] = []

    async def handler(req: ModelRequest[Any]) -> ModelResponse[Any]:
        text = req.system_message.text if req.system_message else ""
        seen.append(text)
        return ModelResponse(result=[AIMessage("ok")])

    request: ModelRequest[Any] = ModelRequest(
        model=FakeListChatModel(responses=["ok"]),
        messages=[HumanMessage("open editor")],
        system_message=None,
        tools=[],
        state={"messages": []},
        runtime=None,  # type: ignore[arg-type]
    )
    await middleware.awrap_model_call(request, handler)
    assert len(seen) == 1
    assert "# Live Control" in seen[0]
    assert "# Computer Use" in seen[0]
