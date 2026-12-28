"""Orchestrate project → store → live publish. Observe never fails the caller."""

from __future__ import annotations

import json
import logging
import threading
import time
from collections.abc import Iterator
from dataclasses import asdict, dataclass, field, replace
from typing import Any

from octop.infra.history.trajectory.live import TrajectoryLiveBus
from octop.infra.history.trajectory.metrics import TrajectoryMetrics, aggregate_metrics
from octop.infra.history.trajectory.projector import project_harness_chunk
from octop.infra.history.trajectory.settings import TRAJECTORY_RETENTION_USER_TURNS
from octop.infra.history.trajectory.store import TrajectoryStore
from octop.infra.history.trajectory.types import TrajectoryEvent

logger = logging.getLogger(__name__)
_METRICS_CACHE_TTL_S = 1.0
_LIVE_UPDATE_INTERVAL_S = 0.05


@dataclass
class _ThreadInFlight:
    assistant: TrajectoryEvent | None = None
    usage_target: TrajectoryEvent | None = None
    tools: dict[str, TrajectoryEvent] = field(default_factory=dict)
    tool_started_ts: dict[str, float] = field(default_factory=dict)
    dirty_tools: set[str] = field(default_factory=set)
    #: Synthetic ASSISTANT "(tool call only)" already emitted for the current tool burst.
    tool_call_only: bool = False
    #: Active turn id when harness chunks omit ``turn_id``.
    turn_id: str | None = None
    turn_seq: int = 0
    #: System message already stored for ``model_system_turn_id``.
    model_system_text: str | None = None
    model_system_turn_id: str | None = None
    next_seq: int | None = None
    system_seen: bool | None = None
    last_publish_at: dict[str, float] = field(default_factory=dict)


@dataclass(frozen=True)
class _CachedMetrics:
    value: TrajectoryMetrics
    expires_at: float


