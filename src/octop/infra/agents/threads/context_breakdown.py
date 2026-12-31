"""Context window usage without checkpoint reads on dashboard requests."""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from typing import Any

logger = logging.getLogger(__name__)

# Prefer harness SoT when present (PyPI may lag local editable installs).
_FALLBACK_SEGMENT_KEYS: tuple[str, ...] = (
    "system_prompt",
    "tool_definitions",
    "rules",
    "skills",
    "mcp",
    "subagent_definitions",
    "conversation",
)

try:
    from octop_harness.context_usage import SEGMENT_KEYS as SEGMENT_KEYS
except ImportError:  # pragma: no cover - older octop-harness wheels
    SEGMENT_KEYS = _FALLBACK_SEGMENT_KEYS

__all__ = [
    "SEGMENT_KEYS",
    "ContextBreakdownResult",
    "compute_context_breakdown",
    "usage_dict_from_message",
]


@dataclass(frozen=True)
class ContextBreakdownResult:
    max_tokens: int
    used_tokens: int
    segments: dict[str, int]
    decision_saved: int = 0


def _empty_breakdown(*, max_tokens: int) -> ContextBreakdownResult:
    cap = max_tokens if max_tokens > 0 else 128_000
    return ContextBreakdownResult(
        max_tokens=cap,
        used_tokens=0,
        segments=dict.fromkeys(SEGMENT_KEYS, 0),
    )


def _usage_to_breakdown(usage: Any, *, fallback_max_tokens: int) -> ContextBreakdownResult:
    raw_segments = getattr(usage, "segments", None) or {}
    segments = {key: int(raw_segments.get(key, 0) or 0) for key in SEGMENT_KEYS}
    used = int(getattr(usage, "used_tokens", 0) or 0)
    cap = int(getattr(usage, "max_tokens", fallback_max_tokens) or fallback_max_tokens or 128_000)
    saved = _token_int(getattr(usage, "decision_saved", 0))
    return ContextBreakdownResult(
        max_tokens=cap,
        used_tokens=used,
        segments=segments,
        decision_saved=saved,
    )


def _from_stream_input_tokens(input_tokens: int, *, max_tokens: int) -> ContextBreakdownResult:
    """Minimal fallback when harness has no persisted breakdown yet."""
    cap = max_tokens if max_tokens > 0 else 128_000
    used = min(max(0, input_tokens), cap)
    segments = dict.fromkeys(SEGMENT_KEYS, 0)
    segments["conversation"] = used
    return ContextBreakdownResult(max_tokens=cap, used_tokens=used, segments=segments)


def _usage_has_segments(usage: Any) -> bool:
    if usage is None:
        return False
    used = int(getattr(usage, "used_tokens", 0) or 0)
    inp = int(getattr(usage, "input_tokens", 0) or 0)
    raw = getattr(usage, "segments", None) or {}
    return used > 0 or inp > 0 or any(int(raw.get(k, 0) or 0) > 0 for k in SEGMENT_KEYS)


def _token_int(value: Any) -> int:
    if isinstance(value, bool) or value is None:
        return 0
    try:
        n = int(value)
    except (TypeError, ValueError):
        return 0
    return n if n > 0 else 0


def _as_mapping(value: Any) -> dict[str, Any] | None:
    if isinstance(value, dict):
        return value
    dump = getattr(value, "model_dump", None)
    if callable(dump):
        out = dump()
        return out if isinstance(out, dict) else None
    if value is not None and hasattr(value, "items"):
        try:
            return dict(value)
        except Exception:
            return None
    return None


def _io_from_mapping(data: dict[str, Any] | None) -> tuple[int, int]:
    if not data:
        return 0, 0
    nested = _as_mapping(data.get("token_usage") or data.get("usage"))
    src = nested or data
    inp = (
        _token_int(src.get("input_tokens"))
        or _token_int(src.get("prompt_tokens"))
        or _token_int(src.get("used_tokens"))
    )
    out = _token_int(src.get("output_tokens")) or _token_int(src.get("completion_tokens"))
    return inp, out


def _additional_kwargs(msg: Any) -> dict[str, Any] | None:
    kwargs = getattr(msg, "additional_kwargs", None)
    if kwargs is None and isinstance(msg, dict):
        kwargs = msg.get("additional_kwargs") or msg.get("kwargs")
    return _as_mapping(kwargs)


