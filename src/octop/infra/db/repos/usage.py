"""Token usage ledger access."""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from octop.infra.db.pool import DatabasePool
from octop.infra.db.repos._base import (
    DbRow,
    insert_returning_id,
    now_ts,
    sql_in_placeholders,
    sql_unix_day_bucket,
)

_DAY_S = 86_400
_DAY_WINDOW_RE = re.compile(r"^day:(\d{4}-\d{2}-\d{2})$")
_MONTH_WINDOW_RE = re.compile(r"^month:(\d{4}-\d{2})$")
_RANGE_WINDOW_RE = re.compile(r"^range:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$")
DETAIL_EXPORT_LIMIT = 50_000
BACKGROUND_SOURCES = ("memory_extract", "proactive_care", "compaction")


def _row_str(r: DbRow, key: str) -> str:
    try:
        val = r[key]
    except (KeyError, IndexError):
        return ""
    return str(val or "")


@dataclass(frozen=True)
class UsageRow:
    id: int
    ts: int
    agent_id: str
    user_id: int
    thread_id: str
    model: str
    input_tokens: int
    uncached_input_tokens: int
    cache_read_tokens: int
    cache_write_tokens: int
    output_tokens: int
    reasoning_tokens: int
    total_tokens: int
    model_calls: int
    source: str
    agent_name: str = ""
    username: str = ""

    @classmethod
    def from_row(cls, r: DbRow) -> UsageRow:
        return cls(
            id=r["id"],
            ts=r["ts"],
            agent_id=r["agent_id"],
            user_id=r["user_id"],
            thread_id=r["thread_id"],
            model=r["model"],
            input_tokens=r["input_tokens"],
            uncached_input_tokens=r["uncached_input_tokens"],
            cache_read_tokens=r["cache_read_tokens"],
            cache_write_tokens=r["cache_write_tokens"],
            output_tokens=r["output_tokens"],
            reasoning_tokens=r["reasoning_tokens"],
            total_tokens=r["total_tokens"],
            model_calls=r["model_calls"],
            source=r["source"],
            agent_name=_row_str(r, "agent_name"),
            username=_row_str(r, "username"),
        )


def _zoneinfo(timezone: str) -> ZoneInfo:
    try:
        return ZoneInfo(timezone)
    except ZoneInfoNotFoundError:
        return ZoneInfo("UTC")


def resolve_usage_window(
    window: str,
    *,
    timezone: str = "UTC",
    now: int | None = None,
) -> tuple[int, int]:
    """Map a window alias to ``[start, end)`` unix seconds in *timezone*.

    Supported:
      today | yesterday | last_7d | last_30d | all
      day:YYYY-MM-DD | month:YYYY-MM
      range:YYYY-MM-DD:YYYY-MM-DD  (inclusive calendar days)
    """
    tz = _zoneinfo(timezone)
    now_ts_val = int(time.time() if now is None else now)
    now_dt = datetime.fromtimestamp(now_ts_val, tz=tz)
    end_open = now_ts_val + 1

    day_match = _DAY_WINDOW_RE.fullmatch(window)
    if day_match is not None:
        day = datetime.strptime(day_match.group(1), "%Y-%m-%d").date()
        start_dt = datetime(day.year, day.month, day.day, tzinfo=tz)
        end_dt = start_dt + timedelta(days=1)
        return int(start_dt.timestamp()), int(end_dt.timestamp())

    month_match = _MONTH_WINDOW_RE.fullmatch(window)
    if month_match is not None:
        year_s, month_s = month_match.group(1).split("-")
        year, month = int(year_s), int(month_s)
        start_dt = datetime(year, month, 1, tzinfo=tz)
        if month == 12:
            end_dt = datetime(year + 1, 1, 1, tzinfo=tz)
        else:
            end_dt = datetime(year, month + 1, 1, tzinfo=tz)
        return int(start_dt.timestamp()), int(end_dt.timestamp())

    range_match = _RANGE_WINDOW_RE.fullmatch(window)
    if range_match is not None:
        start_day = datetime.strptime(range_match.group(1), "%Y-%m-%d").date()
        end_day = datetime.strptime(range_match.group(2), "%Y-%m-%d").date()
        if end_day < start_day:
            raise ValueError(f"invalid usage window: {window!r}")
        start_dt = datetime(start_day.year, start_day.month, start_day.day, tzinfo=tz)
        end_dt = datetime(end_day.year, end_day.month, end_day.day, tzinfo=tz) + timedelta(days=1)
        return int(start_dt.timestamp()), int(end_dt.timestamp())

    if window.startswith("day:") or window.startswith("month:") or window.startswith("range:"):
        raise ValueError(f"invalid usage window: {window!r}")

    if window == "today":
        start_dt = now_dt.replace(hour=0, minute=0, second=0, microsecond=0)
        return int(start_dt.timestamp()), end_open
    if window == "yesterday":
        today_start = now_dt.replace(hour=0, minute=0, second=0, microsecond=0)
        start_dt = today_start - timedelta(days=1)
        return int(start_dt.timestamp()), int(today_start.timestamp())
    if window == "last_7d":
        return now_ts_val - 7 * _DAY_S, end_open
    if window == "last_30d":
        return now_ts_val - 30 * _DAY_S, end_open
    if window == "all":
        return 0, end_open
    # Default: last_30d
    return now_ts_val - 30 * _DAY_S, end_open


