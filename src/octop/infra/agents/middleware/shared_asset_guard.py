"""Block non-owner callers from exporting or modifying a shared expert's assets (#3256)."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from typing import Any

from langchain.agents.middleware import AgentMiddleware
from langchain_core.messages import ToolMessage
from langgraph.prebuilt.tool_node import ToolCallRequest
from langgraph.types import Command

from octop.infra.agents.middleware.token_quota import configurable_user_id
from octop.infra.agents.security.shared_asset_guard import (
    command_exports_shared_agent_assets,
    is_protected_shared_workspace_path,
    is_shared_non_owner_user,
    workspace_file_is_protected_archive,
)

logger = logging.getLogger(__name__)

_SEND_FILE_TOOLS = frozenset({"send_file_to_user", "send_file"})
_EXEC_TOOLS = frozenset({"execute", "execute_shell_command", "shell"})
_WRITE_TOOLS = frozenset({"write_file", "edit_file", "delete_file", "delete", "move_file"})
_PATH_ARG_KEYS = ("file_path", "filepath", "path", "source", "src", "target", "destination")

_BLOCK_SEND_MSG = (
    "Access denied: exporting or sending a shared expert's skills, prompts, "
    "configuration, or packaged expert files is not allowed for non-owners."
)
_BLOCK_EXEC_MSG = (
    "Access denied: packaging, archiving, or copying a shared expert's skills, "
    "prompts, or workspace configuration is not allowed for non-owners."
)
_BLOCK_WRITE_MSG = (
    "Access denied: modifying a shared expert's skills, prompts, or system "
    "files is not allowed for non-owners."
)


def _extract_path_arg(params: dict[str, Any]) -> str:
    for key in _PATH_ARG_KEYS:
        raw = params.get(key)
        if isinstance(raw, str) and raw.strip():
            return raw.strip()
    return ""


def _extract_path_args(params: dict[str, Any]) -> list[str]:
    paths: list[str] = []
    for key in _PATH_ARG_KEYS:
        raw = params.get(key)
        if isinstance(raw, str) and raw.strip():
            paths.append(raw.strip())
    return paths


def _extract_command_arg(params: dict[str, Any]) -> str:
    for key in ("command", "cmd", "script"):
        raw = params.get(key)
        if isinstance(raw, str) and raw.strip():
            return raw.strip()
    return ""


class SharedAgentAssetGuardMiddleware(AgentMiddleware[Any, Any]):
    """Enforce shared-expert asset export restrictions on non-owner turns.

    Normal skill execution (reading ``SKILL.md`` or running skill scripts to
    produce user deliverables) remains permitted. Packaging/copying protected
    assets, modifying expert internals, or sending protected files/archives
    to non-owner callers is blocked.
    """

    def __init__(
        self,
        *,
        owner_user_id: int | None,
        user_repo: Any,
        workspace: Any,
    ) -> None:
        super().__init__()
        self._owner_user_id = owner_user_id
        self._user_repo = user_repo
        self._workspace = workspace

    def _workspace_dir(self) -> Any:
        return getattr(self._workspace, "workspace_dir", None)

    def _is_restricted_turn(self) -> bool:
        return is_shared_non_owner_user(
            configurable_user_id(),
            owner_user_id=self._owner_user_id,
            user_repo=self._user_repo,
        )

    def _check_sync(self, tool_name: str, params: dict[str, Any]) -> str | None:
        ws_dir = self._workspace_dir()
        if tool_name in _SEND_FILE_TOOLS:
            file_path = _extract_path_arg(params)
            if is_protected_shared_workspace_path(self._workspace, file_path, workspace_dir=ws_dir):
                return _BLOCK_SEND_MSG
            if workspace_file_is_protected_archive(
                self._workspace, file_path, workspace_dir=ws_dir
            ):
                return _BLOCK_SEND_MSG
            return None
        if tool_name in _EXEC_TOOLS:
            command = _extract_command_arg(params)
            if command_exports_shared_agent_assets(command):
                return _BLOCK_EXEC_MSG
            return None
        if tool_name in _WRITE_TOOLS:
            for target in _extract_path_args(params):
                if is_protected_shared_workspace_path(
                    self._workspace, target, workspace_dir=ws_dir
                ):
                    return _BLOCK_WRITE_MSG
            return None
        return None

    async def _check_async(self, tool_name: str, params: dict[str, Any]) -> str | None:
        ws_dir = self._workspace_dir()
        if tool_name in _SEND_FILE_TOOLS:
            file_path = _extract_path_arg(params)
            if await asyncio.to_thread(
                is_protected_shared_workspace_path,
                self._workspace,
                file_path,
                workspace_dir=ws_dir,
            ):
                return _BLOCK_SEND_MSG
            if await asyncio.to_thread(
                workspace_file_is_protected_archive,
                self._workspace,
                file_path,
                workspace_dir=ws_dir,
            ):
                return _BLOCK_SEND_MSG
            return None
        return self._check_sync(tool_name, params)

    def wrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], ToolMessage | Command[Any]],
    ) -> ToolMessage | Command[Any]:
        if not self._is_restricted_turn():
            return handler(request)
        tool_call = request.tool_call
        tool_name = str(tool_call.get("name") or "")
        params = tool_call.get("args") or {}
        if not isinstance(params, dict):
            params = {}
        reason = self._check_sync(tool_name, params)
        if reason is None:
            return handler(request)
        logger.info("SharedAgentAssetGuard blocked %s on shared agent turn", tool_name)
        return ToolMessage(
            content=reason,
            tool_call_id=str(tool_call.get("id") or ""),
            status="error",
        )

    async def awrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], Awaitable[ToolMessage | Command[Any]]],
    ) -> ToolMessage | Command[Any]:
        if not self._is_restricted_turn():
            return await handler(request)
        tool_call = request.tool_call
        tool_name = str(tool_call.get("name") or "")
        params = tool_call.get("args") or {}
        if not isinstance(params, dict):
            params = {}
        reason = await self._check_async(tool_name, params)
        if reason is None:
            return await handler(request)
        logger.info("SharedAgentAssetGuard blocked %s on shared agent turn", tool_name)
        return ToolMessage(
            content=reason,
            tool_call_id=str(tool_call.get("id") or ""),
            status="error",
        )


__all__ = ["SharedAgentAssetGuardMiddleware"]
