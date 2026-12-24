from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from langgraph.prebuilt.tool_node import ToolCallRequest

from octop.infra.agents.middleware import browser_profile


def _request(name: str, args: dict[str, object]) -> ToolCallRequest:
    return ToolCallRequest(
        tool_call={"name": name, "args": args, "id": "call-1"},
        tool=None,
        state={},
        runtime=None,  # type: ignore[arg-type]
    )


@pytest.mark.asyncio
async def test_browser_profile_is_forced_from_current_user(monkeypatch) -> None:
    monkeypatch.setattr(
        browser_profile,
        "get_config",
        lambda: {"configurable": {"user": "42"}},
    )
    handler = AsyncMock(return_value=object())
    request = _request("browser_use", {"action": "navigate", "profile": "default"})

    await browser_profile.BrowserProfileMiddleware().awrap_tool_call(request, handler)

    forwarded = handler.await_args.args[0]
    assert forwarded.tool_call["args"] == {
        "action": "navigate",
        "profile": "user-42",
    }


@pytest.mark.asyncio
async def test_non_browser_tool_is_unchanged(monkeypatch) -> None:
    monkeypatch.setattr(
        browser_profile,
        "get_config",
        lambda: {"configurable": {"user": "42"}},
    )
    handler = AsyncMock(return_value=object())
    request = _request("read_file", {"path": "notes.txt"})

    await browser_profile.BrowserProfileMiddleware().awrap_tool_call(request, handler)

    assert handler.await_args.args[0] is request


@pytest.mark.asyncio
async def test_browser_profile_blocks_until_bundled_browser_is_enabled(monkeypatch) -> None:
    monkeypatch.setattr(browser_profile, "browser_enabled", lambda: False)
    monkeypatch.setattr(
        browser_profile,
        "get_config",
        lambda: {"configurable": {"user": "42"}},
    )
    handler = AsyncMock(return_value=object())
    request = _request("browser_use", {"action": "navigate", "profile": "default"})

    result = await browser_profile.BrowserProfileMiddleware().awrap_tool_call(request, handler)

    handler.assert_not_awaited()
    assert getattr(result, "status", None) == "error"
    assert "not enabled" in str(result.content)


@pytest.mark.asyncio
async def test_browser_profile_blocks_when_user_missing(monkeypatch) -> None:
    monkeypatch.setattr(browser_profile, "get_config", lambda: {"configurable": {}})
    handler = AsyncMock(return_value=object())
    request = _request("browser_use", {"action": "navigate", "profile": "default"})

    result = await browser_profile.BrowserProfileMiddleware().awrap_tool_call(request, handler)

    handler.assert_not_awaited()
    assert getattr(result, "status", None) == "error"
    assert "no Octop user id" in str(result.content)


@pytest.mark.asyncio
async def test_browser_profile_blocks_placeholder_user_zero(monkeypatch) -> None:
    monkeypatch.setattr(
        browser_profile,
        "get_config",
        lambda: {"configurable": {"user": "0"}},
    )
    handler = AsyncMock(return_value=object())
    request = _request("browser_use", {"action": "navigate"})

    result = await browser_profile.BrowserProfileMiddleware().awrap_tool_call(request, handler)

    handler.assert_not_awaited()
    assert getattr(result, "status", None) == "error"


@pytest.mark.asyncio
@pytest.mark.parametrize("action", ["screenshot", "snapshot"])
async def test_browser_profile_injects_default_screenshot_path(
    tmp_path: Path, monkeypatch, action: str
) -> None:
    monkeypatch.setattr(
        browser_profile,
        "get_config",
        lambda: {"configurable": {"user": "42"}},
    )
    handler = AsyncMock(return_value=object())
    request = _request("browser_use", {"action": action})

    await browser_profile.BrowserProfileMiddleware(workspace_dir=tmp_path).awrap_tool_call(
        request, handler
    )

    forwarded = handler.await_args.args[0]
    injected = Path(forwarded.tool_call["args"]["path"])
    assert forwarded.tool_call["args"]["profile"] == "user-42"
    assert injected.parent == (tmp_path / "outbound" / "screenshots").resolve()
    assert injected.name.startswith("octop-")
    assert injected.suffix == ".png"


@pytest.mark.asyncio
async def test_browser_profile_rewrites_relative_and_outside_screenshot_paths(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setattr(
        browser_profile,
        "get_config",
        lambda: {"configurable": {"user": "42"}},
    )
    shots = (tmp_path / "outbound" / "screenshots").resolve()
    middleware = browser_profile.BrowserProfileMiddleware(workspace_dir=tmp_path)

    for raw in ("aliyun.png", "/root/aliyun.png"):
        handler = AsyncMock(return_value=object())
        request = _request("browser_use", {"action": "screenshot", "path": raw})
        await middleware.awrap_tool_call(request, handler)
        forwarded = handler.await_args.args[0]
        assert Path(forwarded.tool_call["args"]["path"]) == shots / "aliyun.png"


@pytest.mark.asyncio
async def test_browser_profile_blocks_traversal_screenshot_path(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setattr(
        browser_profile,
        "get_config",
        lambda: {"configurable": {"user": "42"}},
    )
    handler = AsyncMock(return_value=object())
    request = _request("browser_use", {"action": "screenshot", "path": "../escape.png"})

    result = await browser_profile.BrowserProfileMiddleware(workspace_dir=tmp_path).awrap_tool_call(
        request, handler
    )

    handler.assert_not_awaited()
    assert getattr(result, "status", None) == "error"
    assert ".." in str(result.content)


@pytest.mark.asyncio
async def test_browser_profile_does_not_add_path_for_navigate(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(
        browser_profile,
        "get_config",
        lambda: {"configurable": {"user": "42"}},
    )
    handler = AsyncMock(return_value=object())
    request = _request("browser_use", {"action": "navigate", "url": "https://example.com"})

    await browser_profile.BrowserProfileMiddleware(workspace_dir=tmp_path).awrap_tool_call(
        request, handler
    )

    forwarded = handler.await_args.args[0]
    assert "path" not in forwarded.tool_call["args"]


@pytest.mark.asyncio
async def test_browser_profile_isolates_screenshot_paths_per_workspace(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setattr(
        browser_profile,
        "get_config",
        lambda: {"configurable": {"user": "42"}},
    )
    ws_a = tmp_path / "agent-a"
    ws_b = tmp_path / "agent-b"
    ws_a.mkdir()
    ws_b.mkdir()

    handler_a = AsyncMock(return_value=object())
    handler_b = AsyncMock(return_value=object())

    await browser_profile.BrowserProfileMiddleware(workspace_dir=ws_a).awrap_tool_call(
        _request("browser_use", {"action": "screenshot"}), handler_a
    )
    await browser_profile.BrowserProfileMiddleware(workspace_dir=ws_b).awrap_tool_call(
        _request("browser_use", {"action": "screenshot"}), handler_b
    )

    path_a = Path(handler_a.await_args.args[0].tool_call["args"]["path"])
    path_b = Path(handler_b.await_args.args[0].tool_call["args"]["path"])
    assert path_a.parent == (ws_a / "outbound" / "screenshots").resolve()
    assert path_b.parent == (ws_b / "outbound" / "screenshots").resolve()
    assert path_a.parent != path_b.parent