def usage_dict_from_message(msg: Any) -> dict[str, Any] | None:
    """Normalize LangChain token counts for history + the context ring.

    Stock occupancy lives on ``additional_kwargs['context_usage']``. Billing
    counts may also sit on ``usage_metadata`` / ``response_metadata``.
    """
    if isinstance(msg, dict) and "kwargs" in msg and "lc" in msg:
        msg = msg.get("kwargs") or msg

    kwargs = _additional_kwargs(msg)
    stamped = kwargs.get("context_usage") if kwargs else None
    inp, out = _io_from_mapping(_as_mapping(stamped))

    usage = getattr(msg, "usage_metadata", None)
    if usage is None and isinstance(msg, dict):
        usage = msg.get("usage_metadata")
    mapped_usage = _as_mapping(usage)
    if inp == 0 and out == 0:
        inp, out = _io_from_mapping(mapped_usage)

    rm = getattr(msg, "response_metadata", None)
    if rm is None and isinstance(msg, dict):
        rm = msg.get("response_metadata")
    mapped_response = _as_mapping(rm)
    if inp == 0 and out == 0:
        inp, out = _io_from_mapping(mapped_response)

    saved = _token_int(stamped.get("decision_saved")) if isinstance(stamped, dict) else 0
    if inp == 0 and out == 0 and saved == 0:
        return None
    payload: dict[str, Any] = {
        "input_tokens": inp,
        "output_tokens": out,
        "total_tokens": inp + out,
    }
    wire = (
        _as_mapping(mapped_response.get("token_usage") or mapped_response.get("usage"))
        if mapped_response
        else None
    )
    merged = {**(wire or {}), **(mapped_usage or {})}
    if merged:
        details = merged.get("input_token_details") or merged.get("prompt_tokens_details")
        if details is not None:
            payload["input_token_details"] = details
        out_details = merged.get("output_token_details") or merged.get("completion_tokens_details")
        if out_details is not None:
            payload["output_token_details"] = out_details
        cache_read = _token_int(merged.get("cache_read_tokens")) or _token_int(
            merged.get("prompt_cache_hit_tokens")
        )
        cache_write = _token_int(merged.get("cache_write_tokens"))
        uncached_raw = merged.get("uncached_input_tokens")
        uncached = (
            _token_int(uncached_raw)
            if uncached_raw is not None
            else max(0, inp - cache_read - cache_write)
        )
        payload.update(
            {
                "uncached_input_tokens": uncached,
                "cache_read_tokens": cache_read,
                "cache_write_tokens": cache_write,
                "reasoning_tokens": _token_int(merged.get("reasoning_tokens")),
                "model_calls": 1,
            }
        )
    if saved:
        payload["decision_saved"] = saved
    return payload


async def compute_context_breakdown(
    registry: Any,
    *,
    agent_id: str,
    thread_id: str,
    max_tokens: int,
    input_tokens: int | None = None,
    mcp_servers: list[str] | None = None,
    skills: list[str] | None = None,
    usage_repo: Any | None = None,
    message_repo: Any | None = None,
) -> ContextBreakdownResult:
    """Return a non-blocking context snapshot or a token-ledger fallback.

    ``mcp_servers`` / ``skills`` are accepted for dashboard query compatibility
    but unused — the live harness snapshot already reflects the filtered request.
    This endpoint deliberately never falls back to checkpoint history: opening
    the context popover must not decode a multi-gigabyte legacy checkpoint.
    A missing in-process snapshot uses the newest projected AI message stamp.
    """
    del mcp_servers, skills
    row = registry.get_row(agent_id)
    if row is None:
        raise ValueError(f"agent {agent_id!r} not found")

    harness: Any = None
    try:
        harness = registry.get_agent(agent_id)
    except Exception:
        logger.debug("no live harness for context usage agent=%s", agent_id, exc_info=True)

    usage: Any = None
    middleware = getattr(harness, "_context_usage_mw", None) if harness is not None else None
    snapshot_getter = getattr(middleware, "get_snapshot", None)
    if callable(snapshot_getter):
        try:
            usage = snapshot_getter(thread_id)
        except Exception:
            logger.debug(
                "live context snapshot failed for thread=%s",
                thread_id,
                exc_info=True,
            )
            usage = None

    if _usage_has_segments(usage):
        return _usage_to_breakdown(usage, fallback_max_tokens=max_tokens)

    projected = _projected_breakdown(message_repo, thread_id, max_tokens=max_tokens)
    if projected is not None:
        return projected

    logged = 0
    if usage_repo is not None:
        last_fn = getattr(usage_repo, "last_thread_input_tokens", None)
        if callable(last_fn):
            try:
                logged = _token_int(last_fn(agent_id=agent_id, thread_id=thread_id))
            except Exception:
                logger.debug(
                    "usage_log fallback failed for thread=%s",
                    thread_id,
                    exc_info=True,
                )
    fallback = logged or _token_int(input_tokens)
    if fallback:
        return _from_stream_input_tokens(fallback, max_tokens=max_tokens)

    return _empty_breakdown(max_tokens=max_tokens)


