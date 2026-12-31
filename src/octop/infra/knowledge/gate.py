"""Capability gate for the optional knowledge-base feature."""

from __future__ import annotations

import json
import logging
from collections.abc import Callable
from importlib.util import find_spec
from typing import Any

from octop import __version__
from octop.infra.agents.providers.onnx_service import (
    embedding_prerequisites_ok_for_model,
    is_model_downloaded,
    local_embedding_deps_available,
    require_embedding_prerequisites_for_model,
)
from octop.infra.agents.providers.store import provider_display_name_from_row
from octop.infra.knowledge.model_options import remote_models
from octop.infra.knowledge.params import get_advanced_settings
from octop.infra.knowledge.provider_missing import KnowledgeProviderMissing, stale_reason
from octop.infra.utils.host_dirs import running_in_container

logger = logging.getLogger(__name__)

_FEATURE_ENABLED_KEY = "knowledge_bases_enabled"
_EMBEDDING_BACKEND_KEY = "knowledge_embedding_backend"
_EMBEDDING_MODEL_KEY = "knowledge_embedding_model"
_EMBEDDING_PROVIDER_ID_KEY = "knowledge_embedding_provider_id"

SettingsGet = Callable[[str], str | None]
SettingsSet = Callable[[str, str], None]


def _as_bool(value: str | None) -> bool:
    if value is None:
        return False
    try:
        decoded: Any = json.loads(value)
    except json.JSONDecodeError:
        decoded = value
    if isinstance(decoded, bool):
        return decoded
    return str(decoded).strip().lower() == "true"


def _provider_for_settings(provider_repo: Any, provider_id: str) -> Any | None:
    if provider_repo is None or not provider_id.isdigit():
        return None
    return provider_repo.get(int(provider_id))


def _remote_ready(provider: Any | None, model: str) -> bool:
    return any(candidate["id"] == model for candidate in remote_models(provider, "embedding"))


def _remote_embedding_error(provider: Any | None, provider_id: str, model: str) -> tuple[str, str]:
    """Return the code and diagnostic for an unavailable remote embedding model."""
    if provider is None:
        return (
            "remote_provider_missing",
            f"knowledge remote embedding provider {provider_id!r} not found",
        )
    name = getattr(provider, "name", None) or provider_id
    if not getattr(provider, "enabled", True):
        return (
            "remote_provider_disabled",
            f"knowledge remote embedding provider {name!r} is disabled",
        )
    raw_models = provider.get_models() if hasattr(provider, "get_models") else []
    matched = next(
        (m for m in raw_models if isinstance(m, dict) and str(m.get("id") or "").strip() == model),
        None,
    )
    if matched is not None and not matched.get("enabled", True):
        return (
            "remote_model_disabled",
            f"knowledge remote embedding model {model!r} on provider {name!r} is disabled",
        )
    return (
        "remote_model_missing",
        f"knowledge remote embedding model {model!r} is not ready on provider {name!r}",
    )


def _capability_health(capability: dict[str, Any], provider: Any | None) -> dict[str, Any]:
    """Explain the existing gate without changing its readiness decisions."""
    remote = capability["backend"] == "remote"
    model = capability["selected_model"]
    checks = capability["checks"]
    if capability["usable"]:
        status, code, detail = "ready", "", ""
    elif not capability["feature_enabled"]:
        status, code, detail = "disabled", "feature_disabled", ""
    else:
        status = "unavailable"
        if not model:
            code, detail = "model_unselected", "No embedding model is selected."
        elif remote:
            code, detail = _remote_embedding_error(provider, capability["provider_id"], model)
        elif not checks["deps_available"]:
            code, detail = (
                "local_deps_missing",
                "The local embedding runtime cannot import fastembed.",
            )
        elif not checks["model_downloaded"]:
            code, detail = (
                "local_model_not_downloaded",
                f"Local embedding model {model!r} is not downloaded.",
            )
        else:
            code, detail = "prerequisites_failed", "Embedding prerequisites are not satisfied."
    in_container = running_in_container()
    provider_name = ""
    if remote and provider is not None:
        provider_name = (
            provider_display_name_from_row(provider) or getattr(provider, "name", None) or ""
        )
    return {
        "status": status,
        "code": code,
        "detail": detail,
        "provider_name": provider_name,
        "in_container": in_container,
        "full_image_hint": docker_full_image_hint()
        if code == "local_deps_missing" and in_container
        else "",
    }


