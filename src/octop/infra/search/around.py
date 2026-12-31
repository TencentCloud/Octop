"""Bidirectional history window around a stable message anchor."""

from __future__ import annotations

from typing import Any

from octop.infra.errors import ErrorCode, OctopError
from octop.infra.search.contracts import (
    AroundDirection,
    AroundMessageItem,
    HistoryAroundResponse,
    SearchScopeFilter,
)
from octop.infra.search.cursors import cursor_matches, decode_cursor, encode_cursor
from octop.infra.search.scope import thread_in_scope
from octop.infra.search.snapshot import (
    decode_message_json,
    projection_from_snapshot,
    read_snapshot,
    thread_from_snapshot,
)


def message_anchor_key(*, message_id: str | None, generation: int, seq: int) -> str:
    if message_id:
        return f"msg:{message_id}"
    return f"seq:{generation}:{seq}"


_INT64_MIN = -(2**63)
_INT64_MAX = 2**63 - 1


def _in_int64(value: int) -> bool:
    return _INT64_MIN <= value <= _INT64_MAX


def _parse_anchor(anchor: str) -> tuple[str, str | int, int | None]:
    text = (anchor or "").strip()
    if "\x00" in text:
        raise OctopError(ErrorCode.NOT_FOUND, "invalid history anchor", status=400)
    if text.startswith("msg:") and len(text) > 4:
        return ("msg", text[4:], None)
    if text.startswith("seq:"):
        parts = text.split(":")
        if len(parts) == 3:
            try:
                seq = int(parts[2])
                gen = int(parts[1])
                if _in_int64(seq) and _in_int64(gen):
                    return ("seq", seq, gen)
            except ValueError:
                pass
    raise OctopError(ErrorCode.NOT_FOUND, "invalid history anchor", status=400)


def _bind_payload(scope: SearchScopeFilter, *, agent_id: str, thread_id: str) -> dict[str, Any]:
    return {
        "k": "around",
        "actor": scope.actor_user_id,
        "as_user": scope.as_user,
        "effective": scope.effective_user_id,
        "agent_id": agent_id,
        "thread_id": thread_id,
    }


