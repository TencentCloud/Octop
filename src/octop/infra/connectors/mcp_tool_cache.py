"""User-scoped MCP tool cache helpers (fingerprint + serialized tool wrappers)."""

from __future__ import annotations

import asyncio
import hashlib
import json
import stat
from pathlib import Path
from typing import Any

from langchain_core.tools import StructuredTool

# Connection fields that affect the live MCP session (exclude Octop meta like enabled).
_FINGERPRINT_KEYS = (
    "transport",
    "url",
    "headers",
    "command",
    "args",
    "env",
)


def _stdio_local_file_fingerprints(spec: dict[str, Any]) -> list[list[Any]]:
    """Return ``[path, mtime_ns, size]`` for existing local files referenced by a stdio spec.

    Covers both ``command`` and all ``args`` (including ``--flag=/path/to/dist/index.js``)
    so replacing a compiled entrypoint invalidates the cached MCP tools automatically.
    """
    if str(spec.get("transport") or "").strip().lower() != "stdio":
        return []
    tokens: list[str] = []
    cmd = spec.get("command")
    if isinstance(cmd, str) and cmd.strip():
        tokens.append(cmd.strip())
    args = spec.get("args")
    if isinstance(args, list):
        for item in args:
            if isinstance(item, str) and item.strip():
                tokens.append(item.strip())

    seen: set[str] = set()
    files: list[list[Any]] = []
    for token in tokens:
        candidate = token
        if candidate.startswith("-"):
            if "=" not in candidate:
                continue
            candidate = candidate.split("=", 1)[1].strip()
        if not candidate or candidate in seen:
            continue
        # Only stat tokens that plausibly name a local file path.
        if "/" not in candidate and "\\" not in candidate and "." not in candidate:
            continue
        try:
            st = Path(candidate).stat()
        except OSError:
            continue
        if not stat.S_ISREG(st.st_mode):
            continue
        seen.add(candidate)
        files.append([candidate, st.st_mtime_ns, st.st_size])
    files.sort(key=lambda item: str(item[0]))
    return files


def fingerprint_mcp_spec(spec: dict[str, Any]) -> str:
    """Stable short hash of a harness MCP connection spec."""
    payload: dict[str, Any] = {}
    for key in _FINGERPRINT_KEYS:
        if key not in spec:
            continue
        value = spec[key]
        if key in ("headers", "env") and isinstance(value, dict):
            payload[key] = {str(k): str(v) for k, v in sorted(value.items())}
        elif key == "args" and isinstance(value, list):
            payload[key] = [str(x) for x in value]
        else:
            payload[key] = value
    local_files = _stdio_local_file_fingerprints(spec)
    if local_files:
        payload["_local_files"] = local_files
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def wrap_tools_for_shared_use(tools: list[Any], lock: asyncio.Lock) -> list[Any]:
    """Return LangChain ``StructuredTool`` wrappers that serialize invoke/ainvoke.

    Must be real ``BaseTool`` instances so ``HarnessAgent.append_mcp_tools`` /
    LangGraph ``ToolNode`` accept them (plain proxies raise ValueError).
    """
    from pydantic import BaseModel, create_model

    wrapped: list[Any] = []
    for tool in tools:
        name = str(getattr(tool, "name", "") or "") or "mcp_tool"
        description = str(getattr(tool, "description", "") or "")
        args_schema = getattr(tool, "args_schema", None)
        metadata = getattr(tool, "metadata", None)
        if not (
            isinstance(args_schema, type)
            and issubclass(args_schema, BaseModel)
            or isinstance(args_schema, dict)
        ):
            args_schema = create_model(f"{name.replace('-', '_')}_Args")

        async def _acall(
            _tool: Any = tool,
            _lock: asyncio.Lock = lock,
            **kwargs: Any,
        ) -> Any:
            async with _lock:
                return await _tool.ainvoke(kwargs)

        def _call(
            _tool: Any = tool,
            _lock: asyncio.Lock = lock,
            **kwargs: Any,
        ) -> Any:
            async def _run() -> Any:
                async with _lock:
                    return await _tool.ainvoke(kwargs)

            try:
                asyncio.get_running_loop()
            except RuntimeError:
                return asyncio.run(_run())
            return _tool.invoke(kwargs)

        st_kwargs: dict[str, Any] = {
            "name": name,
            "description": description,
            "args_schema": args_schema,
            "coroutine": _acall,
            "func": _call,
        }
        if isinstance(metadata, dict) and metadata:
            st_kwargs["metadata"] = dict(metadata)
        wrapped.append(StructuredTool(**st_kwargs))
    return wrapped
