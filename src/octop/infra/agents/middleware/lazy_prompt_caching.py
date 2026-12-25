"""Guard deepagents' eager Bedrock/Fireworks prompt-caching factories.

``deepagents==0.7.35`` calls ``import_module("langchain_aws.middleware.prompt_caching")``
and ``import_module("langchain_fireworks.middleware.prompt_caching")`` during
``create_deep_agent()``. Because ``HarnessAgent._build_seed_model()`` constructs
the model before ``create_deep_agent()`` runs, skipping those factories whenever
the corresponding ``chat_models`` module is not yet in ``sys.modules`` avoids
pulling in ``langchain_aws`` (and ``numpy``/OpenBLAS) without duplicating proxy
middleware classes.
"""

from __future__ import annotations

import logging
import sys
import threading
from collections.abc import Callable
from typing import Any

logger = logging.getLogger(__name__)

_INSTALL_LOCK = threading.Lock()
_TARGETS: tuple[tuple[str, str], ...] = (
    ("_create_bedrock_prompt_caching_middleware", "langchain_aws.chat_models"),
    ("_create_fireworks_prompt_caching_middleware", "langchain_fireworks.chat_models"),
)


def _guard_factory(
    original: Callable[[], Any],
    chat_models_module: str,
) -> Callable[[], Any]:
    def _guarded() -> Any:
        if chat_models_module not in sys.modules:
            return None
        return original()

    _guarded._octop_lazy_prompt_caching = True  # type: ignore[attr-defined]
    _guarded._octop_original = original  # type: ignore[attr-defined]
    return _guarded


def install_lazy_prompt_caching() -> None:
    """Skip deepagents' Bedrock/Fireworks prompt-caching imports unless already used."""
    try:
        import deepagents.middleware._prompt_caching as prompt_caching  # noqa: PLC0415
    except ImportError:
        logger.debug("deepagents.middleware._prompt_caching unavailable; skipping guard")
        return

    patched: list[str] = []
    with _INSTALL_LOCK:
        for attr_name, chat_models_module in _TARGETS:
            current = getattr(prompt_caching, attr_name, None)
            if not callable(current) or getattr(current, "_octop_lazy_prompt_caching", False):
                continue
            setattr(prompt_caching, attr_name, _guard_factory(current, chat_models_module))
            patched.append(attr_name)

    if patched:
        logger.info("installed prompt-caching import guard for %s", ", ".join(patched))


__all__ = ["install_lazy_prompt_caching"]
