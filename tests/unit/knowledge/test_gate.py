"""Unit tests for the knowledge-base capability gate."""

from __future__ import annotations

import logging
from pathlib import Path
from types import SimpleNamespace

import pytest

from octop import __version__
from octop.infra.agents.providers import onnx_service
from octop.infra.knowledge import gate


@pytest.fixture
def embedding_cache():
    onnx_service._reset_embedding_cache()
    yield
    onnx_service._reset_embedding_cache()


@pytest.mark.usefixtures("embedding_cache")
def test_embedding_probe_refreshes_on_install_and_purge(monkeypatch: pytest.MonkeyPatch) -> None:
    probes = []
    installed = False

    def probe():
        probes.append(installed)
        return installed

    def install(_spec, *, is_satisfied, import_modules):
        nonlocal installed
        assert not is_satisfied()
        installed = True
        assert is_satisfied()
        return "installed"

    monkeypatch.setattr(onnx_service, "_probe_embedding_deps", probe)
    monkeypatch.setattr(onnx_service, "install_packages", install)
    monkeypatch.setattr(onnx_service, "purge_import_cache", lambda _names: None)
    for _ in range(2):
        assert not gate.get_capability({}.get)["checks"]["deps_available"]
    assert probes == [False]
    assert onnx_service.ensure_local_embedding_deps(allow_install=True) == "installed"
    assert gate.local_embedding_deps_available()
    assert probes == [False, False, True, True]
    installed = False
    onnx_service._purge_failed_imports()
    assert not gate.local_embedding_deps_available()


@pytest.mark.usefixtures("embedding_cache")
def test_weight_scan_cache_tracks_home_expiry_and_downloads(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    model = onnx_service.ONNX_PRESET_MODEL_IDS[0]
    now = 0
    monkeypatch.setattr(onnx_service, "time", SimpleNamespace(monotonic=lambda: now))
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    scans = []
    rglob = Path.rglob

    def record(path, pattern):
        scans.append(path)
        return rglob(path, pattern)

    monkeypatch.setattr(Path, "rglob", record)
    assert not gate.is_model_downloaded(model)
    snapshot = onnx_service.model_cache_dir(model) / "snapshots" / "abc" / "onnx"
    snapshot.mkdir(parents=True)
    weight = snapshot / "text_model.onnx"
    weight.write_bytes(b"weights")
    # Model activation can follow a catalog lookup immediately, without a marker.
    assert gate.is_model_downloaded(model)
    weight.unlink()
    assert not gate.is_model_downloaded(model)
    assert not gate.is_model_downloaded(model)
    assert len(scans) == 1
    weight = snapshot / "model_optimized.onnx"
    weight.write_bytes(b"weights")
    onnx_service.mark_model_downloaded(model)
    assert gate.is_model_downloaded(model)
    assert gate.is_model_downloaded(model)
    assert len(scans) == 2
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path / "other"))
    assert not gate.is_model_downloaded(model)
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    weight.unlink()
    assert not gate.is_model_downloaded(model)
    (snapshot / "different.onnx").write_bytes(b"weights")
    now += 6
    assert gate.is_model_downloaded(model)
    assert onnx_service.delete_downloaded_model(model)
    assert not gate.is_model_downloaded(model)


def test_capability_is_disabled_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(gate, "local_embedding_deps_available", lambda: True)
    monkeypatch.setattr(gate, "is_model_downloaded", lambda _model: True)

    capability = gate.get_capability(lambda _key: None)

    assert capability["feature_enabled"] is False
    assert capability["selected_model"] == ""
    assert capability["prerequisites_ok"] is False
    assert capability["usable"] is False
    assert capability["checks"] == {
        "model_selected": False,
        "model_downloaded": False,
        "deps_available": True,
        "provider_ready": False,
    }


