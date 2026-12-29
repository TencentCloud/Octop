"""Takeover state for the desktop banner, and the banner's Stop."""

from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Any

from langchain_core.messages import ToolMessage

from octop.infra.agents.middleware.computer_use_activity import (
    ComputerUseActivityMiddleware,
    computer_use_tool,
)
from octop.infra.control.computer_use import ACTIVITY_FILE, STOP_FILE, ComputerUseActivity

_TOOL = "open-computer-use__01ABC_click"


class _Request:
    def __init__(self, name: str, args: dict[str, Any] | None = None) -> None:
        self.tool_call = {"name": name, "args": args or {}, "id": "call-1"}


def _state(run_dir: Path) -> dict[str, Any]:
    return json.loads((run_dir / ACTIVITY_FILE).read_text(encoding="utf-8"))


def test_computer_use_tool_names() -> None:
    assert computer_use_tool(_TOOL) == "click"
    assert computer_use_tool("open-computer-use__01ABC_get_app_state") == "get_app_state"
    assert computer_use_tool("browser_use") is None
    assert computer_use_tool("qcc__x_search") is None


def test_activity_file_tracks_sessions(tmp_path: Path) -> None:
    activity = ComputerUseActivity(tmp_path)
    activity.update("t1", agent="电脑助手", action="正在点击 · TextEdit")
    state = _state(tmp_path)
    assert state["active"] is True
    assert state["agent"] == "电脑助手"
    assert state["action"] == "正在点击 · TextEdit"
    assert state["pid"] == os.getpid()

    activity.update("t2", agent="B", action="x")
    activity.finish("t2")
    assert _state(tmp_path)["agent"] == "电脑助手"  # t1 still running
    activity.finish("t1")
    assert _state(tmp_path)["active"] is False
    activity.finish("t1")  # idempotent


def test_middleware_records_action_and_clears_at_turn_end(tmp_path: Path) -> None:
    activity = ComputerUseActivity(tmp_path)
    mw = ComputerUseActivityMiddleware(agent_name="电脑助手", locale="zh", activity=activity)
    mw.before_agent({}, None)
    seen: list[str] = []

    def handler(request: Any) -> ToolMessage:
        seen.append(request.tool_call["name"])
        return ToolMessage(content="ok", tool_call_id="call-1")

    mw.wrap_tool_call(_Request(_TOOL, {"app": "TextEdit"}), handler)  # type: ignore[arg-type]
    assert seen == [_TOOL]
    assert _state(tmp_path)["action"] == "正在点击 · TextEdit"
    assert _state(tmp_path)["locale"] == "zh"

    mw.wrap_tool_call(_Request("read_file"), handler)  # type: ignore[arg-type]
    assert _state(tmp_path)["action"] == "正在点击 · TextEdit"  # other tools untouched

    mw.after_agent({}, None)
    assert _state(tmp_path)["active"] is False


def test_stop_refuses_running_turn_only(tmp_path: Path) -> None:
    activity = ComputerUseActivity(tmp_path)
    mw = ComputerUseActivityMiddleware(agent_name="A", activity=activity)

    def handler(_request: Any) -> ToolMessage:
        return ToolMessage(content="ok", tool_call_id="call-1")

    mw.before_agent({}, None)
    time.sleep(0.01)
    (tmp_path / STOP_FILE).touch()
    refused = mw.wrap_tool_call(_Request(_TOOL), handler)  # type: ignore[arg-type]
    assert isinstance(refused, ToolMessage) and refused.status == "error"
    assert "Stop" in str(refused.content)
    mw.after_agent({}, None)

    # The next turn starts after the Stop, so it runs.
    time.sleep(0.01)
    mw.before_agent({}, None)
    result = mw.wrap_tool_call(_Request(_TOOL), handler)  # type: ignore[arg-type]
    assert isinstance(result, ToolMessage) and result.content == "ok"
