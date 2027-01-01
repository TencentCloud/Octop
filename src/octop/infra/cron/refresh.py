"""Owner-authorized data refreshes for saved native views."""

from __future__ import annotations

import asyncio
import json
from typing import TYPE_CHECKING, Any

from octop.infra.cron.session_target import artifact_target
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.process.interactive_answers import ChannelAnswer
from octop.infra.gateway.process.interactive_views import (
    MAX_SOURCE,
    lookup_value,
    read_view,
    update_model,
)
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.utils.locale import DEFAULT_LOCALE

if TYPE_CHECKING:
    from octop.infra.cron.delivery import CronDeliveryCommand
    from octop.infra.db.services import RepoBundle


def refresh_target(repos: RepoBundle, user_id: int, agent_id: str, target: str) -> dict[str, Any]:
    key, thread_id = artifact_target(target)
    item = repos.artifact_repo.get(user_id, key) if repos.artifact_repo else None
    row = repos.thread_repo.get(thread_id)
    if (
        not item
        or item["archived"]
        or item["kind"] != "a2ui"
        or item["agent_id"] != agent_id
        or item["thread_id"] != thread_id
        or not row
        or row.agent_id != agent_id
        or row.user_id != user_id
        or row.contributed
        or row.channel_type != ThreadRegistry.CHANNEL_DASHBOARD
    ):
        raise OctopError(ErrorCode.NOT_FOUND, "Refresh target unavailable")
    return item


def validate_refresh_policy(
    target: str, task_type: str, allow_all: bool, fresh_thread: bool
) -> None:
    if target.startswith("artifact:") and (task_type != "agent" or allow_all or fresh_thread):
        raise OctopError(ErrorCode.CRON_REFRESH_INVALID, "Invalid artifact refresh policy")


async def begin_refresh(repos: RepoBundle, command: CronDeliveryCommand) -> dict[str, Any] | None:
    if not command.session_key.startswith("artifact:"):
        return None
    validate_refresh_policy(
        command.session_key, command.task_type, command.allow_all, command.fresh_thread
    )
    return await asyncio.to_thread(
        refresh_target, repos, command.user_id, command.agent_id, command.session_key
    )


def _row_path(node: dict[str, Any]) -> str | None:
    if node.get("component") not in (
        "Table",
        "Chart",
        "Calendar",
        "Gantt",
        "Kanban",
        "Tree",
        "Graph",
        "Map",
        "Repeater",
    ):
        return None
    rows = node.get("rows")
    if isinstance(rows, dict) and len(rows) == 1:
        path = rows.get("@path", rows.get("path"))
        if isinstance(path, str) and path.startswith("/") and len(path) > 1:
            return path
    return None


def refreshed_source(source: str, outbound: str) -> str:
    """Only replace arrays bound to rows. Never import actions or auto-run HTML."""
    saved: dict[str, dict[str, Any]] = {}
    if not read_view("a2ui", "", source, DEFAULT_LOCALE, surfaces=saved) or len(saved) != 1:
        raise ValueError("Invalid artifact")
    sid, surface = next(iter(saved.items()))
    updated: dict[str, dict[str, Any]] = {}
    answer = ChannelAnswer(DEFAULT_LOCALE, surfaces=updated)
    answer.feed(outbound)
    answer.finish()
    if sid not in updated:
        raise ValueError("No matching refresh returned")
    paths = {p for node in surface["components"] if (p := _row_path(node))}
    if not paths:
        raise ValueError("No refreshable rows")
    changed = False
    for path in paths:
        rows = lookup_value(updated[sid]["dataModel"], {"path": path})
        if (
            not isinstance(rows, list)
            or not rows
            or len(rows) > 500
            or any(
                not isinstance(r, dict)
                or len(r) > 16
                or any(isinstance(v, (dict, list)) for v in r.values())
                for r in rows
            )
        ):
            raise ValueError("Invalid refresh data")
        for component in surface["components"]:
            if _row_path(component) != path:
                continue
            if component["component"] not in ("Table", "Chart"):
                if len(rows) > 100 or not all(
                    r.get("label") or r.get("title") or r.get("id") for r in rows
                ):
                    raise ValueError("Invalid visual rows")
                continue
            keys = (
                [k.get("name") if isinstance(k, dict) else k for k in component["columns"]]
                if component["component"] == "Table"
                else [component["x"], component["y"]]
            )
            if not all(isinstance(k, str) and all(k in r for r in rows) for k in keys):
                raise ValueError("Missing columns")
        if rows != lookup_value(surface["dataModel"], {"path": path}):
            changed = True
            update_model(surface["dataModel"], {"path": path, "value": rows})
    if not changed:
        return source
    result = json.dumps(
        {"version": "1.0", "createSurface": surface}, ensure_ascii=False, separators=(",", ":")
    )
    if len(result) > MAX_SOURCE:
        raise ValueError("Refresh too large")
    return result


def _publish(
    repos: RepoBundle, command: CronDeliveryCommand, before: dict[str, Any], outbound: str
) -> None:
    item = refresh_target(repos, command.user_id, command.agent_id, command.session_key)
    versions = item["versions"]
    if item["revision"] != before["revision"] or not repos.artifact_repo:
        raise OctopError(ErrorCode.ARTIFACT_CONFLICT, "Stale revision")
    result = refreshed_source(versions[-1], outbound)
    if result != versions[-1] and not repos.artifact_repo.replace(
        command.user_id,
        item["artifact_id"],
        item["revision"],
        item["title"],
        item["favorite"],
        False,
        [versions[0], *versions[1:][-9:], result],
    ):
        raise OctopError(ErrorCode.ARTIFACT_CONFLICT, "Stale revision")


async def finish_refresh(
    repos: RepoBundle, command: CronDeliveryCommand, before: dict[str, Any] | None, outbound: str
) -> None:
    if before:
        await asyncio.to_thread(_publish, repos, command, before, outbound)