class TrajectoryService:
    def __init__(self, store: TrajectoryStore, bus: TrajectoryLiveBus) -> None:
        self._store = store
        self._bus = bus
        self._inflight: dict[str, _ThreadInFlight] = {}
        self._metrics_cache: dict[str, _CachedMetrics] = {}
        # Turns run concurrently and their writes are off the event loop.
        # Per-thread re-entrant locks prevent unrelated threads from waiting on
        # each other's DB I/O while keeping user-turn finish re-entrant.
        self._locks_guard = threading.Lock()
        self._thread_locks: dict[str, threading.RLock] = {}

    def _lock_for(self, thread_id: str) -> threading.RLock:
        with self._locks_guard:
            lock = self._thread_locks.get(thread_id)
            if lock is None:
                lock = threading.RLock()
                self._thread_locks[thread_id] = lock
            return lock

    def observe_chunk(self, agent_id: str, thread_id: str, chunk: dict[str, Any]) -> None:
        with self._lock_for(thread_id):
            self._observe_chunk(agent_id, thread_id, chunk)

    def try_observe_in_memory(self, agent_id: str, thread_id: str, chunk: dict[str, Any]) -> bool:
        """Merge token/reasoning deltas without thread hops or DB I/O when safe.

        Returns ``False`` when the caller should fall back to ``_offloop``
        (no open assistant row yet, lock contention, or non-assistant event).
        """
        if chunk.get("type") not in ("token", "reasoning"):
            return False
        lock = self._lock_for(thread_id)
        if not lock.acquire(blocking=False):
            return False
        try:
            state = self._inflight.get(thread_id)
            if state is None or state.assistant is None:
                return False
            events = project_harness_chunk(chunk, agent_id=agent_id, thread_id=thread_id, seq=0)
            if not events:
                return False
            current = state.assistant
            merged_events: list[TrajectoryEvent] = []
            for event in events:
                if event.kind != "assistant":
                    return False
                event = self._with_thread_defaults(event)
                if not _same_assistant_request(current, event):
                    return False
                current = _merge_assistant(current, event)
                merged_events.append(current)
            state.assistant = current
            state.usage_target = current
            for merged in merged_events:
                self._publish_partial(merged)
            return True
        except Exception:
            return False
        finally:
            lock.release()

    def _observe_chunk(self, agent_id: str, thread_id: str, chunk: dict[str, Any]) -> None:
        try:
            events = project_harness_chunk(chunk, agent_id=agent_id, thread_id=thread_id, seq=0)
            for event in events:
                if event.kind == "user":
                    self.finish_turn(event.thread_id)
                event = self._with_thread_defaults(event)
                if event.kind == "assistant":
                    self._observe_assistant(event)
                elif event.kind == "tool":
                    self._observe_tool(event)
                else:
                    self._finalize_assistant(event.thread_id)
                    self._commit_new(event)
        except Exception:
            self._store.record_failure(thread_id)
            logger.exception(
                "trajectory observe_chunk failed agent=%s thread=%s",
                agent_id,
                thread_id,
            )

    def record_failure(self, thread_id: str) -> None:
        """Record an uncommitted trajectory flush for the archive status."""
        self._store.record_failure(thread_id)

    def replace_store(self, store: TrajectoryStore) -> None:
        """Point append/list at a rebound control-plane pool."""
        with self._locks_guard:
            self._store = store
            self._inflight.clear()
            self._metrics_cache.clear()
            self._thread_locks.clear()

    def list_events(
        self,
        thread_id: str,
        *,
        before_seq: int | None,
        limit: int,
        kinds: list[str] | None,
    ) -> list[TrajectoryEvent]:
        return self._store.list_before(thread_id, before_seq=before_seq, limit=limit, kinds=kinds)

    def list_from_seq(
        self,
        thread_id: str,
        *,
        from_seq: int,
        limit: int,
    ) -> list[TrajectoryEvent]:
        return self._store.list_from_seq(thread_id, from_seq=from_seq, limit=limit)

    def get_event(self, event_id: str) -> TrajectoryEvent | None:
        return self._store.get(event_id)

    def record_model_system_prompt(self, agent_id: str, thread_id: str, text: str) -> bool:
        """Store this turn's model system message once, in full.

        Returns true when the row exists. A later call in the same turn does
        not write another copy.
        """

        if not isinstance(text, str) or not text.strip():
            return False
        with self._lock_for(thread_id):
            return self._record_model_system_prompt(agent_id, thread_id, text)

    def _record_model_system_prompt(self, agent_id: str, thread_id: str, text: str) -> bool:
        from octop.infra.history.trajectory.turn_context import (  # noqa: PLC0415
            MODEL_SYSTEM_LABEL,
            MODEL_SYSTEM_SOURCE,
        )

        state = self._inflight.setdefault(thread_id, _ThreadInFlight())
        turn_id = state.turn_id
        if state.model_system_text and state.model_system_turn_id == turn_id:
            return True
        self.observe_chunk(
            agent_id,
            thread_id,
            {
                "type": "context",
                "source": MODEL_SYSTEM_SOURCE,
                "label": MODEL_SYSTEM_LABEL,
                "content": text,
                "content_chars": len(text),
            },
        )
        state.model_system_text = text
        state.model_system_turn_id = turn_id
        return True

    def metrics(self, thread_id: str, *, refresh: bool = False) -> TrajectoryMetrics:
        now = time.monotonic()
        cached = self._metrics_cache.get(thread_id)
        if not refresh and cached is not None and cached.expires_at > now:
            return cached.value
        value = aggregate_metrics(list(self._store.iter_for_export(thread_id)))
        self._metrics_cache[thread_id] = _CachedMetrics(
            value=value,
            expires_at=now + _METRICS_CACHE_TTL_S,
        )
        return value

    def has_kind(self, thread_id: str, kind: str) -> bool:
        with self._lock_for(thread_id):
            return self._has_kind(thread_id, kind)

    def _has_kind(self, thread_id: str, kind: str) -> bool:
        state = self._inflight.setdefault(thread_id, _ThreadInFlight())
        if kind == "system" and state.system_seen is not None:
            return state.system_seen
        found = bool(self._store.list_before(thread_id, before_seq=None, limit=1, kinds=[kind]))
        if kind == "system":
            state.system_seen = found
        return found

    def export_jsonl(self, thread_id: str) -> Iterator[str]:
        for event in self._store.iter_for_export(thread_id):
            yield json.dumps(asdict(event), ensure_ascii=False)

    def delete_for_thread(self, thread_id: str) -> int:
        with self._lock_for(thread_id):
            self._inflight.pop(thread_id, None)
            self._metrics_cache.pop(thread_id, None)
            return self._store.delete_for_thread(thread_id)

    def finish_turn(self, thread_id: str, usage: dict[str, Any] | None = None) -> None:
        """Persist final in-flight snapshots and release per-turn aggregation state."""
        with self._lock_for(thread_id):
            self._finish_turn(thread_id, usage)

    def _finish_turn(self, thread_id: str, usage: dict[str, Any] | None = None) -> None:
        state = self._inflight.get(thread_id)
        if state is None:
            return
        if state.assistant is not None:
            assistant = state.assistant
            if usage:
                assistant = replace(assistant, payload={**assistant.payload, **usage})
            self._upsert(_stamp_llm_duration(assistant), final=True)
        elif state.usage_target is not None and usage:
            target = replace(
                state.usage_target,
                payload={**state.usage_target.payload, **usage},
            )
            self._upsert(target, final=True)
        for call_id in state.dirty_tools:
            tool = state.tools.get(call_id)
            if tool is not None:
                self._upsert(tool)
        state.assistant = None
        state.usage_target = None
        state.tools.clear()
        state.tool_started_ts.clear()
        state.dirty_tools.clear()
        state.tool_call_only = False
        state.last_publish_at.clear()
        self._prune_retention(thread_id)

    def _with_thread_defaults(self, event: TrajectoryEvent) -> TrajectoryEvent:
        """Fill wall-clock ``ts`` and a stable ``turn_id`` when harness omits them."""
        state = self._inflight.setdefault(event.thread_id, _ThreadInFlight())
        ts = event.ts if event.ts > 0 else time.time()
        turn_id = event.turn_id
        if not turn_id:
            if event.kind == "user":
                state.turn_seq = self._next_turn_seq(event.thread_id)
                state.turn_id = f"{event.thread_id}:turn:{state.turn_seq}"
                turn_id = state.turn_id
            elif state.turn_id is not None:
                turn_id = state.turn_id
            # Prefatory system/context before the first USER stays turn_id=None.
        else:
            state.turn_id = turn_id
        if ts == event.ts and turn_id == event.turn_id:
            return event
        return replace(event, ts=ts, turn_id=turn_id)

    def _observe_assistant(self, event: TrajectoryEvent) -> None:
        state = self._inflight.setdefault(event.thread_id, _ThreadInFlight())
        current = state.assistant
        if current is not None and _same_assistant_request(current, event):
            merged = _merge_assistant(current, event)
            state.assistant = merged
            state.usage_target = merged
            self._publish_partial(merged)
            return
        self._finalize_assistant(event.thread_id)
        state.assistant = self._commit_new(event)
        state.usage_target = state.assistant

    def _observe_tool(self, event: TrajectoryEvent) -> None:
        state = self._inflight.setdefault(event.thread_id, _ThreadInFlight())
        call_id = str(event.payload.get("call_id") or "")
        current = state.tools.get(call_id)

        # DSH parity: only the model issues tool calls. When a tool burst starts
        # with no open assistant text bubble, insert a synthetic parent row.
        if current is None and state.assistant is None and not state.tool_call_only:
            state.usage_target = self._commit_new(_tool_call_only_parent(event))
            state.tool_call_only = True

        # Stop appending later tokens onto a prior text assistant once tools run.
        self._finalize_assistant(event.thread_id, clear_only=True)

        if current is not None:
            started_ts = state.tool_started_ts.get(call_id)
            if started_ts is None and current.ts > 0:
                started_ts = current.ts
                if call_id:
                    state.tool_started_ts[call_id] = started_ts
            merged = _merge_tool(current, event, started_ts=started_ts)
            state.tools[call_id] = merged
            if "result" in event.payload:
                self._upsert(merged)
                state.dirty_tools.discard(call_id)
            else:
                state.dirty_tools.add(call_id)
                self._publish_partial(merged)
            return
        committed = self._commit_new(event)
        if call_id:
            state.tools[call_id] = committed
            if committed.ts > 0:
                state.tool_started_ts[call_id] = committed.ts

    def _finalize_assistant(self, thread_id: str, *, clear_only: bool = False) -> None:
        state = self._inflight.get(thread_id)
        if state is None:
            return
        current = state.assistant
        if current is not None:
            stamped = _stamp_llm_duration(current)
            self._upsert(stamped)
            state.usage_target = stamped
        state.assistant = None
        if not clear_only:
            state.tool_call_only = False

    def _commit_new(self, event: TrajectoryEvent) -> TrajectoryEvent:
        seq = self._next_seq(event.thread_id)
        stored = replace(event, seq=seq, event_id=_stable_event_id(event, seq))
        if self._store.append(stored):
            self._metrics_cache.pop(event.thread_id, None)
            if event.kind == "system":
                self._inflight[event.thread_id].system_seen = True
            self._publish(stored)
        return stored

    def _upsert(self, event: TrajectoryEvent, *, final: bool = False) -> None:
        if self._store.upsert(event):
            self._metrics_cache.pop(event.thread_id, None)
            self._publish(event, final=final)

    def _prune_retention(self, thread_id: str) -> None:
        deleted = self._store.prune_older_than_user_turns(
            thread_id, TRAJECTORY_RETENTION_USER_TURNS
        )
        if deleted:
            self._metrics_cache.pop(thread_id, None)

    def _publish(self, event: TrajectoryEvent, *, final: bool = False) -> None:
        message = asdict(event)
        if final:
            message["_final"] = True
        self._bus.publish(event.thread_id, message)
        state = self._inflight.get(event.thread_id)
        if state is not None:
            state.last_publish_at[event.event_id] = time.monotonic()

    def _publish_partial(self, event: TrajectoryEvent) -> None:
        state = self._inflight[event.thread_id]
        now = time.monotonic()
        if now - state.last_publish_at.get(event.event_id, 0.0) < _LIVE_UPDATE_INTERVAL_S:
            return
        self._publish(event)

    def _next_turn_seq(self, thread_id: str) -> int:
        state = self._inflight.setdefault(thread_id, _ThreadInFlight())
        if state.turn_seq == 0:
            state.turn_seq = _persisted_turn_seq(thread_id, self._store.list_turn_ids(thread_id))
        state.turn_seq += 1
        return state.turn_seq

    def _next_seq(self, thread_id: str) -> int:
        state = self._inflight.setdefault(thread_id, _ThreadInFlight())
        if state.next_seq is not None:
            seq = state.next_seq
            state.next_seq += 1
            return seq
        latest = self._store.list_before(thread_id, before_seq=None, limit=1, kinds=None)
        seq = latest[0].seq + 1 if latest else 1
        state.next_seq = seq + 1
        return seq