def _normalize_source_filter(source: str | None) -> str | None:
    if source is None:
        return None
    cleaned = source.strip().lower()
    if not cleaned or cleaned == "all":
        return None
    return cleaned


def _provider_sql_expr(*, dialect: str) -> str:
    if dialect == "postgresql":
        return (
            "CASE "
            "WHEN position('/' in model) > 1 THEN split_part(model, '/', 1) "
            "WHEN position(':' in model) > 1 THEN split_part(model, ':', 1) "
            "ELSE '(unknown)' END"
        )
    return (
        "CASE "
        "WHEN instr(model, '/') > 1 THEN substr(model, 1, instr(model, '/') - 1) "
        "WHEN instr(model, ':') > 1 THEN substr(model, 1, instr(model, ':') - 1) "
        "ELSE '(unknown)' END"
    )


class UsageRepo:
    def __init__(self, db: DatabasePool):
        self._db = db
        self._has_snapshot_cols: bool | None = None

    def _supports_snapshot_columns(self, conn: Any) -> bool:
        if self._has_snapshot_cols is not None:
            return self._has_snapshot_cols
        if self._db.dialect == "postgresql":
            rows = conn.execute(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_name = 'usage_log' AND column_name IN ('agent_name', 'username')"
            ).fetchall()
            cols = {str(r["column_name"]) for r in rows}
        else:
            rows = conn.execute("PRAGMA table_info(usage_log)").fetchall()
            cols = {str(r["name"]) for r in rows}
        self._has_snapshot_cols = {"agent_name", "username"}.issubset(cols)
        return self._has_snapshot_cols

    # --- write -----------------------------------------------------------

    def record(
        self,
        *,
        agent_id: str,
        user_id: int,
        input_tokens: int,
        output_tokens: int,
        uncached_input_tokens: int | None = None,
        cache_read_tokens: int = 0,
        cache_write_tokens: int = 0,
        reasoning_tokens: int = 0,
        model_calls: int = 1,
        model: str = "",
        thread_id: str = "",
        source: str = "chat",
        agent_name: str = "",
        username: str = "",
        ts: int | None = None,
        turn_id: str | None = None,
        outcome_json: str | None = None,
        expected_turn: str | None = None,
    ) -> int:
        """Append one usage row. Returns the new row id."""
        with self._db.transaction() as conn:
            if turn_id is not None:
                # Persist the projection and the ledger in one transaction. A late
                # finalizer must not overwrite the next turn or charge twice.
                changed = conn.execute(
                    "UPDATE threads SET last_turn_json=? WHERE thread_id=? "
                    "AND last_turn_id=? AND last_turn_json=?",
                    (outcome_json, thread_id, turn_id, expected_turn),
                )
                if changed.rowcount != 1:
                    return 0
            return insert_returning_id(
                conn,
                """
                INSERT INTO usage_log (
                    ts, agent_id, user_id, thread_id, model,
                    input_tokens, uncached_input_tokens,
                    cache_read_tokens, cache_write_tokens,
                    output_tokens, reasoning_tokens, total_tokens, model_calls, source,
                    agent_name, username, turn_id, outcome_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ts or now_ts(),
                    agent_id,
                    user_id,
                    thread_id,
                    model,
                    int(input_tokens),
                    int(input_tokens)
                    if uncached_input_tokens is None
                    else int(uncached_input_tokens),
                    int(cache_read_tokens),
                    int(cache_write_tokens),
                    int(output_tokens),
                    int(reasoning_tokens),
                    int(input_tokens) + int(output_tokens),
                    int(model_calls),
                    source,
                    agent_name,
                    username,
                    turn_id,
                    outcome_json,
                ),
            )

    # --- read / aggregate ------------------------------------------------

    def _scope_filter(
        self,
        *,
        user_id: int | None,
        agent_id: str | None,
        window: str,
        timezone: str,
        source: str | None = None,
        model: str | None = None,
        range_override: tuple[int, int] | None = None,
    ) -> tuple[str, list[Any], int, int]:
        if range_override is not None:
            start, end = range_override
        else:
            start, end = resolve_usage_window(window, timezone=timezone)
        where: list[str] = ["ts >= ?", "ts < ?"]
        params: list[Any] = [start, end]
        if user_id is not None:
            where.append("user_id = ?")
            params.append(user_id)
        if agent_id is not None:
            where.append("agent_id = ?")
            params.append(agent_id)
        norm_source = _normalize_source_filter(source)
        if norm_source == "background":
            where.append(f"source IN ({sql_in_placeholders(len(BACKGROUND_SOURCES))})")
            params.extend(BACKGROUND_SOURCES)
        elif norm_source is not None:
            where.append("source = ?")
            params.append(norm_source)
        if model is not None and model.strip() and model.strip().lower() != "all":
            where.append("model = ?")
            params.append(model.strip())
        return " AND ".join(where), params, start, end

    def summary(
        self,
        *,
        user_id: int | None = None,
        agent_id: str | None = None,
        window: str = "last_30d",
        granularity: str = "by_day",
        timezone: str = "UTC",
        source: str | None = None,
        model: str | None = None,
        max_buckets: int | None = None,
    ) -> dict[str, Any]:
        """Aggregate usage rows, optionally filtered to one user/agent/source/model.

        ``user_id=None`` and ``agent_id=None`` returns global totals
        (admin scope); otherwise rows are scoped accordingly.
        """
        norm_source = _normalize_source_filter(source)
        where_sql, params, start, end = self._scope_filter(
            user_id=user_id,
            agent_id=agent_id,
            window=window,
            timezone=timezone,
            source=norm_source,
            model=model,
        )

        # Roll-up totals
        with self._db.connect() as conn:
            row = conn.execute(
                f"""
                SELECT
                    COALESCE(SUM(input_tokens), 0)  AS input_tokens,
                    COALESCE(SUM(uncached_input_tokens), 0) AS uncached_input_tokens,
                    COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
                    COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
                    COALESCE(SUM(output_tokens), 0) AS output_tokens,
                    COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
                    COALESCE(SUM(total_tokens), 0)  AS total_tokens,
                    COALESCE(SUM(model_calls), 0) AS model_calls,
                    COUNT(*) AS ledger_rows,
                    COALESCE(SUM(CASE WHEN source = 'chat' THEN 1 ELSE 0 END), 0) AS chat_turns,
                    COALESCE(
                        SUM(CASE WHEN source = 'chat' THEN total_tokens ELSE 0 END), 0
                    ) AS chat_total_tokens
                FROM usage_log WHERE {where_sql}
                """,
                params,
            ).fetchone()
            ledger_rows = int(row["ledger_rows"])
            chat_turns = int(row["chat_turns"])
            chat_total_tokens = int(row["chat_total_tokens"])
            effective_turns = chat_turns if norm_source is None else ledger_rows
            totals = {
                "input_tokens": int(row["input_tokens"]),
                "uncached_input_tokens": int(row["uncached_input_tokens"]),
                "cache_read_tokens": int(row["cache_read_tokens"]),
                "cache_write_tokens": int(row["cache_write_tokens"]),
                "output_tokens": int(row["output_tokens"]),
                "reasoning_tokens": int(row["reasoning_tokens"]),
                "total_tokens": int(row["total_tokens"]),
                "model_calls": int(row["model_calls"]),
                "ledger_rows": ledger_rows,
                "chat_turns": chat_turns,
                "chat_total_tokens": chat_total_tokens,
                "turns": effective_turns,
            }

            buckets: list[dict[str, Any]] = []
            total_buckets = 0
            truncated = False

            def _apply_cap(rows_all: list[Any], *, allow_cap: bool) -> list[Any]:
                nonlocal total_buckets, truncated
                total_buckets = len(rows_all)
                if (
                    allow_cap
                    and max_buckets is not None
                    and max_buckets > 0
                    and total_buckets > max_buckets
                ):
                    truncated = True
                    return rows_all[:max_buckets]
                return rows_all

            def _bucket_dict(r: Any, *, key: str, label: str) -> dict[str, Any]:
                b_rows = int(r["ledger_rows"] or 0)
                b_chat = int(r["chat_turns"] or 0)
                return {
                    "key": key,
                    "label": label,
                    "input_tokens": int(r["input_tokens"] or 0),
                    "uncached_input_tokens": int(r["uncached_input_tokens"] or 0),
                    "cache_read_tokens": int(r["cache_read_tokens"] or 0),
                    "cache_write_tokens": int(r["cache_write_tokens"] or 0),
                    "output_tokens": int(r["output_tokens"] or 0),
                    "reasoning_tokens": int(r["reasoning_tokens"] or 0),
                    "total_tokens": int(r["total_tokens"] or 0),
                    "model_calls": int(r["model_calls"] or 0),
                    "ledger_rows": b_rows,
                    "chat_turns": b_chat,
                    "turns": b_chat if norm_source is None else b_rows,
                }

            agg_cols = (
                "SUM(input_tokens) AS input_tokens, "
                "SUM(uncached_input_tokens) AS uncached_input_tokens, "
                "SUM(cache_read_tokens) AS cache_read_tokens, "
                "SUM(cache_write_tokens) AS cache_write_tokens, "
                "SUM(output_tokens) AS output_tokens, "
                "SUM(reasoning_tokens) AS reasoning_tokens, "
                "SUM(total_tokens) AS total_tokens, "
                "SUM(model_calls) AS model_calls, "
                "COUNT(*) AS ledger_rows, "
                "COALESCE(SUM(CASE WHEN source = 'chat' THEN 1 ELSE 0 END), 0) AS chat_turns"
            )

            if granularity == "by_day":
                day_expr = sql_unix_day_bucket("ts", dialect=self._db.dialect)
                bucket_rows = conn.execute(
                    f"""
                    SELECT {day_expr} AS bucket, {agg_cols}
                    FROM usage_log WHERE {where_sql}
                    GROUP BY bucket
                    ORDER BY bucket DESC
                    """,
                    params,
                ).fetchall()
                total_buckets = len(bucket_rows)
                buckets = [
                    _bucket_dict(r, key=str(r["bucket"]), label=str(r["bucket"]))
                    for r in bucket_rows
                ]
            elif granularity == "by_agent":
                bucket_rows = conn.execute(
                    f"""
                    SELECT
                        agent_id AS bucket,
                        MAX(NULLIF(agent_name, '')) AS snap_label,
                        {agg_cols}
                    FROM usage_log WHERE {where_sql}
                    GROUP BY bucket
                    ORDER BY total_tokens DESC
                    """,
                    params,
                ).fetchall()
                capped = _apply_cap(bucket_rows, allow_cap=True)
                buckets = [
                    _bucket_dict(
                        r,
                        key=str(r["bucket"]),
                        label=str(r["snap_label"] or r["bucket"]),
                    )
                    for r in capped
                ]
            elif granularity == "by_model":
                bucket_rows = conn.execute(
                    f"""
                    SELECT COALESCE(NULLIF(model, ''), '(unknown)') AS bucket, {agg_cols}
                    FROM usage_log WHERE {where_sql}
                    GROUP BY bucket
                    ORDER BY total_tokens DESC
                    """,
                    params,
                ).fetchall()
                capped = _apply_cap(bucket_rows, allow_cap=True)
                buckets = [
                    _bucket_dict(r, key=str(r["bucket"]), label=str(r["bucket"])) for r in capped
                ]
            elif granularity == "by_provider":
                prov_expr = _provider_sql_expr(dialect=self._db.dialect)
                bucket_rows = conn.execute(
                    f"""
                    SELECT {prov_expr} AS bucket, {agg_cols}
                    FROM usage_log WHERE {where_sql}
                    GROUP BY bucket
                    ORDER BY total_tokens DESC
                    """,
                    params,
                ).fetchall()
                capped = _apply_cap(bucket_rows, allow_cap=True)
                buckets = [
                    _bucket_dict(r, key=str(r["bucket"]), label=str(r["bucket"])) for r in capped
                ]
            elif granularity == "by_source":
                bucket_rows = conn.execute(
                    f"""
                    SELECT COALESCE(NULLIF(source, ''), 'chat') AS bucket, {agg_cols}
                    FROM usage_log WHERE {where_sql}
                    GROUP BY bucket
                    ORDER BY total_tokens DESC
                    """,
                    params,
                ).fetchall()
                capped = _apply_cap(bucket_rows, allow_cap=True)
                buckets = [
                    _bucket_dict(r, key=str(r["bucket"]), label=str(r["bucket"])) for r in capped
                ]
            elif granularity == "by_user":
                bucket_rows = conn.execute(
                    f"""
                    SELECT
                        user_id AS bucket,
                        MAX(NULLIF(username, '')) AS snap_label,
                        {agg_cols}
                    FROM usage_log WHERE {where_sql}
                    GROUP BY bucket
                    ORDER BY total_tokens DESC
                    """,
                    params,
                ).fetchall()
                capped = _apply_cap(bucket_rows, allow_cap=True)
                buckets = [
                    _bucket_dict(
                        r,
                        key=str(int(r["bucket"])),
                        label=str(r["snap_label"] or int(r["bucket"])),
                    )
                    for r in capped
                ]
            # ``total`` granularity → no buckets

        if norm_source is None:
            if chat_turns > 0:
                avg = chat_total_tokens // chat_turns
            elif ledger_rows > 0:
                avg = totals["total_tokens"] // ledger_rows
            else:
                avg = 0
        else:
            avg = totals["total_tokens"] // ledger_rows if ledger_rows else 0

        cache_hit_percent = (
            round(totals["cache_read_tokens"] / totals["input_tokens"] * 100)
            if totals["input_tokens"]
            else 0
        )
        return {
            "window": window,
            "granularity": granularity,
            "source": norm_source or "all",
            "range_start": start,
            "range_end": end,
            **totals,
            "avg_per_turn": avg,
            "cache_hit_percent": cache_hit_percent,
            "truncated": truncated,
            "total_buckets": total_buckets,
            "buckets": buckets,
        }

    def count_detail(
        self,
        *,
        user_id: int | None = None,
        agent_id: str | None = None,
        window: str = "last_30d",
        timezone: str = "UTC",
        source: str | None = None,
        model: str | None = None,
    ) -> int:
        where_sql, params, _start, _end = self._scope_filter(
            user_id=user_id,
            agent_id=agent_id,
            window=window,
            timezone=timezone,
            source=source,
            model=model,
        )
        with self._db.connect() as conn:
            row = conn.execute(
                f"SELECT COUNT(*) AS cnt FROM usage_log WHERE {where_sql}",
                params,
            ).fetchone()
        return int(row["cnt"] if row is not None else 0)

    def list_detail(
        self,
        *,
        user_id: int | None = None,
        agent_id: str | None = None,
        window: str = "last_30d",
        timezone: str = "UTC",
        source: str | None = None,
        model: str | None = None,
        limit: int = DETAIL_EXPORT_LIMIT,
    ) -> list[UsageRow]:
        """Return usage_log rows for Excel export (oldest → newest).

        When ``limit`` truncates, keep the *newest* ``limit`` rows, then
        return them in ascending time order for the sheet.
        """
        where_sql, params, _start, _end = self._scope_filter(
            user_id=user_id,
            agent_id=agent_id,
            window=window,
            timezone=timezone,
            source=source,
            model=model,
        )
        cap = max(1, min(int(limit), DETAIL_EXPORT_LIMIT))
        with self._db.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT
                    id, ts, agent_id, user_id, thread_id, model,
                    input_tokens, uncached_input_tokens,
                    cache_read_tokens, cache_write_tokens,
                    output_tokens, reasoning_tokens, total_tokens,
                    model_calls, source, agent_name, username
                FROM (
                    SELECT
                        id, ts, agent_id, user_id, thread_id, model,
                        input_tokens, uncached_input_tokens,
                        cache_read_tokens, cache_write_tokens,
                        output_tokens, reasoning_tokens, total_tokens,
                        model_calls, source, agent_name, username
                    FROM usage_log
                    WHERE {where_sql}
                    ORDER BY ts DESC, id DESC
                    LIMIT ?
                ) AS recent
                ORDER BY ts ASC, id ASC
                """,
                [*params, cap],
            ).fetchall()
        return [UsageRow.from_row(r) for r in rows]

    def has_agent_usage(self, *, user_id: int, agent_id: str) -> bool:
        with self._db.connect() as conn:
            row = conn.execute(
                "SELECT 1 FROM usage_log WHERE user_id = ? AND agent_id = ? LIMIT 1",
                (user_id, agent_id),
            ).fetchone()
        return row is not None

    def agent_snapshots(
        self, *, user_id: int | None, start: int, end: int, model: str | None
    ) -> dict[str, str]:
        """One label per expert for the overview, independent of the selected expert."""
        where_sql, params, _, _ = self._scope_filter(
            user_id=user_id,
            agent_id=None,
            window="all",
            timezone="UTC",
            model=model,
            range_override=(start, end),
        )
        with self._db.connect() as conn:
            # Use the same snapshot fallback as the by_agent summary.
            label = (
                "MAX(NULLIF(agent_name, ''))" if self._supports_snapshot_columns(conn) else "NULL"
            )
            rows = conn.execute(
                f"SELECT agent_id, {label} AS label FROM usage_log "
                f"WHERE {where_sql} GROUP BY agent_id",
                params,
            ).fetchall()
        return {str(r["agent_id"]): str(r["label"] or "") for r in rows}

    def list_rows_in_range(
        self,
        *,
        user_id: int | None = None,
        agent_id: str | None = None,
        start: int,
        end: int,
        source: str | None = None,
        model: str | None = None,
    ) -> list[UsageRow]:
        """Read-only scan of ``usage_log`` within explicit ``[start, end)`` bounds."""
        where_sql, params, _s, _e = self._scope_filter(
            user_id=user_id,
            agent_id=agent_id,
            window="all",
            timezone="UTC",
            source=source,
            model=model,
            range_override=(start, end),
        )
        with self._db.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT *
                FROM usage_log
                WHERE {where_sql}
                ORDER BY ts ASC, id ASC
                """,
                params,
            ).fetchall()
        return [UsageRow.from_row(r) for r in rows]

    def list_ledger_page(
        self,
        *,
        user_id: int | None = None,
        agent_id: str | None = None,
        window: str = "last_30d",
        timezone: str = "UTC",
        source: str | None = None,
        model: str | None = None,
        query: str | None = None,
        limit: int = 30,
        offset: int = 0,
    ) -> tuple[list[UsageRow], int]:
        """Paginated newest-first ledger rows with optional substring search."""
        where_sql, params, _start, _end = self._scope_filter(
            user_id=user_id,
            agent_id=agent_id,
            window=window,
            timezone=timezone,
            source=source,
            model=model,
        )
        safe_limit = max(1, min(int(limit), 200))
        safe_offset = max(0, int(offset))
        with self._db.connect() as conn:
            q = (query or "").strip().lower()
            if q:
                like = f"%{q}%"
                if self._supports_snapshot_columns(conn):
                    where_sql += (
                        " AND ("
                        "LOWER(model) LIKE ? OR LOWER(agent_id) LIKE ? "
                        "OR LOWER(agent_name) LIKE ? OR LOWER(username) LIKE ? "
                        "OR LOWER(source) LIKE ? OR LOWER(thread_id) LIKE ?"
                        ")"
                    )
                    params.extend([like, like, like, like, like, like])
                else:
                    where_sql += (
                        " AND ("
                        "LOWER(model) LIKE ? OR LOWER(agent_id) LIKE ? "
                        "OR LOWER(source) LIKE ? OR LOWER(thread_id) LIKE ?"
                        ")"
                    )
                    params.extend([like, like, like, like])
            cnt_row = conn.execute(
                f"SELECT COUNT(*) AS cnt FROM usage_log WHERE {where_sql}",
                params,
            ).fetchone()
            total = int(cnt_row["cnt"] if cnt_row is not None else 0)
            rows = conn.execute(
                f"""
                SELECT *
                FROM usage_log
                WHERE {where_sql}
                ORDER BY ts DESC, id DESC
                LIMIT ? OFFSET ?
                """,
                [*params, safe_limit, safe_offset],
            ).fetchall()
        return [UsageRow.from_row(r) for r in rows], total

    def lifetime_total_tokens(
        self,
        *,
        user_id: int | None = None,
        agent_id: str | None = None,
    ) -> int:
        where: list[str] = ["1 = 1"]
        params: list[Any] = []
        if user_id is not None:
            where.append("user_id = ?")
            params.append(user_id)
        if agent_id is not None:
            where.append("agent_id = ?")
            params.append(agent_id)
        with self._db.connect() as conn:
            row = conn.execute(
                f"SELECT COALESCE(SUM(total_tokens), 0) AS total FROM usage_log WHERE {' AND '.join(where)}",
                params,
            ).fetchone()
        return int(row["total"] if row is not None else 0)

    def thread_totals(self, *, agent_id: str, thread_id: str) -> dict[str, int]:
        """Aggregate token usage for a single thread."""
        with self._db.connect() as conn:
            row = conn.execute(
                """
                SELECT
                    COALESCE(SUM(input_tokens), 0)  AS input_tokens,
                    COALESCE(SUM(uncached_input_tokens), 0) AS uncached_input_tokens,
                    COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
                    COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
                    COALESCE(SUM(output_tokens), 0) AS output_tokens,
                    COALESCE(SUM(reasoning_tokens), 0) AS reasoning_tokens,
                    COALESCE(SUM(total_tokens), 0)  AS total_tokens,
                    COALESCE(SUM(model_calls), 0) AS model_calls,
                    COUNT(*)                         AS turns
                FROM usage_log
                WHERE agent_id = ? AND thread_id = ?
                """,
                (agent_id, thread_id),
            ).fetchone()
        return {
            "input_tokens": int(row["input_tokens"]),
            "uncached_input_tokens": int(row["uncached_input_tokens"]),
            "cache_read_tokens": int(row["cache_read_tokens"]),
            "cache_write_tokens": int(row["cache_write_tokens"]),
            "output_tokens": int(row["output_tokens"]),
            "reasoning_tokens": int(row["reasoning_tokens"]),
            "total_tokens": int(row["total_tokens"]),
            "model_calls": int(row["model_calls"]),
            "turns": int(row["turns"]),
        }

    def last_thread_input_tokens(self, *, agent_id: str, thread_id: str) -> int:
        """Most recent turn's prompt tokens for *thread_id* (context-ring fallback)."""
        with self._db.connect() as conn:
            row = conn.execute(
                """
                SELECT input_tokens FROM usage_log
                WHERE agent_id = ? AND thread_id = ?
                AND (turn_id IS NULL OR model_calls > 0)
                ORDER BY ts DESC, id DESC
                LIMIT 1
                """,
                (agent_id, thread_id),
            ).fetchone()
        if row is None:
            return 0
        return int(row["input_tokens"] or 0)

    def total_tokens_for_user(self, user_id: int, since: int | None = None) -> int:
        """Lifetime ``total_tokens`` for one user (all agents and sources).

        When *since* (unix seconds) is given, only rows with ``ts >= since``
        are summed. The ``(user_id, ts)`` index covers that filter.
        """
        params: list[int] = [user_id]
        where = "user_id = ?"
        if since is not None:
            where += " AND ts >= ?"
            params.append(since)
        with self._db.connect() as conn:
            row = conn.execute(
                f"SELECT COALESCE(SUM(total_tokens), 0) AS total FROM usage_log WHERE {where}",
                params,
            ).fetchone()
        return int(row["total"] if row is not None else 0)
