"""Saved knowledge-base intent survives failures of the embedding runtime."""

from types import SimpleNamespace

import pytest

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