def _persisted_turn_seq(thread_id: str, turn_ids: list[str]) -> int:
    """Highest synthesized ``<thread_id>:turn:N`` suffix already persisted."""
    prefix = f"{thread_id}:turn:"
    highest = 0
    for turn_id in turn_ids:
        if not turn_id.startswith(prefix):
            continue
        suffix = turn_id[len(prefix) :]
        if suffix.isascii() and suffix.isdigit():
            highest = max(highest, int(suffix))
    return highest


def _stable_event_id(event: TrajectoryEvent, seq: int) -> str:
    if event.kind == "tool":
        call_id = event.payload.get("call_id")
        return f"{event.thread_id}:{seq}:tool:{call_id}"
    if event.kind == "assistant" and event.payload.get("tool_call_only"):
        return f"{event.thread_id}:{seq}:assistant:tool_call_only"
    return f"{event.thread_id}:{seq}:{event.kind}"


def _tool_call_only_parent(tool_event: TrajectoryEvent) -> TrajectoryEvent:
    """Synthetic ASSISTANT row that owns a tool burst (DSH “tool call only”)."""
    return TrajectoryEvent(
        event_id="",
        thread_id=tool_event.thread_id,
        agent_id=tool_event.agent_id,
        seq=0,
        ts=tool_event.ts,
        kind="assistant",
        turn_id=tool_event.turn_id,
        request_seq=tool_event.request_seq,
        is_error=False,
        summary="(tool call only)",
        payload={"tool_call_only": True, "content": ""},
    )


