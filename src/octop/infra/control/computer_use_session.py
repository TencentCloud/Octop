"""One long-lived Open Computer Use MCP session per connector instance.

The runtime keeps its state in the process: ``get_app_state`` records the app
and its element indexes, and action tools (``click``, ``type_text`` …) refuse to
run without it. The harness opens a fresh MCP session for every tool call, so a
stdio server would be a new process each time and every action would fail with
"Run get_app_state before action tools". Octop therefore owns the runtime
process here and serves it to experts over its internal HTTP MCP endpoint.

The runtime starts from the Octop process, as before, so macOS still attributes
its Accessibility and Screen Recording use to the app running Octop. On Linux a
session is restarted when the desktop it operates changes (the user picks the
other desktop, or the remote desktop restarts with a new D-Bus address).
"""

from __future__ import annotations

import asyncio
import logging
import os
import sys
from typing import Any

from octop_harness.mcp_client import ManagedMCPClient

from octop.infra.control import ocu_launch
from octop.infra.control.computer_use import ocu_mcp_spec

logger = logging.getLogger(__name__)

PROTOCOL_VERSION = "2025-03-26"
_INSTRUCTIONS = (
    "Operate the desktop directly via these Computer Use MCP tools; never install "
    "or invoke open-computer-use from a shell.\n"
    "Treat the desktop as the user's real session: do not inspect password managers "
    "or unrelated private apps unless explicitly asked; confirm with the user before "
    "sending, deleting, purchasing, approving, or uploading.\n"
    "Prefer semantic actions (element_index, set_value) from the latest get_app_state "
    "or query in this session; use coordinate click, scroll, or drag only when the "
    "element tree has no safer target. Increase text_limit, max_tree_nodes, or "
    "max_tree_depth when long content or lists are truncated.\n"
    "On a Linux remote desktop, only running apps are visible; to launch an app, call "
    "get_app_state on xfdesktop and double-click its desktop icon coordinates (always pass "
    "integer x and y, never null)."
)
_LIST_APPS_NOTE = (
    "Note: This controls the user's real desktop—never run open-computer-use from a "
    "shell, do not inspect sensitive apps unless asked, confirm before sending, "
    "deleting, purchasing, approving, or uploading, and prefer element_index/set_value "
    "from the latest get_app_state over raw coordinates (when clicking by coordinates, "
    "always pass integer x and y, never null). On a Linux remote desktop, "
    "only running apps appear; call get_app_state on xfdesktop and double-click an "
    "icon to launch a new app."
)
_sessions: dict[str, tuple[ManagedMCPClient, tuple[str, ...]]] = {}
_lock = asyncio.Lock()


def _desktop_fingerprint() -> tuple[str, ...]:
    """What the runtime bound to at spawn; a change means respawn (Linux only)."""
    if not sys.platform.startswith("linux"):
        return ()
    env = ocu_launch.desktop_env(os.environ)
    return tuple(env.get(key, "") for key in ("DISPLAY", "DBUS_SESSION_BUS_ADDRESS"))


async def _client(instance_id: str) -> ManagedMCPClient:
    fingerprint = await asyncio.to_thread(_desktop_fingerprint)
    async with _lock:
        current = _sessions.get(instance_id)
        if current is not None and current[1] == fingerprint:
            return current[0]
        stale = _sessions.pop(instance_id, None)
        client = ManagedMCPClient(ocu_mcp_spec())
        _sessions[instance_id] = (client, fingerprint)
    if stale is not None:
        # Closed outside the lock: a slow runtime exit must not hold up other instances.
        await _close(stale[0])
    return client


async def _close(client: ManagedMCPClient) -> None:
    try:
        await client.aclose()
    except Exception:  # noqa: BLE001 - a dead runtime has nothing left to close
        logger.debug("computer use: runtime session close failed", exc_info=True)


async def _drop(instance_id: str, client: ManagedMCPClient) -> None:
    async with _lock:
        current = _sessions.get(instance_id)
        if current is not None and current[0] is client:
            _sessions.pop(instance_id, None)
    await _close(client)


