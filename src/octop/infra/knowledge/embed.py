"""Route knowledge-base embeddings to local ONNX or a configured provider."""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from typing import Any

import httpx

from octop.infra.agents.providers.embeddings import EmbeddingEndpoint, finite_embedding_values
from octop.infra.agents.providers.onnx_service import embed_texts
from octop.infra.agents.providers.opencode_session import ensure_opencode_session_header
from octop.infra.agents.providers.probe import provider_headers

# Remote OpenAI-compatible embedding APIs cap the number of inputs per request.
_KNOWLEDGE_EMBEDDING_BATCH_LIMIT = 20
_RETRYABLE_STATUS = {429, 500, 502, 503, 504}
_MAX_RETRY_DELAY = 10.0


def embed_knowledge_texts(services: Any, texts: list[str]) -> list[list[float]]:
    """Embed texts through the selected knowledge embedding backend."""
    settings = services.settings_repo
    backend = (settings.get("knowledge_embedding_backend") or "onnx").strip().lower()
    model = (settings.get("knowledge_embedding_model") or "").strip()
    if backend != "remote":
        return embed_texts(model, texts)

    provider_id = (settings.get("knowledge_embedding_provider_id") or "").strip()
    provider = services.provider_repo.get(int(provider_id)) if provider_id.isdigit() else None
    if provider is None or not provider.base_url or not provider.api_key:
        raise RuntimeError("knowledge remote embedding provider is not ready")
    headers: dict[str, str] = {"Authorization": f"Bearer {provider.api_key}"}
    extra = ensure_opencode_session_header(
        getattr(provider, "name", None),
        provider_headers(provider),
        base_url=provider.base_url,
    )
    if extra:
        headers.update(extra)
    with httpx.Client(timeout=60.0) as client:
        return _embed_remote_batched(client, provider.base_url.rstrip("/"), headers, model, texts)


def _retry_delay(retry_after: str, attempt: int) -> float:
    delay: float = 0.5 * 2**attempt
    if retry_after.isdecimal():
        delay = float(retry_after)
    elif retry_after:
        # An invalid HTTP date falls back to exponential backoff.
        with suppress(ValueError, TypeError, OverflowError):
            delay = (parsedate_to_datetime(retry_after) - datetime.now(UTC)).total_seconds()
    return min(_MAX_RETRY_DELAY, max(0.0, delay))


def _embed_remote_batched(
    client: httpx.Client,
    base: str,
    headers: dict[str, str],
    model: str,
    texts: list[str],
) -> list[list[float]]:
    """Request a remote embedding API in <=batch-limit slices.

    Slices preserve input order so the merged vectors stay aligned with
    ``texts`` for :meth:`KnowledgeIndex.replace_doc_chunks`.
    """
    if not texts:
        return []

    endpoint = EmbeddingEndpoint(base, model)

    def request(batch: list[str]) -> list[list[float]]:
        for attempt in range(3):
            retry_after = ""
            try:
                response = client.post(
                    endpoint.url,
                    headers=headers,
                    json=endpoint.body(batch),
                )
                response.raise_for_status()
                break
            except httpx.HTTPStatusError as exc:
                if attempt == 2 or exc.response.status_code not in _RETRYABLE_STATUS:
                    raise
                retry_after = exc.response.headers.get("Retry-After", "").strip()
            except httpx.TransportError:
                if attempt == 2:
                    raise
            time.sleep(_retry_delay(retry_after, attempt))

        width: int | None = None
        data = endpoint.items(response.json())
        if data is None:
            raise RuntimeError("knowledge embedding response has no data")
        ordered: list[list[float] | None] = [None] * len(batch)
        for item in data:
            if not isinstance(item, dict):
                raise RuntimeError("knowledge embedding response has invalid data item")
            index = item.get("index")
            if not isinstance(index, int) or isinstance(index, bool) or not 0 <= index < len(batch):
                raise RuntimeError("knowledge embedding response has invalid index")
            if ordered[index] is not None:
                raise RuntimeError("knowledge embedding response has duplicate index")
            embedding = item.get("embedding")
            if not isinstance(embedding, list):
                raise RuntimeError("knowledge embedding response has invalid embedding")
            if not embedding or (width is not None and len(embedding) != width):
                raise RuntimeError("knowledge embedding response has inconsistent dimensions")
            if not finite_embedding_values(embedding):
                raise RuntimeError("knowledge embedding response has non-finite values")
            width = len(embedding)
            ordered[index] = list(embedding)
        if any(embedding is None for embedding in ordered):
            raise RuntimeError("knowledge embedding response has missing index")
        return [embedding for embedding in ordered if embedding is not None]

    limit = 1 if endpoint.multimodal else _KNOWLEDGE_EMBEDDING_BATCH_LIMIT
    if len(texts) <= limit:
        return request(texts)
    batches = (texts[i : i + limit] for i in range(0, len(texts), limit))
    out: list[list[float]] = []
    # httpx.Client is thread-safe. map retains input order even across retries.
    with ThreadPoolExecutor(max_workers=3) as executor:
        for vectors in executor.map(request, batches):
            if out and len(vectors[0]) != len(out[0]):
                raise RuntimeError("knowledge embedding response has inconsistent dimensions")
            out.extend(vectors)
    return out
