"""Unit tests for storage backend probes."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import pytest

from octop.infra.backend.probe import _docker_probe_spec, probe_storage_backend
from octop.infra.db.repos.backends import BackendRow


def _row(**kwargs: object) -> BackendRow:
    base = {
        "id": 1,
        "name": "test",
        "kind": "cos",
        "endpoint": None,
        "access_key": None,
        "secret_key": None,
        "bucket": None,
        "region": None,
        "config_json": None,
        "note": None,
        "enabled": 1,
        "created_at": 0,
        "updated_at": 0,
    }
    base.update(kwargs)
    return BackendRow(**base)  # type: ignore[arg-type]


def test_object_storage_missing_fields() -> None:
    result = probe_storage_backend(_row(kind="cos"))
    assert result["ok"] is False
    assert "incomplete" in result["message"]


def test_filesystem_missing_root(tmp_path: Path) -> None:
    result = probe_storage_backend(_row(kind="filesystem", config_json="{}"))
    assert result["ok"] is False

    existing = tmp_path / "data"
    existing.mkdir()
    result = probe_storage_backend(
        _row(kind="filesystem", config_json=json.dumps({"root_dir": str(existing)})),
    )
    assert result["ok"] is True
    assert result.get("message_key") == "probe_roundtrip_ok"


def test_cubesandbox_probe_checks_command_and_files_and_destroys(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop_harness.backends import cube_sandbox

    sandbox = MagicMock()
    sandbox.upload_files.return_value = [MagicMock(error=None)]
    sandbox.download_files.return_value = [MagicMock(error=None, content=b"")]
    sandbox.execute.return_value.exit_code = 0

    def upload(files: list[tuple[str, bytes]]) -> list[Any]:
        sandbox.download_files.return_value[0].content = files[0][1]
        return [MagicMock(error=None)]

    sandbox.upload_files.side_effect = upload
    create = MagicMock(return_value=sandbox)
    monkeypatch.setattr(cube_sandbox, "CubeSandbox", create)

    result = probe_storage_backend(_row(kind="cubesandbox", bucket="tpl-test"))
    assert result == {"ok": True, "message_key": "cubesandbox_probe_ok"}
    create.assert_called_once_with(template="tpl-test", timeout=120, command_timeout=15)
    probe_path = sandbox.upload_files.call_args.args[0][0][0]
    assert probe_path.startswith("/workspace/.octop-cube-probe-")
    assert sandbox.download_files.call_args.args[0] == [probe_path]
    assert probe_path in sandbox.execute.call_args.args[0]
    sandbox.execute.assert_called_once()
    sandbox.destroy.assert_called_once()
    sandbox.close.assert_called_once()


def test_cubesandbox_probe_passes_backend_connection(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop_harness.backends import cube_sandbox

    sandbox = MagicMock()
    sandbox.upload_files.return_value = [MagicMock(error=None)]
    sandbox.download_files.return_value = [MagicMock(error=None, content=b"")]
    sandbox.execute.return_value.exit_code = 0

    def upload(files: list[tuple[str, bytes]]) -> list[Any]:
        sandbox.download_files.return_value[0].content = files[0][1]
        return [MagicMock(error=None)]

    sandbox.upload_files.side_effect = upload
    create = MagicMock(return_value=sandbox)
    monkeypatch.setattr(cube_sandbox, "CubeSandbox", create)

    result = probe_storage_backend(
        _row(
            kind="cubesandbox",
            bucket="tpl-test",
            endpoint="http://127.0.0.1:3000",
            secret_key="e2b_000000",
        )
    )
    assert result == {"ok": True, "message_key": "cubesandbox_probe_ok"}
    create.assert_called_once_with(
        template="tpl-test",
        timeout=120,
        command_timeout=15,
        api_url="http://127.0.0.1:3000",
        api_key="e2b_000000",
    )


def test_docker_probe_spec_injects_test_ids() -> None:
    agent = _docker_probe_spec(_row(kind="docker", bucket="python:3.12-slim"))
    assert agent is not None
    assert agent["agent_id"] == "test"
    assert agent["sandbox_scope"] == "agent"

    user = _docker_probe_spec(
        _row(
            kind="docker",
            bucket="python:3.12-slim",
            config_json=json.dumps({"sandbox_scope": "user"}),
        )
    )
    assert user is not None
    assert user["username"] == "test"
    assert user["sandbox_scope"] == "user"

    fixed = _docker_probe_spec(
        _row(
            kind="docker",
            bucket="python:3.12-slim",
            config_json=json.dumps({"sandbox_scope": "fixed"}),
        )
    )
    assert fixed is not None
    assert fixed["sandbox_id"] == "test"


class _FakeWrite:
    error = None


class _FakeRead:
    error = None
    file_data = {"content": "octop-docker-probe"}


def test_docker_probe_roundtrip(monkeypatch: pytest.MonkeyPatch) -> None:
    import types

    docker_mod = types.SimpleNamespace()
    client = MagicMock()
    client.ping.return_value = True
    docker_mod.from_env = lambda: client
    monkeypatch.setitem(__import__("sys").modules, "docker", docker_mod)
    monkeypatch.setattr(
        "octop_harness.backends.docker_sandbox.ensure_docker_image",
        lambda image, client=None: False,
    )

    backend = MagicMock()
    backend.write.return_value = _FakeWrite()
    backend.read.return_value = _FakeRead()
    backend.execute.return_value = MagicMock(exit_code=0)
    backend.destroy = MagicMock()

    captured: dict[str, Any] = {}

    def _resolve(spec: dict[str, Any], workspace_dir: Any = None) -> Any:
        captured["spec"] = spec
        return backend

    monkeypatch.setattr("octop_harness.backends.resolve_backend", _resolve)

    result = probe_storage_backend(_row(kind="docker", bucket="python:3.12-slim"))
    assert result["ok"] is True
    assert result.get("message_key") == "docker_probe_roundtrip_ok"
    assert captured["spec"]["agent_id"] == "test"
    assert captured["spec"]["auto_remove"] is True
    backend.write.assert_called()
    backend.read.assert_called()
    backend.destroy.assert_called()


def test_docker_probe_user_scope_uses_test_username(monkeypatch: pytest.MonkeyPatch) -> None:
    import types

    docker_mod = types.SimpleNamespace()
    client = MagicMock()
    client.ping.return_value = True
    docker_mod.from_env = lambda: client
    monkeypatch.setitem(__import__("sys").modules, "docker", docker_mod)
    monkeypatch.setattr(
        "octop_harness.backends.docker_sandbox.ensure_docker_image",
        lambda image, client=None: True,
    )

    backend = MagicMock()
    backend.write.return_value = _FakeWrite()
    backend.read.return_value = _FakeRead()
    backend.destroy = MagicMock()
    captured: dict[str, Any] = {}

    def _resolve(spec: dict[str, Any], workspace_dir: Any = None) -> Any:
        captured["spec"] = spec
        return backend

    monkeypatch.setattr("octop_harness.backends.resolve_backend", _resolve)

    result = probe_storage_backend(
        _row(
            kind="docker",
            bucket="python:3.12-slim",
            config_json=json.dumps({"sandbox_scope": "user"}),
        )
    )
    assert result["ok"] is True
    assert captured["spec"]["username"] == "test"
    assert captured["spec"]["sandbox_scope"] == "user"


def test_opensandbox_probe_installs_and_closes(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.infra.backend import opensandbox_deps
    from octop.infra.backend import probe as probe_mod

    monkeypatch.setattr(
        opensandbox_deps, "ensure_opensandbox_deps", lambda allow_install=True: "ready"
    )
    monkeypatch.setattr(
        probe_mod,
        "probe_backend",
        lambda spec: {"ok": True, "message": "ok"},
    )

    result = probe_storage_backend(
        _row(
            kind="opensandbox",
            bucket="python:3.12",
            endpoint="localhost:8080",
            secret_key="sk",
        )
    )
    assert result["ok"] is True
    assert result.get("message_key") == "opensandbox_probe_ok"


def test_postgres_probe_delegates_to_harness(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.infra.backend import probe as probe_mod

    captured: dict[str, Any] = {}

    def _probe(spec: dict[str, Any]) -> dict[str, Any]:
        captured["spec"] = spec
        return {"ok": True, "message_key": "probe_roundtrip_ok"}

    monkeypatch.setattr(probe_mod, "probe_backend", _probe)
    result = probe_storage_backend(
        _row(
            kind="postgres",
            endpoint="localhost:5432",
            access_key="octop",
            secret_key="secret",
            bucket="octop",
        )
    )
    assert result["ok"] is True
    assert captured["spec"]["type"] == "postgres"
    assert captured["spec"]["host"] == "localhost"
    assert "connection_string" not in captured["spec"]


def test_postgres_probe_incomplete() -> None:
    result = probe_storage_backend(_row(kind="postgres"))
    assert result["ok"] is False
    assert "incomplete" in result["message"]


def test_opensandbox_probe_reports_install_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    from octop.infra.backend import opensandbox_deps

    def _boom(*, allow_install: bool = True) -> str:
        raise RuntimeError("Could not install optional Python components automatically.")

    monkeypatch.setattr(opensandbox_deps, "ensure_opensandbox_deps", _boom)
    result = probe_storage_backend(_row(kind="opensandbox", bucket="python:3.12"))
    assert result["ok"] is False
    assert "install" in result["message"].lower()


def test_e2b_compat_probe_checks_command_and_files_and_destroys(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop_harness.backends import e2b_compat_sandbox

    sandbox = MagicMock()
    sandbox.sandbox_workspace_dir = "/workspace"
    sandbox.upload_files.return_value = [MagicMock(error=None)]
    sandbox.download_files.return_value = [MagicMock(error=None, content=b"")]
    sandbox.execute.return_value.exit_code = 0

    def upload(files: list[tuple[str, bytes]]) -> list[Any]:
        sandbox.download_files.return_value[0].content = files[0][1]
        return [MagicMock(error=None)]

    sandbox.upload_files.side_effect = upload
    create = MagicMock(return_value=sandbox)
    monkeypatch.setattr(e2b_compat_sandbox, "E2BCompatSandbox", create)

    result = probe_storage_backend(
        _row(
            kind="e2b_compat",
            endpoint="https://api.example.com",
            secret_key="e2b_secret",
            bucket="tpl-custom",
            region="sbx.example.com",
        )
    )
    assert result == {"ok": True, "message_key": "e2b_compat_probe_ok"}
    create.assert_called_once_with(
        template="tpl-custom",
        workspace_dir="/workspace",
        lifecycle="ephemeral",
        timeout=120,
        command_timeout=15,
        api_url="https://api.example.com",
        api_key="e2b_secret",
        domain="sbx.example.com",
    )
    probe_path = sandbox.upload_files.call_args.args[0][0][0]
    assert probe_path.startswith("/workspace/.harness-probe-")
    assert sandbox.download_files.call_args.args[0] == [probe_path]
    assert probe_path in sandbox.execute.call_args.args[0]
    sandbox.execute.assert_called_once()
    sandbox.destroy.assert_called_once()
    sandbox.close.assert_called_once()


def test_e2b_compat_probe_reports_missing_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("E2B_API_URL", raising=False)
    monkeypatch.delenv("E2B_API_KEY", raising=False)
    monkeypatch.delenv("E2B_DOMAIN", raising=False)
    missing_env = probe_storage_backend(_row(kind="e2b_compat"))
    assert missing_env["ok"] is False
    assert "e2b_api_url" in missing_env["message"].lower()