def _alive(client: ManagedMCPClient) -> bool:
    """False once the session task has ended (start-up failed or transport gone)."""
    task = client._task  # noqa: SLF001 - ManagedMCPClient has no public liveness check
    return task is None or not task.done()


async def close(instance_id: str) -> None:
    """Stop one instance's runtime (connector deleted or disabled)."""
    async with _lock:
        current = _sessions.pop(instance_id, None)
    if current is not None:
        await _close(current[0])


async def close_all() -> None:
    """Stop every runtime; the next call starts a fresh one (e.g. new target)."""
    async with _lock:
        clients = [client for client, _ in _sessions.values()]
        _sessions.clear()
    for client in clients:
        await _close(client)


async def _call(instance_id: str, method: str, **arguments: Any) -> Any:
    """Run one request; a dead runtime is replaced once (writes are not replayed)."""
    client = await _client(instance_id)
    try:
        return await getattr(client, method)(**arguments)
    except Exception as exc:
        if _alive(client):
            # The runtime answered with an error or timed out; it keeps its state.
            raise
        # Start-up failed (runtime missing, no desktop, initialize timed out) or the
        # transport died: forget this session so the next call starts a fresh one
        # instead of re-raising the first failure forever.
        await _drop(instance_id, client)
        if method == "call_tool" or not isinstance(exc, RuntimeError):
            raise
        # Read-only request on a transport that dropped: safe to retry once.
        client = await _client(instance_id)
        return await getattr(client, method)(**arguments)


def _ok(req_id: Any, result: dict[str, Any]) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def _dump(result: Any) -> dict[str, Any]:
    dumped: dict[str, Any] = result.model_dump(mode="json", by_alias=True, exclude_none=True)
    return dumped


async def handle_mcp_request(instance_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """Answer one MCP JSON-RPC request from the harness through the live runtime."""
    method = str(body.get("method") or "")
    req_id = body.get("id")
    raw_params = body.get("params")
    params: dict[str, Any] = raw_params if isinstance(raw_params, dict) else {}
    if method == "initialize":
        return _ok(
            req_id,
            {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "octop-computer-use", "version": "1"},
                "instructions": _INSTRUCTIONS,
            },
        )
    if method.startswith("notifications/"):
        return {}
    if method == "ping":
        return _ok(req_id, {})
    try:
        if method == "tools/list":
            dumped = _dump(await _call(instance_id, "get_tools"))
            for tool in dumped.get("tools") or []:
                if isinstance(tool, dict) and tool.get("name") == "list_apps":
                    desc = str(tool.get("description") or "").strip()
                    if _LIST_APPS_NOTE not in desc:
                        tool["description"] = (
                            f"{desc}\n\n{_LIST_APPS_NOTE}" if desc else _LIST_APPS_NOTE
                        )
            return _ok(req_id, dumped)
        if method == "tools/call":
            name = str(params.get("name") or "")
            arguments = params.get("arguments") or {}
            result = await _call(
                instance_id,
                "call_tool",
                name=name,
                arguments=arguments if isinstance(arguments, dict) else {},
            )
            return _ok(req_id, _dump(result))
    except Exception as exc:  # noqa: BLE001 - surfaced to the model as a tool error
        logger.warning("computer use: %s failed: %s", method, exc)
        if method == "tools/call":
            text = f"computer use runtime error: {exc or type(exc).__name__}"
            return _ok(req_id, {"content": [{"type": "text", "text": text}], "isError": True})
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32603, "message": str(exc) or type(exc).__name__},
        }
    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


async def probe(instance_id: str) -> dict[str, Any]:
    """Connector card probe: list the runtime's tools."""
    resp = await handle_mcp_request(
        instance_id, {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
    )
    if "error" in resp:
        return {"ok": False, "error": resp["error"]["message"]}
    tools = resp["result"].get("tools") or []
    return {
        "ok": True,
        "tool_count": len(tools),
        "tools": [{"name": t.get("name"), "description": t.get("description")} for t in tools],
    }


__all__ = ["close", "close_all", "handle_mcp_request", "probe"]
