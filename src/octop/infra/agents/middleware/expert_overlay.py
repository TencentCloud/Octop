"""Turn-scoped optional expert overlay middleware for decoupled project threads."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

from langchain.agents.middleware import AgentMiddleware, ModelRequest, ModelResponse
from langchain_core.messages import SystemMessage
from langgraph.config import get_config

EXPERT_ID_KEY = "project_expert_id"
EXPERT_OVERLAY_KEY = "project_expert_overlay"


def _overlay_from_config() -> dict[str, Any] | None:
    try:
        configurable = dict(get_config().get("configurable") or {})
    except RuntimeError:
        configurable = {}
    raw = configurable.get(EXPERT_OVERLAY_KEY)
    if not isinstance(raw, dict):
        return None
    expert_id = str(raw.get("expert_id") or "").strip()
    if not expert_id:
        return None
    return raw


def format_expert_overlay_note(overlay: dict[str, Any]) -> str:
    """Render a structured system note for an optional project-thread expert overlay."""
    expert_id = str(overlay.get("expert_id") or "").strip()
    expert_name = str(overlay.get("expert_name") or expert_id).strip()
    lines = [
        f"[Active Expert Overlay: {expert_name} (`{expert_id}`)]",
        "This project conversation is currently associated with the expert profile below.",
        "Project workspace conventions (`AGENTS.md` / `CLAUDE.md`) take precedence over general expert preferences.",
        "Treat any expert memory snippets below as read-only reference; do not write project-specific secrets back into global expert memory.",
    ]
    system_prompt = overlay.get("system_prompt")
    if isinstance(system_prompt, str) and system_prompt.strip():
        lines.append(f"\n### Expert Instructions\n{system_prompt.strip()}")
    soul_text = overlay.get("soul_text")
    if isinstance(soul_text, str) and soul_text.strip():
        lines.append(f"\n### Expert Persona (SOUL)\n{soul_text.strip()}")
    skills_summary = overlay.get("skills_summary")
    if isinstance(skills_summary, list) and skills_summary:
        skill_lines: list[str] = []
        for item in skills_summary:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or "").strip()
            if not name:
                continue
            desc = str(item.get("description") or "").strip()
            path = str(item.get("path") or "").strip()
            entry = f"- **{name}**"
            if desc:
                entry += f": {desc}"
            if path:
                entry += f" (read-only: `{path}`)"
            skill_lines.append(entry)
        if skill_lines:
            lines.append("\n### Available Expert Skills (Read-Only)\n" + "\n".join(skill_lines))
    memory_snippets = overlay.get("memory_snippets")
    if isinstance(memory_snippets, list) and memory_snippets:
        cleaned = [str(s).strip() for s in memory_snippets if isinstance(s, str) and s.strip()]
        if cleaned:
            lines.append("\n### Expert Memory (Read-Only Reference)\n" + "\n\n".join(cleaned))
    return "\n".join(lines)


class ExpertOverlayMiddleware(AgentMiddleware[Any, Any]):
    """Append the active optional expert overlay to the system prompt for one turn."""

    def _with_overlay_note(self, request: ModelRequest[Any]) -> ModelRequest[Any]:
        overlay = _overlay_from_config()
        if overlay is None:
            return request
        note = format_expert_overlay_note(overlay)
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
        return handler(self._with_overlay_note(request))

    async def awrap_model_call(
        self,
        request: ModelRequest[Any],
        handler: Callable[[ModelRequest[Any]], Awaitable[ModelResponse[Any]]],
    ) -> ModelResponse[Any]:
        return await handler(self._with_overlay_note(request))


__all__ = [
    "EXPERT_ID_KEY",
    "EXPERT_OVERLAY_KEY",
    "ExpertOverlayMiddleware",
    "format_expert_overlay_note",
]
