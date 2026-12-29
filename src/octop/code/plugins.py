"""Load the expert's enabled plugin tools for a coding session."""

from __future__ import annotations

import logging
from typing import Any


def coding_plugins(services: Any, cfg: dict[str, Any]) -> tuple[list[Any], list[Any]]:
    """Return ``(tools, middleware)``. Missing plugin storage means neither."""
    paths = getattr(services, "paths", None)
    if paths is None or not hasattr(paths, "plugins_dir") or not hasattr(paths, "config"):
        return [], []
    from octop.infra.agents.plugins.manager import PluginManager

    manager = PluginManager(plugins_dir=paths.plugins_dir, config_path=paths.config)
    try:
        manager.attach_control_plane(services.control_file_repo, services.settings_repo)
        manager.load_installed(install_deps=False)
    except Exception:
        logging.getLogger(__name__).exception("Plugin loading failed")
        return [], []

    from octop_harness.plugins import PluginRegistry, build_plugin_tools

    from octop.infra.agents.plugins.plugin_tool_defaults import (
        agent_plugin_enabled,
        expand_plugin_tools_default_on,
    )
    from octop.infra.agents.plugins.plugin_tool_names import sanitize_plugin_tool_names
    from octop.infra.agents.settings.tool_catalog import BUILTIN_TOOL_CATALOG, tools_disabled_set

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
    reserved = {entry.name for entry in BUILTIN_TOOL_CATALOG}
    reserved.update({"lsp_diagnostics", "lsp_hover", "lsp_definition", "lsp_references", "task"})
    tools = sanitize_plugin_tool_names(tools, reserved=reserved)
    middleware = PluginRegistry().build_middleware_chain(global_enabled=effective)
    return tools, list(middleware or [])