def seed_and_shrink_snapshot(
    harness: Any,
    *,
    thread_id: str,
    removed_tokens: int,
    max_tokens: int = 0,
    message_repo: Any | None = None,
) -> bool:
    """Seed an in-process context snapshot after ``/compact`` when none exists.

    ``HarnessAgent.acompact_conversation`` shrinks an existing snapshot in
    ``ContextUsageMiddleware._snapshots``, which is a no-op right after a
    server restart or expert reload when the thread has not made a model call
    yet. Without seeding from the persisted stamp, ``/context-usage`` keeps
    reading the pre-compaction DB stamp and the ring never drops.

    Deliberately does not fall back to ``usage_repo.last_thread_input_tokens``:
    ``usage_log`` stores turn-summed billing tokens across multiple tool calls,
    which can exceed a single request's context occupancy and make the ring jump
    upward after compaction.
    """
    if removed_tokens <= 0 or harness is None:
        return False
    middleware = getattr(harness, "_context_usage_mw", None)
    if middleware is None:
        return False
    getter = getattr(middleware, "get_snapshot", None)
    if callable(getter):
        try:
            existing = getter(thread_id)
        except Exception:
            existing = None
        if _usage_has_segments(existing):
            return False

    snapshots = getattr(middleware, "_snapshots", None)
    if not isinstance(snapshots, dict):
        return False

    base = _projected_breakdown(message_repo, thread_id, max_tokens=max_tokens)
    if base is None or base.used_tokens <= 0:
        return False

    from octop_harness.context_usage import ContextUsage, shrink_context_usage  # noqa: PLC0415

    seed = ContextUsage(
        max_tokens=base.max_tokens,
        used_tokens=base.used_tokens,
        input_tokens=base.used_tokens,
        segments={k: v for k, v in base.segments.items() if v > 0},
        source="model_request",
        decision_saved=base.decision_saved,
    )
    snapshots[thread_id] = shrink_context_usage(seed, removed_tokens)
    return True


def _projected_breakdown(
    message_repo: Any | None,
    thread_id: str,
    *,
    max_tokens: int,
) -> ContextBreakdownResult | None:
    """Read the newest saved segment stamp without opening the checkpoint."""
    recent = getattr(message_repo, "recent_json", None)
    if not callable(recent):
        return None
    try:
        rows = recent(thread_id, roles=("ai", "assistant"), limit=8)
    except Exception:
        logger.debug("projected context stamp failed for thread=%s", thread_id, exc_info=True)
        return None
    if not isinstance(rows, list):
        return None
    for raw in rows:
        if not isinstance(raw, str):
            continue
        stamp = _context_stamp(raw)
        if stamp is None:
            continue
        parsed = _breakdown_from_stamp(stamp, max_tokens=max_tokens)
        if parsed is not None:
            return parsed
    return None


def _context_stamp(raw: str) -> dict[str, Any] | None:
    try:
        obj = json.loads(raw)
    except json.JSONDecodeError:
        return None
    if not isinstance(obj, dict):
        return None
    data = obj.get("data")
    payload = data if isinstance(data, dict) else obj
    kwargs = payload.get("additional_kwargs")
    if not isinstance(kwargs, dict):
        nested = payload.get("kwargs")
        kwargs = nested if isinstance(nested, dict) else None
    if not isinstance(kwargs, dict):
        return None
    stamp = kwargs.get("context_usage")
    return stamp if isinstance(stamp, dict) else None


def _breakdown_from_stamp(
    stamp: dict[str, Any],
    *,
    max_tokens: int,
) -> ContextBreakdownResult | None:
    raw_segments = stamp.get("segments")
    if not isinstance(raw_segments, dict):
        return None
    segments = {key: _token_int(raw_segments.get(key)) for key in SEGMENT_KEYS}
    if not any(segments.values()):
        return None
    used = (
        _token_int(stamp.get("used_tokens"))
        or _token_int(stamp.get("input_tokens"))
        or sum(segments.values())
    )
    cap = _token_int(stamp.get("max_tokens")) or (max_tokens if max_tokens > 0 else 128_000)
    return ContextBreakdownResult(
        max_tokens=cap,
        used_tokens=used,
        segments=segments,
        decision_saved=_token_int(stamp.get("decision_saved")),
    )
