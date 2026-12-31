"""One user turn: stream it, report to the screen, resume after each approval."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Protocol

from langchain_core.callbacks import AsyncCallbackHandler
from langgraph.config import get_stream_writer

from octop.code.images import image_bytes, message_text
from octop.code.policy import printable
from octop.infra.agents.conversation_mode import ConversationMode, stamp_conversation_mode
from octop.infra.agents.middleware.project_workspace import WORKSPACE_CWD_KEY

REJECTED = "The user rejected this"
_CALL_REJECTED = re.compile(
    r"^User rejected the tool call for `[^`]*` with reason: (.*)$",
    re.S,
)


def rejection_reason(content: str) -> str | None:
    """The user's reason when a tool result is a rejection. ``None`` if it is not one."""
    text = content.strip()
    matched = _CALL_REJECTED.match(text)
    if matched:
        text = matched.group(1).strip()
    elif text.startswith("User rejected the tool call for "):
        return ""
    elif not text.startswith(REJECTED):
        return None
    if text.startswith(REJECTED):
        text = text.removeprefix(REJECTED).lstrip(": ").strip()
    return text


# Same bounds as the dashboard steer queue.
STEER_DEPTH_CAP = 8
STEER_CONTINUATION_CAP = 8
STEER_TEXT_CAP_BYTES = 200_000


class _AttemptEvents(AsyncCallbackHandler):
    """Keep a failed attempt ordered with its tokens, including during retries."""

    async def on_llm_error(self, error: BaseException, **kwargs: Any) -> None:
        if isinstance(error, Exception):
            get_stream_writer()({"type": "code.discard_partial"})


class TurnView(Protocol):
    """What a turn needs from the screen."""

    interrupted: bool

    async def text(self, fragment: str) -> None: ...
    async def thinking(self) -> None: ...
    async def reasoning(self, fragment: str) -> None: ...
    async def commit(self) -> None: ...
    def activity(self, verb: str, name: str) -> None: ...
    async def tool_start(self, call_id: str, name: str, args: dict[str, Any]) -> None: ...
    async def tool_done(
        self, call_id: str, content: str, *, failed: bool, image: bytes | None = None
    ) -> None: ...
    def context_usage(self, used: int, limit: int) -> None: ...
    def usage(self, usage: dict[str, Any]) -> None: ...
    async def error(self, message: str) -> None: ...
    async def decide(self, actions: list[dict[str, Any]]) -> list[dict[str, Any]]: ...
    def steer_pending(self) -> bool: ...
    def take_steers(self) -> list[str]: ...
    def discard_steers(self) -> None: ...
    async def steered(self, texts: list[str]) -> str | list[dict[str, Any]]: ...
    async def sub_event(self, call_id: str, chunk: dict[str, Any]) -> None: ...


def _open(factory: Any, *args: Any, **kwargs: Any) -> Any:
    """Call a stream factory. Test doubles may not accept subgraph options."""
    try:
        return factory(*args, **kwargs)
    except TypeError:
        return factory(*args)


def _remember(chunk: dict[str, Any], owners: dict[str, str]) -> str:
    """Parent task call that owns this nested event. Empty for the parent itself."""
    ns = "/".join(str(part) for part in chunk.get("ns") or ())
    call_id = str(chunk.get("subagent") or "")
    if ns and call_id:
        owners[ns] = call_id
    if call_id:
        return call_id
    return owners.get(ns, "") if ns else ""


