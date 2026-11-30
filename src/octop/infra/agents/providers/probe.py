"""Provider connectivity probes (shared by API and CLI)."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from types import SimpleNamespace
from typing import Any

import httpx

from octop.infra.agents.providers import KIND_TO_PROTOCOL
from octop.infra.agents.providers.headers import assemble_provider_headers
from octop.infra.agents.providers.magpie import is_magpie_provider, magpie_catalog_model
from octop.infra.agents.providers.presets import load_provider_presets

logger = logging.getLogger(__name__)

_DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
_FETCH_MODELS_TIMEOUT_S = 30.0
_EMBEDDING_PROBE_TEXT = "ping"


def parse_provider_extra(row: Any) -> dict[str, Any]:
    """Return the provider ``extra_json`` object, or ``{}`` when missing / invalid."""
    raw = getattr(row, "extra_json", None)
    if not isinstance(raw, str) or not raw.strip():
        return {}
    try:
        extra = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return extra if isinstance(extra, dict) else {}


def provider_headers(row: Any) -> dict[str, str]:
    headers = parse_provider_extra(row).get("headers")
    return dict(headers) if isinstance(headers, dict) else {}


def build_probe_chat_model(
    row: Any,
    *,
    model_id: str | None = None,
    api_mode: str | None = None,
    api_fallback: str | None = None,
) -> Any:
    """Construct a chat model from a provider row for probing."""
    from octop_harness.config import ModelConfig, ProviderConfig
    from octop_harness.llm.factory import build_chat_model

    protocol = KIND_TO_PROTOCOL.get(row.kind, row.kind)
    base_url = row.base_url or "https://api.openai.com/v1"
    extra = parse_provider_extra(row)
    headers = assemble_provider_headers(
        row.name,
        provider_headers(row),
        base_url=base_url,
        extra=extra,
        probe=True,
    )
    models = row.get_models() if hasattr(row, "get_models") else []
    mid = model_id or (models[0]["id"] if models else "gpt-4o-mini")
    entry = next((m for m in models if m.get("id") == mid), None)
    model_data = dict(entry) if isinstance(entry, dict) else {}
    model_data["id"] = mid
    model_data.setdefault("name", mid)
    if api_mode is not None:
        model_data["api_mode"] = api_mode
    if api_fallback is not None:
        model_data["api_fallback"] = api_fallback
    elif api_mode is not None and api_mode != "responses":
        model_data["api_fallback"] = "none"
    from octop.infra.agents.providers.codex_apply import is_chatgpt_plan_row
    from octop.infra.agents.providers.store import resolve_provider_stream_usage

    chatgpt_plan = is_chatgpt_plan_row(name=row.name, base_url=base_url, extra=extra)
    if chatgpt_plan and api_mode is None:
        model_data["api_mode"] = "responses"
        model_data["api_fallback"] = "none"
    model = ModelConfig.from_dict(model_data)

    provider_kwargs: dict[str, Any] = {
        "id": row.name,
        "name": row.name,
        "protocol": protocol,
        "base_url": base_url,
        "api_key": row.api_key or "",
        "headers": headers,
        "stream_usage": resolve_provider_stream_usage(
            provider_name=row.name,
            extra=extra,
        ),
    }
    has_chatgpt_plan_field = "chatgpt_plan" in ProviderConfig.__dataclass_fields__
    if chatgpt_plan and has_chatgpt_plan_field:
        provider_kwargs["chatgpt_plan"] = True
    provider = ProviderConfig(**provider_kwargs)
    chat = build_chat_model(provider, model)
    if chatgpt_plan and not has_chatgpt_plan_field:
        # Graceful fallback when running against an octop-harness version that
        # predates ProviderConfig.chatgpt_plan.
        for attr, val in (
            ("store", False),
            ("streaming", True),
            ("use_previous_response_id", False),
            ("output_version", "responses/v1"),
        ):
            if hasattr(chat, attr):
                setattr(chat, attr, val)
    return chat


def make_probe_provider_row(
    *,
    name: str,
    kind: str,
    api_key: str | None,
    base_url: str | None,
    model_id: str,
    api_mode: str = "chat_completions",
    api_fallback: str = "none",
    extra_json: str | None = None,
    embedding: bool = False,
) -> Any:
    """Build a ProviderRow-like object for connectivity probes."""
    model: dict[str, Any] = {
        "id": model_id,
        "name": model_id,
        "api_mode": api_mode,
        "api_fallback": api_fallback,
    }
    if embedding:
        model["embedding"] = True
        model["task"] = "embedding"
    return SimpleNamespace(
        name=name,
        kind=kind,
        base_url=base_url,
        api_key=api_key,
        extra_json=extra_json,
        get_models=lambda: [model],
    )


def _probe_model_id(row: Any, model_id: str | None) -> str:
    models = row.get_models() if hasattr(row, "get_models") else []
    if model_id:
        return model_id
    if models:
        return str(models[0].get("id") or "gpt-4o-mini")
    return "gpt-4o-mini"


def _onnx_probe_model_id(row: Any, model_id: str | None) -> str:
    """Explicit request wins, then the row's enabled entry, then the first one.

    ``_probe_model_id`` would take ``models[0]``, which for the ONNX row is
    rarely the model the service is actually configured with.
    """
    if model_id:
        return model_id
    models = row.get_models() if hasattr(row, "get_models") else []
    entries = [m for m in models if isinstance(m, dict) and str(m.get("id") or "").strip()]
    chosen = next((m for m in entries if m.get("enabled")), None) or (
        entries[0] if entries else None
    )
    return str(chosen["id"]) if chosen else ""


def _probe_model_entry(row: Any, model_id: str) -> dict[str, Any]:
    models = row.get_models() if hasattr(row, "get_models") else []
    entry = next((m for m in models if isinstance(m, dict) and m.get("id") == model_id), None)
    return entry if isinstance(entry, dict) else {}


def _should_probe_embedding(row: Any, *, model_id: str, embedding: bool | None) -> bool:
    if embedding is True:
        return True
    from octop.infra.agents.providers.model_flags import is_embedding_model

    return is_embedding_model(
        _probe_model_entry(row, model_id),
        provider_name=getattr(row, "name", None),
        provider_api_key=getattr(row, "api_key", None),
    )


def _embeddings_url(base_url: str | None) -> str:
    root = (base_url or "").strip().rstrip("/") or _DEFAULT_OPENAI_BASE_URL
    return f"{root}/embeddings"


def _friendly_probe_error(exc: BaseException | str, *, locale: str) -> str:
    """Map raw provider exceptions / HTTP bodies to localized guidance when known."""
    from octop.i18n.domains.stream import exception_display_message, stream_error_message

    raw = exception_display_message(exc)
    return stream_error_message(raw, locale) or raw


async def _probe_embedding_endpoint(
    row: Any, *, model_id: str, locale: str = "en"
) -> dict[str, Any]:
    """POST OpenAI-compatible ``{base}/embeddings`` and time the round-trip."""
    started = time.perf_counter()
    url = _embeddings_url(getattr(row, "base_url", None))
    headers: dict[str, str] = {"Authorization": f"Bearer {getattr(row, 'api_key', None) or ''}"}
    extra = assemble_provider_headers(
        getattr(row, "name", None),
        provider_headers(row),
        base_url=getattr(row, "base_url", None),
        extra=parse_provider_extra(row),
        probe=True,
    )
    headers.update(extra)
    try:
        async with httpx.AsyncClient(timeout=_FETCH_MODELS_TIMEOUT_S) as client:
            response = await client.post(
                url,
                headers=headers,
                json={"model": model_id, "input": [_EMBEDDING_PROBE_TEXT]},
            )
    except Exception as exc:
        logger.info(
            "embedding probe failed for %s: %r (%s)",
            getattr(row, "name", "?"),
            exc,
            type(exc).__name__,
        )
        return {"ok": False, "error": _friendly_probe_error(exc, locale=locale)}

    if response.status_code >= 400:
        detail = response.text.strip()
        if len(detail) > 300:
            detail = detail[:300] + "…"
        error = f"HTTP {response.status_code} POST {url}"
        if detail:
            error = f"{error}: {detail}"
        return {"ok": False, "error": _friendly_probe_error(error, locale=locale)}

    try:
        payload = response.json()
    except Exception:
        return {
            "ok": False,
            "error": "response is not valid JSON (expected OpenAI-compatible /embeddings)",
        }

    data = payload.get("data") if isinstance(payload, dict) else None
    first = data[0] if isinstance(data, list) and data else None
    vector = first.get("embedding") if isinstance(first, dict) else None
    if not isinstance(vector, list) or not vector:
        return {
            "ok": False,
            "error": "response is not OpenAI-compatible (expected {data: [{embedding, …}]})",
        }
    latency_ms = int((time.perf_counter() - started) * 1000)
    return {"ok": True, "latency_ms": latency_ms}


async def probe_provider_row(
    row: Any,
    *,
    model_id: str | None = None,
    api_mode: str | None = None,
    api_fallback: str | None = None,
    embedding: bool | None = None,
    locale: str = "en",
) -> dict[str, Any]:
    """Probe a provider: chat models get a one-token ping; embedding models POST /embeddings."""
    from octop.infra.agents.providers.model_flags import is_onnx_local_provider

    if is_onnx_local_provider(
        getattr(row, "name", None), provider_api_key=getattr(row, "api_key", None)
    ):
        # Local runtime: probe on-device. It has no base URL, so the remote
        # path below would post its placeholder API key to OpenAI.
        from octop.infra.agents.providers.onnx_service import probe_local_model

        result = await probe_local_model(_onnx_probe_model_id(row, model_id))
        if result.get("latency_ms") is not None:
            result["latency_ms"] = int(result["latency_ms"])
        if not result.get("ok") and result.get("error"):
            result["error"] = _friendly_probe_error(str(result["error"]), locale=locale)
        return result

    mid = _probe_model_id(row, model_id)
    if _should_probe_embedding(row, model_id=mid, embedding=embedding):
        return await _probe_embedding_endpoint(row, model_id=mid, locale=locale)
    started = time.perf_counter()
    try:
        chat = build_probe_chat_model(
            row,
            model_id=mid,
            api_mode=api_mode,
            api_fallback=api_fallback,
        )
        result = await asyncio.wait_for(chat.ainvoke("ping"), timeout=30.0)
    except Exception as exc:
        logger.info(
            "provider probe failed for %s: %r (%s)",
            getattr(row, "name", "?"),
            exc,
            type(exc).__name__,
        )
        return {"ok": False, "error": _friendly_probe_error(exc, locale=locale)}
    latency_ms = int((time.perf_counter() - started) * 1000)
    _ = getattr(result, "content", None)
    metadata = getattr(result, "response_metadata", None)
    fallback_used = bool(
        isinstance(metadata, dict) and metadata.get("api_fallback") == "chat_completions"
    )
    entry = _probe_model_entry(row, mid)
    selected_mode = api_mode or str(entry.get("api_mode") or "chat_completions")
    return {
        "ok": True,
        "latency_ms": latency_ms,
        "fallback_used": fallback_used,
        "api_mode_used": "chat_completions" if fallback_used else selected_mode,
    }


def _models_list_url(base_url: str | None) -> str:
    root = (base_url or "").strip().rstrip("/") or _DEFAULT_OPENAI_BASE_URL
    return f"{root}/models"


async def fetch_openai_compatible_models(
    *,
    base_url: str | None,
    api_key: str,
    extra_headers: dict[str, str] | None = None,
    locale: str = "en",
    provider_name: str | None = None,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Use Tencent plan catalogs; otherwise list models via ``GET {base}/models``."""
    url = _models_list_url(base_url)
    # Token Plan and HY Token Plan share a URL, so also match the selected preset.
    for preset in load_provider_presets():
        if (
            preset["id"]
            in {
                "tencent-coding-plan",
                "tencent-token-plan",
                "tencent-token-plan-enterprise-cn",
                "tencent-hy-token-plan",
            }
            and provider_name in {preset["id"], preset["name"]}
            and url == _models_list_url(preset.get("base_url"))
        ):
            return {"ok": True, "models": preset["models"]}
    headers: dict[str, str] = {"Authorization": f"Bearer {api_key}"}
    # Model listing is not a chat turn. OpenCode still needs a throwaway
    # session; Magpie listing must not invent one.
    magpie = is_magpie_provider(provider_name=provider_name, base_url=base_url, extra=extra)
    merged_headers = assemble_provider_headers(
        provider_name,
        extra_headers,
        base_url=base_url,
        extra=extra,
        probe=not magpie,
    )
    if merged_headers:
        headers.update(merged_headers)
    try:
        async with httpx.AsyncClient(timeout=_FETCH_MODELS_TIMEOUT_S) as client:
            response = await client.get(url, headers=headers)
    except Exception as exc:
        logger.info(
            "provider fetch-models failed for %s: %r (%s)",
            url,
            exc,
            type(exc).__name__,
        )
        return {"ok": False, "error": _friendly_probe_error(exc, locale=locale)}

    if response.status_code >= 400:
        detail = response.text.strip()
        if len(detail) > 300:
            detail = detail[:300] + "…"
        error = f"HTTP {response.status_code}"
        if detail:
            error = f"{error}: {detail}"
        return {"ok": False, "error": _friendly_probe_error(error, locale=locale)}

    try:
        payload = response.json()
    except Exception:
        return {
            "ok": False,
            "error": "response is not valid JSON (expected OpenAI-compatible /models)",
        }

    if isinstance(payload, dict) and isinstance(payload.get("models"), list):
        from octop.infra.agents.providers.codex_oauth import parse_chatgpt_model_catalog

        catalog = parse_chatgpt_model_catalog(payload)
        return {"ok": True, "models": catalog}

    data = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(data, list):
        return {
            "ok": False,
            "error": "response is not OpenAI-compatible (expected {data: [{id, …}]})",
        }

    models: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in data:
        if not isinstance(item, dict):
            continue
        if magpie:
            mapped = magpie_catalog_model(item)
            if mapped is None:
                continue
            mid = str(mapped["id"])
            if mid in seen:
                continue
            seen.add(mid)
            models.append(mapped)
            continue
        raw_id = item.get("id")
        if not isinstance(raw_id, str) or not raw_id.strip():
            continue
        mid = raw_id.strip()
        if mid in seen:
            continue
        seen.add(mid)
        models.append({"id": mid, "name": mid})
    models.sort(key=lambda m: str(m["id"]))
    return {"ok": True, "models": models}