def history_around(
    services: Any,
    *,
    scope: SearchScopeFilter,
    agent_id: str,
    thread_id: str,
    anchor: str | None,
    direction: AroundDirection,
    cursor: str | None,
    before: int,
    after: int,
) -> HistoryAroundResponse:
    before_n = max(0, min(int(before), 100))
    after_n = max(0, min(int(after), 100))
    db = services.repos.db
    with read_snapshot(db) as conn:
        thread = thread_from_snapshot(conn, thread_id)
        if thread is None or thread.agent_id != agent_id or not thread_in_scope(thread, scope):
            raise OctopError(ErrorCode.FORBIDDEN, "thread not visible to user")
        status, generation = projection_from_snapshot(conn, thread_id)
        if status != "ready":
            return HistoryAroundResponse(
                messages=(),
                target_anchor_key=None,
                anchor_stale=True,
                has_older=False,
                has_newer=False,
                older_cursor=None,
                newer_cursor=None,
                generation=generation,
            )

        target_seq: int | None = None
        stale = False
        if direction == "around":
            if not anchor:
                raise OctopError(ErrorCode.NOT_FOUND, "anchor is required", status=400)
            kind, value, gen = _parse_anchor(anchor)
            if kind == "seq":
                if gen != generation:
                    stale = True
                else:
                    target_seq = int(value)
            else:
                row = conn.execute(
                    "SELECT seq FROM thread_messages WHERE thread_id = ? AND message_id = ?",
                    (thread_id, str(value)),
                ).fetchone()
                if row is None:
                    stale = True
                else:
                    target_seq = int(row["seq"])
        else:
            payload = decode_cursor(cursor or "")
            expected = _bind_payload(scope, agent_id=agent_id, thread_id=thread_id)
            if payload is None:
                raise OctopError(ErrorCode.NOT_FOUND, "invalid history cursor", status=400)
            if payload.get("dir") != direction:
                raise OctopError(
                    ErrorCode.NOT_FOUND, "history cursor direction mismatch", status=400
                )
            try:
                cursor_seq = int(payload["seq"])
                cursor_generation = int(payload["generation"])
            except (KeyError, TypeError, ValueError):
                raise OctopError(
                    ErrorCode.NOT_FOUND, "invalid history cursor", status=400
                ) from None
            if not _in_int64(cursor_seq) or not _in_int64(cursor_generation):
                raise OctopError(ErrorCode.NOT_FOUND, "invalid history cursor", status=400)
            if not cursor_matches(payload, expected):
                raise OctopError(ErrorCode.FORBIDDEN, "history cursor is stale", status=409)
            if cursor_generation != generation:
                stale = True
            else:
                target_seq = cursor_seq

        if stale or target_seq is None:
            return HistoryAroundResponse(
                messages=(),
                target_anchor_key=None,
                anchor_stale=True,
                has_older=False,
                has_newer=False,
                older_cursor=None,
                newer_cursor=None,
                generation=generation,
            )

        exists = conn.execute(
            "SELECT seq FROM thread_messages WHERE thread_id = ? AND seq = ?",
            (thread_id, target_seq),
        ).fetchone()
        if exists is None:
            return HistoryAroundResponse(
                messages=(),
                target_anchor_key=None,
                anchor_stale=True,
                has_older=False,
                has_newer=False,
                older_cursor=None,
                newer_cursor=None,
                generation=generation,
            )

        if direction == "older":
            rows = conn.execute(
                "SELECT seq, message_id, role, message_json, created_at FROM thread_messages "
                "WHERE thread_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?",
                (thread_id, target_seq, before_n + 1),
            ).fetchall()
            has_older = len(rows) > before_n
            window = list(reversed(rows[:before_n]))
            has_newer = True
        elif direction == "newer":
            rows = conn.execute(
                "SELECT seq, message_id, role, message_json, created_at FROM thread_messages "
                "WHERE thread_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?",
                (thread_id, target_seq, after_n + 1),
            ).fetchall()
            has_newer = len(rows) > after_n
            window = list(rows[:after_n])
            has_older = True
        else:
            older_rows = conn.execute(
                "SELECT seq, message_id, role, message_json, created_at FROM thread_messages "
                "WHERE thread_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?",
                (thread_id, target_seq, before_n + 1),
            ).fetchall()
            newer_rows = conn.execute(
                "SELECT seq, message_id, role, message_json, created_at FROM thread_messages "
                "WHERE thread_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?",
                (thread_id, target_seq, after_n + 1),
            ).fetchall()
            target_row = conn.execute(
                "SELECT seq, message_id, role, message_json, created_at FROM thread_messages "
                "WHERE thread_id = ? AND seq = ?",
                (thread_id, target_seq),
            ).fetchone()
            has_older = len(older_rows) > before_n
            has_newer = len(newer_rows) > after_n
            window = list(reversed(older_rows[:before_n]))
            if target_row is not None:
                window.append(target_row)
            window.extend(newer_rows[:after_n])

        items: list[AroundMessageItem] = []
        target_key: str | None = None
        for row in window:
            message_id = str(row["message_id"]) if row["message_id"] else None
            seq = int(row["seq"])
            key = message_anchor_key(message_id=message_id, generation=generation, seq=seq)
            decoded = decode_message_json(str(row["message_json"])) or {}
            items.append(
                AroundMessageItem(
                    anchor_key=key,
                    seq=seq,
                    message_id=message_id,
                    role=str(row["role"]),
                    message=decoded,
                    created_at=int(row["created_at"]),
                )
            )
            if seq == target_seq:
                target_key = key

        bind = _bind_payload(scope, agent_id=agent_id, thread_id=thread_id)
        older_cursor = None
        newer_cursor = None
        if items:
            if has_older:
                older_cursor = encode_cursor(
                    {**bind, "generation": generation, "seq": items[0].seq, "dir": "older"}
                )
            if has_newer:
                newer_cursor = encode_cursor(
                    {**bind, "generation": generation, "seq": items[-1].seq, "dir": "newer"}
                )
        return HistoryAroundResponse(
            messages=tuple(items),
            target_anchor_key=target_key if direction == "around" else None,
            anchor_stale=False,
            has_older=has_older if items else False,
            has_newer=has_newer if items else False,
            older_cursor=older_cursor,
            newer_cursor=newer_cursor,
            generation=generation,
        )
