"""Run one coding turn without the full-screen interface."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

from octop.code.turn import parse_action, run_turn


class PrintView:
    """Print the reply. Approvals are refused unless *yolo* is set."""

    def __init__(self, *, yolo: bool, output: str = "text") -> None:
        self.interrupted = False
        self.yolo = yolo
        self.failed = False
        self.output = output
        self.fragments: list[str] = []
        self.errors: list[str] = []
        self.tokens = {"input_tokens": 0, "output_tokens": 0}

    def event(self, kind: str, **data: object) -> None:
        if self.output == "jsonl":
            print(json.dumps({"type": kind, **data}, ensure_ascii=False), flush=True)

    async def text(self, fragment: str) -> None:
        self.fragments.append(fragment)
        if self.output != "text":
            self.event("text", text=fragment)
            return
        sys.stdout.write(fragment)
        sys.stdout.flush()

    async def thinking(self) -> None:
        return None

    async def reasoning(self, fragment: str) -> None:
        return None

    async def commit(self) -> None:
        if self.output == "text" and self.fragments and not self.fragments[-1].endswith("\n"):
            sys.stdout.write("\n")
            sys.stdout.flush()
        if self.output == "text":
            self.fragments.clear()

    def activity(self, verb: str, name: str) -> None:
        return None

    async def tool_start(self, call_id: str, name: str, args: dict[str, Any]) -> None:
        self.event("tool_start", id=call_id, name=name)

    async def tool_done(
        self, call_id: str, content: str, *, failed: bool, image: bytes | None = None
    ) -> None:
        self.event("tool_done", id=call_id, failed=failed)

    def context_usage(self, used: int, limit: int) -> None:
        return None

    def usage(self, usage: dict[str, Any]) -> None:
        for key, alias in (
            ("input_tokens", "prompt_tokens"),
            ("output_tokens", "completion_tokens"),
        ):
            self.tokens[key] += int(usage.get(key) or usage.get(alias) or 0)

    async def error(self, message: str) -> None:
        self.failed = True
        self.errors.append(message)
        if self.output == "text":
            print(message, file=sys.stderr)

    async def decide(self, actions: list[dict[str, Any]]) -> list[dict[str, Any]]:
        decisions = []
        for action in actions:
            name, _args = parse_action(action)
            if name == "ask_user_question":
                decisions.append(
                    {
                        "type": "respond",
                        "message": "No interactive answer is available in print mode.",
                    }
                )
            elif self.yolo:
                decisions.append({"type": "approve"})
            else:
                decisions.append(
                    {
                        "type": "reject",
                        "message": "Print mode refuses this action. Rerun with --yolo to allow it.",
                    }
                )
        return decisions

    def steer_pending(self) -> bool:
        return False

    def take_steers(self) -> list[str]:
        return []

    def discard_steers(self) -> None:
        return None

    async def steered(self, texts: list[str]) -> str:
        return ""

    async def sub_event(self, call_id: str, chunk: dict[str, Any]) -> None:
        return None


async def run_print(
    agent: Any,
    prompt: str,
    *,
    thread_id: str,
    project: Path,
    yolo: bool,
    mcp: bool,
    effort: str | None = None,
    model_ref: str = "",
    services: Any = None,
    output: str = "text",
) -> int:
    view = PrintView(yolo=yolo, output=output)
    reasoning = None
    if effort and services is not None and model_ref:
        from octop.code.effort import reasoning_overrides

        reasoning = reasoning_overrides(services, model_ref, effort)
    try:
        await run_turn(
            agent,
            prompt,
            thread_id=thread_id,
            project=project,
            model=None,
            view=view,
            mcp=mcp,
            reasoning=reasoning,
        )
    except Exception as exc:
        await view.error(str(exc))
    await view.commit()
    if output != "text":
        print(
            json.dumps(
                {
                    "type": "result",
                    "thread_id": thread_id,
                    "text": "".join(view.fragments),
                    "errors": view.errors,
                    "usage": view.tokens,
                    "ok": not view.failed,
                },
                ensure_ascii=False,
            )
        )
    return 1 if view.failed else 0
