"""Run one cron script strictly inside the agent's execution backend."""

from __future__ import annotations

import asyncio
import contextlib
import os
import shlex
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import PureWindowsPath
from typing import Any

from octop.infra.backend.resolver import backend_spec_can_execute_script
from octop.infra.utils.ulid import new_ulid

SCRIPT_TIMEOUT_SECONDS = 120
_OUTPUT_LIMIT = 100_000
_SUFFIX = {"python": ".py", "bash": ".sh", "powershell": ".ps1"}
_EMPTY_SHELL_SENTINEL = "<no output>"


class ScriptRunError(Exception):
    """A script could not be started.

    ``code`` is ``backend_unsupported``, ``interpreter_missing``, ``timeout``,
    or ``unreadable``.
    """

    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(detail or code)
        self.code = code
        self.detail = detail


@dataclass(frozen=True)
class ScriptRunResult:
    exit_code: int
    stdout: str
    stderr: str


def _clip(text: str) -> str:
    if len(text) <= _OUTPUT_LIMIT:
        return text
    return text[:_OUTPUT_LIMIT]


def _sandbox_command(lang: str, path: str) -> str:
    quoted = shlex.quote(path)
    if lang == "python":
        return f"python3 {quoted}"
    if lang == "bash":
        return f"bash {quoted}"
    return (
        "if command -v pwsh >/dev/null 2>&1; then "
        f"pwsh -NoProfile -File {quoted}; "
        "elif command -v powershell >/dev/null 2>&1; then "
        f"powershell -NoProfile -File {quoted}; "
        "else exit 127; fi"
    )


def _windows_local_shell_command(lang: str, path: str) -> str:
    win_path = str(PureWindowsPath(path))
    if lang == "python":
        return subprocess.list2cmdline([sys.executable, win_path])
    if lang == "bash":
        for name in ("bash", "sh"):
            found = shutil.which(name)
            if found:
                return subprocess.list2cmdline([found, path])
        raise ScriptRunError("interpreter_missing", "bash")
    for name in ("pwsh", "powershell"):
        found = shutil.which(name)
        if found:
            return subprocess.list2cmdline([found, "-NoProfile", "-File", win_path])
    raise ScriptRunError("interpreter_missing", "powershell")


def _is_windows_local_shell(exec_backend: Any) -> bool:
    if os.name != "nt":
        return False
    from deepagents.backends import LocalShellBackend

    return isinstance(exec_backend, LocalShellBackend)


def _resolve_sandbox_execute(backend: Any) -> tuple[Any, Any] | None:
    """Return ``(exec_backend, execute_fn)`` when *backend* genuinely supports execution.

    ``CompositeBackend`` defines an ``execute`` method even when its ``default``
    is a non-executing ``FilesystemBackend``; unwrap ``default`` first so pure
    storage or stopped-sandbox fallbacks are never mistaken for sandboxes.
    """
    if backend is None:
        return None
    from deepagents.backends import CompositeBackend
    from deepagents.backends.protocol import SandboxBackendProtocol

    current = backend
    while isinstance(current, CompositeBackend):
        current = current.default
    if isinstance(current, SandboxBackendProtocol):
        return current, current.execute
    execute = getattr(current, "execute", None)
    if callable(execute):
        return current, execute
    return None


async def run_cron_script(
    *,
    lang: str,
    source: str,
    body: str,
    path: str | None,
    workspace: Any,
    backend_spec: Any = None,
) -> ScriptRunResult:
    """Execute one script inside the agent's execution backend.

    Pure storage backends (``filesystem``, object storage, ``postgres``) and
    stopped remote sandboxes have no host fallback and raise
    ``ScriptRunError('backend_unsupported')``.
    """
    resolved = _resolve_sandbox_execute(getattr(workspace, "backend", None))
    if resolved is None or (
        backend_spec is not None and not backend_spec_can_execute_script(backend_spec)
    ):
        raise ScriptRunError("backend_unsupported")
    exec_backend, execute = resolved
    return await _run_via_execute(
        workspace,
        exec_backend,
        execute,
        lang=lang,
        source=source,
        body=body,
        path=path,
    )


async def _run_via_execute(
    workspace: Any,
    exec_backend: Any,
    execute: Any,
    *,
    lang: str,
    source: str,
    body: str,
    path: str | None,
) -> ScriptRunResult:
    cleanup: str | None = None
    if source == "file":
        target = path or ""
        exists = getattr(workspace, "aexists", None)
        if callable(exists) and not await exists(target):
            raise ScriptRunError("unreadable", target)
    else:
        target = f".octop/cron-scripts/{new_ulid()}{_SUFFIX.get(lang, '.txt')}"
        mkdir = getattr(workspace, "amkdir", None)
        if callable(mkdir):
            await mkdir(".octop/cron-scripts")
        await workspace.awrite_text(target, body)
        cleanup = target
    command = (
        _windows_local_shell_command(lang, target)
        if _is_windows_local_shell(exec_backend)
        else _sandbox_command(lang, target)
    )
    try:
        result = await asyncio.to_thread(execute, command, timeout=SCRIPT_TIMEOUT_SECONDS)
    finally:
        if cleanup:
            delete = getattr(workspace, "adelete", None)
            if callable(delete):
                with contextlib.suppress(Exception):
                    await delete(cleanup)
    raw_code = getattr(result, "exit_code", None)
    exit_code = 0 if raw_code is None else int(raw_code)
    raw_output = str(getattr(result, "output", "") or "")
    if exit_code == 0 and raw_output.strip() == _EMPTY_SHELL_SENTINEL:
        raw_output = ""
    output = _clip(raw_output)
    if exit_code == 124:
        raise ScriptRunError("timeout", str(SCRIPT_TIMEOUT_SECONDS))
    if exit_code == 127:
        raise ScriptRunError("interpreter_missing", lang)
    return ScriptRunResult(exit_code=exit_code, stdout=output, stderr="")
