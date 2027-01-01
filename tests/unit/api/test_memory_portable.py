"""Unit tests for PostgreSQL portable memory export and refusal errors."""

from __future__ import annotations

import gzip
import io
import json
import zipfile
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from octop.api.routers import memory_portable
from octop.infra.errors import ErrorCode, OctopError


def _fake_server(tmp_path: Path, cfg: dict[str, Any]) -> Any:
    row = SimpleNamespace(agent_id="pg1", user_id=1, config_json=json.dumps(cfg))
    return SimpleNamespace(
        services=SimpleNamespace(
            agent_repo=SimpleNamespace(get=lambda _aid: row),
            config=SimpleNamespace(database=SimpleNamespace(is_postgresql=False)),
        )
    )


def _install_fake_memory(
    monkeypatch: pytest.MonkeyPatch,
    *,
    export_rows: int = 3,
    with_pack_memory: bool = False,
) -> dict[str, Any]:
    recorded: dict[str, Any] = {}

    class _FakeMemory:
        def __init__(self, *, namespace: str, backend: str, backend_config: Any) -> None:
            recorded["init"] = (namespace, backend, backend_config)
            self.namespace = namespace

        def close(self) -> None:
            recorded["closed"] = True

    def _fake_export(memory: Any, out_path: Path, *, gzip_compress: bool = False) -> Any:
        recorded["export_ns"] = memory.namespace
        recorded["gzip"] = gzip_compress
        payload = b'{"v":1,"table":"raw_events","data":{"id":"e1"}}\n'
        out_path.write_bytes(gzip.compress(payload) if gzip_compress else payload)
        return SimpleNamespace(total_rows=export_rows, counts={"raw_events": export_rows})

    import octop_memory.core as core_mod
    import octop_memory.operations.migration.export as export_mod
    import octop_memory.operations.migration.portable as portable_mod

    monkeypatch.setattr(core_mod, "Memory", _FakeMemory)
    monkeypatch.setattr(export_mod, "export_namespace", _fake_export)

    if with_pack_memory:

        def _fake_pack_memory(
            memory: Any,
            *,
            out: Path,
            host_kind: str,
            agent_name: str,
            source_label: str,
        ) -> Any:
            recorded["pack_memory"] = (memory.namespace, host_kind, agent_name, source_label)
            with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.writestr(
                    "manifest.json",
                    json.dumps(
                        {"source_namespace": memory.namespace, "source_db_path": source_label}
                    ),
                )
                zf.writestr("data.jsonl.gz", gzip.compress(b"{}\n"))
            return SimpleNamespace(total_rows=export_rows)

        monkeypatch.setattr(portable_mod, "pack_memory", _fake_pack_memory, raising=False)
    else:
        monkeypatch.delattr(portable_mod, "pack_memory", raising=False)

    return recorded


@pytest.mark.asyncio
async def test_pack_postgres_fallback_omits_dsn_and_sets_namespace(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    secret_dsn = "postgresql://secret_user:top_secret_pw@db.internal:5432/octop"
    server = _fake_server(
        tmp_path, {"memory": {"backend": {"type": "postgres", "dsn": secret_dsn}}}
    )
    recorded = _install_fake_memory(monkeypatch, export_rows=5, with_pack_memory=False)
    monkeypatch.setattr(memory_portable, "require_agent_owner_row", lambda *_a, **_kw: None)
    monkeypatch.setattr(memory_portable, "resolve_agent_workspace_dir", lambda *_a, **_kw: tmp_path)

    resp = await memory_portable.pack_agent_memory(
        "pg1",
        user=SimpleNamespace(id=1, is_admin=True),
        server=server,
        as_user=None,
    )
    assert resp.status_code == 200
    assert resp.headers["x-pack-summary"] == "5"
    body = b"".join([chunk async for chunk in resp.body_iterator])  # type: ignore[union-attr]
    with zipfile.ZipFile(io.BytesIO(body), "r") as zf:
        assert set(zf.namelist()) == {"manifest.json", "data.jsonl.gz"}
        manifest_text = zf.read("manifest.json").decode("utf-8")
        manifest = json.loads(manifest_text)
    assert manifest["source_namespace"] == "agent_pg1"
    assert manifest["source_db_path"] == ""
    assert "secret_user" not in manifest_text
    assert "top_secret_pw" not in manifest_text
    assert "db.internal" not in manifest_text
    assert recorded["init"] == ("agent_pg1", "postgres", {"dsn": secret_dsn})
    assert recorded["closed"] is True


@pytest.mark.asyncio
async def test_pack_postgres_prefers_pack_memory_when_available(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    secret_dsn = "postgresql://user:pass@localhost:5432/octop"
    server = _fake_server(
        tmp_path, {"memory": {"backend": {"type": "postgres", "dsn": secret_dsn}}}
    )
    recorded = _install_fake_memory(monkeypatch, export_rows=2, with_pack_memory=True)
    monkeypatch.setattr(memory_portable, "require_agent_owner_row", lambda *_a, **_kw: None)
    monkeypatch.setattr(memory_portable, "resolve_agent_workspace_dir", lambda *_a, **_kw: tmp_path)

    resp = await memory_portable.pack_agent_memory(
        "pg1",
        user=SimpleNamespace(id=1, is_admin=True),
        server=server,
        as_user=None,
    )
    assert resp.status_code == 200
    _ = b"".join([chunk async for chunk in resp.body_iterator])  # type: ignore[union-attr]
    assert recorded["pack_memory"] == ("agent_pg1", "agent", "pg1", "")
    assert recorded["closed"] is True


@pytest.mark.asyncio
async def test_pack_postgres_empty_namespace_returns_400(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    secret_dsn = "postgresql://user:pass@localhost:5432/octop"
    server = _fake_server(
        tmp_path, {"memory": {"backend": {"type": "postgres", "dsn": secret_dsn}}}
    )
    _install_fake_memory(monkeypatch, export_rows=0, with_pack_memory=False)
    monkeypatch.setattr(memory_portable, "require_agent_owner_row", lambda *_a, **_kw: None)
    monkeypatch.setattr(memory_portable, "resolve_agent_workspace_dir", lambda *_a, **_kw: tmp_path)

    with pytest.raises(OctopError) as ei:
        await memory_portable.pack_agent_memory(
            "pg1",
            user=SimpleNamespace(id=1, is_admin=True),
            server=server,
            as_user=None,
        )
    assert ei.value.status == 400


def test_refuse_postgres_portable_uses_unsupported_error_code(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    secret_dsn = "postgresql://user:pass@localhost:5432/octop"
    server = _fake_server(
        tmp_path, {"memory": {"backend": {"type": "postgres", "dsn": secret_dsn}}}
    )
    monkeypatch.setattr(memory_portable, "resolve_agent_workspace_dir", lambda *_a, **_kw: tmp_path)

    with pytest.raises(OctopError) as ei:
        memory_portable._refuse_postgres_portable(server, "pg1")
    assert ei.value.status == 501
    assert ei.value.code is ErrorCode.WORKSPACE_OP_UNSUPPORTED
