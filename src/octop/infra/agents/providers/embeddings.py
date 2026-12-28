"""Remote embedding wire formats shared by provider probes and knowledge requests."""

from __future__ import annotations

import math
import re
from typing import Any

_MULTIMODAL_PATH = "/embeddings/multimodal"


def finite_embedding_values(vector: list[Any]) -> bool:
    return all(
        type(value) is int or (type(value) is float and math.isfinite(value)) for value in vector
    )


class EmbeddingEndpoint:
    def __init__(self, base_url: str, model: str) -> None:
        base = base_url.strip().rstrip("/")
        self.model = model
        # An explicit endpoint also covers opaque Ark deployment IDs (ep-*).
        # Only infer the protocol on native Ark. Coding Plan and OpenAI-compatible
        # gateways can expose the same model through ordinary /embeddings.
        if base.endswith(_MULTIMODAL_PATH):
            self.url = base
            self.multimodal = True
            return
        self.multimodal = (
            model.lower().startswith("doubao-embedding-vision-")
            and re.fullmatch(r"https?://ark\.[\w-]+\.volces\.com(?::\d+)?/api/v3", base, re.I)
            is not None
        )
        self.url = base + (_MULTIMODAL_PATH if self.multimodal else "/embeddings")

    def body(self, texts: list[str]) -> dict[str, Any]:
        if not self.multimodal:
            return {"model": self.model, "input": texts}
        # Ark fuses all typed inputs into a single vector.
        (text,) = texts
        return {
            "model": self.model,
            "input": [{"type": "text", "text": text}],
            "encoding_format": "float",
        }

    def items(self, payload: Any) -> list[Any] | None:
        """Normalize Ark's single dense vector to an indexed embedding item."""
        data = payload.get("data") if isinstance(payload, dict) else None
        if self.multimodal:
            if not isinstance(data, dict):
                return None
            return [{"index": 0, "embedding": data.get("embedding")}]
        return data if isinstance(data, list) else None

    def has_embedding(self, payload: Any) -> bool:
        items = self.items(payload)
        first = items[0] if items else None
        vector = first.get("embedding") if isinstance(first, dict) else None
        return isinstance(vector, list) and bool(vector) and finite_embedding_values(vector)
