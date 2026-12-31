"""Token usage router — query the usage_log ledger.

  GET /api/usage/summary             → caller's own roll-up
  GET /api/usage/summary?as_user=N   → admin scope; another user's roll-up
  GET /api/usage/summary?agent_id=X  → scope to one agent (must be visible)
  GET /api/usage/export.xlsx         → Excel detail for the same scope
  GET /api/admin/usage/summary       → global roll-up (admin only)
  GET /api/admin/usage/export.xlsx   → Excel detail (admin only)

Query params:
  window      = today | yesterday | last_7d | last_30d | all
                | day:YYYY-MM-DD | month:YYYY-MM
                | range:YYYY-MM-DD:YYYY-MM-DD   (default last_30d)
  granularity = total | by_day | by_agent | by_model | by_user  (default by_day)
"""

from __future__ import annotations

import re
from io import BytesIO
from typing import Any, cast

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse

from octop.api.common.content_disposition import content_disposition
from octop.api.common.usage_xlsx import build_usage_xlsx
from octop.api.deps import current_user, get_server
from octop.i18n import tr
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.usage.analytics import (
    build_usage_context,
    build_usage_ledger,
    build_usage_overview,
    build_usage_sessions,
)
from octop.infra.users.groups import expert_visible_to
from octop.infra.utils.locale import normalize_locale, resolve_request_locale

router = APIRouter()

_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_XLSX_MEDIA = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
_DAY_WINDOW_RE = re.compile(r"^day:(\d{4}-\d{2}-\d{2})$")
_MONTH_WINDOW_RE = re.compile(r"^month:(\d{4}-\d{2})$")
_RANGE_WINDOW_RE = re.compile(r"^range:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$")


def _resolve_user_scope(
    *,
    user: Any,
    as_user: int | None,
    server: Any,
) -> int:
    """Mirror of the agents router's ``?as_user=`` semantics: an admin
    may query another user's bucket; non-admins are pinned to their own
    id."""
    if as_user is None or as_user == user.id:
        return int(user.id)
    if not user.is_admin:
        raise OctopError(ErrorCode.FORBIDDEN, "as_user requires admin")
    target = server.user_manager.get_by_id(as_user)
    if target is None:
        raise OctopError(ErrorCode.NOT_FOUND, "user not found")
    return int(target.id)


def _server_timezone(server: Any) -> str:
    config = getattr(server, "config", None)
    tz = getattr(config, "default_timezone", None) if config is not None else None
    return str(tz or "UTC")


def _summary_or_raise(
    *,
    server: Any,
    user_id: int | None,
    agent_id: str | None,
    window: str,
    granularity: str,
    source: str | None = None,
    model: str | None = None,
    max_buckets: int | None = None,
) -> dict[str, Any]:
    try:
        return cast(
            "dict[str, Any]",
            server.services.usage_repo.summary(
                user_id=user_id,
                agent_id=agent_id,
                window=window,
                granularity=granularity,
                timezone=_server_timezone(server),
                source=source,
                model=model,
                max_buckets=max_buckets,
            ),
        )
    except ValueError as exc:
        raise OctopError(ErrorCode.INTERNAL_ERROR, str(exc), status=400) from exc


def _assert_agent_exists(server: Any, agent_id: str | None, *, user_id: int) -> None:
    if agent_id is None:
        return
    assert server.app_runtime is not None
    row = server.app_runtime.agent_registry.get_row(agent_id)
    if row is not None and (
        row.user_id == user_id
        or (
            row.enabled
            and expert_visible_to(server.services.repos, row, user_id=user_id, is_admin=False)
        )
    ):
        return
    # Retained usage is scoped to the effective account, including admin as_user.
    # Test existence independently of the selected date, source and model.
    if not server.services.usage_repo.has_agent_usage(user_id=user_id, agent_id=agent_id):
        raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")


def _agent_name_map(server: Any) -> dict[str, str]:
    rows = server.services.agent_repo.list_all(include_disabled=True)
    return {str(row.agent_id): str(row.name or row.agent_id) for row in rows}


