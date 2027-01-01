"""One chat outcome across stream retries, steering and approval pauses."""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from typing import Any

from langgraph.errors import GraphRecursionError

from octop.infra.agents.providers.health import provider_status, transient_model_failure
from octop.infra.gateway.process.usage_record import UsageTracker


@dataclass
class ChatTurn:
    id: str
    agent_id: str
    thread_id: str
    user_id: int
    expected: str | None
    usage: UsageTracker = field(default_factory=UsageTracker)
    recovery: dict[str, Any] = field(default_factory=dict)
    result: dict[str, Any] = field(default_factory=dict)
    stopped: bool = False
    announced: bool = False
    paused: bool = False
    finished: bool = False

    def __post_init__(self) -> None:
        self.result.update(
            id=self.id,
            started_at=time.time(),
            status="running",
            phase="started",
            resume_count=0,
            can_resume=False,
        )

    def bind(self, request: dict[str, Any]) -> None:
        # The private object is removed by AgentManager before request coercion.
        request["_octop_turn"] = self.recovery
        request["metadata"] = {**(request.get("metadata") or {}), "octop_turn_id": self.id}
        self.recovery["turn_id"] = self.id

    def progress(self, chunk: dict[str, Any]) -> None:
        count = self.result["resume_count"]
        if chunk["phase"] == "resuming":
            count += 1
            self.recovery.update(count=count)
            self.recovery.pop("checkpoint", None)
        self.result.update(
            phase=chunk["phase"],
            resume_count=count,
            max_attempts=self.recovery.get("maximum"),
            interruption=self.recovery.get("interruption"),
            retry_after=chunk.get("delay", 0),
        )
        chunk.update(self.result, turn_id=self.id)

    def finish(self, error: Exception | None = None) -> None:
        self.finished = True
        self.result.update(phase="ended", status="done", ended_at=time.time())
        if self.stopped:
            self.result.update(status="aborted", reason="user_cancelled")
        elif isinstance(error, GraphRecursionError):
            self.result.update(
                status="limit_reached",
                reason="recursion_limit",
                recursion_limit=self.recovery.get("recursion_limit"),
            )
        elif error is not None:
            code = provider_status(error)
            self.result.update(
                status="failed",
                reason="provider_error"
                if code
                else "stream_chunk_timeout"
                if type(error).__name__ == "StreamChunkTimeoutError"
                else "connection_error"
                if transient_model_failure(error)
                else "execution_error",
                provider_status=code,
            )
        if (
            error
            and not self.stopped
            and self.recovery.get("manual_allowed")
            and self.recovery.get("checkpoint")
        ):
            self.result.update(
                can_resume=True,
                _checkpoint=self.recovery["checkpoint"],
                _owner=self.user_id,
                _scope=self.recovery.get("scope"),
                _options=self.recovery.get("options", {}),
            )
        self.result["usage_state"] = (
            "unknown"
            if not self.usage.usage
            else "partial"
            if error or self.stopped or self.result["resume_count"]
            else "known"
        )

    def event(self) -> dict[str, Any]:
        return {
            "type": "turn",
            "turn_id": self.id,
            "result": {k: v for k, v in self.result.items() if not k.startswith("_")},
        }

    def encode(self) -> str:
        return json.dumps(self.result)