def get_capability(settings_get: SettingsGet, provider_repo: Any = None) -> dict[str, Any]:
    """Return feature state and its independent embedding readiness checks."""
    selected_model = (settings_get(_EMBEDDING_MODEL_KEY) or "").strip()
    backend = (settings_get(_EMBEDDING_BACKEND_KEY) or "onnx").strip().lower()
    backend = backend if backend in {"onnx", "remote"} else "onnx"
    provider_id = (settings_get(_EMBEDDING_PROVIDER_ID_KEY) or "").strip()
    provider = _provider_for_settings(provider_repo, provider_id)
    # Remote users on lite installs need no native probe. If fastembed is
    # installed, keep reporting its actual importability (including DLL errors).
    deps_available = (
        backend == "onnx" or find_spec("fastembed") is not None
    ) and local_embedding_deps_available()
    model_downloaded = bool(selected_model and is_model_downloaded(selected_model))
    provider_ready = _remote_ready(provider, selected_model)
    prerequisites_ok = (
        provider_ready
        if backend == "remote"
        else embedding_prerequisites_ok_for_model(selected_model)
    )
    feature_enabled = _as_bool(settings_get(_FEATURE_ENABLED_KEY))
    payload: dict[str, Any] = {
        "feature_enabled": feature_enabled,
        "intent": {"enabled": feature_enabled},
        "selected_model": selected_model,
        "backend": backend,
        "provider_id": provider_id,
        "prerequisites_ok": prerequisites_ok,
        "usable": feature_enabled and prerequisites_ok,
        "checks": {
            "model_selected": bool(selected_model),
            "model_downloaded": model_downloaded,
            "deps_available": deps_available,
            "provider_ready": provider_ready,
        },
        **get_advanced_settings(settings_get),
    }
    payload["health"] = _capability_health(payload, provider)
    if backend == "remote":
        missing = stale_reason(provider_repo, provider_id)
        if missing:
            payload["stale_reason"] = missing
    return payload


def docker_full_image_hint() -> str:
    """Startup-warning suffix naming the full image when running in a container."""
    if not running_in_container():
        return ""
    return (
        f" In Docker, use ghcr.io/tencentcloud/octop:{__version__}-full (or :full); "
        f"the default :{__version__} and :latest tags are the lite image without "
        "local embedding and OCR packages."
    )


def warn_if_local_embedding_deps_missing(
    settings_get: SettingsGet,
    provider_repo: Any = None,
) -> None:
    """Log when a persisted local knowledge base cannot import its runtime.

    Packages installed into a container writable layer disappear on recreate
    while settings and indexes on the data volume remain. Startup should say
    so instead of leaving the feature silently unusable.
    """
    capability = get_capability(settings_get, provider_repo)
    if not capability["feature_enabled"] or capability["backend"] != "onnx":
        return
    if capability["checks"]["deps_available"]:
        return
    logger.warning(
        "Knowledge base is enabled with local ONNX embeddings, but fastembed is not "
        "importable. Settings, indexes, and downloaded models on the data volume are "
        "unchanged. Use an image built with the local-embedding extra; packages "
        "installed into the container writable layer are discarded on recreate.%s",
        docker_full_image_hint(),
    )


def set_feature_enabled(
    settings_get: SettingsGet,
    settings_set: SettingsSet,
    *,
    enabled: bool,
    backend: str | None = None,
    model: str | None,
    provider_id: str | None = None,
    provider_repo: Any = None,
) -> None:
    """Enable only after model-specific prerequisites pass."""
    if not enabled:
        settings_set(_FEATURE_ENABLED_KEY, "false")
        if model is not None:
            settings_set(_EMBEDDING_MODEL_KEY, model.strip())
        if backend is not None:
            settings_set(_EMBEDDING_BACKEND_KEY, backend)
        if provider_id is not None:
            settings_set(_EMBEDDING_PROVIDER_ID_KEY, provider_id.strip())
        return
    selected_backend = (backend or "onnx").strip().lower()
    if selected_backend not in {"onnx", "remote"}:
        raise ValueError("knowledge embedding backend must be onnx or remote")
    selected_model = (model or "").strip()
    if not selected_model:
        raise ValueError("enabling knowledge bases requires an embedding model")
    if selected_backend == "remote":
        selected_provider_id = (provider_id or "").strip()
        provider = _provider_for_settings(provider_repo, selected_provider_id)
        if provider is None:
            raise KnowledgeProviderMissing("embedding", selected_provider_id, selected_model)
        if not _remote_ready(provider, selected_model):
            _, detail = _remote_embedding_error(provider, selected_provider_id, selected_model)
            raise ValueError(detail)
        verified_model = selected_model
    else:
        selected_provider_id = ""
        verified_model = require_embedding_prerequisites_for_model(selected_model)
    settings_set(_EMBEDDING_BACKEND_KEY, selected_backend)
    settings_set(_EMBEDDING_MODEL_KEY, verified_model)
    settings_set(_EMBEDDING_PROVIDER_ID_KEY, selected_provider_id)
    settings_set(_FEATURE_ENABLED_KEY, "true")


def assert_knowledge_usable(settings_get: SettingsGet, provider_repo: Any = None) -> None:
    """Raise a distinguishable runtime error when the capability cannot be used."""
    capability = get_capability(settings_get, provider_repo)
    if not capability["feature_enabled"]:
        raise RuntimeError("knowledge feature is disabled")
    if not capability["prerequisites_ok"]:
        raise RuntimeError("knowledge embedding prerequisites are not satisfied")
