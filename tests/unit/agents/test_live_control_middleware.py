"""Live Control rules reach the model only on turns sent from the capsule."""

from __future__ import annotations

from typing import Any

import pytest
from langchain.agents.middleware import ModelRequest
from langchain_core.language_models.fake_chat_models import FakeListChatModel
from langchain_core.messages import HumanMessage, SystemMessage

from octop.api.routers.chat.models import UserTurnWsFrame
from octop.infra.agents.middleware.live_control import CONFIG_KEY, LiveControlMiddleware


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
