from __future__ import annotations

from typing import Any

from langchain_core.runnables import RunnableConfig


def read_checkpoint_messages(saver: Any, config: RunnableConfig) -> list[Any] | None:
    """Restore the messages channel of one checkpoint, including ancestor writes."""
    from deepagents._messages_reducer import _messages_delta_reducer  # noqa: PLC0415
    from langgraph.channels.delta import DeltaChannel  # noqa: PLC0415
    from langgraph.pregel._checkpoint import channels_from_checkpoint  # noqa: PLC0415

    record = saver.get_tuple(config)
    if record is None:
        return None
    parent = record
    seen = {record.checkpoint["id"]}
    # A missing delta parent must not turn a truncated transcript into a
    # successful migration. A stored full seed ends the dependency walk.
    while "messages" not in parent.checkpoint["channel_values"] and parent.parent_config:
        parent = saver.get_tuple(parent.parent_config)
        if parent is None or parent.checkpoint["id"] in seen:
            raise ValueError("checkpoint anchor has a missing or cyclic message ancestor")
        seen.add(parent.checkpoint["id"])
    channels, _ = channels_from_checkpoint(
        {
            "messages": DeltaChannel(
                lambda state, writes: _messages_delta_reducer(state, list(writes)), list
            )
        },
        record.checkpoint,
        saver=saver,
        config=record.config,
    )
    messages = channels["messages"].get()
    if not isinstance(messages, list):
        raise ValueError("checkpoint anchor has invalid messages")
    return messages