def _same_assistant_request(current: TrajectoryEvent, incoming: TrajectoryEvent) -> bool:
    if current.request_seq is None or incoming.request_seq is None:
        return True
    return current.request_seq == incoming.request_seq


def _duration_ms(start: float, end: float) -> float | None:
    if start <= 0 or end < start:
        return None
    return max(1.0, (end - start) * 1000.0)


def _stamp_llm_duration(event: TrajectoryEvent) -> TrajectoryEvent:
    if event.payload.get("llm_duration_ms") is not None:
        return event
    if event.payload.get("tool_call_only"):
        return event
    duration = _duration_ms(event.ts, time.time())
    if duration is None:
        return event
    return replace(event, payload={**event.payload, "llm_duration_ms": duration})


def _merge_assistant(current: TrajectoryEvent, incoming: TrajectoryEvent) -> TrajectoryEvent:
    content = str(current.payload.get("content") or "") + str(incoming.payload.get("content") or "")
    payload = {**current.payload, **incoming.payload, "content": content}
    start = current.ts if current.ts > 0 else incoming.ts
    end = incoming.ts if incoming.ts > 0 else start
    duration = _duration_ms(start, end)
    if duration is not None:
        payload["llm_duration_ms"] = duration
    return replace(
        current,
        # Keep the first-token timestamp so duration spans the full stream.
        ts=start,
        summary=content,
        payload=payload,
        request_seq=(
            incoming.request_seq if incoming.request_seq is not None else current.request_seq
        ),
        turn_id=incoming.turn_id or current.turn_id,
    )


