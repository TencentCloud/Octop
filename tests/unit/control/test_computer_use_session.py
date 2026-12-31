"""Octop keeps one live computer use runtime per connector instance."""

from __future__ import annotations

from typing import Any

import pytest
from mcp.types import CallToolResult, ListToolsResult, TextContent, Tool

from octop.infra.control import computer_use_session as cus


class FakeClient:
    instances: list[FakeClient] = []
    _task: Any = None

    def __init__(self, spec: dict[str, Any]) -> None:
        self.spec = spec
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.closed = False
        FakeClient.instances.append(self)

    async def get_tools(self) -> ListToolsResult:
        return ListToolsResult(
            tools=[Tool(name="click", description="Click", inputSchema={"type": "object"})]
        )

    async def call_tool(self, name: str, arguments: dict[str, Any]) -> CallToolResult:
        self.calls.append((name, arguments))
        return CallToolResult(content=[TextContent(type="text", text=f"{name} ok")])

    async def aclose(self) -> None:
        self.closed = True


@pytest.fixture(autouse=True)
def fake_runtime(monkeypatch: pytest.MonkeyPatch) -> None:
    FakeClient.instances.clear()
    cus._sessions.clear()
    monkeypatch.setattr(cus, "ManagedMCPClient", FakeClient)
    monkeypatch.setattr(cus, "ocu_mcp_spec", lambda: {"transport": "stdio", "command": "ocu"})
    monkeypatch.setattr(cus, "_desktop_fingerprint", lambda: (":99", "bus-1"))


def _call(name: str, req_id: int = 2) -> dict[str, Any]:
    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "method": "tools/call",
        "params": {"name": name, "arguments": {"app": "mousepad"}},
    }


