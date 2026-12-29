"""Predict the next user message after a coding turn."""

from __future__ import annotations

import re
from typing import Any

_CJK = re.compile(r"[\u4e00-\u9fff]")
_PROMPT = """Predict the next message the user would type. Write only that message.

Rules:
- Use the same language as the user's latest message.
- Keep it short: a few words, or a short Chinese phrase.
- Do not thank, evaluate, or speak as the assistant.
- If the next step is not obvious, reply with an empty line.

User:
{user}

Assistant:
{assistant}
"""


def acceptable(text: str) -> str | None:
    """Return a cleaned suggestion, or None when it should not be shown."""
    line = " ".join(text.strip().split())
    if not line or len(line) >= 100 or "\n" in text.strip():
        return None
    if _CJK.search(line):
        return line if 2 <= len(line) <= 30 else None
    words = line.split()
    if not 2 <= len(words) <= 12:
        return None
    return line


def _reply_text(message: Any) -> str:
    content = getattr(message, "content", message)
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and item.get("type") == "text":
                parts.append(str(item.get("text") or ""))
        return "".join(parts)
    return str(content or "")


async def suggest_reply(
    agent: Any, user: str, assistant: str, *, model_ref: str | None = None
) -> str | None:
    """Ask the session model for one follow-up. Failures return None."""
    model_ref = model_ref or str(getattr(agent.config, "default_model", "") or "")
    factory = getattr(agent, "model_factory", None)
    if not model_ref or factory is None or not user.strip() or not assistant.strip():
        return None
    try:
        model = factory.get_chat_model(model_ref)
        message = await model.ainvoke(
            _PROMPT.format(user=user[-1000:], assistant=assistant[-1800:])
        )
    except Exception:
        return None
    return acceptable(_reply_text(message))
