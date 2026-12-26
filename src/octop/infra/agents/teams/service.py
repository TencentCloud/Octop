"""Team roster rules and host-expert helpers."""

from __future__ import annotations

import json
import logging
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from contextvars import copy_context
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from octop.infra.agents.settings.tool_catalog import BUILTIN_TOOL_CATALOG
from octop.infra.agents.teams.jobs import TeamJobTracker
from octop.infra.db.repos.agents import AgentRow
from octop.infra.db.services import RepoBundle
from octop.infra.errors import ErrorCode, OctopError

logger = logging.getLogger(__name__)

TEAM_KIND = "team"
EXPERT_KIND = "expert"
TEAM_TEMPLATE_NAME = "team-host"
TEAM_MIN_MEMBERS = 2
TEAM_AVATAR_URL = "/experts/avatars/team-1.svg"


def _member_runner(member: AgentRow) -> str | None:
    if getattr(member, "kind", None) != "managed":
        return None
    raw = member.config_json
    try:
        cfg = json.loads(raw) if isinstance(raw, str) and raw.strip() else {}
    except json.JSONDecodeError:
        return None
    runner = cfg.get("managed_runner") if isinstance(cfg, dict) else None
    if not isinstance(runner, str):
        return None
    text = runner.strip()
    return text or None


TEMPLATE_DIR = Path(__file__).resolve().parent / "template"
TEAM_MANIFEST_WORKSPACE = ".octop/manifest.json"

# Hosts dispatch, send files that landed in their workspace, and keep light memory/time.
HOST_TOOLS_ALLOWED: frozenset[str] = frozenset(
    {
        "agent_list",
        "ask_agent",
        "memory_search",
        "memory_get",
        "current_time",
        "send_file_to_user",
    }
)

HOST_TOOLS_DISABLED: frozenset[str] = frozenset(
    entry.name for entry in BUILTIN_TOOL_CATALOG if entry.name not in HOST_TOOLS_ALLOWED
)


def host_tools_disabled(extra: frozenset[str] | set[str] | tuple[str, ...] = ()) -> frozenset[str]:
    """Denylist for a team host: catalog minus the dispatch allowlist.

    A stored denylist cannot turn an allowlisted tool back off.
    """
    return (frozenset(extra) - HOST_TOOLS_ALLOWED) | HOST_TOOLS_DISABLED


def agent_kind(row: AgentRow | None) -> str:
    if row is None:
        return EXPERT_KIND
    kind = getattr(row, "kind", None) or EXPERT_KIND
    return TEAM_KIND if kind == TEAM_KIND else EXPERT_KIND


def is_team_agent(row: AgentRow | None) -> bool:
    return agent_kind(row) == TEAM_KIND


_LEGACY_TEAM_AVATARS = frozenset(
    {
        "/experts/avatars/multi-agent-orchestrator.svg",
        "/experts/avatars/team-host.svg",
        "/experts/avatars/team-lead.svg",
        "/experts/avatars/team-standup.svg",
        "/experts/avatars/team-pair.svg",
        "/experts/avatars/team-circle.svg",
        "/experts/avatars/team-brainstorm.svg",
        "/experts/avatars/team-remote.svg",
        "/experts/avatars/team-crew.svg",
    }
)


def team_icon_url(stored: str | None) -> str:
    """Public team portrait; bundled cartoon when none is stored."""
    text = str(stored or "").strip()
    if not text or text in _LEGACY_TEAM_AVATARS:
        return TEAM_AVATAR_URL
    return text


def _user_may_use_member(row: AgentRow, user: Any) -> bool:
    if getattr(user, "is_admin", False):
        return True
    if str(getattr(user, "role", "") or "") == "admin":
        return True
    if row.user_id is not None and row.user_id == getattr(user, "id", None):
        return True
    return int(getattr(row, "is_shared", 0) or 0) == 1


def _normalize_member_ids(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    seen: set[str] = set()
    out: list[str] = []
    for item in raw:
        member_id = str(item or "").strip()
        if not member_id or member_id in seen:
            continue
        seen.add(member_id)
        out.append(member_id)
    return out


def _member_ids_from_manifest(data: dict[str, Any]) -> list[str]:
    return _normalize_member_ids(data.get("members", data.get("member")))


async def _read_workspace_manifest(workspace: Any) -> dict[str, Any]:
    reader = getattr(workspace, "aread_text", None)
    if reader is None:
        return {}
    try:
        text = await reader(TEAM_MANIFEST_WORKSPACE)
    except Exception:
        return {}
    if not text or not str(text).strip():
        return {}
    try:
        data = json.loads(str(text))
    except json.JSONDecodeError:
        return {}
    return data if isinstance(data, dict) else {}


# Never queue work behind the list requests waiting on its result. Keep the
# number of outstanding reads bounded even with thousands of cold teams.
_ROSTER_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="display-roster")
_ROSTER_SLOTS = threading.BoundedSemaphore(64)


