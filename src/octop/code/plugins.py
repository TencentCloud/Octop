"""Load the expert's enabled plugin tools for a coding session."""

from __future__ import annotations

from typing import Any


def coding_plugins(services: Any, cfg: dict[str, Any]) -> tuple[list[Any], list[Any]]:
    """Return ``(tools, middleware)``. Missing plugin storage means neither."""
    paths = getattr(services, "paths", None)
    if paths is None or not hasattr(paths, "plugins_dir") or not hasattr(paths, "config"):
        return [], []
    from octop.infra.agents.plugins.manager import PluginManager

    manager = PluginManager(plugins_dir=paths.plugins_dir, config_path=paths.config)
    try:
        manager.load_installed(install_deps=False)
    except Exception:
        return [], []

    from octop_harness.plugins import PluginRegistry, build_plugin_tools

    from octop.infra.agents.plugins.plugin_tool_defaults import (
        agent_plugin_enabled,
        expand_plugin_tools_default_on,
    )
    from octop.infra.agents.plugins.plugin_tool_names import sanitize_plugin_tool_names
    from octop.infra.agents.settings.tool_catalog import tools_disabled_set

    global_plugins = manager.global_enabled_map()
    if not isinstance(global_plugins, dict):
        global_plugins = {}
    registered = [(reg.plugin_id, reg.name) for reg in PluginRegistry().all_tools()]
    agent_plugins = cfg.get("plugins")
    agent_plugins_map = agent_plugins if isinstance(agent_plugins, dict) else {}
    effective = dict(global_plugins)
    for plugin in PluginRegistry().list_plugins():
        if not agent_plugin_enabled(agent_plugins_map, plugin.manifest.id):
            effective[plugin.manifest.id] = False
    mount = expand_plugin_tools_default_on(
        agent_plugins_map,
        registered_tools=registered,
        global_plugins=effective,
    )
    tools = build_plugin_tools(agent_plugins=mount, global_plugins=effective)
    disabled = tools_disabled_set(cfg)
    tools = [tool for tool in tools if str(getattr(tool, "name", "")) not in disabled]
    tools = sanitize_plugin_tool_names(tools, reserved=set())
    middleware = PluginRegistry().build_middleware_chain(global_enabled=effective)
    return tools, list(middleware or [])
