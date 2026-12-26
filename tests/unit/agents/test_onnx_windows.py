"""Windows embedding probes must not load native extensions in the server."""

from __future__ import annotations

import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest

from octop.infra.agents.providers import onnx_catalog, onnx_service, onnx_windows
from octop.infra.knowledge import gate


@pytest.fixture(autouse=True)
def windows_runtime(monkeypatch, tmp_path):
    monkeypatch.setattr(onnx_windows, "_WINDOWS", True)
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.setenv("PYTHONPATH", str(tmp_path))
    monkeypatch.setitem(sys.modules, "fastembed", None)
    onnx_service._reset_embedding_cache()
    yield
    onnx_service._reset_embedding_cache()


def test_abrupt_child_exit_keeps_catalog_and_remote_embeddings_available(tmp_path, monkeypatch):
    # Only the child sees this module. Exiting without raising a Python exception
    # models a fatal DLL initialization error without generating a crash dump.
    (tmp_path / "fastembed.py").write_text(
        "import os\n"
        "with open(__file__ + '.calls', 'a') as calls:\n"
        "    calls.write('x')\n"
        "os._exit(86)\n"
    )
    monkeypatch.setattr(onnx_service, "install_packages", lambda *a, **kw: pytest.fail("pip"))
    model = onnx_catalog.ONNX_PRESET_MODEL_IDS[0]
    settings = {"knowledge_bases_enabled": "true", "knowledge_embedding_model": model}
    with ThreadPoolExecutor(max_workers=4) as pool:
        readers = [
            onnx_catalog.list_onnx_catalog_models,
            onnx_service.local_embedding_deps_available,
        ]
        results = list(pool.map(lambda read: read(), readers * 3))
    assert all(any(row["id"] == model for row in catalog) for catalog in results[::2])
    assert not any(results[1::2])
    assert not gate.get_capability(settings.get)["usable"]
    assert not onnx_catalog.get_onnx_model_meta(model)["supported"]
    with pytest.raises(RuntimeError, match="Visual C[+][+]"):
        onnx_service.ensure_local_embedding_deps(allow_install=True)
    with pytest.raises(RuntimeError, match="exit code 86"):
        onnx_service.embed_texts(model, ["hello"])
    settings.update(knowledge_embedding_backend="remote", knowledge_embedding_provider_id="1")
    monkeypatch.setattr(gate, "_remote_ready", lambda *_args: True)
    assert gate.get_capability(settings.get)["usable"]
    assert (tmp_path / "fastembed.py.calls").read_text() == "x"


def test_install_rechecks_windows_probe_and_restores_dynamic_catalog(tmp_path, monkeypatch):
    (tmp_path / "fastembed.py").write_text(
        "from pathlib import Path\n"
        "from types import SimpleNamespace\n"
        "if not Path(__file__ + '.installed').exists():\n"
        "    raise ModuleNotFoundError('not installed')\n"
        "class TextEmbedding:\n"
        "    @staticmethod\n"
        "    def list_supported_models():\n"
        "        return [dict(model='test/model', size_in_GB=1.5, sources=SimpleNamespace(hf='test/repo'))]\n"
    )

    def install(_spec, *, is_satisfied, import_modules):
        assert not is_satisfied()
        (tmp_path / "fastembed.py.installed").touch()
        assert is_satisfied()
        return "installed"

    monkeypatch.setattr(onnx_service, "install_packages", install)
    assert not onnx_service.local_embedding_deps_available()
    assert onnx_service.ensure_local_embedding_deps(allow_install=True) == "installed"
    assert onnx_service.local_embedding_deps_available()
    assert onnx_catalog.get_onnx_model_meta("test/model") == {
        "id": "test/model",
        "size_gb": 1.5,
        "hf_source": "test/repo",
        "supported": True,
    }


@pytest.mark.parametrize("failure", [OSError(), subprocess.TimeoutExpired("python", 20)])
def test_unavailable_probe_process_disables_local_runtime(monkeypatch, failure):
    def fail(_cmd, *, timeout):
        assert timeout > 0
        raise failure

    monkeypatch.setattr(onnx_windows, "run_subprocess_safe", fail)
    assert not onnx_service.local_embedding_deps_available()
    assert onnx_catalog.list_onnx_catalog_models()
    with pytest.raises(RuntimeError, match="onnxruntime"):
        onnx_service.require_local_embedding_deps()


def test_non_windows_keeps_in_process_catalog(monkeypatch):
    monkeypatch.setattr(onnx_windows, "_WINDOWS", False)
    monkeypatch.setattr(onnx_windows, "run_subprocess_safe", lambda *a, **kw: pytest.fail("child"))
    embedding = SimpleNamespace(list_supported_models=lambda: [{"model": "local/model"}])
    monkeypatch.setitem(sys.modules, "fastembed", SimpleNamespace(TextEmbedding=embedding))
    assert onnx_service.local_embedding_deps_available()
    assert onnx_catalog.get_onnx_model_meta("local/model")["supported"]
