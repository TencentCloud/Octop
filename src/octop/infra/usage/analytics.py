"""Cross-table token usage analytics, session telemetry, and context health diagnostics.

Domain orchestration lives here under ``infra/usage/`` so single-table repos
(``usage_repo``, ``thread_repo``, ``trajectory_event_repo``) stay SQL-only and
HTTP routers remain thin adapters.
"""

from __future__ import annotations

import statistics
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from typing import Any, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from octop.infra.agents.providers.resolved import list_resolved_models
from octop.infra.db.repos.usage import (
    BACKGROUND_SOURCES,
    UsageRow,
    resolve_usage_window,
)

_DEFAULT_CONTEXT_WINDOW = 128_000
_CALENDAR_DAYS = 364
_TOP_SERIES_LIMIT = 4


def _tz(timezone: str) -> ZoneInfo:
    try:
        return ZoneInfo(timezone)
    except ZoneInfoNotFoundError:
        return ZoneInfo("UTC")


def _day_str(ts: int, tz: ZoneInfo) -> str:
    return datetime.fromtimestamp(ts, tz=tz).strftime("%Y-%m-%d")


def _split_model(model: str) -> tuple[str, str]:
    raw = (model or "").strip()
    if not raw:
        return "", "(unknown)"
    if "/" in raw:
        prov, _, short = raw.partition("/")
        if prov and short:
            return f"{prov}/", short
    if ":" in raw:
        prov, _, short = raw.partition(":")
        if prov and short:
            return f"{prov}:", short
    return "", raw


def _provider_of(model: str) -> str:
    prefix, _short = _split_model(model)
    if prefix:
        return prefix.rstrip("/:")
    return "(unknown)"


def _source_group(source: str) -> str:
    s = (source or "chat").strip().lower()
    if s in BACKGROUND_SOURCES:
        return "background"
    if s in ("chat", "team", "cron"):
        return s
    return "background"


def _agent_maps(server: Any) -> dict[str, str]:
    rows = server.services.agent_repo.list_all(include_disabled=True)
    return {str(r.agent_id): str(r.name or r.agent_id) for r in rows}


def _user_rows(server: Any) -> list[Any]:
    um = getattr(server, "user_manager", None)
    users = (
        um.list_all(include_disabled=True)
        if um is not None
        else server.services.user_repo.list(include_disabled=True)
    )
    return cast("list[Any]", users)


def _user_maps(server: Any) -> dict[int, str]:
    out: dict[int, str] = {}
    for user in _user_rows(server):
        uid = getattr(user, "id", None)
        if uid is None:
            continue
        username = str(getattr(user, "username", None) or uid).strip() or str(uid)
        display = getattr(user, "display_name", None)
        preferred = display.strip() if isinstance(display, str) and display.strip() else username
        out[int(uid)] = preferred
    return out


def _agent_owner_maps(server: Any) -> dict[str, dict[str, Any]]:
    """Map live agent ids to their creator's account info for display labels."""
    users: dict[int, tuple[str, str]] = {}
    for user in _user_rows(server):
        uid = getattr(user, "id", None)
        if uid is None:
            continue
        username = str(getattr(user, "username", None) or uid).strip() or str(uid)
        display = getattr(user, "display_name", None)
        display_name = display.strip() if isinstance(display, str) and display.strip() else username
        users[int(uid)] = (username, display_name)
    out: dict[str, dict[str, Any]] = {}
    for row in server.services.agent_repo.list_all(include_disabled=True):
        uid = getattr(row, "user_id", None)
        if uid is None:
            continue
        username, display_name = users.get(int(uid), ("", ""))
        out[str(row.agent_id)] = {
            "owner_user_id": int(uid),
            "owner_username": username,
            "owner_display_name": display_name,
        }
    return out


def _resolve_agent_label(
    agent_id: str,
    live_agents: dict[str, str],
    snapshot_name: str = "",
) -> tuple[str, bool]:
    live = live_agents.get(agent_id, "").strip()
    if live:
        return live, False
    snap = snapshot_name.strip()
    return (snap or agent_id), True


def _resolve_user_label(
    user_id: int,
    live_users: dict[int, str],
    snapshot_name: str = "",
) -> tuple[str, bool]:
    live = live_users.get(user_id, "").strip()
    if live:
        return live, False
    snap = snapshot_name.strip()
    return (snap or str(user_id)), True


def _pct(num: float, den: float) -> float:
    if den <= 0:
        return 0.0
    return round(num / den * 100.0, 1)