@dataclass
class _DisplayRoster:
    version: tuple[int, int, int]
    read: Future[tuple[list[str] | None, float]]

    def expired(self) -> bool:
        return self.read.done() and (
            self.read.exception() is not None or self.read.result()[1] <= time.monotonic()
        )


class TeamService:
    def __init__(
        self,
        repos: RepoBundle,
        jobs: TeamJobTracker | None = None,
        workspace_for: Callable[[str], Any] | None = None,
    ) -> None:
        self._repos = repos
        self.jobs = jobs or TeamJobTracker()
        self._workspace_for = workspace_for
        self._display: OrderedDict[str, _DisplayRoster] = OrderedDict()
        self._display_lock = threading.Lock()

    def clear_display_rosters(self) -> None:
        """Forget snapshots from the previous database after a live restore."""
        with self._display_lock:
            self._display.clear()

    def _read_roster(self, team_id: str) -> list[str] | None:
        try:
            data = self._read_manifest(team_id)
        except Exception:
            # A backend SDK can fail during construction, before read_text.
            # Keep unrelated agents visible and never cache this as an empty team.
            logger.warning("Team roster unavailable for %s", team_id, exc_info=True)
            return None
        if not isinstance(data.get("members", data.get("member")), list):
            return None
        return _member_ids_from_manifest(data)

    def _load_snapshot(self, key: str) -> tuple[list[str] | None, float]:
        ids = self._read_roster(key)
        return ids, time.monotonic() + 15 if ids is not None else 0

    def _display_ids(self, row: AgentRow, deadline: float) -> list[str] | None:
        """Share one read per team across concurrent dashboard lists.

        Cache ordered IDs only. All detail, authorization and mutation paths
        bypass this snapshot. Never hold the map lock across workspace I/O.
        """
        key = row.agent_id
        version = (row.id, row.updated_at, hash(row.config_json))
        with self._display_lock:
            entry = self._display.get(key)
            if entry is None or entry.version != version or entry.expired():
                slots = _ROSTER_SLOTS
                if not slots.acquire(blocking=False):
                    return None
                try:
                    future = _ROSTER_POOL.submit(copy_context().run, self._load_snapshot, key)
                except BaseException:
                    slots.release()
                    raise
                future.add_done_callback(lambda _: slots.release())
                entry = _DisplayRoster(version, future)
                self._display[key] = entry
                if len(self._display) > 1024:
                    self._display.popitem(last=False)
            self._display.move_to_end(key)
        # One deadline per list, independent of the number of teams. A pending
        # read can serve the next poll, unless a write/restore evicted it.
        try:
            return entry.read.result(timeout=max(0.0, deadline - time.monotonic()))[0]
        except TimeoutError:
            return None

    def _workspace(self, team_agent_id: str) -> Any | None:
        if self._workspace_for is None:
            return None
        try:
            return self._workspace_for(team_agent_id)
        except (OSError, TypeError, ValueError):
            return None

    def _read_manifest(self, team_agent_id: str) -> dict[str, Any]:
        workspace = self._workspace(team_agent_id)
        if workspace is None:
            return {}
        reader = getattr(workspace, "read_text", None)
        if reader is None:
            return {}
        try:
            text = reader(TEAM_MANIFEST_WORKSPACE)
        except Exception:
            return {}
        if not text or not str(text).strip():
            return {}
        try:
            data = json.loads(str(text))
        except json.JSONDecodeError:
            return {}
        return data if isinstance(data, dict) else {}

    def _write_manifest(
        self, team_agent_id: str, member_ids: list[str], manifest: dict[str, Any]
    ) -> None:
        workspace = self._workspace(team_agent_id)
        writer = getattr(workspace, "write_text", None) if workspace is not None else None
        if workspace is None or writer is None:
            raise OctopError(
                ErrorCode.AGENT_NOT_FOUND,
                f"workspace missing for team {team_agent_id!r}",
                details={"team_agent_id": team_agent_id},
            )
        data = dict(manifest)
        data["kind"] = TEAM_KIND
        data["members"] = list(member_ids)
        content = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
        try:
            writer(TEAM_MANIFEST_WORKSPACE, content, force=True)
        except TypeError:
            writer(TEAM_MANIFEST_WORKSPACE, content)
        with self._display_lock:
            self._display.pop(team_agent_id, None)

    def member_ids(self, team_agent_id: str) -> list[str]:
        return _member_ids_from_manifest(self._read_manifest(team_agent_id))

    def visible_member_ids(self, team_agent_id: str) -> list[str]:
        """Persisted roster minus deleted / team-host ids. Does not rewrite disk."""
        return [row.agent_id for row in self._visible_members(self.member_ids(team_agent_id))]

    def _visible_members(self, ids: list[str]) -> list[AgentRow]:
        rows = self._repos.agent_repo.get_many(ids)
        return [rows[mid] for mid in ids if mid in rows and not is_team_agent(rows[mid])]

    def validate_member_ids(self, user: Any, member_ids: list[str]) -> list[str]:
        """Treat *member_ids* as the complete next roster, not incremental adds.

        Missing, unusable, or team-host ids raise ``TEAM_MEMBER_INVALID``.
        Fewer than ``TEAM_MIN_MEMBERS`` usable experts is ``TEAM_MEMBERS_TOO_FEW``.
        """
        seen: set[str] = set()
        out: list[str] = []
        invalid: list[str] = []
        for raw in member_ids:
            member_id = str(raw or "").strip()
            if not member_id or member_id in seen:
                continue
            seen.add(member_id)
            row = self._repos.agent_repo.get(member_id)
            if row is None or is_team_agent(row) or not _user_may_use_member(row, user):
                invalid.append(member_id)
                continue
            out.append(member_id)
        if invalid:
            raise OctopError(
                ErrorCode.TEAM_MEMBER_INVALID,
                "one or more team members cannot be used",
                details={"member_agent_ids": invalid},
            )
        if len(out) < TEAM_MIN_MEMBERS:
            raise OctopError(
                ErrorCode.TEAM_MEMBERS_TOO_FEW,
                f"a team needs at least {TEAM_MIN_MEMBERS} members",
                details={"min_members": TEAM_MIN_MEMBERS},
            )
        return out

    def assert_roster_writable(
        self,
        team_agent_id: str,
        next_member_ids: list[str],
    ) -> dict[str, Any]:
        # A failed read must not bypass the busy-member check or overwrite
        # fields in a manifest we could not load. Creation uses seed_team_template.
        manifest = self._read_manifest(team_agent_id)
        if not isinstance(manifest.get("members", manifest.get("member")), list):
            raise OctopError(
                ErrorCode.TEAM_ROSTER_UNAVAILABLE,
                "Cannot read the current team roster.",
            )
        current = set(_member_ids_from_manifest(manifest))
        removed = current - set(next_member_ids)
        busy = self.jobs.busy_member_ids(team_agent_id)
        blocked = sorted(removed & busy)
        if blocked:
            raise OctopError(
                ErrorCode.TEAM_MEMBER_BUSY,
                "cannot remove a member with an in-flight team job",
                details={"member_agent_ids": blocked},
            )
        return manifest

    def assert_can_delete_agent(self, agent_id: str) -> None:
        row = self._repos.agent_repo.get(agent_id)
        if row is None:
            raise OctopError(ErrorCode.AGENT_NOT_FOUND, f"agent {agent_id!r} not found")
        if is_team_agent(row):
            busy = self.jobs.busy_member_ids(agent_id)
            if busy:
                raise OctopError(
                    ErrorCode.TEAM_MEMBER_BUSY,
                    "cannot delete a team while members have in-flight jobs",
                    details={"member_agent_ids": sorted(busy)},
                )
            return
        if self.jobs.is_member_busy(agent_id):
            raise OctopError(
                ErrorCode.TEAM_MEMBER_BUSY,
                "cannot delete an expert with an in-flight team job",
                details={"member_agent_id": agent_id},
            )

    def replace_members(self, team_agent_id: str, member_ids: list[str]) -> None:
        manifest = self.assert_roster_writable(team_agent_id, member_ids)
        self._write_manifest(team_agent_id, member_ids, manifest)

    def drop_member(self, member_id: str) -> list[str]:
        """Remove an expert from every team roster. Returns changed team ids."""
        target = str(member_id or "").strip()
        if not target:
            return []
        changed: list[str] = []
        for row in self._repos.agent_repo.list_all():
            if not is_team_agent(row):
                continue
            current = self.member_ids(row.agent_id)
            if target not in current:
                continue
            self.replace_members(row.agent_id, [item for item in current if item != target])
            changed.append(row.agent_id)
        return changed

    def roster_payload(
        self, row: AgentRow, *, display_deadline: float | None = None
    ) -> dict[str, Any]:
        """Display rows including summaries of experts the viewer cannot open."""
        ids = (
            self._display_ids(row, display_deadline)
            if display_deadline is not None
            else self._read_roster(row.agent_id)
        )
        members = [
            {
                "agent_id": member.agent_id,
                "name": member.name,
                "color": member.color,
                "icon_name": member.icon_name,
                "icon_url": member.icon_url,
                "state": member.last_state or "unknown",
                "is_shared": bool(int(member.is_shared or 0)),
                "user_id": member.user_id,
                "kind": getattr(member, "kind", None) or "expert",
                "managed_runner": _member_runner(member),
            }
            for member in self._visible_members(ids or [])
        ]
        return {
            "roster_state": "unknown" if ids is None else "ready",
            "member_ids": [member["agent_id"] for member in members],
            "members": members,
        }

    def team_payload(self, row: AgentRow, *, viewer_user_id: int | None = None) -> dict[str, Any]:
        from octop.infra.users.groups import RESOURCE_EXPERT, GroupAccess  # noqa: PLC0415

        shared = int(getattr(row, "is_shared", 0) or 0) == 1
        payload: dict[str, Any] = {
            "team_id": row.agent_id,
            "agent_id": row.agent_id,
            "user_id": row.user_id,
            "name": row.name,
            "description": row.description,
            "default_model": row.default_model,
            "color": row.color,
            "icon_name": row.icon_name,
            "icon_url": team_icon_url(row.icon_url),
            "welcome_message": row.welcome_message,
            "state": row.last_state or "unknown",
            "kind": TEAM_KIND,
            "is_shared": shared,
            **self.roster_payload(row),
        }
        if viewer_user_id is not None:
            payload["is_owner"] = row.user_id is not None and int(row.user_id) == int(
                viewer_user_id
            )
        payload.update(
            GroupAccess(self._repos).visibility(
                RESOURCE_EXPERT,
                row.agent_id,
                shared=shared,
            )
        )
        return payload

    def list_for_user(self, user_id: int) -> list[dict[str, Any]]:
        return [
            self.team_payload(row, viewer_user_id=user_id)
            for row in self._repos.agent_repo.list_by_user(user_id)
            if is_team_agent(row)
        ]

    def viewer_may_run_roster_member(
        self,
        viewer: Any,
        member: AgentRow,
        from_agent_id: str,
    ) -> bool:
        """A shared team chat may run roster members that are not themselves shared.

        Adding a member still requires the owner to own that expert or to have
        it shared with them. Chatting with the team is different: the roster
        is the work, including private experts that belong to the team owner.
        """
        target = str(getattr(member, "agent_id", "") or "")
        caller_id = str(from_agent_id or "").strip()
        if not target or is_team_agent(member):
            return False
        user_id = getattr(viewer, "id", None)
        if not isinstance(user_id, int):
            return False
        is_admin = (
            bool(getattr(viewer, "is_admin", False))
            or str(getattr(viewer, "role", "") or "") == "admin"
        )
        caller = self._repos.agent_repo.get(caller_id) if caller_id else None
        teams = [caller] if is_team_agent(caller) else []
        if not teams:
            for row in self._repos.agent_repo.list_all():
                if not is_team_agent(row):
                    continue
                roster = set(self.member_ids(row.agent_id))
                if caller_id in roster and target in roster:
                    teams.append(row)
        from octop.infra.users.groups import expert_visible_to  # noqa: PLC0415

        for team in teams:
            if team is None:
                continue
            roster = set(self.visible_member_ids(team.agent_id))
            if target not in roster:
                continue
            if caller_id and caller_id != team.agent_id and caller_id not in roster:
                continue
            if expert_visible_to(
                self._repos,
                team,
                user_id=user_id,
                is_admin=is_admin,
            ):
                return True
        return False

    def list_visible(self, user: Any) -> list[dict[str, Any]]:
        """Teams this user owns, plus teams other users have shared with them."""
        rows: list[AgentRow] = [
            row for row in self._repos.agent_repo.list_by_user(user.id) if is_team_agent(row)
        ]
        owned = {row.agent_id for row in rows}
        viewer = None if getattr(user, "is_admin", False) else user.id
        for row in self._repos.agent_repo.list_shared(
            exclude_user_id=user.id,
            viewer_user_id=viewer,
        ):
            if is_team_agent(row) and row.agent_id not in owned:
                rows.append(row)
        return [self.team_payload(row, viewer_user_id=user.id) for row in rows]


async def seed_team_template(
    workspace: Any,
    *,
    member_ids: list[str] | None = None,
) -> None:
    pairs: list[tuple[str, bytes]] = []
    if not TEMPLATE_DIR.is_dir():
        return
    roster = _normalize_member_ids(member_ids) if member_ids is not None else None
    if roster is None:
        existing = await _read_workspace_manifest(workspace)
        if existing:
            roster = _member_ids_from_manifest(existing)
    for path in sorted(TEMPLATE_DIR.iterdir()):
        if not path.is_file() or path.name.startswith("."):
            continue
        if path.name == "manifest.json":
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                data = {}
            if not isinstance(data, dict):
                data = {}
            data["kind"] = TEAM_KIND
            if roster is not None:
                data["members"] = roster
            else:
                data.setdefault("members", [])
            pairs.append(
                (
                    TEAM_MANIFEST_WORKSPACE,
                    (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8"),
                )
            )
            continue
        pairs.append((path.name, path.read_bytes()))
    if pairs:
        await workspace.aupload_many(pairs)
