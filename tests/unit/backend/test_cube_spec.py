"""Tests for CubeSandbox named-backend connection helpers."""

from __future__ import annotations

from pathlib import Path

import pytest

from octop.infra.backend.cube_spec import (
    apply_cube_ssl_cert,
    cube_connection_from_row,
    overlay_named_cube_connection,
)
from octop.infra.db.repos.backends import BackendRow


def _row(**kwargs: object) -> BackendRow:
    base = {
        "id": 1,
        "name": "cube-local",
        "kind": "cubesandbox",
        "endpoint": "http://127.0.0.1:3000",
        "access_key": None,
        "secret_key": "e2b_000000",
        "bucket": "tpl-ready",
        "region": None,
        "config_json": '{"ssl_cert_file": "/etc/cube/rootCA.pem", "lock_dsn": "postgresql://lock"}',
        "note": None,
        "enabled": 1,
        "created_at": 0,
        "updated_at": 0,
    }
    base.update(kwargs)
    return BackendRow(**base)  # type: ignore[arg-type]


def test_cube_connection_from_row_reads_columns_and_config() -> None:
    assert cube_connection_from_row(_row()) == {
        "api_url": "http://127.0.0.1:3000",
        "api_key": "e2b_000000",
        "ssl_cert_file": "/etc/cube/rootCA.pem",
    }


def test_apply_cube_ssl_cert_sets_env_and_strips_key(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    cert = tmp_path / "rootCA.pem"
    cert.write_text("dummy-ca\n", encoding="utf-8")
    monkeypatch.delenv("SSL_CERT_FILE", raising=False)
    spec = apply_cube_ssl_cert(
        {"type": "cubesandbox", "template": "tpl", "ssl_cert_file": str(cert)}
    )
    assert spec == {"type": "cubesandbox", "template": "tpl"}
    import os

    assert os.environ["SSL_CERT_FILE"] == str(cert)


def test_apply_cube_ssl_cert_ignores_missing_file(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("SSL_CERT_FILE", raising=False)
    spec = apply_cube_ssl_cert(
        {
            "type": "cubesandbox",
            "template": "tpl",
            "ssl_cert_file": "/etc/cube/rootCA.pem",
        }
    )
    assert spec == {"type": "cubesandbox", "template": "tpl"}
    import os

    assert "SSL_CERT_FILE" not in os.environ


def test_overlay_named_cube_connection_uses_storage_row() -> None:
    class _Repo:
        def get_by_name(self, name: str) -> BackendRow | None:
            return _row() if name == "cube-local" else None

    prepared = overlay_named_cube_connection(
        {"type": "cubesandbox", "template": "tpl-ready", "octop_scope": "agent"},
        {"type": "named", "name": "cube-local"},
        _Repo(),
    )
    assert prepared["api_url"] == "http://127.0.0.1:3000"
    assert prepared["api_key"] == "e2b_000000"
    assert "lock_dsn" not in prepared