def _estimate_chars_tokens(text: Any) -> int:
    if not text:
        return 0
    if isinstance(text, str):
        return max(1, len(text) // 4)
    return max(1, len(str(text)) // 4)


def _model_context_windows(server: Any) -> dict[str, int]:
    """Map canonical ``provider/model`` and bare model ids to configured context windows."""
    windows: dict[str, int] = {}
    try:
        providers = server.services.provider_repo.list_all()
        resolved = list_resolved_models(providers)
    except Exception:
        return windows
    for item in resolved:
        ctx = item.get("context_window") or item.get("max_input_tokens")
        if not isinstance(ctx, int) or ctx <= 0:
            continue
        prov_id = str(item.get("provider_id") or "").strip()
        model_id = str(item.get("model") or "").strip()
        if prov_id and model_id:
            windows[f"{prov_id}/{model_id}"] = ctx
            windows[f"{prov_id}:{model_id}"] = ctx
        if model_id and model_id not in windows:
            windows[model_id] = ctx
    return windows


def _lookup_context_window(model: str, windows: dict[str, int]) -> tuple[int, bool]:
    raw = (model or "").strip()
    if raw in windows:
        return windows[raw], False
    _prefix, short = _split_model(raw)
    if short in windows:
        return windows[short], False
    return _DEFAULT_CONTEXT_WINDOW, True


def _compute_calendar(
    rows: list[UsageRow],
    *,
    tz: ZoneInfo,
    now_ts_val: int,
    lifetime_tokens: int,
) -> dict[str, Any]:
    today = datetime.fromtimestamp(now_ts_val, tz=tz).date()
    start_day = today - timedelta(days=_CALENDAR_DAYS - 1)
    by_day_tokens: dict[str, int] = defaultdict(int)
    by_day_turns: dict[str, int] = defaultdict(int)
    by_day_calls: dict[str, int] = defaultdict(int)

    for row in rows:
        day = _day_str(row.ts, tz)
        by_day_tokens[day] += row.total_tokens
        if row.source == "chat":
            by_day_turns[day] += 1
        by_day_calls[day] += row.model_calls

    days: list[dict[str, Any]] = []
    longest_streak = 0
    running_streak = 0
    active_days = 0
    peak_day = ""
    peak_tokens = 0

    for offset in range(_CALENDAR_DAYS):
        d = start_day + timedelta(days=offset)
        key = d.strftime("%Y-%m-%d")
        tok = by_day_tokens.get(key, 0)
        turns = by_day_turns.get(key, 0)
        calls = by_day_calls.get(key, 0)
        days.append({"date": key, "tokens": tok, "turns": turns, "calls": calls})
        if tok > 0:
            active_days += 1
            running_streak += 1
            if running_streak > longest_streak:
                longest_streak = running_streak
            if tok > peak_tokens:
                peak_tokens = tok
                peak_day = key
        else:
            running_streak = 0

    # Current streak counts backwards from today (or yesterday if today has no activity yet).
    current_streak = 0
    cursor = len(days) - 1
    if cursor >= 0 and days[cursor]["tokens"] == 0:
        cursor -= 1
    while cursor >= 0 and days[cursor]["tokens"] > 0:
        current_streak += 1
        cursor -= 1

    return {
        "days": days,
        "longest_streak": longest_streak,
        "current_streak": current_streak,
        "active_days": active_days,
        "total_days": _CALENDAR_DAYS,
        "peak_day": peak_day,
        "peak_tokens": peak_tokens,
        "lifetime_tokens": lifetime_tokens,
    }


def _rows_totals(rows: list[UsageRow], *, source_filtered: bool) -> dict[str, Any]:
    input_t = sum(r.input_tokens for r in rows)
    uncached_t = sum(r.uncached_input_tokens for r in rows)
    cache_read_t = sum(r.cache_read_tokens for r in rows)
    cache_write_t = sum(r.cache_write_tokens for r in rows)
    output_t = sum(r.output_tokens for r in rows)
    reasoning_t = sum(r.reasoning_tokens for r in rows)
    total_t = sum(r.total_tokens for r in rows)
    calls = sum(r.model_calls for r in rows)
    ledger_rows = len(rows)
    chat_rows = [r for r in rows if r.source == "chat"]
    chat_turns = len(chat_rows)
    chat_total_tokens = sum(r.total_tokens for r in chat_rows)
    if not source_filtered:
        turns = chat_turns
        avg_per_turn = (
            chat_total_tokens // chat_turns
            if chat_turns > 0
            else (total_t // ledger_rows if ledger_rows > 0 else 0)
        )
    else:
        turns = ledger_rows
        avg_per_turn = total_t // ledger_rows if ledger_rows > 0 else 0
    return {
        "input_tokens": input_t,
        "uncached_input_tokens": uncached_t,
        "cache_read_tokens": cache_read_t,
        "cache_write_tokens": cache_write_t,
        "output_tokens": output_t,
        "reasoning_tokens": reasoning_t,
        "regular_output_tokens": max(0, output_t - reasoning_t),
        "total_tokens": total_t,
        "model_calls": calls,
        "ledger_rows": ledger_rows,
        "chat_turns": chat_turns,
        "chat_total_tokens": chat_total_tokens,
        "turns": turns,
        "avg_per_turn": avg_per_turn,
        "cache_hit_percent": _pct(cache_read_t, input_t),
    }


def build_usage_overview(
    server: Any,
    *,
    user_id: int | None,
    agent_id: str | None,
    source: str | None,
    model: str | None,
    window: str,
    split_by: str,
    timezone: str,
) -> dict[str, Any]:
    """Build combined overview & requests-trend analytics payload."""
    tz = _tz(timezone)
    now_val = int(time.time())
    start, end = resolve_usage_window(window, timezone=timezone, now=now_val)
    usage_repo = server.services.usage_repo
    live_agents = _agent_maps(server)
    live_users = _user_maps(server)

    # Unfiltered-by-source rows drive the 5 source cards & filter dropdown options.
    window_all_source_rows = usage_repo.list_rows_in_range(
        user_id=user_id,
        agent_id=agent_id,
        start=start,
        end=end,
        source=None,
        model=model,
    )

    norm_source = (source or "").strip().lower()
    if norm_source in ("", "all"):
        norm_source = ""
    if norm_source == "background":
        rows = [r for r in window_all_source_rows if _source_group(r.source) == "background"]
    elif norm_source:
        rows = [r for r in window_all_source_rows if r.source == norm_source]
    else:
        rows = window_all_source_rows

    totals = _rows_totals(rows, source_filtered=bool(norm_source))

    # Period-over-period delta when window has a bounded span <= 90 days.
    delta_percent: float | None = None
    span = end - start
    if window != "all" and 0 < span <= 90 * 86_400:
        prev_rows = usage_repo.list_rows_in_range(
            user_id=user_id,
            agent_id=agent_id,
            start=max(0, start - span),
            end=start,
            source=norm_source or None,
            model=model,
        )
        prev_total = sum(r.total_tokens for r in prev_rows)
        if prev_total > 0:
            delta_percent = round((totals["total_tokens"] - prev_total) / prev_total * 100.0, 1)
    totals["delta_percent"] = delta_percent

    # 5 source quick-filter cards (always computed on window_all_source_rows).
    all_src_total = sum(r.total_tokens for r in window_all_source_rows)
    src_buckets: dict[str, list[UsageRow]] = {
        "all": window_all_source_rows,
        "chat": [],
        "team": [],
        "cron": [],
        "background": [],
    }
    for r in window_all_source_rows:
        src_buckets[_source_group(r.source)].append(r)

    sources = [
        {
            "key": key,
            "tokens": sum(r.total_tokens for r in items),
            "rows": len(items),
            "turns": sum(1 for r in items if r.source == "chat") if key == "chat" else len(items),
            "share_percent": _pct(sum(r.total_tokens for r in items), all_src_total),
        }
        for key, items in src_buckets.items()
    ]

    # Build day axis strictly in server timezone.
    if window != "all" and span <= 62 * 86_400 and span > 0:
        start_d = datetime.fromtimestamp(start, tz=tz).date()
        end_d = datetime.fromtimestamp(max(start, end - 1), tz=tz).date()
        days_axis: list[str] = []
        cur = start_d
        while cur <= end_d:
            days_axis.append(cur.strftime("%Y-%m-%d"))
            cur += timedelta(days=1)
    else:
        days_axis = sorted({_day_str(r.ts, tz) for r in rows})
    day_index = {d: idx for idx, d in enumerate(days_axis)}
    n_days = len(days_axis)

    # Split series calculation.
    valid_split = (
        split_by if split_by in ("model", "provider", "agent", "source", "user") else "model"
    )
    live_owners = _agent_owner_maps(server) if valid_split == "agent" else {}
    agent_snap: dict[str, str] = {}
    user_snap: dict[int, str] = {}
    for r in window_all_source_rows:
        if r.agent_name and r.agent_id not in agent_snap:
            agent_snap[r.agent_id] = r.agent_name
        if r.username and r.user_id not in user_snap:
            user_snap[r.user_id] = r.username

    grouped: dict[str, list[UsageRow]] = defaultdict(list)
    for r in rows:
        if valid_split == "model":
            gkey = r.model.strip() or "(unknown)"
        elif valid_split == "provider":
            gkey = _provider_of(r.model)
        elif valid_split == "agent":
            gkey = r.agent_id
        elif valid_split == "source":
            gkey = _source_group(r.source)
        else:
            gkey = str(r.user_id)
        grouped[gkey].append(r)

    ordered_groups = sorted(
        grouped.items(),
        key=lambda kv: sum(x.total_tokens for x in kv[1]),
        reverse=True,
    )

    def _build_series_entry(
        key: str,
        items: list[UsageRow],
        *,
        is_other: bool = False,
        other_count: int = 0,
    ) -> dict[str, Any]:
        prefix = ""
        name = key
        deleted = False
        owner_fields: dict[str, Any] = {}
        if not is_other:
            if valid_split == "model":
                prefix, name = _split_model(key)
            elif valid_split == "agent":
                name, deleted = _resolve_agent_label(key, live_agents, agent_snap.get(key, ""))
                owner_fields = live_owners.get(key, {})
            elif valid_split == "user":
                uid = int(key) if key.isdigit() else 0
                name, deleted = _resolve_user_label(uid, live_users, user_snap.get(uid, ""))
        v_tokens = [0] * n_days
        v_calls = [0] * n_days
        v_cache = [0] * n_days
        v_reason = [0] * n_days
        for r in items:
            di = day_index.get(_day_str(r.ts, tz))
            if di is None:
                continue
            v_tokens[di] += r.total_tokens
            v_calls[di] += r.model_calls
            v_cache[di] += r.cache_read_tokens
            v_reason[di] += r.reasoning_tokens
        t_total = sum(r.total_tokens for r in items)
        t_in = sum(r.input_tokens for r in items)
        t_cache = sum(r.cache_read_tokens for r in items)
        return {
            "key": key,
            "prefix": prefix,
            "name": name,
            "deleted": deleted,
            "is_other": is_other,
            "other_count": other_count,
            **owner_fields,
            "total_tokens": t_total,
            "calls": sum(r.model_calls for r in items),
            "turns": sum(1 for r in items if r.source == "chat") if not norm_source else len(items),
            "rows": len(items),
            "cache_hit_percent": _pct(t_cache, t_in),
            "share_percent": _pct(t_total, totals["total_tokens"]),
            "values_tokens": v_tokens,
            "values_calls": v_calls,
            "values_cache_read": v_cache,
            "values_reasoning": v_reason,
        }

    series: list[dict[str, Any]] = []
    if len(ordered_groups) <= _TOP_SERIES_LIMIT + 1:
        for k, items in ordered_groups:
            series.append(_build_series_entry(k, items))
    else:
        for k, items in ordered_groups[:_TOP_SERIES_LIMIT]:
            series.append(_build_series_entry(k, items))
        tail_groups = ordered_groups[_TOP_SERIES_LIMIT:]
        tail_rows = [r for _k, items in tail_groups for r in items]
        series.append(
            _build_series_entry(
                "__other__",
                tail_rows,
                is_other=True,
                other_count=len(tail_groups),
            )
        )

    # Model distribution for Overview (always by model, 100% conserved).
    model_groups: dict[str, list[UsageRow]] = defaultdict(list)
    for r in rows:
        model_groups[r.model.strip() or "(unknown)"].append(r)
    ordered_models = sorted(
        model_groups.items(),
        key=lambda kv: sum(x.total_tokens for x in kv[1]),
        reverse=True,
    )
    top_models: list[dict[str, Any]] = []
    if len(ordered_models) <= _TOP_SERIES_LIMIT + 1:
        for mk, items in ordered_models:
            pref, short = _split_model(mk)
            tok = sum(r.total_tokens for r in items)
            top_models.append(
                {
                    "key": mk,
                    "prefix": pref,
                    "name": short,
                    "is_other": False,
                    "other_count": 0,
                    "total_tokens": tok,
                    "share_percent": _pct(tok, totals["total_tokens"]),
                }
            )
    else:
        for mk, items in ordered_models[:_TOP_SERIES_LIMIT]:
            pref, short = _split_model(mk)
            tok = sum(r.total_tokens for r in items)
            top_models.append(
                {
                    "key": mk,
                    "prefix": pref,
                    "name": short,
                    "is_other": False,
                    "other_count": 0,
                    "total_tokens": tok,
                    "share_percent": _pct(tok, totals["total_tokens"]),
                }
            )
        tail = ordered_models[_TOP_SERIES_LIMIT:]
        tail_tok = sum(r.total_tokens for _k, items in tail for r in items)
        top_models.append(
            {
                "key": "__other__",
                "prefix": "",
                "name": "",
                "is_other": True,
                "other_count": len(tail),
                "total_tokens": tail_tok,
                "share_percent": _pct(tail_tok, totals["total_tokens"]),
            }
        )

    # Trailing 52-week calendar strictly in server timezone.
    cal_start_dt = datetime.fromtimestamp(now_val, tz=tz).replace(
        hour=0, minute=0, second=0, microsecond=0
    ) - timedelta(days=_CALENDAR_DAYS - 1)
    cal_rows = usage_repo.list_rows_in_range(
        user_id=user_id,
        agent_id=agent_id,
        start=int(cal_start_dt.timestamp()),
        end=now_val + 1,
        source=norm_source or None,
        model=model,
    )
    lifetime_tokens = usage_repo.lifetime_total_tokens(user_id=user_id, agent_id=agent_id)
    calendar = _compute_calendar(
        cal_rows,
        tz=tz,
        now_ts_val=now_val,
        lifetime_tokens=lifetime_tokens,
    )

    # Insights enrichment from threads & trajectory tool events.
    thread_ids = list({r.thread_id for r in rows if r.thread_id})
    threads_by_id = server.services.thread_repo.list_by_thread_ids(thread_ids)
    effort_counter: Counter[str] = Counter()
    channel_counter: Counter[str] = Counter()
    for t in threads_by_id.values():
        eff = (t.reasoning_effort or "").strip()
        if eff:
            effort_counter[eff] += 1
        ch = (t.channel_type or "web").strip().lower() or "web"
        channel_counter[ch] += 1

    top_effort = ""
    top_effort_pct = 0.0
    total_eff = sum(effort_counter.values())
    if effort_counter and total_eff > 0:
        top_effort, top_eff_cnt = effort_counter.most_common(1)[0]
        top_effort_pct = _pct(top_eff_cnt, total_eff)

    total_ch = sum(channel_counter.values())
    channel_shares = [
        {"channel": ch, "count": cnt, "share_percent": _pct(cnt, total_ch)}
        for ch, cnt in channel_counter.most_common(4)
    ]

    tool_events = server.services.trajectory_event_repo.list_for_threads(thread_ids, kinds=["tool"])
    tool_durations = [
        float(ev.payload["tool_duration_ms"])
        for ev in tool_events
        if isinstance(ev.payload.get("tool_duration_ms"), (int, float))
        and not isinstance(ev.payload.get("tool_duration_ms"), bool)
        and float(ev.payload["tool_duration_ms"]) > 0
    ]
    avg_tool_ms = round(sum(tool_durations) / len(tool_durations), 1) if tool_durations else None

    insights = {
        "cache_saved_tokens": totals["cache_read_tokens"],
        "cache_hit_percent": totals["cache_hit_percent"],
        "reasoning_tokens": totals["reasoning_tokens"],
        "reasoning_share_percent": _pct(totals["reasoning_tokens"], totals["output_tokens"]),
        "top_reasoning_effort": top_effort,
        "top_reasoning_effort_percent": top_effort_pct,
        "channel_shares": channel_shares,
        "total_tool_calls": len(tool_events),
        "avg_tool_duration_ms": avg_tool_ms,
        "active_experts": len({r.agent_id for r in rows if r.agent_id}),
        "active_models": len({r.model for r in rows if r.model}),
        "team_share_percent": _pct(sum(r.total_tokens for r in src_buckets["team"]), all_src_total),
        "cron_share_percent": _pct(sum(r.total_tokens for r in src_buckets["cron"]), all_src_total),
        "background_share_percent": _pct(
            sum(r.total_tokens for r in src_buckets["background"]), all_src_total
        ),
    }

    # Filter options (agents including deleted snapshots + distinct models).
    seen_agents: dict[str, dict[str, Any]] = {}
    for aid, aname in live_agents.items():
        seen_agents[aid] = {"id": aid, "name": aname, "deleted": False}
    for r in window_all_source_rows:
        if r.agent_id not in seen_agents:
            lbl, is_del = _resolve_agent_label(r.agent_id, live_agents, r.agent_name)
            seen_agents[r.agent_id] = {"id": r.agent_id, "name": lbl, "deleted": is_del}
    distinct_models = sorted({r.model.strip() for r in window_all_source_rows if r.model.strip()})

    return {
        "window": window,
        "timezone": timezone,
        "source": norm_source or "all",
        "split_by": valid_split,
        "range_start": start,
        "range_end": end,
        "totals": totals,
        "sources": sources,
        "trend": {
            "days": days_axis,
            "series": series,
        },
        "top_models": top_models,
        "calendar": calendar,
        "insights": insights,
        "filter_options": {
            "agents": sorted(seen_agents.values(), key=lambda x: (x["deleted"], x["name"].lower())),
            "models": distinct_models,
        },
    }


def build_usage_ledger(
    server: Any,
    *,
    user_id: int | None,
    agent_id: str | None,
    source: str | None,
    model: str | None,
    window: str,
    query: str | None,
    limit: int,
    offset: int,
    timezone: str,
) -> dict[str, Any]:
    """Build paginated newest-first ledger rows with deleted-entity snapshot fallback."""
    live_agents = _agent_maps(server)
    live_users = _user_maps(server)
    rows, total = server.services.usage_repo.list_ledger_page(
        user_id=user_id,
        agent_id=agent_id,
        window=window,
        timezone=timezone,
        source=source,
        model=model,
        query=query,
        limit=limit,
        offset=offset,
    )
    items: list[dict[str, Any]] = []
    for r in rows:
        agent_label, agent_deleted = _resolve_agent_label(r.agent_id, live_agents, r.agent_name)
        user_label, user_deleted = _resolve_user_label(r.user_id, live_users, r.username)
        prefix, short = _split_model(r.model)
        items.append(
            {
                "id": r.id,
                "ts": r.ts,
                "agent_id": r.agent_id,
                "agent_name": agent_label,
                "agent_deleted": agent_deleted,
                "user_id": r.user_id,
                "username": user_label,
                "user_deleted": user_deleted,
                "thread_id": r.thread_id,
                "model": r.model or "(unknown)",
                "model_prefix": prefix,
                "model_name": short,
                "source": r.source,
                "source_group": _source_group(r.source),
                "input_tokens": r.input_tokens,
                "uncached_input_tokens": r.uncached_input_tokens,
                "cache_read_tokens": r.cache_read_tokens,
                "cache_write_tokens": r.cache_write_tokens,
                "output_tokens": r.output_tokens,
                "reasoning_tokens": r.reasoning_tokens,
                "total_tokens": r.total_tokens,
                "cache_hit_percent": _pct(r.cache_read_tokens, r.input_tokens),
                "model_calls": r.model_calls,
            }
        )
    return {
        "total": total,
        "limit": max(1, min(int(limit), 200)),
        "offset": max(0, int(offset)),
        "items": items,
    }


def build_usage_sessions(
    server: Any,
    *,
    user_id: int | None,
    agent_id: str | None,
    source: str | None,
    model: str | None,
    window: str,
    sort_by: str,
    query: str | None,
    limit: int,
    timezone: str,
) -> dict[str, Any]:
    """Build focused Sessions analytics (KPIs, expert/channel breakdown, Top Sessions, Tools & latency, recent stream)."""
    start, end = resolve_usage_window(window, timezone=timezone)
    rows = server.services.usage_repo.list_rows_in_range(
        user_id=user_id,
        agent_id=agent_id,
        start=start,
        end=end,
        source=source,
        model=model,
    )
    live_agents = _agent_maps(server)

    # Group rows with a thread_id into sessions.
    by_tid: dict[str, list[UsageRow]] = defaultdict(list)
    for r in rows:
        if r.thread_id:
            by_tid[r.thread_id].append(r)

    thread_ids = list(by_tid.keys())
    threads_by_id = server.services.thread_repo.list_by_thread_ids(thread_ids)
    tool_events = server.services.trajectory_event_repo.list_for_threads(thread_ids, kinds=["tool"])

    tool_calls_by_tid: Counter[str] = Counter()
    tool_dur_by_tid: dict[str, list[float]] = defaultdict(list)
    tool_stats: dict[str, dict[str, Any]] = {}
    all_tool_durs: list[float] = []

    for ev in tool_events:
        tid = ev.thread_id
        tname = str(ev.payload.get("name") or "tool").strip() or "tool"
        dur_raw = ev.payload.get("tool_duration_ms")
        dur = (
            float(dur_raw)
            if isinstance(dur_raw, (int, float))
            and not isinstance(dur_raw, bool)
            and float(dur_raw) > 0
            else None
        )
        tool_calls_by_tid[tid] += 1
        if dur is not None:
            tool_dur_by_tid[tid].append(dur)
            all_tool_durs.append(dur)
        entry = tool_stats.setdefault(
            tname,
            {"name": tname, "calls": 0, "threads": set(), "durations": []},
        )
        entry["calls"] += 1
        entry["threads"].add(tid)
        if dur is not None:
            entry["durations"].append(dur)

    session_items: list[dict[str, Any]] = []
    expert_totals: dict[str, dict[str, Any]] = {}
    channel_totals: dict[str, dict[str, Any]] = {}

    for tid, trows in by_tid.items():
        tmeta = threads_by_id.get(tid)
        thread_deleted = tmeta is None
        last_row = trows[-1]
        aid = last_row.agent_id
        snap = next((r.agent_name for r in reversed(trows) if r.agent_name), "")
        agent_label, agent_deleted = _resolve_agent_label(aid, live_agents, snap)
        channel = str(getattr(tmeta, "channel_type", "") or "").strip().lower()
        if not channel:
            channel = last_row.source if last_row.source in ("team", "cron") else "web"
        title = str(getattr(tmeta, "title", "") or "").strip()
        last_active = max(
            int(getattr(tmeta, "last_active", 0) or 0),
            max(r.ts for r in trows),
        )
        model_name = str(getattr(tmeta, "model_ref", "") or last_row.model or "(unknown)")
        effort = str(getattr(tmeta, "reasoning_effort", "") or "")

        tok_total = sum(r.total_tokens for r in trows)
        tok_in = sum(r.input_tokens for r in trows)
        tok_out = sum(r.output_tokens for r in trows)
        tok_cache = sum(r.cache_read_tokens for r in trows)
        turns = len(trows)
        t_calls = tool_calls_by_tid.get(tid, 0)
        durs = tool_dur_by_tid.get(tid, [])
        avg_dur = round(sum(durs) / len(durs), 1) if durs else None
        total_dur = round(sum(durs), 1) if durs else 0.0

        session_items.append(
            {
                "thread_id": tid,
                "title": title,
                "thread_deleted": thread_deleted,
                "agent_id": aid,
                "agent_name": agent_label,
                "agent_deleted": agent_deleted,
                "channel_type": channel,
                "model": model_name,
                "reasoning_effort": effort,
                "last_active": last_active,
                "turns": turns,
                "total_tokens": tok_total,
                "input_tokens": tok_in,
                "output_tokens": tok_out,
                "cache_read_tokens": tok_cache,
                "cache_hit_percent": _pct(tok_cache, tok_in),
                "tool_calls": t_calls,
                "avg_tool_duration_ms": avg_dur,
                "total_tool_duration_ms": total_dur,
            }
        )

        exp = expert_totals.setdefault(
            aid,
            {
                "key": aid,
                "label": agent_label,
                "deleted": agent_deleted,
                "tokens": 0,
                "sessions": 0,
                "turns": 0,
            },
        )
        exp["tokens"] += tok_total
        exp["sessions"] += 1
        exp["turns"] += turns

        ch_item = channel_totals.setdefault(
            channel,
            {"key": channel, "label": channel, "tokens": 0, "sessions": 0, "turns": 0},
        )
        ch_item["tokens"] += tok_total
        ch_item["sessions"] += 1
        ch_item["turns"] += turns

    sess_tokens = sorted(s["total_tokens"] for s in session_items)
    total_sess = len(sess_tokens)
    median_tok = int(statistics.median(sess_tokens)) if total_sess else 0
    p90_idx = min(total_sess - 1, max(0, int(total_sess * 0.9))) if total_sess else 0
    p90_tok = sess_tokens[p90_idx] if total_sess else 0

    sess_total_tokens = sum(s["total_tokens"] for s in session_items)
    chat_tokens = sum(r.total_tokens for r in rows if r.thread_id and r.source == "chat")
    team_tokens = sum(r.total_tokens for r in rows if r.thread_id and r.source == "team")

    by_expert = sorted(expert_totals.values(), key=lambda x: x["tokens"], reverse=True)
    for item in by_expert:
        item["share_percent"] = _pct(item["tokens"], sess_total_tokens)

    by_channel = sorted(channel_totals.values(), key=lambda x: x["tokens"], reverse=True)
    for item in by_channel:
        item["share_percent"] = _pct(item["tokens"], sess_total_tokens)

    sort_key = (sort_by or "tokens").strip().lower()
    if sort_key == "turns":
        top_sessions = sorted(session_items, key=lambda x: x["turns"], reverse=True)[:10]
    elif sort_key == "tool_duration":
        top_sessions = sorted(
            session_items, key=lambda x: x["total_tool_duration_ms"], reverse=True
        )[:10]
    else:
        top_sessions = sorted(session_items, key=lambda x: x["total_tokens"], reverse=True)[:10]

    total_tool_calls = len(tool_events)
    ordered_tools = sorted(tool_stats.values(), key=lambda x: x["calls"], reverse=True)
    tools_out: list[dict[str, Any]] = []
    for entry in ordered_tools[:12]:
        durs = entry["durations"]
        tools_out.append(
            {
                "name": entry["name"],
                "calls": entry["calls"],
                "sessions": len(entry["threads"]),
                "share_percent": _pct(entry["calls"], total_tool_calls),
                "avg_duration_ms": round(sum(durs) / len(durs), 1) if durs else None,
                "p50_duration_ms": round(float(statistics.median(durs)), 1) if durs else None,
            }
        )

    q = (query or "").strip().lower()
    recent = sorted(session_items, key=lambda x: x["last_active"], reverse=True)
    if q:
        recent = [
            s
            for s in recent
            if q
            in f"{s['title']} {s['thread_id']} {s['agent_id']} {s['agent_name']} {s['model']} {s['channel_type']}".lower()
        ]
    safe_limit = max(1, min(int(limit), 100))

    return {
        "window": window,
        "kpis": {
            "total_sessions": total_sess,
            "median_tokens": median_tok,
            "p90_tokens": p90_tok,
            "total_tokens": sess_total_tokens,
            "chat_tokens": chat_tokens,
            "team_tokens": team_tokens,
            "total_tool_calls": total_tool_calls,
            "avg_tool_duration_ms": (
                round(sum(all_tool_durs) / len(all_tool_durs), 1) if all_tool_durs else None
            ),
            "active_experts": len(by_expert),
            "active_channels": len(by_channel),
            "channels": [c["key"] for c in by_channel],
        },
        "by_expert": by_expert,
        "by_channel": by_channel,
        "top_sessions": top_sessions,
        "tools": tools_out,
        "recent_sessions": recent[:safe_limit],
        "recent_total": len(recent),
    }


def build_usage_context(
    server: Any,
    *,
    user_id: int | None,
    agent_id: str | None,
    window: str,
    timezone: str,
) -> dict[str, Any]:
    """Build Context Health diagnostics & session watermark compaction curves."""
    start, end = resolve_usage_window(window, timezone=timezone)
    rows = server.services.usage_repo.list_rows_in_range(
        user_id=user_id,
        agent_id=agent_id,
        start=start,
        end=end,
    )
    live_agents = _agent_maps(server)
    ctx_windows = _model_context_windows(server)

    by_agent: dict[str, list[UsageRow]] = defaultdict(list)
    by_tid: dict[str, list[UsageRow]] = defaultdict(list)
    for r in rows:
        by_agent[r.agent_id].append(r)
        if r.thread_id:
            by_tid[r.thread_id].append(r)

    thread_ids = list(by_tid.keys())
    threads_by_id = server.services.thread_repo.list_by_thread_ids(thread_ids)
    traj_events = server.services.trajectory_event_repo.list_for_threads(
        thread_ids, kinds=["system", "context", "tool", "compacted"]
    )

    compactions_by_tid: dict[str, list[float]] = defaultdict(list)
    comp_est_by_agent: dict[str, dict[str, int]] = defaultdict(
        lambda: {"system": 0, "tools": 0, "memory": 0, "tool_results": 0}
    )

    for ev in traj_events:
        if ev.kind == "compacted":
            compactions_by_tid[ev.thread_id].append(ev.ts)
        elif ev.kind == "system":
            comp_est_by_agent[ev.agent_id]["system"] += _estimate_chars_tokens(
                ev.payload.get("content") or ev.summary
            )
        elif ev.kind == "context":
            src = str(ev.payload.get("source") or "").lower()
            est = _estimate_chars_tokens(ev.payload.get("content") or ev.summary)
            if "tool" in src or "mcp" in src:
                comp_est_by_agent[ev.agent_id]["tools"] += est
            elif "system" in src:
                comp_est_by_agent[ev.agent_id]["system"] += est
            else:
                comp_est_by_agent[ev.agent_id]["memory"] += est
        elif ev.kind == "tool":
            comp_est_by_agent[ev.agent_id]["tools"] += _estimate_chars_tokens(
                ev.payload.get("args")
            )
            comp_est_by_agent[ev.agent_id]["tool_results"] += _estimate_chars_tokens(
                ev.payload.get("result")
            )

    experts_out: list[dict[str, Any]] = []
    insights_out: list[dict[str, Any]] = []

    for aid, arows in sorted(
        by_agent.items(),
        key=lambda kv: sum(x.total_tokens for x in kv[1]),
        reverse=True,
    ):
        snap = next((r.agent_name for r in reversed(arows) if r.agent_name), "")
        agent_label, agent_deleted = _resolve_agent_label(aid, live_agents, snap)

        a_tids = {r.thread_id for r in arows if r.thread_id}
        per_thread: dict[str, list[UsageRow]] = defaultdict(list)
        for r in arows:
            if r.thread_id:
                per_thread[r.thread_id].append(r)

        inputs = [r.input_tokens for r in arows if r.input_tokens > 0]
        typical_input = int(statistics.median(inputs)) if inputs else 0
        peak_input = max(inputs) if inputs else 0
        starts = [
            tlist[0].input_tokens
            for tlist in per_thread.values()
            if tlist and tlist[0].input_tokens > 0
        ]
        start_input = int(statistics.median(starts)) if starts else typical_input

        growths: list[int] = []
        for tlist in per_thread.values():
            for idx in range(1, len(tlist)):
                delta = tlist[idx].input_tokens - tlist[idx - 1].input_tokens
                if delta > 0:
                    growths.append(delta)
        avg_growth = int(sum(growths) / len(growths)) if growths else 0

        tot_in = sum(r.input_tokens for r in arows)
        tot_cache = sum(r.cache_read_tokens for r in arows)
        cache_hit = _pct(tot_cache, tot_in)

        model_counter = Counter(r.model.strip() for r in arows if r.model.strip())
        primary_model = model_counter.most_common(1)[0][0] if model_counter else "(unknown)"
        ctx_win, win_est = _lookup_context_window(primary_model, ctx_windows)
        compactions = sum(len(compactions_by_tid.get(tid, [])) for tid in a_tids)

        # Deterministic, transparent 100-point rubric:
        # Cache efficiency (35) + Lean start (25) + Growth slope (20) + Window headroom (20).
        cache_score = min(35, round(cache_hit / 100.0 * 35))
        start_ratio = start_input / ctx_win if ctx_win > 0 else 0.0
        lean_start_score = max(0, min(25, round((1.0 - min(start_ratio / 0.35, 1.0)) * 25)))
        growth_ratio = avg_growth / ctx_win if ctx_win > 0 else 0.0
        growth_score = max(0, min(20, round((1.0 - min(growth_ratio / 0.08, 1.0)) * 20)))
        peak_ratio = peak_input / ctx_win if ctx_win > 0 else 0.0
        headroom_score = max(0, min(20, round((1.0 - min(peak_ratio, 1.0)) * 20)))
        score = cache_score + lean_start_score + growth_score + headroom_score
        grade = "excellent" if score >= 85 else ("good" if score >= 65 else "attention")

        tags: list[dict[str, str]] = []
        if cache_hit >= 70.0:
            tags.append({"key": "cache_friendly", "tone": "good"})
        elif tot_in > 0:
            tags.append({"key": "cache_low", "tone": "warn"})
        if start_ratio <= 0.12:
            tags.append({"key": "lean_start", "tone": "good"})
        elif start_ratio >= 0.22:
            tags.append({"key": "heavy_start", "tone": "warn"})
        if compactions > 0:
            tags.append({"key": "compacted", "tone": "neutral", "value": str(compactions)})

        # Composition estimate (grounded in trajectory_events when present).
        comp_est = comp_est_by_agent.get(aid, {})
        est_sys = int(comp_est.get("system", 0))
        est_tools = int(comp_est.get("tools", 0))
        est_mem = int(comp_est.get("memory", 0))
        est_res = int(comp_est.get("tool_results", 0))
        est_sum = est_sys + est_tools + est_mem + est_res
        composition: list[dict[str, Any]] = []
        if est_sum > 0 and tot_in > 0:
            base = max(tot_in, est_sum)
            conv = max(0, base - est_sum)
            raw_parts = [
                ("system", est_sys),
                ("tools", est_tools),
                ("memory", est_mem),
                ("tool_results", est_res),
                ("conversation", conv),
            ]
            for pkey, pval in raw_parts:
                if pval > 0:
                    composition.append({"key": pkey, "percent": _pct(pval, base)})

        experts_out.append(
            {
                "agent_id": aid,
                "agent_name": agent_label,
                "deleted": agent_deleted,
                "turns": len(arows),
                "sessions": len(a_tids),
                "primary_model": primary_model,
                "models": [m for m, _c in model_counter.most_common(4)],
                "score": score,
                "grade": grade,
                "sub_scores": {
                    "cache": cache_score,
                    "lean_start": lean_start_score,
                    "growth": growth_score,
                    "headroom": headroom_score,
                },
                "tags": tags,
                "typical_input": typical_input,
                "peak_input": peak_input,
                "start_input": start_input,
                "avg_growth": avg_growth,
                "cache_hit_percent": cache_hit,
                "context_window": ctx_win,
                "window_estimated": win_est,
                "compactions": compactions,
                "composition": composition,
            }
        )

        if grade == "attention" or start_ratio >= 0.22:
            insights_out.append(
                {
                    "agent_id": aid,
                    "agent_name": agent_label,
                    "kind": "heavy_start" if start_ratio >= 0.22 else "low_cache",
                    "score": score,
                    "cache_hit_percent": cache_hit,
                    "start_input": start_input,
                    "context_window": ctx_win,
                }
            )

    # Session context watermark & sawtooth compaction curves.
    wm_sessions: list[dict[str, Any]] = []
    for tid, trows in by_tid.items():
        tmeta = threads_by_id.get(tid)
        thread_deleted = tmeta is None
        last_row = trows[-1]
        aid = last_row.agent_id
        snap = next((r.agent_name for r in reversed(trows) if r.agent_name), "")
        agent_label, agent_deleted = _resolve_agent_label(aid, live_agents, snap)
        model_name = str(getattr(tmeta, "model_ref", "") or last_row.model or "(unknown)")
        ctx_win, _win_est = _lookup_context_window(model_name, ctx_windows)
        channel = str(getattr(tmeta, "channel_type", "") or "").strip().lower()
        if not channel:
            channel = last_row.source if last_row.source in ("team", "cron") else "web"
        title = str(getattr(tmeta, "title", "") or "").strip()
        last_active = max(
            int(getattr(tmeta, "last_active", 0) or 0),
            max(r.ts for r in trows),
        )

        points: list[float] = []
        compaction_indices: list[int] = []
        comp_ts = sorted(compactions_by_tid.get(tid, []))
        comp_cursor = 0

        for idx, r in enumerate(trows):
            pct_val = min(100.0, _pct(r.input_tokens, ctx_win))
            points.append(pct_val)
            # Mark compaction either by persisted compacted event ts or sharp >30% prompt drop.
            marked = False
            while comp_cursor < len(comp_ts) and comp_ts[comp_cursor] <= r.ts:
                if idx > 0:
                    compaction_indices.append(idx)
                    marked = True
                comp_cursor += 1
            if not marked and idx > 0 and points[idx - 1] - pct_val >= 25.0:
                compaction_indices.append(idx)

        peak_pct = max(points) if points else 0.0
        comp_count = max(len(comp_ts), len(compaction_indices))
        wm_sessions.append(
            {
                "thread_id": tid,
                "title": title,
                "thread_deleted": thread_deleted,
                "agent_id": aid,
                "agent_name": agent_label,
                "agent_deleted": agent_deleted,
                "model": model_name,
                "channel_type": channel,
                "last_active": last_active,
                "turns": len(trows),
                "compactions": comp_count,
                "peak_percent": round(peak_pct, 1),
                "latest_percent": round(points[-1], 1) if points else 0.0,
                "context_window": ctx_win,
                "points": points[-24:],
                "compaction_indices": [
                    i - max(0, len(points) - 24)
                    for i in compaction_indices
                    if i >= max(0, len(points) - 24)
                ],
            }
        )

    wm_sessions.sort(key=lambda x: (x["peak_percent"], x["last_active"]), reverse=True)

    return {
        "window": window,
        "insights": insights_out[:3],
        "experts": experts_out,
        "sessions": wm_sessions[:30],
    }
