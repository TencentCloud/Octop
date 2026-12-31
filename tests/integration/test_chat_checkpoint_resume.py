"""Real WebSocket -> Deep Agents -> SQLite with only the HTTP transport replaced."""

from __future__ import annotations

import json
import sqlite3

import httpx
import pytest
from langchain_openai._compat import httpx as sdk_http

from tests.support.app import octop_client
from tests.support.auth import auth_header, bootstrap_admin, create_agent, seed_openai_provider
from tests.support.http import chat_ws_path, ws_connect


class ModelStream(sdk_http.AsyncByteStream):
    def __init__(self, call, paths, partial=False):
        self.call = call
        self.paths = paths
        self.partial = partial

    async def __aiter__(self):
        def event(delta, finish=None):
            data = {
                "id": f"chatcmpl-{self.call}",
                "object": "chat.completion.chunk",
                "created": 1700000000,
                "model": "gpt-4o",
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
            }
            if finish:
                data["usage"] = {"prompt_tokens": 100, "completion_tokens": 10, "total_tokens": 110}
            return ("data: " + json.dumps(data) + "\n\n").encode()

        if self.partial:
            yield event({"role": "assistant", "content": "unfinished "})
            raise sdk_http.ReadTimeout("stream_chunk_timeout")
        if self.paths:
            yield event(
                {
                    "role": "assistant",
                    "content": "working",
                    "tool_calls": [
                        {
                            "index": i,
                            "id": f"call_{self.call}_{i}",
                            "type": "function",
                            "function": {
                                "name": "write_file",
                                "arguments": json.dumps(
                                    {"file_path": f"/{path.name}", "content": path.name}
                                ),
                            },
                        }
                        for i, path in enumerate(self.paths)
                    ],
                }
            )
            yield event({}, "tool_calls")
        else:
            yield event({"role": "assistant", "content": "TASK_DONE"})
            yield event({}, "stop")
        yield b"data: [DONE]\n\n"


