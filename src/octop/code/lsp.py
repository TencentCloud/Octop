"""Language-server tools for the coding agent.

A server starts the first time a tool asks about a file it can handle.
Missing binaries return a short error; they are not installed.
"""

from __future__ import annotations

import json
import os
import selectors
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

_SERVERS: dict[str, tuple[str, tuple[str, ...]]] = {
    ".py": ("pyright-langserver", ("--stdio",)),
    ".pyi": ("pyright-langserver", ("--stdio",)),
    ".ts": ("typescript-language-server", ("--stdio",)),
    ".tsx": ("typescript-language-server", ("--stdio",)),
    ".js": ("typescript-language-server", ("--stdio",)),
    ".jsx": ("typescript-language-server", ("--stdio",)),
    ".rs": ("rust-analyzer", ()),
    ".go": ("gopls", ()),
    ".c": ("clangd", ()),
    ".h": ("clangd", ()),
    ".cc": ("clangd", ()),
    ".cpp": ("clangd", ()),
    ".hpp": ("clangd", ()),
}

_LANGUAGE = {
    ".py": "python",
    ".pyi": "python",
    ".ts": "typescript",
    ".tsx": "typescriptreact",
    ".js": "javascript",
    ".jsx": "javascriptreact",
    ".rs": "rust",
    ".go": "go",
    ".c": "c",
    ".h": "c",
    ".cc": "cpp",
    ".cpp": "cpp",
    ".hpp": "cpp",
}

_LOCK = threading.Lock()
_CLIENTS: dict[tuple[str, str], _Client] = {}


def server_for(path: Path) -> tuple[str, tuple[str, ...]] | None:
    """The language-server command for *path*, if one is known and installed."""
    spec = _SERVERS.get(path.suffix.lower())
    if spec is None:
        return None
    binary, args = spec
    found = shutil.which(binary)
    if found is None and binary == "pyright-langserver":
        found = shutil.which("basedpyright-langserver")
        if found:
            return found, args
    if found is None:
        return None
    return found, args


def installed_servers() -> list[str]:
    """Language servers found on PATH, in a stable order."""
    names = []
    for binary, _args in dict.fromkeys(_SERVERS.values()):
        if shutil.which(binary) or (
            binary == "pyright-langserver" and shutil.which("basedpyright-langserver")
        ):
            names.append(binary)
    return names


