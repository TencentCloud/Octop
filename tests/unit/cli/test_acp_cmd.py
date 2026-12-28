"""Unit tests for inbound ``octop acp`` expert catalog helpers."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import click
import pytest

from octop.cli.commands.acp import (
    _ensure_running_harness,
    _load_acp_experts,
    _require_multi_expert_acp,
    _resolve_agent_ref,
    _resolve_default_agent_id,
)
from octop.infra.errors import ErrorCode, OctopError


class _Registry:
    def __init__(self, rows: list[Any], running: set[str]) -> None:
        self._rows = rows
        self._running = running

    def list_rows(self) -> list[Any]:
        return list(self._rows)

    def get_agent(self, agent_id: str) -> object:
        if agent_id not in self._running:
            raise OctopError(ErrorCode.AGENT_NOT_RUNNING, f"agent {agent_id!r} is not running")
        return object()


def test_resolve_default_agent_id_uses_explicit() -> None:
    rows = [SimpleNamespace(agent_id="explicit", name="Explicit", description="")]
    reg = _Registry(rows, set())
    assert _resolve_default_agent_id(reg, "explicit") == "explicit"


def test_resolve_default_agent_id_falls_back_to_first_row(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setattr(
        "octop.cli.support.state.load",
        lambda _path: SimpleNamespace(default_agent=None),
    )
    monkeypatch.setattr(
        "octop.cli.support.state.default_state_path",
        lambda: tmp_path / "cli_state.json",
    )
    rows = [SimpleNamespace(agent_id="a1"), SimpleNamespace(agent_id="a2")]
    reg = _Registry(rows, {"a1", "a2"})
    assert _resolve_default_agent_id(reg, None) == "a1"


def test_resolve_default_agent_id_errors_when_empty(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setattr(
        "octop.cli.support.state.load",
        lambda _path: SimpleNamespace(default_agent=None),
    )
    monkeypatch.setattr(
        "octop.cli.support.state.default_state_path",
        lambda: tmp_path / "cli_state.json",
    )
    with pytest.raises(click.ClickException, match="no agent found"):
        _resolve_default_agent_id(_Registry([], set()), None)


def test_resolve_agent_ref_accepts_id_or_name() -> None:
    rows = [
        SimpleNamespace(agent_id="Y92KN8", name="dev", description=""),
        SimpleNamespace(agent_id="OTHER1", name="Ops", description=""),
    ]
    reg = _Registry(rows, {"Y92KN8", "OTHER1"})
    assert _resolve_agent_ref(reg, "Y92KN8") == "Y92KN8"
    assert _resolve_agent_ref(reg, "dev") == "Y92KN8"
    assert _resolve_agent_ref(reg, "DEV") == "Y92KN8"


def test_resolve_agent_ref_ambiguous_name_errors() -> None:
    rows = [
        SimpleNamespace(agent_id="A1", name="Twin", description=""),
        SimpleNamespace(agent_id="A2", name="twin", description=""),
    ]
    with pytest.raises(click.ClickException, match="ambiguous"):
        _resolve_agent_ref(_Registry(rows, set()), "Twin")


def test_resolve_default_agent_id_resolves_name(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    monkeypatch.setattr(
        "octop.cli.support.state.load",
        lambda _path: SimpleNamespace(default_agent=None),
    )
    monkeypatch.setattr(
        "octop.cli.support.state.default_state_path",
        lambda: tmp_path / "cli_state.json",
    )
    rows = [SimpleNamespace(agent_id="Y92KN8", name="dev", description="")]
    reg = _Registry(rows, {"Y92KN8"})
    assert _resolve_default_agent_id(reg, "dev") == "Y92KN8"


def test_load_acp_experts_lists_all_and_puts_default_first(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    rows = [
        SimpleNamespace(agent_id="a1", name="Alpha", description="one"),
        SimpleNamespace(agent_id="a2", name="Beta", description="two"),
    ]

    class _Svc:
        class agent_repo:
            @staticmethod
            def list_all(*, include_disabled: bool = False) -> list[Any]:
                assert include_disabled is False
                return rows

    class _CM:
        def __enter__(self) -> _Svc:
            return _Svc()

        def __exit__(self, *args: object) -> None:
            return None

    monkeypatch.setattr("octop.cli.support.db.open_cli_services", lambda: _CM())
    monkeypatch.setattr(
        "octop.cli.support.state.load",
        lambda _path: SimpleNamespace(default_agent=None),
    )
    monkeypatch.setattr(
        "octop.cli.support.state.default_state_path",
        lambda: tmp_path / "cli_state.json",
    )

    default_id, experts = _load_acp_experts(None)
    assert default_id == "a1"
    assert [item.value for item in experts] == ["a1", "a2"]

    default_id, experts = _load_acp_experts("Beta")
    assert default_id == "a2"
    assert [item.value for item in experts] == ["a2", "a1"]
    assert experts[0].name == "Beta"


def test_load_acp_experts_only_lists_the_acting_users_agents(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    rows = [
        SimpleNamespace(agent_id="a1", name="Alpha", description="", user_id=1),
        SimpleNamespace(agent_id="b1", name="Beta", description="", user_id=2),
    ]

    class _Svc:
        class agent_repo:
            @staticmethod
            def list_all(*, include_disabled: bool = False) -> list[Any]:
                return rows

        class user_repo:
            @staticmethod
            def get_by_username(username: str) -> Any:
                return SimpleNamespace(id=2) if username == "bob" else None

    class _CM:
        def __enter__(self) -> _Svc:
            return _Svc()

        def __exit__(self, *args: object) -> None:
            return None

    monkeypatch.setattr("octop.cli.support.db.open_cli_services", lambda: _CM())
    monkeypatch.setattr(
        "octop.cli.support.state.default_state_path",
        lambda: tmp_path / "cli_state.json",
    )
    monkeypatch.setattr(
        "octop.cli.support.state.load",
        lambda _path: SimpleNamespace(default_agent=None, default_user="bob"),
    )
    default_id, experts = _load_acp_experts(None)
    assert default_id == "b1"
    assert [item.value for item in experts] == ["b1"]

    monkeypatch.setattr(
        "octop.cli.support.state.load",
        lambda _path: SimpleNamespace(default_agent=None, default_user="nobody"),
    )
    with pytest.raises(click.ClickException, match="user not found"):
        _load_acp_experts(None)


def test_session_store_is_passed_only_when_the_harness_accepts_it(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Any
) -> None:
    from octop.cli.commands.acp import _session_store_options

    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))

    async def _old(harness: Any = None, *, agent_id: str = "") -> None: ...

    async def _new(
        harness: Any = None, *, agent_id: str = "", session_store_dir: Any = None
    ) -> None: ...

    assert _session_store_options(_old) == {}
    assert _session_store_options(_new) == {"session_store_dir": tmp_path / "acp" / "sessions"}


@pytest.mark.asyncio
async def test_ensure_running_harness_starts_stopped_agent() -> None:
    rows = [SimpleNamespace(agent_id="ops", name="Ops", description="")]
    reg = _Registry(rows, set())
    started: list[str] = []

    async def _start(agent_id: str) -> None:
        started.append(agent_id)
        reg._running.add(agent_id)

    reg.start = _start  # type: ignore[method-assign]
    harness = await _ensure_running_harness(reg, "ops")
    assert harness is not None
    assert started == ["ops"]


@pytest.mark.asyncio
async def test_ensure_running_harness_does_not_restart_live_agent() -> None:
    rows = [SimpleNamespace(agent_id="ops", name="Ops", description="")]
    reg = _Registry(rows, {"ops"})
    started: list[str] = []

    async def _start(agent_id: str) -> None:
        started.append(agent_id)

    reg.start = _start  # type: ignore[method-assign]
    harness = await _ensure_running_harness(reg, "ops")
    assert harness is not None
    assert started == []


@pytest.mark.asyncio
async def test_ensure_running_harness_starts_once_when_called_together() -> None:
    rows = [SimpleNamespace(agent_id="ops", name="Ops", description="")]
    reg = _Registry(rows, set())
    started: list[str] = []
    entered = asyncio.Event()
    release = asyncio.Event()

    async def _start(agent_id: str) -> None:
        started.append(agent_id)
        entered.set()
        await release.wait()
        reg._running.add(agent_id)

    reg.start = _start  # type: ignore[method-assign]
    first = asyncio.create_task(_ensure_running_harness(reg, "ops"))
    second = asyncio.create_task(_ensure_running_harness(reg, "ops"))
    await entered.wait()
    for _ in range(50):
        if len(started) > 1:
            break
        await asyncio.sleep(0.01)
    assert started == ["ops"]
    release.set()
    harnesses = await asyncio.gather(first, second)
    assert harnesses[0] is not None and harnesses[1] is not None
    assert started == ["ops"]


def test_require_multi_expert_acp_rejects_legacy_harness() -> None:
    async def _legacy(harness: object, *, agent_id: str = "") -> None:
        return None

    with pytest.raises(click.ClickException, match="multi-expert"):
        _require_multi_expert_acp(_legacy)


def test_require_multi_expert_acp_accepts_current_signature() -> None:
    async def _current(
        harness: object,
        *,
        agent_id: str = "",
        experts: object = None,
        resolve_harness: object = None,
    ) -> None:
        return None

    _require_multi_expert_acp(_current)