async def test_calls_share_one_runtime() -> None:
    init = await cus.handle_mcp_request("i1", {"jsonrpc": "2.0", "id": 1, "method": "initialize"})
    assert init["result"]["capabilities"] == {"tools": {}}
    assert "xfdesktop" in init["result"]["instructions"]
    assert "open-computer-use" in init["result"]["instructions"]
    assert await cus.handle_mcp_request("i1", {"method": "notifications/initialized"}) == {}
    listed = await cus.handle_mcp_request("i1", {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    assert [t["name"] for t in listed["result"]["tools"]] == ["click"]
    assert listed["result"]["tools"][0]["inputSchema"] == {"type": "object"}
    first = await cus.handle_mcp_request("i1", _call("get_app_state"))
    second = await cus.handle_mcp_request("i1", _call("click", 3))
    assert first["result"]["content"][0]["text"] == "get_app_state ok"
    assert second["id"] == 3 and second["result"]["isError"] is False
    # Same process for every call, so get_app_state state is there for click.
    assert len(FakeClient.instances) == 1
    assert [name for name, _ in FakeClient.instances[0].calls] == ["get_app_state", "click"]


async def test_instances_get_their_own_runtime() -> None:
    await cus.handle_mcp_request("i1", _call("click"))
    await cus.handle_mcp_request("i2", _call("click"))
    assert len(FakeClient.instances) == 2


async def test_desktop_change_restarts_runtime(monkeypatch: pytest.MonkeyPatch) -> None:
    await cus.handle_mcp_request("i1", _call("click"))
    monkeypatch.setattr(cus, "_desktop_fingerprint", lambda: (":0", "bus-2"))
    await cus.handle_mcp_request("i1", _call("click"))
    assert len(FakeClient.instances) == 2
    assert FakeClient.instances[0].closed


async def test_dead_runtime_is_reported_then_replaced(monkeypatch: pytest.MonkeyPatch) -> None:
    async def broken(self: FakeClient, name: str, arguments: dict[str, Any]) -> Any:
        raise RuntimeError("MCP session disconnected")

    monkeypatch.setattr(FakeClient, "call_tool", broken)
    monkeypatch.setattr(cus, "_alive", lambda _client: False)
    resp = await cus.handle_mcp_request("i1", _call("click"))
    # Actions are never replayed: the model sees the error and can retry.
    assert resp["result"]["isError"] is True
    assert "disconnected" in resp["result"]["content"][0]["text"]
    assert FakeClient.instances[0].closed
    await cus.handle_mcp_request("i1", {"jsonrpc": "2.0", "id": 9, "method": "tools/list"})
    assert len(FakeClient.instances) == 2


async def test_probe_lists_tools() -> None:
    result = await cus.probe("i1")
    assert result["ok"] and result["tool_count"] == 1
    assert result["tools"] == [{"name": "click", "description": "Click"}]


async def test_tools_list_appends_guidance_to_list_apps_only(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def list_with_apps(self: FakeClient) -> ListToolsResult:
        return ListToolsResult(
            tools=[
                Tool(
                    name="list_apps",
                    description="List running apps",
                    inputSchema={"type": "object"},
                ),
                Tool(name="click", description="Click", inputSchema={"type": "object"}),
            ]
        )

    monkeypatch.setattr(FakeClient, "get_tools", list_with_apps)
    listed = await cus.handle_mcp_request("i1", {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    tools = {t["name"]: t["description"] for t in listed["result"]["tools"]}
    assert tools["list_apps"].startswith("List running apps")
    assert "xfdesktop" in tools["list_apps"]
    assert "element_index" in tools["list_apps"]
    assert tools["click"] == "Click"


async def test_close_all() -> None:
    await cus.handle_mcp_request("i1", _call("click"))
    await cus.close_all()
    assert FakeClient.instances[0].closed
    assert cus._sessions == {}


async def test_failed_start_is_not_cached(monkeypatch: pytest.MonkeyPatch) -> None:
    # e.g. the runtime is not installed yet: the first error must not stick.
    async def missing(self: FakeClient) -> Any:
        raise FileNotFoundError("open-computer-use")

    monkeypatch.setattr(FakeClient, "get_tools", missing)
    monkeypatch.setattr(cus, "_alive", lambda _client: False)
    assert (await cus.probe("i1"))["ok"] is False
    assert FakeClient.instances[0].closed and cus._sessions == {}
    monkeypatch.undo()
    monkeypatch.setattr(cus, "ManagedMCPClient", FakeClient)
    monkeypatch.setattr(cus, "ocu_mcp_spec", lambda: {"transport": "stdio"})
    monkeypatch.setattr(cus, "_desktop_fingerprint", lambda: (":99", "bus-1"))
    assert (await cus.probe("i1"))["ok"] is True
    assert len(FakeClient.instances) == 2


async def test_tool_error_from_live_runtime_keeps_it(monkeypatch: pytest.MonkeyPatch) -> None:
    async def slow(self: FakeClient, name: str, arguments: dict[str, Any]) -> Any:
        raise TimeoutError

    monkeypatch.setattr(FakeClient, "call_tool", slow)
    monkeypatch.setattr(cus, "_alive", lambda _client: True)
    resp = await cus.handle_mcp_request("i1", _call("click"))
    assert resp["result"]["isError"] is True
    # Still alive, so its get_app_state state is kept.
    assert not FakeClient.instances[0].closed and "i1" in cus._sessions


async def test_close_one_instance() -> None:
    await cus.handle_mcp_request("i1", _call("click"))
    await cus.handle_mcp_request("i2", _call("click"))
    await cus.close("i1")
    assert FakeClient.instances[0].closed and not FakeClient.instances[1].closed
    assert list(cus._sessions) == ["i2"]


async def test_alive_follows_session_task() -> None:
    import asyncio

    client = FakeClient({})
    assert cus._alive(client)  # type: ignore[arg-type]
    client._task = asyncio.get_running_loop().create_future()
    assert cus._alive(client)  # type: ignore[arg-type]
    client._task.set_result(None)
    assert not cus._alive(client)  # type: ignore[arg-type]
