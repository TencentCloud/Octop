"""Turn-scoped project workspace context middleware."""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Iterator
from pathlib import Path
from typing import Any

from langchain.agents.middleware import AgentMiddleware, ModelRequest, ModelResponse
from langchain_core.messages import SystemMessage
from langgraph.config import get_config

from octop.infra.gateway.media.inbound_store import agent_facing_workspace_path

WORKSPACE_CWD_KEY = "workspace_cwd"
WORKSPACE_ID_KEY = "workspace_id"
_MAX_PROJECT_DOC_BYTES = 16 * 1024
_PROJECT_INSTRUCTION_FILES = ("AGENTS.md", "CLAUDE.md")


def iter_project_instructions(
    root: Path, *, max_bytes: int = _MAX_PROJECT_DOC_BYTES
) -> Iterator[tuple[str, str]]:
    """Read bounded project guides in priority order without following linked files."""
    for filename in _PROJECT_INSTRUCTION_FILES:
        candidate = root / filename
        try:
            if candidate.is_symlink() or not candidate.is_file():
                continue
            with candidate.open("rb") as fh:
                raw = fh.read(max_bytes)
            text = raw.decode("utf-8", errors="replace").strip()
            if text:
                yield filename, text
        except OSError:
            continue


def _turn_workspace_from_config() -> tuple[str | None, str | None]:
    try:
        configurable = dict(get_config().get("configurable") or {})
    except RuntimeError:
        configurable = {}
    raw_cwd = configurable.get(WORKSPACE_CWD_KEY)
    raw_id = configurable.get(WORKSPACE_ID_KEY)
    cwd = raw_cwd.strip() if isinstance(raw_cwd, str) and raw_cwd.strip() else None
    ws_id = raw_id.strip() if isinstance(raw_id, str) and raw_id.strip() else None
    return ws_id, cwd


def _is_sandbox_backend(workspace: Any) -> bool:
    if workspace is None:
        return False
    backend = getattr(workspace, "backend", None)
    if backend is None:
        return False
    return bool(
        getattr(backend, "sandbox_fs", False)
        or isinstance(getattr(backend, "sandbox_workspace_dir", None), str)
    )


class ProjectWorkspaceMiddleware(AgentMiddleware[Any, Any]):
    """Inject a dynamic turn note when the conversation runs inside a host project directory."""

    def __init__(self, *, workspace: Any = None, inbound_dir: str | None = None) -> None:
        super().__init__()
        self._workspace = workspace
        self._inbound_dir = (
            inbound_dir.strip() if isinstance(inbound_dir, str) and inbound_dir.strip() else None
        )

    def _inbound_hint_root(self) -> str | None:
        if self._inbound_dir:
            return self._inbound_dir
        if self._workspace is None:
            return None
        try:
            return agent_facing_workspace_path(self._workspace, "inbound")
        except Exception:
            ws_dir = getattr(self._workspace, "workspace_dir", None)
            return str(Path(ws_dir) / "inbound") if ws_dir is not None else None

    def _with_turn_note(self, request: ModelRequest[Any]) -> ModelRequest[Any]:
        if _is_sandbox_backend(self._workspace):
            return request
        _ws_id, cwd = _turn_workspace_from_config()
        if not cwd:
            return request
        inbound_root = self._inbound_hint_root()
        lines = [
            f"[Active Project Workspace] Your working directory for this conversation is `{cwd}`.",
            "All relative filesystem paths (`ls`, `read_file`, `write_file`, `edit_file`, `glob`, `grep`) and shell `execute` commands default to this project directory.",
        ]
        if inbound_root:
            storage_label = "Project Attachment Store" if self._inbound_dir else "Agent Home"
            lines.append(
                f"Chat attachments uploaded by the user are stored in {storage_label} (`{inbound_root}`), not inside the project repository; read attachments by their full absolute path unless the user asks to copy them into the project."
            )
        instructions = next(iter_project_instructions(Path(cwd)), None)
        if instructions is not None:
            filename, text = instructions
            lines.append(f"\n### Project Instructions (`{filename}`)\n{text}")
        note = "\n".join(lines)
        blocks: list[Any] = (
            list(request.system_message.content_blocks) if request.system_message else []
        )
        if blocks:
            note = f"\n\n{note}"
        blocks.append({"type": "text", "text": note})
        return request.override(system_message=SystemMessage(content_blocks=blocks))

    def wrap_model_call(
        self,
        request: ModelRequest[Any],
        handler: Callable[[ModelRequest[Any]], ModelResponse[Any]],
    ) -> ModelResponse[Any]:
        return handler(self._with_turn_note(request))

    async def awrap_model_call(
        self,
        request: ModelRequest[Any],
        handler: Callable[[ModelRequest[Any]], Awaitable[ModelResponse[Any]]],
    ) -> ModelResponse[Any]:
        return await handler(self._with_turn_note(request))


__all__ = [
    "ProjectWorkspaceMiddleware",
    "WORKSPACE_CWD_KEY",
    "WORKSPACE_ID_KEY",
    "iter_project_instructions",
]
