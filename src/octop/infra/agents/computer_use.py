"""Per-expert computer use: the ``open-computer-use`` skill plus its MCP connector.

Turning it on enables the built-in skill (operating rules) and attaches the
user's Open Computer Use connector to the expert's default MCP servers, creating
the connector instance the first time. The model then gets the upstream tools
(``get_app_state``, ``click``, ``type_text`` …) with screenshots as images.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import TYPE_CHECKING, Any

from octop.infra.agents.builtin_skills import effective_skills_disabled
from octop.infra.connectors.catalog import get_catalog_entry
from octop.infra.control.computer_use import COMPUTER_USE_CONNECTOR_KIND, COMPUTER_USE_SKILL

if TYPE_CHECKING:
    from octop.infra.agents.manager import AgentManager

_SERVER_PREFIX = f"{COMPUTER_USE_CONNECTOR_KIND}__"


@dataclass
class AgentComputerUse:
    enabled: bool
    skill_enabled: bool
    connector: str | None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _is_computer_use_server(name: str) -> bool:
    return name.startswith(_SERVER_PREFIX)


def agent_computer_use(registry: AgentManager, agent_id: str) -> AgentComputerUse:
    skill_enabled = COMPUTER_USE_SKILL not in effective_skills_disabled(
        registry.get_config(agent_id)
    )
    attached = [n for n in registry.default_mcp_servers(agent_id) if _is_computer_use_server(n)]
    connector = attached[0] if attached else None
    return AgentComputerUse(
        enabled=skill_enabled and connector is not None,
        skill_enabled=skill_enabled,
        connector=connector,
    )


async def set_agent_computer_use(
    registry: AgentManager,
    agent_id: str,
    *,
    user_id: int,
    enabled: bool,
    locale: str = "en",
) -> AgentComputerUse:
    """Turn computer use on or off for *agent_id*; *user_id* owns the connector."""
    servers = [n for n in registry.default_mcp_servers(agent_id) if not _is_computer_use_server(n)]
    if enabled:
        entry = get_catalog_entry(COMPUTER_USE_CONNECTOR_KIND)
        assert entry is not None
        row, created = registry.connector_service.ensure_catalog_instance(
            user_id,
            COMPUTER_USE_CONNECTOR_KIND,
            display_name=entry.name.resolve(locale),
            description=entry.description.resolve(locale),
        )
        if created:
            # Running experts load the new stdio server before the next turn.
            await registry.reload_connectors_for_user(user_id)
        servers.append(row.mcp_server_name)
    registry.persist_mcp_servers(agent_id, servers)

    disabled = effective_skills_disabled(registry.get_config(agent_id))
    if enabled:
        disabled.discard(COMPUTER_USE_SKILL)
    else:
        disabled.add(COMPUTER_USE_SKILL)
    await registry.persist_skills_disabled(agent_id, disabled)
    return agent_computer_use(registry, agent_id)


__all__ = ["AgentComputerUse", "agent_computer_use", "set_agent_computer_use"]