def _label_agent_buckets(server: Any, payload: dict[str, Any]) -> dict[str, Any]:
    """Replace ``by_agent`` bucket labels with expert names.

    The ledger groups by ``agent_id``. The signed-in user's agent list cannot
    name experts owned by other accounts, so the admin table would show ids.
    """
    if str(payload.get("granularity") or "") != "by_agent":
        return payload
    names = _agent_name_map(server)
    labeled: list[Any] = []
    for bucket in payload.get("buckets") or []:
        if not isinstance(bucket, dict):
            labeled.append(bucket)
            continue
        name = names.get(str(bucket.get("key") or ""), "").strip()
        if name:
            bucket = {**bucket, "label": name}
        labeled.append(bucket)
    return {**payload, "buckets": labeled}


def _user_chart_labels(server: Any) -> dict[int, str]:
    """Display name for ``by_user`` slices; disambiguate shared display names."""
    rows: list[tuple[int, str, str]] = []
    for user in server.user_manager.list_all(include_disabled=True):
        uid = getattr(user, "id", None)
        if uid is None:
            continue
        username = str(getattr(user, "username", None) or uid).strip() or str(uid)
        display = getattr(user, "display_name", None)
        preferred = display.strip() if isinstance(display, str) and display.strip() else username
        rows.append((int(uid), preferred, username))
    counts: dict[str, int] = {}
    for _uid, preferred, _username in rows:
        counts[preferred] = counts.get(preferred, 0) + 1
    labels: dict[int, str] = {}
    for uid, preferred, username in rows:
        if counts[preferred] > 1 and preferred != username:
            labels[uid] = f"{preferred} ({username})"
        else:
            labels[uid] = preferred
    return labels


def _label_user_buckets(server: Any, payload: dict[str, Any]) -> dict[str, Any]:
    """Replace ``by_user`` bucket labels with display names."""
    if str(payload.get("granularity") or "") != "by_user":
        return payload
    names = _user_chart_labels(server)
    labeled: list[Any] = []
    for bucket in payload.get("buckets") or []:
        if not isinstance(bucket, dict):
            labeled.append(bucket)
            continue
        raw_key = bucket.get("key")
        if isinstance(raw_key, bool) or not isinstance(raw_key, (int, str)):
            labeled.append(bucket)
            continue
        try:
            uid = int(raw_key)
        except ValueError:
            labeled.append(bucket)
            continue
        name = names.get(uid, "").strip()
        if name:
            bucket = {**bucket, "label": name}
        labeled.append(bucket)
    return {**payload, "buckets": labeled}


def _present_summary(server: Any, payload: dict[str, Any]) -> dict[str, Any]:
    return _label_user_buckets(server, _label_agent_buckets(server, payload))


def _username_map(server: Any) -> dict[int, str]:
    out: dict[int, str] = {}
    users = server.user_manager.list_all(include_disabled=True)
    for user in users:
        uid = getattr(user, "id", None)
        if uid is None:
            continue
        name = getattr(user, "username", None) or getattr(user, "display_name", None) or ""
        out[int(uid)] = str(name)
    return out


def _export_filename(window: str, *, locale: str) -> str:
    """``{title}_{YYYY-MM-DD-YYYY-MM-DD}.xlsx`` (no ``range`` / preset labels)."""
    prefix = tr("usage_export.filename_prefix", normalize_locale(locale))
    range_match = _RANGE_WINDOW_RE.fullmatch(window)
    if range_match is not None:
        period = f"{range_match.group(1)}-{range_match.group(2)}"
    else:
        day_match = _DAY_WINDOW_RE.fullmatch(window)
        if day_match is not None:
            period = day_match.group(1)
        else:
            month_match = _MONTH_WINDOW_RE.fullmatch(window)
            if month_match is not None:
                period = month_match.group(1)
            else:
                period = _SAFE_FILENAME_RE.sub("_", window).strip("._") or "usage"
    return f"{prefix}_{period}.xlsx"