def parse_action(action: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    raw = action.get("args")
    args = json.loads(raw) if isinstance(raw, str) else dict(raw or {})
    return str(action.get("name", "")), args


async def run_turn(
    agent: Any,
    content: str | list[dict[str, Any]],
    *,
    thread_id: str,
    project: Path,
    model: str | None,
    view: TurnView,
    conversation_mode: ConversationMode | None = None,
    mcp: bool = False,
    reasoning: dict[str, Any] | None = None,
) -> None:
    from octop.code.settings import agent_hooks

    hooks = agent_hooks(agent)
    prompt = content if isinstance(content, str) else ""
    if hooks is not None and prompt:
        decision = await hooks.arun("UserPromptSubmit", {"prompt": prompt})
        if decision.blocked:
            await view.error(decision.reason)
            return
        if decision.extra:
            content = f"{prompt}\n\n{decision.extra}"
    continuations = 0
    while True:
        await _stream_once(
            agent,
            content,
            thread_id=thread_id,
            project=project,
            model=model,
            view=view,
            conversation_mode=conversation_mode,
            mcp=mcp,
            reasoning=reasoning,
        )
        if view.interrupted or not view.steer_pending():
            break
        if continuations >= STEER_CONTINUATION_CAP:
            view.discard_steers()
            break
        texts = view.take_steers()
        if not texts:
            break
        continuations += 1
        content = await view.steered(texts)
    if hooks is not None and not view.interrupted:
        await hooks.arun("Stop", {"prompt": prompt})


async def _stream_once(
    agent: Any,
    content: str | list[dict[str, Any]],
    *,
    thread_id: str,
    project: Path,
    model: str | None,
    view: TurnView,
    conversation_mode: ConversationMode | None = None,
    mcp: bool = False,
    reasoning: dict[str, Any] | None = None,
) -> None:
    request: dict[str, Any] = {
        "messages": [{"role": "user", "content": content}],
        "thread_id": thread_id,
        "source": "code",
        "configurable": {WORKSPACE_CWD_KEY: str(project)},
        **({"model": model} if model else {}),
    }
    # Only a live transcript can retract text already displayed.
    discard_partial = getattr(view, "discard_partial", None)
    if discard_partial is not None:
        request["callbacks"] = [_AttemptEvents()]
    if conversation_mode:
        stamp_conversation_mode(request, conversation_mode)
    if mcp and conversation_mode not in ("ask", "plan"):
        request["mcp_use_default"] = True
    if reasoning:
        request["configurable"]["octop_reasoning_overrides"] = reasoning
    stream = _open(
        agent.stream,
        request,
        subgraphs=True,
    )
    # A tool result chunk can replay history; only calls of this turn are shown.
    pending: set[str] = set()
    owners: dict[str, str] = {}
    while True:
        actions: list[dict[str, Any]] = []
        seen_interrupts: set[str] = set()
        saw_tool_result = False
        preempted = False
        async for chunk in stream:
            if view.interrupted:
                break
            kind = chunk.get("type")
            owner = _remember(chunk, owners)
            nested = bool(owner or chunk.get("ns"))
            if preempted and kind not in ("done", "error"):
                continue
            if (
                not nested
                and not preempted
                and kind in ("token", "reasoning", "tool_call_chunk")
                and saw_tool_result
                and view.steer_pending()
            ):
                # First model output after the tool batch. The checkpoint still
                # ends at the tool results, so this chunk is not shown.
                preempted = True
                agent.cancel(thread_id)
                continue
            if kind == "hitl_required":
                request = chunk.get("request") or {}
                request = request.get("value", request)
                incoming = list(request.get("action_requests") or [])
                interrupt_id = chunk.get("interrupt_id")
                # One interrupt can be delivered twice: once from the subagent
                # and again from the parent, and the stream compat patch can
                # repeat the same event. Distinct interrupt ids are separate
                # pauses and all of them have to be answered.
                if isinstance(interrupt_id, str) and interrupt_id:
                    if interrupt_id not in seen_interrupts:
                        seen_interrupts.add(interrupt_id)
                        actions.extend(incoming)
                else:
                    actions = incoming
            elif nested:
                if kind == "usage":
                    view.usage(chunk.get("usage") or {})
                elif owner:
                    await view.sub_event(owner, chunk)
            elif kind == "custom" and chunk.get("data") == {"type": "code.discard_partial"}:
                if discard_partial is not None:
                    await discard_partial()
            else:
                await _show(chunk, view, pending)
            if kind == "tool_result" and not nested:
                saw_tool_result = True
        await view.commit()
        if view.interrupted or not actions:
            return
        decisions = await view.decide(actions)
        if view.interrupted:
            return
        stream = agent.resume_hitl(
            thread_id, decisions, subgraphs=True, configurable={WORKSPACE_CWD_KEY: str(project)}
        )


async def _show(chunk: dict[str, Any], view: TurnView, pending: set[str]) -> None:
    kind = chunk.get("type")
    if kind == "token":
        await view.text(printable(str(chunk.get("content", ""))))
    elif kind == "reasoning":
        await view.reasoning(printable(str(chunk.get("content", ""))))
    elif kind == "tool_call_chunk" and chunk.get("id"):
        # Only the first piece of a streamed call carries its id and name.
        await view.commit()
        view.activity("preparing", printable(str(chunk.get("name", ""))))
    elif kind == "state_update" and chunk.get("node") == "model":
        # A model message is complete: its text goes above the tools it calls.
        await view.commit()
        for message in (chunk.get("data") or {}).get("messages") or []:
            usage = (getattr(message, "additional_kwargs", None) or {}).get("context_usage")
            if usage:
                view.context_usage(
                    int(usage.get("used_tokens") or 0), int(usage.get("max_tokens") or 0)
                )
            for call in getattr(message, "tool_calls", None) or []:
                pending.add(call["id"])
                await view.tool_start(call["id"], call["name"], call["args"])
    elif kind == "tool_result":
        await view.commit()
        for message in chunk.get("messages") or []:
            call_id = getattr(message, "tool_call_id", "")
            if call_id in pending:
                pending.discard(call_id)
                image = (
                    None
                    if getattr(message, "status", "success") == "error"
                    else image_bytes(message)
                )
                await view.tool_done(
                    call_id,
                    "" if image else printable(message_text(message)),
                    failed=getattr(message, "status", "success") == "error",
                    image=image,
                )
        await view.thinking()
    elif kind == "usage":
        view.usage(chunk.get("usage") or {})
    elif kind == "error":
        await view.commit()
        await view.error(printable(str(chunk.get("message", "error"))))
