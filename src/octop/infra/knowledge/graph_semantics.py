"""Refine graph passages on the first build using the knowledge embedding backend."""

from __future__ import annotations

import hashlib
import json
import logging
import math
import threading
from array import array
from collections import OrderedDict
from collections.abc import Callable, Sequence
from typing import Any

from octop.infra.knowledge.embed import embed_knowledge_texts
from octop.infra.knowledge.graph_segments import GraphPassages, paragraph_pairs
from octop.infra.knowledge.index import KnowledgeIndex
from octop.infra.knowledge.pg_index import PgVectorKnowledgeIndex

logger = logging.getLogger(__name__)

# Reuse supplemental embeddings after local edits, including repeated passages
# in another document in the same KB. Keep no text and at most 16 MiB of doubles.
_cache: OrderedDict[tuple[str, str, bytes], array[float]] = OrderedDict()
_cache_lock = threading.Lock()


def embedding_space(services: Any) -> str:
    """Do not mix indexed vectors with a different provider, endpoint or model."""
    get = services.settings_repo.get
    model = (get("knowledge_embedding_model") or "").strip()
    if not model:
        return ""
    backend = (get("knowledge_embedding_backend") or "onnx").strip().lower()
    identity = [backend, model]
    if backend == "remote":
        provider_id = (get("knowledge_embedding_provider_id") or "").strip()
        provider = services.provider_repo.get(int(provider_id)) if provider_id.isdigit() else None
        identity.extend([provider_id, getattr(provider, "base_url", "")])
    return hashlib.sha256(json.dumps(identity).encode()).hexdigest()


def _supplement(services: Any, kb_id: str, space: str, texts: list[str]) -> list[list[float]]:
    keys = [(kb_id, space, hashlib.sha256(t.encode()).digest()) for t in texts]
    found: dict[int, list[float]] = {}
    with _cache_lock:
        for i, key in enumerate(keys):
            if key in _cache:
                found[i] = _cache[key].tolist()
                _cache.move_to_end(key)
    missing = [i for i in range(len(texts)) if i not in found]
    if missing:
        fresh = embed_knowledge_texts(services, [texts[i] for i in missing])
        if embedding_space(services) != space:
            raise RuntimeError("knowledge embedding model changed during segmentation")
        found.update(zip(missing, fresh, strict=True))
        with _cache_lock:
            for i in missing:
                vector = found[i]
                if len(vector) <= 2048 and 0 < math.hypot(*vector) < math.inf:
                    _cache[keys[i]] = array("d", vector)
                    if len(_cache) > 1024:
                        _cache.popitem(last=False)
    return [found[i] for i in range(len(texts))]


def semantic_breaks(
    pairs: Sequence[tuple[str, int, str]],
    indexed: dict[str, list[float]],
    embed: Callable[[list[str]], list[list[float]]],
    model: str,
) -> list[int]:
    """Compare adjacent paragraphs. Only equal input texts can share a vector."""
    needed = dict.fromkeys(text for left, _, right in pairs for text in (left, right))
    missing = [text for text in needed if text not in indexed]
    vectors = {text: indexed[text] for text in needed if text in indexed}
    if missing:
        vectors.update(zip(missing, embed(missing), strict=True))

    norms = {text: math.hypot(*vector) for text, vector in vectors.items()}
    if len({len(v) for v in vectors.values()}) > 1 or any(
        not size or not math.isfinite(size) for size in norms.values()
    ):
        raise ValueError("invalid paragraph embedding")

    # The local Chinese BGE preset has a higher cosine baseline than Jina.
    threshold = 0.55 if model.lower().endswith("bge-small-zh-v1.5") else 0.25
    cuts = []
    for left, offset, right in pairs:
        score = math.sumprod(vectors[left], vectors[right]) / (norms[left] * norms[right])
        if not math.isfinite(score):
            raise ValueError("invalid paragraph similarity")
        if score < threshold:
            cuts.append(offset)
    return cuts


def refine_passages(
    services: Any,
    index: KnowledgeIndex | PgVectorKnowledgeIndex,
    kb_id: str,
    doc_id: str,
    passages: GraphPassages,
) -> GraphPassages:
    """Compute once per index revision, before spending any graph extraction calls."""
    plan = passages.pending
    if not plan:
        return passages
    pairs = list(paragraph_pairs(passages))
    if not pairs:
        return passages

    # Most paragraphs occupy only part of a window. Avoid a second database
    # read and vector decoding unless there is an exact reusable input.
    needed = {text for left, _, right in pairs for text in (left, right)}
    indexed: dict[str, list[float]] = {}
    if any(window.strip() in needed for window in passages.windows.values()):
        rows = index.read_doc_chunks(doc_id)
        if not rows or rows[0][2].get("graph_revision") != plan.revision:
            raise RuntimeError("document changed while planning graph extraction")
        indexed = {text.strip(): vector for text, vector, _ in rows if text.strip() in needed}
    try:
        if plan.model != embedding_space(services):
            return passages
        model = (services.settings_repo.get("knowledge_embedding_model") or "").strip()
        cuts = semantic_breaks(
            pairs,
            indexed,
            lambda texts: _supplement(services, kb_id, plan.model, texts),
            model,
        )
    except Exception:
        logger.warning("Using structural graph passages for document %s", doc_id, exc_info=True)
        cuts = []

    # Persist even an empty decision so retries, restarts and previews never
    # need to re-embed a successfully planned document.
    if not index.save_graph_breaks(doc_id, plan.revision, cuts):
        current = index.graph_passages(doc_id)
        if current.pending:
            raise RuntimeError("document changed while planning graph extraction")
        return current
    return passages.split_at(cuts)