def _export_response(
    *,
    request: Request,
    server: Any,
    user_id: int | None,
    agent_id: str | None,
    window: str,
    source: str | None = None,
    model: str | None = None,
) -> StreamingResponse:
    timezone = _server_timezone(server)
    locale = resolve_request_locale(request)
    try:
        total_rows = server.services.usage_repo.count_detail(
            user_id=user_id,
            agent_id=agent_id,
            window=window,
            timezone=timezone,
            source=source,
            model=model,
        )
        rows = server.services.usage_repo.list_detail(
            user_id=user_id,
            agent_id=agent_id,
            window=window,
            timezone=timezone,
            source=source,
            model=model,
        )
    except ValueError as exc:
        raise OctopError(ErrorCode.INTERNAL_ERROR, str(exc), status=400) from exc

    by_day = _summary_or_raise(
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        window=window,
        granularity="by_day",
        source=source,
        model=model,
    )["buckets"]
    by_agent = _summary_or_raise(
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        window=window,
        granularity="by_agent",
        source=source,
        model=model,
    )["buckets"]
    by_model = _summary_or_raise(
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        window=window,
        granularity="by_model",
        source=source,
        model=model,
    )["buckets"]

    payload = build_usage_xlsx(
        rows=rows,
        by_day=by_day,
        by_agent=by_agent,
        by_model=by_model,
        agent_names=_agent_name_map(server),
        usernames=_username_map(server),
        timezone=timezone,
        locale=locale,
        total_detail_rows=total_rows,
    )
    filename = _export_filename(window, locale=locale)
    headers = {
        "Content-Disposition": content_disposition(filename),
        "X-Octop-Export-Truncated": "true" if total_rows > len(rows) else "false",
        "X-Octop-Export-Total-Rows": str(total_rows),
        "X-Octop-Export-Rows": str(len(rows)),
    }
    return StreamingResponse(
        BytesIO(payload),
        media_type=_XLSX_MEDIA,
        headers=headers,
    )


def _call_analytics(fn: Any, **kwargs: Any) -> dict[str, Any]:
    try:
        return cast("dict[str, Any]", fn(**kwargs))
    except ValueError as exc:
        raise OctopError(ErrorCode.INTERNAL_ERROR, str(exc), status=400) from exc


