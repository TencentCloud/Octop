"""An AG-UI client uses the same expert, identity and history as dashboard chat."""

from __future__ import annotations

import asyncio
import json
import threading
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from langchain_core.messages import AIMessage, HumanMessage

from octop.api.routers.chat.ag_ui import RunAgentInput, events
from tests.support.app import octop_client
from tests.support.auth import auth_header, bootstrap_admin, create_agent, seed_openai_provider
from tests.support.fakes import FakeHarnessAgent


async def test_silent_turn_keeps_connection_and_cancels_cleanly(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.api.routers.chat import ag_ui

    monkeypatch.setattr(ag_ui, "_PING_SECONDS", 0.01)
    ready = asyncio.Event()
    closed = asyncio.Event()

    async def slow() -> AsyncIterator[dict[str, Any]]:
        try:
            await ready.wait()
            yield {"type": "RUN_FINISHED"}
            await asyncio.Event().wait()
        finally:
            closed.set()

    frames = ag_ui._sse_stream(slow())
    assert await anext(frames) == ": keep-alive\n\n"
    ready.set()
    assert "RUN_FINISHED" in await anext(frames)
    assert await anext(frames) == ": keep-alive\n\n"
    await frames.aclose()
    assert closed.is_set()


async def test_run_agent(tmp_octop_home: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        "octop.infra.gateway.process.thread_title.should_autotitle", lambda *_args, **_kwargs: False
    )
    artifact = "```octop-artifact Counter\n<output>0</output>\n```"
    fake = FakeHarnessAgent(
        chunks=[
            {"type": "token", "node": "agent", "content": artifact[:8]},
            {"type": "token", "node": "agent", "content": artifact[8:]},
            {
                "type": "state_update",
                "data": {
                    "messages": [
                        HumanMessage(content="hello", id="question"),
                        AIMessage(content=artifact, id="response"),
                    ]
                },
            },
        ]
    )
    async with octop_client(tmp_octop_home, fake_agent=fake) as (c, _server):
        await bootstrap_admin(c, tmp_octop_home)
        auth = await auth_header(c)
        await seed_openai_provider(c, auth)
        aid = await create_agent(c, auth)
        base = f"/api/agents/{aid}"
        thread = (await c.post(f"{base}/threads", headers=auth)).json()["thread_id"]
        body = {
            "threadId": thread,
            "runId": "run-1",
            "messages": [{"role": "user", "id": "m1", "content": "hello"}],
            "tools": [],
            "context": [],
            "state": {},
            "forwardedProps": {},
        }
        url = f"{base}/ag-ui"
        assert (await c.post(url, json=body)).status_code == 401
        assert (
            await c.post(url, json={**body, "threadId": "unknown"}, headers=auth)
        ).status_code == 404
        assert (await c.post(url, json={**body, "messages": []}, headers=auth)).status_code == 422
        assert (await c.post(url, json={**body, "tools": [{}]}, headers=auth)).status_code == 422
        response = await c.post(url, json=body, headers=auth)
        assert response.status_code == 200, response.text
        assert response.headers["content-type"].startswith("text/event-stream")
        frames = [json.loads(line[6:]) for line in response.text.splitlines() if line]
        assert frames[0] == {
            "type": "RUN_STARTED",
            "protocolVersion": "1.0",
            "threadId": thread,
            "runId": "run-1",
        }
        assert frames[-1]["type"] == "RUN_FINISHED", frames
        texts = [f for f in frames if f["type"].startswith("TEXT_MESSAGE_")]
        assert texts[0]["type"] == "TEXT_MESSAGE_START" and texts[-1]["type"] == "TEXT_MESSAGE_END"
        assert len({f["messageId"] for f in texts}) == 1
        assert "".join(f.get("delta", "") for f in texts) == artifact
        history = await c.get(f"{base}/threads/{thread}/history", headers=auth)
        history.raise_for_status()
        assert history.json()["messages"][-1]["content"] == [{"type": "text", "text": artifact}]
        schema = c._octop_app.openapi()  # type: ignore[attr-defined]
        response_spec = schema["paths"]["/api/agents/{agent_id}/ag-ui"]["post"]["responses"]["200"]
        assert "text/event-stream" in response_spec["content"]
        store = _server.app_runtime.gateway.processor.hitl_coordinator.store
        loop_thread = threading.get_ident()

        def pending(*_args: Any, **_kwargs: Any) -> object:
            assert threading.get_ident() != loop_thread
            return object()

        monkeypatch.setattr(store, "resolve_pending_for_thread", pending)
        blocked = await c.post(url, json={**body, "runId": "run-2"}, headers=auth)
        assert "APPROVAL_PENDING" in blocked.text
        assert "TEXT_MESSAGE_CONTENT" not in blocked.text


async def test_run_error_closes_text() -> None:
    async def chunks() -> AsyncIterator[dict[str, Any]]:
        yield {"type": "token", "content": "partial"}
        yield {"type": "error", "message": "offline"}

    body = RunAgentInput.model_validate(
        {"threadId": "t", "runId": "r", "messages": [{"role": "user", "content": "hi"}]}
    )
    frames = [f async for f in events(body, chunks())]
    assert [f["type"] for f in frames][-2:] == ["TEXT_MESSAGE_END", "RUN_ERROR"]


async def test_ag_ui_delivers_only_current_tool_results_once() -> None:
    async def chunks() -> AsyncIterator[dict[str, Any]]:
        yield {"type": "tool_call_chunk", "id": "c", "name": "render", "args": "{"}
        yield {"type": "tool_call_chunk", "args": "}"}
        for _ in range(2):
            yield {
                "type": "tool_result",
                "messages": [
                    {"tool_call_id": "old", "content": "previous"},
                    {
                        "tool_call_id": "c",
                        "content": '{"octop_ui":{"renderer":"a2ui"},"data_ref":"artifact"}',
                        "artifact": [1],
                    },
                ],
            }
        yield {"type": "hitl_required", "request": {"pending_id": "p"}}

    body = RunAgentInput.model_validate(
        {"threadId": "t", "runId": "r", "messages": [{"role": "user", "content": "hi"}]}
    )
    frames = [f async for f in events(body, chunks())]
    assert [f["type"] for f in frames] == [
        "RUN_STARTED",
        "TOOL_CALL_START",
        "TOOL_CALL_ARGS",
        "TOOL_CALL_END",
        "TOOL_CALL_RESULT",
        "CUSTOM",
        "CUSTOM",
        "RUN_FINISHED",
    ]
    assert frames[2]["delta"] == "{}"
    assert frames[4]["toolCallId"] == "c"
    assert frames[5]["value"] == {"callId": "c", "data": [1]}
    assert frames[6]["name"] == "octop.hitl_required"
