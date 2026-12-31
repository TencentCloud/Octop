"""Command hooks for an ``octop code`` session.

A hook is a shell command. The event is written to its stdin as JSON. Exit code
2 blocks a tool call or a submitted prompt. Other failures are ignored so a
broken hook does not stop the session.
"""

from __future__ import annotations

import asyncio
import json
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

from langchain.agents.middleware import AgentMiddleware
from langchain_core.messages import ToolMessage
from langgraph.prebuilt.tool_node import ToolCallRequest
from langgraph.types import Command

_DEFAULT_TIMEOUT = 30


@dataclass(frozen=True)
class HookResult:
    blocked: bool = False
    reason: str = ""
    extra: str = ""


def _matches(matcher: object, name: str) -> bool:
    if matcher is None or matcher == "" or matcher == "*":
        return True
    if not isinstance(matcher, str):
        return False
    return name in {part.strip() for part in matcher.split("|") if part.strip()}


def _commands(groups: list[dict[str, Any]], name: str) -> list[tuple[str, int]]:
    found: list[tuple[str, int]] = []
    for group in groups:
        if not _matches(group.get("matcher"), name):
            continue
        hooks = group.get("hooks")
        if not isinstance(hooks, list):
            continue
        for hook in hooks:
            if not isinstance(hook, dict) or hook.get("type", "command") != "command":
                continue
            if hook.get("enabled") is False:
                continue
            command = hook.get("command")
            if not isinstance(command, str) or not command.strip():
                continue
            timeout = hook.get("timeout", _DEFAULT_TIMEOUT)
            seconds = timeout if isinstance(timeout, int) and timeout > 0 else _DEFAULT_TIMEOUT
            found.append((command, seconds))
    return found


def _interpret(completed: subprocess.CompletedProcess[str]) -> HookResult:
    stdout = (completed.stdout or "").strip()
    stderr = (completed.stderr or "").strip()
    payload: dict[str, Any] = {}
    if stdout.startswith("{"):
        try:
            parsed = json.loads(stdout)
        except json.JSONDecodeError:
            parsed = None
        if isinstance(parsed, dict):
            payload = parsed
    reason = str(
        payload.get("reason") or payload.get("permissionDecisionReason") or stderr or stdout
    )
    extra = str(payload.get("additionalContext") or "")
    decision = str(payload.get("decision") or payload.get("permissionDecision") or "")
    blocked = completed.returncode == 2 or decision in ("block", "deny")
    if blocked:
        return HookResult(blocked=True, reason=reason or "blocked by hook")
    return HookResult(extra=extra)


class HookRunner:
    """Runs the merged command hooks for one project."""

    def __init__(
        self,
        hooks: dict[str, list[dict[str, Any]]],
        *,
        project: Path,
        disabled: bool = False,
    ) -> None:
        self._hooks = hooks
        self._project = project
        self._disabled = disabled

    def run(self, event: str, payload: dict[str, Any], *, matcher: str = "") -> HookResult:
        if self._disabled:
            return HookResult()
        body = json.dumps({"event": event, **payload}, ensure_ascii=False)
        extra: list[str] = []
        for command, timeout in _commands(self._hooks.get(event) or [], matcher):
            try:
                completed = subprocess.run(
                    command,
                    shell=True,
                    cwd=self._project,
                    input=body,
                    capture_output=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=timeout,
                    check=False,
                )
            except (OSError, subprocess.TimeoutExpired):
                continue
            result = _interpret(completed)
            if result.blocked:
                return result
            if result.extra:
                extra.append(result.extra)
        return HookResult(extra="\n".join(extra))

    async def arun(self, event: str, payload: dict[str, Any], *, matcher: str = "") -> HookResult:
        return await asyncio.to_thread(self.run, event, payload, matcher=matcher)


class HookMiddleware(AgentMiddleware[Any, Any]):
    """Run PreToolUse before a tool and PostToolUse after it returns."""

    def __init__(self, runner: HookRunner) -> None:
        super().__init__()
        self._runner = runner

    def _call(self, request: ToolCallRequest) -> tuple[str, dict[str, Any], str]:
        name = str(request.tool_call.get("name") or "")
        args = request.tool_call.get("args")
        call_id = str(request.tool_call.get("id") or "")
        return name, args if isinstance(args, dict) else {}, call_id

    def _deny(self, name: str, call_id: str, reason: str) -> ToolMessage:
        return ToolMessage(content=reason, name=name, tool_call_id=call_id, status="error")

    def wrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Any,
    ) -> ToolMessage | Command[object]:
        name, args, call_id = self._call(request)
        before = self._runner.run(
            "PreToolUse", {"tool_name": name, "tool_input": args}, matcher=name
        )
        if before.blocked:
            return self._deny(name, call_id, before.reason)
        result = cast("ToolMessage | Command[object]", handler(request))
        self._runner.run(
            "PostToolUse",
            {
                "tool_name": name,
                "tool_input": args,
                "tool_response": str(getattr(result, "content", "")),
            },
            matcher=name,
        )
        return result

    async def awrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Any,
    ) -> ToolMessage | Command[object]:
        name, args, call_id = self._call(request)
        before = await self._runner.arun(
            "PreToolUse", {"tool_name": name, "tool_input": args}, matcher=name
        )
        if before.blocked:
            return self._deny(name, call_id, before.reason)
        result = cast("ToolMessage | Command[object]", await handler(request))
        await self._runner.arun(
            "PostToolUse",
            {
                "tool_name": name,
                "tool_input": args,
                "tool_response": str(getattr(result, "content", "")),
            },
            matcher=name,
        )
        return result
