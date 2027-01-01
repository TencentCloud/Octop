"""Cron session_key values that name either a channel or one historical thread."""

from __future__ import annotations

THREAD_TARGET_PREFIX = "thread:"
LATEST_TARGET = "latest"


def artifact_target(session_key: str) -> tuple[str, str]:
    """Resolve a scheduled library refresh to its artifact and source thread."""
    prefix, sep, rest = session_key.strip().partition(":")
    key, sep2, thread = rest.partition(":")
    if prefix != "artifact" or not sep or not key or not sep2 or not thread or ":" in thread:
        raise ValueError("Invalid artifact target")
    return key, thread


def pinned_thread_id(session_key: str) -> str | None:
    """Return the thread id when ``session_key`` pins a historical conversation."""
    text = session_key.strip()
    if text.startswith("artifact:"):
        return artifact_target(text)[1]
    if not text.startswith(THREAD_TARGET_PREFIX):
        return None
    thread_id = text[len(THREAD_TARGET_PREFIX) :].strip()
    return thread_id or None


def thread_target_key(thread_id: str) -> str:
    return f"{THREAD_TARGET_PREFIX}{thread_id.strip()}"
