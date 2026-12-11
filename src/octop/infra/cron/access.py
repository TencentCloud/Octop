"""Access rules for personal cron jobs on experts."""

from __future__ import annotations

from typing import TYPE_CHECKING

from octop.infra.errors import ErrorCode, OctopError
from octop.infra.users.groups import expert_visible_to

if TYPE_CHECKING:
    from octop.infra.db.repos.agents import AgentRow
    from octop.infra.db.services import RepoBundle


def can_schedule_expert(repos: RepoBundle, agent: AgentRow, user_id: int) -> bool:
    if agent.user_id == user_id:
        return True
    return agent.kind != "team" and expert_visible_to(repos, agent, user_id=user_id, is_admin=False)


def assert_task_access(
    repos: RepoBundle,
    agent: AgentRow,
    *,
    user_id: int,
    task_type: str,
    allow_all: bool,
) -> None:
    if not can_schedule_expert(repos, agent, user_id):
        raise OctopError(ErrorCode.FORBIDDEN, "expert unavailable to the cron job owner")
    if agent.user_id != user_id and (task_type != "agent" or allow_all):
        raise OctopError(
            ErrorCode.FORBIDDEN, "shared experts only support agent tasks with tool approval"
        )