@router.get("/usage/summary")
async def user_summary(
    window: str = "last_30d",
    granularity: str = "by_day",
    agent_id: str | None = None,
    as_user: int | None = None,
    source: str | None = None,
    model: str | None = None,
    max_buckets: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    user_id = _resolve_user_scope(user=user, as_user=as_user, server=server)
    _assert_agent_exists(server, agent_id, user_id=user_id)
    return _present_summary(
        server,
        _summary_or_raise(
            server=server,
            user_id=user_id,
            agent_id=agent_id,
            window=window,
            granularity=granularity,
            source=source,
            model=model,
            max_buckets=max_buckets,
        ),
    )


@router.get("/usage/overview", summary="Token usage overview, split trend, and 52-week calendar")
async def user_overview(
    window: str = "last_30d",
    split_by: str = "model",
    agent_id: str | None = None,
    as_user: int | None = None,
    source: str | None = None,
    model: str | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    user_id = _resolve_user_scope(user=user, as_user=as_user, server=server)
    _assert_agent_exists(server, agent_id, user_id=user_id)
    return _call_analytics(
        build_usage_overview,
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        source=source,
        model=model,
        window=window,
        split_by=split_by,
        timezone=_server_timezone(server),
    )


@router.get("/usage/ledger", summary="Paginated token usage request ledger")
async def user_ledger(
    window: str = "last_30d",
    agent_id: str | None = None,
    as_user: int | None = None,
    source: str | None = None,
    model: str | None = None,
    q: str | None = None,
    limit: int = 30,
    offset: int = 0,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    user_id = _resolve_user_scope(user=user, as_user=as_user, server=server)
    _assert_agent_exists(server, agent_id, user_id=user_id)
    return _call_analytics(
        build_usage_ledger,
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        source=source,
        model=model,
        window=window,
        query=q,
        limit=limit,
        offset=offset,
        timezone=_server_timezone(server),
    )


@router.get("/usage/sessions", summary="Session-level token usage and tool latency")
async def user_sessions(
    window: str = "last_30d",
    agent_id: str | None = None,
    as_user: int | None = None,
    source: str | None = None,
    model: str | None = None,
    sort_by: str = "tokens",
    q: str | None = None,
    limit: int = 30,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    user_id = _resolve_user_scope(user=user, as_user=as_user, server=server)
    _assert_agent_exists(server, agent_id, user_id=user_id)
    return _call_analytics(
        build_usage_sessions,
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        source=source,
        model=model,
        window=window,
        sort_by=sort_by,
        query=q,
        limit=limit,
        timezone=_server_timezone(server),
    )


@router.get("/usage/context", summary="Expert context health scores and session watermarks")
async def user_context(
    window: str = "last_30d",
    agent_id: str | None = None,
    as_user: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    user_id = _resolve_user_scope(user=user, as_user=as_user, server=server)
    _assert_agent_exists(server, agent_id, user_id=user_id)
    return _call_analytics(
        build_usage_context,
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        window=window,
        timezone=_server_timezone(server),
    )


@router.get(
    "/usage/export.xlsx",
    summary="Export usage_log detail as Excel",
    response_class=StreamingResponse,
)
async def user_export(
    request: Request,
    window: str = "last_30d",
    agent_id: str | None = None,
    as_user: int | None = None,
    source: str | None = None,
    model: str | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> StreamingResponse:
    user_id = _resolve_user_scope(user=user, as_user=as_user, server=server)
    _assert_agent_exists(server, agent_id, user_id=user_id)
    return _export_response(
        request=request,
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        window=window,
        source=source,
        model=model,
    )


# --- admin --------------------------------------------------------------

admin_router = APIRouter()


@admin_router.get("/usage/summary")
async def admin_summary(
    window: str = "last_30d",
    granularity: str = "by_day",
    user_id: int | None = None,
    agent_id: str | None = None,
    source: str | None = None,
    model: str | None = None,
    max_buckets: int | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    """Global usage roll-up. Optional ``user_id`` / ``agent_id`` / ``source`` / ``model`` narrow
    the scope; absent filters mean *all rows*. Admin only."""
    if not user.is_admin:
        raise OctopError(ErrorCode.FORBIDDEN, "admin required")
    return _present_summary(
        server,
        _summary_or_raise(
            server=server,
            user_id=user_id,
            agent_id=agent_id,
            window=window,
            granularity=granularity,
            source=source,
            model=model,
            max_buckets=max_buckets,
        ),
    )


@admin_router.get("/usage/overview", summary="Global token usage overview and trend (admin)")
async def admin_overview(
    window: str = "last_30d",
    split_by: str = "model",
    user_id: int | None = None,
    agent_id: str | None = None,
    source: str | None = None,
    model: str | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    if not user.is_admin:
        raise OctopError(ErrorCode.FORBIDDEN, "admin required")
    return _call_analytics(
        build_usage_overview,
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        source=source,
        model=model,
        window=window,
        split_by=split_by,
        timezone=_server_timezone(server),
    )


@admin_router.get("/usage/ledger", summary="Global paginated usage ledger (admin)")
async def admin_ledger(
    window: str = "last_30d",
    user_id: int | None = None,
    agent_id: str | None = None,
    source: str | None = None,
    model: str | None = None,
    q: str | None = None,
    limit: int = 30,
    offset: int = 0,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    if not user.is_admin:
        raise OctopError(ErrorCode.FORBIDDEN, "admin required")
    return _call_analytics(
        build_usage_ledger,
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        source=source,
        model=model,
        window=window,
        query=q,
        limit=limit,
        offset=offset,
        timezone=_server_timezone(server),
    )


@admin_router.get("/usage/sessions", summary="Global session usage and tool latency (admin)")
async def admin_sessions(
    window: str = "last_30d",
    user_id: int | None = None,
    agent_id: str | None = None,
    source: str | None = None,
    model: str | None = None,
    sort_by: str = "tokens",
    q: str | None = None,
    limit: int = 30,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    if not user.is_admin:
        raise OctopError(ErrorCode.FORBIDDEN, "admin required")
    return _call_analytics(
        build_usage_sessions,
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        source=source,
        model=model,
        window=window,
        sort_by=sort_by,
        query=q,
        limit=limit,
        timezone=_server_timezone(server),
    )


@admin_router.get("/usage/context", summary="Global expert context health and watermarks (admin)")
async def admin_context(
    window: str = "last_30d",
    user_id: int | None = None,
    agent_id: str | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> dict[str, Any]:
    if not user.is_admin:
        raise OctopError(ErrorCode.FORBIDDEN, "admin required")
    return _call_analytics(
        build_usage_context,
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        window=window,
        timezone=_server_timezone(server),
    )


@admin_router.get(
    "/usage/export.xlsx",
    summary="Export global usage_log detail as Excel",
    response_class=StreamingResponse,
)
async def admin_export(
    request: Request,
    window: str = "last_30d",
    user_id: int | None = None,
    agent_id: str | None = None,
    source: str | None = None,
    model: str | None = None,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> StreamingResponse:
    if not user.is_admin:
        raise OctopError(ErrorCode.FORBIDDEN, "admin required")
    return _export_response(
        request=request,
        server=server,
        user_id=user_id,
        agent_id=agent_id,
        window=window,
        source=source,
        model=model,
    )
