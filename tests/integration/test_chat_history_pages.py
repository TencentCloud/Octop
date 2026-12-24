"""Exercise the final HTTP encoder as well as the history projection reader."""

from __future__ import annotations

from typing import Any

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from octop.infra.history.projection import message_inputs


async def test_older_page_keeps_tool_results_and_adjacent_messages(env_with_agent: Any) -> None:
    client, server, auth, agent_id = env_with_agent
    threads = f"/api/agents/{agent_id}/threads"
    created = await client.post(threads, headers=auth)
    created.raise_for_status()
    thread_id = created.json()["thread_id"]
    # The outer wire JSON is valid. A second decode during preview enrichment
    # can introduce a lone surrogate that only fails when FastAPI encodes the page.
    older = [
        HumanMessage(id="question", content="before"),
        ToolMessage(
            id="file",
            name="send_file_to_user",
            tool_call_id="a",
            content=r'{"type":"file","source":{"type":"url","url":"file://C:\\docs\\[cover].png"}}',
        ),
        ToolMessage(
            id="text",
            name="read_file",
            tool_call_id="b",
            content=r'{"type":"text","text":"prefix\ud83d"}',
        ),
        AIMessage(id="answer", content="after 📚"),
    ]
    latest = [AIMessage(id=f"new-{i}", content=str(i)) for i in range(4)]
    repo = server.services.thread_message_repo
    assert repo.append_if_ready(thread_id, message_inputs(older + latest)) == 8

    url = f"{threads}/{thread_id}/history"
    first = await client.get(url, headers=auth, params={"limit": 4})
    first.raise_for_status()
    assert first.json()["has_more"] is True
    assert [m["id"] for m in first.json()["messages"]] == [m.id for m in latest]

    page = await client.get(url, headers=auth, params={"limit": 4, "offset": 4})
    page.raise_for_status()
    data = page.json()
    assert data["has_more"] is False
    assert [m["id"] for m in data["messages"]] == [m.id for m in older]
    _, file, text, answer = data["messages"]
    assert file["content"][0]["id"] == "a"
    assert "cover" in file["content"][0]["output"]
    assert text["content"][0]["id"] == "b"
    assert "prefix" in text["content"][0]["output"]
    assert answer["content"][0]["text"] == "after 📚"
