"""Force browser tool calls onto the current user's isolated profile."""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from langchain.agents.middleware import AgentMiddleware
from langchain_core.messages import ToolMessage
from langgraph.config import get_config
from langgraph.prebuilt.tool_node import ToolCallRequest
from langgraph.types import Command

from octop.infra.control.browser.bundled import browser_enabled
from octop.infra.utils.browser_media import (
    parse_octop_user_id,
    resolve_agent_screenshot_path,
    user_browser_profile,
)

logger = logging.getLogger(__name__)

_BROWSER_TOOL = "browser_use"
_SCREENSHOT_ACTIONS = frozenset({"screenshot", "snapshot"})
_MISSING_USER = (
    "browser_use blocked: the current turn has no Octop user id, "
    "so a browser profile cannot be isolated."
)
_NOT_ENABLED = (
    "browser_use blocked: Chromium is installed but not enabled. "
    "Ask the user to enable it on the Remote Browser page."
)


def _bind_browser_profile(
    request: ToolCallRequest,
    *,
    workspace_dir: Path | None = None,
) -> ToolCallRequest | ToolMessage:
    tool_call = request.tool_call
    if str(tool_call.get("name") or "") != _BROWSER_TOOL:
        return request

    if not browser_enabled():
        return ToolMessage(
            content=_NOT_ENABLED,
            tool_call_id=str(tool_call.get("id") or ""),
            status="error",
        )

    configurable = dict(get_config().get("configurable") or {})
    user_id = parse_octop_user_id(configurable.get("user"))
    if user_id is None:
        logger.warning("browser_use blocked: configurable.user is missing or invalid")
        return ToolMessage(
            content=_MISSING_USER,
            tool_call_id=str(tool_call.get("id") or ""),
            status="error",
        )

    raw_args = tool_call.get("args")
    args = dict(raw_args) if isinstance(raw_args, dict) else {}
    args["profile"] = user_browser_profile(user_id)
    if workspace_dir is not None:
        action = str(args.get("action") or "").strip()
        if action in _SCREENSHOT_ACTIONS:
            try:
                resolved_path = resolve_agent_screenshot_path(workspace_dir, args.get("path"))
            except (ValueError, OSError) as exc:
                return ToolMessage(
                    content=f"browser_use blocked: {exc}",
                    tool_call_id=str(tool_call.get("id") or ""),
                    status="error",
                )
            args["path"] = str(resolved_path)
    return request.override(tool_call={**tool_call, "args": args})


class BrowserProfileMiddleware(AgentMiddleware[Any, Any]):
    """Prevent model-selected profiles from crossing Octop user boundaries."""

    def __init__(self, *, workspace_dir: Path | None = None) -> None:
        super().__init__()
        self._workspace_dir = Path(workspace_dir) if workspace_dir is not None else None

    def wrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], ToolMessage | Command[Any]],
    ) -> ToolMessage | Command[Any]:
        bound = _bind_browser_profile(request, workspace_dir=self._workspace_dir)
        if isinstance(bound, ToolMessage):
            return bound
        return handler(bound)

    async def awrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], Awaitable[ToolMessage | Command[Any]]],
    ) -> ToolMessage | Command[Any]:
        bound = _bind_browser_profile(request, workspace_dir=self._workspace_dir)
        if isinstance(bound, ToolMessage):
            return bound
        return await handler(bound)


__all__ = ["BrowserProfileMiddleware"]
