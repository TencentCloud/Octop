"""Translate gateway deltas into A2A messages or task updates."""

from __future__ import annotations

import json
import uuid

from a2a.helpers.proto_helpers import new_data_part, new_message, new_task
from a2a.server.agent_execution import RequestContext
from a2a.server.events import EventQueue
from a2a.server.tasks import TaskUpdater
from a2a.types import Part, TaskState

from octop.infra.a2a.parts import output_modes


class Reply:
    def __init__(self, context: RequestContext, queue: EventQueue) -> None:
        assert context.task_id and context.context_id
        self.context = context
        self.queue = queue
        self.updater = TaskUpdater(queue, context.task_id, context.context_id)
        self.started = False
        config = context.configuration
        self.direct = (
            context.metadata.get("octop.responseMode") == "message"
            and not context.current_task
            and not (
                config
                and (config.return_immediately or config.HasField("task_push_notification_config"))
            )
        )
        self.modes = output_modes(config)
        self.structured = "application/json" in self.modes and "text/plain" not in self.modes
        self.artifact_id = str(uuid.uuid4())
        self.fragments: list[str] = []
        self.files: list[Part] = []
        self.append = False

    async def start(self) -> None:
        if self.started:
            return
        self.started = True
        if not self.context.current_task:
            assert self.context.message
            task = new_task(
                self.updater.task_id,
                self.updater.context_id,
                TaskState.TASK_STATE_SUBMITTED,
                history=[self.context.message],
            )
            task.status.timestamp.GetCurrentTime()
            await self.queue.enqueue_event(task)

    async def delta(self, text: str) -> None:
        if self.modes and not self.structured and "text/plain" not in self.modes:
            return
        # Hold back one chunk so only the last artifact update sets lastChunk.
        if self.fragments and not (self.direct or self.structured):
            await self.updater.add_artifact(
                [Part(text=self.fragments.pop())],
                self.artifact_id,
                append=self.append,
                last_chunk=False,
            )
            self.append = True
        self.fragments.append(text)

    async def finish(self, question: str) -> None:
        parts = []
        if self.fragments:
            text = "".join(self.fragments)
            if self.structured and not question:
                parts.append(new_data_part(json.loads(text), media_type="application/json"))
            else:
                parts.append(Part(text=text))
        if self.direct and not question and (parts or self.files):
            await self.queue.enqueue_event(
                new_message(parts + self.files, context_id=self.updater.context_id)
            )
            return
        await self.start()
        if parts:
            await self.updater.add_artifact(
                parts, self.artifact_id, append=self.append, last_chunk=True
            )
        for file in self.files:
            await self.updater.add_artifact([file], str(uuid.uuid4()), last_chunk=True)
        if question:
            await self.updater.requires_input(self.updater.new_agent_message([Part(text=question)]))
        elif parts or self.files:
            await self.updater.complete()
        else:
            await self.updater.failed()
