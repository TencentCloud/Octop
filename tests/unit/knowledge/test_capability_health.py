"""Saved knowledge-base intent survives failures of the embedding runtime."""

import asyncio
import threading
from types import SimpleNamespace

import pytest

from octop.infra.agents.providers import onnx_service as onnx
from octop.infra.knowledge import gate


@pytest.mark.parametrize(
    ("enabled", "model", "deps", "downloaded", "ready", "status", "code"),
    [
        (False, "", False, False, False, "disabled", "feature_disabled"),
        (True, "local", True, True, True, "ready", ""),
        (True, "", False, False, False, "unavailable", "model_unselected"),
        (True, "local", False, True, False, "unavailable", "local_deps_missing"),
        (True, "local", True, False, False, "unavailable", "local_model_not_downloaded"),
        (True, "local", True, True, False, "unavailable", "prerequisites_failed"),
    ],
)
@pytest.mark.parametrize("container", [False, True])
def test_local_health(
    monkeypatch: pytest.MonkeyPatch,
    enabled: bool,
    model: str,
    deps: bool,
    downloaded: bool,
    ready: bool,
    status: str,
    code: str,
    container: bool,
) -> None:
    monkeypatch.setenv("OCTOP_IN_CONTAINER", str(int(container)))
    monkeypatch.setattr(gate, "local_embedding_deps_available", lambda: deps)
    monkeypatch.setattr(gate, "is_model_downloaded", lambda _: downloaded)
    monkeypatch.setattr(gate, "embedding_prerequisites_ok_for_model", lambda _: ready)
    settings = {"knowledge_bases_enabled": str(enabled).lower(), "knowledge_embedding_model": model}
    payload = gate.get_capability(settings.get)
    assert payload["intent"] == {"enabled": enabled}
    assert payload["usable"] is (enabled and ready)
    health = payload["health"]
    assert health["status"] == status
    assert health["code"] == code
    assert bool(health["detail"]) is (status == "unavailable")
    assert health["provider_name"] == ""
    assert health["in_container"] is container
    if container and code == "local_deps_missing":
        assert "-full" in health["full_image_hint"]
    else:
        assert health["full_image_hint"] == ""


@pytest.mark.parametrize(
    ("provider_enabled", "model_enabled", "code"),
    [
        (None, None, "remote_provider_missing"),
        (False, False, "remote_provider_disabled"),
        (True, None, "remote_model_missing"),
        (True, False, "remote_model_disabled"),
        (True, True, ""),
    ],
)
def test_remote_health(
    monkeypatch: pytest.MonkeyPatch,
    provider_enabled: bool | None,
    model_enabled: bool | None,
    code: str,
) -> None:
    monkeypatch.setattr(gate, "find_spec", lambda _: None)
    monkeypatch.setattr(gate, "local_embedding_deps_available", lambda: pytest.fail("local probe"))
    monkeypatch.setattr(gate, "is_model_downloaded", lambda _: False)
    models = [] if model_enabled is None else [{"id": "embed-1", "enabled": model_enabled}]
    provider = SimpleNamespace(
        name="Remote",
        extra_json='{"display_name":"Acme"}',
        enabled=provider_enabled,
        api_key="key",
        base_url="https://example.test/v1",
        get_models=lambda: models,
    )
    repo = SimpleNamespace(get=lambda _: provider if provider_enabled is not None else None)
    settings = {
        "knowledge_bases_enabled": "true",
        "knowledge_embedding_backend": "remote",
        "knowledge_embedding_provider_id": "7",
        "knowledge_embedding_model": "embed-1",
    }
    payload = gate.get_capability(settings.get, repo)
    assert payload["intent"] == {"enabled": True}
    health = payload["health"]
    assert health["code"] == code
    assert health["status"] == ("unavailable" if code else "ready")
    assert health["provider_name"] == ("" if provider_enabled is None else "Acme")
    assert bool(health["detail"]) == bool(code)
    if code == "remote_model_disabled":
        assert "embed-1" in health["detail"] and "disabled" in health["detail"]
    assert health["full_image_hint"] == ""


