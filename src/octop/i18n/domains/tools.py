"""``tools.*`` — built-in agent tool display names."""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from octop.i18n.loader import _load_all, lookup
from octop.infra.utils.locale import Locale, normalize_locale

# Built-in tools that must stay available without HITL — hidden from the approval picker.
HITL_TOOL_EXCLUDE: frozenset[str] = frozenset(
    {
        # Meta / agent internals
        "unknown",
        "current_time",
        "write_todos",
        # Its own HITL channel — approving an approval prompt makes no sense.
        "ask_user_question",
        # Memory
        "memory_search",
        "memory_get",
        "memory_save",
        # Knowledge base
        "search_knowledge",
        # Cron
        "cronjob_list",
        "cronjob_get",
        "cronjob_create",
        "cronjob_update",
        "cronjob_delete",
        "cronjob_run_now",
        # Sub-agent / multi-agent orchestration
        "task",
        "agent_list",
        "ask_agent",
        "call_agent",
        "call_deferred_tool",
        "DeferExecuteTool",
        "acp_runner",
        # Managed ACP permission fallback. It is not a built-in tool users toggle.
        "external-agent",
    }
)

__all__ = [
    "HITL_TOOL_EXCLUDE",
    "HitlToolCatalogEntry",
    "all_tool_labels",
    "hitl_tool_catalog",
    "humanize_tool_segment",
    "resolve_tool_display_name",
    "tool_display_name",
]


@dataclass(frozen=True)
class HitlToolCatalogEntry:
    name: str
    label_zh: str
    label_en: str


# Computer use connector tools: ``open-computer-use__<instance>_<tool>``.
_COMPUTER_USE_TOOL = re.compile(r"^open-computer-use__[^_]+_(.+)$")


def humanize_tool_segment(segment: str) -> str:
    cleaned = segment.replace("_", " ").replace("-", " ").strip()
    if not cleaned:
        return segment
    return cleaned[0].upper() + cleaned[1:]


def resolve_tool_display_name(
    name: str | None,
    locale: str | Locale = "en",
    *,
    mcp_server_labels: Mapping[str, str] | None = None,
    plugin_labels: Mapping[str, str] | None = None,
) -> str:
    if not name:
        return lookup("tools.unknown", locale) or "unknown"
    text = lookup(f"tools.{name}", locale)
    if text is not None:
        return text
    computer_use = _COMPUTER_USE_TOOL.match(name)
    if computer_use:
        action = lookup(f"tools.computer_use_{computer_use.group(1)}", locale)
        if action is not None:
            return action
    if plugin_labels and name in plugin_labels:
        return plugin_labels[name]
    if mcp_server_labels:
        for server in sorted(mcp_server_labels, key=len, reverse=True):
            prefix = f"{server}_"
            if not name.startswith(prefix):
                continue
            base = name[len(prefix) :]
            server_label = mcp_server_labels[server]
            if base:
                return f"{server_label} · {humanize_tool_segment(base)}"
            return server_label
    return name


def tool_display_name(name: str | None, locale: str | Locale = "en") -> str:
    return resolve_tool_display_name(name, locale)


def all_tool_labels(locale: str | Locale = "en") -> dict[str, str]:
    loc = normalize_locale(str(locale))
    tables = _load_all()
    node: Any = tables.get(loc, {}).get("tools")
    if not isinstance(node, dict):
        node = tables.get("en", {}).get("tools")
    if not isinstance(node, dict):
        return {}
    return {str(k): str(v) for k, v in node.items() if isinstance(v, str)}


def hitl_tool_catalog() -> list[HitlToolCatalogEntry]:
    """Built-in tools eligible for human-in-the-loop approval (excludes must-use internals)."""
    labels_zh = all_tool_labels("zh")
    labels_en = all_tool_labels("en")
    names = sorted((set(labels_zh) | set(labels_en)) - HITL_TOOL_EXCLUDE)
    return [
        HitlToolCatalogEntry(
            name=name,
            label_zh=labels_zh.get(name, name),
            label_en=labels_en.get(name, name),
        )
        for name in names
    ]
