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
from octop.infra.agents.providers.model_discovery import (
    ModelDiscoveryContext,
    ModelDiscoveryError,
    discover_provider_models,
)
from octop.infra.agents.providers.presets import load_provider_presets

logger = logging.getLogger(__name__)

_DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
_FETCH_MODELS_TIMEOUT_S = 30.0
_EMBEDDING_PROBE_TEXT = "ping"
_RERANK_PROBE_QUERY = "ping"
_RERANK_PROBE_DOCUMENT = "pong"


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
    mid = _probe_model_id(row, model_id)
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
    from octop.infra.agents.providers.store import (
        chatgpt_oauth_config_kwargs,
        resolve_provider_stream_usage,
    )

    chatgpt_oauth = is_chatgpt_plan_row(name=row.name, base_url=base_url, extra=extra)
    if chatgpt_oauth and api_mode is None:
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
    oauth_kwargs = chatgpt_oauth_config_kwargs(enabled=chatgpt_oauth)
    provider_kwargs.update(oauth_kwargs)
    provider = ProviderConfig(**provider_kwargs)
    chat = build_chat_model(provider, model)
    if chatgpt_oauth and not oauth_kwargs:
        # Graceful fallback when running against an octop-harness version that
        # predates stateless_responses.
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
    """Explicit request wins, then the first enabled model, then the first entry."""
    if model_id:
        return model_id
    models = row.get_models() if hasattr(row, "get_models") else []
    entries = [m for m in models if isinstance(m, dict) and str(m.get("id") or "").strip()]
    chosen = next((m for m in entries if m.get("enabled", True)), None) or (
        entries[0] if entries else None
    )
    return str(chosen["id"]) if chosen else "gpt-4o-mini"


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
    from octop.infra.agents.providers.model_flags import is_embedding_model, is_rerank_model

    entry = _probe_model_entry(row, model_id)
    if is_rerank_model(entry):
        # Rerankers answer ``/rerank`` with relevance scores, never
        # ``/embeddings`` with vectors: an explicit ``embedding=True`` flag
        # (sent by dashboards for embedding-purpose providers) must not
        # hijack a rerank model into the embeddings probe.
        return False
    if embedding is True:
        return True
    return is_embedding_model(
        entry,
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


async def _probe_rerank_endpoint(
    row: Any, *, model_id: str, locale: str = "en"
) -> dict[str, Any]:
    """POST Jina-style ``{base}/rerank`` and time the round-trip.

    The probe mirrors :func:`octop.infra.knowledge.rerank.rerank_scores`:
    same endpoint, same request shape, same score fields
    (``relevance_score`` or ``score``) so a green test button means the
    knowledge-base rerank stage will actually work.
    """
    started = time.perf_counter()
    root = (getattr(row, "base_url", None) or "").strip().rstrip("/") or _DEFAULT_OPENAI_BASE_URL
    url = f"{root}/rerank"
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
                json={
                    "model": model_id,
                    "query": _RERANK_PROBE_QUERY,
                    "documents": [_RERANK_PROBE_DOCUMENT],
                    "top_n": 1,
                },
            )
    except Exception as exc:
        logger.info(
            "rerank probe failed for %s: %r (%s)",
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
            "error": "response is not valid JSON (expected Jina-compatible /rerank)",
        }

    results = payload.get("results") if isinstance(payload, dict) else None
    first = results[0] if isinstance(results, list) and results else None
    score = first.get("relevance_score", first.get("score")) if isinstance(first, dict) else None
    if not isinstance(score, (int, float)) or isinstance(score, bool):
        return {
            "ok": False,
            "error": "response is not Jina-compatible (expected {results: [{relevance_score, …}]})",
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
    """Probe a provider: chat ping, ``POST /embeddings`` for embedding models, ``POST /rerank`` for rerankers."""
    from octop.infra.agents.providers.model_flags import (
        is_onnx_local_provider,
        is_rerank_model,
    )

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
    if is_rerank_model(_probe_model_entry(row, mid)):
        return await _probe_rerank_endpoint(row, model_id=mid, locale=locale)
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
        return {
            "ok": False,
            "error": _friendly_probe_error(exc, locale=locale),
            "model_id": mid,
        }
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


async def fetch_openai_compatible_models(
    *,
    base_url: str | None,
    api_key: str,
    extra_headers: dict[str, str] | None = None,
    locale: str = "en",
    provider_name: str | None = None,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """List provider models; endpoint and mapping are chosen by the discovery adapters."""
    try:
        models = await discover_provider_models(
            ModelDiscoveryContext(
                base_url=base_url,
                api_key=api_key,
                provider_name=provider_name,
                extra=extra or {},
                extra_headers=extra_headers or {},
                presets=load_provider_presets(),
            )
        )
    except ModelDiscoveryError as exc:
        return {"ok": False, "error": _friendly_probe_error(str(exc), locale=locale)}
    except Exception as exc:
        logger.info(
            "provider fetch-models failed for %s: %r (%s)",
            provider_name or base_url,
            exc,
            type(exc).__name__,
        )
        return {"ok": False, "error": _friendly_probe_error(exc, locale=locale)}
    return {"ok": True, "models": models}
