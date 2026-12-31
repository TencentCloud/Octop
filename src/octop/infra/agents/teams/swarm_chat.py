"""Publish a private team run to its originating dashboard thread."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

from langchain_core.messages import AIMessage, HumanMessage

from octop.i18n import tr
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.gateway.process.message_keys import AUTHOR_USER_ID_KEY
from octop.infra.gateway.threads import ThreadRegistry
from octop.infra.history.projection import message_inputs
from octop.infra.utils.locale import resolve_user_locale

if TYPE_CHECKING:
    from octop.infra.agents.teams.swarm import Board


class SwarmChat:
    def __init__(self, manager: Any, gateway: Any, team_id: str, user_id: int, thread_id: str):
        self.manager = manager
        self.gateway = gateway
        self.team_id = team_id
        self.user_id = user_id
        self.thread_id = thread_id
        self.key = ThreadRegistry.dashboard_key(agent_id=team_id, user_id=user_id)
        self.repos = manager._repos

    def require_thread(self, *, write: bool = False) -> None:
        row = self.repos.thread_repo.get(self.thread_id)
        if (
            not row
            or row.agent_id != self.team_id
            or row.user_id != self.user_id
            or row.channel_type != ThreadRegistry.CHANNEL_DASHBOARD
            or row.session_key != self.key
        ):
            raise OctopError(ErrorCode.NOT_FOUND, "No such team conversation")
        if write:
            if row.contributed or row.archived:
                raise OctopError(ErrorCode.FORBIDDEN, "A private active conversation is required")
            if self.gateway.processor.hitl_coordinator.store.resolve_pending_for_thread(
                self.thread_id, agent_id=self.team_id
            ):
                raise OctopError(ErrorCode.AGENT_BUSY, "Finish the pending approval first")

    async def save(self, board: Board) -> None:
        # Serialize before leaving the event loop. Workers can mutate the board concurrently.
        write = asyncio.create_task(
            asyncio.to_thread(
                self.repos.thread_repo.save_swarm,
                self.thread_id,
                board.run_id,
                board.model_dump_json(),
            )
        )
        try:
            await asyncio.shield(write)
        except asyncio.CancelledError:
            # Drain the in-flight write before saving the terminal cancellation.
            await write
            raise

    async def publish(self, board: Board, *, goal: bool) -> None:
        """Use the host checkpoint for follow-ups and the same projection as normal chat."""
        await asyncio.to_thread(self.require_thread, write=True)
        await self.manager.ensure_expert_runtime(self.team_id)
        prefix = f"swarm:{board.run_id}"
        if goal:
            message: HumanMessage | AIMessage = HumanMessage(
                id=f"{prefix}:human",
                content=board.request.goal,
                additional_kwargs={AUTHOR_USER_ID_KEY: self.user_id},
            )
        else:
            text = board.result
            if board.phase != "completed":
                locale = await asyncio.to_thread(
                    resolve_user_locale,
                    user_repo=self.repos.user_repo,
                    user_id=self.user_id,
                    channel_type="dashboard",
                )
                text = tr(f"swarm.{board.phase}", locale)
            message = AIMessage(
                id=f"{prefix}:assistant",
                content=text,
                additional_kwargs={
                    "octop_swarm": {
                        "phase": board.phase,
                        "done": sum(task.state == "done" for task in board.tasks),
                        "total": len(board.tasks),
                    }
                },
            )

        async def append() -> None:
            # The session may have moved to another conversation while members worked.
            await asyncio.to_thread(self.require_thread, write=True)
            host = self.manager.get_agent(self.team_id)
            stored = await host.aappend_messages(self.thread_id, [message])
            await asyncio.to_thread(
                self.repos.thread_message_repo.append_if_ready,
                self.thread_id,
                message_inputs(stored),
            )
            await asyncio.to_thread(self.repos.thread_repo.touch_last_active, self.thread_id)
            if goal:
                self.gateway.processor._schedule_auto_thread_title(
                    self.thread_id, board.request.goal, user_id=self.user_id
                )

        await self.gateway.run_in_session(self.team_id, self.key, append)