def _merge_tool(
    current: TrajectoryEvent,
    incoming: TrajectoryEvent,
    *,
    started_ts: float | None = None,
) -> TrajectoryEvent:
    payload = dict(current.payload)
    incoming_payload = incoming.payload
    payload["name"] = _merge_name(
        str(payload.get("name") or ""),
        str(incoming_payload.get("name") or ""),
    )
    if "args" in incoming_payload:
        payload["args"] = _merge_args(payload.get("args"), incoming_payload.get("args"))
    if "result" in incoming_payload:
        payload["result"] = incoming_payload["result"]
    start = (
        started_ts
        if started_ts is not None and started_ts > 0
        else (current.ts if current.ts > 0 else incoming.ts)
    )
    end = incoming.ts if incoming.ts > 0 else start
    duration = _duration_ms(start, end)
    if duration is not None:
        payload["tool_duration_ms"] = duration
    name = str(payload.get("name") or "tool")
    return replace(
        current,
        ts=end if end > 0 else current.ts,
        summary=f"tool {name}",
        payload=payload,
        is_error=current.is_error or incoming.is_error,
        request_seq=(
            incoming.request_seq if incoming.request_seq is not None else current.request_seq
        ),
        turn_id=incoming.turn_id or current.turn_id,
    )


def _merge_name(left: str, right: str) -> str:
    if not left or left == "tool":
        return right or left or "tool"
    if not right or right == "tool":
        return left
    if right.startswith(left):
        return right
    if left.startswith(right):
        return left
    return left + right


def _merge_args(left: Any, right: Any) -> Any:
    if right is None:
        return left
    if left is None or left == "":
        return right
    if isinstance(left, str) and isinstance(right, str):
        return left + right
    if isinstance(left, dict) and isinstance(right, dict):
        return {**left, **right}
    return right
