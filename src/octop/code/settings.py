"""User and project settings for ``octop code``.

``OCTOP_HOME/settings.json`` is the user file. ``.octop/settings.json`` in the
project overrides it. An untrusted project file is left unread, because it can
start MCP servers and hook commands.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from octop.infra.utils.json_file import JsonFileCorruptError, read_json_object

_HOOK_EVENTS = (
    "PreToolUse",
    "PostToolUse",
    "UserPromptSubmit",
    "SessionStart",
    "SessionEnd",
    "Stop",
)


@dataclass
class CodeSettings:
    """Merged coding-agent settings. Missing files mean the defaults."""

    mcp_servers: dict[str, dict[str, Any]] = field(default_factory=dict)
    hooks: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    disable_all_hooks: bool = False
    followup_suggestions: bool = True
    shortcuts: dict[str, str] = field(default_factory=dict)
    colors: dict[str, str] = field(default_factory=dict)
    sources: list[Path] = field(default_factory=list)


def user_settings_path(home: Path) -> Path:
    return home / "settings.json"


def project_settings_path(project: Path) -> Path:
    return project / ".octop" / "settings.json"


def _read(path: Path) -> dict[str, Any] | None:
    if path.is_symlink() or not path.is_file() or path.parent.is_symlink():
        return None
    raw = read_json_object(path)
    return raw if isinstance(raw, dict) else {}


def _mcp_servers(raw: object) -> dict[str, dict[str, Any]]:
    if not isinstance(raw, dict):
        return {}
    found: dict[str, dict[str, Any]] = {}
    for name, spec in raw.items():
        if isinstance(name, str) and name and isinstance(spec, dict):
            found[name] = spec
    return found


def harness_mcp_spec(spec: dict[str, Any]) -> dict[str, Any] | None:
    """Turn a settings MCP entry into the transport dict the runtime loads."""
    if spec.get("transport"):
        return dict(spec)
    command = spec.get("command")
    if isinstance(command, str) and command.strip():
        out: dict[str, Any] = {"transport": "stdio", "command": command.strip()}
        args = spec.get("args")
        if isinstance(args, list):
            out["args"] = [str(item) for item in args]
        env = spec.get("env")
        if isinstance(env, dict):
            out["env"] = {str(key): str(value) for key, value in env.items()}
        return out
    url = spec.get("url") or spec.get("httpUrl")
    if isinstance(url, str) and url.strip():
        transport = str(spec.get("type") or "http")
        if transport not in ("http", "sse", "streamable_http"):
            transport = "http"
        remote: dict[str, Any] = {"transport": transport, "url": url.strip()}
        headers = spec.get("headers")
        if isinstance(headers, dict):
            remote["headers"] = {str(key): str(value) for key, value in headers.items()}
        return remote
    return None


def _hook_groups(raw: object) -> dict[str, list[dict[str, Any]]]:
    if not isinstance(raw, dict):
        return {}
    groups: dict[str, list[dict[str, Any]]] = {}
    for event in _HOOK_EVENTS:
        items = raw.get(event)
        if not isinstance(items, list):
            continue
        kept = [item for item in items if isinstance(item, dict)]
        if kept:
            groups[event] = kept
    return groups


def _merge_hooks(
    base: dict[str, list[dict[str, Any]]], extra: dict[str, list[dict[str, Any]]]
) -> dict[str, list[dict[str, Any]]]:
    merged = {event: list(groups) for event, groups in base.items()}
    for event, groups in extra.items():
        merged.setdefault(event, []).extend(groups)
    return merged


def load_settings(home: Path, project: Path, *, trusted: bool) -> CodeSettings:
    """Load user settings, then a trusted project's settings on top."""
    settings = CodeSettings()
    user = _read(user_settings_path(home))
    layers: list[tuple[Path, dict[str, Any]]] = []
    if user is not None:
        ui = user.get("ui")
        if isinstance(ui, dict):
            keys = ui.get("keybindings")
            colors = ui.get("colors")
            if isinstance(keys, dict):
                for action, key in keys.items():
                    if (
                        action in {"editor", "todos", "expand", "stash"}
                        and isinstance(key, str)
                        and re.fullmatch(r"f(?:[1-9]|1[0-2])|ctrl\+[behjklnpruwy]", key)
                        and key not in settings.shortcuts.values()
                    ):
                        settings.shortcuts[action] = key
            if isinstance(colors, dict):
                settings.colors = {
                    name: value
                    for name, value in colors.items()
                    if name in {"accent", "brand", "warn", "good", "bad"}
                    and isinstance(value, str)
                    and re.fullmatch(r"#[0-9a-fA-F]{6}", value)
                }
        layers.append((user_settings_path(home), user))
    if trusted:
        project_raw = _read(project_settings_path(project))
        if project_raw is not None:
            layers.append((project_settings_path(project), project_raw))
    for path, raw in layers:
        settings.sources.append(path)
        servers = raw.get("mcpServers", raw.get("mcp_servers"))
        settings.mcp_servers.update(_mcp_servers(servers))
        settings.hooks = _merge_hooks(settings.hooks, _hook_groups(raw.get("hooks")))
        if "disableAllHooks" in raw:
            settings.disable_all_hooks = bool(raw.get("disableAllHooks"))
        ui = raw.get("ui")
        if isinstance(ui, dict) and "enableFollowupSuggestions" in ui:
            settings.followup_suggestions = bool(ui.get("enableFollowupSuggestions"))
    return settings


def bind_agent(agent: Any, settings: CodeSettings, hooks: Any) -> None:
    """Remember the settings and hook runner built for this agent.

    Test doubles are often ``SimpleNamespace``, which cannot be weakly
    referenced, so the pair is stored on the agent itself.
    """
    agent._octop_code_settings = settings
    agent._octop_code_hooks = hooks


def agent_settings(agent: Any) -> CodeSettings | None:
    found = getattr(agent, "_octop_code_settings", None)
    return found if isinstance(found, CodeSettings) else None


def agent_hooks(agent: Any) -> Any:
    return getattr(agent, "_octop_code_hooks", None)


def settings_error(exc: JsonFileCorruptError) -> str:
    return f"{exc.path}: {exc.detail}"
