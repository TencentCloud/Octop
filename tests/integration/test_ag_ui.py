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


@pytest.mark.parametrize("structured", [False, True])
async def test_run_agent(
    tmp_octop_home: Path, monkeypatch: pytest.MonkeyPatch, structured: bool
) -> None:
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
            "forwardedProps": {"octopViews": True} if structured else {},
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
        assert "".join(f.get("delta", "") for f in texts) == ("" if structured else artifact)
        views = [f for f in frames if f.get("name") == "octop.view"]
        if structured:
            assert len(views) == 1
            assert views[0]["value"] == {
                "messageId": texts[0]["messageId"],
                "index": 0,
                "kind": "artifact",
                "title": "Counter",
                "summary": "Counter",
                "data": "<output>0</output>\n",
            }
        else:
            assert not views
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


async def test_activity_stream_recovery_and_action(
    tmp_octop_home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        "octop.infra.gateway.process.thread_title.should_autotitle", lambda *_: False
    )
    init = {
        "version": "1.0",
        "createSurface": {"surfaceId": "choice", "catalogId": "urn:octop:ui:1"},
    }
    nodes = [
        {
            "id": "root",
            "component": "Button",
            "child": "label",
            "action": {"event": {"name": "choose", "context": {"option": {"path": "/value"}}}},
        },
        {"id": "label", "component": "Text", "text": "Choose"},
    ]
    update = {"version": "1.0", "updateComponents": {"surfaceId": "choice", "components": nodes}}
    block = "\n".join(["```a2ui", json.dumps(init), json.dumps(update), "```"])
    fake = FakeHarnessAgent(
        chunks=[
            {"type": "token", "node": "agent", "content": block[:50]},
            {"type": "token", "node": "agent", "content": block[50:]},
            {
                "type": "state_update",
                "data": {
                    "messages": [
                        HumanMessage(content="hi", id="h"),
                        AIMessage(content=block, id="a"),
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
        tid = (await c.post(base + "/threads", headers=auth)).json()["thread_id"]
        url = base + "/ag-ui"
        recovery = url + "/threads/" + tid
        assert (await c.get(recovery)).status_code == 401
        assert (await c.get(url + "/threads/missing", headers=auth)).status_code == 404
        body = {
            "threadId": tid,
            "runId": "first",
            "messages": [{"role": "user", "content": "hi"}],
            "forwardedProps": {"a2ui": True},
        }
        response = await c.post(url, headers=auth, json=body)
        frames = [
            json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")
        ]
        activities = [f for f in frames if f["type"].startswith("ACTIVITY_")]
        start, delta, final = activities
        assert start["content"]["status"] == "building"
        assert delta["patch"] == [{"op": "add", "path": "/a2ui_operations/-", "value": update}]
        assert final["content"]["status"] == "ready"
        assert final["messageId"] == delta["messageId"] == start["messageId"]
        assert not any(f.get("name") == "octop.view" for f in frames)
        assert (await c.get(recovery, headers=auth)).json() == [
            {"type": "STATE_SNAPSHOT", "snapshot": {"surfaceIds": ["choice"]}},
            final,
        ]
        action = {
            "surfaceId": "choice",
            "sourceComponentId": "root",
            "name": "choose",
            "context": {"option": "tea"},
        }

        def submit(event: dict[str, Any]) -> dict[str, Any]:
            return {
                **body,
                "runId": "second",
                "messages": [],
                "forwardedProps": {"a2ui": True, "a2uiAction": {"userAction": event}},
            }

        for bad in [
            {"name": "other"},
            {"context": {"unbound": True}},
            {"sourceComponentId": "label"},
        ]:
            assert (
                await c.post(url, headers=auth, json=submit({**action, **bad}))
            ).status_code == 422
        response = await c.post(url, headers=auth, json=submit(action))
        assert response.status_code == 200 and "RUN_FINISHED" in response.text


async def test_incomplete_replacement_rolls_back_provisional_activity() -> None:
    saved = {
        "surfaceId": "week",
        "catalogId": "urn:octop:ui:1",
        "components": [{"id": "root", "component": "Text", "text": "Original"}],
        "dataModel": {},
    }
    surfaces = {"week": saved}

    async def chunks() -> AsyncIterator[dict[str, Any]]:
        yield {
            "type": "token",
            "content": '```a2ui\n{"version":"1.0","createSurface":{"surfaceId":"week","catalogId":"urn:octop:ui:1"}}\n',
        }
        yield {"type": "token", "content": '{"version":"1.0","updateComponents":'}
        yield {"type": "error", "message": "offline"}

    body = RunAgentInput.model_validate(
        {
            "threadId": "t",
            "runId": "r",
            "messages": [{"role": "user", "content": "revise"}],
            "forwardedProps": {"a2ui": True},
        }
    )
    frames = [f async for f in events(body, chunks(), surfaces=surfaces)]
    snapshots = [f["content"] for f in frames if f["type"] == "ACTIVITY_SNAPSHOT"]
    assert [s["status"] for s in snapshots] == ["ready", "building", "ready"]
    assert snapshots[0] == snapshots[-1] and surfaces == {"week": saved}
    assert frames[-1]["type"] == "RUN_ERROR"


async def test_run_error_closes_text() -> None:
    async def chunks() -> AsyncIterator[dict[str, Any]]:
        yield {"type": "token", "content": "partial"}
        yield {"type": "error", "message": "offline"}

    body = RunAgentInput.model_validate(
        {"threadId": "t", "runId": "r", "messages": [{"role": "user", "content": "hi"}]}
    )
    frames = [f async for f in events(body, chunks())]
    assert [f["type"] for f in frames][-2:] == ["TEXT_MESSAGE_END", "RUN_ERROR"]


@pytest.mark.parametrize("opt_in", [True, False])
async def test_structured_views_are_opt_in_and_keep_message_identity(opt_in: bool) -> None:
    create = {
        "version": "1.0",
        "createSurface": {
            "surfaceId": "budget",
            "catalogId": "urn:octop:ui:1",
            "components": [{"id": "root", "component": "Text", "text": "Budget"}],
        },
    }
    source = (
        "Results\n```a2ui\n"
        + json.dumps(create)
        + "\n```\n```octop-artifact Costs\n<main>42</main>\n```"
    )

    async def chunks():
        for char in source:
            yield {"type": "token", "content": char}

    body = RunAgentInput.model_validate(
        {
            "threadId": "t",
            "runId": "r",
            "messages": [{"role": "user", "content": "hi"}],
            "forwardedProps": {"octopViews": opt_in},
        }
    )
    frames = [f async for f in events(body, chunks())]
    text = "".join(f.get("delta", "") for f in frames)
    views = [f["value"] for f in frames if f.get("name") == "octop.view"]
    if not opt_in:
        assert text == source and not views
        return
    assert text.strip() == "Results"
    assert [v["index"] for v in views] == [0, 1]
    assert all(v["messageId"] == frames[1]["messageId"] for v in views)
    assert views[0]["kind"] == "a2ui" and views[0]["data"] == [create]
    assert views[0]["summary"] == "Budget"
    assert views[1]["kind"] == "artifact" and views[1]["title"] == "Costs"
    assert views[1]["data"].strip() == "<main>42</main>"
    assert frames[-1]["type"] == "RUN_FINISHED"


@pytest.mark.parametrize("locale", ["en", "zh"])
async def test_incomplete_structured_view_stays_out_of_text(locale: str) -> None:
    from octop.i18n import tr

    async def chunks():
        yield {"type": "token", "content": "```octop-artifact\n<script>private()"}
        yield {"type": "error", "message": "offline"}

    body = RunAgentInput.model_validate(
        {
            "threadId": "t",
            "runId": "r",
            "messages": [{"role": "user", "content": "hi"}],
            "forwardedProps": {"octopViews": True},
        }
    )
    frames = [f async for f in events(body, chunks(), locale=locale)]
    assert "".join(f.get("delta", "") for f in frames) == tr("channel.interactive_answer", locale)
    assert not any(f.get("name") == "octop.view" for f in frames)
    assert frames[-1]["type"] == "RUN_ERROR"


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
