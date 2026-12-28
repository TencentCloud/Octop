"""Regression tests for runtime memory namespace disambiguation (#3782)."""

from __future__ import annotations

import asyncio
import sys
import types
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest


def _make_agent_row(
    agent_id: str,
    *,
    numeric_id: int,
    created_at: int,
    user_id: int,
    config_json: str = "{}",
) -> SimpleNamespace:
    return SimpleNamespace(
        id=numeric_id,
        agent_id=agent_id,
        created_at=created_at,
        user_id=user_id,
        config_json=config_json,
    )


def _install_fake_octop_memory(monkeypatch: pytest.MonkeyPatch, opened: list[dict[str, Any]]) -> None:
    class FakeMemory:
        def __init__(self, *, namespace: str, backend: str, backend_config: Any) -> None:
            self.namespace = namespace
            self.backend = backend
            self.backend_config = backend_config
            opened.append(
                {
                    "namespace": namespace,
                    "backend": backend,
                    "backend_config": backend_config,
                }
            )

    class FakeBridge:
        def __init__(self, memory: FakeMemory) -> None:
            self.memory = memory

        def handle(self, payload: dict[str, Any]) -> dict[str, Any]:
            return {"result": {"namespace": self.memory.namespace}}

    mod_root = types.ModuleType("octop_memory")
    mod_adapters = types.ModuleType("octop_memory.adapters")
    mod_bridge = types.ModuleType("octop_memory.adapters.bridge")
    mod_handlers = types.ModuleType("octop_memory.adapters.bridge.handlers")
    mod_core = types.ModuleType("octop_memory.core")

    mod_core.Memory = FakeMemory  # type: ignore[attr-defined]
    mod_handlers.Bridge = FakeBridge  # type: ignore[attr-defined]

    monkeypatch.setitem(sys.modules, "octop_memory", mod_root)
    monkeypatch.setitem(sys.modules, "octop_memory.adapters", mod_adapters)
    monkeypatch.setitem(sys.modules, "octop_memory.adapters.bridge", mod_bridge)
    monkeypatch.setitem(sys.modules, "octop_memory.adapters.bridge.handlers", mod_handlers)
    monkeypatch.setitem(sys.modules, "octop_memory.core", mod_core)


def _make_server(rows: list[SimpleNamespace]) -> SimpleNamespace:
    by_id = {row.agent_id: row for row in rows}
    agent_repo = SimpleNamespace(
        get=lambda agent_id: by_id.get(agent_id),
        list_all=lambda include_disabled=True: list(rows),
    )
    config = SimpleNamespace(database=SimpleNamespace(is_postgresql=False))
    return SimpleNamespace(
        services=SimpleNamespace(agent_repo=agent_repo, config=config),
        app_runtime=None,
    )


def test_memory_client_disambiguates_colliding_agent_namespaces_and_fingerprints(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.api.common import memory_client
    from octop.api.common import agent_workspace

    rows = [
        _make_agent_row("foo_bar", numeric_id=1, created_at=1000, user_id=10),
        _make_agent_row("Foo-Bar", numeric_id=2, created_at=2000, user_id=20),
    ]
    server = _make_server(rows)
    opened: list[dict[str, Any]] = []
    _install_fake_octop_memory(monkeypatch, opened)
    monkeypatch.setattr(
        agent_workspace,
        "resolve_agent_workspace_dir",
        lambda _server, agent_id: tmp_path / agent_id,
    )
    memory_client.invalidate_cached_memory()

    try:
        mem_a, _bridge_a = memory_client._open_memory_for_agent(server, "foo_bar")
        mem_b, _bridge_b = memory_client._open_memory_for_agent(server, "Foo-Bar")

        assert mem_a.namespace == "agent_foo_bar"
        assert mem_b.namespace == "agent_Foo-Bar_2"
        assert [entry["namespace"] for entry in opened] == [
            "agent_foo_bar",
            "agent_Foo-Bar_2",
        ]

        fp_a = memory_client._CACHE._entries["foo_bar"][2]
        fp_b = memory_client._CACHE._entries["Foo-Bar"][2]
        assert fp_a != fp_b
        assert fp_a.startswith("agent_foo_bar:")
        assert fp_b.startswith("agent_Foo-Bar_2:")
    finally:
        memory_client.invalidate_cached_memory()


def test_memory_portable_pack_uses_runtime_disambiguated_namespace(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop.api.routers import memory_portable

    rows = [
        _make_agent_row("foo_bar", numeric_id=1, created_at=1000, user_id=10),
        _make_agent_row("Foo-Bar", numeric_id=2, created_at=2000, user_id=20),
    ]
    server = _make_server(rows)
    packed_namespaces: list[str] = []

    class FakeSourceInfo:
        def __init__(
            self,
            *,
            host_kind: str,
            db_path: str,
            namespace: str,
            agent_name: str,
        ) -> None:
            self.host_kind = host_kind
            self.db_path = db_path
            self.namespace = namespace
            self.agent_name = agent_name

    def fake_pack(src: Any, *, out: Path) -> SimpleNamespace:
        packed_namespaces.append(src.namespace)
        out.write_bytes(b"fake-pack")
        return SimpleNamespace(total_rows=1)

    mod_root = types.ModuleType("octop_memory")
    mod_ops = types.ModuleType("octop_memory.operations")
    mod_mig = types.ModuleType("octop_memory.operations.migration")
    mod_portable = types.ModuleType("octop_memory.operations.migration.portable")
    mod_models = types.ModuleType("octop_memory.operations.migration.portable.models")
    mod_sources = types.ModuleType("octop_memory.operations.migration.portable.sources")

    mod_portable.pack = fake_pack  # type: ignore[attr-defined]
    mod_models.SourceInfo = FakeSourceInfo  # type: ignore[attr-defined]
    mod_sources._probe_db = lambda _db_path, _kind: []  # type: ignore[attr-defined]

    monkeypatch.setitem(sys.modules, "octop_memory", mod_root)
    monkeypatch.setitem(sys.modules, "octop_memory.operations", mod_ops)
    monkeypatch.setitem(sys.modules, "octop_memory.operations.migration", mod_mig)
    monkeypatch.setitem(sys.modules, "octop_memory.operations.migration.portable", mod_portable)
    monkeypatch.setitem(sys.modules, "octop_memory.operations.migration.portable.models", mod_models)
    monkeypatch.setitem(sys.modules, "octop_memory.operations.migration.portable.sources", mod_sources)

    monkeypatch.setattr(memory_portable, "require_agent_owner_row", lambda *args, **kwargs: None)
    monkeypatch.setattr(memory_portable, "_refuse_postgres_portable", lambda *args, **kwargs: None)
    monkeypatch.setattr(
        memory_portable,
        "resolve_agent_workspace_dir",
        lambda _server, agent_id: tmp_path / agent_id,
    )

    asyncio.run(memory_portable.pack_agent_memory("foo_bar", user=None, server=server, as_user=10))
    asyncio.run(memory_portable.pack_agent_memory("Foo-Bar", user=None, server=server, as_user=20))

    assert packed_namespaces == ["agent_foo_bar", "agent_Foo-Bar_2"]