class _Client:
    def __init__(self, argv: list[str], root: Path) -> None:
        self._proc = subprocess.Popen(
            argv,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            cwd=str(root),
        )
        self._next = 1
        self._lock = threading.Lock()
        self._opened: dict[str, int] = {}
        self._root = root
        try:
            self.request(
                "initialize",
                {
                    "processId": None,
                    "rootUri": root.resolve().as_uri(),
                    "capabilities": {},
                },
            )
            self.notify("initialized", {})
        except Exception:
            self.close()
            raise

    def close(self) -> None:
        if self._proc.poll() is None:
            self._proc.kill()
            self._proc.wait(timeout=2)

    def notify(self, method: str, params: dict[str, Any]) -> None:
        self._send({"jsonrpc": "2.0", "method": method, "params": params})

    def request(self, method: str, params: dict[str, Any], *, timeout: float = 8) -> Any:
        with self._lock:
            ident = self._next
            self._next += 1
            self._send({"jsonrpc": "2.0", "id": ident, "method": method, "params": params})
            deadline = time.monotonic() + timeout
            while time.monotonic() < deadline:
                message = self._read(timeout=max(deadline - time.monotonic(), 0.05))
                if message is None:
                    continue
                if message.get("id") == ident:
                    if "error" in message:
                        raise RuntimeError(str(message["error"]))
                    return message.get("result")
            raise TimeoutError(method)

    def open_file(self, path: Path) -> str:
        uri = path.resolve().as_uri()
        if uri in self._opened:
            self._opened[uri] += 1
            text = path.read_text(encoding="utf-8", errors="replace")
            self.notify(
                "textDocument/didChange",
                {
                    "textDocument": {"uri": uri, "version": self._opened[uri]},
                    "contentChanges": [{"text": text}],
                },
            )
            return uri
        text = path.read_text(encoding="utf-8", errors="replace")
        self.notify(
            "textDocument/didOpen",
            {
                "textDocument": {
                    "uri": uri,
                    "languageId": _LANGUAGE.get(path.suffix.lower(), "plaintext"),
                    "version": 1,
                    "text": text,
                }
            },
        )
        self._opened[uri] = 1
        return uri

    def _send(self, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        stdin = self._proc.stdin
        if stdin is None:
            raise RuntimeError("language server closed")
        stdin.write(f"Content-Length: {len(body)}\r\n\r\n".encode("ascii") + body)
        stdin.flush()

    def _read(self, *, timeout: float) -> dict[str, Any] | None:
        stdout = self._proc.stdout
        if stdout is None:
            return None
        headers: dict[str, str] = {}
        while True:
            line = self._readline(stdout, timeout)
            if not line:
                return None
            if line in (b"\r\n", b"\n"):
                break
            name, _, value = line.decode("ascii", "replace").partition(":")
            headers[name.strip().lower()] = value.strip()
        length = int(headers.get("content-length") or "0")
        raw = self._readexact(stdout, length, timeout)
        if raw is None:
            return None
        loaded = json.loads(raw.decode("utf-8"))
        return loaded if isinstance(loaded, dict) else None

    def _readline(self, stdout: Any, timeout: float) -> bytes:
        buf = bytearray()
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            chunk = self._readexact(stdout, 1, max(deadline - time.monotonic(), 0.05))
            if chunk is None:
                return b""
            buf.extend(chunk)
            if chunk == b"\n":
                return bytes(buf)
        return b""

    def _readexact(self, stdout: Any, size: int, timeout: float) -> bytes | None:
        fd = stdout.fileno()
        deadline = time.monotonic() + timeout
        buf = bytearray()
        selector = selectors.DefaultSelector()
        selector.register(fd, selectors.EVENT_READ)
        try:
            while len(buf) < size:
                remaining = deadline - time.monotonic()
                if remaining <= 0 or not selector.select(remaining):
                    return None
                chunk = os.read(fd, size - len(buf))
                if not chunk:
                    return None
                buf.extend(chunk)
        finally:
            selector.close()
        return bytes(buf)


def _client(project: Path, path: Path) -> _Client | str:
    spec = server_for(path)
    if spec is None:
        known = _SERVERS.get(path.suffix.lower())
        if known is None:
            return f"No language server is configured for {path.suffix or path.name}."
        return f"{known[0]} is not installed."
    binary, args = spec
    key = (str(project.resolve()), binary)
    with _LOCK:
        client = _CLIENTS.get(key)
        if client is None or client._proc.poll() is not None:
            client = _Client([binary, *args], project)
            _CLIENTS[key] = client
        return client


def close_all() -> None:
    """Stop every language server started for this process."""
    with _LOCK:
        clients = list(_CLIENTS.values())
        _CLIENTS.clear()
    for client in clients:
        client.close()


def _resolve(project: Path, raw: str) -> Path:
    text = raw.strip()
    if text.startswith("file:"):
        parsed = urlparse(text)
        text = unquote(parsed.path)
    candidate = Path(text)
    root = project.resolve()
    if not candidate.is_absolute() or not candidate.is_relative_to(root):
        candidate = root / text.lstrip("/")
    target = candidate.resolve()
    if not target.is_relative_to(root):
        raise ValueError(raw)
    return target


def _format_locations(result: Any) -> str:
    if result is None:
        return "No location."
    rows = result if isinstance(result, list) else [result]
    lines = []
    for item in rows:
        if not isinstance(item, dict):
            continue
        uri = str(item.get("uri") or item.get("targetUri") or "")
        span = item.get("range") or item.get("targetRange") or {}
        start = span.get("start") if isinstance(span, dict) else {}
        line = int(start.get("line", 0)) + 1 if isinstance(start, dict) else 1
        path = unquote(urlparse(uri).path) if uri else ""
        lines.append(f"{path}:{line}")
    return "\n".join(lines) if lines else "No location."


def diagnostics(project: Path, path: str) -> str:
    target = _resolve(project, path)
    if not target.is_file():
        return f"{path} is not a file."
    client = _client(project, target)
    if isinstance(client, str):
        return client
    uri = client.open_file(target)
    try:
        result = client.request(
            "textDocument/diagnostic",
            {"textDocument": {"uri": uri}},
        )
    except (RuntimeError, TimeoutError, OSError) as exc:
        return f"Diagnostics unavailable: {exc}"
    items = []
    if isinstance(result, dict):
        items = list(result.get("items") or [])
    if not items:
        return "No diagnostics."
    lines = []
    for item in items:
        if not isinstance(item, dict):
            continue
        start = (item.get("range") or {}).get("start") or {}
        line = int(start.get("line", 0)) + 1
        lines.append(f"{target}:{line}: {item.get('message', '')}")
    return "\n".join(lines)


def hover(project: Path, path: str, line: int, character: int) -> str:
    target = _resolve(project, path)
    if not target.is_file():
        return f"{path} is not a file."
    client = _client(project, target)
    if isinstance(client, str):
        return client
    uri = client.open_file(target)
    result = client.request(
        "textDocument/hover",
        {
            "textDocument": {"uri": uri},
            "position": {"line": max(line - 1, 0), "character": max(character, 0)},
        },
    )
    if not isinstance(result, dict):
        return "No hover."
    contents = result.get("contents")
    if isinstance(contents, str):
        return contents
    if isinstance(contents, dict):
        return str(contents.get("value") or contents)
    if isinstance(contents, list):
        parts = []
        for item in contents:
            parts.append(item if isinstance(item, str) else str(item.get("value") or item))
        return "\n".join(parts)
    return "No hover."


def locations(project: Path, path: str, line: int, character: int, *, references: bool) -> str:
    target = _resolve(project, path)
    if not target.is_file():
        return f"{path} is not a file."
    client = _client(project, target)
    if isinstance(client, str):
        return client
    uri = client.open_file(target)
    method = "textDocument/references" if references else "textDocument/definition"
    params: dict[str, Any] = {
        "textDocument": {"uri": uri},
        "position": {"line": max(line - 1, 0), "character": max(character, 0)},
    }
    if references:
        params["context"] = {"includeDeclaration": True}
    return _format_locations(client.request(method, params))


def lsp_tools(project: Path) -> list[Any]:
    """Read-only language-server tools bound to *project*."""
    from langchain_core.tools import tool

    @tool
    def lsp_diagnostics(path: str) -> str:
        """Show language-server diagnostics for a source file."""
        return diagnostics(project, path)

    @tool
    def lsp_hover(path: str, line: int, character: int = 0) -> str:
        """Show language-server hover text. Lines are 1-based."""
        return hover(project, path, line, character)

    @tool
    def lsp_definition(path: str, line: int, character: int = 0) -> str:
        """Show the definition location. Lines are 1-based."""
        return locations(project, path, line, character, references=False)

    @tool
    def lsp_references(path: str, line: int, character: int = 0) -> str:
        """Show reference locations. Lines are 1-based."""
        return locations(project, path, line, character, references=True)

    return [lsp_diagnostics, lsp_hover, lsp_definition, lsp_references]