def test_enabled_capability_uses_selected_model_not_onnx_service(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    model = "BAAI/bge-small-zh-v1.5"
    monkeypatch.setattr(
        gate,
        "embedding_prerequisites_ok_for_model",
        lambda candidate: candidate == model,
    )
    monkeypatch.setattr(gate, "is_model_downloaded", lambda candidate: candidate == model)
    monkeypatch.setattr(gate, "local_embedding_deps_available", lambda: True)

    values = {
        "knowledge_bases_enabled": "true",
        "knowledge_embedding_model": model,
        "onnx_local_service": '{"enabled": false}',
    }
    capability = gate.get_capability(values.get)

    assert capability["feature_enabled"] is True
    assert capability["selected_model"] == model
    assert capability["prerequisites_ok"] is True
    assert capability["usable"] is True


def test_enabling_requires_model_and_persists_verified_selection(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    values: dict[str, str] = {}
    model = "BAAI/bge-small-zh-v1.5"
    monkeypatch.setattr(
        gate,
        "require_embedding_prerequisites_for_model",
        lambda candidate: candidate.strip(),
    )

    with pytest.raises(ValueError, match="requires an embedding model"):
        gate.set_feature_enabled(values.get, values.__setitem__, enabled=True, model=None)

    gate.set_feature_enabled(values.get, values.__setitem__, enabled=True, model=model)

    assert values == {
        "knowledge_bases_enabled": "true",
        "knowledge_embedding_backend": "onnx",
        "knowledge_embedding_model": model,
        "knowledge_embedding_provider_id": "",
    }


def test_assert_knowledge_usable_distinguishes_disabled_from_prerequisites(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(gate, "embedding_prerequisites_ok_for_model", lambda _model: False)
    with pytest.raises(RuntimeError, match="disabled"):
        gate.assert_knowledge_usable(lambda _key: None)

    settings = {
        "knowledge_bases_enabled": "true",
        "knowledge_embedding_model": "BAAI/bge-small-zh-v1.5",
    }
    with pytest.raises(RuntimeError, match="prerequisites"):
        gate.assert_knowledge_usable(settings.get)


@pytest.mark.parametrize("model_enabled", [True, False])
def test_remote_capability_requires_enabled_embedding_provider(
    monkeypatch: pytest.MonkeyPatch,
    model_enabled: bool,
) -> None:
    provider = type(
        "Provider",
        (),
        {
            "enabled": True,
            "api_key": "key",
            "base_url": "https://example.test/v1",
            "name": "Remote",
            "get_models": lambda self: [{"id": "embed-1", "enabled": model_enabled}],
        },
    )()
    monkeypatch.setattr(gate, "_provider_for_settings", lambda _repo, _id: provider)

    values = {
        "knowledge_bases_enabled": "true",
        "knowledge_embedding_backend": "remote",
        "knowledge_embedding_model": "embed-1",
        "knowledge_embedding_provider_id": "7",
    }
    capability = gate.get_capability(values.get)

    assert capability["backend"] == "remote"
    assert capability["provider_id"] == "7"
    assert capability["prerequisites_ok"] is model_enabled
    assert capability["checks"]["provider_ready"] is model_enabled


@pytest.mark.parametrize("in_container", [True, False])
def test_warns_when_enabled_local_embedding_deps_are_missing(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    in_container: bool,
) -> None:
    monkeypatch.setenv("OCTOP_IN_CONTAINER", "1" if in_container else "0")
    monkeypatch.setattr(gate, "local_embedding_deps_available", lambda: False)
    monkeypatch.setattr(gate, "is_model_downloaded", lambda _model: True)
    monkeypatch.setattr(gate, "embedding_prerequisites_ok_for_model", lambda _model: False)
    values = {
        "knowledge_bases_enabled": "true",
        "knowledge_embedding_backend": "onnx",
        "knowledge_embedding_model": "BAAI/bge-small-zh-v1.5",
    }

    with caplog.at_level(logging.WARNING):
        gate.warn_if_local_embedding_deps_missing(values.get)

    assert "local-embedding" in caplog.text
    assert (f"octop:{__version__}-full" in caplog.text) is in_container


def test_skips_embedding_dep_warning_when_runtime_is_present_or_unused(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    monkeypatch.setattr(gate, "local_embedding_deps_available", lambda: True)
    monkeypatch.setattr(gate, "is_model_downloaded", lambda _model: True)
    monkeypatch.setattr(gate, "embedding_prerequisites_ok_for_model", lambda _model: True)
    enabled = {
        "knowledge_bases_enabled": "true",
        "knowledge_embedding_backend": "onnx",
        "knowledge_embedding_model": "BAAI/bge-small-zh-v1.5",
    }
    disabled = {"knowledge_bases_enabled": "false", "knowledge_embedding_backend": "onnx"}
    remote = {
        "knowledge_bases_enabled": "true",
        "knowledge_embedding_backend": "remote",
        "knowledge_embedding_model": "embed-1",
    }

    with caplog.at_level(logging.WARNING):
        gate.warn_if_local_embedding_deps_missing(enabled.get)
        gate.warn_if_local_embedding_deps_missing(disabled.get)
        monkeypatch.setattr(gate, "local_embedding_deps_available", lambda: False)
        gate.warn_if_local_embedding_deps_missing(remote.get)

    assert caplog.records == []


def test_remote_embedding_error_names_disabled_model() -> None:
    from types import SimpleNamespace

    provider = SimpleNamespace(
        name="SiliconFlow",
        enabled=True,
        api_key="sk-test",
        base_url="https://api.siliconflow.cn/v1",
        get_models=lambda: [{"id": "Pro/BAAI/bge-m3", "task": "embedding", "enabled": False}],
    )
    provider_repo = SimpleNamespace(get=lambda _pid: provider)
    values: dict[str, str] = {}

    with pytest.raises(ValueError, match="Pro/BAAI/bge-m3.*SiliconFlow.*disabled"):
        gate.set_feature_enabled(
            values.get,
            values.__setitem__,
            enabled=True,
            backend="remote",
            model="Pro/BAAI/bge-m3",
            provider_id="1",
            provider_repo=provider_repo,
        )
    assert values == {}
