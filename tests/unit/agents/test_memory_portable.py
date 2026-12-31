"""Portable pack for PostgreSQL-backed agents.

Regression coverage for issue #3746: a PostgreSQL memory backend previously
returned HTTP 501 from ``/memory/portable/pack``. The pack endpoint now exports
only the agent's namespace through the backend-agnostic ``export_namespace``
API and assembles the same ``.hmpkg`` container ``adopt()`` expects.
"""

from __future__ import annotations

import asyncio
import dataclasses
import json
import zipfile
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from octop.api.routers import memory_portable
from octop.infra.agents.memory.portable import pack_memory_to_hmpkg
from octop.infra.errors import OctopError


@dataclasses.dataclass
class _FakeRawEvent:
    id: str


class _FakeMemory:
    """Minimal ``Memory`` surface used by ``export_namespace``."""

    def __init__(self, namespace: str, *, raw_events: list[Any] | None = None) -> None:
        self.namespace = namespace
        self._raw_events = raw_events or []
        self._backend = object()  # not sqlite/postgres → no thread_active_entities

    def get_meta(self, key: str) -> str | None:
        return "7" if key == "schema_version" else None

    def list_raw(self, *, limit: int) -> list[Any]:
        return self._raw_events

    def list_candidates(self, *, limit: int) -> list[Any]:
        return []

    def list_atoms(self, *, include_deprecated: bool, limit: int) -> list[Any]:
        return []

    def list_entities(self, *, limit: int) -> list[Any]:
        return []

    def list_aliases(self, *, limit: int) -> list[Any]:
        return []

    def get_entity_page(self, entity_id: str) -> Any:
        return None

    def list_journal(self, *, limit: int) -> list[Any]:
        return []


def test_pack_memory_to_hmpkg_exports_only_namespace(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    memory = _FakeMemory("agent_main", raw_events=[_FakeRawEvent("r1")])
    out = tmp_path / "main.hmpkg"

    summary = pack_memory_to_hmpkg(memory, out, agent_name="main")

    assert out.exists()
    assert summary.total_rows == 1
    assert summary.source_namespace == "agent_main"
    with zipfile.ZipFile(out) as zf:
        assert set(zf.namelist()) == {"manifest.json", "data.jsonl.gz"}
        manifest = json.loads(zf.read("manifest.json"))
    assert manifest["source_namespace"] == "agent_main"
    assert manifest["agent_name"] == "main"
    assert manifest["total_rows"] == 1
    assert manifest["schema_version"] == 7
    # Only this namespace is exported; no DSN/credentials leak into the manifest.
    assert manifest["source_db_path"] is None
    assert "dsn" not in json.dumps(manifest).lower()


def test_pack_memory_to_hmpkg_rejects_empty_namespace(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    memory = _FakeMemory("agent_empty")
    out = tmp_path / "empty.hmpkg"

    with pytest.raises(ValueError, match="nothing to migrate"):
        pack_memory_to_hmpkg(memory, out, agent_name="empty")
    assert not out.exists()


def test_pack_endpoint_uses_export_path_for_postgres(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(memory_portable, "require_agent_owner_row", lambda *a, **k: None)
    monkeypatch.setattr(memory_portable, "resolve_agent_workspace_dir", lambda *a, **k: tmp_path)
    monkeypatch.setattr(memory_portable, "_agent_config_dict", lambda *a, **k: {})
    monkeypatch.setattr(
        memory_portable,
        "open_memory_kwargs",
        lambda **kwargs: ("agent_main", "postgres", {"dsn": "postgresql://u:p@db/octop"}),
    )

    seen: dict[str, Any] = {}

    def fake_pack_postgres_memory(
        *, namespace: str, backend_config: dict[str, Any], agent_name: str, out: Path
    ) -> Any:
        seen.update(namespace=namespace, backend_config=backend_config, agent_name=agent_name)
        with zipfile.ZipFile(out, "w") as zf:
            zf.writestr("manifest.json", "{}")
            zf.writestr("data.jsonl.gz", b"")
        from octop_memory.operations.migration.portable.models import PackSummary

        return PackSummary(
            source_namespace=namespace, out_path=str(out), total_rows=5, file_size_bytes=1
        )

    import octop.infra.agents.memory.portable as portable_module

    monkeypatch.setattr(portable_module, "pack_postgres_memory", fake_pack_postgres_memory)

    response = asyncio.run(
        memory_portable.pack_agent_memory(
            agent_id="main",
            user=object(),
            server=SimpleNamespace(services=SimpleNamespace(config=object())),
            as_user=None,
        )
    )

    assert response.headers["x-pack-summary"] == "5"
    assert seen == {
        "namespace": "agent_main",
        "backend_config": {"dsn": "postgresql://u:p@db/octop"},
        "agent_name": "main",
    }

    async def _drain() -> bytes:
        chunks = []
        async for chunk in response.body_iterator:
            chunks.append(chunk)
        return b"".join(chunks)

    body = asyncio.run(_drain())
    assert body.startswith(b"PK")  # still a zip container


def test_pack_endpoint_postgres_empty_is_400(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(memory_portable, "require_agent_owner_row", lambda *a, **k: None)
    monkeypatch.setattr(memory_portable, "resolve_agent_workspace_dir", lambda *a, **k: tmp_path)
    monkeypatch.setattr(memory_portable, "_agent_config_dict", lambda *a, **k: {})
    monkeypatch.setattr(
        memory_portable,
        "open_memory_kwargs",
        lambda **kwargs: ("agent_main", "postgres", {"dsn": "postgresql://u:p@db/octop"}),
    )

    def fake_pack_postgres_memory(**kwargs: Any) -> Any:
        raise ValueError("nothing to migrate")

    import octop.infra.agents.memory.portable as portable_module

    monkeypatch.setattr(portable_module, "pack_postgres_memory", fake_pack_postgres_memory)

    with pytest.raises(OctopError) as exc:
        asyncio.run(
            memory_portable.pack_agent_memory(
                agent_id="main",
                user=object(),
                server=SimpleNamespace(services=SimpleNamespace(config=object())),
                as_user=None,
            )
        )
    assert exc.value.status == 400


def test_hmpkg_export_roundtrips_through_adopt(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from octop_memory.core import Memory
    from octop_memory.operations.migration.portable import adopt

    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))

    source = Memory(
        namespace="agent_main",
        backend="sqlite",
        backend_config={"db_path": str(tmp_path / "source.sqlite")},
    )
    try:
        source.add_raw("remember: user likes tea", event_type="user_message")
        out = tmp_path / "main.hmpkg"
        summary = pack_memory_to_hmpkg(source, out, agent_name="main")
    finally:
        source.close()

    assert summary.total_rows >= 1

    result = adopt(out, "agent", target_namespace="agent_main")
    assert result.applied == summary.total_rows
    assert result.errors == []

    target = Memory(
        namespace="agent_main",
        backend="sqlite",
        backend_config={"db_path": result.target_db_path},
    )
    try:
        assert len(target.list_raw(limit=10**9)) == 1
    finally:
        target.close()
