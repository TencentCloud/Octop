"""Tell the desktop app when a turn is operating the desktop, and honor its Stop.

Each computer use tool call (the ``open-computer-use`` connector's MCP tools)
records the expert and the current action, which the desktop app shows on its
takeover banner. The turn's end clears it. After the user presses Stop on the
banner, the remaining computer use calls of that turn are refused.
"""

from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable, Callable
from typing import Any

from langchain.agents.middleware import AgentMiddleware
from langchain_core.messages import ToolMessage
from langgraph.config import get_config
from langgraph.prebuilt.tool_node import ToolCallRequest
from langgraph.types import Command

from octop.i18n import tr
from octop.i18n.loader import lookup
from octop.infra.control.computer_use import (
    ACTIVITY,
    COMPUTER_USE_CONNECTOR_KIND,
    ComputerUseActivity,
)

_SERVER_PREFIX = f"{COMPUTER_USE_CONNECTOR_KIND}__"
_STOPPED = (
    "The user pressed Stop on the computer use banner. Do not call computer use "
    "tools again in this turn. Tell the user you stopped and what was done so far."
)


def computer_use_tool(name: str) -> str | None:
    """Upstream tool name for a computer use MCP tool, else ``None``."""
    if not name.startswith(_SERVER_PREFIX):
        return None
    rest = name[len(_SERVER_PREFIX) :]
    _, sep, tool = rest.partition("_")
    return tool if sep and tool else None


def _session() -> str:
    try:
        configurable = get_config().get("configurable") or {}
    except RuntimeError:
        return "default"
    return str(configurable.get("thread_id") or "default")


class ComputerUseActivityMiddleware(AgentMiddleware[Any, Any]):
    def __init__(
        self,
        *,
        agent_name: str,
        locale: str = "en",
        activity: ComputerUseActivity | None = None,
    ) -> None:
        super().__init__()
        self._agent_name = agent_name
        self._locale = locale
        self._activity = activity or ACTIVITY
        self._started: dict[str, float] = {}

    def _action(self, tool: str, args: Any) -> str:
        label = lookup(f"tools.computer_use_{tool}", self._locale) or tool.replace("_", " ")
        text = tr("computer_use.activity", self._locale, action=label)
        app = args.get("app") if isinstance(args, dict) else None
        if isinstance(app, str) and app.strip():
            text = f"{text} · {app.strip()}"
        return text

    def _begin(self, request: ToolCallRequest) -> ToolMessage | None:
        """Record the call; a ToolMessage means it must not run."""
        call = request.tool_call
        tool = computer_use_tool(str(call.get("name") or ""))
        if tool is None:
            return None
        session = _session()
        started = self._started.setdefault(session, time.time())
        if self._activity.stopped_since(started):
            return ToolMessage(
                content=_STOPPED,
                tool_call_id=str(call.get("id") or ""),
                status="error",
            )
        self._activity.update(
            session,
            agent=self._agent_name,
            action=self._action(tool, call.get("args")),
            locale=self._locale,
        )
        return None

    def wrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], ToolMessage | Command[Any]],
    ) -> ToolMessage | Command[Any]:
        refused = self._begin(request)
        return refused if refused is not None else handler(request)

    async def awrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], Awaitable[ToolMessage | Command[Any]]],
    ) -> ToolMessage | Command[Any]:
        refused = await asyncio.to_thread(self._begin, request)
        return refused if refused is not None else await handler(request)

    def before_agent(self, state: Any, runtime: Any) -> None:
        # Stop applies to turns that were running when it was pressed.
        self._started[_session()] = time.time()

    async def abefore_agent(self, state: Any, runtime: Any) -> None:
        self.before_agent(state, runtime)

    def after_agent(self, state: Any, runtime: Any) -> None:
        session = _session()
        self._started.pop(session, None)
        self._activity.finish(session)

    async def aafter_agent(self, state: Any, runtime: Any) -> None:
        session = _session()
        self._started.pop(session, None)
        await asyncio.to_thread(self._activity.finish, session)


__all__ = ["ComputerUseActivityMiddleware", "computer_use_tool"]
