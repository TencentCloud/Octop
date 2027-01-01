"""Persist the A2A SDK's task representation for an invitation revision."""

from __future__ import annotations

import asyncio
from typing import Any

from a2a.server.context import ServerCallContext
from a2a.server.tasks import InMemoryTaskStore
from a2a.types import Task, TaskState
from google.protobuf.json_format import MessageToDict, ParseDict

from octop.infra.a2a import history
from octop.infra.a2a.executor import ExpertExecutor


class DashboardStore(InMemoryTaskStore):
    def __init__(self, repos: Any, row: Any, key: str, revision: str, executor: ExpertExecutor):
        super().__init__()
        self.args = (repos, row, key, revision)
        self.executor = executor
        self.saved: dict[str, Any] = {}
        self.lock = asyncio.Lock()

    async def restore(self) -> None:
        self.saved = await asyncio.to_thread(history.snapshot, *self.args)
        for item in self.saved.values():
            task = ParseDict(item["task"], Task())
            if task.status.state in {TaskState.TASK_STATE_SUBMITTED, TaskState.TASK_STATE_WORKING}:
                # The local worker no longer exists. Do not repeat external side effects.
                task.status.state = TaskState.TASK_STATE_FAILED
                task.status.ClearField("message")
                item["interrupted"] = True
                item["task"] = MessageToDict(task)
            elif item.get("session"):
                self.executor.restore_context(
                    task.context_id, item["session"], task.id, item.get("thread")
                )
            await super().save(task, ServerCallContext())

    def steps(self, tid: str) -> list[dict[str, Any]]:
        return self.executor.progress(tid) or self.saved.get(tid, {}).get("steps", [])

    async def save(self, task: Task, context: ServerCallContext) -> None:
        async with self.lock:
            await super().save(task, context)
            if task.id in self.saved and task.status.state == TaskState.TASK_STATE_WORKING:
                return
            self.saved[task.id] = {
                "task": MessageToDict(task),
                "steps": self.steps(task.id),
                "thread": self.executor.approval_thread(task.id),
                "session": self.executor.session(task.context_id),
            }
            if len(self.saved) > 100:
                for tid, item in list(self.saved.items()):
                    if item["task"]["status"]["state"] in {
                        "TASK_STATE_COMPLETED",
                        "TASK_STATE_CANCELED",
                        "TASK_STATE_REJECTED",
                        "TASK_STATE_FAILED",
                    }:
                        del self.saved[tid]
                        break
            await asyncio.to_thread(history.store, *self.args, self.saved)

    async def get(self, task_id: str, context: ServerCallContext) -> Task | None:
        task = await super().get(task_id, context)
        if task:
            task.metadata.update(
                {
                    "octop.interrupted": self.saved.get(task_id, {}).get("interrupted", False),
                    "octop.paused": self.executor.is_paused(task_id),
                    "octop.steps": self.steps(task_id),
                }
            )
        return task

    async def delete(self, task_id: str, context: ServerCallContext) -> None:
        async with self.lock:
            await super().delete(task_id, context)
            self.saved.pop(task_id, None)
            await asyncio.to_thread(history.store, *self.args, self.saved)
