"""Per-expert computer use: skill + connector attached together."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from octop.infra.agents.builtin_skills import effective_skills_disabled, store_skills_disabled
from octop.infra.agents.computer_use import agent_computer_use, set_agent_computer_use


@dataclass
class _Row:
    instance_id: str
    mcp_server_name: str


@dataclass
class _Connectors:
    created: int = 0

    def ensure_catalog_instance(
        self, user_id: int, kind: str, *, display_name: str, description: str | None = None
    ) -> tuple[_Row, bool]:
        assert kind == "open-computer-use"
        self.created += 1
        return _Row("i1", "open-computer-use__i1"), self.created == 1


@dataclass
class _Registry:
    cfg: dict[str, Any] = field(default_factory=dict)
    servers: list[str] = field(default_factory=lambda: ["qcc__x"])
    connector_service: _Connectors = field(default_factory=_Connectors)
    reloads: list[int] = field(default_factory=list)

    def get_config(self, _agent_id: str) -> dict[str, Any]:
        return dict(self.cfg)

    def default_mcp_servers(self, _agent_id: str) -> list[str]:
        return list(self.servers)

    def persist_mcp_servers(self, _agent_id: str, servers: list[str]) -> None:
        self.servers = list(servers)

    async def persist_skills_disabled(self, _agent_id: str, disabled: set[str]) -> None:
        store_skills_disabled(self.cfg, disabled)

    async def reload_connectors_for_user(self, user_id: int) -> None:
        self.reloads.append(user_id)


async def test_toggle_on_and_off() -> None:
    reg = _Registry()
    assert not agent_computer_use(reg, "a").enabled  # type: ignore[arg-type]

    state = await set_agent_computer_use(reg, "a", user_id=7, enabled=True)  # type: ignore[arg-type]
    assert state.enabled and state.skill_enabled
    assert state.connector == "open-computer-use__i1"
    assert reg.servers == ["qcc__x", "open-computer-use__i1"]
    assert "open-computer-use" not in effective_skills_disabled(reg.cfg)
    assert reg.reloads == [7]  # new connector: running experts reload once

    # Turning it on again does not duplicate or reload.
    await set_agent_computer_use(reg, "a", user_id=7, enabled=True)  # type: ignore[arg-type]
    assert reg.servers == ["qcc__x", "open-computer-use__i1"]
    assert reg.reloads == [7]

    state = await set_agent_computer_use(reg, "a", user_id=7, enabled=False)  # type: ignore[arg-type]
    assert not state.enabled and not state.skill_enabled and state.connector is None
    assert reg.servers == ["qcc__x"]
    assert "open-computer-use" in effective_skills_disabled(reg.cfg)
