"""Route knowledge-base embeddings to local ONNX or a configured provider."""

from __future__ import annotations

from typing import Any

import httpx

from octop.infra.agents.providers.onnx_service import embed_texts
from octop.infra.agents.providers.opencode_session import ensure_opencode_session_header
from octop.infra.agents.providers.probe import (
    provider_headers,
    volcengine_multimodal_embeddings_url,
)

# Remote OpenAI-compatible embedding APIs cap the number of inputs per request.
_KNOWLEDGE_EMBEDDING_BATCH_LIMIT = 20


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
    out: list[list[float]] = []
    multimodal_url = volcengine_multimodal_embeddings_url(base, model)
    if multimodal_url:
        # Multimodal input items form one combined embedding, not a batch of vectors.
        for text in texts:
            response = client.post(
                multimodal_url,
                headers=headers,
                json={
                    "model": model,
                    "input": [{"type": "text", "text": text}],
                    "encoding_format": "float",
                },
            )
            response.raise_for_status()
            payload = response.json()
            data = payload.get("data") if isinstance(payload, dict) else None
            vector = data.get("embedding") if isinstance(data, dict) else None
            if not isinstance(vector, list) or not vector:
                raise RuntimeError("knowledge multimodal embedding response has invalid embedding")
            out.append(vector)
        return out
    for start in range(0, len(texts), _KNOWLEDGE_EMBEDDING_BATCH_LIMIT):
        batch = texts[start : start + _KNOWLEDGE_EMBEDDING_BATCH_LIMIT]
        response = client.post(
            f"{base}/embeddings",
            headers=headers,
            json={"model": model, "input": batch},
        )
        response.raise_for_status()
        data = response.json().get("data")
        if not isinstance(data, list):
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
            ordered[index] = list(embedding)
        if any(embedding is None for embedding in ordered):
            raise RuntimeError("knowledge embedding response has missing index")
        out.extend(embedding for embedding in ordered if embedding is not None)
    if len(out) != len(texts):
        raise RuntimeError("knowledge embedding count mismatch")
    return out