@pytest.mark.parametrize(
    "mode",
    [
        "524",
        "partial",
        "exhaust",
        "manual",
        "limit",
        "limit10",
        "limit80",
        "cancel",
        "long",
        "twice",
        "limit_after_resume",
        "503",
    ],
)
async def test_resume_model_after_write(tmp_octop_home, tmp_path, monkeypatch, mode):
    limit = {"limit": 3, "limit10": 10, "limit80": 80}.get(mode)
    if mode == "limit_after_resume":
        limit = 80
    # Deep Agents file tools take virtual paths, never host drive letters.
    root = tmp_path / "turn-files"
    root.mkdir()
    files = [root / f"probe-{n}.txt" for n in range(1, 151)]
    writes = []
    calls = []
    recovered = False

    async def intercept(self, request):
        if request.url.host != "api.openai.com":
            return sdk_http.Response(404, json={"message": "offline"})
        body = json.loads(request.content)
        stream = ModelStream("other", [])
        if body.get("stream") and body.get("tools"):
            calls.append(len(body["messages"]))
            if limit and (mode != "limit_after_resume" or recovered or len(calls) == 1):
                stream = ModelStream(len(calls), [files[len(calls) - 1]])
            elif mode == "long" and (len(calls) <= 2 or recovered):
                start = len(writes)
                batch = files[start : start + 10]
                writes.extend(batch)
                stream = ModelStream(len(calls), batch)
            elif len(calls) == 1:
                stream = ModelStream(1, [root / "probe812.txt"])
            elif recovered:
                stream = ModelStream(len(calls), [])
            elif mode == "partial":
                stream = ModelStream(len(calls), [], partial=True)
            else:
                return sdk_http.Response(
                    503 if mode == "503" else 524,
                    json={"error": {"message": "upstream fault", "type": "server_error"}},
                )
        if body.get("stream"):
            return sdk_http.Response(
                200, headers={"content-type": "text/event-stream"}, stream=stream
            )
        return sdk_http.Response(
            200,
            json={
                "id": "note",
                "object": "chat.completion",
                "created": 1700000000,
                "model": "gpt-4o",
                "choices": [
                    {
                        "index": 0,
                        "message": {"role": "assistant", "content": "test"},
                        "finish_reason": "stop",
                    }
                ],
            },
        )

    # The SDK may use httpx2 while the rest of Octop still uses httpx.
    # Keep both offline and serve model streams through the selected SDK transport.
    async def offline(self, request):
        return httpx.Response(404, json={"message": "offline"})

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", offline)
    monkeypatch.setattr(sdk_http.AsyncHTTPTransport, "handle_async_request", intercept)
    for transport in {httpx, sdk_http}:
        monkeypatch.setattr(
            transport.HTTPTransport,
            "handle_request",
            lambda self, req, client=transport: client.Response(404, json={"message": "offline"}),
        )
    monkeypatch.setattr(
        "openai._base_client.BaseClient._calculate_retry_timeout", lambda *a, **k: 0.005
    )
    monkeypatch.setattr(
        "langchain.agents.middleware.model_retry.calculate_delay", lambda *a, **k: 0.005
    )
    monkeypatch.setenv("OCTOP_PORTAL_ORIGIN", "")
    async with octop_client(tmp_octop_home, patch_llm=False) as (client, server):
        await bootstrap_admin(client, tmp_octop_home)
        auth = await auth_header(client)
        await seed_openai_provider(client, auth)
        aid = await create_agent(
            client,
            auth,
            config={
                "providers": ["openai"],
                "default_model": "openai:gpt-4o",
                "backend": {"type": "filesystem", "root_dir": str(root), "virtual_mode": True},
            },
        )
        manager = server.app_runtime.agent_registry
        manager._model_health._base_cooldown_s = 0.001
        cfg = manager.get_config(aid)
        monkeypatch.setattr(
            manager,
            "get_config",
            lambda agent_id: {
                **cfg,
                "turn_resume_max_attempts": {"manual": 0, "twice": 2}.get(mode, 1),
                "model_retry_initial_delay": 5 if mode == "cancel" else 0.02,
                **({"max_iters": limit} if limit else {}),
            },
        )
        agent = manager.get_agent(aid)
        backend_writes = []
        if mode == "long":
            backend = agent.backend
            awrite = backend.awrite

            async def record_write(file_path, content):
                backend_writes.append(str(file_path))
                return await awrite(file_path, content)

            monkeypatch.setattr(backend, "awrite", record_write)

        runs = []
        original = agent.graph.astream

        async def monitor(*args, **kwargs):
            nonlocal recovered
            runs.append(args[0])
            if args[0] is None and mode != "exhaust" and (mode != "twice" or len(runs) == 3):
                recovered = True
            async for chunk in original(*args, **kwargs):
                yield chunk

        monkeypatch.setattr(agent.graph, "astream", monitor)
        tid = (await client.post(f"/api/agents/{aid}/threads", headers=auth)).json()["thread_id"]
        async with ws_connect(client._octop_app, chat_ws_path(aid, auth)) as ws:

            async def receive():
                frames = []
                while not frames or frames[-1]["type"] != "turn.ended":
                    frame = await ws.receive_json(timeout=15)
                    frames.append(frame)
                    if mode == "cancel" and frame.get("phase") == "waiting":
                        await ws.send_json({"type": "cancel", "thread_id": tid})
                return frames

            await ws.send_json(
                {"type": "user_turn", "text": "write then reply TASK_DONE", "thread_id": tid}
            )
            frames = await receive()
            if mode == "manual":
                r = await client.get(f"/api/agents/{aid}/threads/{tid}/history", headers=auth)
                result = r.json()["last_turn"]
                assert result["can_resume"], result
                await ws.send_json(
                    {"type": "resume_turn", "thread_id": tid, "expected_turn_id": result["id"]}
                )
                frames = await receive()
                await ws.send_json(
                    {"type": "resume_turn", "thread_id": tid, "expected_turn_id": result["id"]}
                )
                assert (await ws.receive_json(timeout=5))["type"] == "resume.rejected"
        hist = (await client.get(f"/api/agents/{aid}/threads/{tid}/history", headers=auth)).json()
        result = hist["last_turn"]
        threads = (await client.get(f"/api/agents/{aid}/threads", headers=auth)).json()
        assert next(t for t in threads if t["thread_id"] == tid)["last_turn"] == result
        assert not any(key.startswith("_") for key in result)
        expected = {"exhaust": "failed", "limit": "limit_reached", "cancel": "aborted"}.get(
            mode, "done"
        )
        if limit:
            expected = "limit_reached"
        assert frames[-1]["last_turn"] == result
        assert result["status"] == expected, (
            result,
            len(calls),
            [(f["type"], f.get("message")) for f in frames],
        )
        if limit:
            assert result["recursion_limit"] == limit and len(runs) == (
                2 if mode == "limit_after_resume" else 1
            )
        elif mode == "long":
            assert len(runs) == 2 and runs[1] is None
            assert [path.read_text() for path in files] == [path.name for path in files]
            ids = [
                msg.id
                for msg in (
                    await agent.graph.aget_state({"configurable": {"thread_id": tid}})
                ).values["messages"]
                if msg.type == "tool"
            ]
            assert len(ids) == len(set(ids)) == 150
            assert sum(len(f["messages"]) for f in frames if f["type"] == "tool_result") == 150
            assert sorted(backend_writes) == sorted(f"/{path.name}" for path in files)
        elif mode == "cancel":
            assert len(runs) == 1
        else:
            if mode == "twice":
                assert len(runs) == 3 and runs[1:] == [None, None] and result["resume_count"] == 2
            else:
                assert len(runs) == 2 and runs[1] is None
            assert (root / "probe812.txt").read_text() == "probe812.txt"
            if mode == "exhaust":
                assert len(calls) == 13 and result["provider_status"] == 524
            else:
                assert any(f.get("content") == "TASK_DONE" for f in frames)
                assert "unfinished " not in json.dumps(hist["messages"])
                assert sum(m["role"] == "user" for m in hist["messages"]) == 1
        with sqlite3.connect(server.paths.db) as db:
            rows = db.execute(
                "SELECT outcome_json FROM usage_log WHERE thread_id=?", (tid,)
            ).fetchall()
            assert len(rows) == (2 if mode == "manual" else 1)
            if mode == "manual":
                assert db.execute(
                    "SELECT model_calls FROM usage_log WHERE thread_id=? ORDER BY id", (tid,)
                ).fetchall() == [(1,), (1,)]
            if result["resume_count"]:
                assert (
                    db.execute(
                        "SELECT count(*) FROM trajectory_events WHERE turn_id=? AND kind='turn' AND is_error=0",
                        (result["id"],),
                    ).fetchone()[0]
                    >= 2 * result["resume_count"]
                )

            assert json.loads(rows[-1][0])["status"] == expected
            assert db.execute(
                "SELECT count(*) FROM trajectory_events WHERE thread_id=? AND kind='turn' AND is_error=1",
                (tid,),
            ).fetchone()[0] == int(expected != "done" or mode == "manual")