@pytest.fixture
def installer(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(onnx, "_purge_failed_imports", lambda: None)
    monkeypatch.setattr(onnx, "_reset_embedding_cache", lambda: None)
    monkeypatch.setattr(onnx, "_check_windows_runtime", lambda **_: None)
    monkeypatch.setattr(onnx, "find_uv_binary", lambda: "uv")
    return onnx.OnnxDepsInstallManager()


async def test_deps_install_ready_without_installing(monkeypatch, installer) -> None:
    monkeypatch.setattr(onnx, "local_embedding_deps_available", lambda: True)
    monkeypatch.setattr(
        onnx, "install_packages", lambda *a, **kw: pytest.fail("unexpected install")
    )
    assert installer.state.status == "idle"
    state = await installer.start_install()
    assert state.status == "done" and state.progress == 1
    assert state.error is None and installer._task is None


async def test_deps_install_stages_idempotency_and_safe_progress(monkeypatch, installer) -> None:
    loop = asyncio.get_running_loop()
    loop_thread = threading.get_ident()
    output_sent = asyncio.Event()
    resume = threading.Event()
    events = []

    def available():
        assert threading.get_ident() != loop_thread
        events.append(installer.state.status)
        return installer.state.status == "verifying"

    def install(spec, *, is_satisfied, import_modules, timeout, on_progress):
        assert threading.get_ident() != loop_thread
        assert spec == onnx._LOCAL_EMBEDDING_SPEC
        assert is_satisfied is onnx._check_install
        assert import_modules == ("fastembed", "huggingface_hub") and timeout == 300
        events.append(installer.state.status)
        assert installer.state.progress == 0.20
        on_progress("Downloading https://user:secret@example.test/pkg")
        on_progress("pip install --index-url https://secret")
        loop.call_soon_threadsafe(output_sent.set)
        assert resume.wait(timeout=10)
        on_progress("Collecting /private/secret")
        on_progress("Successfully installed fastembed secret")
        return "installed"

    monkeypatch.setattr(onnx, "local_embedding_deps_available", available)
    monkeypatch.setattr(onnx, "install_packages", install)
    monkeypatch.setattr(
        onnx, "_purge_failed_imports", lambda: events.append(installer.state.status)
    )
    first, second = await asyncio.gather(installer.start_install(), installer.start_install())
    assert first.status == "preparing" and first.progress == 0.10
    assert first.task_id == second.task_id
    try:
        await asyncio.wait_for(output_sent.wait(), timeout=5)
        active = await installer.start_install()
        assert active.task_id == first.task_id
        assert active.progress == 0.45 and active.detail == "downloading"
        assert "secret" not in str(active.to_dict())
        async with asyncio.timeout(5):
            while installer.state.progress == active.progress:
                await asyncio.sleep(0.05)
        assert active.progress < installer.state.progress <= 0.80
    finally:
        resume.set()
        await installer._task
    assert events == ["idle", "preparing", "installing", "verifying"]
    assert installer.state.status == "done" and installer.state.progress == 1.0
    assert installer.state.task_id == first.task_id


@pytest.mark.parametrize("failed_stage", ["installing", "verifying"])
async def test_deps_install_failure_is_sanitized_and_retryable(
    monkeypatch, installer, failed_stage
) -> None:
    def fail(*args, **kwargs):
        if failed_stage == "installing":
            raise RuntimeError("pip install https://secret /private/path")

    monkeypatch.setattr(onnx, "local_embedding_deps_available", lambda: False)
    monkeypatch.setattr(onnx, "install_packages", fail)
    await installer.start_install()
    await installer._task
    failed = installer.state
    assert failed.status == "failed" and failed.progress == 0
    assert failed.stage == failed_stage and failed.error
    assert "secret" not in failed.error and "pip" not in failed.error
    monkeypatch.setattr(onnx, "local_embedding_deps_available", lambda: True)
    retried = await installer.start_install()
    assert retried.status == "done" and retried.error is None
    assert retried.task_id != failed.task_id
